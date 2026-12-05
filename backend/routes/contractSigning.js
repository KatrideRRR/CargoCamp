const {
    isOrderPriceLocked,
} = require("../services/orderPriceLockService");


const express = require("express");
const crypto = require("crypto");
const { Op } = require("sequelize");

const authenticateToken =
    require("../middlewares/userAuth");


const {
    isFutureTimestamp,
} = require("../utils/expiryGuard");

const {
    getCurrentVerifiedIdentity,
} = require("../services/identityStatusService");

const {
    sequelize,
    User,
    Order,
    Contract,
    ContractSignature,
    ContractEvent,
    SignatureChallenge,
    IdentityVerification,
    ElectronicSignatureAgreement,
    ActionLog,
    Dispute,
    OrderChangeRequest,
    PepEnrollment,
    AuthSession,
} = require("../models");

const {
    requireArchivedSignaturePolicy,
} = require(
    "../services/signaturePolicyArchiveService"
);

const { getSignaturePolicy } =
    require("../config/signaturePolicy");

const { assertVerifiedPdfIntegrity } =
    require("../services/verifiedPdfIntegrity");

const {
    getDocumentSignatureState,
} = require(
    "../services/documentSignatureStatusService"
);

const {
    normalizePhone,
    maskPhone,
    sendSignatureSms,
} = require("../services/signatureSmsService");

const fs = require("node:fs/promises");
const path = require("node:path");

const { contractsRoot } =
    require("../config/storagePaths");

const {
    generatePepActivationDocument,
} = require("../services/pepActivationDocumentService");

const { notifyUser: notifyAddendumUser } =
    require("../services/notificationService");

// Addendum signature notifications
async function notifyAddendumSignature(req, result) {
    try {
        const contract = await Contract.findByPk(
            req.params.contractId
        );

        if (contract?.type !== "verified_addendum") return;

        const order = await Order.findByPk(contract.orderId);

        if (!order) return;

        const userId = Number(req.user.id);

        const recipientId =
            Number(order.creatorId) === userId
                ? order.executorId
                : order.creatorId;

        await notifyAddendumUser({
            userId: recipientId,
            type: result.addendumApplied
                ? "order_change_approve"
                : "order_change_agreement_created",

            title: result.addendumApplied
                ? "Изменения заказа согласованы"
                : "Предложены изменения заказа",

            body: result.addendumApplied
                ? "Обе стороны подписали соглашение. Стоимость обновлена."
                : "Получено подписанное предложение. Ознакомьтесь с условиями.",

            orderId: order.id,
            orderType: "regular",

            data: {
                contractId: String(contract.id),
                changeId: String(contract.metadata?.changeId || ""),
                creatorId: order.creatorId,
                executorId: order.executorId,
            },
        });

        const io = req.app.locals.io;

        for (const id of [
            order.creatorId,
            order.executorId,
        ]) {
            io?.to(`user_${id}`).emit(
                "activeOrdersUpdated",
                {
                    orderId: order.id,
                    orderType: "regular",
                }
            );
        }

    } catch (error) {
        console.error(
            "Addendum signature notification:",
            error.message
        );
    }
}

async function afterCompletionConfirmation(req, result) {
    try {
        const contract = await Contract.findByPk(
            req.params.contractId
        );

        if (
            contract?.type !==
                "verified_completion_confirmation" ||
            !result.fullySigned
        ) {
            return;
        }

        const order = await Order.findByPk(contract.orderId);

        if (!order) return;

        if (order.status === "completed") {
            try {
                const {
                    createVerifiedCompletionActIfEligible,
                } = require(
                    "../services/verifiedCompletionActService"
                );

                await createVerifiedCompletionActIfEligible(order);
            } catch (error) {
                console.error(
                    "Completion act generation:",
                    error.message
                );
            }
        }

        const io = req.app.locals.io;

        for (const id of [
            order.creatorId,
            order.executorId,
        ]) {
            io?.to(`user_${id}`).emit(
                "activeOrdersUpdated",
                {
                    orderId: order.id,
                    orderType: "regular",
                }
            );
        }

        const recipientId =
            Number(req.user.id) === Number(order.creatorId)
                ? order.executorId
                : order.creatorId;

        await notifyAddendumUser({
            userId: recipientId,
            type: order.status === "completed"
                ? "review_needed"
                : "order_completion_requested",

            title: order.status === "completed"
                ? "Заказ завершён"
                : "Подтвердите приёмку заказа",

            body: order.status === "completed"
                ? `Заказ №${order.id} завершён`
                : "Исполнитель подписал подтверждение выполнения",

            orderId: order.id,
            orderType: "regular",

            data: {
                creatorId: order.creatorId,
                executorId: order.executorId,
            },
        });

    } catch (error) {
        console.error(
            "Completion confirmation notification:",
            error.message
        );
    }
}

const router = express.Router();

const TTL_MS = 5 * 60 * 1000;
const COOLDOWN_MS = 60 * 1000;
const WINDOW_MS = 15 * 60 * 1000;
const MAX_SENDS = 3;
const MAX_ATTEMPTS = 5;

router.use(authenticateToken);

router.use((req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    next();
});

function fail(status, message) {
    return Object.assign(new Error(message), {
        httpStatus: status,
    });
}


function respondError(res, error) {
    if (error.httpStatus) {
        // Функция сознательно отключена.
        // Это не технический сбой сервера.
        const signingDisabled =
            error.httpStatus === 503 &&
            [
                "Электронное подписание пока не включено",
                "Электронное подписание не включено",
            ].includes(error.message);

        if (signingDisabled) {
            res.locals.cargoCampErrorReported = true;
        }

        return res.status(error.httpStatus).json({
            success: false,
            message: error.message,
        });
    }

    console.error(
        "Contract signing error:",
        error?.code ||
        error?.name ||
        "Error"
    );

    return res.status(500).json({
        success: false,
        message: "Ошибка обработки подписи",
    });
}


function getSecret() {
    const value = process.env.SIGNATURE_OTP_SECRET_HEX;

    if (!/^[0-9a-f]{64}$/i.test(value || "")) {
        throw fail(503, "Сервис подписания не настроен");
    }

    return Buffer.from(value, "hex");
}

function signingEnabled() {
    const policy = getSignaturePolicy();

    return (
        policy.enabled &&
        process.env.CARGOCAMP_SIGNATURE_SMS_ENABLED ===
        "true"
    );
}

function requireSigningEnabled() {
    if (!signingEnabled()) {
        throw fail(
            503,
            "Электронное подписание пока не включено"
        );
    }

    getSecret();

    if (!process.env.SMS_RU_API_ID) {
        throw fail(503, "SMS-провайдер не настроен");
    }
}

function hmac(value) {
    return crypto
        .createHmac("sha256", getSecret())
        .update(value)
        .digest("hex");
}

function safeHashEqual(a, b) {
    if (
        !/^[a-f0-9]{64}$/i.test(String(a || "")) ||
        !/^[a-f0-9]{64}$/i.test(String(b || ""))
    ) {
        return false;
    }

    return crypto.timingSafeEqual(
        Buffer.from(a, "hex"),
        Buffer.from(b, "hex")
    );
}

function codeHash({
                      contractId,
                      userId,
                      documentHash,
                      salt,
                      code,
                  }) {
    return hmac(
        [
            contractId,
            userId,
            documentHash,
            salt,
            code,
        ].join(":")
    );
}

function getIp(req) {
    return String(
        req.socket.remoteAddress || ""
    ).slice(0, 64) || null;
}

function getUa(req) {
    return String(
        req.get("user-agent") || ""
    ).slice(0, 1000) || null;
}

async function getContext(id, userId, transaction, lock) {
    const initial = await Contract.findByPk(id, {
        transaction,
    });

    if (lock && transaction && initial?.orderId != null) {
        await Order.findByPk(initial.orderId, {
            transaction,
            lock: transaction.LOCK.UPDATE,
        });
    }

    const contract = lock && transaction
        ? await Contract.findByPk(id, {
            transaction,
            lock: transaction.LOCK.UPDATE,
        })
        : initial;

    if (contract?.type === "pep_activation") {
        if (
            contract.orderId != null ||
            Number(contract.ownerUserId) !== userId
        ) {
            throw fail(404, "Документ не найден");
        }

        return {
            contract,
            order: null,
            partyRole: "applicant",
        };
    }

    if (
        !contract ||
        ![
            "verified_assignment",
            "verified_completion_act",
            "verified_completion_confirmation",
            "verified_addendum",
        ].includes(contract.type)
    ) {
        throw fail(404, "Документ не найден");
    }

    const order = await Order.findByPk(
        contract.orderId,
        {
            transaction,
            ...(lock && transaction
                ? { lock: transaction.LOCK.UPDATE }
                : {}),
        }
    );

    if (!order) {
        throw fail(404, "Договор не найден");
    }

    const creatorId = Number(order.creatorId);
    const executorId = Number(order.executorId);

    if (
        userId !== creatorId &&
        userId !== executorId
    ) {
        throw fail(404, "Договор не найден");
    }

    return {
        contract,
        order,
        partyRole:
            userId === creatorId
                ? "creator"
                : "executor",
    };
}


async function assertDocumentReadyForSigning(
    ctx,
    transaction = null
) {
    const { contract, order } = ctx;

    if (contract.type === "pep_activation") {
        return;
    }

    if (
        contract.type === "verified_completion_confirmation"
    ) {
        const snapshot = contract.metadata?.snapshot;

        const signerId = ctx.partyRole === "creator"
            ? Number(order.creatorId)
            : Number(order.executorId);

        if (
            !snapshot ||
            Number(contract.ownerUserId) !== signerId ||
            Number(snapshot.userId) !== signerId ||
            Number(snapshot.orderId) !== Number(order.id) ||
            snapshot.partyRole !== ctx.partyRole
        ) {
            throw fail(
                409,
                "Документ предназначен для другого участника"
            );
        }

        let confirmed = order.completedBy;

        if (typeof confirmed === "string") {
            try {
                confirmed = JSON.parse(confirmed);
            } catch {
                confirmed = [];
            }
        }

        if (
            order.status !== "active" ||
            contract.supersededAt ||
            (
                Array.isArray(confirmed) &&
                confirmed.map(Number).includes(signerId)
            )
        ) {
            throw fail(
                409,
                "Подтверждение больше недоступно для подписания"
            );
        }

        const { getOrderPayablePriceKopecks } =
            require("../services/orderPayablePriceService");

        if (
            Number(snapshot.payablePriceKopecks) !==
                getOrderPayablePriceKopecks(order)
        ) {
            throw fail(
                409,
                "Стоимость изменилась. Сформируйте новый документ"
            );
        }

        const assignment = await Contract.findByPk(
            contract.parentContractId,
            { transaction }
        );

        if (
            !assignment ||
            Number(assignment.orderId) !== Number(order.id) ||
            assignment.type !== "verified_assignment" ||
            assignment.status !== "fully_signed" ||
            !assignment.fullySignedAt ||
            assignment.supersededAt ||
            !safeHashEqual(
                assignment.documentHash,
                snapshot.assignmentHash
            )
        ) {
            throw fail(
                409,
                "Подписанный договор-задание недоступен"
            );
        }

        await assertVerifiedPdfIntegrity(assignment);

        return;
    }

    if (contract.type === "verified_addendum") {
        if (
            order.status !== "active" ||
            order.paymentType !== "cash"
        ) {
            throw fail(
                409,
                "Дополнительное соглашение недоступно для этого заказа"
            );
        }

        if (
            isOrderPriceLocked(order)
        ) {
            throw fail(
                409,
                "Нельзя подписать изменение после подтверждения завершения"
            );
        }

        const change = await OrderChangeRequest.findOne({
            where: {
                orderId: order.id,
                agreementContractId: contract.id,
                status: {
                    [Op.in]: [
                        "pending",
                        "approved_pending_agreement",
                    ],
                },
            },
            transaction,
        });

        if (!change) {
            throw fail(
                409,
                "Согласованное предложение не найдено"
            );
        }

        if (
            Number(order.finalPriceKopecks) !==
            Number(change.basePriceKopecks)
        ) {
            throw fail(
                409,
                "Согласованная цена заказа изменилась"
            );
        }

        const authorSignature = await ContractSignature.findOne({
            where: {
                contractId: contract.id,
                userId: change.proposedById,
                documentHash: contract.documentHash,
            },
            transaction,
        });

        const signerId = ctx.partyRole === "creator"
            ? Number(order.creatorId)
            : Number(order.executorId);

        if (
            signerId !== Number(change.proposedById) &&
            !authorSignature
        ) {
            throw fail(
                409,
                "Сначала предложение должен подписать его автор"
            );
        }

        const parent = await Contract.findByPk(
            contract.parentContractId,
            { transaction }
        );

        if (
            !parent ||
            Number(parent.orderId) !== Number(order.id) ||
            parent.type !== "verified_assignment" ||
            parent.status !== "fully_signed" ||
            !parent.fullySignedAt ||
            parent.supersededAt ||
            !safeHashEqual(
                parent.documentHash,
                contract.metadata?.snapshot?.parentHash
            )
        ) {
            throw fail(
                409,
                "Основной договор должен быть подписан обеими сторонами"
            );
        }

        const dispute = await Dispute.findOne({
            where: {
                orderId: order.id,
                orderType: "regular",
                status: {
                    [Op.in]: [
                        "open",
                        "in_review",
                        "waiting_creator",
                        "waiting_executor",
                    ],
                },
            },
            transaction,
        });

        if (dispute) {
            throw fail(
                409,
                "По заказу есть открытый спор"
            );
        }

        return;
    }


    if (
        contract.type ===
        "verified_assignment"
    ) {
        /*
         * Нельзя впервые оформлять договор
         * как подписанный до работы,
         * когда работа уже началась.
         */
        if (
            order.status !== "active" ||
            order.workEndedAt ||
            (
                Array.isArray(order.completedBy) &&
                order.completedBy.length > 0
            )
        ) {
            throw fail(
                409,
                "Подписание договора-задания недоступно после начала завершения заказа"
            );
        }

        if (contract.supersededAt) {
            throw fail(
                409,
                "Эта редакция договора заменена новой"
            );
        }

        // Prevent signing outdated assignment terms

        const agreedPrice = Number(
            contract.metadata?.snapshot?.terms?.priceKopecks
        );

        const currentPrice = Number(
            order.finalPriceKopecks
        );

        if (
            !Number.isSafeInteger(agreedPrice) ||
            agreedPrice <= 0 ||
            agreedPrice !== currentPrice
        ) {
            throw fail(
                409,
                "Условия заказа изменились. Требуется актуальный договор-задание."
            );
        }

        return;
    }

    if (
        contract.type !==
        "verified_completion_act"
    ) {
        throw fail(
            409,
            "Тип документа не поддерживается"
        );
    }

    if (order.status !== "completed") {
        throw fail(
            409,
            "Акт можно подписать после завершения заказа"
        );
    }

    const latestAct =
        await Contract.findOne({
            where: {
                orderId: order.id,
                type:
                    "verified_completion_act",
            },

            order: [
                ["version", "DESC"],
                ["id", "DESC"],
            ],

            transaction,
        });

    if (
        !latestAct ||
        String(latestAct.id) !==
        String(contract.id) ||
        contract.supersededAt
    ) {
        throw fail(
            409,
            "Для заказа существует более новая версия акта"
        );
    }

    /*
     * В подтверждённой сделке акт должен
     * быть связан с ранее подписанным
     * договором-заданием.
     */
    const assignment =
        await Contract.findOne({
            where: {
                orderId: order.id,
                type: "verified_assignment",
            },

            order: [
                ["version", "DESC"],
                ["id", "DESC"],
            ],

            transaction,
        });

    if (
        !assignment ||
        assignment.status !==
        "fully_signed" ||
        !assignment.fullySignedAt
    ) {
        throw fail(
            409,
            "Перед подписанием акта требуется подписанный договор-задание"
        );
    }

    /*
     * Отметка order.completed — не то же
     * самое, что приёмка без замечаний.
     */
    const decision =
        await ContractEvent.findOne({
            where: {
                contractId: contract.id,
                eventType:
                    "act_customer_decision",
            },

            order: [
                ["id", "DESC"],
            ],

            transaction,
        });

    if (
        !decision ||
        decision.metadata?.decision !==
        "accepted" ||
        Number(decision.actorUserId) !==
        Number(order.creatorId) ||
        !safeHashEqual(
            decision.metadata?.documentHash,
            contract.documentHash
        )
    ) {
        throw fail(
            409,
            "Заказчик ещё не принял эту версию акта без замечаний"
        );
    }

}


async function activeIdentity(
    userId,
    transaction
) {
    return getCurrentVerifiedIdentity(
        userId,
        { transaction }
    );
}

async function prerequisites(ctx, userId, transaction) {
    const policy = getSignaturePolicy();

    await requireArchivedSignaturePolicy(
        policy,
        { transaction }
    );

    if (ctx.contract.type === "pep_activation") {
        const identity = await activeIdentity(
            userId,
            transaction
        );

        const agreement =
            await ElectronicSignatureAgreement.findOne({
                where: {
                    userId,
                    jurisdiction: policy.jurisdiction,
                    policyCode: policy.code,
                    policyVersion: policy.version,
                },
                transaction,
            });

        if (!identity || !agreement) {
            throw fail(
                403,
                "Требуется проверка личности и принятие правил ПЭП"
            );
        }

        if (!safeHashEqual(
            agreement.policySha256,
            policy.sha256
        )) {
            throw fail(409, "Редакция правил изменилась");
        }

        const snapshot = ctx.contract.metadata || {};

        if (
            String(snapshot.verificationId) !==
                String(identity.id) ||
            String(snapshot.agreementId) !==
                String(agreement.id) ||
            !safeHashEqual(
                snapshot.policySha256,
                policy.sha256
            )
        ) {
            throw fail(
                409,
                "Данные заявления изменились. Сформируйте новое заявление."
            );
        }

        const user = await User.findByPk(userId, {
            transaction,
        });

        const enrollment = await getActivePepEnrollment({
            userId,
            policy,
            phone: user?.phone,
            verification: identity,
            transaction,
            lock: Boolean(transaction),
        });

        if (enrollment) {
            throw fail(409, "ПЭП уже активирована");
        }

        return {
            policy,
            identity,
            agreement,
        };
    }

    const [customerIdentity, executorIdentity, agreement] =
        await Promise.all([
            activeIdentity(ctx.order.creatorId, transaction),
            activeIdentity(ctx.order.executorId, transaction),
            ElectronicSignatureAgreement.findOne({
                where: {
                    userId,
                    jurisdiction: policy.jurisdiction,
                    policyCode: policy.code,
                    policyVersion: policy.version,
                },
                transaction,
            }),
        ]);

    if (!customerIdentity || !executorIdentity) {
        throw fail(
            403,
            "Подтверждение личности одной из сторон недействительно"
        );
    }

    if (
        !agreement ||
        !safeHashEqual(
            agreement.policySha256,
            policy.sha256
        )
    ) {
        throw fail(
            403,
            "Необходимо принять действующие правила электронной подписи"
        );
    }

    return {
        policy,
        agreement,
        identity:
            ctx.partyRole === "creator"
                ? customerIdentity
                : executorIdentity,
    };
}


async function getActivePepEnrollment({
                                          userId,
                                          policy,
                                          phone,
                                          verification,
                                          transaction = null,
                                          lock = false,
                                      }) {
    if (
        !policy.enabled ||
        !verification ||
        !/^[a-f0-9]{64}$/i.test(
            process.env.SIGNATURE_OTP_SECRET_HEX || ""
        )
    ) {
        return null;
    }

    const enrollment = await PepEnrollment.findOne({
        where: { userId },
        transaction,
        ...(lock && transaction
            ? { lock: transaction.LOCK.UPDATE }
            : {}),
    });

    if (
        !enrollment ||
        enrollment.revokedAt ||
        !isFutureTimestamp(enrollment.expiresAt) ||
        enrollment.policyCode !== policy.code ||
        enrollment.policyVersion !== policy.version ||
        !safeHashEqual(enrollment.policySha256, policy.sha256) ||
        Number(enrollment.verificationId) !==
        Number(verification.id)
    ) {
        return null;
    }

    let normalizedPhone;

    try {
        normalizedPhone = normalizePhone(phone);
    } catch {
        return null;
    }

    const fingerprint = hmac(`phone:${normalizedPhone}`);

    if (
        !safeHashEqual(
            enrollment.phoneFingerprint,
            fingerprint
        )
    ) {
        return null;
    }

    return enrollment;
}

async function hasRecentSigningSession(
    req,
    transaction = null
) {
    if (
        req.user?.scope !== "user" ||
        !req.user?.sid
    ) {
        return false;
    }

    const session = await AuthSession.findByPk(
        req.user.sid,
        {
            ...(transaction
                ? {
                    transaction,
                    lock: transaction.LOCK.UPDATE,
                }
                : {}),
        }
    );

    if (
        !session ||
        session.scope !== "user" ||
        Number(session.userId) !== Number(req.user.id) ||
        session.revokedAt ||

        !isFutureTimestamp(session.expiresAt) ||
        !isFutureTimestamp(session.absoluteExpiresAt)

    ) {
        return false;
    }

    const sessionAge =
        Date.now() - new Date(session.createdAt).getTime();

    return Number.isFinite(sessionAge) &&
        sessionAge >= 0 &&
        sessionAge <= 7 * 24 * 60 * 60 * 1000;
}


function requireUnsigned(contract) {

    if (
        !["2", "3", "4", "5"].includes(
            String(contract.templateVersion)
        )
    ) {
        throw fail(
            409,
            "Для этого договора требуется новая версия документа"
        );
    }

    if (
        !["draft", "partially_signed"].includes(
            contract.status
        ) ||
        contract.fullySignedAt ||
        contract.supersededAt
    ) {
        throw fail(
            409,
            "Документ больше не доступен для подписания"
        );
    }
}

/*
 * GET /api/contracts/signing/:contractId/status
 */

/*
 * GET /api/contracts/signing/pep-status
 *
 * Статус ПЭП авторизованного пользователя.
 */



router.post("/pep-activation/document", async (req, res) => {
    try {
        requireSigningEnabled();

        const userId = Number(req.user.id);

        const contract = await sequelize.transaction(
            async transaction => {
                const user = await User.findByPk(userId, {
                    transaction,
                    lock: transaction.LOCK.UPDATE,
                });

                if (!user) {
                    throw fail(401, "Пользователь не найден");
                }

                const policy = getSignaturePolicy();

                await requireArchivedSignaturePolicy(
                    policy,
                    { transaction }
                );

                const phone = normalizePhone(user.phone);

                const identity = await activeIdentity(
                    userId,
                    transaction
                );

                const agreement =
                    await ElectronicSignatureAgreement.findOne({
                        where: {
                            userId,
                            jurisdiction: policy.jurisdiction,
                            policyCode: policy.code,
                            policyVersion: policy.version,
                        },
                        transaction,
                    });

                if (
                    !identity ||
                    !agreement ||
                    !safeHashEqual(
                        agreement.policySha256,
                        policy.sha256
                    )
                ) {
                    throw fail(
                        403,
                        "Подтвердите личность и примите правила ПЭП"
                    );
                }

                const active = await getActivePepEnrollment({
                    userId,
                    policy,
                    phone,
                    verification: identity,
                    transaction,
                    lock: true,
                });

                if (active) {
                    throw fail(409, "ПЭП уже активирована");
                }

                const previous = await Contract.findOne({
                    where: {
                        ownerUserId: userId,
                        type: "pep_activation",
                        status: "draft",
                        supersededAt: null,
                    },
                    order: [["id", "DESC"]],
                    transaction,
                });

                if (previous) {
                    const snapshot = previous.metadata || {};

                    if (
                        String(snapshot.verificationId) ===
                            String(identity.id) &&
                        String(snapshot.agreementId) ===
                            String(agreement.id) &&
                        safeHashEqual(
                            snapshot.policySha256,
                            policy.sha256
                        )
                    ) {
                        await assertVerifiedPdfIntegrity(
                            previous
                        );

                        return previous;
                    }
                }

                const recentCount = await Contract.count({
                    where: {
                        ownerUserId: userId,
                        type: "pep_activation",
                        createdAt: {
                            [Op.gte]: new Date(
                                Date.now() - WINDOW_MS
                            ),
                        },
                    },
                    transaction,
                });

                if (recentCount >= 3) {
                    throw fail(
                        429,
                        "Слишком много заявлений. Повторите позже."
                    );
                }

                const snapshot = {
                    userId,
                    documentNumber:
                        "CC-PEP-" + crypto.randomUUID(),
                    verificationId: String(identity.id),
                    agreementId: String(agreement.id),
                    generatedAt: new Date().toISOString(),
                    policyVersion: policy.version,
                    policySha256: policy.sha256,
                };

                const document =
                    await generatePepActivationDocument(
                        snapshot
                    );

                const saved = await Contract.create({
                    orderId: null,
                    ownerUserId: userId,
                    type: "pep_activation",
                    version: 1,
                    status: "draft",
                    documentNumber: snapshot.documentNumber,
                    jurisdiction: policy.jurisdiction,
                    templateCode: "pep_activation",
                    templateVersion: "2",
                    storageKey: document.storageKey,
                    documentHash: document.documentHash,
                    metadata: snapshot,
                }, { transaction });

                await ContractEvent.create({
                    contractId: saved.id,
                    actorUserId: userId,
                    actorRole: "applicant",
                    eventType: "document_created",
                    eventAt: new Date(),
                    metadata: {
                        documentHash: saved.documentHash,
                        policyVersion: policy.version,
                    },
                }, { transaction });

                return saved;
            }
        );

        return res.json({
            success: true,
            contractId: String(contract.id),
            documentNumber: contract.documentNumber,
            documentHash: contract.documentHash,
        });

    } catch (error) {
        return respondError(res, error);
    }
});

router.get("/pep-activation/document/:id", async (req, res) => {
    try {
        const userId = Number(req.user.id);

        const ctx = await getContext(
            req.params.id,
            userId
        );

        if (ctx.contract.type !== "pep_activation") {
            throw fail(404, "Документ не найден");
        }

        await assertVerifiedPdfIntegrity(ctx.contract);

        const pdf = await fs.readFile(
            path.join(
                contractsRoot,
                ctx.contract.storageKey
            )
        );

        res.setHeader("Content-Type", "application/pdf");

        res.setHeader(
            "Content-Disposition",
            'inline; filename="CargoCamp-PEP.pdf"'
        );

        return res.send(pdf);

    } catch (error) {
        return respondError(res, error);
    }
});

router.get("/pep-status", async (req, res) => {
    try {
        const userId = Number(req.user.id);
        const policy = getSignaturePolicy();

        await requireArchivedSignaturePolicy(policy);

        const [user, verification, agreement] =
            await Promise.all([
                User.findByPk(userId, {
                    attributes: ["phone"],
                }),

                activeIdentity(userId),

                ElectronicSignatureAgreement.findOne({
                    where: {
                        userId,
                        jurisdiction: policy.jurisdiction,
                        policyCode: policy.code,
                        policyVersion: policy.version,
                    },
                }),
            ]);

        const accepted = Boolean(agreement) &&
            safeHashEqual(
                agreement.policySha256,
                policy.sha256
            );

        let phone = null;

        try {
            phone = normalizePhone(user?.phone);
        } catch {
            // Отсутствие действующего номера.
        }

        const enrollment =
            accepted && verification && phone
                ? await getActivePepEnrollment({
                    userId,
                    policy,
                    phone,
                    verification,
                })
                : null;

        const enabled =
            signingEnabled() &&
            Boolean(process.env.SMS_RU_API_ID) &&
            /^[a-f0-9]{64}$/i.test(
                process.env.SIGNATURE_OTP_SECRET_HEX || ""
            );

        return res.json({
            success: true,

            enabled,
            accepted,

            identityVerified: Boolean(verification),
            phoneAvailable: Boolean(phone),

            maskedPhone:
                phone ? maskPhone(phone) : null,

            active: Boolean(enrollment),

            activatedAt:
                enrollment?.activatedAt || null,

            expiresAt:
                enrollment?.expiresAt || null,

            policyVersion: policy.version,
        });

    } catch (error) {
        return respondError(res, error);
    }
});

router.get("/:contractId/status", async (req, res) => {
    try {
        const userId = Number(req.user.id);

        const ctx = await getContext(
            req.params.contractId,
            userId
        );

        let blockedReason = null;

        try {
            await assertDocumentReadyForSigning(
                ctx
            );
        } catch (error) {
            if (error.httpStatus === 409) {
                blockedReason = error.message;
            } else {
                throw error;
            }
        }

        const signatures = await ContractSignature.findAll({
            where: { contractId: ctx.contract.id },
            attributes: ["userId", "signedAt"],
        });

        const mySigned = signatures.some(
            (item) => Number(item.userId) === userId
        );

        const otherSigned = signatures.some(
            (item) =>
                Number(item.userId) !== userId
        );

        const currentUser = await User.findByPk(userId, {
            attributes: ["phone"],
        });

        let phone = null;

        try {
            phone = normalizePhone(currentUser?.phone);
        } catch {
            // Некорректный номер блокирует подписание.
        }

        const policy = getSignaturePolicy();

        await requireArchivedSignaturePolicy(
            policy
        );

        const agreement =
            await ElectronicSignatureAgreement.findOne({
                where: {
                    userId,
                    jurisdiction: policy.jurisdiction,
                    policyCode: policy.code,
                    policyVersion: policy.version,
                },
            });

        const accepted = Boolean(agreement) &&
            safeHashEqual(
                agreement.policySha256,
                policy.sha256
            );

        const identities =
            ctx.contract.type === "pep_activation"
                ? [await activeIdentity(userId)]
                : await Promise.all([
                    activeIdentity(ctx.order.creatorId),
                    activeIdentity(ctx.order.executorId),
                ]);

        const identitiesValid =
            identities.every(Boolean);

        const enabled =
            signingEnabled() &&
            Boolean(process.env.SMS_RU_API_ID) &&
            /^[a-f0-9]{64}$/i.test(
                process.env.SIGNATURE_OTP_SECRET_HEX || ""
            );


        const myIdentity =
            ctx.contract.type === "pep_activation" ||
            ctx.partyRole === "creator"
                ? identities[0]
                : identities[1];

        const pepEnrollment =
            await getActivePepEnrollment({
                userId,
                policy,
                phone,
                verification: myIdentity,
            });

        const recentSession =
            await hasRecentSigningSession(req);

        const signingMethod =
            ctx.contract.type === "pep_activation"
                ? "sms"
                : pepEnrollment
                    ? recentSession
                        ? "click"
                        : "reauth"
                    : "sms";


        const pending = await SignatureChallenge.findOne({
            where: {
                contractId: ctx.contract.id,
                userId,
                status: "pending",
                expiresAt: { [Op.gt]: new Date() },
            },
            order: [["createdAt", "DESC"]],
            attributes: [
                "id",
                "expiresAt",
                "recipientMasked",
            ],
        });

        return res.json({
            success: true,
            enabled: enabled || (
                policy.enabled && Boolean(pepEnrollment)
            ),
            signingMethod,
            pepActivatedAt:
                pepEnrollment?.activatedAt || null,
            pepExpiresAt:
                pepEnrollment?.expiresAt || null,
            accepted,
            identitiesValid,
            mySigned,
            otherSigned,
            blockedReason,
            contractStatus: ctx.contract.status,
            maskedPhone: phone ? maskPhone(phone) : null,
            canSign:
                (
                    signingMethod === "click" ||
                    (signingMethod === "sms" && enabled)
                ) &&
                accepted &&
                identitiesValid &&
                Boolean(phone) &&
                !blockedReason &&
                !mySigned &&
                ["2", "3", "4", "5"].includes(
                    String(ctx.contract.templateVersion)
                ) &&
                ["draft", "partially_signed"].includes(
                    ctx.contract.status
                ) &&
                !ctx.contract.supersededAt,

            pendingChallenge: pending
                ? {
                    id: pending.id,
                    expiresAt: pending.expiresAt,
                    maskedPhone: pending.recipientMasked,
                }
                : null,
        });

    } catch (error) {
        return respondError(res, error);
    }
});

/*
 * POST /api/contracts/signing/:contractId/request-code
 *
 * {
 *   documentHash: "...",
 *   intentConfirmed: true
 * }
 */
router.post("/:contractId/request-code", async (req, res) => {
    try {
        requireSigningEnabled();

        if (req.body?.intentConfirmed !== true) {
            throw fail(
                400,
                "Подтвердите намерение подписать документ"
            );
        }

        const userId = Number(req.user.id);

        const existingCtx = await getContext(
            req.params.contractId,
            userId
        );

        requireUnsigned(existingCtx.contract);

        await assertDocumentReadyForSigning(
            existingCtx
        );

        if (
            !safeHashEqual(
                req.body?.documentHash,
                existingCtx.contract.documentHash
            )
        ) {
            throw fail(
                409,
                "Версия PDF изменилась. Обновите карточку."
            );
        }

        await assertVerifiedPdfIntegrity(
            existingCtx.contract
        );

        const code = String(
            crypto.randomInt(100000, 1000000)
        );

        const prepared = await sequelize.transaction(
            async (transaction) => {
                const ctx = await getContext(
                    req.params.contractId,
                    userId,
                    transaction,
                    true
                );

                const user = await User.findByPk(userId, {
                    transaction,
                    lock: transaction.LOCK.UPDATE,
                });

                if (!user) {
                    throw fail(401, "Пользователь не найден");
                }

                const phone = normalizePhone(user.phone);

                requireUnsigned(ctx.contract);

                await assertDocumentReadyForSigning(
                    ctx,
                    transaction
                );

                if (
                    !safeHashEqual(
                        existingCtx.contract.documentHash,
                        ctx.contract.documentHash
                    )
                ) {
                    throw fail(409, "Документ изменился");
                }

                const prereq = await prerequisites(
                    ctx,
                    userId,
                    transaction
                );

                const priorSignature =
                    await ContractSignature.findOne({
                        where: {
                            contractId: ctx.contract.id,
                            userId,
                        },
                        transaction,
                    });

                if (priorSignature) {
                    throw fail(409, "Вы уже подписали документ");
                }

                const now = new Date();

                const lastAttempt =
                    await SignatureChallenge.findOne({
                        where: {
                            userId,
                            createdAt: {
                                [Op.gte]: new Date(
                                    now.getTime() - COOLDOWN_MS
                                ),
                            },
                        },
                        order: [["createdAt", "DESC"]],
                        transaction,
                    });

                if (lastAttempt) {
                    throw fail(
                        429,
                        "Повторная отправка возможна через минуту"
                    );
                }

                const fingerprint = hmac(`phone:${phone}`);

                const sendCount =
                    await SignatureChallenge.count({
                        where: {
                            recipientFingerprint: fingerprint,
                            createdAt: {
                                [Op.gte]: new Date(
                                    now.getTime() - WINDOW_MS
                                ),
                            },
                        },
                        transaction,
                    });

                if (sendCount >= MAX_SENDS) {
                    throw fail(
                        429,
                        "Превышен лимит SMS. Повторите позже."
                    );
                }

                await SignatureChallenge.update(
                    { status: "superseded" },
                    {
                        where: {
                            contractId: ctx.contract.id,
                            userId,
                            status: {
                                [Op.in]: ["pending", "sending"],
                            },
                        },
                        transaction,
                    }
                );

                const salt =
                    crypto.randomBytes(16).toString("hex");

                const challenge =
                    await SignatureChallenge.create(
                        {
                            contractId: ctx.contract.id,
                            userId,
                            agreementId: prereq.agreement.id,
                            partyRole: ctx.partyRole,
                            method: "otp_sms",
                            documentHash:
                            ctx.contract.documentHash,
                            codeSalt: salt,
                            codeHash: codeHash({
                                contractId: ctx.contract.id,
                                userId,
                                documentHash:
                                ctx.contract.documentHash,
                                salt,
                                code,
                            }),
                            recipientFingerprint: fingerprint,
                            recipientMasked: maskPhone(phone),
                            status: "sending",
                            attemptsCount: 0,
                            maxAttempts: MAX_ATTEMPTS,
                            expiresAt: new Date(
                                now.getTime() + TTL_MS
                            ),
                            ipAddress: getIp(req),
                            userAgent: getUa(req),
                        },
                        { transaction }
                    );

                return {
                    challengeId: challenge.id,
                    phone,
                    documentNumber:
                    ctx.contract.documentNumber,
                };
            }
        );

        try {
            const sent = await sendSignatureSms({
                phone: prepared.phone,
                code,
                documentNumber: prepared.documentNumber,
            });

            const [updated] = await SignatureChallenge.update(
                {
                    status: "pending",
                    providerReference:
                    sent.providerReference,
                },
                {
                    where: {
                        id: prepared.challengeId,
                        status: "sending",
                    },
                }
            );

            if (updated !== 1) {
                throw fail(
                    409,
                    "Запрос подтверждения уже неактуален"
                );
            }

            return res.json({
                success: true,
                challengeId: prepared.challengeId,
                maskedPhone: sent.maskedPhone,
                expiresInSec: TTL_MS / 1000,
            });

        } catch (sendError) {
            await SignatureChallenge.update(
                { status: "failed" },
                {
                    where: {
                        id: prepared.challengeId,
                        status: "sending",
                    },
                }
            );

            throw fail(
                502,
                "Не удалось отправить SMS для подписания"
            );
        }

    } catch (error) {
        return respondError(res, error);
    }
});

/*
 * POST /api/contracts/signing/:contractId/confirm-code
 *
 * {
 *   challengeId: 123,
 *   code: "123456",
 *   documentHash: "..."
 * }
 */
router.post("/:contractId/confirm-code", async (req, res) => {
    try {
        requireSigningEnabled();

        const userId = Number(req.user.id);
        const code = String(req.body?.code || "");

        if (!/^\d{6}$/.test(code)) {
            throw fail(400, "Введите шестизначный SMS-код");
        }

        const challengeId = Number(req.body?.challengeId);

        if (
            !Number.isSafeInteger(challengeId) ||
            challengeId <= 0
        ) {
            throw fail(400, "Некорректный запрос подписи");
        }

        const ctxBefore = await getContext(
            req.params.contractId,
            userId
        );

        requireUnsigned(ctxBefore.contract);

        await assertDocumentReadyForSigning(
            ctxBefore
        );

        if (
            !safeHashEqual(
                req.body?.documentHash,
                ctxBefore.contract.documentHash
            )
        ) {
            throw fail(409, "Документ изменился");
        }

        await assertVerifiedPdfIntegrity(
            ctxBefore.contract
        );

        const result = await sequelize.transaction(
            async (transaction) => {
                const ctx = await getContext(
                    req.params.contractId,
                    userId,
                    transaction,
                    true
                );

                requireUnsigned(ctx.contract);

                await assertDocumentReadyForSigning(
                    ctx,
                    transaction
                );

                const challenge =
                    await SignatureChallenge.findOne({
                        where: {
                            id: challengeId,
                            contractId: ctx.contract.id,
                            userId,
                        },
                        transaction,
                        lock: transaction.LOCK.UPDATE,
                    });

                if (
                    !challenge ||
                    challenge.status !== "pending"
                ) {
                    return {
                        httpStatus: 409,
                        message:
                            "Запрос подписи неактивен",
                    };
                }

                const now = new Date();

                if (new Date(challenge.expiresAt) <= now) {
                    challenge.status = "expired";
                    await challenge.save({ transaction });

                    return {
                        httpStatus: 410,
                        message: "Срок действия кода истёк",
                    };
                }

                if (
                    !safeHashEqual(
                        challenge.documentHash,
                        ctx.contract.documentHash
                    ) ||
                    !safeHashEqual(
                        ctxBefore.contract.documentHash,
                        ctx.contract.documentHash
                    )
                ) {
                    return {
                        httpStatus: 409,
                        message: "Версия документа изменилась",
                    };
                }

                const user = await User.findByPk(
                    userId,
                    {
                        transaction,
                        lock: transaction.LOCK.UPDATE,
                    }
                );

                const phone = normalizePhone(user?.phone);

                if (
                    !safeHashEqual(
                        challenge.recipientFingerprint,
                        hmac(`phone:${phone}`)
                    )
                ) {
                    return {
                        httpStatus: 409,
                        message:
                            "Номер телефона изменился",
                    };
                }

                const prereq = await prerequisites(
                    ctx,
                    userId,
                    transaction
                );

                if (
                    Number(challenge.agreementId) !==
                    Number(prereq.agreement.id)
                ) {
                    return {
                        httpStatus: 409,
                        message:
                            "Соглашение о подписи изменилось",
                    };
                }

                const alreadySigned =
                    await ContractSignature.findOne({
                        where: {
                            contractId: ctx.contract.id,
                            userId,
                        },
                        transaction,
                    });

                if (alreadySigned) {
                    return {
                        httpStatus: 409,
                        message:
                            "Документ уже подписан вами",
                    };
                }

                const expectedCodeHash = codeHash({
                    contractId: ctx.contract.id,
                    userId,
                    documentHash: ctx.contract.documentHash,
                    salt: challenge.codeSalt,
                    code,
                });

                if (
                    !safeHashEqual(
                        challenge.codeHash,
                        expectedCodeHash
                    )
                ) {
                    challenge.attemptsCount += 1;

                    if (
                        challenge.attemptsCount >=
                        challenge.maxAttempts
                    ) {
                        challenge.status = "blocked";
                    }

                    await challenge.save({ transaction });

                    return {
                        httpStatus: 400,
                        message:
                            "Неверный код или исчерпаны попытки",
                    };
                }

                const savedSignature = await ContractSignature.create(
                    {
                        contractId: ctx.contract.id,
                        userId,
                        partyRole: ctx.partyRole,
                        method: "otp_sms",
                        documentHash:
                        ctx.contract.documentHash,
                        signedAt: now,
                        ipAddress: getIp(req),
                        userAgent: getUa(req),
                        verificationId:
                        prereq.identity.id,
                        verificationSnapshot: {
                            id: String(
                                prereq.identity.id
                            ),
                            verifiedAt:
                            prereq.identity.verifiedAt,
                            expiresAt:
                            prereq.identity.expiresAt,
                        },
                        signaturePolicyCode:
                        prereq.policy.code,
                        signaturePolicyVersion:
                        prereq.policy.version,
                        externalReference:
                        challenge.providerReference,
                        evidence: {
                            challengeId:
                                String(challenge.id),
                            agreementId:
                                String(prereq.agreement.id),
                            policySha256:
                            prereq.policy.sha256,
                            recipientFingerprint:
                            challenge.recipientFingerprint,
                        },
                    },
                    { transaction }
                );

                challenge.status = "consumed";
                challenge.verifiedAt = now;
                challenge.consumedAt = now;

                await challenge.save({ transaction });


                // Успешная SMS-подпись одновременно
                // подтверждает подключение ПЭП.
                // Срок действия — 180 дней.
                const pepExpiresAt = new Date(
                    now.getTime() + 180 * 24 * 60 * 60 * 1000
                );


                const previousEnrollment = await PepEnrollment.findOne({
                    where: { userId },
                    transaction,
                    lock: transaction.LOCK.UPDATE,
                });

                await ActionLog.create(
                    {
                        actorUserId: userId,
                        actorRole: "user",

                        actionType: previousEnrollment
                            ? "pep_enrollment_reactivated"
                            : "pep_enrollment_activated",

                        entityType: "user",
                        entityId: userId,

                        ip: getIp(req),
                        ua: getUa(req),

                        meta: {
                            method: "otp_sms",
                            contractId: String(ctx.contract.id),

                            bootstrapSignatureId:
                                String(savedSignature.id),

                            bootstrapChallengeId:
                                String(challenge.id),

                            agreementId:
                                String(prereq.agreement.id),

                            identityVerificationId:
                                String(prereq.identity.id),

                            policyVersion:
                            prereq.policy.version,

                            policySha256:
                            prereq.policy.sha256,

                            activatedAt:
                                now.toISOString(),

                            expiresAt:
                                pepExpiresAt.toISOString(),

                            previousEnrollment: previousEnrollment
                                ? {
                                    id: String(previousEnrollment.id),

                                    bootstrapSignatureId:
                                        String(
                                            previousEnrollment.bootstrapSignatureId
                                        ),

                                    activatedAt:
                                    previousEnrollment.activatedAt,

                                    expiresAt:
                                    previousEnrollment.expiresAt,

                                    revokedAt:
                                    previousEnrollment.revokedAt,

                                    revokeReason:
                                    previousEnrollment.revokeReason,
                                }
                                : null,
                        },
                    },
                    { transaction }
                );


                await PepEnrollment.upsert(
                    {
                        userId,
                        agreementId: prereq.agreement.id,
                        verificationId: prereq.identity.id,
                        bootstrapSignatureId: savedSignature.id,
                        bootstrapChallengeId: challenge.id,

                        policyCode: prereq.policy.code,
                        policyVersion: prereq.policy.version,
                        policySha256: prereq.policy.sha256,

                        // Отпечаток телефона уже получен
                        // при отправке проверенного SMS.
                        phoneFingerprint:
                        challenge.recipientFingerprint,

                        activatedAt: now,
                        expiresAt: pepExpiresAt,

                        revokedAt: null,
                        revokedBy: null,
                        revokeReason: null,
                    },
                    { transaction }
                );


                if (ctx.contract.type === "pep_activation") {
                    ctx.contract.status = "fully_signed";
                    ctx.contract.fullySignedAt = now;
                    ctx.contract.finalizedAt = now;

                    await ctx.contract.save({
                        transaction
                    });

                    await ContractEvent.create({
                        contractId: ctx.contract.id,
                        actorUserId: userId,
                        actorRole: "applicant",
                        eventType: "signature_confirmed",
                        eventAt: now,
                        metadata: {
                            challengeId: String(challenge.id),
                            documentHash:
                                ctx.contract.documentHash,
                            fullySigned: true,
                        },
                    }, { transaction });

                    return {
                        success: true,
                        fullySigned: true,
                        contractStatus: "fully_signed",
                        pepActivated: true,
                        pepExpiresAt,
                        addendumApplied: false,
                    };
                }

                const { fullySigned } =
                    await getDocumentSignatureState({
                        ContractSignature,
                        contract: ctx.contract,
                        order: ctx.order,
                        transaction,
                    });

                ctx.contract.status = fullySigned
                    ? "fully_signed"
                    : "partially_signed";

                if (fullySigned) {
                    ctx.contract.fullySignedAt = now;
                    ctx.contract.finalizedAt = now;
                }

                await ctx.contract.save({ transaction });


                if (
                    fullySigned &&
                    ctx.contract.type ===
                        "verified_completion_confirmation"
                ) {
                    const snapshot =
                        ctx.contract.metadata.snapshot;

                    const {
                        submitInitialCompletion,
                    } = require(
                        "../services/orderCompletionWorkflowService"
                    );

                    await submitInitialCompletion({
                        orderId: Number(ctx.order.id),
                        userId,

                        completion: {
                            workConfirmed: true,
                            qualityDecision:
                                snapshot.qualityDecision,
                            remarks: null,
                            cashStatus:
                                snapshot.cashStatus,
                            cashAmountKopecks:
                                snapshot.cashAmountKopecks,
                            acceptedPriceKopecks:
                                snapshot.acceptedPriceKopecks,
                            payoutAuthorized: false,
                            confirmationContractId:
                                String(ctx.contract.id),
                        },

                        ipAddress: getIp(req),
                        userAgent: getUa(req),

                        existingTransaction: transaction,
                    });
                }

                let addendumApplied = false;

                if (
                    fullySigned &&
                    ctx.contract.type === "verified_addendum"
                ) {
                    const orderForUpdate = await Order.findByPk(
                        ctx.order.id,
                        {
                            transaction,
                            lock: transaction.LOCK.UPDATE,
                        }
                    );

                    const change = await OrderChangeRequest.findOne({
                        where: {
                            orderId: ctx.order.id,
                            agreementContractId: ctx.contract.id,
                            status: {
                    [Op.in]: [
                        "pending",
                        "approved_pending_agreement",
                    ],
                },
                        },
                        transaction,
                        lock: transaction.LOCK.UPDATE,
                    });

                    if (!change) {
                        throw fail(
                            409,
                            "Согласованное изменение заказа не найдено"
                        );
                    }

                    if (
                        !orderForUpdate ||
                        orderForUpdate.status !== "active" ||
                        orderForUpdate.paymentType !== "cash" ||
                        isOrderPriceLocked(orderForUpdate) ||
                        Number(orderForUpdate.finalPriceKopecks) !==
                        Number(change.basePriceKopecks)
                    ) {
                        throw fail(
                            409,
                            "Условия заказа изменились. Применение новой цены невозможно."
                        );
                    }

                    orderForUpdate.finalPriceKopecks =
                        Number(change.proposedPriceKopecks);

                    orderForUpdate.proposedSum = Math.round(
                        Number(change.proposedPriceKopecks) / 100
                    );

                    await orderForUpdate.save({ transaction });

                    change.status = "applied";
                    change.appliedAt = now;

                    if (!change.respondedAt) {
                        change.respondedById = userId;
                        change.respondedAt = now;
                    }

                    await change.save({ transaction });

                    await ContractEvent.create(
                        {
                            contractId: ctx.contract.id,
                            actorUserId: null,
                            actorRole: "system",
                            eventType: "addendum_applied",
                            eventAt: now,
                            metadata: {
                                changeId: String(change.id),
                                basePriceKopecks:
                                change.basePriceKopecks,
                                newPriceKopecks:
                                change.proposedPriceKopecks,
                                documentHash:
                                ctx.contract.documentHash,
                            },
                        },
                        { transaction }
                    );

                    addendumApplied = true;
                }


                await ContractEvent.create(
                    {
                        contractId: ctx.contract.id,
                        actorUserId: userId,
                        actorRole: ctx.partyRole,
                        eventType:
                            "signature_confirmed",
                        eventAt: now,
                        metadata: {
                            challengeId:
                                String(challenge.id),
                            documentHash:
                            ctx.contract.documentHash,
                            fullySigned,
                        },
                    },
                    { transaction }
                );

                await ActionLog.create(
                    {
                        actorUserId: userId,
                        actorRole: "user",
                        actionType:
                            "verified_contract_signed",
                        entityType: "order",
                        entityId: ctx.order.id,
                        orderId: ctx.order.id,
                        ip: getIp(req),
                        ua: getUa(req),
                        meta: {
                            contractId:
                                String(ctx.contract.id),
                            fullySigned,
                        },
                    },
                    { transaction }
                );

                return {
                    success: true,
                    fullySigned,
                    contractStatus: ctx.contract.status,
                    addendumApplied,
                    orderId: ctx.order.id,
                };
            }
        );

        if (result.httpStatus) {
            return res.status(result.httpStatus).json({
                success: false,
                message: result.message,
            });
        }


        await notifyAddendumSignature(req, result);
        await afterCompletionConfirmation(req, result);

        if (result.addendumApplied) {
            const io = req.app.locals.io;

            if (io) {
                const updatedOrder = await Order.findByPk(result.orderId, {
                    attributes: [
                        "creatorId",
                        "executorId",
                    ],
                });

                if (updatedOrder) {
                    for (const id of [
                        updatedOrder.creatorId,
                        updatedOrder.executorId,
                    ]) {
                        io.to(`user_${id}`).emit(
                            "activeOrdersUpdated",
                            {
                                orderId: result.orderId,
                                orderType: "regular",
                                reason: "addendum_applied",
                            }
                        );
                    }
                }
            }
        }

        return res.json(result);

    } catch (error) {
        return respondError(res, error);
    }
});


// Подписание документа кнопкой после первичного SMS-подтверждения.
router.post("/:contractId/click-sign", async (req, res) => {
    try {
        const userId = Number(req.user.id);
        const policy = getSignaturePolicy();

        if (!policy.enabled) {
            throw fail(503, "Электронное подписание не включено");
        }

        if (req.body?.intentConfirmed !== true) {
            throw fail(400, "Подтвердите намерение подписать документ");
        }

        if (!(await hasRecentSigningSession(req))) {
            throw fail(
                403,
                "Для подписания войдите в аккаунт повторно"
            );
        }

        const before = await getContext(
            req.params.contractId,
            userId
        );

        if (before.contract.type === "pep_activation") {
            throw fail(
                403,
                "Для активации ПЭП требуется SMS"
            );
        }

        requireUnsigned(before.contract);

        await assertDocumentReadyForSigning(before);

        if (
            !safeHashEqual(
                req.body?.documentHash,
                before.contract.documentHash
            )
        ) {
            throw fail(409, "Документ изменился. Обновите страницу.");
        }

        await assertVerifiedPdfIntegrity(before.contract);

        const result = await sequelize.transaction(
            async (transaction) => {
                const ctx = await getContext(
                    req.params.contractId,
                    userId,
                    transaction,
                    true
                );

                requireUnsigned(ctx.contract);
                await assertDocumentReadyForSigning(ctx, transaction);

                if (
                    !safeHashEqual(
                        before.contract.documentHash,
                        ctx.contract.documentHash
                    )
                ) {
                    throw fail(409, "Документ изменился");
                }

                const existing = await ContractSignature.findOne({
                    where: {
                        contractId: ctx.contract.id,
                        userId,
                    },
                    transaction,
                });

                if (existing) {
                    throw fail(409, "Вы уже подписали этот документ");
                }

                const prereq = await prerequisites(
                    ctx,
                    userId,
                    transaction
                );

                if (!(await hasRecentSigningSession(req, transaction))) {
                    throw fail(
                        403,
                        "Сессия больше не подходит для подписания. Войдите повторно."
                    );
                }

                const user = await User.findByPk(userId, {
                    transaction,
                });

                const enrollment =
                    await getActivePepEnrollment({
                        userId,
                        policy: prereq.policy,
                        phone: user?.phone,
                        verification: prereq.identity,
                        transaction,
                        lock: true,
                    });

                if (!enrollment) {
                    throw fail(
                        403,
                        "Требуется первичное или повторное SMS-подтверждение ПЭП"
                    );
                }

                const now = new Date();

                await ContractSignature.create(
                    {
                        contractId: ctx.contract.id,
                        userId,
                        partyRole: ctx.partyRole,
                        method: "authenticated_click",
                        documentHash: ctx.contract.documentHash,
                        signedAt: now,
                        ipAddress: getIp(req),
                        userAgent: getUa(req),
                        verificationId: prereq.identity.id,

                        verificationSnapshot: {
                            id: String(prereq.identity.id),
                            verifiedAt: prereq.identity.verifiedAt,
                            expiresAt: prereq.identity.expiresAt,
                        },

                        signaturePolicyCode: prereq.policy.code,
                        signaturePolicyVersion: prereq.policy.version,

                        evidence: {
                            method: "authenticated_click",

                            sessionId:
                                String(req.user.sid),

                            pepEnrollmentId:
                                String(enrollment.id),

                            bootstrapSignatureId:
                                String(enrollment.bootstrapSignatureId),

                            agreementId:
                                String(prereq.agreement.id),

                            policySha256:
                            prereq.policy.sha256,

                            documentHash:
                            ctx.contract.documentHash,

                            intentConfirmed: true,

                            pepEnrollmentSnapshot: {
                                id: String(enrollment.id),

                                agreementId:
                                    String(enrollment.agreementId),

                                verificationId:
                                    String(enrollment.verificationId),

                                bootstrapSignatureId:
                                    String(enrollment.bootstrapSignatureId),

                                bootstrapChallengeId:
                                    String(enrollment.bootstrapChallengeId),

                                policyCode:
                                enrollment.policyCode,

                                policyVersion:
                                enrollment.policyVersion,

                                policySha256:
                                enrollment.policySha256,

                                phoneFingerprint:
                                enrollment.phoneFingerprint,

                                activatedAt:
                                enrollment.activatedAt,

                                expiresAt:
                                enrollment.expiresAt,

                                revokedAt:
                                enrollment.revokedAt,
                            },
                        },
                    },
                    { transaction }
                );

                const { fullySigned } =
                    await getDocumentSignatureState({
                        ContractSignature,
                        contract: ctx.contract,
                        order: ctx.order,
                        transaction,
                    });

                ctx.contract.status = fullySigned
                    ? "fully_signed"
                    : "partially_signed";

                if (fullySigned) {
                    ctx.contract.fullySignedAt = now;
                    ctx.contract.finalizedAt = now;
                }

                await ctx.contract.save({ transaction });

                if (
                    fullySigned &&
                    ctx.contract.type ===
                        "verified_completion_confirmation"
                ) {
                    const snapshot =
                        ctx.contract.metadata.snapshot;

                    const {
                        submitInitialCompletion,
                    } = require(
                        "../services/orderCompletionWorkflowService"
                    );

                    await submitInitialCompletion({
                        orderId: Number(ctx.order.id),
                        userId,

                        completion: {
                            workConfirmed: true,
                            qualityDecision:
                                snapshot.qualityDecision,
                            remarks: null,
                            cashStatus:
                                snapshot.cashStatus,
                            cashAmountKopecks:
                                snapshot.cashAmountKopecks,
                            acceptedPriceKopecks:
                                snapshot.acceptedPriceKopecks,
                            payoutAuthorized: false,
                            confirmationContractId:
                                String(ctx.contract.id),
                        },

                        ipAddress: getIp(req),
                        userAgent: getUa(req),

                        existingTransaction: transaction,
                    });
                }

                let addendumApplied = false;

                if (
                    fullySigned &&
                    ctx.contract.type === "verified_addendum"
                ) {
                    const updatedOrder = await Order.findByPk(
                        ctx.order.id,
                        {
                            transaction,
                            lock: transaction.LOCK.UPDATE,
                        }
                    );

                    const change = await OrderChangeRequest.findOne({
                        where: {
                            orderId: ctx.order.id,
                            agreementContractId: ctx.contract.id,
                            status: {
                    [Op.in]: [
                        "pending",
                        "approved_pending_agreement",
                    ],
                },
                        },
                        transaction,
                        lock: transaction.LOCK.UPDATE,
                    });

                    if (
                        !change ||
                        !updatedOrder ||
                        updatedOrder.status !== "active" ||
                        updatedOrder.paymentType !== "cash" ||
                        isOrderPriceLocked(updatedOrder) ||
                        Number(updatedOrder.finalPriceKopecks) !==
                        Number(change.basePriceKopecks)
                    ) {
                        throw fail(
                            409,
                            "Условия заказа изменились. Соглашение нельзя применить."
                        );
                    }

                    updatedOrder.finalPriceKopecks =
                        Number(change.proposedPriceKopecks);

                    updatedOrder.proposedSum =
                        Math.round(
                            Number(change.proposedPriceKopecks) / 100
                        );

                    await updatedOrder.save({ transaction });

                    change.status = "applied";
                    change.appliedAt = now;

                    if (!change.respondedAt) {
                        change.respondedById = userId;
                        change.respondedAt = now;
                    }

                    await change.save({ transaction });

                    await ContractEvent.create(
                        {
                            contractId: ctx.contract.id,
                            actorUserId: null,
                            actorRole: "system",
                            eventType: "addendum_applied",
                            eventAt: now,
                            metadata: {
                                changeId: String(change.id),
                                basePriceKopecks: change.basePriceKopecks,
                                newPriceKopecks: change.proposedPriceKopecks,
                                documentHash: ctx.contract.documentHash,
                            },
                        },
                        { transaction }
                    );

                    addendumApplied = true;
                }

                await ContractEvent.create(
                    {
                        contractId: ctx.contract.id,
                        actorUserId: userId,
                        actorRole: ctx.partyRole,
                        eventType: "signature_confirmed",
                        eventAt: now,
                        metadata: {
                            method: "authenticated_click",
                            pepEnrollmentId: String(enrollment.id),
                            sessionId: String(req.user.sid),
                            documentHash: ctx.contract.documentHash,
                            fullySigned,
                        },
                    },
                    { transaction }
                );

                await ActionLog.create(
                    {
                        actorUserId: userId,
                        actorRole: "user",
                        actionType: "verified_contract_signed",
                        entityType: "order",
                        entityId: ctx.order.id,
                        orderId: ctx.order.id,
                        ip: getIp(req),
                        ua: getUa(req),
                        meta: {
                            contractId: String(ctx.contract.id),
                            method: "authenticated_click",
                            fullySigned,
                        },
                    },
                    { transaction }
                );

                return {
                    success: true,
                    fullySigned,
                    contractStatus: ctx.contract.status,
                    addendumApplied,
                    orderId: ctx.order.id,
                };
            }
        );

        await notifyAddendumSignature(req, result);
        await afterCompletionConfirmation(req, result);

        if (result.addendumApplied) {
            const io = req.app.locals.io;

            if (io) {
                const order = await Order.findByPk(result.orderId, {
                    attributes: ["creatorId", "executorId"],
                });

                if (order) {
                    for (const id of [
                        order.creatorId,
                        order.executorId,
                    ]) {
                        io.to(`user_${id}`).emit(
                            "activeOrdersUpdated",
                            {
                                orderId: result.orderId,
                                orderType: "regular",
                                reason: "addendum_applied",
                            }
                        );
                    }
                }
            }
        }

        return res.json(result);
    } catch (error) {
        return respondError(res, error);
    }
});


module.exports = router;

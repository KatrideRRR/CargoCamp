
const { Op } = require("sequelize");

const {
    buildHourlyPayablePrice,
    getOrderPayablePriceKopecks,
} = require("./orderPayablePriceService");

const {
    assertHourlyContractAgreement,
} = require("./hourlyContractEvidenceService");

const {
    buildAgreedPriceEvidence,
} = require("./completionActEvidenceService");

const {
    sequelize,
    Order,
    Contract,
    ContractSignature,
    OrderChangeRequest,
    OrderCompletionDecision,
    OrderCompletionCorrection,
} = require("../models");

function fail(status, message) {
    return Object.assign(
        new Error(message),
        { httpStatus: status }
    );
}

function completedIds(order) {
    const value = order.completedBy;

    if (Array.isArray(value)) {
        return value.map(Number);
    }

    if (typeof value === "string") {
        try {
            const parsed = JSON.parse(value);

            return Array.isArray(parsed)
                ? parsed.map(Number)
                : [];
        } catch {
            return [];
        }
    }

    return [];
}

function bothConfirmed(order) {
    const ids = completedIds(order);

    return (
        ids.includes(Number(order.creatorId)) &&
        ids.includes(Number(order.executorId))
    );
}

function roleOf(order, userId) {
    if (Number(order.creatorId) === userId) {
        return "creator";
    }

    if (Number(order.executorId) === userId) {
        return "executor";
    }

    throw fail(403, "Вы не участник заказа");
}

// Voluntary completion without document blocking

async function cancelPendingChanges(
    orderId,
    transaction
) {
    const changes = await OrderChangeRequest.findAll({
        where: {
            orderId,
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

    for (const change of changes) {
        change.status = "cancelled";

        await change.save({ transaction });

        // Сохраняем документ и существующие подписи,
        // но прекращаем дальнейшее подписание.

        if (change.agreementContractId) {
            const contract = await Contract.findByPk(
                change.agreementContractId,
                { transaction }
            );

            if (
                contract &&
                contract.type === "verified_addendum" &&
                ["draft", "partially_signed"].includes(
                    contract.status
                )
            ) {
                await contract.update(
                    {
                        supersededAt: new Date(),
                    },
                    { transaction }
                );
            }
        }
    }

    return changes.length;
}

async function getCompletionPhase(order, transaction = null) {
    if (order.status === "completed") {
        return "completed";
    }

    if (!bothConfirmed(order)) {
        return completedIds(order).length
            ? "awaiting_other"
            : "in_progress";
    }

    const decision = await OrderCompletionDecision.findOne({
        where: {
            orderId: order.id,
            userId: order.creatorId,
        },
        transaction,
    });

    if (decision?.qualityDecision !== "remarks") {
        return "in_progress";
    }

    const last = await OrderCompletionCorrection.findOne({
        where: { orderId: order.id },
        order: [["id", "DESC"]],
        transaction,
    });

    return last?.eventType === "submitted"
        ? "awaiting_review"
        : "needs_correction";
}

function parseCash(order, completion) {
    if (order.paymentType !== "cash") {
        return {
            cashStatus: null,
            cashAmountKopecks: null,
        };
    }

    const cashStatus = completion.cashStatus;

    if (!["full", "partial", "none"].includes(cashStatus)) {
        throw fail(400, "Укажите состояние оплаты");
    }

    let fullAmount;

    try {
        fullAmount =
            getOrderPayablePriceKopecks(order);
    } catch (error) {
        throw fail(409, error.message);
    }

    if (
        !Number.isSafeInteger(fullAmount) ||
        fullAmount <= 0
    ) {
        throw fail(409, "Некорректная стоимость заказа");
    }

    let amount = 0;

    if (cashStatus === "full") {
        amount = fullAmount;
    }

    if (cashStatus === "partial") {
        amount = completion.cashAmountKopecks;

        if (
            !Number.isSafeInteger(amount) ||
            amount <= 0 ||
            amount >= fullAmount
        ) {
            throw fail(400, "Некорректная сумма частичной оплаты");
        }
    }

    return {
        cashStatus,
        cashAmountKopecks: amount,
    };
}

async function validateHourlyPriceEvidence(
    order,
    transaction,
    { required = true } = {}
) {
    try {
        const assignment = await Contract.findOne({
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

        const signedAssignment =
            assignment?.status === "fully_signed" &&
            assignment?.fullySignedAt &&
            !assignment?.supersededAt
                ? assignment
                : null;

        const agreement =
            assertHourlyContractAgreement(
                order,
                signedAssignment
            );

        if (!agreement) {
            if (
                required ||
                order.hourlySettlement != null ||
                order.settledPriceKopecks != null
            ) {
                throw new Error(
                    "Почасовые условия отсутствуют"
                );
            }

            return null;
        }

        const evidence = signedAssignment
            ? await buildAgreedPriceEvidence(
                order,
                signedAssignment,
                transaction
            )
            : null;

        const agreedPriceKopecks = evidence
            ? evidence.finalPrice
            : Number(order.finalPriceKopecks);

        if (
            !Number.isSafeInteger(agreedPriceKopecks) ||
            agreedPriceKopecks <= 0
        ) {
            throw fail(409, "Некорректная согласованная стоимость");
        }

        return {
            agreement,
            agreedPriceKopecks,
        };
    } catch (error) {
        if (error.httpStatus) {
            throw error;
        }

        // Не маскируем ошибки Sequelize
        // под обычный бизнес-конфликт.
        if (
            error.name?.startsWith("Sequelize")
        ) {
            throw error;
        }

        throw fail(409, error.message);
    }
}

function readFrozenHourlySettlement(order) {
    if (
        !order.workStartedAt ||
        !order.workEndedAt ||
        Number(order.workEndedBy) !==
            Number(order.executorId) ||
        order.hourlySettlement == null ||
        order.settledPriceKopecks == null
    ) {
        throw fail(
            409,
            "Окончательный почасовой расчёт не зафиксирован"
        );
    }

    try {
        return {
            orderId: Number(order.id),

            workStartedAt:
                order.workStartedAt,

            workEndedAt:
                order.workEndedAt,

            hourlySettlement:
                order.hourlySettlement,

            settledPriceKopecks:
                getOrderPayablePriceKopecks(order),
        };
    } catch (error) {
        throw fail(409, error.message);
    }
}

async function validateCompletionPriceIntegrity(
    order,
    transaction
) {
    const evidence =
        await validateHourlyPriceEvidence(
            order,
            transaction,
            { required: false }
        );

    if (!evidence) {
        return null;
    }

    return readFrozenHourlySettlement(order);
}

async function freezeHourlySettlement({
    orderId,
    userId,
}) {
    return sequelize.transaction(async (transaction) => {
        const order = await Order.findByPk(orderId, {
            transaction,
            lock: transaction.LOCK.UPDATE,
        });

        if (!order) {
            throw fail(404, "Заказ не найден");
        }

        if (roleOf(order, userId) !== "executor") {
            throw fail(
                403,
                "Зафиксировать завершение может только исполнитель"
            );
        }

        if (
            order.paymentType !== "cash" ||
            order.hourlyAgreement == null
        ) {
            throw fail(
                409,
                "Заказ не поддерживает почасовое завершение"
            );
        }

        if (
            order.status !== "active" &&
            order.status !== "completed"
        ) {
            throw fail(
                409,
                "Заказ не находится в работе"
            );
        }

        const {
            agreement,
            agreedPriceKopecks,
        } = await validateHourlyPriceEvidence(
            order,
            transaction
        );

        if (
            order.workEndedAt != null ||
            order.hourlySettlement != null ||
            order.settledPriceKopecks != null
        ) {
            return {
                ...readFrozenHourlySettlement(order),
                changed: false,
            };
        }

        if (
            order.status !== "active" ||
            !order.workStartedAt ||
            completedIds(order).length > 0
        ) {
            throw fail(
                409,
                "Некорректное состояние завершения работы"
            );
        }

        await cancelPendingChanges(
            orderId,
            transaction
        );

        // Sequelize DATE без указания точности
        // сохраняет время с точностью до секунды.
        //
        // Используем одинаковое значение в колонке
        // workEndedAt и неизменяемом JSON расчёта.
        const now = new Date(
            Math.floor(Date.now() / 1000) * 1000
        );

        let settlement;

        try {
            settlement = buildHourlyPayablePrice({
                agreement,
                agreedPriceKopecks,

                workStartedAt:
                    order.workStartedAt,

                workEndedAt: now,
            });
        } catch (error) {
            throw fail(409, error.message);
        }

        order.workEndedAt = now;
        order.workEndedBy = userId;

        order.hourlySettlement = settlement;

        order.settledPriceKopecks =
            settlement.payablePriceKopecks;

        const result =
            readFrozenHourlySettlement(order);

        await order.save({ transaction });

        return {
            ...result,
            changed: true,
        };
    });
}

async function prepareCompletionConfirmation({
    orderId,
    userId,
    completion,
}) {
    const {
        createCompletionConfirmation,
    } = require("./completionConfirmationDocumentService");

    const {
        assertVerifiedPdfIntegrity,
    } = require("./verifiedPdfIntegrity");

    return sequelize.transaction(async transaction => {
        const order = await Order.findByPk(orderId, {
            transaction,
            lock: transaction.LOCK.UPDATE,
        });

        if (!order) {
            throw fail(404, "Заказ не найден");
        }

        const role = roleOf(order, userId);

        if (
            order.status !== "active" ||
            completedIds(order).includes(userId) ||
            completion?.workConfirmed !== true ||
            completion.payoutAuthorized === true
        ) {
            throw fail(409, "Подтверждение недоступно");
        }

        if (role === "creator") {
            const executorDecision =
                await OrderCompletionDecision.findOne({
                    where: {
                        orderId,
                        userId: order.executorId,
                        partyRole: "executor",
                    },
                    transaction,
                });

            if (
                !executorDecision ||
                !completedIds(order).includes(
                    Number(order.executorId)
                )
            ) {
                throw fail(
                    409,
                    "Исполнитель ещё не подтвердил выполнение"
                );
            }

            if (completion.qualityDecision !== "accepted") {
                throw fail(
                    400,
                    "Замечания оформляются отдельно"
                );
            }
        }

        const assignment = await Contract.findOne({
            where: {
                orderId,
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
            assignment.status !== "fully_signed" ||
            !assignment.fullySignedAt ||
            assignment.supersededAt
        ) {
            throw fail(
                409,
                "Нет полностью подписанного договора"
            );
        }

        await assertVerifiedPdfIntegrity(assignment);

        const settlement =
            await validateCompletionPriceIntegrity(
                order,
                transaction
            );

        if (
            settlement &&
            completion.acceptedPriceKopecks !==
                settlement.settledPriceKopecks
        ) {
            throw fail(
                409,
                "Подтвердите окончательную стоимость"
            );
        }

        const cash = parseCash(order, completion);

        const snapshot = {
            orderId: Number(orderId),
            userId,
            partyRole: role,

            assignmentId: String(assignment.id),
            assignmentNumber: assignment.documentNumber,
            assignmentHash: assignment.documentHash,

            payablePriceKopecks:
                getOrderPayablePriceKopecks(order),

            qualityDecision:
                role === "creator" ? "accepted" : null,

            cashStatus: cash.cashStatus,
            cashAmountKopecks: cash.cashAmountKopecks,

            acceptedPriceKopecks:
                settlement?.settledPriceKopecks ?? null,
        };

        const previous = await Contract.findOne({
            where: {
                orderId,
                ownerUserId: userId,
                type: "verified_completion_confirmation",
                status: "draft",
                supersededAt: null,
            },
            order: [["version", "DESC"]],
            transaction,
        });

        if (
            previous &&
            JSON.stringify(previous.metadata?.snapshot) ===
                JSON.stringify(snapshot)
        ) {
            await assertVerifiedPdfIntegrity(previous);
            return previous;
        }

        await Contract.update(
            { supersededAt: new Date() },
            {
                where: {
                    orderId,
                    ownerUserId: userId,
                    type: "verified_completion_confirmation",
                    status: "draft",
                    supersededAt: null,
                },
                transaction,
            }
        );

        return createCompletionConfirmation({
            snapshot,
            transaction,
        });
    });
}

async function submitInitialCompletion({
                                           orderId,
                                           userId,
                                           completion,
                                           ipAddress,
                                           userAgent,
    existingTransaction = null,
}) {
    const execute = async (transaction) => {
        const order = await Order.findByPk(orderId, {
            transaction,
            lock: transaction.LOCK.UPDATE,
        });

        if (!order) {
            throw fail(404, "Заказ не найден");
        }

        const role = roleOf(order, userId);

        const existing = await OrderCompletionDecision.findOne({
            where: { orderId, userId },
            transaction,
        });

        // Повторный запрос не создаёт новую запись.
        if (existing) {
            if (!completedIds(order).includes(userId)) {
                throw fail(
                    409,
                    "Обнаружено несогласованное состояние подтверждения"
                );
            }

            await validateCompletionPriceIntegrity(
                order,
                transaction
            );

            return {
                orderId,
                changed: false,
                completed: order.status === "completed",
                phase: await getCompletionPhase(order, transaction),
            };
        }

        if (order.status !== "active") {
            throw fail(409, "Заказ уже не находится в работе");
        }

        if (bothConfirmed(order)) {
            throw fail(
                409,
                "Первоначальное завершение уже подтверждено обеими сторонами"
            );
        }

        if (completion?.workConfirmed !== true) {
            throw fail(400, "Подтвердите завершение работы");
        }

        await cancelPendingChanges(
            orderId,
            transaction
        );

        // Заказчик принимает результат после того,
        // как исполнитель подтвердил выполнение.
        if (role === "creator") {
            const executorDecision =
                await OrderCompletionDecision.findOne({
                    where: {
                        orderId,
                        userId: Number(order.executorId),
                    },
                    transaction,
                });

            if (
                !completedIds(order).includes(
                    Number(order.executorId)
                ) ||
                executorDecision?.partyRole !== "executor"
            ) {
                throw fail(
                    409,
                    "Дождитесь подтверждения выполнения работы исполнителем"
                );
            }
        }

        const qualityDecision = role === "creator"
            ? completion.qualityDecision
            : null;

        if (
            role === "creator" &&
            !["accepted", "remarks"].includes(qualityDecision)
        ) {
            throw fail(400, "Выберите результат приёмки");
        }

        const remarks = role === "creator" &&
        qualityDecision === "remarks"
            ? String(completion.remarks || "").trim()
            : null;

        if (
            remarks !== null &&
            (remarks.length < 10 || remarks.length > 1500)
        ) {
            throw fail(
                400,
                "Опишите замечания: от 10 до 1500 символов"
            );
        }



        const now = new Date();

        const frozenSettlement =
            await validateCompletionPriceIntegrity(
                order,
                transaction
            );

        if (
            frozenSettlement &&
            completion.acceptedPriceKopecks !==
                frozenSettlement.settledPriceKopecks
        ) {
            throw fail(
                409,
                "Подтвердите зафиксированную стоимость заказа"
            );
        }

        const cash = parseCash(order, completion);

        // Гарантийные выплаты отключены.
        // Завершение заказа не разрешает и не
        // осуществляет финансовую операцию.
        if (completion.payoutAuthorized === true) {
            throw fail(
                409,
                "Гарантийные выплаты временно недоступны"
            );
        }

        let signatureEvidence = null;

        if (completion.confirmationContractId != null) {
            const document = await Contract.findOne({
                where: {
                    id: completion.confirmationContractId,
                    orderId,
                    ownerUserId: userId,
                    type: "verified_completion_confirmation",
                    status: "fully_signed",
                    supersededAt: null,
                },
                transaction,
                lock: transaction.LOCK.UPDATE,
            });

            const snapshot = document?.metadata?.snapshot;

            if (
                !document ||
                !document.fullySignedAt ||
                !snapshot ||
                Number(snapshot.orderId) !== Number(orderId) ||
                Number(snapshot.userId) !== userId ||
                snapshot.partyRole !== role ||
                snapshot.qualityDecision !== qualityDecision ||
                snapshot.cashStatus !== cash.cashStatus ||
                snapshot.cashAmountKopecks !== cash.cashAmountKopecks ||
                Number(snapshot.payablePriceKopecks) !==
                    getOrderPayablePriceKopecks(order)
            ) {
                throw fail(
                    409,
                    "Подписанное подтверждение не соответствует условиям завершения"
                );
            }

            const signature = await ContractSignature.findOne({
                where: {
                    contractId: document.id,
                    userId,
                    partyRole: role,
                    documentHash: document.documentHash,
                    method: {
                        [Op.in]: [
                            "authenticated_click",
                            "otp_sms",
                        ],
                    },
                },
                transaction,
            });

            if (!signature) {
                throw fail(
                    409,
                    "Действительная подпись подтверждения не найдена"
                );
            }

            const { assertVerifiedPdfIntegrity } =
                require("./verifiedPdfIntegrity");

            await assertVerifiedPdfIntegrity(document);

            signatureEvidence = {
                contractId: String(document.id),
                signatureId: String(signature.id),
                documentNumber: document.documentNumber,
                documentHash: document.documentHash,
                signedAt: signature.signedAt,
                method: signature.method,
                policyCode: signature.signaturePolicyCode,
                policyVersion: signature.signaturePolicyVersion,
            };
        }

        await OrderCompletionDecision.create(
            {
                orderId,
                userId,
                partyRole: role,
                qualityDecision,
                remarks,
                ...cash,
                payoutAuthorized: false,
                signatureEvidence,
                confirmedAt: now,
                ipAddress: String(ipAddress || "").slice(0, 64),
                userAgent: String(userAgent || "").slice(0, 1000),
            },
            { transaction }
        );

        const ids = completedIds(order);

        order.completedBy = [...new Set([...ids, userId])];

        // Время окончания фиксирует исполнитель.
        // Ранее сохранённые значения не изменяем.
        if (
            role === "executor" &&
            order.workStartedAt &&
            !order.workEndedAt
        ) {
            order.workEndedAt = now;
            order.workEndedBy = userId;
        }

        if (bothConfirmed(order)) {
            const customer = await OrderCompletionDecision.findOne({
                where: {
                    orderId,
                    userId: order.creatorId,
                },
                transaction,
            });

            if (customer?.qualityDecision === "accepted") {

                order.status = "completed";
                order.completedAt = now;
            }
        }

        await order.save({ transaction });

        return {
            orderId,
            changed: true,
            completed: order.status === "completed",
            phase: await getCompletionPhase(order, transaction),
        };
    };

    return existingTransaction
        ? execute(existingTransaction)
        : sequelize.transaction(execute);
}

async function submitCorrectionAction({
                                          orderId,
                                          userId,
                                          action,
                                          decision,
                                          comment,
                                      }) {
    return sequelize.transaction(async (transaction) => {
        const order = await Order.findByPk(orderId, {
            transaction,
            lock: transaction.LOCK.UPDATE,
        });

        if (!order) {
            throw fail(404, "Заказ не найден");
        }

        const role = roleOf(order, userId);

        if (
            order.status !== "active" ||
            !bothConfirmed(order)
        ) {
            throw fail(
                409,
                "Исправления недоступны на текущем этапе"
            );
        }

        const initial = await OrderCompletionDecision.findOne({
            where: {
                orderId,
                userId: order.creatorId,
                qualityDecision: "remarks",
            },
            transaction,
        });

        if (!initial) {
            throw fail(409, "Первоначальные замечания не найдены");
        }

        const last = await OrderCompletionCorrection.findOne({
            where: { orderId },
            order: [["id", "DESC"]],
            transaction,
        });

        const phase = last?.eventType === "submitted"
            ? "awaiting_review"
            : "needs_correction";

        const text = String(comment || "").trim();

        if (text.length > 1500) {
            throw fail(400, "Комментарий слишком длинный");
        }

        let eventType;
        let roundNumber;

        if (action === "submit") {
            if (role !== "executor" || phase !== "needs_correction") {
                throw fail(409, "Нельзя отправить исправления");
            }

            if (text.length < 10) {
                throw fail(400, "Опишите выполненные исправления");
            }

            eventType = "submitted";
            roundNumber = last
                ? Number(last.roundNumber) + 1
                : 1;
        } else if (action === "review") {
            if (role !== "creator" || phase !== "awaiting_review") {
                throw fail(409, "Исправления пока недоступны для проверки");
            }

            if (!["accepted", "rejected"].includes(decision)) {
                throw fail(400, "Укажите решение заказчика");
            }

            if (decision === "rejected" && text.length < 10) {
                throw fail(400, "Укажите оставшиеся замечания");
            }



            eventType = decision;
            roundNumber = Number(last.roundNumber);
        } else {
            throw fail(400, "Неизвестное действие");
        }

        await validateCompletionPriceIntegrity(
            order,
            transaction
        );

        await OrderCompletionCorrection.create(
            {
                orderId,
                roundNumber,
                eventType,
                actorUserId: userId,
                comment: text || null,
                eventAt: new Date(),
            },
            { transaction }
        );

        if (eventType === "accepted") {
            order.status = "completed";
            order.completedAt = new Date();
            await order.save({ transaction });
        }

        return {
            orderId,
            changed: true,
            completed: eventType === "accepted",
            phase: eventType === "submitted"
                ? "awaiting_review"
                : eventType === "rejected"
                    ? "needs_correction"
                    : "completed",
        };
    });
}

module.exports = {
    getCompletionPhase,
    freezeHourlySettlement,
    submitInitialCompletion,
    prepareCompletionConfirmation,
    submitCorrectionAction,
};

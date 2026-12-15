const express = require("express");

const authenticateToken =
    require("../middlewares/userAuth");
const {
    validateConsent,
    recordConsent,
} = require(
    "../services/personalDataConsentService"
);
const {
    getMyBenefitOverview,
    getCurrentBenefitVerification,
    isActiveVerification,
} = require("../services/benefitService");

const multer = require("multer");
const { Op } = require("sequelize");

const {
    sequelize,
    User,
    UserBenefitVerification,
    BenefitVerificationDocument,
    ActionLog,
} = require("../models");

const {
    getBenefitProgram,
} = require("../config/benefitPrograms");

const {
    savePrivateDocument,
    deletePrivateDocument,
} = require("../services/privateDocumentStorage");

const {
    sendAdminNotification,
} = require("../services/adminNotificationService");

const router = express.Router();

function checkBenefitAvailability(
    req,
    res,
    next
) {
    const code = String(
        req.params.benefitCode || ""
    );

    if (
        code === "disability_status" ||
        code === "large_family_parent"
    ) {
        return res.status(403).json({
            success: false,

            code:
                "BENEFIT_TEMPORARILY_UNAVAILABLE",

            message:
                "Приём новых заявок по этой категории временно недоступен.",
        });
    }

    return next();
}

/*
 * Возвращает пользователю только
 * его собственные льготные статусы.
 *
 * Не возвращаем:
 * - медицинские документы;
 * - персональные данные членов семьи;
 * - внутренние заметки администратора;
 * - содержимое проверочных документов.
 */

router.get(
    "/me",
    authenticateToken,
    async (req, res) => {
        try {
            const benefits =
                await getMyBenefitOverview(
                    req.user.id
                );

            return res.json({
                success: true,
                benefits,
            });

        } catch (error) {
            console.error(
                "Ошибка получения льгот:",
                error
            );

            return res.status(500).json({
                success: false,
                message:
                    "Не удалось получить сведения о льготах",
            });
        }
    }
);

const benefitUpload = multer({
    storage: multer.memoryStorage(),

    limits: {
        fileSize: 5 * 1024 * 1024,
        files: 1,
        fields: 5,
    },
});

function benefitHttpError(status, message) {
    const error = new Error(message);
    error.httpStatus = status;
    return error;
}

/*
 * POST /api/benefits/me/:benefitCode/apply
 *
 * Multipart:
 *   document: PDF / JPG / PNG
 *
 * Поддерживаемые коды:
 *   pension_recipient
 *   disability_status
 *   large_family_parent
 */

router.post(
    "/me/:benefitCode/apply",
    authenticateToken,
    checkBenefitAvailability,
    benefitUpload.single("document"),

    async (req, res) => {
        let savedStorageKey = null;

        try {
            const userId = Number(req.user.id);

            const benefitCode = String(
                req.params.benefitCode || ""
            );

            const program =
                getBenefitProgram(benefitCode);

            if (!program || program.countryCode !== "RU") {
                return res.status(400).json({
                    success: false,
                    message: "Неизвестная льготная программа",
                });
            }

            if (!req.file?.buffer) {
                return res.status(400).json({
                    success: false,
                    message: "Приложите подтверждающий документ",
                });
            }

            const consentDocument =
                validateConsent({
                    code: "pension_verification",

                    version:
                    req.body.consentVersion,

                    sha256:
                    req.body.consentSha256,

                    confirmed:
                        req.body.consentConfirmed === "true",
                });

            const result = await sequelize.transaction(
                async (transaction) => {
                    /*
                     * Блокируем запись пользователя,
                     * чтобы две параллельные заявки
                     * не создавались одновременно.
                     */
                    const user = await User.findByPk(
                        userId,
                        {
                            transaction,
                            lock: transaction.LOCK.UPDATE,
                        }
                    );

                    if (!user) {
                        throw benefitHttpError(
                            404,
                            "Пользователь не найден"
                        );
                    }


                    const current =
                        await getCurrentBenefitVerification({
                            userId,
                            benefitCode,
                            countryCode: "RU",
                            transaction,
                        });

                    if (current?.status === "pending") {
                        throw benefitHttpError(
                            409,
                            "Заявка уже находится на проверке"
                        );
                    }

                    const now = new Date();

                    if (isActiveVerification(current, now)) {
                        throw benefitHttpError(
                            409,
                            "Льгота уже подтверждена"
                        );
                    }


                    /*
                     * Ограничиваем количество повторных
                     * заявок одного типа.
                     */
                    const recentCount =
                        await UserBenefitVerification.count({
                            where: {
                                userId,
                                benefitCode,
                                createdAt: {
                                    [Op.gte]: new Date(
                                        Date.now() - 24 * 60 * 60 * 1000
                                    ),
                                },
                            },
                            transaction,
                        });

                    if (recentCount >= 3) {
                        throw benefitHttpError(
                            429,
                            "Слишком много заявок. Повторите попытку позже."
                        );
                    }

                    await recordConsent({
                        req,
                        userId,
                        document: consentDocument,
                        transaction,
                    });

                    const stored =
                        await savePrivateDocument(
                            req.file.buffer
                        );

                    savedStorageKey = stored.storageKey;

                    const verification =
                        await UserBenefitVerification.create(
                            {
                                userId,
                                benefitCode,
                                countryCode: "RU",
                                status: "pending",
                                provider: "manual",
                                verificationMethod: "document_review",
                                submittedAt: now,
                            },
                            {
                                transaction,
                            }
                        );

                    await BenefitVerificationDocument.create(
                        {
                            benefitVerificationId:
                            verification.id,

                            userId,
                            documentType: "eligibility_proof",

                            storageKey: stored.storageKey,
                            mimeType: stored.mimeType,
                            fileSize: stored.fileSize,
                            fileHash: stored.fileHash,

                            isEncrypted: true,
                        },
                        {
                            transaction,
                        }
                    );

                    /*
                     * Пишем событие в существующий
                     * ActionLog в той же транзакции.
                     *
                     * Не включаем содержимое документа.
                     */
                    await ActionLog.create(
                        {
                            actorUserId: userId,
                            actorRole: "user",
                            actionType: "benefit_application_submitted",
                            entityType: "user",
                            entityId: userId,

                            meta: {
                                verificationId: String(
                                    verification.id
                                ),
                                benefitCode,
                                countryCode: "RU",
                            },
                        },
                        {
                            transaction,
                        }
                    );

                    const notification = await sendAdminNotification({
                        topic: "verification",
                        title: "Новая заявка на проверку льгот",
                        message: `Пользователь №${userId}. Заявка №${verification.id}.`,
                        buttonUrl: "/benefits",
                        eventKey: `verification:benefits:${verification.id}`,
                        severity: "info",
                        transaction,
                    });

                    if (!notification.success) {
                        throw new Error("VERIFICATION_NOTIFICATION_FAILED");
                    }

                    return {
                        id: verification.id,
                        benefitCode,
                    };
                }
            );

            return res.status(201).json({
                success: true,

                message:
                    "Документ получен. Заявка отправлена на проверку.",

                application: {
                    id: result.id,
                    benefitCode: result.benefitCode,
                    status: "pending",
                },
            });

        } catch (error) {
            /*
             * Если транзакция завершилась ошибкой,
             * удаляем уже записанный частный файл.
             */
            if (savedStorageKey) {
                try {
                    await deletePrivateDocument(
                        savedStorageKey
                    );
                } catch (cleanupError) {
                    console.error(
                        "Ошибка очистки частного документа:",
                        cleanupError
                    );
                }
            }

            if (error.httpStatus) {
                return res.status(error.httpStatus).json({
                    success: false,
                    message: error.message,
                });
            }

            if (
                String(error.message).includes(
                    "Поддерживаются только"
                ) ||
                String(error.message).includes(
                    "Недопустимый размер"
                )
            ) {
                return res.status(400).json({
                    success: false,
                    message: error.message,
                });
            }

            console.error(
                "Ошибка подачи заявки на льготу:",
                error
            );

            return res.status(500).json({
                success: false,
                message:
                    "Не удалось отправить заявку",
            });
        }
    }
);

router.use((error, req, res, next) => {
    if (error instanceof multer.MulterError) {
        return res.status(413).json({
            success: false,
            message:
                "Не удалось загрузить документ. Максимальный размер — 5 МБ.",
        });
    }

    return next(error);
});

module.exports = router;
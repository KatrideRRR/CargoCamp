require('dotenv').config();
const express = require('express');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const {
    sequelize,
    User,
    OrderReview,
    Order,
    Category,
    ExpressOrder,
    PublicOfferAcceptance,
    ActionLog,
} = require("../models");
const {
    CURRENT_OFFER,
} = require("../services/publicOfferConsentService");
const authenticateToken = require('../middlewares/userAuth');
const router = express.Router();
const multer = require('multer');
const path = require('path');
const axios = require("axios");
const fs = require('fs');
const SECRET_KEY = process.env.RECAPTCHA_SECRET_KEY;
const {notifyUser} = require("../services/notificationService");
const {
    sendAdminNotification,
    adminUserUrl,
    adminUsersUrl,
    notifySystemError,
} = require("../services/adminNotificationService");

const {
    safeOperationalError,
    smsProviderFailureCode,
    smsTransportFailureCode,
} = require("../utils/safeOperationalError");

function reportSmsIncident(req, res, phase, code) {
    if (typeof notifySystemError !== "function") return;

    try {
        const result = notifySystemError({
            module: "sms.auth",
            phase,
            severity: "normal",
            error: {
                name: "SmsServiceError",
                code,
            },
            req,
        });

        res.locals.cargoCampErrorReported = true;

        void Promise.resolve(result).catch(() => {});
    } catch {
        // HTTP observer remains available as fallback.
    }
}
const {createAuthSession, refreshAuthSession, revokeAuthSession,} = require("../services/authSessionService");
const {
    getSessionClient,
    getUserRefreshToken,
    buildUserSessionResponse,
    clearUserRefreshCookie,
} = require("../utils/userSessionTransport");
const {
    getPublicUserBadges,
} = require("../services/publicUserBadgesService");
const {
    mutateVehicleWithLock,
} = require("../services/vehicleVerificationService");
const crypto = require("crypto");
const {uploadsRoot: publicUploadsRoot,} = require("../config/storagePaths");
const avatarsDir = path.join(__dirname, "..", "uploads", "avatars");
const {
    resetPasswordAndRevokeSessions,
} = require("../services/passwordResetService");
const {
    reserveSmsCode,
    completeSmsSend,
    consumeSmsCode,
} = require("../services/smsCodeStore");

function ensureDir(dirPath) {
    if (!fs.existsSync(dirPath)) {
        fs.mkdirSync(dirPath, {recursive: true});
    }
}

const vehiclePhotosDir = path.join(publicUploadsRoot, "vehicles");

ensureDir(vehiclePhotosDir);

const MAX_VEHICLE_PHOTO_SIZE = 5 * 1024 * 1024;

const vehiclePhotoUpload = multer({
    storage: multer.memoryStorage(),

    limits: {
        fileSize: MAX_VEHICLE_PHOTO_SIZE,
        files: 1,
    },
}).single("vehiclePhoto");

function detectVehiclePhotoFormat(buffer) {
    if (
        !Buffer.isBuffer(buffer) ||
        buffer.length < 12
    ) {
        return null;
    }

    // JPEG
    if (
        buffer[0] === 0xff &&
        buffer[1] === 0xd8 &&
        buffer[2] === 0xff
    ) {
        return {
            extension: ".jpg",
            mimeType: "image/jpeg",
        };
    }

    // PNG
    const pngSignature = Buffer.from(
        "89504e470d0a1a0a",
        "hex"
    );

    if (
        buffer.subarray(0, 8)
            .equals(pngSignature)
    ) {
        return {
            extension: ".png",
            mimeType: "image/png",
        };
    }

    // WebP
    if (
        buffer.toString("ascii", 0, 4) === "RIFF" &&
        buffer.toString("ascii", 8, 12) === "WEBP"
    ) {
        return {
            extension: ".webp",
            mimeType: "image/webp",
        };
    }

    return null;
}

if (!fs.existsSync(avatarsDir)) {
    fs.mkdirSync(avatarsDir, {recursive: true});
}

const avatarStorage = multer.diskStorage({

    destination: (req, file, cb) => {

        cb(null, avatarsDir);

    },

    filename: async (req, file, cb) => {

        try {

            const userId = req.user.id;

            const ext = path.extname(file.originalname || "").toLowerCase() || ".jpg";

            // удалим старые варианты этого же файла, чтобы не копились .png/.jpg/.webp

            const possibleExts = [".jpg", ".jpeg", ".png", ".webp"];

            for (const e of possibleExts) {

                const oldPath = path.join(avatarsDir, `${userId}${e}`);

                if (fs.existsSync(oldPath)) {

                    fs.unlinkSync(oldPath);

                }

            }

            cb(null, `${userId}${ext}`);

        } catch (err) {

            cb(err);

        }

    },

});

const uploadAvatar = multer({

    storage: avatarStorage,

    limits: {fileSize: 5 * 1024 * 1024}, // 5MB

    fileFilter: (req, file, cb) => {

        if (file.mimetype.startsWith("image/")) {

            cb(null, true);

        } else {

            cb(new Error("Разрешены только изображения"));

        }

    },

});

function normalizePhone(raw) {
    const digits = String(raw || "").replace(/\D/g, "");
    if (!digits) return "";
    if (digits.length === 11 && digits.startsWith("8")) return "7" + digits.slice(1);
    if (digits.length === 11 && digits.startsWith("7")) return digits;
    if (digits.length === 10) return "7" + digits;
    return digits;
}

function smsCodeFailureMessage(reason) {
    switch (reason) {
        case "incorrect":
            return "Неверный код";

        case "expired":
            return "Код истёк. Запросите новый.";

        case "too_many_attempts":
            return (
                "Слишком много неверных попыток. " +
                "Запросите новый код."
            );

        default:
            return "Код не найден. Запросите новый.";
    }
}

router.post("/upload-avatar", authenticateToken, uploadAvatar.single("avatar"), async (req, res) => {
    try {
        if (!req.file) {
            return res.status(400).json({message: "Файл не загружен"});
        }

        const user = await User.findByPk(req.user.id);
        if (!user) {
            return res.status(404).json({message: "Пользователь не найден"});
        }

        const avatarPath = `/uploads/avatars/${req.file.filename}`;

        user.avatar = avatarPath;
        await user.save();

        return res.json({
            success: true,
            message: "Фото профиля загружено",
            avatar: avatarPath,
        });
    } catch (error) {
        console.error("Ошибка загрузки аватара:", safeOperationalError(error));
        return res.status(500).json({message: "Ошибка сервера"});
    }
});

router.post("/send-sms", async (req, res) => {
    const {
        phone,
        captchaToken,
        purpose = "register",
    } = req.body || {};

    if (!phone) {
        return res.status(400).json({
            message: "Введите номер телефона",
        });
    }

    const phoneKey = normalizePhone(phone);

    if (!/^7\d{10}$/.test(phoneKey)) {
        return res.status(400).json({
            message: "Некорректный номер телефона",
        });
    }

    if (!["register", "login", "password_reset"].includes(purpose)) {
        return res.status(400).json({
            message: "Недопустимое назначение SMS-кода",
        });
    }

    try {
        const existingUser = await User.findOne({
            where: { phone: phoneKey },
        });

        if (purpose === "register" && existingUser) {
            return res.status(400).json({
                message: "Телефон уже используется",
            });
        }

        if (
            purpose !== "register" &&
            !existingUser
        ) {
            return res.status(404).json({
                message: "Пользователь не найден",
            });
        }

        if (purpose === "register") {
            if (!captchaToken) {
                return res.status(400).json({
                    message: "Капча не пройдена",
                });
            }

            let captchaResponse;

            try {
                captchaResponse = await axios.post(
                    "https://www.google.com/recaptcha/api/siteverify",
                    null,
                    {
                        params: {
                            secret: SECRET_KEY,
                            response: captchaToken,
                        },
                        timeout: 10000,
                    }
                );
            } catch (error) {
                return res.status(500).json({
                    message: "Ошибка проверки капчи",
                });
            }

            if (!captchaResponse.data?.success) {
                return res.status(400).json({
                    message: "Ошибка капчи",
                });
            }
        }

        const apiId = process.env.SMS_RU_API_ID;

        if (!apiId) {
            reportSmsIncident(
                req,
                res,
                "configuration",
                "SMS_RU_NOT_CONFIGURED"
            );

            return res.status(500).json({
                message: "Сервис SMS не настроен",
            });
        }

        // Резервируем отправку в MySQL.
        // Лимиты проверяются под блокировкой записи.
        const reservation = await reserveSmsCode({
            phone: phoneKey,
            purpose,
        });

        let accepted = false;
        let failureCode = null;

        try {
            const form = new URLSearchParams({
                api_id: apiId,
                to: phoneKey,
                msg:
                    `CargoCamp: ваш код подтверждения: ` +
                    `${reservation.code}. ` +
                    `Никому не сообщайте код.`,
                json: "1",
            });

            const response = await axios.post(
                "https://sms.ru/sms/send",
                form.toString(),
                {
                    headers: {
                        "Content-Type":
                            "application/x-www-form-urlencoded",
                    },
                    timeout: 15000,
                    maxRedirects: 0,
                }
            );

            const recipient =
                response.data?.sms?.[phoneKey];

            accepted =
                response.data?.status === "OK" &&
                recipient?.status === "OK" &&
                Number(recipient?.status_code) === 100;

            if (!accepted) {
                failureCode = smsProviderFailureCode(
                    response.data,
                    recipient
                );
            }

        } catch (error) {
            // Не выводим axios.config:
            // там могут находиться API-ключ и SMS-код.
            failureCode = smsTransportFailureCode(error);

            console.error(
                "Auth SMS transport error:",
                failureCode
            );
        }

        // Завершаем резервацию.
        // Даже при неудаче лимиты сохраняются.
        const finalized = await completeSmsSend({
            phone: phoneKey,
            reservationId: reservation.reservationId,
            success: accepted,
        });

        if (!accepted || !finalized) {
            if (!accepted) {
                reportSmsIncident(
                    req,
                    res,
                    "provider_send",
                    failureCode ||
                        "SMS_RU_INVALID_RESPONSE"
                );
            }

            if (!finalized) {
                reportSmsIncident(
                    req,
                    res,
                    "reservation_finalize",
                    "SMS_RESERVATION_FINALIZE_FAILED"
                );
            }

            return res.status(502).json({
                message:
                    "Не удалось подтвердить отправку SMS. " +
                    "Попробуйте позже.",
            });
        }

        return res.json({
            message: "Код отправлен",
            cooldownSec: reservation.cooldownSec,
            expiresInSec: reservation.expiresInSec,
        });
    } catch (error) {
        if (error.status) {
            return res.status(error.status).json({
                message: error.message,
                ...(error.waitSec
                    ? { waitSec: error.waitSec }
                    : {}),
            });
        }

        console.error(
            "Auth SMS error:",
            error.code || error.name
        );

        return res.status(500).json({
            message: "Ошибка отправки SMS",
        });
    }
});

router.post("/password-reset/confirm", async (req, res) => {
    const {phone, smsCode, newPassword} = req.body;

    const phoneKey = normalizePhone(phone);
    const codeFromUser = String(smsCode || "").trim();

    if (!newPassword || String(newPassword).length < 6) {
        return res.status(400).json({message: "Пароль должен быть минимум 6 символов"});
    }

    let verification;

    try {
        verification = await consumeSmsCode({
            phone: phoneKey,
            purpose: "password_reset",
            code: codeFromUser,
        });
    } catch (error) {
        console.error(
            "Password reset SMS verification error:",
            error.code || error.name
        );

        return res.status(500).json({
            message: "Ошибка проверки SMS-кода",
        });
    }

    if (!verification.ok) {
        return res.status(400).json({
            message: smsCodeFailureMessage(
                verification.reason
            ),
        });
    }

    try {
        await resetPasswordAndRevokeSessions({
            phone: phoneKey,
            newPassword: String(newPassword),
        });

        return res.json({
            message: "Пароль успешно изменён",
        });
    } catch (error) {
        if (error.status === 404) {
            return res.status(404).json({
                message: "Пользователь не найден",
            });
        }

        console.error(
            "Password reset error:",
            safeOperationalError(error)
        );

        return res.status(500).json({
            message: "Не удалось изменить пароль",
        });
    }
});

router.post("/upload-documents", authenticateToken, (req, res) => {
    return res.status(410).json({
        success: false,
        message:
            "Старая загрузка документов отключена. " +
            "Обновите приложение и используйте " +
            "новый раздел подтверждения личности.",
    });
});

router.post('/register', async (req, res) => {
    const {
        username,
        phone,
        password,
        smsCode,
        offerVersion,
        offerAccepted,
    } = req.body || {};

    const now = new Date();
    const expiresAt = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000); // 7 дней

    const phoneKey = normalizePhone(phone);
    const codeFromUser = String(smsCode || "").trim();

    if (offerAccepted !== true) {
        return res.status(400).json({
            message: "Необходимо принять публичную оферту CargoCamp",
        });
    }

    if (offerVersion !== CURRENT_OFFER.version) {
        return res.status(409).json({
            message: "Редакция оферты изменилась. Ознакомьтесь с актуальными условиями.",
        });
    }

    try {
        // Проверка на существующего пользователя
        const userExists = await User.findOne({where: {phone: phoneKey}});

        if (userExists) {
            return res.status(400).json({message: "Телефон уже используется"});
        }
        // Проверяем тип клиента до использования SMS-кода.
        const client = getSessionClient(req);

        const verification = await consumeSmsCode({
            phone: phoneKey,
            purpose: "register",
            code: codeFromUser,
        });

        if (!verification.ok) {
            return res.status(400).json({
                message: smsCodeFailureMessage(
                    verification.reason
                ),
            });
        }

        // Хеширование пароля
        const hashedPassword = await bcrypt.hash(password, 10);


        // Создание пользователя, запись акцепта и ActionLog
        // выполняются в одной транзакции MySQL.
        const newUser = await sequelize.transaction(
            async (transaction) => {
                const createdUser = await User.create(
                    {
                        username,
                        phone: phoneKey,
                        password: hashedPassword,
                        verified: true,
                        subscription_type: "premium",
                        subscription_expires_at: expiresAt,
                    },
                    { transaction }
                );

                await PublicOfferAcceptance.create(
                    {
                        userId: createdUser.id,
                        offerVersion: CURRENT_OFFER.version,
                        offerSha256: CURRENT_OFFER.sha256,
                        source: "registration",
                        ipAddress: req.ip || null,
                        userAgent: String(
                            req.get("user-agent") || ""
                        ).slice(0, 2048),
                    },
                    { transaction }
                );

                await ActionLog.create(
                    {
                        actorUserId: createdUser.id,
                        actorRole: "user",
                        actionType: "public_offer_accepted",
                        entityType: "user",
                        entityId: createdUser.id,
                        severity: "info",
                        success: true,
                        ip: req.ip || null,
                        ua: String(
                            req.get("user-agent") || ""
                        ).slice(0, 2048),
                        meta: {
                            version: CURRENT_OFFER.version,
                            sha256: CURRENT_OFFER.sha256,
                            source: "registration",
                        },
                    },
                    { transaction }
                );

                return createdUser;
            }
        );

        let authResponse;

        if (client) {
            const session = await createAuthSession(
                newUser,
                "user"
            );

            authResponse = buildUserSessionResponse(
                res,
                client,
                session
            );
        } else {
            authResponse = {
                token: jwt.sign(
                    {
                        id: newUser.id,
                        phone: newUser.phone,
                    },
                    process.env.JWT_SECRET,
                    {
                        expiresIn: "7d",
                    }
                ),
            };
        }

        return res.status(201).json({
            message: "Пользователь зарегистрирован",
            ...authResponse,
        });

    } catch (e) {
        console.error("Register error:", safeOperationalError(e));

        return res.status(e.status || 500).json({
            message: e.status
                ? e.message
                : "Server error",
        });
    }
});

router.post("/session/refresh", async (req, res) => {
    try {
        const client = getSessionClient(req);

        if (!client) {
            return res.status(400).json({
                message: "Не указан тип клиента",
            });
        }

        const refreshToken =
            getUserRefreshToken(req, client);

        if (!refreshToken) {
            return res.status(401).json({
                message: "Сессия отсутствует",
            });
        }

        const session = await refreshAuthSession(
            refreshToken,
            "user"
        );

        const response = buildUserSessionResponse(
            res,
            client,
            session
        );

        return res.json({
            success: true,
            ...response,
        });

    } catch (error) {
        if ([401, 403].includes(error.status)) {
            clearUserRefreshCookie(res);
        }

        if (!error.status) {
            console.error(
                "User session refresh error:",
                safeOperationalError(error)
            );
        }

        return res.status(error.status || 500).json({
            success: false,
            message: error.status
                ? error.message
                : "Ошибка обновления сессии",
        });
    }
});

router.post("/session/logout", async (req, res) => {
    try {
        const client = getSessionClient(req);

        if (!client) {
            return res.status(400).json({
                message: "Не указан тип клиента",
            });
        }

        const refreshToken =
            getUserRefreshToken(req, client);

        await revokeAuthSession(
            refreshToken,
            "user"
        );

        if (client === "web") {
            clearUserRefreshCookie(res);
        }

        return res.json({
            success: true,
            message: "Сессия завершена",
        });

    } catch (error) {
        if (!error.status) {
            console.error(
                "User session logout error:",
                safeOperationalError(error)
            );
        }

        return res.status(error.status || 500).json({
            success: false,
            message: error.status
                ? error.message
                : "Не удалось завершить сессию",
        });
    }
});

router.post("/login", async (req, res) => {
    const {phone, password} = req.body;
    try {
        const phoneKey = normalizePhone(phone);

        const user = await User.findOne({where: {phone: phoneKey}});
        if (!user) return res.status(404).json({message: "User not found"});

        const isPasswordValid = await bcrypt.compare(password, user.password);
        if (!isPasswordValid) return res.status(401).json({message: "Invalid password"});

        if (
            user.accountDeletionState === "deleting" ||
            user.accountDeletionState === "deleted"
        ) {
            return res.status(403).json({
                message: "Аккаунт удалён или удаляется",
                code: "ACCOUNT_DELETION",
            });
        }

        if (user.role === "banned") return res.status(403).json({message: "Ваш аккаунт заблокирован"});

        const client = getSessionClient(req);

        let authResponse;

        if (client) {
            // Новая авторизация с долгосрочной сессией.
            const session = await createAuthSession(
                user,
                "user"
            );

            authResponse = buildUserSessionResponse(
                res,
                client,
                session
            );
        } else {
            // Совместимость со старыми мобильными версиями.
            authResponse = {
                token: jwt.sign(
                    {
                        id: user.id,
                        phone: user.phone,
                    },
                    process.env.JWT_SECRET,
                    {
                        expiresIn: "7d",
                    }
                ),
            };
        }

        return res.json({
            ...authResponse,

            user: {
                id: user.id,
                username: user.username,
                phone: user.phone,
                role: user.role,
                rating: user.rating || 5,
            },
        });
    } catch (e) {
        console.error("Login error:", safeOperationalError(e));

        return res.status(e.status || 500).json({
            message: e.status
                ? e.message
                : "Server error",
        });
    }
});

router.post("/login-sms", async (req, res) => {
    const {phone, smsCode} = req.body;

    try {
        if (!phone) return res.status(400).json({message: "Введите номер телефона"});
        if (!smsCode) return res.status(400).json({message: "Введите код из SMS"});

        const phoneKey = normalizePhone(phone);
        const codeFromUser = String(smsCode || "").trim();

        const user = await User.findOne({
            where: { phone: phoneKey },
        });

        if (!user) {
            return res.status(404).json({
                message: "Пользователь не найден",
            });
        }

        if (
            user.accountDeletionState === "deleting" ||
            user.accountDeletionState === "deleted"
        ) {
            return res.status(403).json({
                message: "Аккаунт удалён или удаляется",
                code: "ACCOUNT_DELETION",
            });
        }

        if (user.role === "banned") {
            return res.status(403).json({
                message: "Ваш аккаунт заблокирован",
            });
        }

// Сначала проверяем Origin/тип клиента,
// затем используем одноразовый код.
        const client = getSessionClient(req);

        const verification = await consumeSmsCode({
            phone: phoneKey,
            purpose: "login",
            code: codeFromUser,
        });

        if (!verification.ok) {
            return res.status(401).json({
                message: smsCodeFailureMessage(
                    verification.reason
                ),
            });
        }

        let authResponse;

        if (client) {
            const session = await createAuthSession(
                user,
                "user"
            );

            authResponse = buildUserSessionResponse(
                res,
                client,
                session
            );
        } else {
            authResponse = {
                token: jwt.sign(
                    {
                        id: user.id,
                        phone: user.phone,
                    },
                    process.env.JWT_SECRET,
                    {
                        expiresIn: "7d",
                    }
                ),
            };
        }

        return res.json({
            ...authResponse,

            user: {
                id: user.id,
                username: user.username,
                phone: user.phone,
                role: user.role,
                rating: user.rating || 5,
            },
        });
    } catch (e) {
        console.error("Login sms error:", safeOperationalError(e));

        return res.status(e.status || 500).json({
            message: e.status
                ? e.message
                : "Server error",
        });
    }
});

router.get('/profile', authenticateToken, async (req, res) => {
    try {
        const user = await User.findByPk(req.user.id, {
            attributes: [
                'id', 'username', 'phone',
                'debt', 'avatar',
                'yookassa_payment_method_id',
                'cardLastFour', 'cardType',
                'tbankRebillId',
                'tbankCardId',
                'tbankCardMask',
                'autoCommissionProvider',
                'rating', 'createdAt',
                'documentPhotos',
                'subscription_type', 'subscription_expires_at',
                'preferredCategoryIds',
                'locationAddress', 'locationLat', 'locationLng', 'locationSource', 'locationUpdatedAt',
                "vehicleBrand",
                "vehicleModel",
                "vehicleColor",
                "vehiclePlate",
                "vehicleYear",
                "vehiclePhoto",
                "vehicleVerificationStatus",
                "vehicleVerificationNote",
            ],
        });

        if (!user) return res.status(404).json({message: 'User not found'});

        // если премиум истёк — сбрасываем
        if (
            user.subscription_type === 'premium' &&
            user.subscription_expires_at &&
            new Date(user.subscription_expires_at) < new Date()
        ) {
            user.subscription_type = 'standard';
            user.subscription_expires_at = null;
            await user.save();
        }

        return res.json({
            id: user.id,
            username: user.username,
            phone: user.phone,
            rating: user.rating,
            createdAt: user.createdAt,
            complaints: user.complaints,
            complaintsCount: user.complaintsCount,
            ...await getPublicUserBadges(user.id),

            avatar: user.avatar,
            debt: user.debt,

            subscriptionType: user.subscription_type,
            subscriptionExpiresAt: user.subscription_expires_at,
            isPremium: user.subscription_type === 'premium',

            yookassaPaymentMethodId: user.yookassa_payment_method_id,
            cardLastFour: user.cardLastFour,
            cardType: user.cardType,
            tbankCardBound: Boolean(
                user.tbankRebillId &&
                user.tbankCardId
            ),

            tbankCardMask: user.tbankCardMask,

            autoCommissionProvider:
                user.autoCommissionProvider || "none",
            preferredCategoryIds: user.preferredCategoryIds,

            locationAddress: user.locationAddress,
            locationLat: user.locationLat,
            locationLng: user.locationLng,
            locationSource: user.locationSource,
            locationUpdatedAt: user.locationUpdatedAt,

            vehicleBrand: user.vehicleBrand,
            vehicleModel: user.vehicleModel,
            vehicleColor: user.vehicleColor,
            vehiclePlate: user.vehiclePlate,
            vehicleYear: user.vehicleYear,
            vehiclePhoto: user.vehiclePhoto,
            vehicleVerificationStatus:
            user.vehicleVerificationStatus,
            vehicleVerificationNote:
            user.vehicleVerificationNote,
        });
    } catch (error) {
        console.error('Error fetching profile:', safeOperationalError(error));
        return res.status(500).json({message: 'Server error'});
    }
});

router.put('/profile', authenticateToken, async (req, res) => {
    const {username, phone} = req.body;

    try {
        const user = await User.findByPk(req.user.id);

        if (!user) {
            return res.status(404).json({message: 'User not found'});
        }

        let phoneKey = null;

        if (phone) {
            phoneKey = normalizePhone(phone);

            if (!phoneKey || phoneKey.length !== 11 || !phoneKey.startsWith("7")) {
                return res.status(400).json({message: "Некорректный номер телефона"});
            }

            if (phoneKey !== user.phone) {
                return res.status(403).json({
                    success: false,
                    message:
                        "Изменение номера телефона требует " +
                        "отдельного SMS-подтверждения. " +
                        "Сейчас оно недоступно.",
                });
            }
        }

        user.username = username || user.username;
        await user.save();

        res.json({
            message: 'Profile updated',
            user: {
                id: user.id,
                username: user.username,
                phone: user.phone,
            },
        });
    } catch (error) {
        console.error('Error updating profile:', safeOperationalError(error));
        res.status(500).json({message: 'Server error'});
    }
});

router.get("/:id", async (req, res) => {
    try {
        const userId = Number(req.params.id);

        if (
            !Number.isSafeInteger(userId) ||
            userId <= 0
        ) {
            return res.status(400).json({
                message: "Некорректный ID пользователя",
            });
        }

        const user = await User.findByPk(userId, {
            attributes: [
                "id",
                "username",
                "rating",
                "ratingCount",
                "avatar",
                "createdAt",
            ],
        });

        if (!user) {
            return res.status(404).json({
                message: "Пользователь не найден",
            });
        }

        return res.json({
            ...user.toJSON(),
            ...await getPublicUserBadges(user.id),
        });

    } catch (error) {
        console.error(
            "Ошибка получения публичного профиля:",
            safeOperationalError(error)
        );

        return res.status(500).json({
            message: "Не удалось получить профиль",
        });
    }
});

router.get('/user/:id', async (req, res) => {
    try {
        const userId = Number(req.params.id);

        const user = await User.findByPk(userId, {
            attributes: ['id', 'username', 'phone', 'rating', 'ratingCount', 'role'],
        });
        if (!user) return res.status(404).json({message: 'Пользователь не найден'});

        const reviewsCount = await OrderReview.count({where: {toUserId: userId}});

        return res.json({
            ...user.toJSON(),
            ...await getPublicUserBadges(user.id),
            reviewsCount,
        });
    } catch (err) {
        console.error('GET /auth/user/:id error:', safeOperationalError(err));
        return res.status(500).json({message: 'Ошибка сервера'});
    }
});

router.post("/recover-password", (req, res) => {
    return res.status(410).json({
        message:
            "Старый способ восстановления пароля отключён. " +
            "Используйте подтверждение по SMS.",
    });
});

router.get("/reviews/user/:userId", async (req, res) => {
    try {
        const {userId} = req.params;

        const reviews = await OrderReview.findAll({
            where: {toUserId: userId},
            order: [["createdAt", "DESC"]],
        });

        return res.json({reviews});
    } catch (e) {
        console.error(safeOperationalError(e));
        return res.status(500).json({message: "Ошибка сервера"});
    }
});

router.post("/review", authenticateToken, async (req, res) => {
    try {
        const fromUserId = Number(req.user.id);

        const {
            orderId,
            rating,
            text,
            isExpress,
            toUserId: requestedToUserId,
            isCancellationReview,
        } = req.body;

        if (!orderId) {
            return res.status(400).json({
                message: "orderId обязателен",
            });
        }

        const normalizedOrderId = Number(orderId);

        if (!Number.isInteger(normalizedOrderId) || normalizedOrderId <= 0) {
            return res.status(400).json({
                message: "Некорректный orderId",
            });
        }

        const normalizedRating = Number(rating);

        if (
            !Number.isFinite(normalizedRating) ||
            normalizedRating < 1 ||
            normalizedRating > 5
        ) {
            return res.status(400).json({
                message: "rating должен быть от 1 до 5",
            });
        }

        const cleanText =
            String(text || "").trim().slice(0, 800) ||
            null;

        let targetOrder = null;
        let orderType = "regular";

        /*
         * Если фронт явно указал express, сначала ищем
         * только экспресс-заказ.
         */
        if (isExpress === true) {
            targetOrder = await ExpressOrder.findByPk(
                normalizedOrderId
            );

            orderType = "express";
        } else {
            /*
             * Сначала обычный заказ.
             */
            targetOrder = await Order.findByPk(
                normalizedOrderId
            );

            /*
             * Если обычный заказ не найден,
             * пробуем экспресс-заказ.
             */
            if (!targetOrder) {
                targetOrder = await ExpressOrder.findByPk(
                    normalizedOrderId
                );

                if (targetOrder) {
                    orderType = "express";
                }
            }
        }

        if (!targetOrder) {
            return res.status(404).json({
                message: "Заказ не найден",
            });
        }

        const isCancelledExpressReview =
            orderType === "express" &&
            targetOrder.status === "cancelled" &&
            isCancellationReview === true;

        /*
         * Для обычных заказов отзыв разрешён только после completed.
         * Для express дополнительно допускаем отзыв после отмены,
         * когда пользователь оценивает отменившую сторону.
         */
        if (
            targetOrder.status !== "completed" &&
            !isCancelledExpressReview
        ) {
            return res.status(400).json({
                message:
                    "Отзыв можно оставить только после завершения или отмены экспресс-заказа",
            });
        }

        const creatorId = Number(targetOrder.creatorId);
        const executorId = Number(targetOrder.executorId);

        const isCreator =
            creatorId === fromUserId;

        const isExecutor =
            executorId === fromUserId;

        if (!isCreator && !isExecutor) {
            return res.status(403).json({
                message: "Вы не участник этого заказа",
            });
        }

        /*
         * По умолчанию отзыв получает второй участник заказа.
         */
        let toUserId = isCreator
            ? executorId
            : creatorId;

        /*
         * При отменённом express-заказе фронт может явно передать,
         * кого пользователь оценивает.
         */
        if (
            isCancelledExpressReview &&
            requestedToUserId
        ) {
            const requestedId =
                Number(requestedToUserId);

            const isValidTarget =
                requestedId === creatorId ||
                requestedId === executorId;

            if (!isValidTarget) {
                return res.status(400).json({
                    message:
                        "Нельзя оценить пользователя, который не участвовал в заказе",
                });
            }

            if (requestedId === fromUserId) {
                return res.status(400).json({
                    message:
                        "Нельзя оставить отзыв самому себе",
                });
            }

            toUserId = requestedId;
        }

        if (
            !Number.isInteger(toUserId) ||
            toUserId <= 0
        ) {
            return res.status(400).json({
                message:
                    "Невозможно определить второго участника",
            });
        }

        /*
         * Сначала проверяем получателя.
         * Иначе отзыв мог бы сохраниться, а затем запрос вернул бы 404.
         */
        const reviewedUser = await User.findByPk(
            toUserId
        );

        if (!reviewedUser) {
            return res.status(404).json({
                message:
                    "Пользователь для оценки не найден",
            });
        }

        /*
         * Проверяем повторный отзыв.
         */
        const existingReview =
            await OrderReview.findOne({
                where: {
                    orderId: normalizedOrderId,
                    orderType,
                    fromUserId,
                },
            });

        if (existingReview) {
            return res.status(400).json({
                message:
                    "Вы уже оставляли отзыв по этому заказу",
            });
        }

        /*
         * Создаём отзыв.
         */
        const review = await OrderReview.create({
            orderId: normalizedOrderId,
            fromUserId,
            toUserId,
            rating: normalizedRating,
            text: cleanText,
            orderType,
        });

        /*
         * Пересчитываем рейтинг получателя.
         */
        const currentRating =
            Number(reviewedUser.rating || 0);

        const currentCount =
            Number(reviewedUser.ratingCount || 0);

        const newRating =
            (
                currentRating * currentCount +
                normalizedRating
            ) /
            (currentCount + 1);

        reviewedUser.rating = newRating;
        reviewedUser.ratingCount =
            currentCount + 1;

        await reviewedUser.save();

        /*
         * Формируем понятное описание автора.
         */
        let reviewerRole = "Участник заказа";

        if (isCreator) {
            reviewerRole = "Заказчик";
        } else if (isExecutor) {
            reviewerRole = "Исполнитель";
        }

        const notificationTitle =
            "Вам оставили отзыв";

        const notificationBody =
            `${reviewerRole} оставил вам отзыв ` +
            `по заказу №${normalizedOrderId}: ` +
            `${normalizedRating} ★`;

        /*
         * Уведомление создаём после успешного сохранения отзыва
         * и пересчёта рейтинга.
         *
         * Ошибка уведомления не должна превращать успешное
         * сохранение отзыва в ошибку для пользователя.
         */
        try {
            await notifyUser({
                userId: toUserId,

                type: "review_received",

                title: notificationTitle,
                body: notificationBody,

                orderId: normalizedOrderId,
                orderType,

                data: {
                    reviewId: review.id,

                    reviewerId: fromUserId,
                    reviewedUserId: toUserId,

                    creatorId,
                    executorId,

                    rating: normalizedRating,
                    hasText: Boolean(cleanText),

                    isCancellationReview:
                        Boolean(
                            isCancelledExpressReview
                        ),
                },
            });
        } catch (notificationError) {
            console.error(
                "Ошибка отправки уведомления о новом отзыве:",
                {
                    error: safeOperationalError(notificationError),
                    reviewId: review.id,
                    orderId: normalizedOrderId,
                    orderType,
                    reviewerId: fromUserId,
                    reviewedUserId: toUserId,
                }
            );
        }

        return res.json({
            message: "Отзыв сохранён",

            review: {
                id: review.id,
                orderId: review.orderId,
                orderType: review.orderType,
                fromUserId: review.fromUserId,
                toUserId: review.toUserId,
                rating: review.rating,
                text: review.text,
                createdAt: review.createdAt,
            },

            orderType,
            toUserId,

            rating: reviewedUser.rating,
            ratingCount:
            reviewedUser.ratingCount,
        });
    } catch (e) {
        if (
            e?.name ===
            "SequelizeUniqueConstraintError" ||
            e?.original?.code === "ER_DUP_ENTRY"
        ) {
            return res.status(400).json({
                message:
                    "Вы уже оставляли отзыв по этому заказу",
            });
        }

        console.error("review error:", safeOperationalError(e));

        return res.status(500).json({
            message: "Ошибка сервера",
        });
    }
});

router.get("/reviews/my", authenticateToken, async (req, res) => {
    try {
        const fromUserId = req.user.id;

        const reviews = await OrderReview.findAll({
            where: {fromUserId},
            attributes: ["id", "orderId", "toUserId", "rating", "createdAt"],
            order: [["createdAt", "DESC"]],
        });

        return res.json({reviews});
    } catch (e) {
        console.error(safeOperationalError(e));
        return res.status(500).json({message: "Ошибка сервера"});
    }
});

router.get("/location/me", authenticateToken, async (req, res) => {
    try {
        const user = await User.findByPk(req.user.id, {
            attributes: ["id", "locationAddress", "locationLat", "locationLng", "locationSource", "locationUpdatedAt"],
        });
        if (!user) return res.status(404).json({message: "Пользователь не найден"});
        return res.json({location: user});
    } catch (e) {
        console.error(safeOperationalError(e));
        return res.status(500).json({message: "Ошибка сервера"});
    }
});

router.post("/location/me", authenticateToken, async (req, res) => {
    try {
        const {address, lat, lng, source} = req.body;

        const allowed = ["gps", "manual", "map"];
        if (source && !allowed.includes(source)) {
            return res.status(400).json({message: "Некорректный source"});
        }

        // address можно без координат (чисто ручной ввод)
        const latNum = lat === null || lat === undefined ? null : Number(lat);
        const lngNum = lng === null || lng === undefined ? null : Number(lng);

        if ((latNum !== null && !Number.isFinite(latNum)) || (lngNum !== null && !Number.isFinite(lngNum))) {
            return res.status(400).json({message: "lat/lng должны быть числами"});
        }

        await User.update(
            {
                locationAddress: address?.trim() || null,
                locationLat: latNum,
                locationLng: lngNum,
                locationSource: source || null,
                locationUpdatedAt: new Date(),
            },
            {where: {id: req.user.id}}
        );

        const updated = await User.findByPk(req.user.id, {
            attributes: ["id", "locationAddress", "locationLat", "locationLng", "locationSource", "locationUpdatedAt"],
        });

        return res.json({success: true, location: updated});
    } catch (e) {
        console.error(safeOperationalError(e));
        return res.status(500).json({message: "Ошибка сервера"});
    }
});

router.post("/categories/me", authenticateToken, async (req, res) => {
    try {
        const userId = req.user.id;
        const {categoryIds} = req.body; // ожидаем массив чисел

        if (!Array.isArray(categoryIds)) {
            return res.status(400).json({message: "categoryIds должен быть массивом"});
        }

        // чистим и валидируем
        const cleaned = [...new Set(categoryIds)]
            .map((x) => Number(x))
            .filter((x) => Number.isFinite(x));

        // проверим что такие категории существуют (важно!)
        const cats = await Category.findAll({where: {id: cleaned}});
        if (cats.length !== cleaned.length) {
            return res.status(400).json({message: "Некоторые категории не найдены"});
        }

        await User.update(
            {preferredCategoryIds: cleaned},
            {where: {id: userId}}
        );

        const updated = await User.findByPk(userId);
        return res.json({success: true, preferredCategoryIds: updated.preferredCategoryIds});
    } catch (e) {
        console.error(safeOperationalError(e));
        return res.status(500).json({message: "Ошибка сервера"});
    }
});

router.post("/vehicle/me", authenticateToken, async (req, res) => {
    try {
        const userId = req.user.id;

        const {
            vehicleBrand,
            vehicleModel,
            vehicleColor,
            vehiclePlate,
            vehicleYear,
        } = req.body;

        const brand = String(vehicleBrand || "").trim();
        const model = String(vehicleModel || "").trim();
        const color = String(vehicleColor || "").trim();
        const plate = String(vehiclePlate || "").trim().toUpperCase();
        const yearRaw = String(vehicleYear || "").trim();

        if (!brand) {
            return res.status(400).json({
                success: false,
                message: "Укажите марку автомобиля",
            });
        }

        if (!model) {
            return res.status(400).json({
                success: false,
                message: "Укажите модель автомобиля",
            });
        }

        if (!color) {
            return res.status(400).json({
                success: false,
                message: "Укажите цвет автомобиля",
            });
        }

        if (!plate) {
            return res.status(400).json({
                success: false,
                message: "Укажите государственный номер автомобиля",
            });
        }

        let normalizedYear = null;

        if (yearRaw) {
            normalizedYear = Number(yearRaw);

            const currentYear =
                new Date().getFullYear();

            if (
                !Number.isInteger(normalizedYear) ||
                normalizedYear < 1950 ||
                normalizedYear > currentYear + 1
            ) {
                return res.status(400).json({
                    success: false,
                    message: "Укажите корректный год автомобиля",
                });
            }
        }


        const user = await mutateVehicleWithLock(
            userId,
            (user) => {
                user.vehicleBrand = brand;
                user.vehicleModel = model;
                user.vehicleColor = color;
                user.vehiclePlate = plate;
                user.vehicleYear = normalizedYear;

                user.vehicleVerificationStatus = "pending";
                user.vehicleVerificationNote = null;
            }
        );


        void sendAdminNotification({
            topic: "vehicles",
            taskResource: {
                kind: "user_vehicle",
                id: String(userId),
            },

            title: "🚗 Автомобиль отправлен на проверку",

            message: [
                `Пользователь ID: ${user.id}`,
                user.username
                    ? `Имя: ${user.username}`
                    : null,
                user.phone
                    ? `Телефон: ${user.phone}`
                    : null,
                "",
                `Автомобиль: ${user.vehicleBrand} ${user.vehicleModel}`,
                `Цвет: ${user.vehicleColor}`,
                `Госномер: ${user.vehiclePlate}`,
                user.vehicleYear
                    ? `Год: ${user.vehicleYear}`
                    : null,
                user.vehiclePhoto
                    ? "Фото автомобиля: загружено"
                    : "Фото автомобиля: отсутствует",
            ]
                .filter(Boolean)
                .join("\n"),

            buttonText: "Открыть пользователей",
            buttonUrl: adminUsersUrl(),
        });

        return res.json({
            success: true,
            message: "Данные автомобиля отправлены на проверку",
            vehicle: {
                vehicleBrand: user.vehicleBrand,
                vehicleModel: user.vehicleModel,
                vehicleColor: user.vehicleColor,
                vehiclePlate: user.vehiclePlate,
                vehicleYear: user.vehicleYear,
                vehiclePhoto: user.vehiclePhoto,
                vehicleVerificationStatus:
                user.vehicleVerificationStatus,
                vehicleVerificationNote:
                user.vehicleVerificationNote,
            },
        });
    } catch (error) {
        if (error.httpStatus) {
            return res.status(error.httpStatus).json({
                success: false,
                message: error.message,
            });
        }
        console.error(
            "Ошибка сохранения автомобиля:",
            safeOperationalError(error)
        );

        return res.status(500).json({
            success: false,
            message: "Не удалось сохранить данные автомобиля",
        });
    }
});

router.post("/vehicle/photo", authenticateToken, (req, res, next) => {vehiclePhotoUpload(req, res, (error) => {
        if (!error) {
            return next();
        }

        if (
            error instanceof multer.MulterError &&
            error.code === "LIMIT_FILE_SIZE"
        ) {
            return res.status(413).json({
                success: false,
                message:
                    "Фото автомобиля должно быть не больше 5 МБ",
            });
        }

        return res.status(400).json({
            success: false,
            message:
                "Не удалось загрузить фотографию автомобиля",
        });
    });}, async (req, res) => {let newFilePath = null;try {
        const userId = Number(req.user.id);

        if (!req.file) {
            return res.status(400).json({
                success: false,
                message: "Выберите фотографию автомобиля",
            });
        }

        const format = detectVehiclePhotoFormat(
            req.file.buffer
        );

        if (!format) {
            return res.status(400).json({
                success: false,
                message:
                    "Поддерживаются фотографии JPG, PNG и WebP",
            });
        }

        const user = await User.findByPk(userId);

        if (!user) {
            return res.status(404).json({
                success: false,
                message: "Пользователь не найден",
            });
        }

        const fileName =
            `${userId}-${crypto.randomUUID()}${format.extension}`;

        newFilePath = path.join(
            vehiclePhotosDir,
            fileName
        );

        await fs.promises.writeFile(
            newFilePath,
            req.file.buffer,
            {
                flag: "wx",
                mode: 0o600,
            }
        );

        const publicPath =
            `/uploads/vehicles/${fileName}`;

    const updatedUser = await mutateVehicleWithLock(
        userId,
        (currentUser) => {
            currentUser.vehiclePhoto = publicPath;
            currentUser.vehicleVerificationStatus = "pending";
            currentUser.vehicleVerificationNote = null;
        }
    );

        void sendAdminNotification({
            topic: "vehicles",
            taskResource: {
                kind: "user_vehicle",
                id: String(userId),
            },
            title: "Фото автомобиля отправлено на проверку",
            message: `Пользователь №${updatedUser.id}. Загружена новая фотография автомобиля.`,
            buttonText: "Открыть пользователей",
            buttonUrl: adminUsersUrl(),
        });

        return res.json({
            success: true,
            message:
                "Фото автомобиля загружено и отправлено на проверку",
            vehiclePhoto: updatedUser.vehiclePhoto,
            vehicleVerificationStatus:
            updatedUser.vehicleVerificationStatus,
        });

    } catch (error) {if (newFilePath) {
            try {
                await fs.promises.rm(
                    newFilePath,
                    {force: true}
                );
            } catch (cleanupError) {
                console.error(
                    "Ошибка очистки фотографии:",
                    safeOperationalError(cleanupError)
                );
            }
        }console.error("Ошибка загрузки фото автомобиля:", safeOperationalError(error));
    if (error.httpStatus) {
        return res.status(error.httpStatus).json({
            success: false,
            message: error.message,
        });
    }
        return res.status(500).json({
            success: false,
            message:
                "Не удалось сохранить фотографию автомобиля",
        });}});

module.exports = router;

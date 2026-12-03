const { v4: uuidv4 } = require("uuid");
const express = require('express');
const router = express.Router();
const { isLaunchPaymentTypeAllowed } = require("../utils/launchPaymentPolicy");
const NodeGeocoder = require('node-geocoder');
const db = require('../models');
const { notifyUser } = require("../services/notificationService");
const {
    reserveRegularOrder,
    cancelRegularReservation,
    assertReservationActivationAllowed,
} = require("../services/regularReservationService");
const authenticateToken = require('../middlewares/userAuth');
const { Op } = require('sequelize');
const fs = require("fs");
const path = require("path");
const multer = require("multer");
const {
    canPublishOrder,
    notifyAdminsAboutNewOrder,
} = require("../services/orderPublicationService");
const {
    Order,
    User,
    Category,
    Subcategory,
    ExpressOrder,
    Service,
} = require("../models");
const {
    hasSocialCommissionBenefit,
} = require("../services/benefitService");

const {
    calculateRegularCommissionKopecks,
} = require("../utils/regularCommissionPolicy");
const {
    getPublicUserBadges,
} = require("../services/publicUserBadgesService");
const generateContractPDF = require('../utils/generateContractPDF');
const {createVerifiedAssignmentIfEligible,} = require("../services/verifiedContractService");
const {createVerifiedCompletionActIfEligible,} = require("../services/verifiedCompletionActService");
const yooKassa = require('../config/yookassaClient');
const {
    accrueOrderCommissionOnce,
} = require("../services/orderCommissionService");
const {
    assignCashRegularOrder,
} = require("../services/regularOrderAssignmentService");
const {
    startCommissionAutoCharge,
} = require("../services/commissionAutoChargeService");
const {
    createRegularOrderRequest,
} = require("../services/regularOrderRequestService");

const {
    getHourlyConsentHash,
} = require("../services/hourlyRequestConsentService");

const {
    buildHourlyRequestQuote,
} = require("../services/hourlyRequestQuoteService");
const uploadExecutorAfter = buildOrderPhotoUploader("executor_after");
const { sendNotifications } = require("../socket");
const { calculateRecommendedPrice } = require("../services/recommendedPriceService");
const { collectOrderPhotoAnnex,} = require("../services/orderPhotoAnnexService");
const {getGuaranteeEligibility, hasVerifiedIdentity,} = require("../services/guaranteeEligibilityService");
const {
    buildCompletionPaymentSnapshot,
} = require("../services/completionPaymentSnapshotService");
const {
    buildOrderContractDetails,
} = require("../services/orderContractDetailsService");
const {
    getCompletionPhase,
} = require("../services/orderCompletionWorkflowService");
const {
    getVerifiedWorkStartBlockReason,
} = require("../services/verifiedWorkStartGuard");
const {uploadsRoot, ordersRoot, tempRoot, contractsRoot, ensureDirectory,} = require("../config/storagePaths");
const uploadDocumentRoot = path.resolve(__dirname, "..", "upload-document");
ensureDirectory(uploadDocumentRoot);
const tempStorage = multer.diskStorage({destination: (req, file, cb) => {cb(null, tempRoot);},
    filename: (req, file, cb) => {
        const ext = path.extname(file.originalname) || ".jpg";
        const random = Math.round(Math.random() * 1e9);
        cb(null, `temp_${Date.now()}_${random}${ext}`);
    },
});
const upload = multer({ storage: tempStorage });

function buildOrderPhotoUploader(type) {

    const storage = multer.diskStorage({

        destination: (req, file, cb) => {
            try {

                const orderId = req.params.id;

                const dir = path.join(
                    ordersRoot,
                    `order_${orderId}`
                );

                ensureDirectory(dir);

                cb(null, dir);

            } catch (err) {
                cb(err);
            }
        },

        filename: (req, file, cb) => {

            try {

                const orderId = req.params.id;

                const dir = path.join(
                    ordersRoot,
                    `order_${orderId}`
                );

                ensureDirectory(dir);

                const ext = path.extname(file.originalname) || ".jpg";

                const existing = fs
                    .readdirSync(dir)
                    .filter(name => name.startsWith(type));

                const nextIndex = existing.length + 1;

                cb(null, `${type}_${nextIndex}${ext}`);

            } catch (err) {
                cb(err);
            }

        },

    });

    return multer({ storage });

}

const geocoder = NodeGeocoder({provider: 'yandex', apiKey: process.env.YANDEX_API_KEY, lang: 'ru-RU'});

function safeJsonArray(value) {
    if (!value) return [];
    if (Array.isArray(value)) return value;
    if (typeof value !== "string") return [];
    try {
        const parsed = JSON.parse(value);
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
}

async function hasBusyRegularOrder(Order, executorId, excludeOrderId = null) {
    const where = {
        executorId,
        status: {
            [Op.notIn]: ["completed", "cancelled", "expired"],
        },
    };

    if (excludeOrderId) {
        where.id = { [Op.ne]: excludeOrderId };
    }

    const busyOrder = await Order.findOne({ where });
    return !!busyOrder;
}

async function hasBusyExpressOrder(ExpressOrder, executorId) {
    if (!ExpressOrder) return false;

    const busyOrder = await ExpressOrder.findOne({
        where: {
            executorId,
            status: {
                [Op.in]: [
                    "accepted",
                    "on_the_way_to_A",
                    "arrived_at_A",
                    "waiting_at_A",
                    "picked_up",
                    "in_progress",
                ],
            },
        },
    });

    return Boolean(busyOrder);
}

async function removeExecutorFromOtherPendingOrders(
    Order,
    executorId,
    approvedOrderId
) {
    const candidates = await Order.findAll({
        where: {
            id: { [Op.ne]: approvedOrderId },
            status: "pending",
        },
        attributes: ["id"],
    });

    const updatedOrderIds = [];

    for (const candidate of candidates) {
        const changed = await db.sequelize.transaction(
            async (transaction) => {
                const order = await Order.findByPk(
                    candidate.id,
                    {
                        transaction,
                        lock: transaction.LOCK.UPDATE,
                    }
                );

                if (
                    !order ||
                    order.status !== "pending"
                ) {
                    return false;
                }

                const requestedExecutors =
                    safeJsonArray(order.requestedExecutors);

                const requests =
                    safeJsonArray(order.requests);

                const remainingExecutors =
                    requestedExecutors.filter(
                        (id) =>
                            Number(id) !== Number(executorId)
                    );

                const remainingRequests =
                    requests.filter(
                        (item) =>
                            Number(item.executorId) !==
                            Number(executorId)
                    );

                if (
                    remainingExecutors.length ===
                    requestedExecutors.length &&
                    remainingRequests.length ===
                    requests.length
                ) {
                    return false;
                }

                order.requestedExecutors =
                    JSON.stringify(remainingExecutors);

                order.requests =
                    JSON.stringify(remainingRequests);

                await order.save({ transaction });

                return true;
            }
        );

        if (changed) {
            updatedOrderIds.push(candidate.id);
        }
    }

    return updatedOrderIds;
}

function cleanPhoneForPayment(phone) {
    return String(phone || "").replace(/[^\d+]/g, "");
}

function sanitizeServiceDetails(value, depth = 0) {
    if (depth > 3) {
        return null;
    }

    if (value === null) {
        return null;
    }

    if (typeof value === "string") {
        return value.trim().slice(0, 1000);
    }

    if (typeof value === "number") {
        return Number.isFinite(value) ? value : null;
    }

    if (typeof value === "boolean") {
        return value;
    }

    if (Array.isArray(value)) {
        return value
            .slice(0, 30)
            .map((item) =>
                sanitizeServiceDetails(item, depth + 1)
            );
    }

    if (typeof value === "object") {
        const result = {};

        Object.entries(value)
            .slice(0, 50)
            .forEach(([key, item]) => {
                const safeKey = String(key)
                    .replace(/[^a-zA-Z0-9А-Яа-яЁё_-]/g, "")
                    .slice(0, 80);

                if (!safeKey) return;

                result[safeKey] =
                    sanitizeServiceDetails(item, depth + 1);
            });

        return result;
    }

    return null;
}

function isValidLatLngObject(value) {
    if (
        !value ||
        typeof value !== "object" ||
        Array.isArray(value)
    ) {
        return false;
    }

    const lat = Number(value.lat);
    const lng = Number(value.lng);

    if (
        !Number.isFinite(lat) ||
        !Number.isFinite(lng)
    ) {
        return false;
    }

    if (lat < -90 || lat > 90) {
        return false;
    }

    if (lng < -180 || lng > 180) {
        return false;
    }

    if (
        Math.abs(lat) < 0.000001 &&
        Math.abs(lng) < 0.000001
    ) {
        return false;
    }

    return true;
}

function calculateStraightDistanceKm(startLat, startLng, endLat, endLng) {
    const lat1 = Number(startLat);
    const lng1 = Number(startLng);
    const lat2 = Number(endLat);
    const lng2 = Number(endLng);

    if (
        !Number.isFinite(lat1) ||
        !Number.isFinite(lng1) ||
        !Number.isFinite(lat2) ||
        !Number.isFinite(lng2)
    ) {
        return null;
    }

    const earthRadiusKm = 6371;

    const toRadians = (degrees) =>
        degrees * (Math.PI / 180);

    const deltaLat =
        toRadians(lat2 - lat1);

    const deltaLng =
        toRadians(lng2 - lng1);

    const a =
        Math.sin(deltaLat / 2) ** 2 +
        Math.cos(toRadians(lat1)) *
        Math.cos(toRadians(lat2)) *
        Math.sin(deltaLng / 2) ** 2;

    const c =
        2 *
        Math.atan2(
            Math.sqrt(a),
            Math.sqrt(1 - a)
        );

    return (
        Math.round(
            earthRadiusKm * c * 10
        ) / 10
    );
}

module.exports = (io) => {

    router.get("/admin/:id", authenticateToken, async (req, res) => {
            const orderId =
                Number(req.params.id);

            if (
                !Number.isInteger(orderId) ||
                orderId <= 0
            ) {
                return res.status(400).json({
                    message:
                        "Некорректный ID заказа",
                });
            }

            try {
                /*
                 * Не доверяем роли только с фронтенда.
                 * Проверяем её по базе.
                 */
                const currentUser =
                    await User.findByPk(
                        req.user.id,
                        {
                            attributes: [
                                "id",
                                "role",
                            ],
                        }
                    );

                if (
                    !currentUser ||
                    currentUser.role !== "admin"
                ) {
                    return res.status(403).json({
                        message:
                            "Доступ разрешён только администратору",
                    });
                }

                const order =
                    await Order.findByPk(
                        orderId,
                        {
                            include: [
                                {
                                    model:
                                    db.User,

                                    as:
                                        "users",

                                    attributes: [
                                        "id",
                                        "username",
                                        "phone",
                                    ],
                                },

                                {
                                    model:
                                    db.Category,

                                    as:
                                        "category",

                                    attributes: [
                                        "id",
                                        "name",
                                    ],
                                },

                                {
                                    model:
                                    db.Subcategory,

                                    as:
                                        "subcategory",

                                    attributes: [
                                        "id",
                                        "name",
                                        "code",
                                        "formConfig",
                                        "pricingConfig",
                                    ],
                                },

                                {
                                    model:
                                    db.Service,

                                    as:
                                        "service",

                                    attributes: [
                                        "id",
                                        "name",
                                    ],
                                },
                            ],
                        }
                    );

                if (!order) {
                    return res.status(404).json({
                        message:
                            "Заказ не найден",
                    });
                }

                /*
                 * Администратор видит любой статус:
                 *
                 * pending
                 * pending_payment
                 * active
                 * completed
                 * expired
                 */
                return res.json({
                    ...order.toJSON(),

                    adminPreview:
                        true,
                });
            } catch (error) {
                console.error(
                    "Ошибка административного просмотра заказа:",
                    error
                );

                return res.status(500).json({
                    message:
                        "Ошибка сервера",
                });
            }
        });

    router.post(
        "/:id/restore",
        authenticateToken,
        async (req, res) => {
            const orderId = Number(req.params.id);
            const userId = Number(req.user.id);

            if (
                !Number.isSafeInteger(orderId) ||
                orderId <= 0
            ) {
                return res.status(400).json({
                    success: false,
                    error: "Некорректный ID заказа",
                });
            }

            try {
                const order = await Order.findByPk(
                    orderId
                );

                if (!order) {
                    return res.status(404).json({
                        success: false,
                        error: "Заказ не найден",
                    });
                }

                if (
                    Number(order.creatorId) !== userId
                ) {
                    return res.status(403).json({
                        success: false,
                        error: "Нет доступа к заказу",
                    });
                }

                if (
                    order.status !== "expired" ||
                    order.creatorHidden ||
                    order.adminDeleted
                ) {
                    return res.status(409).json({
                        success: false,
                        error:
                            "Заказ не может быть восстановлен",
                    });
                }

                if (order.paymentType === "guarantee") {
                    return res.status(409).json({
                        success: false,
                        error:
                            "Восстановление гарантийного заказа пока недоступно",
                    });
                }

                const requiresPromotionPayment =
                    Number(order.promotionCost || 0) > 0 &&
                    !order.promotionPaidAt;

                const nextStatus =
                    requiresPromotionPayment
                        ? "pending_payment"
                        : "pending";

                const now = new Date();

                const [updatedCount] = await Order.update(
                    {
                        status: nextStatus,
                        createdAt: now,
                        updatedAt: now,
                    },
                    {
                        where: {
                            id: orderId,
                            creatorId: userId,
                            status: "expired",
                            creatorHidden: false,
                            adminDeleted: false,
                        },
                    }
                );

                if (updatedCount !== 1) {
                    return res.status(409).json({
                        success: false,
                        error:
                            "Состояние заказа изменилось. Обновите страницу.",
                    });
                }

                await req.logAction?.({
                    req,
                    actorUserId: userId,
                    actorRole: "user",
                    actionType: "order_restore",
                    entityType: "order",
                    entityId: orderId,
                    orderId,
                    meta: {
                        newStatus: nextStatus,
                        requiresPromotionPayment,
                    },
                });

                if (nextStatus === "pending") {
                    io.emit("orderUpdated");
                }

                return res.json({
                    success: true,
                    status: nextStatus,
                    requiresPromotionPayment,
                    message: requiresPromotionPayment
                        ? "Заказ восстановлен и ожидает оплаты продвижения"
                        : "Заказ восстановлен",
                });
            } catch (error) {
                console.error(
                    "Ошибка при восстановлении заказа:",
                    error
                );

                return res.status(500).json({
                    success: false,
                    error: "Ошибка сервера",
                });
            }
        }
    );

    router.post("/", authenticateToken, upload.array("images", 5), async (req, res) => {
        try {
            let {
                address,
                description,
                workTime,
                isAsap,
                proposedSum,
                categoryId,
                subcategoryId,
                serviceId,
                serviceDetails,
                coordinates: incomingCoords,
                promotion,
                paymentType,
            } = req.body;

            const userId = req.user.id;

            const PROMOTION_PRICES = { highlight: 50, recommended: 100, push: 150 };

            // promotion
            let parsedPromotion = {};
            try {
                parsedPromotion = JSON.parse(promotion || "{}");
            } catch (e) {
                parsedPromotion = {};
            }

            let parsedServiceDetails = {};

            try {
                if (typeof serviceDetails === "string") {
                    parsedServiceDetails = JSON.parse(serviceDetails || "{}");
                } else if (
                    serviceDetails &&
                    typeof serviceDetails === "object" &&
                    !Array.isArray(serviceDetails)
                ) {
                    parsedServiceDetails = serviceDetails;
                }
            } catch (e) {
                return res.status(400).json({
                    message: "Некорректные дополнительные параметры услуги",
                });
            }

            if (
                !parsedServiceDetails ||
                typeof parsedServiceDetails !== "object" ||
                Array.isArray(parsedServiceDetails)
            ) {
                return res.status(400).json({
                    message: "Дополнительные параметры услуги должны быть объектом",
                });
            }

            parsedServiceDetails =
                sanitizeServiceDetails(parsedServiceDetails);

            const serviceDetailsSize = Buffer.byteLength(
                JSON.stringify(parsedServiceDetails),
                "utf8"
            );

            if (serviceDetailsSize > 20000) {
                return res.status(400).json({
                    message: "Слишком большой объём дополнительных параметров заказа",
                });
            }

            delete parsedServiceDetails.recommendedPrice;
            delete parsedServiceDetails.recommendedPriceMin;
            delete parsedServiceDetails.recommendedPriceMax;
            delete parsedServiceDetails.pricingCalculator;
            delete parsedServiceDetails.pricingModel;
            delete parsedServiceDetails.pricingBilledHours;
            delete parsedServiceDetails.pricingMinimumHours;
            delete parsedServiceDetails.pricingFirstHourPrice;
            delete parsedServiceDetails.pricingNextHourPrice;
            delete parsedServiceDetails.pricingCalloutPrice;
            delete parsedServiceDetails.pricingVehicleHourlyRate;
            delete parsedServiceDetails.pricingHelperHourlyRate;
            delete parsedServiceDetails.pricingConfigVersion;
            delete parsedServiceDetails.pricingCalculatedAt;
            delete parsedServiceDetails.pricingSource;
            delete parsedServiceDetails.pricingBreakdown;

            // helpers
            const looksLikeCoordsAddress = (v) => {
                if (!v) return true;
                const s = String(v).trim();
                return s === "" || s.startsWith("Координаты:");
            };

            const parseLatLng = (v) => {
                if (!v) return null;

                const raw = Array.isArray(v) ? v[0] : v;
                if (typeof raw !== "string" || !raw.includes(",")) return null;

                const [latStr, lngStr] = raw.split(",").map((x) => x.trim());
                const lat = Number(latStr);
                const lng = Number(lngStr);

                if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;

                if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;

                // 0,0 почти всегда означает ошибку определения координат
                if (Math.abs(lat) < 0.000001 && Math.abs(lng) < 0.000001) return null;

                return { lat, lng };
            };

            // 1) Координаты: либо с фронта, либо из геокодера по адресу
            let coordinatesStr = null;
            let latlng = parseLatLng(incomingCoords);

            if (latlng) {
                coordinatesStr = `${latlng.lat},${latlng.lng}`;
            }

            if (!coordinatesStr) {
                if (!address || !String(address).trim()) {
                    return res.status(400).json({ message: "Адрес обязателен" });
                }

                const geoData = await geocoder.geocode(address);
                if (!geoData || !geoData.length) {
                    return res.status(404).json({ message: "Адрес не найден" });
                }

                const { latitude, longitude } = geoData[0];

                latlng = {
                    lat: Number(latitude),
                    lng: Number(longitude),
                };

                if (
                    !Number.isFinite(latlng.lat) ||
                    !Number.isFinite(latlng.lng) ||
                    latlng.lat < -90 ||
                    latlng.lat > 90 ||
                    latlng.lng < -180 ||
                    latlng.lng > 180 ||
                    (Math.abs(latlng.lat) < 0.000001 && Math.abs(latlng.lng) < 0.000001)
                ) {
                    return res.status(400).json({
                        message: "Не удалось определить корректные координаты адреса. Выберите адрес на карте или уточните адрес.",
                    });
                }

                coordinatesStr = `${latlng.lat},${latlng.lng}`;
            }

            // 2) Reverse-geocode: если адрес пустой/“Координаты: …” — получаем нормальный адрес
            if (latlng && looksLikeCoordsAddress(address)) {
                try {
                    const rev = await geocoder.reverse({ lat: latlng.lat, lon: latlng.lng });
                    if (Array.isArray(rev) && rev[0]) {
                        address =
                            rev[0].formattedAddress ||
                            rev[0].streetName ||
                            rev[0].city ||
                            `${latlng.lat.toFixed(5)}, ${latlng.lng.toFixed(5)}`;
                    }
                } catch (e) {
                    // если reverse не сработал — оставляем что было
                }
            }

            // promotionTotal
            const promotionTotal = Object.entries(parsedPromotion).reduce((sum, [key, enabled]) => {
                return enabled && PROMOTION_PRICES[key] ? sum + PROMOTION_PRICES[key] : sum;
            }, 0);

            let status =
                promotionTotal > 0
                    ? "pending_payment"
                    : "pending";

            // --- normalize and validate category/subcategory ids ---

            categoryId = Array.isArray(categoryId)
                ? categoryId[0]
                : categoryId;

            subcategoryId = Array.isArray(subcategoryId)
                ? subcategoryId[0]
                : subcategoryId;

            serviceId = Array.isArray(serviceId)
                ? serviceId[0]
                : serviceId;

            const catId = Number(categoryId);

            if (!Number.isInteger(catId) || catId <= 0) {
                return res.status(400).json({
                    message: "Выберите корректную категорию",
                });
            }

            const subId =
                subcategoryId === null ||
                subcategoryId === undefined ||
                String(subcategoryId).trim() === ""
                    ? null
                    : Number(subcategoryId);

            if (
                subId !== null &&
                (!Number.isInteger(subId) || subId <= 0)
            ) {
                return res.status(400).json({
                    message: "Выберите корректную подкатегорию",
                });
            }

            const normalizedSubId = subId;

            const svcId =
                serviceId === null ||
                serviceId === undefined ||
                String(serviceId).trim() === ""
                    ? null
                    : Number(serviceId);

            if (
                svcId !== null &&
                (!Number.isInteger(svcId) || svcId <= 0)
            ) {
                return res.status(400).json({
                    message: "Передан некорректный serviceId",
                });
            }

            const normalizedSvcId = svcId;

// Проверяем существование категории.
// В этом роуте разрешены только обычные категории.
            const selectedCategory = await Category.findOne({
                where: {
                    id: catId,
                    is_express: false,
                },
                attributes: [
                    "id",
                    "name",
                    "is_express",
                ],
            });

            if (!selectedCategory) {
                return res.status(400).json({
                    message:
                        "Категория не найдена или недоступна для обычного заказа",
                });
            }

// Если подкатегория передана,
// она обязательно должна принадлежать выбранной категории.
            let selectedSubcategory = null;

            if (normalizedSubId !== null) {
                selectedSubcategory = await Subcategory.findOne({
                    where: {
                        id: normalizedSubId,
                        categoryId: catId,
                    },
                    attributes: [
                        "id",
                        "name",
                        "code",
                        "categoryId",
                        "price",
                        "formConfig",
                        "pricingConfig",
                    ],
                });

                if (!selectedSubcategory) {
                    return res.status(400).json({
                        message:
                            "Подкатегория не найдена или не относится к выбранной категории",
                    });
                }
            }

            const simplifiedRepair =
                Number(catId) === 4 &&
                parsedServiceDetails.simplifiedRepair === true;

            parsedServiceDetails.simplifiedRepair =
                simplifiedRepair;

            const configuredFields = !simplifiedRepair &&
                Array.isArray(
                    selectedSubcategory?.formConfig?.fields
                )
                ? selectedSubcategory.formConfig.fields
                : [];

            for (const field of configuredFields) {
                let value =
                    parsedServiceDetails?.[field.key];

                if (field.required) {
                    const isEmpty =
                        value === undefined ||
                        value === null ||
                        String(value).trim() === "";

                    if (isEmpty) {
                        return res.status(400).json({
                            message:
                                `Заполните обязательное поле «${field.label}»`,
                        });
                    }
                }

                if (
                    field.type === "address" &&
                    field.required
                ) {
                    const coordinatesKey =
                        field.coordinatesKey ||
                        `${field.key}Coordinates`;

                    const coordinates =
                        parsedServiceDetails?.[
                            coordinatesKey
                            ];

                    if (
                        !isValidLatLngObject(
                            coordinates
                        )
                    ) {
                        return res.status(400).json({
                            message:
                                `Выберите точный адрес в поле «${field.label}»`,
                        });
                    }
                }

                if (
                    field.type === "number" &&
                    value !== undefined &&
                    value !== null &&
                    value !== ""
                ) {
                    const numberValue =
                        Number(value);

                    if (
                        !Number.isFinite(
                            numberValue
                        )
                    ) {
                        return res.status(400).json({
                            message:
                                `В поле «${field.label}» должно быть число`,
                        });
                    }

                    if (
                        field.min !== undefined &&
                        numberValue <
                        Number(field.min)
                    ) {
                        return res.status(400).json({
                            message:
                                `Минимальное значение поля «${field.label}» — ${field.min}`,
                        });
                    }

                    if (
                        field.max !== undefined &&
                        numberValue >
                        Number(field.max)
                    ) {
                        return res.status(400).json({
                            message:
                                `Максимальное значение поля «${field.label}» — ${field.max}`,
                        });
                    }

                    parsedServiceDetails[
                        field.key
                        ] = numberValue;

                    value = numberValue;
                }

                if (
                    field.type === "boolean" &&
                    value !== undefined &&
                    value !== null
                ) {
                    const normalizedBoolean =
                        value === true ||
                        value === 1 ||
                        value === "1" ||
                        String(value)
                            .toLowerCase() ===
                        "true";

                    parsedServiceDetails[
                        field.key
                        ] = normalizedBoolean;

                    value = normalizedBoolean;
                }

                if (
                    field.type === "select" &&
                    value !== undefined &&
                    value !== null &&
                    value !== ""
                ) {
                    const allowedValues =
                        Array.isArray(field.options)
                            ? field.options.map(
                                (option) =>
                                    String(
                                        option.value
                                    )
                            )
                            : [];

                    const stringValue =
                        String(value);

                    if (
                        allowedValues.length > 0 &&
                        !allowedValues.includes(
                            stringValue
                        )
                    ) {
                        return res.status(400).json({
                            message:
                                `Выберите корректное значение поля «${field.label}»`,
                        });
                    }

                    parsedServiceDetails[
                        field.key
                        ] = stringValue;

                    value = stringValue;
                }

                if (
                    ["text", "textarea"].includes(
                        field.type
                    ) &&
                    value !== undefined &&
                    value !== null
                ) {
                    const stringValue =
                        String(value).trim();

                    const maximumLength =
                        Number(
                            field.maxLength ||
                            1000
                        );

                    if (
                        stringValue.length >
                        maximumLength
                    ) {
                        return res.status(400).json({
                            message:
                                `Поле «${field.label}» слишком длинное`,
                        });
                    }

                    parsedServiceDetails[
                        field.key
                        ] = stringValue;
                }
            }

            // --- paymentType default ---
            paymentType = Array.isArray(paymentType) ? paymentType[0] : paymentType;
            paymentType = String(paymentType || "").trim();

            if (!paymentType) paymentType = "cash";

            const allowedPaymentTypes = new Set(["cash", "guarantee", "installment"]);
            if (!allowedPaymentTypes.has(paymentType)) {
                return res.status(400).json({ message: "Некорректный paymentType" });
            }


            if (!isLaunchPaymentTypeAllowed(paymentType)) {
                return res.status(503).json({
                    success: false,
                    code: "PAYMENT_METHOD_UNAVAILABLE",
                    message: "Сейчас доступна только оплата работы напрямую исполнителю.",
                });
            }

            if (paymentType === "guarantee") {
                status = "pending_payment";
                const eligibility =
                    await getGuaranteeEligibility(userId);

                if (!eligibility.verified) {
                    return res.status(403).json({
                        message:
                            "Гарантийная сделка доступна " +
                            "только после подтверждения личности.",
                    });
                }

                if (!eligibility.operational) {
                    return res.status(503).json({
                        message:
                            "Гарантийная оплата ещё подключается. " +
                            "Пока выберите оплату напрямую исполнителю.",
                    });
                }
            }



            if (!coordinatesStr || !latlng) {
                return res.status(400).json({
                    message: "Координаты заказа обязательны. Выберите адрес из подсказки, по GPS или на карте.",
                });
            }

            proposedSum = Array.isArray(proposedSum)
                ? proposedSum[0]
                : proposedSum;

            const proposedSumRaw = Number(proposedSum);

            if (
                !Number.isFinite(proposedSumRaw) ||
                proposedSumRaw <= 0
            ) {
                return res.status(400).json({
                    message:
                        "Стоимость заказа должна быть больше нуля",
                });
            }

            if (proposedSumRaw > 300000) {
                return res.status(400).json({
                    message: "Слишком большая стоимость заказа. Проверьте сумму.",
                });
            }

            const safeProposedSum = Math.round(proposedSumRaw * 100) / 100;

            // --- normalize ASAP / work time ---

            isAsap = Array.isArray(isAsap) ? isAsap[0] : isAsap;
            workTime = Array.isArray(workTime) ? workTime[0] : workTime;

            const normalizedIsAsap =
                isAsap === true ||
                isAsap === 1 ||
                isAsap === "1" ||
                String(isAsap).toLowerCase() === "true";

            let normalizedWorkTime = null;

            if (!normalizedIsAsap) {
                if (!workTime || !String(workTime).trim()) {
                    return res.status(400).json({
                        message: "Выберите дату и время выполнения заказа",
                    });
                }

                const parsedWorkTime = new Date(workTime);

                if (Number.isNaN(parsedWorkTime.getTime())) {
                    return res.status(400).json({
                        message: "Указано некорректное время выполнения заказа",
                    });
                }

                if (parsedWorkTime.getTime() < Date.now()) {
                    return res.status(400).json({
                        message: "Время выполнения заказа не может быть в прошлом",
                    });
                }

                normalizedWorkTime = parsedWorkTime;
            }

            const destinationField =
                configuredFields.find(
                    (field) =>
                        field.type === "address" &&
                        field.required
                );

            if (destinationField) {
                const coordinatesKey =
                    destinationField.coordinatesKey ||
                    `${destinationField.key}Coordinates`;

                const destinationCoordinates =
                    parsedServiceDetails[
                        coordinatesKey
                        ];

                if (
                    !isValidLatLngObject(
                        destinationCoordinates
                    )
                ) {
                    return res.status(400).json({
                        message:
                            `Выберите точный адрес в поле «${destinationField.label}»`,
                    });
                }

                const [
                    startLatValue,
                    startLngValue,
                ] = String(coordinatesStr)
                    .split(",")
                    .map((item) =>
                        Number(item.trim())
                    );

                const straightDistanceKm =
                    calculateStraightDistanceKm(
                        startLatValue,
                        startLngValue,
                        destinationCoordinates.lat,
                        destinationCoordinates.lng
                    );

                if (straightDistanceKm === null) {
                    return res.status(400).json({
                        message:
                            "Не удалось рассчитать расстояние между адресами",
                    });
                }

                const distanceCoefficient = 1.35;

                const estimatedRoadDistanceKm =
                    Math.round(
                        straightDistanceKm *
                        distanceCoefficient *
                        10
                    ) / 10;

                parsedServiceDetails = {
                    ...parsedServiceDetails,

                    straightDistanceKm,
                    estimatedRoadDistanceKm,

                    distanceKm:
                    estimatedRoadDistanceKm,

                    distanceCoefficient,

                    distanceType:
                        "estimated_from_coordinates",
                };
            } else {
                delete parsedServiceDetails
                    .straightDistanceKm;

                delete parsedServiceDetails
                    .estimatedRoadDistanceKm;

                delete parsedServiceDetails
                    .distanceKm;

                delete parsedServiceDetails
                    .distanceCoefficient;

                delete parsedServiceDetails
                    .distanceType;
            }

            const serverRecommendedPrice =
                calculateRecommendedPrice({
                    pricingConfig:
                    selectedSubcategory
                        ?.pricingConfig,

                    serviceDetails:
                    parsedServiceDetails,
                });

            if (serverRecommendedPrice) {
                parsedServiceDetails = {
                    ...parsedServiceDetails,

                    recommendedPrice:
                    serverRecommendedPrice
                        .recommendedPrice,

                    recommendedPriceMin:
                    serverRecommendedPrice
                        .minPrice,

                    recommendedPriceMax:
                    serverRecommendedPrice
                        .maxPrice,

                    pricingCalculator:
                    serverRecommendedPrice
                        .calculator,

                    pricingModel:
                    serverRecommendedPrice
                        .pricingModel,

                    pricingBilledHours:
                    serverRecommendedPrice
                        .billedHours,

                    pricingMinimumHours:
                    serverRecommendedPrice
                        .minimumHours,

                    pricingFirstHourPrice:
                    serverRecommendedPrice
                        .firstHourPrice,

                    pricingNextHourPrice:
                    serverRecommendedPrice
                        .nextHourPrice,

                    pricingCalloutPrice:
                    serverRecommendedPrice
                        .calloutPrice,

                    pricingVehicleHourlyRate:
                    serverRecommendedPrice
                        .vehicleHourlyRate,

                    pricingHelperHourlyRate:
                    serverRecommendedPrice
                        .helperHourlyRate,

                    pricingConfigVersion:
                    serverRecommendedPrice
                        .configVersion,

                    pricingCalculatedAt:
                        new Date()
                            .toISOString(),

                    pricingSource:
                        "server",

                    pricingBreakdown:
                        Array.isArray(
                            serverRecommendedPrice
                                .breakdown
                        )
                            ? serverRecommendedPrice
                                .breakdown
                            : [],
                };
            }

            const creatorSocialBenefitAtCreation =
                await hasSocialCommissionBenefit({
                    userId,
                });

            // 3) Сначала создаём заказ БЕЗ финальных путей картинок
            const newOrder = await Order.create({
                userId,
                address: String(address || "").trim(),
                description: String(description || "").trim(),

                isAsap: normalizedIsAsap,
                workTime: normalizedWorkTime,

                proposedSum: safeProposedSum,
                coordinates: coordinatesStr,
                createdAt: new Date(),
                images: [],
                creatorId: userId,
                creatorSocialBenefitAtCreation,
                status,
                categoryId: catId,
                subcategoryId: normalizedSubId,
                serviceId: normalizedSvcId,
                serviceDetails: parsedServiceDetails,
                paymentType,

                promotionCost: promotionTotal,
                promotionRequested: parsedPromotion,

                is_highlighted: promotionTotal > 0 ? false : !!parsedPromotion.highlight,
                is_recommended: promotionTotal > 0 ? false : !!parsedPromotion.recommended,
                is_push_notified: promotionTotal > 0 ? false : !!parsedPromotion.push,
            });

            // 4) Создаём папку заказа и переносим туда файлы из temp
            const orderDir = path.join(
                ordersRoot,
                `order_${newOrder.id}`
            );

            ensureDirectory(orderDir);

            let photoUrls = [];

            if (req.files && req.files.length > 0) {
                photoUrls = req.files.map((file, index) => {
                    const ext = path.extname(file.originalname) || path.extname(file.filename) || ".jpg";
                    const newFileName = `customer_${index + 1}${ext}`;
                    const newPath = path.join(orderDir, newFileName);

                    fs.renameSync(file.path, newPath);

                    return `/uploads/orders/order_${newOrder.id}/${newFileName}`;
                });

                newOrder.images = photoUrls;
                await newOrder.save();
            }

            await req.logAction({
                req,
                actorUserId: userId,
                actorRole: "user",
                actionType: "order_create",
                entityType: "order",
                entityId: newOrder.id,
                orderId: newOrder.id,
                meta: {
                    status: newOrder.status,
                    paymentType: newOrder.paymentType,
                    isAsap: newOrder.isAsap,
                    workTime: newOrder.workTime,
                    categoryId: newOrder.categoryId,
                    categoryName: selectedCategory.name,
                    subcategoryId: newOrder.subcategoryId,
                    subcategoryName: selectedSubcategory?.name || null,
                    serviceId: newOrder.serviceId,
                    serviceDetails: newOrder.serviceDetails,
                    proposedSum: newOrder.proposedSum,
                    promotionTotal: newOrder.promotionCost,
                    coords: newOrder.coordinates,
                    imagesCount: photoUrls.length,
                    imagePaths: photoUrls,
                    socialCommissionDiscountEligible:
                    creatorSocialBenefitAtCreation,
                    recommendedPrice:
                        serverRecommendedPrice
                            ?.recommendedPrice || null,

                    recommendedPriceMin:
                        serverRecommendedPrice
                            ?.minPrice || null,

                    recommendedPriceMax:
                        serverRecommendedPrice
                            ?.maxPrice || null,

                    pricingCalculator:
                        serverRecommendedPrice
                            ?.calculator || null,

                    pricingConfigVersion:
                        serverRecommendedPrice
                            ?.configVersion || null,

                    pricingBreakdown:
                        serverRecommendedPrice
                            ?.breakdown || [],
                },
            });

            if (canPublishOrder(newOrder)) {
                await notifyAdminsAboutNewOrder({
                    order: newOrder,
                    category: selectedCategory,
                    subcategory: selectedSubcategory,
                    creatorId: userId,
                });

                io.emit("orderUpdated");
            }
            return res.status(201).json({
                ...newOrder.toJSON(),

                pricing: serverRecommendedPrice
                    ? {
                        recommendedPrice:
                        serverRecommendedPrice.recommendedPrice,

                        minPrice:
                        serverRecommendedPrice.minPrice,

                        maxPrice:
                        serverRecommendedPrice.maxPrice,

                        calculator:
                        serverRecommendedPrice.calculator,

                        source: "server",

                        breakdown:
                            serverRecommendedPrice
                                .breakdown || [],
                    }
                    : null,
            });

        } catch (error) {
            console.error("Ошибка при создании заказа:", error);
            return res.status(500).json({ message: "Ошибка сервера" });
        }
    });

    router.post("/:id/remind-complete", authenticateToken, async (req, res) => {
        try {
            const orderId = Number(req.params.id);
            const userId = Number(req.user.id);

            if (!Number.isFinite(orderId) || orderId <= 0) {
                return res.status(400).json({
                    success: false,
                    message: "Некорректный id заказа",
                });
            }

            const order = await Order.findByPk(orderId);

            if (!order) {
                return res.status(404).json({
                    success: false,
                    message: "Заказ не найден",
                });
            }

            const creatorId = Number(order.creatorId);
            const executorId = Number(order.executorId);

            const isParticipant =
                userId === creatorId || userId === executorId;

            if (!isParticipant) {
                return res.status(403).json({
                    success: false,
                    message: "Нет доступа к заказу",
                });
            }

            const completedBy = Array.isArray(order.completedBy)
                ? order.completedBy.map(Number).filter(Number.isFinite)
                : [];

            if (!completedBy.includes(userId)) {
                return res.status(400).json({
                    success: false,
                    message: "Сначала подтвердите завершение со своей стороны",
                });
            }

            if (order.status === "completed") {
                return res.status(400).json({
                    success: false,
                    message: "Заказ уже завершён",
                });
            }

            const targetUserId =
                userId === creatorId ? executorId : creatorId;

            if (!targetUserId) {
                return res.status(400).json({
                    success: false,
                    message: "Не удалось определить второго участника",
                });
            }

            await notifyUser({
                userId: targetUserId,
                type: "order_completion_reminder",
                title: "Подтвердите завершение заказа",
                body: `Участник заказа №${order.id} уже подтвердил завершение. Проверьте заказ и подтвердите завершение.`,
                orderId: order.id,
                orderType: "regular",
                data: {
                    orderId: order.id,
                    orderType: "regular",
                    creatorId: order.creatorId,
                    executorId: order.executorId,
                },
            });

            await sendNotifications(targetUserId);

            return res.json({
                success: true,
                message: "Напоминание отправлено",
            });
        } catch (e) {
            console.error("remind-complete error:", e);
            return res.status(500).json({
                success: false,
                message: "Ошибка сервера",
            });
        }
    });

    router.post(
        "/notifications/read-requests",
        authenticateToken,
        async (req, res) => {
            try {
                const userId = Number(req.user.id);

                const [updatedCount] =
                    await db.Notification.update(
                        {
                            isRead: true,
                        },
                        {
                            where: {
                                userId,
                                type: "order_request",
                                isRead: false,
                            },
                        }
                    );

                await sendNotifications(userId);

                return res.json({
                    success: true,
                    updatedCount,
                });
            } catch (error) {
                console.error(
                    "Ошибка отметки просмотра откликов:",
                    error
                );

                return res.status(500).json({
                    success: false,
                    message:
                        "Не удалось обновить уведомления",
                });
            }
        }
    );

    router.get("/all", async (req, res) => {
        try {
            const {
                categoryId,
                subcategoryId,
                serviceId,
            } = req.query;

            const whereClause = {
                status: "pending",
                creatorHidden: false,
                adminDeleted: false,
                paymentType: {
                    [Op.ne]: "guarantee",
                },
            };

            if (categoryId) {
                whereClause.categoryId =
                    Number(categoryId);
            }

            if (subcategoryId) {
                whereClause.subcategoryId =
                    Number(subcategoryId);
            }

            if (serviceId) {
                whereClause.serviceId =
                    Number(serviceId);
            }

            const orders = await Order.findAll({
                attributes: [
                    "id",
                    "createdAt",
                    "address",
                    "description",
                    "workTime",
                    "isAsap",
                    "images",
                    "proposedSum",
                    "creatorId",
                    "coordinates",
                    "executorId",
                    "status",
                    "paymentType",

                    "is_highlighted",
                    "is_recommended",
                    "is_push_notified",

                    "categoryId",
                    "subcategoryId",
                    "serviceId",

                    /*
                     * Новое поле с параметрами услуги,
                     * расстоянием и расчётом цены.
                     */
                    "serviceDetails",
                ],

                where: whereClause,

                include: [
                    {
                        model: db.Category,
                        as: "category",
                        attributes: [
                            "id",
                            "name",
                        ],
                    },

                    {
                        model: db.Subcategory,
                        as: "subcategory",
                        attributes: [
                            "id",
                            "name",
                            "code",
                            "formConfig",
                        ],
                    },

                    {
                        model: db.Service,
                        as: "service",
                        attributes: [
                            "id",
                            "name",
                        ],
                    },
                ],

                order: [
                    ["is_recommended", "DESC"],
                    ["createdAt", "DESC"],
                ],
            });

            return res.json(orders);
        } catch (error) {
            console.error(
                "❌ Ошибка при получении заказов:",
                error
            );

            return res.status(500).json({
                message: "Ошибка сервера",
            });
        }
    });

    router.get('/active-orders', authenticateToken, async (req, res) => {
        try {
            const userId = req.user.id;

            const activeOrders = await Order.findAll({
                where: {
                    status: {
                        [Op.in]: ["active", "reserved"],
                    },
                    [Op.or]: [{ creatorId: userId }, { executorId: userId }],
                },
                include: [
                    { model: db.Category, as: 'category', attributes: ['id', 'name'] },
                    { model: db.Subcategory, as: 'subcategory', attributes: ['id', 'name'] },
                    { model: User, as: 'creator', attributes: ['id', 'username']},
                    { model: User, as: 'executor', attributes: ['id', 'username']},
                ],
            });

            if (!activeOrders.length) {
                return res.json({ orders: activeOrders, notifications: [] });
            }

            const orderIds = activeOrders.map(order => order.id);

            const notifications = await db.Notification.findAll({
                where: {
                    orderId: { [Op.in]: orderIds }, // Используем Op.in для поиска по массиву
                    userId: userId, // Только для текущего пользователя
                    isRead: false,  // Только непрочитанные
                }
            });


            const ordersWithCompletionPhase = await Promise.all(
                activeOrders.map(async (order) => {
                    const phase =
                        order.status === "reserved"
                            ? "reserved"
                            : await getCompletionPhase(order);

                    let reservationSourceCompleted = false;

                    if (
                        order.status === "reserved" &&
                        order.reservationSourceOrderId
                    ) {
                        const sourceOrder = await Order.findByPk(
                            order.reservationSourceOrderId,
                            {
                                attributes: ["status"],
                            }
                        );

                        reservationSourceCompleted =
                            sourceOrder?.status === "completed";
                    }

                    let completionRemarks = null;

                    if (
                        phase === "needs_correction" ||
                        phase === "awaiting_review"
                    ) {
                        const initial = await db.OrderCompletionDecision.findOne({
                            where: {
                                orderId: order.id,
                                userId: order.creatorId,
                            },
                        });

                        const latest = await db.OrderCompletionCorrection.findOne({
                            where: { orderId: order.id },
                            order: [["id", "DESC"]],
                        });

                        completionRemarks =
                            latest?.eventType === "rejected"
                                ? latest.comment
                                : initial?.remarks || null;
                    }

                    return {
                        ...order.toJSON(),
                        completionPhase: phase,
                        completionRemarks,
                        reservationSourceCompleted,
                    };
                })
            );


            res.json({
                orders: ordersWithCompletionPhase,
                notifications,
            });


        } catch (error) {
            console.error('Ошибка при получении активных заказов:', error);
            res.status(500).json({ message: 'Ошибка сервера' });
        }
    });

    router.get("/:id", async (req, res) => {
        const orderId = Number(req.params.id);

        if (
            !Number.isInteger(orderId) ||
            orderId <= 0
        ) {
            return res.status(400).json({
                message: "Некорректный ID заказа",
            });
        }

        try {
            const order = await Order.findByPk(
                orderId,
                {
                    include: [
                        {
                            model: db.User,
                            as: "users",
                            attributes: [
                                "id",
                                "username",
                                "phone",
                            ],
                        },

                        {
                            model: db.Category,
                            as: "category",
                            attributes: [
                                "id",
                                "name",
                            ],
                        },

                        {
                            model: db.Subcategory,
                            as: "subcategory",
                            attributes: [
                                "id",
                                "name",
                                "code",
                                "formConfig",
                            ],
                        },

                        {
                            model: db.Service,
                            as: "service",
                            attributes: [
                                "id",
                                "name",
                            ],
                        },
                    ],
                }
            );

            if (!order) {
                return res.status(404).json({
                    message: "Заказ не найден",
                });
            }

            if (
                String(order.status) ===
                "pending_payment"
            ) {
                return res.status(404).json({
                    message:
                        "Заказ не найден",
                });
            }

            return res.json(order);
        } catch (error) {
            console.error(
                "Ошибка получения заказа:",
                error
            );

            return res.status(500).json({
                message: "Ошибка сервера",
            });
        }
    });

    router.get('/me/status', authenticateToken, async (req, res) => {
        try {
            const user = await User.findByPk(req.user.id);
            if (!user) {
                return res.status(404).json({ message: 'Пользователь не найден' });
            }

            res.json({ debt: user.debt });  // ← ИСПРАВЛЕНО
        } catch (err) {
            console.error('Ошибка при проверке статуса пользователя:', err);
            res.status(500).json({ message: 'Ошибка сервера' });
        }
    });

    router.post(
        "/:id/hourly-quote",
        authenticateToken,
        async (req, res) => {
            try {
                if (
                    process.env.HOURLY_REQUESTS_ENABLED !== "true"
                ) {
                    return res.status(409).json({
                        message:
                            "Почасовые отклики пока недоступны",
                    });
                }

                const orderId =
                    Number(req.params.id);

                const executorId =
                    Number(req.user.id);

                if (
                    !Number.isSafeInteger(orderId) ||
                    orderId <= 0
                ) {
                    return res.status(400).json({
                        message:
                            "Некорректный заказ",
                    });
                }

                const order =
                    await Order.findByPk(orderId);

                const quote =
                    buildHourlyRequestQuote({
                        order,
                        executorId,

                        proposedSum:
                            req.body?.proposedSum,
                    });


                res.setHeader(
                    "Cache-Control",
                    "no-store"
                );

                return res.json({
                    success: true,
                    quote,
                });

            } catch (error) {
                if (!error.httpStatus) {
                    console.error(
                        "Ошибка предварительного расчёта:",
                        error
                    );
                }

                return res.status(
                    error.httpStatus || 500
                ).json({
                    message: error.httpStatus
                        ? error.message
                        : "Не удалось рассчитать тариф",
                });
            }
        }
    );

    router.post("/:id/request", authenticateToken, async (req, res) => {
        try {
            const executorId = Number(req.user.id);

            if (
                req.body?.acceptHourlyTerms === true
            ) {
                if (
                    process.env.HOURLY_REQUESTS_ENABLED !== "true"
                ) {
                    return res.status(409).json({
                        message:
                            "Почасовые отклики пока недоступны",
                    });
                }

                const hourlyOrder =
                    await Order.findByPk(req.params.id);

                if (!hourlyOrder) {
                    return res.status(404).json({
                        message: "Заказ не найден",
                    });
                }

            }

            const result = await createRegularOrderRequest({
                orderId: req.params.id,
                executorId,

                proposedSum: req.body?.proposedSum,
                comment: req.body?.comment,
                availableAt: req.body?.availableAt,

                acceptHourlyTerms:
                    req.body?.acceptHourlyTerms,

                acceptedQuoteHash:
                    req.body?.acceptedQuoteHash,
            });

            const order = result.order;

            try {
                await req.logAction?.({
                    req,
                    actorUserId: executorId,
                    actorRole: "user",
                    actionType: "order_request_create",
                    entityType: "order",
                    entityId: order.id,
                    orderId: order.id,

                    meta: {
                        proposedSum: result.proposedSum,
                        comment: result.comment || null,
                        sourceOrderId: result.sourceOrderId,

                        hourlyAgreement:
                            result.hourlyAgreement || null,

                        hourlyQuoteHash:
                            result.hourlyAgreement
                                ? req.body.acceptedQuoteHash
                                : null,
                    },
                });
            } catch (error) {
                console.error(
                    "Не удалось записать отклик в ActionLog:",
                    error
                );
            }

            try {
                await notifyUser({
                    userId: order.creatorId || order.userId,

                    type: "order_request",
                    title: "Новый отклик на заказ",

                    body:
                        `Исполнитель хочет выполнить заказ №${order.id}`,

                    orderId: order.id,
                    orderType: "regular",

                    data: {
                        creatorId:
                            order.creatorId || order.userId,

                        executorId,
                        requesterId: executorId,

                        proposedSum: result.proposedSum,
                    },

                    socketEvent:
                        `orderRequest:${String(
                            order.creatorId || order.userId
                        )}`,

                    socketPayload: {
                        orderId: order.id,
                        orderType: "regular",

                        creatorId:
                            order.creatorId || order.userId,

                        executorId,
                        requesterId: executorId,

                        proposedSum: result.proposedSum,
                    },
                });
            } catch (error) {
                console.error(
                    "Отклик сохранён, но уведомление не отправлено:",
                    error
                );
            }

            return res.json({
                message:
                    "Запрос на выполнение отправлен заказчику",

                order,
            });
        } catch (error) {
            console.error(
                "Ошибка создания отклика:",
                error
            );

            return res.status(
                error.httpStatus || 500
            ).json({
                message: error.httpStatus
                    ? error.message
                    : "Ошибка сервера",
            });
        }
    });

    router.get("/:id/requested-executors", authenticateToken, async (req, res) => {
        try {
            const order = await Order.findByPk(req.params.id);

            if (!order) {
                return res.status(404).json({
                    message: "Заказ не найден",
                });
            }

            if (Number(order.creatorId) !== Number(req.user.id)) {
                return res.status(403).json({
                    message: "Нет доступа к заявкам",
                });
            }

            const requests = safeJsonArray(order.requests);
            const requestedIds = safeJsonArray(
                order.requestedExecutors
            );

            if (!requestedIds.length) {
                return res.json([]);
            }

            const executors = await User.findAll({
                where: {
                    id: { [Op.in]: requestedIds },
                },
                attributes: [
                    "id",
                    "username",
                    "rating",
                    "ratingCount",
                ],
            });

            const badges = await Promise.all(
                executors.map((executor) =>
                    getPublicUserBadges(executor.id)
                )
            );

            return res.json(
                executors.map((executor, index) => {
                    const request = requests.find(
                        (item) =>
                            Number(item.executorId) ===
                            Number(executor.id)
                    );

                    return {
                        ...executor.toJSON(),
                        ...badges[index],
                        proposedSum: request?.proposedSum ?? null,

                        hourlyAgreement:
                            request?.hourlyAgreement || null,

                        hourlyTermsHash:
                            getHourlyConsentHash(
                                order.id,
                                request
                            ),

                        comment: request?.comment || "",
                        availableAt: request?.availableAt || null,
                        sourceOrderId: request?.sourceOrderId || null,
                    };
                })
            );
        } catch (error) {
            console.error("Ошибка получения заявок:", error);

            return res.status(500).json({
                message: "Ошибка сервера",
            });
        }
    });

    router.post("/:id/reserve", authenticateToken, async (req, res) => {
        try {
            const reservation = await reserveRegularOrder({
                orderId: Number(req.params.id),
                creatorId: Number(req.user.id),
                executorId: Number(req.body.executorId),

                acceptedHourlyTermsHash:
                    req.body?.acceptedHourlyTermsHash,
            });

            io.emit("orderUpdated");
            io.emit("activeOrdersUpdated");

            try {
                await notifyUser({
                    userId: reservation.executorId,
                    type: "order_request_approved",
                    title: "Ваш следующий заказ забронирован",
                    body:
                        `Заказчик согласился подождать. ` +
                        `Заказ №${reservation.id} ожидает вашего освобождения.`,
                    orderId: reservation.id,
                    orderType: "regular",
                });
            } catch (notificationError) {
                console.error(
                    "Не удалось отправить уведомление о брони:",
                    notificationError
                );
            }

            return res.json({
                success: true,
                reservation,
            });
        } catch (error) {
            console.error("Ошибка бронирования:", error);

            return res.status(error.httpStatus || 500).json({
                message:
                    error.httpStatus
                        ? error.message
                        : "Не удалось забронировать заказ",
            });
        }
    });

    router.post(
        "/:id/cancel-reservation",
        authenticateToken,
        async (req, res) => {
            try {
                const result = await cancelRegularReservation({
                    orderId: Number(req.params.id),
                    userId: Number(req.user.id),
                });

                io.emit("orderUpdated");
                io.emit("activeOrdersUpdated");

                try {
                    const otherUserId =
                        Number(req.user.id) ===
                        Number(result.creatorId)
                            ? result.executorId
                            : result.creatorId;

                    await notifyUser({
                        userId: otherUserId,
                        type: "reservation_cancelled",
                        title: "Бронирование отменено",
                        body: `Предварительное бронирование заказа №${result.id} отменено.`,
                        orderId: result.id,
                        orderType: "regular",
                    });
                } catch (notificationError) {
                    console.error(
                        "Не удалось отправить уведомление об отмене:",
                        notificationError
                    );
                }

                return res.json({
                    success: true,
                    result,
                });
            } catch (error) {
                console.error("Ошибка отмены бронирования:", error);

                return res.status(error.httpStatus || 500).json({
                    message:
                        error.httpStatus
                            ? error.message
                            : "Не удалось отменить бронирование",
                });
            }
        }
    );

    const approveRegularOrder = async (req, res) => {
        const { id } = req.params;

        const isReservationActivation =
            req.path.endsWith("/activate-reservation");

        try {
            const normalizedExecutorId = isReservationActivation
                ? Number(req.user.id)
                : Number(req.body?.executorId);

            if (!Number.isFinite(normalizedExecutorId) || normalizedExecutorId <= 0) {
                return res.status(400).json({ message: "Некорректный executorId" });
            }

            const order = await Order.findByPk(id);
            if (!order) {
                return res.status(404).json({ message: "Заказ не найден" });
            }

            if (isReservationActivation) {
                if (
                    order.status !== "reserved" ||
                    Number(order.executorId) !== normalizedExecutorId
                ) {
                    return res.status(409).json({
                        message: "Этот заказ не забронирован за вами",
                    });
                }
            } else {
                if (
                    order.status !== "pending" ||
                    order.executorId
                ) {
                    return res.status(409).json({
                        message: "Заказ уже назначен или недоступен",
                    });
                }

                if (Number(order.creatorId) !== Number(req.user.id)) {
                    return res.status(403).json({
                        message: "Вы не можете одобрить этот заказ",
                    });
                }
            }

            // requestedExecutors -> array
            let requestedExecutors = [];
            try {
                requestedExecutors = Array.isArray(order.requestedExecutors)
                    ? order.requestedExecutors
                    : JSON.parse(order.requestedExecutors || "[]");

                if (!Array.isArray(requestedExecutors)) {
                    requestedExecutors = [];
                }
            } catch (e) {
                requestedExecutors = [];
            }

            if (!requestedExecutors.map(Number).includes(normalizedExecutorId)) {
                return res.status(400).json({ message: "Исполнитель не найден среди запросивших" });
            }

            // requests -> array
            let requests = [];
            try {
                requests = Array.isArray(order.requests)
                    ? order.requests
                    : JSON.parse(order.requests || "[]");

                if (!Array.isArray(requests)) {
                    requests = [];
                }
            } catch (e) {
                requests = [];
            }

            const matchedRequest = requests.find(
                (r) => Number(r.executorId) === normalizedExecutorId
            );

            if (!matchedRequest) {
                return res.status(400).json({ message: "Запрос исполнителя не найден" });
            }

            const approvedSum = Number(
                String(matchedRequest.proposedSum ?? "")
                    .replace(",", ".")
                    .trim()
            );

            if (
                !Number.isFinite(approvedSum) ||
                approvedSum < 1 ||
                approvedSum > 300000
            ) {
                return res.status(400).json({
                    message: "У выбранного исполнителя некорректная сумма. Попросите отправить запрос заново.",
                });
            }

            if (isReservationActivation) {
                await assertReservationActivationAllowed({
                    order,
                    executorId: normalizedExecutorId,
                    approvedSum,
                });
            }

            const executorBusyRegular = await hasBusyRegularOrder(Order, normalizedExecutorId, order.id);
            const executorBusyTaxi = await hasBusyExpressOrder(
                ExpressOrder,
                normalizedExecutorId
            );

            if (executorBusyRegular || executorBusyTaxi) {
                return res.status(409).json({
                    message: "Этот исполнитель уже занят другим заказом",
                });
            }


            if (order.paymentType === "guarantee") {
                const [
                    verifiedCustomer,
                    verifiedExecutor,
                ] = await Promise.all([
                    hasVerifiedIdentity(order.creatorId),
                    hasVerifiedIdentity(normalizedExecutorId),
                ]);

                if (
                    !verifiedCustomer ||
                    !verifiedExecutor
                ) {
                    return res.status(403).json({
                        message:
                            "Обе стороны гарантийной сделки " +
                            "должны иметь действующую проверку личности.",
                    });
                }

                try {
                    await assertSafeDealFunded(order, {
                        requiredAmountKopecks:
                            Math.round(approvedSum * 100),
                    });

                } catch (error) {
                    return res.status(
                        error.httpStatus || 503
                    ).json({
                        message:
                            error.httpStatus
                                ? error.message
                                : "Не удалось проверить гарантийную оплату",
                    });
                }
            }

            if (
                order.paymentType !== "cash" &&
                (
                    matchedRequest.hourlyAgreement != null ||
                    req.body?.acceptedHourlyTermsHash != null
                )
            ) {
                return res.status(409).json({
                    message:
                        "Почасовая оплата доступна только для прямых расчётов",
                });
            }

            let cashAssignment = null;

            if (order.paymentType === "cash") {
                // Для наличных заказов используем одну
                // транзакцию: назначение + комиссия.
                cashAssignment = await assignCashRegularOrder({
                    orderId: order.id,
                    actorUserId: Number(req.user.id),
                    executorId: normalizedExecutorId,
                    activation: isReservationActivation,

                    acceptedHourlyTermsHash:
                        req.body?.acceptedHourlyTermsHash,
                });

                // Обновляем экземпляр Sequelize, поскольку
                // запись изменена внутри отдельного сервиса.
                await order.reload();
            } else {
                // Существующее поведение остальных типов
                // оплаты сохраняем. Гарантийную систему
                // в этой задаче не переделываем.

                order.executorId = normalizedExecutorId;
                order.proposedSum = Math.round(approvedSum);

                order.finalPriceKopecks = Math.max(
                    0,
                    Math.round(approvedSum * 100)
                );

                if (order.paymentType === "guarantee") {
                    order.status = "active";

                    if (
                        !order.dealStatus ||
                        order.dealStatus === "none"
                    ) {
                        order.dealStatus = "waiting_payment";
                    }
                } else {
                    order.status = "active";
                    order.dealStatus = "none";
                }

                const [updatedCount] = await Order.update(
                    {
                        executorId: normalizedExecutorId,
                        proposedSum: order.proposedSum,
                        finalPriceKopecks:
                        order.finalPriceKopecks,
                        status: order.status,
                        dealStatus: order.dealStatus,
                        requestedExecutors: JSON.stringify([]),
                        requests: JSON.stringify([]),
                    },
                    {
                        where: {
                            id: order.id,
                            status: "pending",
                            executorId: null,
                        },
                    }
                );

                if (updatedCount !== 1) {
                    return res.status(409).json({
                        message:
                            "Заказ уже назначен другому исполнителю. " +
                            "Обновите страницу.",
                    });
                }
            }

            let cleanedOrderIds = [];

            try {
                cleanedOrderIds =
                    await removeExecutorFromOtherPendingOrders(
                        Order,
                        normalizedExecutorId,
                        order.id
                    );

                await req.logAction?.({
                    req,
                    actorUserId: req.user.id,
                    actorRole: "user",
                    actionType:
                        "order_executor_requests_cleaned",
                    entityType: "order",
                    entityId: order.id,
                    orderId: order.id,
                    meta: {
                        executorId: normalizedExecutorId,
                        removedFromOrderIds: cleanedOrderIds,
                    },
                });
            } catch (cleanupError) {
                console.error(
                    "Не удалось очистить старые отклики:",
                    {
                        orderId: order.id,
                        executorId: normalizedExecutorId,
                        error: cleanupError,
                    }
                );
            }
            const executor = await User.findByPk(normalizedExecutorId);

            if (!executor) {
                return res.status(404).json({
                    message: "Исполнитель не найден",
                });
            }

// Загружаем заказчика, потому что скидка на комиссию
// зависит от статуса создателя заказа.
            const creator = await User.findByPk(order.creatorId, {
                attributes: ["id"],
            });

            if (!creator) {
                return res.status(404).json({
                    message: "Заказчик не найден",
                });
            }

            const isPremium = cashAssignment
                ? cashAssignment.isPremium
                : Boolean(
                    executor.subscription_type === "premium" &&
                    executor.subscription_expires_at &&
                    new Date(
                        executor.subscription_expires_at
                    ) > new Date()
                );

            const isCash = order.paymentType === "cash";
            const isRecommended = Boolean(order.is_recommended);

            const hasSocialBenefitCreator = cashAssignment
                ? cashAssignment.hasSocialBenefitCreator
                : order.creatorSocialBenefitAtCreation == null
                    ? await hasSocialCommissionBenefit({
                        userId: creator.id,
                    })
                    : Boolean(
                        order.creatorSocialBenefitAtCreation
                    );

// Базовая комиссия:
// обычный заказ — 200 ₽
// рекомендованный — 100 ₽
            const baseFeeRub = isRecommended ? 100 : 200;

// Если заказчик — пенсионер,
// комиссия исполнителя уменьшается в два раза.
            const commissionKopecks = cashAssignment
                ? cashAssignment.commissionKopecks
                : calculateRegularCommissionKopecks({
                    isCash,
                    isPremium,
                    isRecommended,
                    hasSocialBenefit: hasSocialBenefitCreator,
                });

            let finalDebtKopecks = Number(executor.debt || 0);

            let commissionPayment = {
                autoPaymentTried: false,
                autoPaymentPaid: false,
                autoPaymentProcessing: false,
                autoPaymentStatus: null,
                paymentId: null,
                message: "",
            };

// Начисляем комиссию не больше одного раза на заказ.
            const commissionAccrual = cashAssignment
                ? cashAssignment.commissionAccrual
                : await accrueOrderCommissionOnce({
                    orderId: order.id,
                    executorId: normalizedExecutorId,
                    amountKopecks: commissionKopecks,
                });

            finalDebtKopecks = commissionAccrual.debtKopecks;

// Автоматическое списание пытаемся выполнить только
// при ПЕРВОМ успешном начислении комиссии.
//
// При повторной обработке не отправляем в YooKassa
// ещё один запрос на списание.
            if (
                commissionKopecks > 0 &&
                commissionAccrual.newlyAccrued &&
                commissionAccrual.chargeAttemptId
            ) {
                commissionPayment =
                    await startCommissionAutoCharge(
                        commissionAccrual.chargeAttemptId
                    );
            }

            if (!commissionAccrual.newlyAccrued) {
                console.warn(
                    "Комиссия по заказу уже обработана:",
                    {
                        orderId: order.id,
                        executorId: normalizedExecutorId,
                        amountKopecks:
                        commissionAccrual.amountKopecks,
                    }
                );
            }

            try {

                await req.logAction({
                req,
                actorUserId: req.user.id,
                actorRole: "user",
                actionType: "order_executor_approved",
                entityType: "order",
                entityId: order.id,
                orderId: order.id,
                meta: {
                    executorId: normalizedExecutorId,
                    paymentType: order.paymentType,
                    finalPriceKopecks: order.finalPriceKopecks,
                    status: order.status,
                    dealStatus: order.dealStatus,

                    creatorHasSocialBenefit:
                    hasSocialBenefitCreator,
                    socialCommissionDiscountApplied:
                        hasSocialBenefitCreator &&
                        isCash &&
                        !isPremium,

                    baseCommissionKopecks: baseFeeRub * 100,
                    commissionKopecks,

                    debtKopecks: finalDebtKopecks,
                    isPremium,

                    autoPaymentTried: commissionPayment.autoPaymentTried,
                    autoPaymentPaid: commissionPayment.autoPaymentPaid,
                    autoPaymentProcessing: commissionPayment.autoPaymentProcessing,
                    autoPaymentStatus: commissionPayment.autoPaymentStatus,
                    autoPaymentId: commissionPayment.paymentId,
                },
            });
            } catch (logError) {
                console.error(
                    "Не удалось записать назначение в ActionLog:",
                    order.id,
                    logError
                );
            }

            // ✅ грузим полный заказ с ассоциациями для PDF
            const fullOrder = await Order.findByPk(order.id, {
                include: [
                    { model: User, as: "creator" },
                    { model: User, as: "executor" },
                    { model: Category, as: "category" },
                    { model: Subcategory, as: "subcategory" },
                    { model: Service, as: "service" },
                ],
            });


            // ===== ДОГОВОРЫ ЗАКАЗА =====
            // Обычный договор формируется для всех заказов.
            // Верифицированный договор является дополнительным
            // документом для добровольного электронного подписания.

            try {
                const result =
                    await createVerifiedAssignmentIfEligible(fullOrder);

                if (result?.contract) {
                    console.log(
                        result.created
                            ? "✅ Подтверждённый договор создан"
                            : "ℹ️ Подтверждённый договор уже существует",
                        {
                            orderId: fullOrder.id,
                            contractId: String(result.contract.id),
                            version: result.contract.version,
                        }
                    );
                }
            } catch (error) {
                console.error(
                    "❌ Ошибка создания подтверждённого договора:",
                    {
                        orderId: fullOrder.id,
                        error,
                    }
                );
            }

            // Формируем обычный договор независимо
            // от наличия верифицированного договора.
            {
                const contractData = {
                    serviceName:
                        fullOrder.service?.name || "—",

                    serviceDetailRows:
                    buildOrderContractDetails(fullOrder).rows,
                    orderId: fullOrder.id,
                    approvalDate: new Date().toLocaleDateString("ru-RU"),
                    city: "Москва",

                    customerId: fullOrder.creatorId,
                    performerId: fullOrder.executorId,

                    customerName:
                        fullOrder.creator?.username ||
                        `Пользователь ${fullOrder.creatorId}`,

                    performerName:
                        fullOrder.executor?.username ||
                        `Пользователь ${fullOrder.executorId}`,

                    category:
                        fullOrder.category?.name || "Общая категория",

                    subcategory:
                        fullOrder.subcategory?.name || "Общая подкатегория",

                    address: fullOrder.address || "Адрес не указан",
                    description: fullOrder.description || "Описание не указано",
                    price:
                        Number(fullOrder.finalPriceKopecks) > 0
                            ? Number(fullOrder.finalPriceKopecks) / 100
                            : Number(fullOrder.proposedSum || 0),
                    paymentType: fullOrder.paymentType || "не указано",

                    dueDate: new Date(
                        Date.now() + 3 * 24 * 60 * 60 * 1000
                    ).toLocaleDateString("ru-RU"),

                    completeAt: null,
                    completedBy: [],
                };

                const contractFileName =
                    `contract_${fullOrder.id}.pdf`;

                const filePath = path.join(
                    contractsRoot,
                    contractFileName
                );

                try {
                    const photoAnnex =
                        await collectOrderPhotoAnnex(
                            fullOrder,
                            "assignment"
                        );

                    await generateContractPDF(
                        {
                            ...contractData,
                            photoAnnex,
                        },
                        filePath
                    );

                    await fullOrder.update({
                        contractPath: `/contracts/${contractFileName}`,
                    });

                    console.log(
                        "✅ Обычный договор создан:",
                        fullOrder.id
                    );
                } catch (error) {
                    console.error(
                        "❌ Ошибка генерации обычного договора:",
                        error
                    );
                }
            }


            io.emit("orderUpdated");
            io.emit("activeOrdersUpdated");

            let executorMessage = isReservationActivation
                ? "Забронированный заказ активирован!"
                : "Ваш запрос на выполнение заказа одобрен!";

            if (commissionKopecks > 0) {
                const commissionRub =
                    commissionKopecks / 100;

                const socialBenefitText =
                    hasSocialBenefitCreator
                        ? " Комиссия уменьшена вдвое: заказ оформлен со специальной социальной льготой."
                        : "";

                if (commissionPayment.autoPaymentPaid) {
                    executorMessage =
                        `Ваш запрос одобрен! Комиссия ${commissionRub} ₽ списана с привязанной карты ${socialBenefitText}`;
                } else if (commissionPayment.autoPaymentProcessing) {
                    executorMessage =
                        `Ваш запрос одобрен! Пробуем списать комиссию ${commissionRub} ₽ с привязанной карты.${socialBenefitText}`;
                } else if (commissionPayment.autoPaymentTried) {
                    executorMessage =
                        `Ваш запрос одобрен! Автоматическое списание не прошло, комиссия ${commissionRub} ₽ осталась в задолженности.${socialBenefitText}`;
                } else {
                    executorMessage =
                        `Ваш запрос одобрен! Комиссия ${commissionRub} ₽ начислена в задолженность.${socialBenefitText}`;
                }
            } else if (isPremium) {
                executorMessage =
                    "Ваш запрос одобрен! У вас активен Premium — комиссия не требуется.";
            }

            try {

                await notifyUser({
                userId: fullOrder.executorId,
                type: "order_request_approved",
                title: "Вас выбрали исполнителем",
                body: `Ваш отклик на заказ №${fullOrder.id} одобрен`,
                orderId: fullOrder.id,
                orderType: "regular",
                data: {
                    creatorId: fullOrder.creatorId,
                    executorId: fullOrder.executorId,
                    debt: finalDebtKopecks,
                    needPay:
                        commissionKopecks > 0 &&
                        finalDebtKopecks > 0 &&
                        !commissionPayment.autoPaymentProcessing &&
                        !commissionPayment.autoPaymentPaid,
                },
                socketEvent: "orderApproved",
                socketPayload: {
                    orderId: fullOrder.id,
                    message: executorMessage,
                    isPremium,

                    commissionKopecks,
                    debt: finalDebtKopecks,

                    needPay:
                        commissionKopecks > 0 &&
                        finalDebtKopecks > 0 &&
                        !commissionPayment.autoPaymentProcessing &&
                        !commissionPayment.autoPaymentPaid,

                    paid:
                        commissionKopecks === 0 ||
                        commissionPayment.autoPaymentPaid,

                    autoPaymentTried: commissionPayment.autoPaymentTried,
                    autoPaymentPaid: commissionPayment.autoPaymentPaid,
                    autoPaymentProcessing: commissionPayment.autoPaymentProcessing,
                    autoPaymentStatus: commissionPayment.autoPaymentStatus,
                },
            });
            } catch (notificationError) {
                console.error(
                    "Не удалось отправить уведомление об одобрении:",
                    order.id,
                    notificationError
                );
            }

            io.to(`user_${fullOrder.creatorId}`).emit("orderApproved", {
                orderId: fullOrder.id,
                message: "Вы успешно одобрили заказ!",
            });

            return res.json({
                success: true,
                orderId: fullOrder.id,
                paymentType: fullOrder.paymentType,
                status: fullOrder.status,
                dealStatus: fullOrder.dealStatus,
            });
        } catch (error) {
            console.error("❌ Ошибка при одобрении заказа:", error);

            return res.status(error.httpStatus || 500).json({
                message: error.httpStatus
                    ? error.message
                    : "Ошибка сервера",
            });
        }
    };

    router.post(
        "/:id/approve",
        authenticateToken,
        approveRegularOrder
    );

    router.post(
        "/:id/activate-reservation",
        authenticateToken,
        approveRegularOrder
    );

    router.get('/completed/:userId', async (req, res) => {
        const { userId } = req.params;

        if (!userId) {
            return res.status(400).json({ message: 'Некорректный userId' });
        }

        try {
            const completedOrders = await Order.findAll({
                where: {
                    status: {
                        [Op.in]: ['completed'],
                    },
                    [Op.or]: [
                        { creatorId: userId },  // Заказчик
                        { executorId: userId }   // Исполнитель
                    ]
                },
                attributes: ['id','address','proposedSum', 'status', 'completedAt', 'creatorId', 'executorId', 'description', 'contractPath', "serviceDetails"], // Указываем, какие поля хотим вернуть
            });

            // Отправляем заказ с актуальной датой завершения
            res.json(completedOrders);
        } catch (error) {
            console.error('Ошибка при получении завершенных заказов:', error);
            res.status(500).json({ message: 'Ошибка сервера' });
        }
    });

    router.get("/creator/:userId", authenticateToken, async (req, res) => {
        const creatorId = Number(req.params.userId);

        if (
            !Number.isInteger(creatorId) ||
            creatorId <= 0
        ) {
            return res.status(400).json({
                message: "Некорректный userId",
            });
        }

        const isOwner =
            Number(req.user.id) === creatorId;

        try {
            const orders = await Order.findAll({
                where: {
                    creatorId,

                    status: {
                        [Op.in]: isOwner
                            ? ["pending", "pending_payment"]
                            : ["pending"],
                    },

                    creatorHidden: false,
                    adminDeleted: false,
                },

                order: [
                    ["createdAt", "DESC"],
                ],

                include: [
                    {
                        model: db.Category,
                        as: "category",
                        attributes: [
                            "id",
                            "name",
                        ],
                    },

                    {
                        model: db.Subcategory,
                        as: "subcategory",
                        attributes: [
                            "id",
                            "name",
                            "code",
                            "formConfig",
                        ],
                    },

                    {
                        model: db.Service,
                        as: "service",
                        attributes: [
                            "id",
                            "name",
                        ],
                    },

                    {
                        model: db.User,
                        as: "users",
                        attributes: [
                            "id",
                            "username",
                        ],
                    },
                ],
            });

            return res.status(200).json(
                Array.isArray(orders)
                    ? orders
                    : []
            );
        } catch (error) {
            console.error(
                "Ошибка получения заказов создателя:",
                error
            );

            return res.status(500).json({
                message: "Ошибка сервера",
            });
        }
    });

    const rejectLegacyPhotoUpload = (req, res) => {
        return res.status(410).json({
            code: "PHOTO_STAGE_DISABLED",
            message:
                "Фотографии до работы прикрепляются " +
                "при создании заказа. " +
                "Фотографии после работы загружает исполнитель.",
        });
    };

    router.post(
        "/:id/executor-before-photos",
        authenticateToken,
        rejectLegacyPhotoUpload
    );

    router.post(
        "/:id/executor-after-photos",
        authenticateToken,

        async (req, res, next) => {
            try {
                const order = await Order.findByPk(
                    req.params.id
                );

                if (!order) {
                    return res.status(404).json({
                        message: "Заказ не найден",
                    });
                }

                if (
                    Number(order.executorId) !==
                    Number(req.user.id)
                ) {
                    return res.status(403).json({
                        message:
                            "Фотографии может загружать " +
                            "только назначенный исполнитель",
                    });
                }

                if (order.status !== "active") {
                    return res.status(409).json({
                        message:
                            "Загрузка фотографий доступна " +
                            "только для активного заказа",
                    });
                }

                next();
            } catch (error) {
                console.error(
                    "Ошибка проверки доступа к фотографиям:",
                    error
                );

                return res.status(500).json({
                    message: "Ошибка сервера",
                });
            }
        },

        uploadExecutorAfter.array("images", 5),

        async (req, res) => {
            try {
                const orderId = req.params.id;
                const userId = req.user.id;

                const order = await Order.findByPk(orderId);
                if (!order) return res.status(404).json({ message: "Заказ не найден" });

                if (Number(order.executorId) !== Number(userId)) {
                    return res.status(403).json({ message: "Только назначенный исполнитель может загрузить эти фото" });
                }

                if (order.status !== "active") {
                    return res.status(409).json({
                        message:
                            "Загрузка фотографий доступна " +
                            "только для активного заказа",
                    });
                }

                const existing = Array.isArray(order.executorAfterPhotos) ? order.executorAfterPhotos : [];
                const photoUrls = (req.files || []).map((f) => `/uploads/orders/order_${orderId}/${f.filename}`);

                order.executorAfterPhotos = [...existing, ...photoUrls];
                order.executorAfterUploadedAt = new Date();

                await order.save();

                await req.logAction({
                    req,
                    actorUserId: userId,
                    actorRole: "user",
                    actionType: "executor_after_photos_uploaded",
                    entityType: "order",
                    entityId: order.id,
                    orderId: order.id,
                    meta: {
                        count: photoUrls.length,
                        photoUrls,
                    },
                });

                return res.json({
                    success: true,
                    executorAfterPhotos: order.executorAfterPhotos,
                });
            } catch (error) {
                console.error("Ошибка загрузки фото исполнителя ПОСЛЕ:", error);
                return res.status(500).json({ message: "Ошибка сервера" });
            }
        });

    router.post(
        "/:id/customer-before-photos",
        authenticateToken,
        rejectLegacyPhotoUpload
    );

    router.post(
        "/:id/customer-after-photos",
        authenticateToken,
        rejectLegacyPhotoUpload
    );

    router.post("/:id/start-work", authenticateToken, async (req, res) => {
            try {
                const orderId = Number(
                    req.params.id
                );

                const userId = Number(
                    req.user.id
                );

                if (
                    !Number.isFinite(orderId) ||
                    orderId <= 0
                ) {
                    return res.status(400).json({
                        message:
                            "Некорректный номер заказа",
                    });
                }

                const order =
                    await Order.findByPk(orderId);

                if (!order) {
                    return res.status(404).json({
                        message:
                            "Заказ не найден",
                    });
                }

                if (order.status !== "active") {
                    return res.status(409).json({
                        message:
                            "Начать можно только активный заказ. Забронированный заказ сначала должен быть активирован.",
                    });
                }

                const creatorId = Number(
                    order.creatorId
                );

                const executorId = Number(
                    order.executorId
                );

                const isCreator =
                    creatorId === userId;

                const isExecutor =
                    executorId === userId;

                if (!isExecutor) {
                    return res.status(403).json({
                        message: "Начать работу может только исполнитель заказа",
                    });
                }

                if (
                    !Number.isFinite(executorId) ||
                    executorId <= 0
                ) {
                    return res.status(400).json({
                        message:
                            "Исполнитель ещё не выбран",
                    });
                }


                if (order.paymentType === "guarantee") {
                    try {
                        await assertSafeDealFunded(order, {
                            requiredAmountKopecks:
                                Number(order.finalPriceKopecks),
                        });

                    } catch (error) {
                        return res.status(
                            error.httpStatus || 503
                        ).json({
                            message:
                                error.httpStatus
                                    ? error.message
                                    : "Не удалось проверить гарантийную оплату",
                        });
                    }
                }

                if (
                    order.status === "completed" ||
                    order.status === "expired"
                ) {
                    return res.status(400).json({
                        message:
                            "Этот заказ уже нельзя начать",
                    });
                }

                /*
                 * Если таймер уже запущен,
                 * повторное нажатие не меняет время.
                 */
                if (order.workStartedAt) {
                    return res.json({
                        success: true,
                        alreadyStarted: true,
                        order,
                        workStartedAt:
                        order.workStartedAt,
                        workStartedBy:
                        order.workStartedBy,
                    });
                }

                // Проверяем наличие подтверждённого договора.
                const verifiedAssignment = await db.Contract.findOne({
                    where: {
                        orderId: order.id,
                        type: "verified_assignment",
                    },
                    order: [
                        ["version", "DESC"],
                        ["id", "DESC"],
                    ],
                });

                const blockReason =
                    getVerifiedWorkStartBlockReason(
                        verifiedAssignment,
                        order
                    );

                if (blockReason) {
                    return res.status(409).json({
                        success: false,
                        code: "VERIFIED_ASSIGNMENT_NOT_SIGNED",
                        message: blockReason,
                        contractId:
                            verifiedAssignment
                                ? String(verifiedAssignment.id)
                                : null,
                    });
                }

                /*
                 * Атомарный запуск.
                 *
                 * Два одновременных запроса не должны
                 * перезаписывать время начала работы.
                 */
                const startedAt = new Date();

                const [updatedCount] = await Order.update(
                    {
                        workStartedAt: startedAt,
                        workStartedBy: userId,
                        workEndedAt: null,
                        workEndedBy: null,
                    },
                    {
                        where: {
                            id: order.id,
                            status: "active",
                            workStartedAt: null,
                        },
                    }
                );

                await order.reload();

                if (updatedCount === 0) {
                    if (order.workStartedAt) {
                        return res.json({
                            success: true,
                            alreadyStarted: true,
                            order,
                            workStartedAt: order.workStartedAt,
                            workStartedBy: order.workStartedBy,
                        });
                    }

                    return res.status(409).json({
                        success: false,
                        message:
                            "Состояние заказа изменилось. Обновите страницу.",
                    });
                }

                const beforePhotos =
                    Array.isArray(
                        order.executorBeforePhotos
                    )
                        ? order.executorBeforePhotos
                        : [];

                const startedByRole =
                    isCreator
                        ? "creator"
                        : "executor";

                const startedByText =
                    isCreator
                        ? "Заказчик отметил начало работы"
                        : "Исполнитель отметил начало работы";

                await req.logAction({
                    req,
                    actorUserId: userId,
                    actorRole: "user",
                    actionType:
                        "order_work_started",
                    entityType: "order",
                    entityId: order.id,
                    orderId: order.id,
                    meta: {
                        workStartedAt:
                        order.workStartedAt,
                        workStartedBy:
                        order.workStartedBy,
                        startedByRole,
                        executorBeforePhotosCount:
                        beforePhotos.length,
                    },
                });

                const otherUserId =
                    isCreator
                        ? executorId
                        : creatorId;

                await notifyUser({
                    userId: otherUserId,
                    type: "order_started",
                    title: "Работа начата",
                    body:
                        `${startedByText} по заказу №${order.id}`,
                    orderId: order.id,
                    orderType: "regular",
                    data: {
                        creatorId,
                        executorId,
                        workStartedAt:
                        order.workStartedAt,
                        workStartedBy:
                        order.workStartedBy,
                        startedByRole,
                    },
                    socketEvent: "orderStarted",
                    socketPayload: {
                        orderId: order.id,
                        orderType: "regular",
                        creatorId,
                        executorId,
                        workStartedAt:
                        order.workStartedAt,
                        workStartedBy:
                        order.workStartedBy,
                        startedByRole,
                        message: startedByText,
                    },
                });

                /*
                 * Событие обновления получают обе стороны.
                 * Даже если notifyUser отправляется только
                 * второму участнику.
                 */
                io.to(`user_${creatorId}`).emit(
                    "activeOrdersUpdated",
                    {
                        orderId: order.id,
                        orderType: "regular",
                        creatorId,
                        executorId,
                        workStartedAt:
                        order.workStartedAt,
                        workStartedBy:
                        order.workStartedBy,
                    }
                );

                io.to(`user_${executorId}`).emit(
                    "activeOrdersUpdated",
                    {
                        orderId: order.id,
                        orderType: "regular",
                        creatorId,
                        executorId,
                        workStartedAt:
                        order.workStartedAt,
                        workStartedBy:
                        order.workStartedBy,
                    }
                );

                return res.json({
                    success: true,
                    alreadyStarted: false,
                    order,
                    workStartedAt:
                    order.workStartedAt,
                    workStartedBy:
                    order.workStartedBy,
                });
            } catch (error) {
                console.error(
                    "Ошибка начала работы:",
                    error
                );

                return res.status(500).json({
                    message: "Ошибка сервера",
                });
            }
        });

    router.patch("/:orderId/hide-by-creator", authenticateToken, async (req, res) => {
        try {
            const { orderId } = req.params;
            const actorUserId = req.user.id;

            const order = await Order.findByPk(orderId);

            if (!order) {
                return res.status(404).json({ message: "Заказ не найден" });
            }

            if (Number(order.creatorId) !== Number(actorUserId)) {
                await req.logAction?.({
                    req,
                    actorUserId,
                    actorRole: "user",
                    actionType: "order_hide_denied",
                    entityType: "order",
                    entityId: order.id,
                    orderId: order.id,
                    severity: "warn",
                    success: false,
                    meta: {
                        reason: "not_creator",
                        creatorId: order.creatorId,
                        actorUserId,
                    },
                });

                return res.status(403).json({
                    message: "Можно удалить только свой заказ",
                });
            }

            const allowedStatuses = ["pending", "pending_payment"];

            if (!allowedStatuses.includes(order.status)) {
                await req.logAction?.({
                    req,
                    actorUserId,
                    actorRole: "user",
                    actionType: "order_hide_denied",
                    entityType: "order",
                    entityId: order.id,
                    orderId: order.id,
                    severity: "warn",
                    success: false,
                    meta: {
                        reason: "status_not_allowed",
                        status: order.status,
                        allowedStatuses,
                    },
                });

                return res.status(400).json({
                    message: "Этот заказ уже нельзя удалить. Его можно скрыть только до начала выполнения.",
                });
            }

            const before = {
                status: order.status,
                creatorHidden: order.creatorHidden,
                creatorHiddenAt: order.creatorHiddenAt,
            };

            order.creatorHidden = true;
            order.creatorHiddenAt = new Date();

            await order.save();

            await req.logAction?.({
                req,
                actorUserId,
                actorRole: "user",
                actionType: "order_hidden_by_creator",
                entityType: "order",
                entityId: order.id,
                orderId: order.id,
                severity: "info",
                success: true,
                meta: {
                    before,
                    after: {
                        status: order.status,
                        creatorHidden: order.creatorHidden,
                        creatorHiddenAt: order.creatorHiddenAt,
                    },
                },
            });

            io.emit("orderUpdated", {
                orderId: order.id,
                creatorId: order.creatorId,
                action: "hidden_by_creator",
            });

            return res.json({
                success: true,
                message: "Заказ удалён из видимости",
                orderId: order.id,
            });
        } catch (error) {
            console.error("Ошибка скрытия заказа:", error);

            await req.logAction?.({
                req,
                actorUserId: req.user?.id || null,
                actorRole: "user",
                actionType: "order_hide_failed",
                entityType: "order",
                entityId: req.params.orderId || null,
                orderId: req.params.orderId || null,
                severity: "error",
                success: false,
                meta: {
                    error: String(error?.message || error),
                },
            });

            return res.status(500).json({
                message: "Ошибка при удалении заказа",
            });
        }
    });

    router.get(
        "/:id/original-contract-file",
        authenticateToken,
        async (req, res) => {
            try {
                const orderId =
                    Number(req.params.id);

                const userId =
                    Number(req.user.id);

                if (
                    !Number.isSafeInteger(orderId) ||
                    orderId <= 0
                ) {
                    return res.sendStatus(400);
                }

                const order =
                    await Order.findByPk(orderId);

                if (
                    !order ||
                    (
                        Number(order.creatorId) !== userId &&
                        Number(order.executorId) !== userId
                    )
                ) {
                    return res.sendStatus(404);
                }

                const fileName =
                    `contract_${orderId}.pdf`;

                const filePath =
                    path.join(contractsRoot, fileName);

                res.setHeader(
                    "Cache-Control",
                    "private, no-store"
                );

                res.setHeader(
                    "X-Content-Type-Options",
                    "nosniff"
                );

                return res.download(
                    filePath,
                    fileName,
                    error => {
                        if (error && !res.headersSent) {
                            res.sendStatus(
                                error.code === "ENOENT"
                                    ? 404
                                    : 500
                            );
                        }
                    }
                );

            } catch (error) {
                if (!res.headersSent) {
                    return res.sendStatus(500);
                }
            }
        }
    );

    router.get("/:id/contract-file", authenticateToken, async (req, res) => {
            try {
                const orderId = Number(req.params.id);
                const userId = Number(req.user.id);

                if (
                    !Number.isSafeInteger(orderId) ||
                    orderId <= 0
                ) {
                    return res.status(400).json({
                        success: false,
                        message: "Некорректный номер заказа",
                    });
                }

                const order = await Order.findByPk(
                    orderId,
                    {
                        attributes: [
                            "id",
                            "creatorId",
                            "executorId",
                            "contractPath",
                        ],
                    }
                );

                if (!order) {
                    return res.status(404).json({
                        success: false,
                        message: "Договор не найден",
                    });
                }

                const isCreator =
                    Number(order.creatorId) === userId;

                const isExecutor =
                    Number(order.executorId) === userId;

                /*
                 * Не раскрываем наличие договора
                 * постороннему пользователю.
                 */
                if (!isCreator && !isExecutor) {
                    return res.status(404).json({
                        success: false,
                        message: "Договор не найден",
                    });
                }

                if (!order.contractPath) {
                    return res.status(404).json({
                        success: false,
                        message: "Документ ещё не сформирован",
                    });
                }

                /*
                 * Используем только имя, построенное
                 * из проверенного ID заказа.
                 *
                 * Нельзя принимать произвольный
                 * путь к файлу из URL.
                 */
                const fileName =
                    `contract_${order.id}.pdf`;

                const storedFileName = path.posix.basename(
                    String(order.contractPath)
                        .replace(/\\/g, "/")
                );

                if (storedFileName !== fileName) {
                    return res.status(404).json({
                        success: false,
                        message: "Договор не найден",
                    });
                }

                const absoluteFilePath = path.join(
                    contractsRoot,
                    fileName
                );

                let fileStats;

                try {
                    fileStats = await fs.promises.stat(
                        absoluteFilePath
                    );
                } catch (error) {
                    if (error.code === "ENOENT") {
                        return res.status(404).json({
                            success: false,
                            message: "Файл договора не найден",
                        });
                    }

                    throw error;
                }

                if (!fileStats.isFile()) {
                    return res.status(404).json({
                        success: false,
                        message: "Файл договора не найден",
                    });
                }

                /*
                 * Юридические документы
                 * не должны кэшироваться
                 * общедоступными прокси.
                 */
                res.setHeader(
                    "Cache-Control",
                    "private, no-store, max-age=0"
                );

                res.setHeader(
                    "X-Content-Type-Options",
                    "nosniff"
                );

                res.setHeader(
                    "Content-Type",
                    "application/pdf"
                );

                /*
                 * Фиксируем факт обращения
                 * к документу в ActionLog.
                 */
                try {
                    await req.logAction?.({
                        req,
                        actorUserId: userId,
                        actorRole: "user",
                        actionType: "contract_downloaded",
                        entityType: "order",
                        entityId: order.id,
                        orderId: order.id,
                        meta: {
                            documentType: "legacy_contract",
                            fileName,
                        },
                    });
                } catch (logError) {
                    console.error(
                        "Не удалось записать скачивание договора:",
                        logError
                    );
                }

                /*
                 * Express самостоятельно передаст
                 * файл клиенту.
                 */
                return res.download(
                    absoluteFilePath,
                    fileName,
                    (error) => {
                        if (!error) {
                            return;
                        }

                        console.error(
                            "Ошибка передачи договора:",
                            error
                        );

                        if (!res.headersSent) {
                            return res.status(500).json({
                                success: false,
                                message:
                                    "Не удалось скачать договор",
                            });
                        }
                    }
                );

            } catch (error) {
                console.error(
                    "Ошибка доступа к договору:",
                    error
                );

                if (res.headersSent) {
                    return;
                }

                return res.status(500).json({
                    success: false,
                    message: "Ошибка сервера",
                });
            }
        });

    return router;
};
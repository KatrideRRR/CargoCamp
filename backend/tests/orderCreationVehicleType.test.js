const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const multer = require("multer");

const {
    loadIsolatedRouter,
} = require("./helpers/loadIsolatedRouter");

const vehicleField = {
    key: "vehicleType",
    label: "Какой транспорт нужен",
    type: "select",
    required: true,
    options: [
        { value: "truck", label: "Грузовик" },
    ],
};

const addressField = {
    key: "destinationAddress",
    label: "Адрес доставки",
    type: "address",
    required: true,
};

const quantityField = {
    key: "helpersCount",
    label: "Количество грузчиков",
    type: "number",
    required: true,
    min: 1,
    max: 20,
};

async function createOrder({
    categoryId = 3,
    fields = [vehicleField, addressField, quantityField],
    details = {
        destinationAddress: "Адрес доставки",
        destinationAddressCoordinates: {
            lat: 44.96,
            lng: 34.11,
        },
        helpersCount: 2,
    },
    price = 2000,
} = {}) {
    const created = [];
    const events = [];
    const audit = [];

    const models = {
        Order: {
            async create(values) {
                created.push(values);

                return {
                    id: 1001,
                    ...values,
                    toJSON() {
                        return { id: 1001, ...values };
                    },
                };
            },
        },
        Category: {
            async findOne() {
                return {
                    id: categoryId,
                    name: "Test category",
                    is_express: false,
                };
            },
        },
        Subcategory: {
            async findOne() {
                return {
                    id: 101,
                    categoryId,
                    name: "Доставка стройматериалов",
                    formConfig: { fields },
                    pricingConfig: null,
                };
            },
        },
        User: {},
        ExpressOrder: {},
        Service: {},
    };

    const dependencies = {
        express,
        multer,
        fs: {},
        path: require("node:path"),
        uuid: {
            v4: () => "test-id",
        },
        sequelize: {
            Op: {},
        },
        "node-geocoder": () => ({
            geocode() {
                throw new Error("Unexpected geocoder call");
            },
            reverse() {
                throw new Error("Unexpected geocoder call");
            },
        }),
        "../models": models,
        "../middlewares/userAuth": (req, res, next) => {
            req.user = { id: 42 };
            next();
        },
        "../utils/launchPaymentPolicy":
            require("../utils/launchPaymentPolicy"),
        "../services/orderPublicationService":
            require("../services/orderPublicationService"),
        "../services/recommendedPriceService":
            require("../services/recommendedPriceService"),
        "../services/benefitService": {
            hasSocialCommissionBenefit: async () => false,
        },
        "../config/storagePaths": {
            uploadsRoot: "/isolated/uploads",
            ordersRoot: "/isolated/orders",
            tempRoot: "/isolated/temp",
            contractsRoot: "/isolated/contracts",
            ensureDirectory() {},
        },
        "../services/notificationService": {},
        "../services/regularReservationService": {},
        "../utils/regularCommissionPolicy": {},
        "../services/publicUserBadgesService": {},
        "../utils/generateContractPDF": () => {
            throw new Error("Unexpected PDF generation");
        },
        "../services/verifiedCompletionActService": {},
        "../config/yookassaClient": {},
        "../services/orderCommissionService": {},
        "../services/regularOrderAssignmentService": {},
        "../services/commissionAutoChargeService": {},
        "../services/regularOrderRequestService": {},
        "../services/hourlyRequestConsentService": {},
        "../services/hourlyRequestQuoteService": {},
        "../socket": {},
        "../services/orderPhotoAnnexService": {},
        "../services/guaranteeEligibilityService": {},
        "../services/completionPaymentSnapshotService": {},
        "../services/orderContractDetailsService": {},
        "../services/orderCompletionWorkflowService": {},
        "../services/verifiedWorkStartGuard": {},
    };

    const router = loadIsolatedRouter(
        "orders.js",
        dependencies
    )({
        emit(...args) {
            events.push(args);
        },
    });

    const route = router.stack.find(
        layer =>
            layer.route?.path === "/" &&
            layer.route.methods.post
    );

    assert.ok(route, "Order creation route must exist");

    const handler =
        route.route.stack[
            route.route.stack.length - 1
        ].handle;

    let status = 200;
    let payload;

    await handler(
        {
            user: { id: 42 },
            files: [],
            body: {
                address: "Адрес отправления",
                description: "Тестовый заказ",
                coordinates: "44.95,34.10",
                categoryId,
                subcategoryId: 101,
                serviceDetails: JSON.stringify(details),
                proposedSum: price,
                paymentType: "cash",
                isAsap: true,
                promotion: "{}",
            },
            async logAction(values) {
                audit.push(values);
            },
        },
        {
            status(code) {
                status = code;
                return this;
            },
            json(data) {
                payload = data;
                return this;
            },
        }
    );

    return { status, payload, created, events, audit };
}

test("construction delivery is published without vehicle selection", async () => {
    const result = await createOrder();

    assert.equal(
        result.status,
        201,
        JSON.stringify(result.payload)
    );

    assert.equal(result.created.length, 1);
    assert.equal(result.created[0].status, "pending");
    assert.equal(result.created[0].proposedSum, 2000);
    assert.equal(result.created[0].paymentType, "cash");
    assert.equal(result.created[0].serviceDetails.vehicleType, undefined);
    assert.equal(result.created[0].serviceDetails.helpersCount, 2);

    assert.deepEqual(result.events, [["orderUpdated"]]);
    assert.equal(result.audit.length, 1);
});

test("ordinary orders in different categories do not require a vehicle", async () => {
    for (const categoryId of [1, 2, 3, 4, 5, 6, 99]) {
        const result = await createOrder({ categoryId });

        assert.equal(
            result.status,
            201,
            JSON.stringify(result.payload)
        );

        assert.equal(result.created.length, 1);
        assert.equal(result.created[0].categoryId, categoryId);
    }
});

test("vehicle-only service configuration allows publication", async () => {
    const result = await createOrder({
        fields: [vehicleField],
        details: {},
    });

    assert.equal(
        result.status,
        201,
        JSON.stringify(result.payload)
    );

    assert.equal(result.created.length, 1);
});

test("other required fields remain mandatory", async () => {
    const result = await createOrder({
        fields: [vehicleField, quantityField],
        details: {},
    });

    assert.equal(result.status, 400);
    assert.match(result.payload.message, /Количество грузчиков/);
    assert.equal(result.created.length, 0);
    assert.equal(result.events.length, 0);
});

test("required destination still needs valid coordinates", async () => {
    const result = await createOrder({
        fields: [vehicleField, addressField],
        details: {
            destinationAddress: "Адрес доставки",
        },
    });

    assert.equal(result.status, 400);
    assert.match(result.payload.message, /Выберите точный адрес/);
    assert.equal(result.created.length, 0);
});

test("numeric field limits remain enforced", async () => {
    const result = await createOrder({
        fields: [vehicleField, quantityField],
        details: { helpersCount: 0 },
    });

    assert.equal(result.status, 400);
    assert.match(result.payload.message, /Минимальное значение/);
    assert.equal(result.created.length, 0);
});

test("invalid price cannot bypass order validation", async () => {
    const result = await createOrder({
        fields: [vehicleField],
        details: {},
        price: 0,
    });

    assert.equal(result.status, 400);
    assert.match(result.payload.message, /Стоимость заказа/);
    assert.equal(result.created.length, 0);
});

test("services without dynamic fields still allow publication", async () => {
    const result = await createOrder({
        fields: [],
        details: {},
    });

    assert.equal(
        result.status,
        201,
        JSON.stringify(result.payload)
    );

    assert.equal(result.created.length, 1);
});


test("orders can be published without any cargo weight fields", async () => {
    const weightFields = [
        "estimatedWeightKg",
        "cargoWeight",
        "weightKg",
        "weight_kg",
    ].map(key => ({
        key,
        label: "Вес груза",
        type: "number",
        required: true,
        min: 1,
    }));

    for (const categoryId of [1, 2, 3, 4, 5, 6, 99]) {
        const result = await createOrder({
            categoryId,
            fields: [
                vehicleField,
                addressField,
                ...weightFields,
            ],
            details: {
                destinationAddress: "Адрес доставки",
                destinationAddressCoordinates: {
                    lat: 44.96,
                    lng: 34.11,
                },
            },
        });

        assert.equal(
            result.status,
            201,
            JSON.stringify(result.payload)
        );

        assert.equal(result.created.length, 1);
        assert.equal(result.created[0].proposedSum, 2000);

        for (const field of weightFields) {
            assert.equal(
                result.created[0].serviceDetails[field.key],
                undefined
            );
        }
    }
});

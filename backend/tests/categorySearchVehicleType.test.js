const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");

const {
    loadIsolatedRouter,
} = require("./helpers/loadIsolatedRouter");

async function searchService({
    categoryId = 3,
    formConfig = null,
    pricingConfig = null,
    viaAlias = false,
} = {}) {
    const category = {
        id: categoryId,
        name: "Грузоперевозки",
        is_express: false,
    };

    const subcategory = {
        id: 101,
        categoryId,
        category,
        name: "Доставка стройматериалов",
        code: "construction_delivery",
        price: 1500,
        formConfig,
        pricingConfig,
    };

    const router = loadIsolatedRouter(
        "category.js",
        {
            express,
            "../models": {
                Category: {
                    findAll: async () => [category],
                },
                Subcategory: {
                    findAll: async () =>
                        viaAlias ? [] : [subcategory],
                },
                Service: {},
                ServiceSearchAlias: {
                    findAll: async () =>
                        viaAlias ? [{
                            category,
                            subcategory,
                            subcategoryId: subcategory.id,
                            phrase: subcategory.name,
                            priority: 10,
                        }] : [],
                },
            },
        }
    );

    const route = router.stack.find(
        layer =>
            layer.route?.path === "/search" &&
            layer.route.methods.get
    );

    assert.ok(route, "Search route must exist");

    let status = 200;
    let payload;

    const req = {
        query: {
            q: "Доставка стройматериалов",
        },
    };

    const res = {
        status(code) {
            status = code;
            return this;
        },
        json(data) {
            payload = data;
            return this;
        },
    };

    await route.route.stack[0].handle(req, res);

    assert.equal(status, 200);

    const result = payload.results.find(
        item => item.subcategoryId === 101
    );

    assert.ok(result, "Service must be found");

    return result;
}

const vehicleField = {
    key: "vehicleType",
    label: "Какая машина нужна",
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

const weightField = {
    key: "cargoWeight",
    label: "Вес груза",
    type: "number",
    required: false,
};

test("construction delivery excludes mandatory vehicle selection", async () => {
    const result = await searchService({
        formConfig: {
            fields: [vehicleField, addressField, weightField],
        },
    });

    assert.deepEqual(
        result.formConfig.fields,
        [addressField]
    );
});

test("vehicle selection is removed across categories", async () => {
    for (const categoryId of [1, 2, 3, 4, 5, 6, 99]) {
        const result = await searchService({
            categoryId,
            formConfig: {
                fields: [vehicleField, addressField],
            },
        });

        assert.deepEqual(
            result.formConfig.fields,
            [addressField]
        );
    }
});

test("alias search also excludes vehicle selection", async () => {
    const result = await searchService({
        viaAlias: true,
        formConfig: {
            fields: [vehicleField, addressField],
        },
    });

    assert.deepEqual(
        result.formConfig.fields,
        [addressField]
    );
});

test("pricing and other form properties remain unchanged", async () => {
    const pricingConfig = {
        model: "hourly",
        vehicleHourlyRate: 1200,
        calloutPrice: 500,
    };

    const formConfig = {
        version: 1,
        fields: [vehicleField, addressField],
    };

    const result = await searchService({
        formConfig,
        pricingConfig,
    });

    assert.deepEqual(result.pricingConfig, pricingConfig);
    assert.equal(result.price, 1500);
    assert.equal(result.formConfig.version, 1);

    assert.deepEqual(
        result.formConfig.fields,
        [addressField]
    );

    assert.deepEqual(
        formConfig.fields,
        [vehicleField, addressField]
    );
});

test("services without dynamic forms remain valid", async () => {
    const result = await searchService();

    assert.equal(result.formConfig, null);
});

test("form containing only vehicle selection becomes empty", async () => {
    const result = await searchService({
        formConfig: {
            fields: [vehicleField],
        },
    });

    assert.deepEqual(result.formConfig.fields, []);
});


test("all cargo weight variants are excluded from order forms", async () => {
    const weightKeys = [
        "estimatedWeightKg",
        "cargoWeight",
        "weightKg",
        "weight_kg",
    ];

    const weightFields = weightKeys.map(key => ({
        key,
        label: "Вес груза",
        type: "number",
        required: true,
    }));

    const quantityField = {
        key: "helpersCount",
        label: "Количество грузчиков",
        type: "number",
        required: true,
        min: 1,
    };

    for (const categoryId of [1, 2, 3, 4, 5, 6, 99]) {
        for (const viaAlias of [false, true]) {
            const result = await searchService({
                categoryId,
                viaAlias,
                formConfig: {
                    fields: [
                        vehicleField,
                        addressField,
                        ...weightFields,
                        quantityField,
                    ],
                },
            });

            assert.deepEqual(
                result.formConfig.fields,
                [addressField, quantityField]
            );
        }
    }
});

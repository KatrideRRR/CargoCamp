import {
    readRegularOrderDraft,
    saveRegularOrderDraft,
    clearRegularOrderDraft,
} from "../../src/utils/regularOrderDraft";

describe("regularOrderDraft", () => {
    beforeEach(() => {
        localStorage.clear();
    });

    test("сохраняет и восстанавливает данные заказа", () => {
        const draft = {
            formData: {
                description: "Заменить кран",
                address: "Симферополь",
                proposedSum: "1500",
            },

            selectedCategory: "2",

            materialsRequired: true,

            wizardStep: 3,

            markerPosition: [
                44.9521,
                34.1024,
            ],
        };

        expect(
            saveRegularOrderDraft(1, draft)
        ).toBe(true);

        expect(
            readRegularOrderDraft(1)
        ).toEqual(draft);
    });

    test("изолирует черновики разных аккаунтов", () => {
        saveRegularOrderDraft(1, {
            description: "Первый заказ",
        });

        saveRegularOrderDraft(2, {
            description: "Второй заказ",
        });

        expect(
            readRegularOrderDraft(1)
        ).toEqual({
            description: "Первый заказ",
        });

        expect(
            readRegularOrderDraft(2)
        ).toEqual({
            description: "Второй заказ",
        });

        expect(
            readRegularOrderDraft(3)
        ).toBeNull();
    });

    test("удаляет черновик только текущего аккаунта", () => {
        saveRegularOrderDraft(1, {
            wizardStep: 2,
        });

        saveRegularOrderDraft(2, {
            wizardStep: 3,
        });

        clearRegularOrderDraft(1);

        expect(
            readRegularOrderDraft(1)
        ).toBeNull();

        expect(
            readRegularOrderDraft(2)
        ).toEqual({
            wizardStep: 3,
        });
    });

    test("не восстанавливает просроченный черновик", () => {
        const key =
            "cargocamp:regular-order-draft:v1:1";

        localStorage.setItem(
            key,
            JSON.stringify({
                version: 1,

                userId: 1,

                savedAt:
                    Date.now() -
                    8 * 24 * 60 * 60 * 1000,

                data: {
                    wizardStep: 2,
                },
            })
        );

        expect(
            readRegularOrderDraft(1)
        ).toBeNull();

        expect(
            localStorage.getItem(key)
        ).toBeNull();
    });

    test("безопасно обрабатывает повреждённые данные", () => {
        localStorage.setItem(
            "cargocamp:regular-order-draft:v1:1",
            "{invalid json"
        );

        expect(
            readRegularOrderDraft(1)
        ).toBeNull();
    });

    test("не сохраняет черновики без корректного аккаунта", () => {
        for (const id of [
            null,
            undefined,
            0,
            -1,
            "invalid",
        ]) {
            expect(
                saveRegularOrderDraft(id, {})
            ).toBe(false);
        }
    });
});
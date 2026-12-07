import {
    prepareUnifiedPayment,
} from "../../src/services/unifiedPaymentService";

jest.mock("../../src/utils/axiosInstance", () => ({
    __esModule: true,
    default: {},
}));

function setup(purpose, overrides = {}) {
    const failed = {
        provider: "tbank",
        success: false,
        paid: false,
        paidBySavedCard: true,
        paymentProcessing: false,
        paymentStatus: "failed",
        paymentId: "saved-payment",
        requestKey: "original-request",
        status: "CANCELED",
        cardChargeError: "Недостаточно средств",
        ...overrides,
    };

    const redirected = {
        success: true,
        confirmationUrl: "https://payment.example.test/manual",
    };

    const paymentService = {
        createPayment: jest.fn()
            .mockResolvedValueOnce(failed)
            .mockResolvedValueOnce(redirected),

        preparePromotionRetry: jest.fn()
            .mockResolvedValue({
                success: true,
                ready: true,
                restarted: true,
                previousPaymentId: failed.paymentId,
            }),
    };

    const payload = {
        orderId: 29,
        duration: "7d",
        requestKey: "original-request",
        expectedAmountKopecks: 20000,
        request: {
            orderId: 29,
            proposedSum: 2500,
        },
    };

    const prepareFallbackPayload = jest.fn()
        .mockResolvedValue({
            ...payload,
            requestKey: "new-request",
        });

    const confirmFallback = jest.fn();

    const execute = () => prepareUnifiedPayment({
        paymentService,
        purpose,
        payload,
        prepareFallbackPayload,
        selection: {
            provider: "tbank",
            paymentMode: "saved_card",
            expectedCardSelection: "a".repeat(64),
            confirmFallback,
        },
    });

    return {
        paymentService,
        failed,
        redirected,
        payload,
        confirmFallback,
        prepareFallbackPayload,
        execute,
    };
}

test.each(["premium", "promotion", "debt"])(
    "%s: ожидает решения пользователя после отказа",
    async purpose => {
        const scenario = setup(purpose);

        let resolveChoice;
        let notifyChoiceRequested;

        const choiceRequested = new Promise(resolve => {
            notifyChoiceRequested = resolve;
        });

        scenario.confirmFallback.mockImplementation(
            () => new Promise(resolve => {
                resolveChoice = resolve;
                notifyChoiceRequested();
            })
        );

        const operation = scenario.execute();

        await Promise.race([
            choiceRequested,
            operation,
        ]);

        expect(scenario.confirmFallback)
            .toHaveBeenCalledWith(scenario.failed);

        expect(scenario.paymentService.createPayment)
            .toHaveBeenCalledTimes(1);

        resolveChoice(true);

        await expect(operation)
            .resolves.toEqual(scenario.redirected);

        expect(scenario.paymentService.createPayment)
            .toHaveBeenCalledTimes(2);

        const second =
            scenario.paymentService.createPayment.mock.calls[1][0];

        expect(second.paymentMode).toBe("redirect");
        expect(second.expectedCardSelection).toBeUndefined();
        expect(second.confirmFallback).toBeUndefined();

        if (purpose === "premium") {
            expect(second.duration).toBe("7d");
            expect(second.requestKey).toBe("new-request");
        }

        if (purpose === "promotion") {
            expect(second.orderId).toBe(29);

            expect(
                scenario.paymentService.preparePromotionRetry
            ).toHaveBeenCalledWith(29);
        }

        if (purpose === "debt") {
            expect(second.expectedAmountKopecks).toBe(20000);
            expect(second.request).toEqual(
                scenario.payload.request
            );
        }
    }
);

test.each(["premium", "promotion", "debt"])(
    "%s: закрытие шторки не создаёт новый платёж",
    async purpose => {
        const scenario = setup(purpose);

        scenario.confirmFallback.mockResolvedValue(false);

        await expect(scenario.execute())
            .resolves.toEqual(scenario.failed);

        expect(scenario.paymentService.createPayment)
            .toHaveBeenCalledTimes(1);

        expect(scenario.paymentService.preparePromotionRetry)
            .not.toHaveBeenCalled();
    }
);

test.each(["premium", "promotion", "debt"])(
    "%s: при неизвестном результате повторное списание запрещено",
    async purpose => {
        const scenario = setup(purpose, {
            success: true,
            status: "NEW",
            paymentStatus: "pending",
            paymentProcessing: true,
        });

        await expect(scenario.execute())
            .resolves.toEqual(scenario.failed);

        expect(scenario.confirmFallback)
            .not.toHaveBeenCalled();

        expect(scenario.paymentService.createPayment)
            .toHaveBeenCalledTimes(1);
    }
);

test("Продвижение: без подтверждения отмены новый платёж не создаётся", async () => {
    const scenario = setup("promotion");

    scenario.confirmFallback.mockResolvedValue(true);

    scenario.paymentService.preparePromotionRetry
        .mockResolvedValue({
            success: true,
            ready: false,
            restarted: false,
        });

    await expect(scenario.execute())
        .resolves.toEqual(scenario.failed);

    expect(scenario.paymentService.createPayment)
        .toHaveBeenCalledTimes(1);
});

test("Успешное автосписание не предлагает резервную оплату", async () => {
    const scenario = setup("premium", {
        success: true,
        paid: true,
        paymentStatus: "succeeded",
        status: "CONFIRMED",
    });

    await expect(scenario.execute())
        .resolves.toEqual(scenario.failed);

    expect(scenario.confirmFallback)
        .not.toHaveBeenCalled();

    expect(scenario.paymentService.createPayment)
        .toHaveBeenCalledTimes(1);
});

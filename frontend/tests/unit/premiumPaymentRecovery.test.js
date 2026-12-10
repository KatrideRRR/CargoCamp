import {
    recoverPreviousPremiumPayment,
} from "../../src/utils/premiumPaymentRecovery";

const payment = {
    provider: "tbank",
    paymentMode: "redirect",
    paid: false,
    paymentProcessing: true,
    status: "FORM_SHOWED",
    intentId: 12,
    requestKey: "premium-request",
};

function setup(overrides = {}, response = {}) {
    const current = { ...payment, ...overrides };

    const result = {
        intentId: 12,
        requestKey: "premium-request",
        success: false,
        paid: false,
        paymentProcessing: false,
        status: "CANCELED",
        ...response,
    };

    const confirmReplacement = jest.fn()
        .mockResolvedValue(true);

    const cancelPayment = jest.fn()
        .mockResolvedValue(result);

    const execute = () =>
        recoverPreviousPremiumPayment({
            payment: current,
            confirmReplacement,
            cancelPayment,
        });

    return {
        execute,
        result,
        confirmReplacement,
        cancelPayment,
    };
}

test.each(["NEW", "FORM_SHOWED"])(
    "%s: позволяет отменить оставленную ручную оплату",
    async status => {
        const f = setup({ status });

        await expect(f.execute())
            .resolves.toEqual(f.result);

        expect(f.cancelPayment)
            .toHaveBeenCalledTimes(1);

        expect(f.cancelPayment)
            .toHaveBeenCalledWith(12);
    }
);

test("Без подтверждения отмена не выполняется", async () => {
    const f = setup();

    f.confirmReplacement.mockResolvedValue(false);

    await expect(f.execute()).resolves.toBeNull();

    expect(f.cancelPayment).not.toHaveBeenCalled();
});

test.each([
    "AUTHORIZED",
    "AUTHORIZING",
    "CONFIRMING",
    "3DS_CHECKING",
    "3DS_CHECKED",
    "CONFIRMED",
    "UNKNOWN",
    "CANCELED",
    "DEADLINE_EXPIRED",
])("%s: отмена не инициируется", async status => {
    const f = setup({ status });

    await expect(f.execute()).resolves.toBeNull();

    expect(f.confirmReplacement).not.toHaveBeenCalled();
    expect(f.cancelPayment).not.toHaveBeenCalled();
});

test.each([
    "saved_card",
    "saved_sbp",
    "sbp",
    "sbp_bind",
    "redirect_bind",
])("%s: рабочий способ оплаты не затрагивается", async paymentMode => {
    const f = setup({ paymentMode });

    await expect(f.execute()).resolves.toBeNull();

    expect(f.cancelPayment).not.toHaveBeenCalled();
});

test("Оплаченная покупка сохраняется", async () => {
    const f = setup({}, {
        success: true,
        paid: true,
        status: "CONFIRMED",
    });

    await expect(f.execute())
        .resolves.toEqual(f.result);
});

test("Неподтверждённая отмена не считается успешной", async () => {
    const f = setup({}, {
        success: true,
        paymentProcessing: true,
        status: "FORM_SHOWED",
    });

    await expect(f.execute())
        .resolves.toEqual(f.result);
});

test.each([
    { requestKey: "another-request" },
    { intentId: 99 },
])("Несовпадение идентификатора запрещает продолжение", async response => {
    const f = setup({}, response);

    await expect(f.execute()).rejects.toThrow();
});

test("Ошибка сети не разрешает повторную оплату", async () => {
    const f = setup();

    f.cancelPayment.mockRejectedValue(
        new Error("Network unavailable")
    );

    await expect(f.execute()).rejects.toThrow();
});

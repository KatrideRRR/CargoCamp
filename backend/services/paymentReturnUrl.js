"use strict";

function buildPaymentReturnUrl({
    platform = "web",
    target,
    params = {},
}) {
    if (
        target !== "/profile" &&
        target !== "/orders" &&
        !/^\/my-orders\/[1-9]\d*$/.test(target) &&
        !/^\/order\/[1-9]\d*$/.test(target) &&
        !/^\/express-order\/[1-9]\d*$/.test(target)
    ) {
        throw new Error("Invalid payment return target");
    }

    const query = new URLSearchParams(params);

    if (["ios", "android"].includes(platform)) {
        query.set("target", target);

        return "cargocamp://payment-return?" +
            query.toString();
    }

    const url = new URL(
        target,
        process.env.FRONTEND_URL
    );

    url.search = query.toString();

    return url.toString();
}

module.exports = {
    buildPaymentReturnUrl,
};

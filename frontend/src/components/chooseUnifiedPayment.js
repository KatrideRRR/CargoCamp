import React from "react";
import { createRoot } from "react-dom/client";

import UnifiedPaymentSheet from "./UnifiedPaymentSheet";

import {
    unifiedPaymentService,
} from "../services/unifiedPaymentService";

let activeChooser = null;

export function chooseUnifiedPayment({
    purpose,
    amount,
    savedCard = null,
    execute,
    redirectConfirmed = false,
    redirectOnly = false,
}) {
    if (activeChooser) {
        return Promise.resolve(null);
    }

    activeChooser = new Promise((resolve) => {
        const container =
            document.createElement("div");

        document.body.appendChild(container);

        const root = createRoot(container);

        let completed = false;

        const finish = (selection) => {
            if (completed) return;

            completed = true;

            // Даём текущему React-событию завершиться
            // перед размонтированием компонента.
            Promise.resolve().then(() => {
                root.unmount();
                container.remove();

                activeChooser = null;

                resolve(selection);
            });
        };

        root.render(
            <UnifiedPaymentSheet
                open
                purpose={purpose}
                amount={amount}
                savedCard={savedCard}
                redirectConfirmed={redirectConfirmed}
                redirectOnly={redirectOnly}
                paymentService={unifiedPaymentService}
                onClose={() => finish(null)}
                onConfirm={async selection => {
                    const result =
                        typeof execute === "function"
                            ? await execute(selection)
                            : selection;

                    finish(result);
                }}
            />
        );
    });

    return activeChooser;
}

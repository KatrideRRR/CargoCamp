import {
    fetchPdfDocument,
} from "./pdfDocuments";

import {
    savePdfDocument,
} from "./savePdfDocument";

export async function downloadOriginalContract(
    orderId
) {
    const id = Number(orderId);

    if (
        !Number.isSafeInteger(id) ||
        id <= 0
    ) {
        throw new Error(
            "Некорректный номер заказа"
        );
    }

    const blob = await fetchPdfDocument(
        `/api/orders/${id}/original-contract-file`
    );

    return savePdfDocument(
        blob,
        `contract_${id}.pdf`
    );
}

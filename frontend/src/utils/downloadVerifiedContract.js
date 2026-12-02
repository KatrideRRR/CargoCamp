
import { fetchPdfDocument } from "./pdfDocuments";

export async function downloadVerifiedContract(
    contractId,
    version = 1,
    kind = "assignment"
) {
    const id = Number(contractId);

    if (
        !Number.isSafeInteger(id) ||
        id <= 0
    ) {
        throw new Error(
            "Некорректный номер договора"
        );
    }

    try {
        const blob = await fetchPdfDocument(
            `/api/contracts/${id}/file`
        );

        const objectUrl =
            URL.createObjectURL(blob);

        try {
            const link =
                document.createElement("a");

            link.href = objectUrl;

            const filenamePrefix =
                kind === "act"
                    ? "verified_act"
                    : kind === "addendum"
                        ? "verified_addendum"
                        : "verified_contract";

            link.download =
                `${filenamePrefix}_${id}_v${version}.pdf`;

            document.body.appendChild(link);
            link.click();
            link.remove();

        } finally {
            window.setTimeout(() => {
                URL.revokeObjectURL(objectUrl);
            }, 60000);
        }

        return true;

    } catch (error) {
        const status = error.response?.status;

        let serverMessage = "";

        const data = error.response?.data;

        if (
            data instanceof Blob &&
            data.size < 10000
        ) {
            try {
                const parsed = JSON.parse(
                    await data.text()
                );

                serverMessage =
                    parsed?.message || "";
            } catch {
                // Ответ мог быть не JSON.
            }
        }

        if (status === 401) {
            throw new Error(
                "Сессия завершена. Войдите повторно."
            );
        }

        if (status === 404) {
            throw new Error(
                "Договор не найден или недоступен"
            );
        }

        if (status === 409) {
            throw new Error(
                "Нарушена целостность PDF. " +
                "Обратитесь в поддержку CargoCamp."
            );
        }

        throw new Error(
            serverMessage ||
            error.message ||
            "Не удалось скачать договор"
        );
    }
}

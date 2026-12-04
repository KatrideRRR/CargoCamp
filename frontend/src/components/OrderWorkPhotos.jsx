import React from "react";
import { Camera } from "lucide-react";

export default function OrderWorkPhotos({
                                            order,
                                            userId,
                                            uploading = {},
                                            onUpload,
                                            renderPhotos,
                                        }) {
    const currentUserId = Number(userId);

    if (
        !Number.isSafeInteger(currentUserId) ||
        currentUserId <= 0 ||
        Number(order?.executorId) !== currentUserId
    ) {
        return null;
    }

    const afterPhotos = Array.isArray(
        order.executorAfterPhotos
    )
        ? order.executorAfterPhotos
        : [];

    const uploadType = "executorAfter";

    const busy = Boolean(
        uploading[`${order.id}_${uploadType}`]
    );


    return (
        <section className="cc-active-after-photos">

            {afterPhotos.length > 0 && (
                <div className="cc-active-after-gallery">

                    <small>
                        Фото после работы: {afterPhotos.length}
                    </small>

                    <div className="cc-active-photo-thumbnails">
                            {renderPhotos(afterPhotos)}
                        </div>

                </div>
            )}

            <label
                className="cc-active-after-photo-button"
                onClick={event => event.stopPropagation()}
            >
                <Camera size={17} />

                <span>
                    {busy
                        ? "Загрузка…"
                        : "Прикрепить фото после работы"}
                </span>

                <input
                            type="file"
                            accept="image/*"
                            multiple
                            hidden
                            disabled={busy}
                            aria-label="Загрузить фото после работы"
                            onChange={async (event) => {
                                const input =
                                    event.currentTarget;

                                if (!input.files?.length) {
                                    return;
                                }

                                try {
                                    await onUpload(
                                        order.id,
                                        uploadType,
                                        input.files
                                    );
                                } finally {
                                    input.value = "";
                                }
                            }}
                        />

            </label>

        </section>
    );
}

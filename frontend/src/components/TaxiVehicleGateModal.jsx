import React from "react";

import {
    CarFront,
    Clock3,
    ShieldAlert,
} from "lucide-react";

import {
    BottomSheet,
    Button,
} from "./ui";

import "../styles/OrderDetailModern.css";

const TaxiVehicleGateModal = ({
                                  data,
                                  onClose,
                                  onGoToProfile,
                              }) => {
    if (!data) {
        return null;
    }

    const isPending =
        data.code === "TAXI_VEHICLE_PENDING";

    const isRequired =
        data.code === "TAXI_VEHICLE_REQUIRED";

    const isRejected =
        data.code === "TAXI_VEHICLE_REJECTED";

    const title = isRequired
        ? "Добавьте автомобиль"
        : isPending
            ? "Автомобиль проверяется"
            : isRejected
                ? "Автомобиль не прошёл проверку"
                : "Автомобиль не подтверждён";

    const StatusIcon = isPending
        ? Clock3
        : isRequired
            ? CarFront
            : ShieldAlert;

    return (
        <BottomSheet
            open={Boolean(data)}

            onClose={onClose}

            title={title}

            className="cc-vehicle-gate-sheet"

            footer={
                <div className="cc-vehicle-gate-actions">

                    {!isPending && (
                        <Button
                            fullWidth

                            onClick={onGoToProfile}
                        >
                            Перейти в профиль
                        </Button>
                    )}

                    <Button
                        fullWidth

                        variant={
                            isPending
                                ? "primary"
                                : "secondary"
                        }

                        onClick={onClose}
                    >
                        {isPending
                            ? "Понятно"
                            : "Закрыть"}
                    </Button>

                </div>
            }
        >
            <div className="cc-vehicle-gate-content">

                <div className="cc-vehicle-gate-icon">

                    <StatusIcon
                        size={34}

                        strokeWidth={1.7}

                        aria-hidden="true"
                    />

                </div>

                <p>
                    {data.message ||
                        "Для работы в такси необходимо добавить и подтвердить автомобиль."}
                </p>

            </div>

        </BottomSheet>
    );
};

export default TaxiVehicleGateModal;
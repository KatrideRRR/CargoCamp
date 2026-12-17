import React, { useEffect, useMemo, useLayoutEffect, useRef } from "react";
import DynamicAddressField from "./DynamicAddressField";

function checkFieldCondition(condition, values) {
    if (!condition || typeof condition !== "object") {
        return true;
    }

    const dependentField = condition.field;

    if (!dependentField) {
        return true;
    }

    const currentValue =
        values?.[dependentField];

    if (
        Object.prototype.hasOwnProperty.call(
            condition,
            "equals"
        )
    ) {
        return currentValue === condition.equals;
    }

    if (
        Object.prototype.hasOwnProperty.call(
            condition,
            "notEquals"
        )
    ) {
        return currentValue !== condition.notEquals;
    }

    if (Array.isArray(condition.in)) {
        return condition.in.includes(currentValue);
    }

    if (Array.isArray(condition.notIn)) {
        return !condition.notIn.includes(currentValue);
    }

    if (condition.truthy === true) {
        return Boolean(currentValue);
    }

    if (condition.falsy === true) {
        return !currentValue;
    }

    return true;
}

export function isDynamicFieldVisible(
    field,
    values
) {
    if (!field?.showWhen) {
        return true;
    }

    /*
     * Можно передать либо один объект:
     *
     * showWhen: {
     *     field: "helpersRequired",
     *     equals: true,
     * }
     *
     * либо массив условий:
     *
     * showWhen: [
     *     {
     *         field: "helpersRequired",
     *         equals: true,
     *     },
     *     {
     *         field: "cargoType",
     *         equals: "moving",
     *     },
     * ]
     */
    const conditions = Array.isArray(
        field.showWhen
    )
        ? field.showWhen
        : [field.showWhen];

    const conditionMode =
        field.showWhenMode === "any"
            ? "any"
            : "all";

    if (conditionMode === "any") {
        return conditions.some((condition) =>
            checkFieldCondition(
                condition,
                values
            )
        );
    }

    return conditions.every((condition) =>
        checkFieldCondition(
            condition,
            values
        )
    );
}

function AutoGrowingTextarea(props) {
    const ref = useRef(null);

    useLayoutEffect(() => {
        const element = ref.current;

        if (!element) return;

        const resize = () => {
            element.style.height = "auto";

            const style = window.getComputedStyle(element);

            const borders =
                (parseFloat(style.borderTopWidth) || 0) +
                (parseFloat(style.borderBottomWidth) || 0);

            element.style.height =
                `${element.scrollHeight + borders}px`;
        };

        resize();

        window.addEventListener("resize", resize);

        return () =>
            window.removeEventListener("resize", resize);
    }, [props.value]);

    return <textarea {...props} ref={ref} />;
}

function DynamicServiceFields({
                                  config,
                                  value,
                                  onChange,
                                  yandexApiKey,
                                  formatAddress,
                                  searchCenter,
                                  resolveDestinationAddress,
                              }) {

    const fields = useMemo(
        () =>
            Array.isArray(config?.fields)
                ? config.fields
                : [],
        [config?.fields]
    );


    const visibleFields = useMemo(
        () =>
            fields.filter((field) =>
                isDynamicFieldVisible(
                    field,
                    value
                )
            ),
        [fields, value]
    );

    /*
     * При скрытии зависимых полей удаляем их старые значения.
     *
     * Например:
     * пользователь включил грузчиков,
     * заполнил этажи, а затем выбрал
     * «Нужна только машина».
     *
     * helpersCount, этажи и лифты не должны
     * остаться в serviceDetails и повлиять
     * на расчёт цены.
     */
    useEffect(() => {
        const hiddenFields = fields.filter(
            (field) =>
                !isDynamicFieldVisible(
                    field,
                    value
                )
        );

        if (hiddenFields.length === 0) {
            return;
        }

        onChange((previous) => {
            const current = {
                ...(previous || {}),
            };

            let changed = false;

            hiddenFields.forEach((field) => {
                if (
                    Object.prototype.hasOwnProperty.call(
                        current,
                        field.key
                    )
                ) {
                    delete current[field.key];
                    changed = true;
                }

                if (field.type === "address") {
                    const coordinatesKey =
                        field.coordinatesKey ||
                        `${field.key}Coordinates`;

                    if (
                        Object.prototype.hasOwnProperty.call(
                            current,
                            coordinatesKey
                        )
                    ) {
                        delete current[
                            coordinatesKey
                            ];

                        changed = true;
                    }
                }
            });

            return changed
                ? current
                : previous;
        });
    }, [fields, value, onChange]);

    if (fields.length === 0) {
        return null;
    }

    const updateField = (
        key,
        nextValue,
        field
    ) => {
        onChange((previous) => {
            const next = {
                ...(previous || {}),
                [key]: nextValue,
            };

            /*
             * Позволяет задавать связанные значения.
             *
             * Пример:
             *
             * onFalseSet: {
             *     helpersCount: 0,
             *     helperHours: 0,
             *     floorFrom: 0,
             *     floorTo: 0,
             * }
             */
            if (
                field?.type === "boolean"
            ) {
                const relatedValues =
                    nextValue === true
                        ? field.onTrueSet
                        : field.onFalseSet;

                if (
                    relatedValues &&
                    typeof relatedValues ===
                    "object" &&
                    !Array.isArray(
                        relatedValues
                    )
                ) {
                    Object.assign(
                        next,
                        relatedValues
                    );
                }
            }

            return next;
        });
    };

    return (
        <div className="dynamicServiceFields">
            {visibleFields.map((field) => {
                const fieldValue =
                    value?.[field.key] ??
                    field.defaultValue ??
                    "";

                if (field.type === "address") {
                    const coordinatesKey =
                        field.coordinatesKey ||
                        `${field.key}Coordinates`;

                    return (
                        <DynamicAddressField
                            key={field.key}
                            field={field}
                            value={
                                value?.[field.key] ||
                                ""
                            }
                            coordinates={
                                value?.[
                                    coordinatesKey
                                    ] || null
                            }
                            apiKey={yandexApiKey}
                            formatAddress={formatAddress}
                            searchCenter={searchCenter}
                            resolveAddress={
                                field.key === "destinationAddress"
                                    ? resolveDestinationAddress
                                    : undefined
                            }
                            onAddressChange={(
                                nextAddress
                            ) => {
                                onChange(
                                    (previous) => ({
                                        ...(previous ||
                                            {}),

                                        [field.key]:
                                        nextAddress,

                                        /*
                                         * Пользователь изменил
                                         * текст — старые координаты
                                         * больше не считаются
                                         * точными.
                                         */
                                        [coordinatesKey]:
                                            null,
                                    })
                                );
                            }}
                            onAddressSelect={({
                                                  address,
                                                  coordinates,
                                              }) => {
                                onChange(
                                    (previous) => ({
                                        ...(previous ||
                                            {}),

                                        [field.key]:
                                        address,

                                        [coordinatesKey]:
                                        coordinates,
                                    })
                                );
                            }}
                        />
                    );
                }

                if (field.type === "boolean") {
                    return (
                        <label
                            key={field.key}
                            className="dynamicBooleanField"
                        >
                            <span className="dynamicBooleanText">
                                {field.label}
                            </span>

                            <input
                                type="checkbox"
                                checked={
                                    fieldValue === true
                                }
                                onChange={(event) =>
                                    updateField(
                                        field.key,
                                        event.target
                                            .checked,
                                        field
                                    )
                                }
                            />
                        </label>
                    );
                }

                if (field.type === "select") {
                    return (
                        <div
                            key={field.key}
                            className="glass field"
                        >

                            <label
                                htmlFor={`dynamic-field-${field.key}`}
                                className="cc-sr-only"
                            >
                                {field.label}
                            </label>


                            <select
                                id={`dynamic-field-${field.key}`}
                                className="control"
                                value={fieldValue}
                                required={
                                    !!field.required
                                }
                                onChange={(event) =>
                                    updateField(
                                        field.key,
                                        event.target
                                            .value,
                                        field
                                    )
                                }
                            >
                                <option value="">
                                    {field.placeholder || `Выберите: ${field.label}`}
                                </option>

                                {(field.options ||
                                    []).map(
                                    (option) => (
                                        <option
                                            key={
                                                option.value
                                            }
                                            value={
                                                option.value
                                            }
                                        >
                                            {
                                                option.label
                                            }
                                        </option>
                                    )
                                )}
                            </select>
                        </div>
                    );
                }

                if (
                    field.type === "textarea" ||
                    field.key === "cargoType"
                ) {
                    return (
                        <div
                            key={field.key}
                            className="glass field"
                        >

                            <label
                                htmlFor={`dynamic-field-${field.key}`}
                                className="cc-sr-only"
                            >
                                {field.label}
                            </label>


                            <AutoGrowingTextarea
                                id={`dynamic-field-${field.key}`}
                                className="control textarea cc-dynamic-autogrow"
                                rows={field.key === "cargoType" ? 1 : 3}
                                value={fieldValue}
                                required={
                                    !!field.required
                                }
                                maxLength={
                                    field.maxLength ||
                                    undefined
                                }
                                placeholder={
                                    field.key === "cargoType"
                                        ? field.label
                                        : field.placeholder || field.label
                                }
                                onChange={(event) =>
                                    updateField(
                                        field.key,
                                        event.target
                                            .value,
                                        field
                                    )
                                }
                            />
                        </div>
                    );
                }

                return (
                    <div
                        key={field.key}
                        className="glass field"
                    >

                        <label
                            htmlFor={`dynamic-field-${field.key}`}
                            className="cc-sr-only"
                        >
                            {field.label}
                        </label>


                        <input
                            className="control"
                            id={`dynamic-field-${field.key}`}
                            type={
                                field.type ===
                                "number"
                                    ? "number"
                                    : "text"
                            }
                            value={fieldValue}
                            required={
                                !!field.required
                            }
                            min={
                                field.min !==
                                undefined
                                    ? field.min
                                    : undefined
                            }
                            max={
                                field.max !==
                                undefined
                                    ? field.max
                                    : undefined
                            }
                            step={
                                field.step !==
                                undefined
                                    ? field.step
                                    : undefined
                            }
                            maxLength={
                                field.maxLength ||
                                undefined
                            }
                            placeholder={
                                field.type === "number"
                                    ? field.label
                                    : field.placeholder || field.label
                            }
                            onChange={(event) => {
                                const nextValue =
                                    field.type ===
                                    "number"
                                        ? event.target
                                            .value ===
                                        ""
                                            ? ""
                                            : Number(
                                                event
                                                    .target
                                                    .value
                                            )
                                        : event.target
                                            .value;

                                updateField(
                                    field.key,
                                    nextValue,
                                    field
                                );
                            }}
                        />
                    </div>
                );
            })}
        </div>
    );
}

export default DynamicServiceFields;

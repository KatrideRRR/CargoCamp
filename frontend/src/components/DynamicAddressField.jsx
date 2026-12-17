
import {
    addressSearchRegion,
    sortNearbyAddresses,
} from "../utils/orderAddressSearch";

import React, {useEffect, useRef, useState} from "react";

function parseYandexSuggestions(data) {
    const members =
        data?.response?.GeoObjectCollection?.featureMember || [];

    return members
        .map((member) => {
            const geoObject = member?.GeoObject;

            const address =
                geoObject?.metaDataProperty
                    ?.GeocoderMetaData?.text ||
                geoObject?.name ||
                null;

            const position = geoObject?.Point?.pos;

            if (!address || !position) {
                return null;
            }

            const [lng, lat] = position
                .split(" ")
                .map(Number);

            if (
                !Number.isFinite(lat) ||
                !Number.isFinite(lng)
            ) {
                return null;
            }

            return {
                label: address,
                address,
                lat,
                lng,
            };
        })
        .filter(Boolean);
}

function DynamicAddressField({
                                 field,
                                 value,
                                 coordinates,
                                 apiKey,
                                 formatAddress,
                                 searchCenter,
                                 onAddressChange,
                                 onAddressSelect,
                                 resolveAddress,
                             }) {
    const [suggestions, setSuggestions] = useState([]);
    const [isSearching, setIsSearching] = useState(false);
    const [isOpen, setIsOpen] = useState(false);
    const [isFocused, setIsFocused] = useState(false);
    const [searchError, setSearchError] = useState("");

    const [quickAddressMode, setQuickAddressMode] = useState(null);
    const [quickAddressError, setQuickAddressError] = useState("");
    const quickRequestRef = useRef(0);

    const timerRef = useRef(null);
    const abortRef = useRef(null);
    const fieldRef = useRef(null);

    useEffect(() => {
        const handleOutsideClick = (event) => {
            if (
                fieldRef.current &&
                !fieldRef.current.contains(event.target)
            ) {
                setIsOpen(false);
            }
        };

        document.addEventListener(
            "mousedown",
            handleOutsideClick
        );

        return () => {
            document.removeEventListener(
                "mousedown",
                handleOutsideClick
            );
        };
    }, []);

    useEffect(() => {
        return () => {
            quickRequestRef.current += 1;

            if (timerRef.current) {
                clearTimeout(timerRef.current);
            }

            if (abortRef.current) {
                abortRef.current.abort();
                abortRef.current = null;
            }
        };
    }, []);

    const performSearch = (query) => {
        if (timerRef.current) {
            clearTimeout(timerRef.current);
        }

        if (abortRef.current) {
            abortRef.current.abort();
        }

        if (query.length < 3) {
            setSuggestions([]);
            setIsOpen(false);
            setIsSearching(false);
            setSearchError("");
            return;
        }

        setIsSearching(true);
        setIsOpen(true);
        setSearchError("");

        timerRef.current = setTimeout(async () => {
            const controller = new AbortController();
            abortRef.current = controller;

            try {
                if (!apiKey) {
                    throw new Error(
                        "Yandex API key is missing"
                    );
                }

                const url =
                    "https://geocode-maps.yandex.ru/1.x/" +
                    `?apikey=${apiKey}` +
                    `&geocode=${encodeURIComponent(query)}` +
                    "&format=json" +
                    "&results=10" +
                    "&kind=house" +
                    addressSearchRegion(searchCenter, query);

                const response = await fetch(url, {
                    signal: controller.signal,
                });

                if (!response.ok) {
                    throw new Error(
                        `Geocoder HTTP ${response.status}`
                    );
                }

                const data = await response.json();
                const parsed =
                    parseYandexSuggestions(data);

                const uniqueSuggestions = Array.from(
                    new Map(
                        parsed.map((item) => [
                            item.label,
                            item,
                        ])
                    ).values()
                );

                setSuggestions(
                    sortNearbyAddresses(
                        uniqueSuggestions,
                        searchCenter,
                        query
                    )
                );
                setIsOpen(true);
            } catch (error) {
                if (error?.name === "AbortError") {
                    return;
                }

                console.error(
                    "Ошибка поиска второго адреса:",
                    error
                );

                setSuggestions([]);
                setSearchError(
                    "Не удалось получить подсказки адреса"
                );
                setIsOpen(true);
            } finally {
                if (abortRef.current === controller) {
                    abortRef.current = null;
                    setIsSearching(false);
                }
            }
        }, 300);
    };

    const cancelQuickAddress = () => {
        quickRequestRef.current += 1;
        setQuickAddressMode(null);
        setQuickAddressError("");
    };

    const handleQuickAddress = async (mode) => {
        const requestId = ++quickRequestRef.current;

        setQuickAddressMode(mode);
        setQuickAddressError("");

        if (timerRef.current) {
            clearTimeout(timerRef.current);
        }

        if (abortRef.current) {
            abortRef.current.abort();
            abortRef.current = null;
        }

        setIsSearching(false);
        setSuggestions([]);
        setIsOpen(false);
        setSearchError("");

        try {
            const resolved = await resolveAddress(mode);

            if (requestId !== quickRequestRef.current) {
                return;
            }

            onAddressSelect(resolved);

            fieldRef.current?.querySelector("input")?.blur();
        } catch (error) {
            if (requestId !== quickRequestRef.current) {
                return;
            }

            setQuickAddressError(
                mode === "gps"
                    ? "Не удалось определить адрес по GPS. Выберите адрес вручную или на карте."
                    : "Не удалось получить адрес из профиля. Выберите адрес вручную или на карте."
            );
        } finally {
            if (requestId === quickRequestRef.current) {
                setQuickAddressMode(null);
            }
        }
    };

    const handleInputChange = (event) => {
        cancelQuickAddress();
        const nextValue = event.target.value;

        /*
         * При ручном изменении адреса прежние координаты
         * больше нельзя считать точными.
         */
        onAddressChange(nextValue);
        performSearch(nextValue.trim());
    };

    const handleSelect = (suggestion) => {
        cancelQuickAddress();
        if (typeof formatAddress === "function") {
            fieldRef.current?.querySelector("input")?.blur();
        }

        onAddressSelect({
            address: suggestion.address,
            coordinates: {
                lat: suggestion.lat,
                lng: suggestion.lng,
            },
        });

        setSuggestions([]);
        setIsOpen(false);
        setSearchError("");
    };

    const hasValidCoordinates =
        coordinates?.lat != null &&
        coordinates?.lng != null &&
        coordinates.lat !== "" &&
        coordinates.lng !== "" &&
        Number.isFinite(Number(coordinates.lat)) &&
        Number.isFinite(Number(coordinates.lng));

    const displayedAddress =
        !isFocused &&
        typeof formatAddress === "function" &&
        hasValidCoordinates
            ? formatAddress(value)
            : value || "";

    return (
        <div
            ref={fieldRef}
            className="glass field dynamicAddressField"
        >
            <label
                htmlFor={`dynamic-address-${field.key}`}
                className="cc-sr-only"
            >
                {field.label}
            </label>

            <div className="dynamicAddressControlWrap">
                <input
                    className={`control ${
                        hasValidCoordinates
                            ? "dynamicAddressSelected"
                            : ""
                    }`}
                    id={`dynamic-address-${field.key}`}
                    type="text"
                    value={displayedAddress}
                    placeholder={field.placeholder || field.label || "Введите адрес"}
                    autoComplete="off"
                    onChange={handleInputChange}
                    onBlur={() => setIsFocused(false)}
                    onFocus={() => {
                        setIsFocused(true);

                        if (
                            String(value || "").trim().length >= 3
                        ) {
                            setIsOpen(true);
                        }
                    }}
                />

                {isSearching && (
                    <span
                        className="serviceSearchSpinner"
                        aria-label="Поиск адреса"
                    />
                )}
            </div>

            {typeof resolveAddress === "function" && (
                <div className="cc-destination-quick-actions">
                    <button
                        type="button"
                        disabled={Boolean(quickAddressMode)}
                        onClick={() => handleQuickAddress("gps")}
                    >
                        {quickAddressMode === "gps"
                            ? "Определяем…"
                            : "GPS"}
                    </button>

                    <button
                        type="button"
                        disabled={Boolean(quickAddressMode)}
                        onClick={() => handleQuickAddress("profile")}
                    >
                        {quickAddressMode === "profile"
                            ? "Загрузка…"
                            : "Из профиля"}
                    </button>
                </div>
            )}

            {quickAddressError && (
                <div className="inline-error" role="alert">
                    {quickAddressError}
                </div>
            )}

            {hasValidCoordinates && (
                <div className="dynamicAddressConfirmed">
                    <span className="dynamicAddressCheck">
                        ✓
                    </span>
                    Адрес выбран
                </div>
            )}

            {searchError && (
                <div className="inline-error">
                    {searchError}
                </div>
            )}

            {isOpen && !hasValidCoordinates && (
                <div className="dynamicAddressSuggestions">
                    <div className="serviceSuggestionTitle">
                        {isSearching
                            ? "Ищем адрес…"
                            : suggestions.length > 0
                                ? "Выберите точный адрес"
                                : "Адреса не найдены"}
                    </div>

                    {!isSearching &&
                        suggestions.map((suggestion, index) => (
                            <button
                                key={`${suggestion.label}-${index}`}
                                type="button"
                                className="dynamicAddressSuggestion"
                                onMouseDown={(event) =>
                                    event.preventDefault()
                                }
                                onClick={() =>
                                    handleSelect(suggestion)
                                }
                            >
                                {suggestion.label}
                            </button>
                        ))}

                    {!isSearching &&
                        suggestions.length === 0 &&
                        !searchError && (
                            <div className="serviceSuggestionEmpty">
                                Уточните город, улицу и номер
                                дома.
                            </div>
                        )}
                </div>
            )}
        </div>
    );
}

export default DynamicAddressField;

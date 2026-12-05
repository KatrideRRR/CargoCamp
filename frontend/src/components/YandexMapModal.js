import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import "../styles/YandexMapModal.css";
import {
    getOrderCoordinatesForMap,
} from "../utils/orderNavigation";
import { Button } from "./ui";
import { LocateFixed } from "lucide-react";

const EMPTY_ORDERS = Object.freeze([]);

const CRIMEA_FALLBACK_CENTER = Object.freeze([
    45.15,
    34.40,
]);

const CRIMEA_FALLBACK_ZOOM = 9;

function parseCoordinate(value, type) {
    if (
        value === null ||
        value === undefined ||
        String(value).trim() === ""
    ) {
        return null;
    }

    const number = Number(value);

    if (!Number.isFinite(number)) {
        return null;
    }

    if (type === "lat" && (number < -90 || number > 90)) {
        return null;
    }

    if (type === "lng" && (number < -180 || number > 180)) {
        return null;
    }

    return number;
}

function getValidCoordinates(latValue, lngValue) {
    const lat = parseCoordinate(latValue, "lat");
    const lng = parseCoordinate(lngValue, "lng");

    if (lat === null || lng === null) {
        return null;
    }

    // Запрещаем техническую нулевую точку 0,0.
    if (
        Math.abs(lat) < 0.000001 &&
        Math.abs(lng) < 0.000001
    ) {
        return null;
    }

    return [lat, lng];
}

let ymapsLoaderPromise = null;

function loadYMaps(apiKey) {
    if (window.ymaps) {
        return Promise.resolve(window.ymaps);
    }

    if (ymapsLoaderPromise) {
        return ymapsLoaderPromise;
    }

    ymapsLoaderPromise = new Promise((resolve, reject) => {
        const existing = document.getElementById("yandex-maps-script");

        if (existing) {
            existing.addEventListener("load", () => resolve(window.ymaps), {
                once: true,
            });

            existing.addEventListener("error", reject, {
                once: true,
            });

            return;
        }

        const script = document.createElement("script");

        script.id = "yandex-maps-script";
        script.async = true;
        script.src = `https://api-maps.yandex.ru/2.1/?apikey=${apiKey}&lang=ru_RU`;

        script.onload = () => resolve(window.ymaps);
        script.onerror = reject;

        document.head.appendChild(script);
    });

    return ymapsLoaderPromise;
}

export default function YandexMapModal({
                                           isOpen,
                                           onClose,
                                           initialLat,
                                           initialLng,
                                           onPick,
                                           showOrders = false,
                                           orders = EMPTY_ORDERS,
                                           currentUserId = null,
                                           embedded = false,
                                           onOrderSelect,
                                       }) {
    const apiKey = process.env.REACT_APP_YANDEX_API_KEY;

    const mapNodeRef = useRef(null);
    const mapRef = useRef(null);
    const ymapsRef = useRef(null);

    const userPlacemarkRef = useRef(null);
    const ordersCollectionRef = useRef(null);

    const clickHandlerRef = useRef(null);
    const dragHandlerRef = useRef(null);

    const reverseRequestIdRef = useRef(0);
    const resizeObserverRef = useRef(null);
    const viewportTimersRef = useRef([]);

    const [mapReady, setMapReady] = useState(false);

    const [loading, setLoading] = useState(false);
    const [picked, setPicked] = useState(null);
    const [error, setError] = useState(null);

    const safeOrders = useMemo(() => {
        if (!Array.isArray(orders)) return [];
        return orders;
    }, [orders]);

    const validInitialCoords = useMemo(() => {
        return getValidCoordinates(initialLat, initialLng);
    }, [initialLat, initialLng]);

    const hasInitialCoords = validInitialCoords !== null;

    const initialCenter = useMemo(() => {
        if (validInitialCoords) {
            return validInitialCoords;
        }

        return [...CRIMEA_FALLBACK_CENTER];
    }, [validInitialCoords]);

    useEffect(() => {
        if (!isOpen || embedded) return;

        const prevOverflow =
            document.body.style.overflow;

        document.body.style.overflow = "hidden";

        return () => {
            document.body.style.overflow =
                prevOverflow;
        };
    }, [isOpen, embedded]);

    const reverseGeocode = useCallback(async (lat, lng) => {
        const ymaps = ymapsRef.current;

        if (!ymaps) {
            return `Координаты: ${lat.toFixed(5)}, ${lng.toFixed(5)}`;
        }

        try {
            const res = await ymaps.geocode([lat, lng], {
                results: 1,
            });

            const first = res.geoObjects.get(0);

            const fullAddress =
                first?.getAddressLine?.() || "";

            const street =
                first?.getThoroughfare?.() || "";

            const house =
                first?.getPremiseNumber?.() || "";

            const locality =
                first?.getLocalities?.()?.[0] || "";

            if (street && house) {
                if (
                    fullAddress.includes(street) &&
                    fullAddress.includes(house)
                ) {
                    return fullAddress;
                }

                return [
                    locality,
                    street,
                    house,
                ].filter(Boolean).join(", ");
            }

            return (
                fullAddress ||
                `Координаты: ${lat.toFixed(5)}, ${lng.toFixed(5)}`
            );
        } catch {
            return `Координаты: ${lat.toFixed(5)}, ${lng.toFixed(5)}`;
        }
    }, []);

    const tryCenterByBrowserLocation = useCallback((map) => {
        if (!map || !navigator.geolocation) {
            return;
        }

        navigator.geolocation.getCurrentPosition(
            (position) => {
                const lat = Number(position.coords?.latitude);
                const lng = Number(position.coords?.longitude);

                const coords = getValidCoordinates(lat, lng);

                if (!coords || !mapRef.current) {
                    return;
                }

                try {
                    mapRef.current.setCenter(coords, 12, {
                        duration: 300,
                    });
                } catch (error) {
                    console.warn(
                        "Не удалось переместить карту к местоположению:",
                        error
                    );
                }
            },
            (error) => {
                /*
                 * Здесь специально ничего не показываем пользователю.
                 * Крым уже установлен как безопасный центр.
                 */
                console.info(
                    "Приблизительное местоположение недоступно:",
                    error?.message
                );
            },
            {
                enableHighAccuracy: false,
                timeout: 5000,
                maximumAge: 10 * 60 * 1000,
            }
        );
    }, []);

    const setPickedPoint = useCallback(
        async (latValue, lngValue, shouldCenter = false) => {
            const ymaps = ymapsRef.current;
            const map = mapRef.current;

            const lat = Number(latValue);
            const lng = Number(lngValue);

            if (
                !ymaps ||
                !map ||
                !Number.isFinite(lat) ||
                !Number.isFinite(lng)
            ) {
                return;
            }

            const requestId = ++reverseRequestIdRef.current;

            if (!userPlacemarkRef.current) {
                const locationOptions = showOrders
                    ? {
                        draggable: false,

                        iconLayout:
                            ymaps.templateLayoutFactory.createClass(
                                '<div class="cc-map-user-location">' +
                                '<div class="cc-map-user-location__halo"></div>' +
                                '<div class="cc-map-user-location__dot"></div>' +
                                '</div>'
                            ),

                        iconShape: {
                            type: "Circle",
                            coordinates: [0, 0],
                            radius: 32,
                        },

                        openBalloonOnClick: false,
                        openHintOnHover: false,

                        zIndex: 50,
                    }
                    : {
                        draggable: true,
                        preset: "islands#redIcon",
                    };

                const placemark = new ymaps.Placemark(
                    [lat, lng],
                    {},
                    locationOptions
                );

                userPlacemarkRef.current = placemark;
                map.geoObjects.add(placemark);

                const dragHandler = async () => {
                    const coords =
                        placemark.geometry.getCoordinates();

                    if (!coords || coords.length < 2) {
                        return;
                    }

                    await setPickedPoint(
                        coords[0],
                        coords[1],
                        false
                    );
                };

                dragHandlerRef.current = dragHandler;

                placemark.events.add(
                    "dragend",
                    dragHandler
                );
            } else {
                userPlacemarkRef.current.geometry.setCoordinates([
                    lat,
                    lng,
                ]);
            }

            /*
             * Координаты показываем сразу.
             * Адрес догружаем отдельно.
             */
            setPicked({
                lat,
                lng,
                address: "Определяем адрес…",
            });

            if (shouldCenter) {
                map.setCenter(
                    [lat, lng],
                    Math.max(map.getZoom(), 12),
                    {
                        duration: 0,
                    }
                );
            }

            if (showOrders) {
                return;
            }

            const address = await reverseGeocode(lat, lng);

            /*
             * Если пользователь успел выбрать другую точку,
             * старый reverse-geocode не должен её перезаписать.
             */
            if (
                requestId !== reverseRequestIdRef.current
            ) {
                return;
            }

            setPicked({
                lat,
                lng,
                address,
            });
        },
        [reverseGeocode, showOrders]
    );

    const recenterUserLocation = useCallback(() => {
        const map = mapRef.current;

        if (!map || !mapReady) return;

        const coords =
            userPlacemarkRef.current
                ?.geometry
                ?.getCoordinates() ||
            validInitialCoords;

        if (!coords) return;

        const location = getValidCoordinates(
            coords[0],
            coords[1]
        );

        if (!location) return;

        map.setCenter(
            location,
            Math.max(map.getZoom(), 14),
            {
                duration: 350,
            }
        );
    }, [mapReady, validInitialCoords]);

    const renderOrders = useCallback(() => {
        const map = mapRef.current;
        const ymaps = ymapsRef.current;

        if (!map || !ymaps) return;

        if (!ordersCollectionRef.current) {
            ordersCollectionRef.current = new ymaps.GeoObjectCollection();
            map.geoObjects.add(ordersCollectionRef.current);
        }

        const collection = ordersCollectionRef.current;
        collection.removeAll();

        if (!showOrders || safeOrders.length === 0) return;

        const PriceLayout =
            ymaps.templateLayoutFactory.createClass(
                '<div class="cc-map-price-pin ' +
                '$[properties.priceClass]">' +
                '{% if properties.isTaxi %}' +
                '<svg class="cc-map-pin-icon" viewBox="0 0 24 24" ' +
                'fill="none" stroke="currentColor" stroke-width="1.8" ' +
                'stroke-linecap="round" stroke-linejoin="round" ' +
                'aria-hidden="true">' +
                '<path d="M5 17h14v-7l-3-5H8l-3 5z"/>' +
                '<path d="M5 10h14M5 17v3M19 17v3M8 14h1M15 14h1"/>' +
                '</svg>' +
                '{% endif %}' +
                '{% if properties.isCourier %}' +
                '<svg class="cc-map-pin-icon" viewBox="0 0 24 24" ' +
                'fill="none" stroke="currentColor" stroke-width="1.8" ' +
                'stroke-linecap="round" stroke-linejoin="round" ' +
                'aria-hidden="true">' +
                '<path d="M3 7l9-5 9 5v10l-9 5-9-5z"/>' +
                '<path d="M3 7l9 5 9-5M12 12v10M7 4.8l9 5"/>' +
                '</svg>' +
                '{% endif %}' +
                '$[properties.priceLabel]' +
                '</div>'
            );

        safeOrders.forEach((order) => {
            const coords =
                getOrderCoordinatesForMap(order);

            if (!coords) return;

            const title = order.express
                ? `Экспресс №${order.expressId}`
                : `Заказ №${order.id}`;

            const price = Number(order.proposedSum ?? 0).toLocaleString("ru-RU");

            const serviceLine = [
                order?.category?.name,
                order?.subcategory?.name,
                order?.service?.name,
            ]
                .filter(Boolean)
                .join(" • ");

            const isOwnOrder =
                currentUserId &&
                Number(order.creatorId) === Number(currentUserId);

            if (onOrderSelect) {
                const amount = Number(order.proposedSum);

                const priceLabel =
                    Number.isFinite(amount) && amount >= 0
                        ? amount.toLocaleString("ru-RU", {
                            maximumFractionDigits: 2,
                        }) + " ₽"
                        : "Цена не указана";

                const promoted = Boolean(
                    order.is_recommended ||
                    order.is_highlighted
                );

                const social = order.mapSocialDiscount === true;

                const expressType = String(
                    order.expressType || ""
                ).trim().toLowerCase();

                const isTaxi =
                    Boolean(order.express) &&
                    expressType === "taxi";

                const isCourier =
                    Boolean(order.express) &&
                    expressType === "courier";

                const priceClass = [
                    order.is_recommended
                        ? "cc-map-price-pin--recommended"
                        : order.is_highlighted
                            ? "cc-map-price-pin--priority"
                            : social
                            ? "cc-map-price-pin--social"
                            : isTaxi
                                ? "cc-map-price-pin--taxi"
                                : isCourier
                                    ? "cc-map-price-pin--courier"
                                    : "cc-map-price-pin--normal",

                    promoted && social
                        ? "cc-map-price-pin--combined"
                        : "",

                    isOwnOrder
                        ? "cc-map-price-pin--own"
                        : "",
                ].filter(Boolean).join(" ");

                const width = Math.max(
                    64,
                    Math.min(
                        180,
                        priceLabel.length * 8 +
                            22 +
                            (isTaxi || isCourier ? 22 : 0) +
                            (promoted && social ? 12 : 0)
                    )
                );

                const pricePlacemark = new ymaps.Placemark(
                    coords,
                    {
                        hintContent: title,
                        priceLabel,
                        priceClass,
                        isTaxi,
                        isCourier,
                    },
                    {
                        iconLayout: PriceLayout,

                        iconShape: {
                            type: "Rectangle",
                            coordinates: [
                                [-width / 2, -36],
                                [width / 2, 0],
                            ],
                        },

                        openBalloonOnClick: false,
                        openHintOnHover: false,

                        zIndex: promoted
                            ? 300
                            : social
                                ? 200
                                : 100,
                    }
                );

                pricePlacemark.events.add("click", event => {
                    event.stopPropagation();
                    onOrderSelect(order);
                });

                collection.add(pricePlacemark);
                return;
            }

            const orderUrl = order.express
                ? `/express-order/${order.expressId}`
                : `/order/${order.id}`;

            const openButtonText = order.express
                ? "Открыть экспресс"
                : "Открыть заказ";

            const ownOrderBadge = isOwnOrder
                ? `<span class="cc-map-balloon__badge cc-map-balloon__badge-own">Мой заказ</span>`
                : "";

            const balloonBody = `
    <div class="cc-map-balloon">
        ${ownOrderBadge}

        <div class="cc-map-balloon__address">
            ${order.address || "Без адреса"}
        </div>

        ${
                serviceLine
                    ? `<div class="cc-map-balloon__service">${serviceLine}</div>`
                    : ""
            }

        <div class="cc-map-balloon__meta">
            <span>${price} ₽</span>
            ${
                Number.isFinite(order._distance)
                    ? `<span>${order._distance.toFixed(1)} км</span>`
                    : ""
            }
        </div>

        <a class="cc-map-balloon__btn" href="${orderUrl}">
            ${openButtonText}
        </a>
    </div>
`;

            const placemarkOptions = isOwnOrder
                ? {
                    preset: "islands#circleIcon",
                    iconColor: "#94a3b8",
                }
                : order.express
                    ? {
                        preset: "islands#greenDotIcon",
                    }
                    : {
                        preset: "islands#blueDotIcon",
                    };

            const placemark = new ymaps.Placemark(
                coords,
                {
                    hintContent: title,
                    balloonContentHeader: `
            <div class="cc-map-balloon__header">
                ${title}
            </div>
        `,
                    balloonContentBody: balloonBody,
                },
                placemarkOptions
            );

            if (onOrderSelect) {
                placemark.options.set(
                    "openBalloonOnClick",
                    false
                );

                placemark.events.add("click", () => {
                    onOrderSelect(order);
                });
            }

            collection.add(placemark);
        });
    }, [safeOrders, showOrders, currentUserId, onOrderSelect]);

    useEffect(() => {
        if (!isOpen) return;

        if (!apiKey) {
            setError("Нет REACT_APP_YANDEX_API_KEY в .env");
            return;
        }

        let cancelled = false;

        const clearViewportTimers = () => {
            viewportTimersRef.current.forEach((timer) => {
                clearTimeout(timer);
            });

            viewportTimersRef.current = [];
        };

        const fitMap = () => {
            if (cancelled || !mapRef.current) {
                return;
            }

            try {
                mapRef.current.container.fitToViewport();
            } catch (error) {
                console.warn(
                    "Yandex map fitToViewport error:",
                    error
                );
            }
        };

        const initMap = async () => {
            try {
                setLoading(true);
                setError(null);
                setPicked(null);
                setMapReady(false);

                const ymaps = await loadYMaps(apiKey);
                await ymaps.ready();

                if (
                    cancelled ||
                    !mapNodeRef.current
                ) {
                    return;
                }

                ymapsRef.current = ymaps;

                try {
                    mapRef.current?.destroy?.();
                } catch {}

                mapRef.current = null;
                userPlacemarkRef.current = null;
                ordersCollectionRef.current = null;
                clickHandlerRef.current = null;
                dragHandlerRef.current = null;

                const map = new ymaps.Map(
                    mapNodeRef.current,
                    {
                        center: initialCenter,
                        zoom: hasInitialCoords
                            ? 14
                            : CRIMEA_FALLBACK_ZOOM,
                        controls: ["zoomControl"],
                    },
                    {
                        suppressMapOpenBlock: true,
                    }
                );

                mapRef.current = map;

                if (!hasInitialCoords) {
                    tryCenterByBrowserLocation(map);
                }

                const clickHandler = async (event) => {
                    if (showOrders) {
                        return;
                    }

                    const coords = event.get("coords");

                    if (!coords || coords.length < 2) {
                        return;
                    }

                    await setPickedPoint(
                        coords[0],
                        coords[1],
                        false
                    );
                };

                clickHandlerRef.current = clickHandler;

                map.events.add(
                    "click",
                    clickHandler
                );

                /*
                 * iOS-модалка может менять размер после первого кадра.
                 * Поэтому подгоняем карту несколько раз.
                 */
                requestAnimationFrame(fitMap);

                viewportTimersRef.current = [
                    setTimeout(fitMap, 80),
                    setTimeout(fitMap, 250),
                    setTimeout(fitMap, 600),
                ];

                if (
                    typeof ResizeObserver !== "undefined" &&
                    mapNodeRef.current
                ) {
                    resizeObserverRef.current =
                        new ResizeObserver(() => {
                            fitMap();
                        });

                    resizeObserverRef.current.observe(
                        mapNodeRef.current
                    );
                }

                if (hasInitialCoords) {
                    await setPickedPoint(
                        initialCenter[0],
                        initialCenter[1],
                        false
                    );
                }

                if (!cancelled) {
                    setMapReady(true);
                }
            } catch (error) {
                console.error(
                    "Yandex map initialization error:",
                    error
                );

                if (!cancelled) {
                    setError(
                        "Не удалось загрузить Яндекс.Карту"
                    );
                }
            } finally {
                if (!cancelled) {
                    setLoading(false);
                }
            }
        };

        initMap();

        return () => {
            cancelled = true;

            reverseRequestIdRef.current += 1;

            clearViewportTimers();

            try {
                resizeObserverRef.current?.disconnect?.();
            } catch {}

            resizeObserverRef.current = null;

            try {
                if (
                    userPlacemarkRef.current &&
                    dragHandlerRef.current
                ) {
                    userPlacemarkRef.current.events.remove(
                        "dragend",
                        dragHandlerRef.current
                    );
                }
            } catch {}

            try {
                if (
                    mapRef.current &&
                    clickHandlerRef.current
                ) {
                    mapRef.current.events.remove(
                        "click",
                        clickHandlerRef.current
                    );
                }
            } catch {}

            try {
                mapRef.current?.destroy?.();
            } catch {}

            mapRef.current = null;
            ymapsRef.current = null;
            userPlacemarkRef.current = null;
            ordersCollectionRef.current = null;
            clickHandlerRef.current = null;
            dragHandlerRef.current = null;

            setMapReady(false);
            setLoading(false);
            setError(null);
            setPicked(null);
        };
    }, [
        isOpen,
        apiKey,
        initialCenter,
        hasInitialCoords,
        showOrders,
        setPickedPoint,
        tryCenterByBrowserLocation,
    ]);

    useEffect(() => {
        if (
            !isOpen ||
            !mapReady ||
            !mapRef.current
        ) {
            return;
        }

        renderOrders();
    }, [
        isOpen,
        mapReady,
        renderOrders,
    ]);

    if (!isOpen) return null;

    if (embedded) {
        return (
            <div className="cc-embedded-map">

                <p className="cc-embedded-map__hint">
                    {showOrders
                        ? "Нажмите на ценник, чтобы посмотреть заказ."
                        : "Нажмите на карту или переместите метку, чтобы указать местоположение."}
                </p>

                <div className="cc-embedded-map__container">

                    <div
                        ref={mapNodeRef}
                        className="cc-embedded-map__canvas"
                        aria-label="Яндекс.Карта"
                    />

                    {showOrders && (
                        <button
                            type="button"
                            className="cc-map-recenter"
                            aria-label="Моё местоположение"
                            title="Моё местоположение"
                            disabled={
                                !mapReady ||
                                !validInitialCoords
                            }
                            onClick={recenterUserLocation}
                        >
                            <LocateFixed
                                size={23}
                                strokeWidth={2}
                                aria-hidden="true"
                            />
                        </button>
                    )}

                    {loading && (
                        <div
                            className="cc-embedded-map__loading"
                            role="status"
                        >
                            Загрузка карты...
                        </div>
                    )}

                </div>

                {error && (
                    <div
                        className="cc-ui-error"
                        role="alert"
                    >
                        {error}
                    </div>
                )}


                {showOrders ? (
                    <div className="cc-map-legend">
                        <span>
                            <i className="cc-map-legend__normal" />
                            Обычные
                        </span>

                        <span>
                            <i className="cc-map-legend__highlighted" />
                            Выделенные
                        </span>

                        <span>
                            <i className="cc-map-legend__priority" />
                            Приоритетные
                        </span>

                        <span>
                            <i className="cc-map-legend__social" />
                            Льготные
                        </span>

                        <span>
                            <i className="cc-map-legend__taxi" />
                            Такси
                        </span>

                        <span>
                            <i className="cc-map-legend__courier" />
                            Курьеры
                        </span>
                    </div>
                ) : (
                    <>
                        <div className="cc-embedded-map__address">

                <span>
                    Выбранное местоположение
                </span>

                    <strong>
                        {picked?.address ||
                            "Укажите точку на карте"}
                    </strong>

                </div>

                <Button
                    fullWidth
                    disabled={
                        !picked ||
                        loading ||
                        !!error ||
                        picked.address ===
                        "Определяем адрес…"
                    }
                    onClick={() =>
                        onPick?.(picked)
                    }
                >
                    Подтвердить местоположение
                </Button>
                    </>
                )}


            </div>
        );
    }

    return createPortal(
        <div
            className="glass-modal-overlay yandex-map-modal-overlay"
            onClick={onClose}
        >
            <div className="glass-modal" onClick={(e) => e.stopPropagation()}>
                <div className="glass-modal-head">
                    <div>
                        <div className="glass-modal-title">
                            Выберите точку на карте
                        </div>

                        <div className="glass-modal-subtitle">
                            Кликните по карте или перетащите красную метку
                        </div>
                    </div>

                    <button
                        type="button"
                        className="glass-icon-btn"
                        onClick={onClose}
                        aria-label="Закрыть"
                    >
                        ×
                    </button>
                </div>

                <div className="glass-map-wrap">
                    <div ref={mapNodeRef} className="glass-map" />

                    {loading && (
                        <div className="glass-map-loading">
                            Загрузка карты…
                        </div>
                    )}
                </div>

                {error && <div className="glass-error">{error}</div>}

                <div className="glass-modal-footer">
                    <div className="glass-picked">
                        <div className="glass-picked-label">Выбрано:</div>
                        <div className="glass-picked-value">
                            {picked?.address || "Ничего не выбрано"}
                        </div>
                    </div>

                    <div className="glass-actions">
                        <button
                            type="button"
                            className="btn btn-ghost"
                            onClick={onClose}
                        >
                            Отмена
                        </button>

                        <button
                            type="button"
                            className="btn btn-primary"
                            disabled={!picked}
                            onClick={() => onPick?.(picked)}
                        >
                            Сохранить
                        </button>
                    </div>
                </div>
            </div>
        </div>,
        document.body
    );
}

import { compactExpressAddress } from "../utils/compactExpressAddress";
import React, { useEffect, useMemo, useState, useCallback } from "react";
import { Capacitor } from "@capacitor/core";
import InputMask from "react-input-mask";
import "../styles/CreateExpressOrder.css";
import "../styles/CreateExpressOrderDark.css";
import axiosInstance from "../utils/axiosInstance";
import { getCurrentLocation, getLocationErrorMessage } from "../utils/getCurrentLocation";
import YandexMapModal from "../components/YandexMapModal";
import ExpressRouteMapModal from "../components/ExpressRouteMapModal";
import OrderWizard, {
    OrderWizardStep,
} from "../components/OrderWizard";
import {
    CarFront,
    Package,
    Navigation,
    MapPin,
    Baby,
    PawPrint,
    Route,
    Flower2,
    ShoppingBasket,
    FileText,
    Bookmark,
    ChevronRight,
    ArrowDownUp,
    Pencil,
    Wallet,
} from "lucide-react";
import "../styles/ExpressWizardCompact.css";
import { useNavigate } from "react-router-dom";

const subcategoryOptions = {
    taxi: [
        {
            label: "Перевозка пассажиров",
            icon: CarFront,
        },
        {
            label: "Перевозка детей",
            icon: Baby,
        },
        {
            label: "Перевозка животных",
            icon: PawPrint,
        },
        {
            label: "Между городами",
            icon: Route,
        },
    ],
    courier: [
        {
            label: "Цветы",
            icon: Flower2,
        },
        {
            label: "Еда/продукты",
            icon: ShoppingBasket,
        },
        {
            label: "Документы",
            icon: FileText,
        },
    ],
};



function toNum(value) {
    if (
        value == null ||
        (
            typeof value === "string" &&
            value.trim() === ""
        )
    ) {
        return null;
    }

    const number = Number(value);

    return Number.isFinite(number)
        ? number
        : null;
}

function validCoordinates(lat, lng) {
    const latitude = toNum(lat);
    const longitude = toNum(lng);

    return (
        latitude !== null &&
        longitude !== null &&
        Math.abs(latitude) <= 90 &&
        Math.abs(longitude) <= 180
    );
}

function parseYandexGeocoderSuggestions(data) {
    const members = data?.response?.GeoObjectCollection?.featureMember || [];

    return members
        .map((m) => {
            const g = m?.GeoObject;
            const text = g?.metaDataProperty?.GeocoderMetaData?.text;
            const pos = g?.Point?.pos; // "lon lat"
            if (!text || !pos) return null;

            const [lon, lat] = pos.split(" ").map(Number);
            if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;

            return { label: text, address: text, lat, lon };
        })
        .filter(Boolean);
}

function loadYMaps(apiKey) {
    if (window.ymaps) return Promise.resolve(window.ymaps);

    const id = "yandex-maps-script";
    const existing = document.getElementById(id);
    if (existing) {
        return new Promise((resolve, reject) => {
            existing.addEventListener("load", () => resolve(window.ymaps));
            existing.addEventListener("error", reject);
        });
    }

    return new Promise((resolve, reject) => {
        const s = document.createElement("script");
        s.id = id;
        s.async = true;
        s.src = `https://api-maps.yandex.ru/2.1/?apikey=${apiKey}&lang=ru_RU`;
        s.onload = () => resolve(window.ymaps);
        s.onerror = reject;
        document.head.appendChild(s);
    });
}

async function calcRouteByYmaps({ apiKey, fromLat, fromLng, toLat, toLng }) {
    const ymaps = await loadYMaps(apiKey);
    await ymaps.ready();

    const route = await ymaps.route(
        [
            [Number(fromLat), Number(fromLng)],
            [Number(toLat), Number(toLng)],
        ],
        { mapStateAutoApply: false }
    );

    const meters = typeof route.getLength === "function" ? route.getLength() : null;
    const seconds = typeof route.getTime === "function" ? route.getTime() : null;

    return {
        distanceKm: Number.isFinite(meters) ? meters / 1000 : null,
        durationMin: Number.isFinite(seconds) ? Math.round(seconds / 60) : null,
    };
}

const EXPRESS_PRICING = {
    taxi: {
        version: 1,
        basePrice: 200,
        pricePerKm: 25,
        minimumPrice: 350,
        maximumPrice: 300000,
    },

    courier: {
        version: 1,
        basePrice: 150,
        pricePerKm: 20,
        minimumPrice: 300,
        maximumPrice: 300000,
    },
};

function clampPrice(value, min, max) {
    return Math.min(
        Math.max(value, min),
        max
    );
}

function calculateExpressRecommendedPrice({
                                              type,
                                              distanceKm,
                                          }) {
    const pricing =
        EXPRESS_PRICING[type] ||
        EXPRESS_PRICING.taxi;

    const safeDistanceKm =
        Number(distanceKm);

    if (
        !Number.isFinite(safeDistanceKm) ||
        safeDistanceKm < 0
    ) {
        return null;
    }

    const rawPrice =
        pricing.basePrice +
        safeDistanceKm *
        pricing.pricePerKm;

    const roundedPrice =
        Math.round(rawPrice / 10) * 10;

    const recommendedPrice =
        clampPrice(
            roundedPrice,
            pricing.minimumPrice,
            pricing.maximumPrice
        );

    return {
        pricingVersion: pricing.version,

        recommendedPrice,

        basePrice: pricing.basePrice,
        pricePerKm: pricing.pricePerKm,
        minimumPrice: pricing.minimumPrice,

        distanceKm:
            Math.round(
                safeDistanceKm * 100
            ) / 100,
    };
}

const CreateExpressOrder = () => {
    const apiKey = process.env.REACT_APP_YANDEX_API_KEY;

    const navigate = useNavigate();

    const platform = useMemo(() => {
        const params = new URLSearchParams(window.location.search);
        const forcedPlatform = params.get("platform");

        if (forcedPlatform === "ios") return "ios";
        if (forcedPlatform === "android") return "android";
        if (forcedPlatform === "web") return "web";

        const currentPlatform = Capacitor.getPlatform();

        if (currentPlatform === "ios") return "ios";
        if (currentPlatform === "android") return "android";

        return "web";
    }, []);

    const [type, setType] = useState("taxi");
    const [error, setError] = useState("");

    const [saved, setSaved] = useState([]);
    const [savedLoading, setSavedLoading] = useState(false);

    const [addrSug, setAddrSug] = useState({ from: [], to: [] });
    const suggestTimerRef = React.useRef({ from: null, to: null });
    const suggestAbortRef = React.useRef({ from: null, to: null });

    const [isSubmitting, setIsSubmitting] = useState(false);
    const [wizardStep, setWizardStep] =
        useState(1);

    const submitRef =
        React.useRef(false);

    const wizardSteps = [
        "Тип заказа",
        "Маршрут",
        "Стоимость",
        "Проверка",
    ];
    const [form, setForm] = useState({
        subcategory: "",       // optional
        totalPrice: "",
        description: "",
        recipientPhone: "",

        fromAddress: "",
        fromLat: "",
        fromLng: "",

        toAddress: "",
        toLat: "",
        toLng: "",
    });

    const [showMapFor, setShowMapFor] = useState(null); // "from" | "to" | null
    const [showRouteModal, setShowRouteModal] = useState(false);

    const fromEditedRef =
        React.useRef(false);

    const initialFromRef =
        React.useRef(null);

    const [savedPickerFor, setSavedPickerFor] =
        useState(null);

    const [profileLocation, setProfileLocation] =
        useState(null);

    // route calc
    const [routeCalc, setRouteCalc] = useState({ loading: false, distanceKm: null, durationMin: null, err: "" });

    const setField = (k, v) => setForm((p) => ({ ...p, [k]: v }));

    const coordsOk = useMemo(() => {
        return (
            validCoordinates(
                form.fromLat,
                form.fromLng
            ) &&
            validCoordinates(
                form.toLat,
                form.toLng
            )
        );
    }, [
        form.fromLat,
        form.fromLng,
        form.toLat,
        form.toLng,
    ]);

    const clearSuggest = (kind) => {
        setAddrSug((p) => ({ ...p, [kind]: [] }));
    };

    const fetchSuggest = (kind, query) => {
        if (!apiKey) return;

        const q = String(query || "").trim();

        clearTimeout(suggestTimerRef.current[kind]);

        suggestAbortRef.current[kind]?.abort();

        if (q.length < 3) {
            clearSuggest(kind);
            return;
        }

        // Для пункта B предпочтительна окрестность
        // уже выбранного пункта A.
        const fromValid = validCoordinates(
            form.fromLat,
            form.fromLng
        );

        const lat = fromValid
            ? toNum(form.fromLat)
            : toNum(profileLocation?.lat);

        const lng = fromValid
            ? toNum(form.fromLng)
            : toNum(profileLocation?.lng);

        const hasCenter = validCoordinates(lat, lng);

        suggestTimerRef.current[kind] = setTimeout(async () => {
            const ctrl = new AbortController();
            suggestAbortRef.current[kind] = ctrl;

            try {
                const params = new URLSearchParams({
                    apikey: apiKey,
                    geocode: q,
                    format: "json",
                    results: "8",
                    lang: "ru_RU",
                });

                if (hasCenter) {
                    params.set("ll", `${lng},${lat}`);
                    params.set("spn", "0.8,0.6");
                    params.set("rspn", "1");
                }

                const request = async () => {
                    const response = await fetch(
                        `https://geocode-maps.yandex.ru/1.x/?${params}`,
                        { signal: ctrl.signal }
                    );

                    if (!response.ok) {
                        throw new Error(
                            `Geocoder HTTP ${response.status}`
                        );
                    }

                    return parseYandexGeocoderSuggestions(
                        await response.json()
                    );
                };

                let items = await request();

                // Если поблизости нет совпадений,
                // разрешаем поиск дальних адресов.
                if (hasCenter && items.length === 0) {
                    params.delete("rspn");
                    items = await request();
                }

                if (
                    ctrl.signal.aborted ||
                    suggestAbortRef.current[kind] !== ctrl
                ) {
                    return;
                }

                const unique = Array.from(
                    new Map(
                        items.map(item => [item.label, item])
                    ).values()
                );

                if (hasCenter) {
                    const distance = item => {
                        const dy = item.lat - lat;
                        const dx =
                            (item.lon - lng) *
                            Math.cos(lat * Math.PI / 180);

                        return dx * dx + dy * dy;
                    };

                    unique.sort(
                        (a, b) => distance(a) - distance(b)
                    );
                }

                setAddrSug(previous => ({
                    ...previous,
                    [kind]: unique,
                }));

            } catch (error) {
                if (
                    ctrl.signal.aborted ||
                    error?.name === "AbortError"
                ) {
                    return;
                }

                console.error("suggest error:", error);
                clearSuggest(kind);
            }
        }, 250);
    };

    const cancelAddressSuggestions = (kind) => {
        const timer =
            suggestTimerRef.current[kind];

        if (timer) {
            clearTimeout(timer);

            suggestTimerRef.current[kind] =
                null;
        }

        suggestAbortRef.current[kind]?.abort();

        suggestAbortRef.current[kind] =
            null;

        clearSuggest(kind);
    };

    const selectAddress = (kind, item) => {
        const address =
            String(
                item?.address || ""
            ).trim();

        const lat =
            toNum(item?.lat);

        const lng =
            toNum(
                item?.lng ??
                item?.lon
            );

        if (
            !address ||
            !validCoordinates(lat, lng)
        ) {
            setError(
                "У выбранного адреса отсутствуют координаты"
            );

            return;
        }

        cancelAddressSuggestions(kind);

        if (kind === "from") {
            fromEditedRef.current = true;
        }

        setForm((previous) => ({
            ...previous,

            [`${kind}Address`]:
            address,

            [`${kind}Lat`]:
                String(lat),

            [`${kind}Lng`]:
                String(lng),
        }));

        setError("");

        setSavedPickerFor(null);
    };

    const onAddressInput = (kind, value) => {
        if (kind === "from") {
            fromEditedRef.current = true;
        }

        cancelAddressSuggestions(kind);

        setForm((previous) => ({
            ...previous,

            [`${kind}Address`]:
            value,

            [`${kind}Lat`]:
                "",

            [`${kind}Lng`]:
                "",
        }));

        fetchSuggest(kind, value);
    };

    const onPickSuggest = (kind, suggestion) => {
        selectAddress(kind, suggestion);

        document.activeElement?.blur?.();
    };

    const recommended = useMemo(() => {
        const calculation =
            calculateExpressRecommendedPrice({
                type,
                distanceKm:
                routeCalc.distanceKm,
            });

        if (!calculation) {
            return null;
        }

        return {
            ...calculation,

            rec:
            calculation.recommendedPrice,

            km:
            calculation.distanceKm,

            min:
                Number.isFinite(
                    Number(
                        routeCalc.durationMin
                    )
                )
                    ? Number(
                        routeCalc.durationMin
                    )
                    : null,
        };
    }, [
        type,
        routeCalc.distanceKm,
        routeCalc.durationMin,
    ]);

    const enteredPrice =
        Number(form.totalPrice);

    const priceDifference = useMemo(() => {
        const recommendedValue =
            Number(
                recommended?.recommendedPrice
            );

        if (
            !Number.isFinite(enteredPrice) ||
            enteredPrice <= 0 ||
            !Number.isFinite(recommendedValue) ||
            recommendedValue <= 0
        ) {
            return null;
        }

        const differencePercent =
            Math.round(
                (
                    (
                        enteredPrice -
                        recommendedValue
                    ) /
                    recommendedValue
                ) *
                100
            );

        if (differencePercent <= -30) {
            return {
                type: "low",
                text:
                    `Цена на ${Math.abs(
                        differencePercent
                    )}% ниже рекомендуемой. Исполнители могут не принять такой заказ.`,
            };
        }

        if (differencePercent >= 30) {
            return {
                type: "high",
                text:
                    `Цена на ${differencePercent}% выше рекомендуемой.`,
            };
        }

        return {
            type: "normal",
            text:
                "Указанная цена находится рядом с рекомендуемой.",
        };
    }, [
        enteredPrice,
        recommended?.recommendedPrice,
    ]);

    useEffect(() => {
        const load = async () => {
            setSavedLoading(true);
            try {
                const r = await axiosInstance.get("/express/express-addresses/me");
                if (r.data?.success) setSaved(Array.isArray(r.data.items) ? r.data.items : []);
            } catch (e) {
                console.error(e);
            } finally {
                setSavedLoading(false);
            }
        };
        load();
    }, []);

    useEffect(() => {
        let alive = true;

        const loadProfileLocation = async () => {
            try {
                const response =
                    await axiosInstance.get(
                        "/auth/profile"
                    );

                if (!alive) {
                    return;
                }

                const profile =
                    response.data;

                const address =
                    String(
                        profile?.locationAddress || ""
                    ).trim();

                const lat =
                    toNum(profile?.locationLat);

                const lng =
                    toNum(profile?.locationLng);

                if (
                    !address ||
                    !validCoordinates(lat, lng)
                ) {
                    return;
                }

                const location = {
                    address,
                    lat,
                    lng,
                };

                setProfileLocation(location);

                // Если пользователь уже начал
                // вводить адрес вручную,
                // не перезаписываем его.

                if (fromEditedRef.current) {
                    return;
                }

                initialFromRef.current =
                    location;

                setForm((previous) => {
                    if (
                        previous.fromAddress ||
                        previous.fromLat ||
                        previous.fromLng
                    ) {
                        return previous;
                    }

                    return {
                        ...previous,

                        fromAddress:
                        location.address,

                        fromLat:
                            String(location.lat),

                        fromLng:
                            String(location.lng),
                    };
                });

            } catch (error) {
                if (alive) {
                    console.warn(
                        "Не удалось загрузить местоположение профиля:",
                        error?.message
                    );
                }
            }
        };

        void loadProfileLocation();

        return () => {
            alive = false;
        };

    }, []);

    const detectGpsForFrom = async () => {
        fromEditedRef.current = true;

        cancelAddressSuggestions("from");
        setError("");

        try {
            const pos = await getCurrentLocation({
                timeout: 25000,
                maximumAge: 0,
                enableHighAccuracy: true,
            });

            const lat = pos.latitude;
            const lng = pos.longitude;

            setField("fromLat", String(lat));
            setField("fromLng", String(lng));

            try {
                const url =
                    `https://geocode-maps.yandex.ru/1.x/?apikey=${apiKey}` +
                    `&geocode=${lng},${lat}` +
                    `&format=json&results=1&kind=house`;

                const r = await fetch(url);
                const data = await r.json();

                const first = data?.response?.GeoObjectCollection?.featureMember?.[0]?.GeoObject;
                const address =
                    first?.metaDataProperty?.GeocoderMetaData?.text ||
                    first?.name ||
                    `Координаты: ${lat}, ${lng}`;

                setField("fromAddress", address);
            } catch (e) {
                console.error("reverse geocode from GPS error:", e);
                setField("fromAddress", `Координаты: ${lat}, ${lng}`);
            }
        } catch (e) {
            console.error("CreateExpress GPS error:", e);
            setError(getLocationErrorMessage(e));
        }
    };

    useEffect(() => {
        let alive = true;

        const run = async () => {
            if (!coordsOk) {
                setRouteCalc({ loading: false, distanceKm: null, durationMin: null, err: "" });
                return;
            }
            if (!apiKey) {
                setRouteCalc({ loading: false, distanceKm: null, durationMin: null, err: "Нет REACT_APP_YANDEX_API_KEY" });
                return;
            }

            setRouteCalc({ loading: true, distanceKm: null, durationMin: null, err: "" });

            try {
                const r = await calcRouteByYmaps({
                    apiKey,
                    fromLat: form.fromLat,
                    fromLng: form.fromLng,
                    toLat: form.toLat,
                    toLng: form.toLng,
                });

                if (!alive) return;

                setRouteCalc({
                    loading: false,
                    distanceKm: Number.isFinite(r.distanceKm) ? Number(r.distanceKm.toFixed(2)) : null,
                    durationMin: Number.isFinite(r.durationMin) ? r.durationMin : null,
                    err: "",
                });
            } catch (e) {
                console.error(e);
                if (!alive) return;
                setRouteCalc({ loading: false, distanceKm: null, durationMin: null, err: "Не удалось рассчитать маршрут" });
            }
        };

        run();
        return () => { alive = false; };
    }, [coordsOk, apiKey, form.fromLat, form.fromLng, form.toLat, form.toLng]);

    const applyRecommended =
        useCallback(() => {
            const recommendedValue =
                Number(
                    recommended
                        ?.recommendedPrice
                );

            if (
                !Number.isFinite(
                    recommendedValue
                ) ||
                recommendedValue <= 0
            ) {
                return;
            }

            setField(
                "totalPrice",
                String(
                    recommendedValue
                )
            );
        }, [
            recommended?.recommendedPrice,
        ]);

    const goToWizardStep = (nextStep) => {
        if (
            submitRef.current ||
            nextStep < 1 ||
            nextStep > wizardSteps.length
        ) {
            return;
        }

        setError("");
        setWizardStep(nextStep);
    };

    const validateWizardStep = (step) => {
        if (step === 1) {
            if (!["taxi", "courier"].includes(type)) {
                return "Выберите тип заказа";
            }
        }

        if (step === 2) {
            if (
                !form.fromAddress?.trim() ||
                !form.toAddress?.trim()
            ) {
                return "Заполните Откуда и Куда";
            }

            if (
                form.fromAddress.startsWith("Координаты:") ||
                form.toAddress.startsWith("Координаты:")
            ) {
                return "Укажите адреса текстом";
            }

            if (!coordsOk) {
                return (
                    "Нужны координаты точек A и B " +
                    "(карта/сохранённые/GPS)"
                );
            }

            if (routeCalc.loading) {
                return "Дождитесь расчёта маршрута";
            }

            if (
                !Number.isFinite(
                    Number(routeCalc.distanceKm)
                ) ||
                Number(routeCalc.distanceKm) <= 0
            ) {
                return (
                    "Не удалось рассчитать расстояние маршрута"
                );
            }
        }

        if (step === 3) {
            if (type === "courier" && form.recipientPhone &&
                !/^\d{10}$/.test(form.recipientPhone)) {
                return "Укажите корректный телефон получателя: +7 и 10 цифр";
            }

            const totalPrice =
                Number(form.totalPrice);

            if (
                !Number.isFinite(totalPrice) ||
                totalPrice <= 0
            ) {
                return "Укажите корректную цену";
            }

            if (totalPrice > 300000) {
                return (
                    "Максимальная цена заказа — 300 000 ₽"
                );
            }
        }

        return "";
    };

    const validate = () => {
        for (const step of [1, 2, 3]) {
            const message =
                validateWizardStep(step);

            if (message) {
                setWizardStep(step);
                return message;
            }
        }

        return "";
    };

    const nextWizardStep = () => {
        if (submitRef.current) return;

        const validationError =
            validateWizardStep(wizardStep);

        if (validationError) {
            setError(validationError);
            return;
        }

        goToWizardStep(wizardStep + 1);
    };

    const createOrder = async () => {
        if (
            isSubmitting ||
            submitRef.current ||
            wizardStep !== 4
        ) {
            return;
        }

        const v = validate();
        if (v) {
            setError(v);
            return;
        }

        setError("");
        submitRef.current = true;
        setIsSubmitting(true);

        try {
            const pricing =
                EXPRESS_PRICING[type] ||
                EXPRESS_PRICING.taxi;

            const payload = {
                type,

                subcategory:
                    form.subcategory || null,

                paymentType: "cash",

                // Цена, которую самостоятельно
                // указал заказчик.
                totalPrice:
                    Number(form.totalPrice),

                description:
                    form.description || null,

                recipientPhone: type === "courier" && form.recipientPhone
                    ? `+7${form.recipientPhone}` : null,

                fromAddress:
                form.fromAddress,

                fromLat:
                    Number(form.fromLat),

                fromLng:
                    Number(form.fromLng),

                toAddress:
                form.toAddress,

                toLat:
                    Number(form.toLat),

                toLng:
                    Number(form.toLng),

                distanceKm:
                    Number(
                        routeCalc.distanceKm
                    ),

                estimatedTimeMin:
                    Number.isFinite(
                        Number(
                            routeCalc.durationMin
                        )
                    )
                        ? Number(
                            routeCalc.durationMin
                        )
                        : null,

                /*
                 * Эти данные сервер не должен
                 * принимать как источник истины.
                 * Они нужны как снимок расчёта
                 * клиента для диагностики.
                 */
                clientRecommendedPrice:
                    recommended
                        ?.recommendedPrice ||
                    null,

                clientPricingVersion:
                pricing.version,
            };

            const r = await axiosInstance.post("/express/express-orders", payload);

            if (!r.data?.success) {
                setError(
                    r.data?.message ||
                    "Ошибка при создании заказа"
                );

                submitRef.current = false;
                setIsSubmitting(false);

                return;
            }



            const profileRes = await axiosInstance.get("/auth/profile");
            alert("Заказ успешно создан");
            navigate(`/my-orders/${profileRes.data.id}`);
        } catch (e) {
            console.error(e);
            setError(e.response?.data?.message || "Ошибка при создании заказа");
            setIsSubmitting(false);
            submitRef.current = false;
        }
    };

    const routeStatus = useMemo(() => {
        if (!coordsOk) {
            return "Выберите обе точки";
        }

        if (routeCalc.loading) {
            return "Расчёт маршрута…";
        }

        if (routeCalc.err) {
            return "Маршрут не рассчитан";
        }

        if (recommended) {
            const distance =
                recommended.km.toLocaleString(
                    "ru-RU",
                    {
                        maximumFractionDigits: 2,
                    }
                );

            const duration =
                Number.isFinite(recommended.min) &&
                recommended.min > 0
                    ? ` · ${Math.round(recommended.min)} мин`
                    : "";

            return `${distance} км${duration}`;
        }

        return "Маршрут готов";

    }, [
        coordsOk,
        routeCalc.loading,
        routeCalc.err,
        recommended,
    ]);

    const renderSavedAddresses = (kind) => {
        const validSaved =
            saved.filter((item) =>
                item.address &&
                validCoordinates(
                    item.lat,
                    item.lng
                )
            );

        return (
            <div className="cc-express-saved">

                {validSaved.slice(0, 3).map((item) => (
                    <button
                        key={item.id}
                        type="button"
                        className="cc-express-chip"
                        aria-label={
                            `${kind === "from" ? "Откуда" : "Куда"}: ` +
                            (item.title || item.address)
                        }
                        title={item.address}
                        onClick={() =>
                            selectAddress(
                                kind,
                                item
                            )
                        }
                    >
                        <Bookmark
                            size={13}
                            aria-hidden="true"
                        />

                        <span>
                        {item.title || item.address}
                    </span>
                    </button>
                ))}

                {validSaved.length > 3 && (
                    <button
                        type="button"
                        className="cc-express-chip"
                        onClick={() =>
                            setSavedPickerFor(kind)
                        }
                    >
                        Ещё {validSaved.length - 3}

                        <ChevronRight
                            size={13}
                            aria-hidden="true"
                        />
                    </button>
                )}

                {savedLoading && (
                    <span className="cc-express-caption">
                    Загрузка адресов…
                </span>
                )}

            </div>
        );
    };

    const swapRoutePoints = () => {
        fromEditedRef.current = true;

        cancelAddressSuggestions("from");
        cancelAddressSuggestions("to");

        setForm((previous) => ({
            ...previous,

            fromAddress:
            previous.toAddress,

            fromLat:
            previous.toLat,

            fromLng:
            previous.toLng,

            toAddress:
            previous.fromAddress,

            toLat:
            previous.fromLat,

            toLng:
            previous.fromLng,
        }));

        setError("");
    };

    return (
        <OrderWizard
            title="Экспресс-заказ"
            steps={wizardSteps}
            step={wizardStep}
            onStepChange={goToWizardStep}
            onNext={nextWizardStep}
            onPublish={createOrder}
            busy={isSubmitting}
            dirty={Boolean(
                (
                    form.fromAddress &&
                    (
                        fromEditedRef.current ||
                        form.fromAddress !==
                        initialFromRef.current?.address
                    )
                ) ||
                form.toAddress ||
                form.totalPrice ||
                form.description ||
                form.recipientPhone ||
                form.subcategory ||
                type !== "taxi"
            )}
            error={error}
            errorClassName="exo-alertText"
            contentClassName={
                "exo-page cc-express-composer exo-page--" +
                platform
            }
            auxiliary={
                savedPickerFor
                    ? {
                        title:
                            savedPickerFor === "from"
                                ? "Откуда"
                                : "Куда",

                        onBack: () =>
                            setSavedPickerFor(null),

                        content: (
                            <div className="cc-express-address-list">
                                {saved
                                    .filter((item) =>
                                        item.address &&
                                        validCoordinates(
                                            item.lat,
                                            item.lng
                                        )
                                    )
                                    .map((item) => (
                                        <button
                                            key={item.id}
                                            type="button"
                                            className="cc-express-address-item"
                                            onClick={() =>
                                                selectAddress(
                                                    savedPickerFor,
                                                    item
                                                )
                                            }
                                        >
                                            <MapPin
                                                size={20}
                                                aria-hidden="true"
                                            />

                                            <span>
                                    <strong>
                                        {item.title || "Адрес"}
                                    </strong>

                                    <small>
                                        {item.address}
                                    </small>
                                </span>

                                            <ChevronRight
                                                size={17}
                                                aria-hidden="true"
                                            />
                                        </button>
                                    ))}
                            </div>
                        ),
                    }
                    : showMapFor
                    ? {
                        title: showMapFor === "from"
                            ? "Выбрать точку A"
                            : "Выбрать точку B",
                        onBack: () => setShowMapFor(null),
                        content: (
                            <YandexMapModal embedded
                isOpen={!!showMapFor}
                onClose={() => setShowMapFor(null)}
                initialLat={showMapFor === "from" ? toNum(form.fromLat) : toNum(form.toLat)}
                initialLng={showMapFor === "from" ? toNum(form.fromLng) : toNum(form.toLng)}
                                            onPick={(picked) => {
                                                if (showMapFor) {
                                                    selectAddress(
                                                        showMapFor,
                                                        picked
                                                    );
                                                }

                                                setShowMapFor(null);
                                            }}
            />
                        ),
                    }
                    : showRouteModal
                        ? {
                            title: "Маршрут A → B",
                            onBack: () => setShowRouteModal(false),
                            content: (
                                <ExpressRouteMapModal embedded
                isOpen={showRouteModal}
                onClose={() => setShowRouteModal(false)}
                type={type}
                pointA={{ address: form.fromAddress, lat: form.fromLat, lng: form.fromLng }}
                pointB={{ address: form.toAddress, lat: form.toLat, lng: form.toLng }}

            />
                            ),
                        }
                        : null
            }
        >
            <OrderWizardStep number={1}>

                <div className="cc-express-step">

                    <div className="cc-express-type-grid">

                        <button
                            type="button"

                            className={
                                "exo-typeBtn cc-express-type" +
                                (
                                    type === "taxi"
                                        ? " isActive"
                                        : ""
                                )
                            }

                            aria-pressed={
                                type === "taxi"
                            }

                            onClick={() => {
                                if (type !== "taxi") {
                                    setType("taxi");
                                    setField(
                                        "subcategory",
                                        ""
                                    );
                                }
                            }}
                        >
                            <CarFront
                                size={32}
                                strokeWidth={1.7}
                                aria-hidden="true"
                            />

                            <strong>
                                Такси
                            </strong>

                            <small>
                                Поездка
                            </small>
                        </button>

                        <button
                            type="button"

                            className={
                                "exo-typeBtn cc-express-type" +
                                (
                                    type === "courier"
                                        ? " isActive"
                                        : ""
                                )
                            }

                            aria-pressed={
                                type === "courier"
                            }

                            onClick={() => {
                                if (type !== "courier") {
                                    setType("courier");
                                    setField(
                                        "subcategory",
                                        ""
                                    );
                                }
                            }}
                        >
                            <Package
                                size={32}
                                strokeWidth={1.7}
                                aria-hidden="true"
                            />

                            <strong>
                                Курьер
                            </strong>

                            <small>
                                Доставка
                            </small>
                        </button>

                    </div>

                    <div className="cc-express-options">

                        <div className="cc-express-caption">
                            {
                                type === "taxi"
                                    ? "Что перевозим?"
                                    : "Что доставляем?"
                            }

                            <span>
                    Необязательно
                </span>
                        </div>

                        <div className="cc-express-chips">

                            {subcategoryOptions[type].map(
                                (option) => {
                                    const selected =
                                        form.subcategory ===
                                        option.label;

                                    const OptionIcon =
                                        option.icon;

                                    const shortLabels = {
                                        "Перевозка пассажиров":
                                            "Пассажиры",

                                        "Перевозка детей":
                                            "Дети",

                                        "Перевозка животных":
                                            "Животные",

                                        "Между городами":
                                            "Межгород",

                                        "Еда/продукты":
                                            "Еда / продукты",
                                    };

                                    return (
                                        <button
                                            key={option.label}
                                            type="button"

                                            className={
                                                "cc-express-chip exo-chip" +
                                                (
                                                    selected
                                                        ? " selected"
                                                        : ""
                                                )
                                            }

                                            aria-pressed={
                                                selected
                                            }

                                            aria-label={
                                                option.label
                                            }

                                            onClick={() =>
                                                setField(
                                                    "subcategory",

                                                    selected
                                                        ? ""
                                                        : option.label
                                                )
                                            }
                                        >
                                            <OptionIcon
                                                size={16}
                                                strokeWidth={1.8}
                                                aria-hidden="true"
                                            />

                                            <span>
                                    {
                                        shortLabels[
                                            option.label
                                            ] ||
                                        option.label
                                    }
                                </span>

                                        </button>
                                    );
                                }
                            )}

                        </div>

                    </div>

                </div>

            </OrderWizardStep>

            <OrderWizardStep number={2}>

                <div className="cc-express-step">

                    <div className="cc-express-route">

                        <div className="cc-express-point">

                            <div className="cc-express-point__header">

                                <label htmlFor="express-from">
                        <span className="cc-express-point__letter">
                            А
                        </span>

                                    Откуда
                                </label>

                                <div className="cc-express-point__tools">

                                    <button
                                        type="button"
                                        className="cc-express-small-button"
                                        onClick={detectGpsForFrom}
                                        aria-label="Определить местоположение GPS"
                                    >
                                        <Navigation size={16} />

                                        GPS
                                    </button>

                                    <button
                                        type="button"
                                        className="cc-express-small-button"
                                        onClick={() =>
                                            setShowMapFor("from")
                                        }
                                        aria-label="Выбрать точку А на карте"
                                    >
                                        <MapPin size={16} />

                                        Карта
                                    </button>

                                </div>

                            </div>

                            <input
                                className="exo-control"
                                id="express-from"

                                value={
                                    validCoordinates(
                                        form.fromLat,
                                        form.fromLng
                                    )
                                        ? compactExpressAddress(
                                            form.fromAddress
                                        )
                                        : form.fromAddress
                                }

                                onChange={(event) =>
                                    onAddressInput(
                                        "from",
                                        event.target.value
                                    )
                                }

                                placeholder="Откуда — адрес точки A"
                            />

                            {addrSug.from.length > 0 && (
                                <ul className="suggestions">
                                    {addrSug.from.map(
                                        (suggestion, index) => (
                                            <li key={`${suggestion.label}-${index}`}>
                                                <button
                                                    type="button"
                                                    onClick={() =>
                                                        onPickSuggest(
                                                            "from",
                                                            suggestion
                                                        )
                                                    }
                                                >
                                                    {suggestion.label}
                                                </button>
                                            </li>
                                        )
                                    )}
                                </ul>
                            )}

                            {profileLocation && (
                                <button
                                    type="button"
                                    className="cc-express-profile-address"
                                    onClick={() =>
                                        selectAddress(
                                            "from",
                                            profileLocation
                                        )
                                    }
                                >
                                    <Navigation
                                        size={13}
                                        aria-hidden="true"
                                    />

                                    {
                                        form.fromAddress ===
                                        profileLocation.address
                                            ? "Местоположение из профиля"
                                            : "Использовать адрес из профиля"
                                    }
                                </button>
                            )}

                            {renderSavedAddresses("from")}

                        </div>

                        <div className="cc-express-swap-row">

                            <div />

                            <button
                                type="button"
                                className="cc-express-swap"
                                aria-label="Поменять точки А и Б местами"
                                onClick={swapRoutePoints}
                                disabled={
                                    !form.fromAddress ||
                                    !form.toAddress
                                }
                            >
                                <ArrowDownUp size={17} />
                            </button>

                        </div>

                        <div className="cc-express-point">

                            <div className="cc-express-point__header">

                                <label htmlFor="express-to">
                        <span className="cc-express-point__letter cc-express-point__letter--to">
                            Б
                        </span>

                                    Куда
                                </label>

                                <div className="cc-express-point__tools">

                                    <button
                                        type="button"
                                        className="cc-express-small-button"
                                        onClick={() =>
                                            setShowMapFor("to")
                                        }
                                        aria-label="Выбрать точку Б на карте"
                                    >
                                        <MapPin size={16} />

                                        Карта
                                    </button>

                                </div>

                            </div>

                            <input
                                className="exo-control"
                                id="express-to"

                                value={
                                    validCoordinates(
                                        form.toLat,
                                        form.toLng
                                    )
                                        ? compactExpressAddress(
                                            form.toAddress
                                        )
                                        : form.toAddress
                                }

                                onChange={(event) =>
                                    onAddressInput(
                                        "to",
                                        event.target.value
                                    )
                                }

                                placeholder="Куда — адрес точки B"
                            />

                            {addrSug.to.length > 0 && (
                                <ul className="suggestions">
                                    {addrSug.to.map(
                                        (suggestion, index) => (
                                            <li key={`${suggestion.label}-${index}`}>
                                                <button
                                                    type="button"
                                                    onClick={() =>
                                                        onPickSuggest(
                                                            "to",
                                                            suggestion
                                                        )
                                                    }
                                                >
                                                    {suggestion.label}
                                                </button>
                                            </li>
                                        )
                                    )}
                                </ul>
                            )}

                            {renderSavedAddresses("to")}

                        </div>

                    </div>

                    <div className="exo-note cc-express-route-info">

                        <div className="cc-express-route-info__status">

                            <Route
                                size={19}
                                strokeWidth={1.8}
                                aria-hidden="true"
                            />

                            <span>
                    {routeStatus}
                </span>

                        </div>

                        <button
                            type="button"
                            className="cc-express-small-button"
                            onClick={() =>
                                setShowRouteModal(true)
                            }
                            disabled={!coordsOk}
                            aria-label="Показать маршрут"
                        >
                            Маршрут

                            <ChevronRight size={14} />
                        </button>

                    </div>

                </div>

            </OrderWizardStep>

            <OrderWizardStep number={3}>

                <div className="cc-express-step">

                    <div className="cc-express-price">

                        <label htmlFor="express-price">
                            Ваша цена
                        </label>

                        <div className="cc-express-price__input">

                            <input
                                id="express-price"

                                type="number"
                                inputMode="numeric"

                                min="1"
                                max="300000"
                                step="1"

                                placeholder="0"

                                value={form.totalPrice}

                                onChange={(event) => {
                                    const value =
                                        event.target.value;

                                    if (value === "") {
                                        setField(
                                            "totalPrice",
                                            ""
                                        );

                                        return;
                                    }

                                    const number =
                                        Number(value);

                                    if (
                                        !Number.isFinite(number) ||
                                        number < 0
                                    ) {
                                        return;
                                    }

                                    setField(
                                        "totalPrice",

                                        number > 300000
                                            ? "300000"
                                            : value
                                    );
                                }}
                            />

                            <span>
                    ₽
                </span>

                        </div>

                    </div>

                    {recommended?.recommendedPrice && (
                        <button
                            type="button"
                            className="cc-express-recommended"
                            onClick={applyRecommended}
                            aria-label="Установить рекомендуемую цену"
                        >
                <span>
                    Рекомендуемая цена
                </span>

                            <strong>
                                {
                                    recommended.recommendedPrice
                                        .toLocaleString("ru-RU")
                                } ₽
                            </strong>

                            <ChevronRight size={17} />
                        </button>
                    )}

                    {priceDifference?.type === "low" && (
                        <div className="cc-express-price-warning">
                            Цена значительно ниже рекомендуемой.
                            Исполнители могут не принять заказ.
                        </div>
                    )}

                    {type === "courier" && (
                        <div className="cc-express-recipient">
                            <label htmlFor="express-recipient-phone">
                                Телефон получателя
                            </label>

                            <div className="cc-express-recipient__number">
                                <span className="cc-express-recipient__prefix">+7</span>

                                <InputMask
                                    id="express-recipient-phone"
                                    aria-describedby="express-recipient-phone-hint"
                                    className="exo-control"
                                    type="tel"
                                    inputMode="tel"
                                    autoComplete="off"
                                    mask="999 999-99-99"
                                    maskChar={null}
                                    value={form.recipientPhone}
                                    onChange={event => {
                                        setField(
                                            "recipientPhone",
                                            event.target.value.replace(/\D/g, "")
                                        );
                                        setError("");
                                    }}
                                    onPaste={event => {
                                        let digits = event.clipboardData
                                            .getData("text").replace(/\D/g, "");

                                        if (digits.length === 11 && /^[78]/.test(digits)) {
                                            digits = digits.slice(1);
                                        }

                                        if (digits.length > 10) {
                                            event.preventDefault();
                                            setError(
                                                "Укажите корректный телефон получателя: +7 и 10 цифр"
                                            );
                                        } else if (digits.length === 10) {
                                            event.preventDefault();
                                            setField("recipientPhone", digits);
                                            setError("");
                                        }
                                    }}
                                    placeholder="978 123-45-67"
                                />
                            </div>

                            <small id="express-recipient-phone-hint">
                                Необязательно. Курьер увидит номер после принятия заказа.
                            </small>
                        </div>
                    )}

                    <textarea
                        aria-label="Комментарий к экспресс-заказу"

                        className="exo-control cc-express-comment"

                        value={form.description}

                        onChange={(event) =>
                            setField(
                                "description",
                                event.target.value
                            )
                        }

                        placeholder="Комментарий (домофон, подъезд, позвонить заранее)…"

                        rows={2}
                        maxLength={1000}
                    />

                    <div className="cc-express-payment-info">

                        <Wallet
                            size={20}
                            strokeWidth={1.8}
                            aria-hidden="true"
                        />

                        <span>
                Оплата исполнителю наличными
            </span>

                    </div>

                </div>

            </OrderWizardStep>

            <OrderWizardStep number={4}>

                <div className="cc-express-step">

                    <div className="cc-express-review">

                        <button
                            type="button"
                            className="cc-express-review__row"
                            onClick={() =>
                                goToWizardStep(1)
                            }
                            aria-label="Изменить: Тип заказа"
                        >
                            {type === "taxi"
                                ? <CarFront size={25} />
                                : <Package size={25} />
                            }

                            <span className="cc-express-review__text">

                    <strong>
                        {type === "taxi"
                            ? "Такси"
                            : "Курьер"}
                    </strong>

                                {form.subcategory && (
                                    <small>
                                        {form.subcategory}
                                    </small>
                                )}

                </span>

                            <Pencil size={16} />

                        </button>

                        <button
                            type="button"
                            className="cc-express-review__row"
                            onClick={() =>
                                goToWizardStep(2)
                            }
                            aria-label="Изменить: Маршрут"
                        >
                            <div className="cc-express-review__route">

                                <div>
                        <span className="cc-express-point__letter">
                            А
                        </span>

                                    <span>
                            {
                                form.fromAddress ||
                                "Не указано"
                            }
                        </span>
                                </div>

                                <div>
                        <span className="cc-express-point__letter cc-express-point__letter--to">
                            Б
                        </span>

                                    <span>
                            {
                                form.toAddress ||
                                "Не указано"
                            }
                        </span>
                                </div>

                                <small>
                                    {routeStatus}
                                </small>

                            </div>

                            <Pencil size={16} />

                        </button>

                        <button
                            type="button"
                            className="cc-express-review__row"
                            onClick={() =>
                                goToWizardStep(3)
                            }
                            aria-label="Изменить: Стоимость"
                        >
                <span className="cc-express-review__text">

                    <strong className="cc-express-review__price">
                        {
                            form.totalPrice
                                ? Number(form.totalPrice)
                                    .toLocaleString("ru-RU")
                                : "—"
                        } ₽
                    </strong>

                    <small>
                        Наличными исполнителю
                    </small>

                </span>

                            <Pencil size={16} />

                        </button>

                        {type === "courier" && form.recipientPhone && (
                            <button
                                type="button"
                                className="cc-express-review__row"
                                onClick={() => goToWizardStep(3)}
                                aria-label="Изменить телефон получателя"
                            >
                                <span className="cc-express-review__text">
                                    <small>Телефон получателя</small>
                                    <strong>
                                        {form.recipientPhone.replace(
                                            /^(\d{3})(\d{3})(\d{2})(\d{2})$/,
                                            "+7 ($1) $2-$3-$4"
                                        )}
                                    </strong>
                                </span>
                                <Pencil size={16} />
                            </button>
                        )}

                        {form.description.trim() && (
                            <button
                                type="button"
                                className="cc-express-review__row"
                                onClick={() =>
                                    goToWizardStep(3)
                                }
                                aria-label="Изменить комментарий"
                            >
                    <span className="cc-express-review__text">

                        <small>
                            Комментарий
                        </small>

                        <span className="cc-express-review__comment">
                            {form.description}
                        </span>

                    </span>

                                <Pencil size={16} />

                            </button>
                        )}

                    </div>

                    <div className="cc-express-free">
                        Публикация заказа бесплатная
                    </div>

                </div>

            </OrderWizardStep>
        </OrderWizard>
    );
};

export default CreateExpressOrder;

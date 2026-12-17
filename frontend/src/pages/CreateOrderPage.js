import {
    chooseUnifiedPayment,
} from "../components/chooseUnifiedPayment";

import {
    unifiedPaymentService,
    prepareUnifiedPayment,
} from "../services/unifiedPaymentService";

import { compactExpressAddress } from "../utils/compactExpressAddress";
import { openPromotionPayment } from "../utils/openPromotionPayment";

import {
    getAddressSearchCenter,
    addressSearchRegion,
    sortNearbyAddresses,
} from "../utils/orderAddressSearch";

import React, {useEffect, useMemo, useRef, useState} from "react";
import axios from "axios";
import {getCurrentLocation, getLocationErrorMessage} from "../utils/getCurrentLocation";
import {useNavigate} from "react-router-dom";
import "../styles/CreateOrderPage.css";
import "../styles/CreateOrderPageDark.css";
import { useAuth } from "../utils/authContext";

import {
    readRegularOrderDraft,
    saveRegularOrderDraft,
    clearRegularOrderDraft,
} from "../utils/regularOrderDraft";
import imageCompression from "browser-image-compression";
import PromotionOptions, {PROMOTION_PRICES} from "../components/PromotionOptions";
import YandexMapModal from "../components/YandexMapModal";
import DynamicServiceFields, {isDynamicFieldVisible} from "../components/DynamicServiceFields";
import OrderWizard, {
    OrderWizardStep,
    OrderPhotoPreview,
} from "../components/OrderWizard";
import "../styles/RegularWizardCompact.css";
import {calculateRecommendedPrice} from "../utils/calculateRecommendedPrice";
import { Check, Paperclip, Timer, X, ChevronUp,ShoppingBasket,
    ChevronRight,
    MapPin,
    Wallet,
    Pencil, ChevronDown } from "lucide-react";

const CASH_ONLY_RELEASE = true;
const apiUrl = process.env.REACT_APP_API_URL;

function formatGuaranteeRub(kopecks) {
    return new Intl.NumberFormat("ru-RU", {
        maximumFractionDigits: 2,
    }).format(kopecks / 100) + " ₽";
}

function looksLikeCoordsString(v) {
    if (!v) return false;
    const s = String(v).trim();
    return s.startsWith("Координаты:") || /^\d{1,3}\.\d+,\s*\d{1,3}\.\d+$/.test(s);
}

function isValidOrderCoords(pos) {
    if (!Array.isArray(pos) || pos.length !== 2) return false;

    const lat = Number(pos[0]);
    const lng = Number(pos[1]);

    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;

    // широта/долгота в допустимых пределах
    if (lat < -90 || lat > 90) return false;
    if (lng < -180 || lng > 180) return false;

    // защита от "нулевой точки" 0,0
    if (Math.abs(lat) < 0.000001 && Math.abs(lng) < 0.000001) return false;

    return true;
}

function parseYandexGeocoderSuggestions(data) {
    const members = data?.response?.GeoObjectCollection?.featureMember || [];

    return members
        .map((m) => {
            const g = m?.GeoObject;
            const text = g?.metaDataProperty?.GeocoderMetaData?.text; // ✅ полный адрес
            const pos = g?.Point?.pos; // "lon lat"
            if (!text || !pos) return null;

            const [lon, lat] = pos.split(" ").map(Number);
            if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;

            return {
                label: text,
                address: text,
                lat,
                lon,
            };
        })
        .filter(Boolean);
}

function calculateStraightDistanceKm(
    startLat,
    startLng,
    endLat,
    endLng
) {
    const lat1 = Number(startLat);
    const lng1 = Number(startLng);
    const lat2 = Number(endLat);
    const lng2 = Number(endLng);

    if (
        !Number.isFinite(lat1) ||
        !Number.isFinite(lng1) ||
        !Number.isFinite(lat2) ||
        !Number.isFinite(lng2)
    ) {
        return null;
    }

    const earthRadiusKm = 6371;

    const toRadians = (degrees) =>
        degrees * (Math.PI / 180);

    const deltaLat =
        toRadians(lat2 - lat1);

    const deltaLng =
        toRadians(lng2 - lng1);

    const a =
        Math.sin(deltaLat / 2) ** 2 +
        Math.cos(toRadians(lat1)) *
        Math.cos(toRadians(lat2)) *
        Math.sin(deltaLng / 2) ** 2;

    const c =
        2 *
        Math.atan2(
            Math.sqrt(a),
            Math.sqrt(1 - a)
        );

    return (
        Math.round(
            earthRadiusKm * c * 10
        ) / 10
    );
}

async function geocodeAddressYandex({address, apiKey}) {
    if (!apiKey) throw new Error("No Yandex API key");

    const q = String(address || "").trim();

    if (q.length < 3) {
        return null;
    }

    const url =
        `https://geocode-maps.yandex.ru/1.x/?apikey=${apiKey}` +
        `&geocode=${encodeURIComponent(q)}` +
        `&format=json&results=1&kind=house`;

    const r = await fetch(url);
    const data = await r.json();

    const first =
        data?.response?.GeoObjectCollection?.featureMember?.[0]?.GeoObject;

    const text =
        first?.metaDataProperty?.GeocoderMetaData?.text ||
        first?.name ||
        null;

    const pos = first?.Point?.pos; // "lon lat"

    if (!text || !pos) return null;

    const [lng, lat] = pos.split(" ").map(Number);

    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
        return null;
    }

    return {
        address: text,
        lat,
        lng,
    };
}

// reverse geocode через Yandex Geocoder: geocode=lng,lat
async function reverseGeocodeYandex({lat, lng, apiKey}) {
    if (!apiKey) throw new Error("No Yandex API key");
    const url = `https://geocode-maps.yandex.ru/1.x/?apikey=${apiKey}&geocode=${lng},${lat}&format=json&results=1&kind=house`;
    const r = await fetch(url);
    const data = await r.json();

    const first = data?.response?.GeoObjectCollection?.featureMember?.[0]?.GeoObject;
    const text = first?.metaDataProperty?.GeocoderMetaData?.text || first?.name || null;

    return text;
}

function plusHour(d) {
    const x = new Date(d);
    x.setSeconds(0, 0);
    x.setMinutes(x.getMinutes()); // оставляем как есть
    x.setHours(x.getHours() + 1);
    return x;
}


function compactRegularAddress(address) {
    const original = String(address || "").trim();

    const parts = original
        .split(",")
        .map(part => part.trim())
        .filter(Boolean);

    const streetIndex = parts.findIndex(part =>
        /(?:улица|переулок|проспект|бульвар|шоссе|набережная|проезд|тупик|площадь|тракт|ул\.|пер\.|просп\.|пр-т)/i.test(part)
    );

    // Если есть улица, показываем её и номер дома.
    if (streetIndex >= 0) {
        return parts.slice(streetIndex).join(", ");
    }

    // Если адрес имеет другой формат,
    // сохраняем последние содержательные компоненты.
    const compact = parts.filter(part =>
        !/^(Россия|Российская Федерация|Республика Крым|Крым|\d{6})$/i.test(part)
    );

    return compact.slice(-2).join(", ") || original;
}

function CreateOrderForm({ draftUserId }) {
    const navigate = useNavigate();
    const YM_KEY = process.env.REACT_APP_YANDEX_API_KEY;
    const [initialDraft] = useState(
        () => readRegularOrderDraft(draftUserId)
    );

    const draftPublishedRef =
        useRef(false);

    const draftAddressRef =
        useRef(Boolean(initialDraft?.formData?.address));
    const [formData, setFormData] = useState({
        description:
            initialDraft?.formData?.description || "",

        address:
            initialDraft?.formData?.address || "",

        workTime:
            initialDraft?.formData?.workTime
                ? new Date(
                    initialDraft.formData.workTime
                )
                : null,

        proposedSum:
            initialDraft?.formData?.proposedSum || "",
    });



    const [error, setError] = useState("");
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [images, setImages] = useState([]);
    const [wizardStep, setWizardStep] = useState(Number.isInteger(initialDraft?.wizardStep) &&
        initialDraft.wizardStep >= 1 &&
        initialDraft.wizardStep <= 4
            ? initialDraft.wizardStep
            : 1);

    const [imagesLoading, setImagesLoading] =
        useState(false);

    const submitRef = useRef(false);
    const imageUploadRef = useRef(false);

    const wizardSteps = [
        "Задача",
        "Где и когда",
        "Стоимость",
        "Публикация",
    ];
    const [markerPosition, setMarkerPosition] = useState(isValidOrderCoords(initialDraft?.markerPosition)
            ? initialDraft.markerPosition
            : null); // [lat, lng]
    const [addressSuggestions, setAddressSuggestions] = useState([]); // [{label,address,lat,lon}]    const [images, setImages] = useState([]);

    const [serviceQuery, setServiceQuery] = useState(initialDraft?.serviceQuery || initialDraft?.formData?.description || "");
    const [serviceSuggestions, setServiceSuggestions] = useState([]);
    const [serviceSearchOpen, setServiceSearchOpen] = useState(false);
    const [serviceSearching, setServiceSearching] = useState(false);

    const [selectedCategory, setSelectedCategory] = useState(initialDraft?.selectedCategory || "");
    const [selectedSubcategory, setSelectedSubcategory] = useState(initialDraft?.selectedSubcategory || "");
    const [selectedService, setSelectedService] = useState(initialDraft?.selectedService || null);

    const serviceSearchTimerRef = useRef(null);
    const serviceSearchAbortRef = useRef(null);
    const serviceSearchBoxRef = useRef(null);

    const [materialsRequired, setMaterialsRequired] = useState(Boolean(initialDraft?.materialsRequired));

    const [extraScreen, setExtraScreen] =
        useState(null);

    const [serviceDetails, setServiceDetails] = useState(initialDraft?.serviceDetails || {});

    const [helpersDraft, setHelpersDraft] = useState(null);

    const serviceFields =
        selectedService?.formConfig?.fields || [];

    const helpersSupported =
        Number(selectedService?.categoryId) === 3 &&
        serviceFields.some(
            field => field.key === "helpersRequired"
        );

    const helperFieldKeys = [
        "floorFrom",
        "floorTo",
        "hasElevatorFrom",
        "hasElevatorTo",
        "helpersCount",
        "helperHours",
    ];

    const helperFields = serviceFields.filter(
        field => helperFieldKeys.includes(field.key)
    );

    const destinationField = serviceFields.find(
        field => field.key === "destinationAddress"
    );

    const openHelpersSettings = () => {
        setHelpersDraft({
            ...serviceDetails,

            helpersRequired: true,

            helpersCount:
                Math.max(
                    1,
                    Number(serviceDetails.helpersCount) || 2
                ),

            floorFrom:
                serviceDetails.floorFrom ?? 1,

            floorTo:
                serviceDetails.floorTo ?? 1,

            hasElevatorFrom:
                serviceDetails.hasElevatorFrom === true,

            hasElevatorTo:
                serviceDetails.hasElevatorTo === true,

            helperHours:
                Number(serviceDetails.helperHours) || 1,
        });

        setExtraScreen("helpers");
    };

    const disableHelpers = () => {
        const field = serviceFields.find(
            item => item.key === "helpersRequired"
        );

        setServiceDetails(previous => ({
            ...previous,
            ...(field?.onFalseSet || {}),
            helpersRequired: false,
        }));
    };

    const cancelHelpersSettings = () => {
        setHelpersDraft(null);
        setExtraScreen(null);
    };

    const confirmHelpersSettings = () => {
        if (!helpersDraft) return;

        const values = {
            helpersRequired: true,
        };

        helperFields.forEach(field => {
            if (helpersDraft[field.key] !== undefined) {
                values[field.key] = helpersDraft[field.key];
            }
        });

        setServiceDetails(previous => ({
            ...previous,
            ...values,
        }));

        cancelHelpersSettings();
    };


    const [addressOpen, setAddressOpen] = useState(false);
    const [timeOpen, setTimeOpen] = useState(initialDraft?.isAsap === false);

    const [promotion, setPromotion] = useState({highlight: false, recommended: false, push: false});

    const [paymentType, setPaymentType] =
        useState("cash");

    const [
        guaranteeEligibility,
        setGuaranteeEligibility,
    ] = useState({
        verified: false,
        available: false,
        operational: false,
    });

    const [
        guaranteePreview,
        setGuaranteePreview,
    ] = useState(null);

    const [
        guaranteePreviewLoading,
        setGuaranteePreviewLoading,
    ] = useState(false);

    const guaranteePreviewKopecks = useMemo(() => {
        const amount = Number(formData.proposedSum);

        if (
            !Number.isFinite(amount) ||
            amount <= 0 ||
            amount > 300000
        ) {
            return null;
        }

        return Math.round(amount * 100);
    }, [formData.proposedSum]);

    // Пока банк не подключён, гарантию можно
// выбирать только для предпросмотра в разработке.
    const guaranteeChoiceEnabled =
        process.env.NODE_ENV === "development" ||
        guaranteeEligibility.available === true;

// Защита от отображения устаревшего расчёта,
// если пользователь изменил сумму заказа.
    const selectedGuaranteeQuote =
        paymentType === "guarantee" &&
        guaranteePreview?.previewOnly === true &&
        guaranteePreview?.quote?.workPriceKopecks ===
        guaranteePreviewKopecks
            ? guaranteePreview.quote
            : null;

    // address
    const [profile, setProfile] = useState(null);
    const [addressMode, setAddressMode] = useState(initialDraft?.formData?.address ? "custom" : "profile"); // profile | custom
    const [showMapModal, setShowMapModal] = useState(false);
    const [addrResolving, setAddrResolving] = useState(false);
    const [addrResolveError, setAddrResolveError] = useState(null);
    const suggestTimerRef = React.useRef(null);
    const suggestAbortRef = React.useRef(null);

    // ✅ тумблер: ON = срочно
    const [isAsap, setIsAsap] = useState(initialDraft?.isAsap !== false);


    const simplifiedRepair =
        Number(selectedService?.categoryId) === 4;

    const recommendedPrice = useMemo(() => {
        return calculateRecommendedPrice({
            pricingConfig: selectedService?.pricingConfig,
            serviceDetails: {
                ...(simplifiedRepair ? {} : serviceDetails),
                simplifiedRepair,
                materialsRequired,
            },
        });
    }, [
        selectedService?.pricingConfig,
        serviceDetails,
        simplifiedRepair,
        materialsRequired,
    ]);

    const isCargoCategory =
        Number(
            selectedService?.categoryId
        ) === 3;

    const isHourlyCargo =
        isCargoCategory &&
        selectedService?.pricingConfig
            ?.pricingModel === "hourly";

    const isIntercityCargo =
        isCargoCategory &&
        selectedService?.pricingConfig
            ?.pricingModel === "distance";

    const isWasteRemoval =
        Number(
            selectedService?.subcategoryId
        ) === 41;

    useEffect(() => {
        if (!error) {
            return;
        }

        const timer = setTimeout(() => {
            setError("");
        }, 6000);

        return () => {
            clearTimeout(timer);
        };
    }, [error]);

    useEffect(() => {
        setServiceDetails((previous) => {
            const current =
                previous || {};

            if (!recommendedPrice) {
                if (
                    current.recommendedPrice ===
                    undefined &&
                    current.recommendedPriceMin ===
                    undefined &&
                    current.recommendedPriceMax ===
                    undefined &&
                    current.pricingCalculator ===
                    undefined
                ) {
                    return current;
                }

                const next = {
                    ...current,
                };

                delete next.recommendedPrice;
                delete next.recommendedPriceMin;
                delete next.recommendedPriceMax;

                delete next.pricingCalculator;
                delete next.pricingModel;

                delete next.pricingBilledHours;
                delete next.pricingMinimumHours;

                delete next.pricingFirstHourPrice;
                delete next.pricingNextHourPrice;

                delete next.pricingCalloutPrice;
                delete next.pricingVehicleHourlyRate;
                delete next.pricingHelperHourlyRate;

                return next;
            }

            if (
                current.recommendedPrice ===
                recommendedPrice.recommendedPrice &&
                current.recommendedPriceMin ===
                recommendedPrice.minPrice &&
                current.recommendedPriceMax ===
                recommendedPrice.maxPrice &&
                current.pricingCalculator ===
                recommendedPrice.calculator
            ) {
                return current;
            }

            return {
                ...current,

                recommendedPrice:
                recommendedPrice.recommendedPrice,

                recommendedPriceMin:
                recommendedPrice.minPrice,

                recommendedPriceMax:
                recommendedPrice.maxPrice,

                pricingCalculator:
                recommendedPrice.calculator,

                pricingModel:
                recommendedPrice.pricingModel,

                pricingBilledHours:
                recommendedPrice.billedHours,

                pricingMinimumHours:
                recommendedPrice.minimumHours,

                pricingFirstHourPrice:
                recommendedPrice.firstHourPrice,

                pricingNextHourPrice:
                recommendedPrice.nextHourPrice,

                pricingCalloutPrice:
                recommendedPrice.calloutPrice,

                pricingVehicleHourlyRate:
                recommendedPrice.vehicleHourlyRate,

                pricingHelperHourlyRate:
                recommendedPrice.helperHourlyRate,
            };
        });

    }, [recommendedPrice]);


    const startLatitude = markerPosition?.[0];
    const startLongitude = markerPosition?.[1];

    const destinationLatitude =
        serviceDetails?.destinationCoordinates?.lat;

    const destinationLongitude =
        serviceDetails?.destinationCoordinates?.lng;


    useEffect(() => {

        const hasStart = isValidOrderCoords(
            [startLatitude, startLongitude]
        );

        const destinationLat = Number(destinationLatitude);
        const destinationLng = Number(destinationLongitude);


        const hasDestination =
            Number.isFinite(destinationLat) &&
            Number.isFinite(destinationLng);

        if (!hasStart || !hasDestination) {
            setServiceDetails((previous) => {
                if (
                    previous?.straightDistanceKm ===
                    undefined &&
                    previous?.estimatedRoadDistanceKm ===
                    undefined &&
                    previous?.distanceKm === undefined &&
                    previous?.distanceType === undefined
                ) {
                    return previous;
                }

                const next = {
                    ...(previous || {}),
                };

                delete next.straightDistanceKm;
                delete next.estimatedRoadDistanceKm;
                delete next.distanceKm;
                delete next.distanceType;
                delete next.distanceCoefficient;

                // Удаляем старые данные платного маршрута,
                // если они остались в состоянии.
                delete next.distanceMeters;
                delete next.durationMinutes;
                delete next.durationSeconds;
                delete next.routeMode;
                delete next.routeTrafficType;
                delete next.routeHasTolls;
                delete next.routeCalculatedAt;

                delete next.pricingModel;
                delete next.pricingBilledHours;
                delete next.pricingMinimumHours;
                delete next.pricingFirstHourPrice;
                delete next.pricingNextHourPrice;
                delete next.pricingCalloutPrice;
                delete next.pricingVehicleHourlyRate;
                delete next.pricingHelperHourlyRate;

                return next;
            });

            return;
        }

        const straightDistanceKm =
            calculateStraightDistanceKm(
                startLatitude,
                startLongitude,
                destinationLat,
                destinationLng
            );

        if (straightDistanceKm === null) {
            return;
        }

        const distanceCoefficient = 1.35;

        const estimatedRoadDistanceKm =
            Math.round(
                straightDistanceKm *
                distanceCoefficient *
                10
            ) / 10;

        setServiceDetails((previous) => {
            if (
                previous?.straightDistanceKm ===
                straightDistanceKm &&
                previous?.estimatedRoadDistanceKm ===
                estimatedRoadDistanceKm &&
                previous?.distanceType ===
                "estimated_from_coordinates"
            ) {
                return previous;
            }

            const next = {
                ...(previous || {}),

                straightDistanceKm,
                estimatedRoadDistanceKm,

                /*
                 * distanceKm оставляем как общее поле,
                 * чтобы будущая формула цены брала его
                 * независимо от способа расчёта.
                 */
                distanceKm:
                estimatedRoadDistanceKm,

                distanceCoefficient,

                distanceType:
                    "estimated_from_coordinates",
            };

            delete next.distanceMeters;
            delete next.durationMinutes;
            delete next.durationSeconds;
            delete next.routeMode;
            delete next.routeTrafficType;
            delete next.routeHasTolls;
            delete next.routeCalculatedAt;

            return next;
        });

    }, [
        startLatitude,
        startLongitude,
        destinationLatitude,
        destinationLongitude,
    ]);


    const validateServiceDetails = () => {
        if (simplifiedRepair) {
            return null;
        }

        const fields = Array.isArray(
            selectedService?.formConfig?.fields
        )
            ? selectedService.formConfig.fields
            : [];

        for (const field of fields) {
            const isVisible =
                isDynamicFieldVisible(
                    field,
                    serviceDetails
                );

            /*
             * Скрытые условные поля не валидируем.
             */
            if (!isVisible) {
                continue;
            }

            const value =
                serviceDetails?.[field.key];

            if (field.required) {
                const isEmpty =
                    value === undefined ||
                    value === null ||
                    String(value).trim() === "";

                if (isEmpty) {
                    return `Заполните поле «${field.label}»`;
                }
            }

            if (
                field.type === "address" &&
                value &&
                field.required
            ) {
                const coordinatesKey =
                    field.coordinatesKey ||
                    `${field.key}Coordinates`;

                const coordinates =
                    serviceDetails?.[coordinatesKey];

                const lat = Number(coordinates?.lat);
                const lng = Number(coordinates?.lng);

                if (
                    !Number.isFinite(lat) ||
                    !Number.isFinite(lng)
                ) {
                    return `Выберите точный адрес в поле «${field.label}» из подсказки`;
                }
            }

            if (
                field.type === "number" &&
                value !== "" &&
                value !== undefined &&
                value !== null
            ) {
                const numberValue = Number(value);

                if (!Number.isFinite(numberValue)) {
                    return `В поле «${field.label}» должно быть число`;
                }

                if (
                    field.min !== undefined &&
                    numberValue < Number(field.min)
                ) {
                    return `Минимальное значение поля «${field.label}» — ${field.min}`;
                }

                if (
                    field.max !== undefined &&
                    numberValue > Number(field.max)
                ) {
                    return `Максимальное значение поля «${field.label}» — ${field.max}`;
                }
            }
        }

        return null;
    };

    const promotionTotal = useMemo(() => {
        const safePromotion = {
            highlight: !!promotion?.highlight,
            recommended: !!promotion?.recommended,
            push: !!promotion?.push,
        };

        return Object.entries(safePromotion).reduce((sum, [key, enabled]) => {
            return enabled ? sum + (PROMOTION_PRICES[key] || 0) : sum;
        }, 0);
    }, [promotion]);

    useEffect(() => {
        const token = localStorage.getItem("authToken");
        if (!token) {
            alert("Вы не авторизованы! Пожалуйста, войдите в систему.");
            navigate("/login");
        }
    }, [navigate]);

    // default workTime (asap)
    useEffect(() => {
        setIsAsap(true);
        setTimeOpen(false);

        setFormData((prev) => ({
            ...prev,
            workTime: null,
        }));
    }, []);


    useEffect(() => {
        let cancelled = false;

        const checkGuarantee = async () => {
            const token =
                localStorage.getItem("authToken");

            if (!token) return;

            try {
                const response = await axios.get(
                    `${apiUrl}/api/payments/guarantee/capabilities`,
                    {
                        headers: {
                            Authorization: `Bearer ${token}`,
                        },
                    }
                );

                if (!cancelled) {
                    setGuaranteeEligibility(
                        response.data
                    );
                }

            } catch (error) {
                if (!cancelled) {
                    setGuaranteeEligibility({
                        verified: false,
                        available: false,
                        operational: false,
                    });
                }
            }
        };

        if (!CASH_ONLY_RELEASE) checkGuarantee();

        return () => {
            cancelled = true;
        };
    }, []);

    useEffect(() => {
        if (
            process.env.NODE_ENV !== "development" ||
            paymentType !== "guarantee" ||
            guaranteePreviewKopecks === null
        ) {
            setGuaranteePreview(null);
            setGuaranteePreviewLoading(false);
            return;
        }

        const token = localStorage.getItem("authToken");

        if (!token) {
            setGuaranteePreview(null);
            setGuaranteePreviewLoading(false);
            return;
        }

        let active = true;

        setGuaranteePreview(null);
        setGuaranteePreviewLoading(true);

        const timer = setTimeout(async () => {
            try {
                const { data } = await axios.get(
                    `${apiUrl}/api/payments/guarantee/quote`,
                    {
                        params: {
                            workPriceKopecks:
                            guaranteePreviewKopecks,
                        },
                        headers: {
                            Authorization: `Bearer ${token}`,
                        },
                    }
                );

                if (active && data.previewOnly === true) {
                    setGuaranteePreview(data);
                }

            } catch {
                if (active) {
                    setGuaranteePreview(null);
                }

            } finally {
                if (active) {
                    setGuaranteePreviewLoading(false);
                }
            }
        }, 350);

        return () => {
            active = false;
            clearTimeout(timer);
        };
    }, [guaranteePreviewKopecks, paymentType]);

    useEffect(() => {
        if (draftPublishedRef.current) {
            return;
        }

        const hasContent = Boolean(
            formData.description.trim() ||
            serviceQuery.trim() ||
            selectedService ||
            formData.proposedSum ||
            materialsRequired
        );

        if (!hasContent) {
            clearRegularOrderDraft(
                draftUserId
            );

            return;
        }

        saveRegularOrderDraft(
            draftUserId,
            {
                formData,

                serviceQuery,

                selectedCategory,

                selectedSubcategory,

                selectedService,

                serviceDetails,

                markerPosition,

                materialsRequired,

                isAsap,

                wizardStep,
            }
        );

    }, [
        draftUserId,
        formData,
        serviceQuery,
        selectedCategory,
        selectedSubcategory,
        selectedService,
        serviceDetails,
        markerPosition,
        materialsRequired,
        isAsap,
        wizardStep,
    ]);

    // preload location
    useEffect(() => {
        const token = localStorage.getItem("authToken");
        if (!token) return;

        (async () => {
            try {
                const res = await axios.get(`${apiUrl}/api/auth/location/me`, {
                    headers: {Authorization: `Bearer ${token}`},
                });

                const loc = res.data?.location;
                if (!loc) return;

                setProfile(loc);
                if (draftAddressRef.current) {
                    return;
                }
                const lat = Number(loc.locationLat);
                const lng = Number(loc.locationLng);
                const hasCoords = Number.isFinite(lat) && Number.isFinite(lng);

                if (loc.locationAddress && !looksLikeCoordsString(loc.locationAddress)) {
                    setFormData((p) => ({...p, address: loc.locationAddress}));

                    if (hasCoords) {
                        setMarkerPosition([lat, lng]);
                        return;
                    }

                    setAddrResolving(true);
                    setAddrResolveError(null);

                    const resolved = await geocodeAddressYandex({
                        address: loc.locationAddress,
                        apiKey: YM_KEY,
                    });

                    if (draftAddressRef.current) return;

                    if (resolved) {
                        setFormData((p) => ({...p, address: resolved.address}));
                        setMarkerPosition([resolved.lat, resolved.lng]);
                        setAddrResolving(false);
                        return;
                    }

                    setAddrResolving(false);
                    setAddrResolveError("Адрес из профиля найден, но координаты не определены. Выберите адрес из подсказки, GPS или на карте.");
                    return;
                }

                if (hasCoords) {
                    setMarkerPosition([lat, lng]);
                    setAddrResolving(true);
                    setAddrResolveError(null);

                    const addr = await reverseGeocodeYandex({lat, lng, apiKey: YM_KEY});
                    if (draftAddressRef.current) return;
                    if (addr) setFormData((p) => ({...p, address: addr}));
                    else setAddrResolveError("Не удалось распознать адрес. Введите вручную или выберите на карте.");

                    setAddrResolving(false);
                    return;
                }

                setAddrResolveError("В профиле нет адреса. Укажите вручную или выберите на карте.");
            } catch (e) {
                console.error("location preload error:", e);
                setAddrResolveError("Не удалось загрузить местоположение из профиля.");
            } finally {
                setAddrResolving(false);
            }
        })();
    }, [YM_KEY]);

    const handleImageChange = async (event) => {
        const files = Array.from(
            event.target.files || []
        );

        event.target.value = "";

        if (
            !files.length ||
            imageUploadRef.current
        ) {
            return;
        }

        imageUploadRef.current = true;
        setImagesLoading(true);

        const compressed = [];

        try {
            for (const file of files) {
                if (
                    !file.type.startsWith("image/")
                ) {
                    setError(
                        "Можно прикладывать только изображения"
                    );

                    continue;
                }

                try {
                    const compressedFile =
                        await imageCompression(
                            file,
                            {
                                maxSizeMB: 0.5,
                                maxWidthOrHeight: 1024,

                                useWebWorker:
                                    process.env.REACT_APP_E2E_TEST !== "1",
                            }
                        );

                    compressed.push(
                        compressedFile
                    );

                } catch (error) {
                    console.error(
                        "Ошибка сжатия изображения:",
                        error
                    );

                    setError(
                        "Не удалось обработать одну из фотографий"
                    );
                }
            }

            setImages((previous) => [
                ...previous,
                ...compressed,
            ]);

        } finally {
            imageUploadRef.current = false;
            setImagesLoading(false);
        }
    };

    const clearSelectedService = () => {
        setSelectedService(null);
        setSelectedCategory("");
        setSelectedSubcategory("");
        setServiceDetails({});
    };

    const clearServiceSearchTimer = () => {
        if (serviceSearchTimerRef.current) {
            clearTimeout(serviceSearchTimerRef.current);
            serviceSearchTimerRef.current = null;
        }
    };

    const abortServiceSearch = () => {
        if (serviceSearchAbortRef.current) {
            serviceSearchAbortRef.current.abort();
            serviceSearchAbortRef.current = null;
        }
    };

    const handleServiceQueryChange = (event) => {
        const value = event.target.value;

        setServiceQuery(value);
        setFormData((previous) => ({
            ...previous,
            description: value,
        }));
        setError("");

        /*
         * Если пользователь изменил текст после выбора подсказки,
         * прежние categoryId/subcategoryId больше не считаются выбранными.
         */
        if (selectedService) {
            clearSelectedService();
        }

        clearServiceSearchTimer();
        abortServiceSearch();

        const query = value.trim();

        if (query.length < 2) {
            setServiceSuggestions([]);
            setServiceSearchOpen(false);
            setServiceSearching(false);
            return;
        }

        setServiceSearchOpen(true);
        setServiceSearching(true);

        serviceSearchTimerRef.current = setTimeout(async () => {
            const controller = new AbortController();
            serviceSearchAbortRef.current = controller;

            try {
                const response = await axios.get(
                    `${apiUrl}/api/category/search`,
                    {
                        params: {
                            q: query,
                        },
                        signal: controller.signal,
                    }
                );

                const results = Array.isArray(response.data?.results)
                    ? response.data.results
                    : [];

                /*
                 * Дополнительная клиентская защита:
                 * Такси и Курьер не должны отображаться в этой форме,
                 * даже если backend случайно их вернёт.
                 */
                const safeResults = results.filter((item) => {
                    const categoryName = String(item?.categoryName || "")
                        .trim()
                        .toLowerCase();

                    return !["такси", "курьер"].includes(categoryName);
                });

                setServiceSuggestions(safeResults);
                setServiceSearchOpen(true);
            } catch (searchError) {
                if (
                    searchError?.name === "CanceledError" ||
                    searchError?.name === "AbortError" ||
                    searchError?.code === "ERR_CANCELED"
                ) {
                    return;
                }

                console.error("Ошибка поиска услуги:", searchError);
                setServiceSuggestions([]);
                setServiceSearchOpen(true);
            } finally {
                if (serviceSearchAbortRef.current === controller) {
                    serviceSearchAbortRef.current = null;
                    setServiceSearching(false);
                }
            }
        }, 300);
    };

    const handleServiceSelect = (option) => {
        if (!option?.categoryId) return;

        if (
            document.activeElement?.id ===
            "order-service-search"
        ) {
            document.activeElement.blur();
        }

        const categoryId = Number(option.categoryId);
        const subcategoryId = option.subcategoryId
            ? Number(option.subcategoryId)
            : null;

        if (!Number.isFinite(categoryId) || categoryId <= 0) {
            return;
        }

        setServiceDetails({});

        setSelectedCategory(String(categoryId));

        setSelectedSubcategory(
            Number.isFinite(subcategoryId) && subcategoryId > 0
                ? String(subcategoryId)
                : ""
        );

        setSelectedService({
            type: option.type,

            categoryId,
            categoryName: option.categoryName,

            subcategoryId:
                Number.isFinite(subcategoryId) &&
                subcategoryId > 0
                    ? subcategoryId
                    : null,

            subcategoryName:
                option.subcategoryName || null,

            subcategoryCode:
                option.subcategoryCode || null,

            formConfig:
                option.formConfig || null,

            pricingConfig:
                option.pricingConfig || null,

            label: option.label,
            matchedPhrase:
                option.matchedPhrase || null,

            price: option.price ?? null,
        });

        clearServiceSearchTimer();
        abortServiceSearch();

        setFormData((previous) => ({
            ...previous,

            description:
                previous.description.trim()
                    ? previous.description
                    : serviceQuery.trim(),
        }));

        setServiceSuggestions([]);
        setServiceSearchOpen(false);
        setServiceSearching(false);
        setError("");
    };

    const handleServiceClear = () => {
        clearServiceSearchTimer();
        abortServiceSearch();

        setServiceQuery("");
        setFormData((previous) => ({
            ...previous,
            description: "",
        }));
        setServiceSuggestions([]);
        setServiceSearchOpen(false);
        setServiceSearching(false);

        clearSelectedService();
    };

    useEffect(() => {
        return () => {
            if (serviceSearchTimerRef.current) {
                clearTimeout(serviceSearchTimerRef.current);
            }

            if (serviceSearchAbortRef.current) {
                serviceSearchAbortRef.current.abort();
            }
        };
    }, []);

    useEffect(() => {
        const handleOutsideClick = (event) => {
            if (
                serviceSearchBoxRef.current &&
                !serviceSearchBoxRef.current.contains(event.target)
            ) {
                setServiceSearchOpen(false);
            }
        };

        document.addEventListener("mousedown", handleOutsideClick);

        return () => {
            document.removeEventListener("mousedown", handleOutsideClick);
        };
    }, []);


    const handleAddressChange = (e) => {
        const searchCenter = getAddressSearchCenter(
            {
                lat: profile?.locationLat,
                lng: profile?.locationLng,
            },
            markerPosition
        );

        const address = e.target.value;
        draftAddressRef.current = true;
        setFormData((p) => ({...p, address}));
        setAddressMode("custom");

        // Пользователь начал менять адрес вручную — старые координаты больше нельзя считать точными
        setMarkerPosition(null);

        // чистим если мало символов
        const q = address.trim();
        if (q.length < 3) {
            setAddressSuggestions([]);
            return;
        }

        // debounce
        if (suggestTimerRef.current) clearTimeout(suggestTimerRef.current);

        suggestTimerRef.current = setTimeout(async () => {
            try {
                // abort предыдущий запрос
                if (suggestAbortRef.current) suggestAbortRef.current.abort();
                const ctrl = new AbortController();
                suggestAbortRef.current = ctrl;

                // ⚠️ results=10 + kind=house → чаще дает адреса до дома
                const url =
                    `https://geocode-maps.yandex.ru/1.x/?apikey=${YM_KEY}` +
                    `&geocode=${encodeURIComponent(q)}` +
                    `&format=json&results=10&kind=house` +
                    addressSearchRegion(searchCenter, q);

                const r = await fetch(url, {signal: ctrl.signal});
                const data = await r.json();

                const suggestions = parseYandexGeocoderSuggestions(data);

                // можно чуть “умнее”: убрать дубли
                const uniq = Array.from(new Map(suggestions.map(s => [s.label, s])).values());

                setAddressSuggestions(
                    sortNearbyAddresses(
                        uniq,
                        searchCenter,
                        q
                    )
                );
            } catch (err) {
                if (err?.name === "AbortError") return;
                console.error("Ошибка геокодирования:", err);
                setAddressSuggestions([]);
            }
        }, 250);
    };

    const handleAddressSelect = (s) => {
        draftAddressRef.current = true;
        // s = {label,address,lat,lon}
        setFormData((p) => ({...p, address: s.address}));
        setAddressSuggestions([]);
        setAddressMode("custom");
        setMarkerPosition([s.lat, s.lon]);
    };

    const resolveDestinationAddress = async (mode) => {
        let lat;
        let lng;
        let address;

        if (mode === "gps") {
            const location = await getCurrentLocation();

            lat = location.latitude;
            lng = location.longitude;
        } else {
            address = String(profile?.locationAddress || "").trim();

            lat = profile?.locationLat == null ||
                profile.locationLat === ""
                ? NaN
                : Number(profile.locationLat);

            lng = profile?.locationLng == null ||
                profile.locationLng === ""
                ? NaN
                : Number(profile.locationLng);

            if (!isValidOrderCoords([lat, lng])) {
                if (!address || looksLikeCoordsString(address)) {
                    throw new Error(
                        "В профиле нет точного адреса"
                    );
                }

                const resolved = await geocodeAddressYandex({
                    address,
                    apiKey: YM_KEY,
                });

                if (!resolved) {
                    throw new Error(
                        "Не удалось определить адрес из профиля"
                    );
                }

                address = resolved.address;
                lat = resolved.lat;
                lng = resolved.lng;
            }
        }

        if (!isValidOrderCoords([lat, lng])) {
            throw new Error("Не удалось определить координаты");
        }

        if (!address || looksLikeCoordsString(address)) {
            address = await reverseGeocodeYandex({
                lat,
                lng,
                apiKey: YM_KEY,
            });
        }

        if (!address || looksLikeCoordsString(address)) {
            throw new Error("Не удалось распознать адрес");
        }

        return {
            address,
            coordinates: { lat, lng },
        };
    };

    const detectGps = async () => {
        draftAddressRef.current = true;
        setAddrResolving(true);
        setAddrResolveError(null);

        try {
            const location = await getCurrentLocation();

            const lat = location.latitude;
            const lng = location.longitude;

            setMarkerPosition([lat, lng]);
            setAddressMode("custom");

            const addr = await reverseGeocodeYandex({
                lat,
                lng,
                apiKey: YM_KEY,
            });

            if (!addr) {
                setAddrResolveError(
                    "Координаты получены, но адрес распознать не удалось. Введите адрес вручную или выберите точку на карте."
                );
                return;
            }

            setFormData((p) => ({
                ...p,
                address: addr,
            }));
        } catch (err) {
            console.error("detectGps error:", err);
            setAddrResolveError(getLocationErrorMessage(err));
        } finally {
            setAddrResolving(false);
        }
    };


    useEffect(() => {
        if (!addressOpen) setAddressSuggestions([]);
    }, [addressOpen]);

    const goToWizardStep = (nextStep) => {
        if (
            submitRef.current ||
            imageUploadRef.current ||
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
            if (
                !selectedCategory ||
                !selectedService
            ) {
                return "Выберите подходящую услугу из подсказки";
            }

            return "";
        }

        if (step === 2) {
            const detailsError = validateServiceDetails();

            if (detailsError) {
                return detailsError;
            }

            if (!formData.address?.trim()) {
                return "Адрес обязателен";
            }

            if (
                looksLikeCoordsString(
                    formData.address
                )
            ) {
                return (
                    "Нужно указать адрес текстом " +
                    "(не координаты). Выберите адрес " +
                    "на карте или введите вручную."
                );
            }

            if (
                !isValidOrderCoords(markerPosition)
            ) {
                return (
                    "Не удалось определить координаты адреса. " +
                    "Выберите адрес из подсказки, по GPS или на карте."
                );
            }

            if (!isAsap) {
                const time = new Date(
                    formData.workTime
                ).getTime();

                if (
                    !formData.workTime ||
                    !Number.isFinite(time) ||
                    time <= Date.now()
                ) {
                    return (
                        "Выберите будущую дату " +
                        "и время выполнения"
                    );
                }
            }

        }

        if (step === 3) {
            const amount =
                Number(formData.proposedSum);

            if (
                !Number.isFinite(amount) ||
                amount <= 0
            ) {
                return "Укажите корректную сумму за работу";
            }

            if (amount > 300000) {
                return (
                    "Слишком большая стоимость заказа. " +
                    "Максимум 300 000 ₽."
                );
            }




        }

        if (step === 4 && paymentType === "guarantee") {
            return (
                "Гарантийная оплата пока не подключена. " +
                "Выберите обычную оплату."
            );
        }

        return "";
    };

    const revealWizardError = (
        step,
        message
    ) => {
        setWizardStep(step);
        setError(message);

        if (
            step === 1 &&
            !selectedService
        ) {
            setServiceSearchOpen(true);
        }

        if (step === 2) {
            setAddressOpen(true);

            if (!isAsap) {
                setTimeOpen(true);
            }
        }
    };

    const nextWizardStep = () => {
        if (
            submitRef.current ||
            imageUploadRef.current ||
            addrResolving
        ) {
            return;
        }

        const validationError =
            validateWizardStep(wizardStep);

        if (validationError) {
            revealWizardError(
                wizardStep,
                validationError
            );

            return;
        }

        goToWizardStep(wizardStep + 1);
    };

    const handleSubmit = async (e) => {
        e?.preventDefault();

        if (
            submitRef.current ||
            isSubmitting ||
            wizardStep !== 4
        ) {
            return;
        }

        setError("");

        for (const step of [1, 2, 3, 4]) {
            const validationError =
                validateWizardStep(step);

            if (validationError) {
                revealWizardError(
                    step,
                    validationError
                );

                return;
            }
        }

        const proposedSumRaw =
            Number(formData.proposedSum);

        submitRef.current = true;
        setIsSubmitting(true);

        const data = new FormData();

        const orderDescription = [
            formData.description.trim(),

            materialsRequired
                ? "Нужно купить материалы. Условия покупки и дополнительная оплата согласовываются заказчиком и исполнителем."
                : "",
        ]
            .filter(Boolean)
            .join("\n\n");

        data.append(
            "description",
            orderDescription
        );
        data.append("address", formData.address);
        data.append("isAsap", String(isAsap));
        data.append(
            "workTime",
            !isAsap && formData.workTime
                ? new Date(formData.workTime).toISOString()
                : ""
        );
        data.append("proposedSum", String(Math.round(proposedSumRaw * 100) / 100));
        data.append("paymentType", paymentType);

        const normalizedCategoryId = Number(selectedCategory);
        const normalizedSubcategoryId = Number(selectedSubcategory);

        data.append("categoryId", String(normalizedCategoryId));

        if (
            Number.isFinite(normalizedSubcategoryId) &&
            normalizedSubcategoryId > 0
        ) {
            data.append(
                "subcategoryId",
                String(normalizedSubcategoryId)
            );
        }

        data.append(
            "serviceDetails",
            JSON.stringify({
                ...(simplifiedRepair ? {} : serviceDetails),
                simplifiedRepair,
                materialsRequired,
            })
        );

        const cleanPromotion = {
            highlight: !!promotion.highlight,
            recommended: !!promotion.recommended,
            push: !!promotion.push,
        };

        const cleanPromotionTotal = Object.entries(cleanPromotion).reduce(
            (sum, [key, enabled]) => enabled ? sum + (PROMOTION_PRICES[key] || 0) : sum,
            0
        );

        data.append("promotion", JSON.stringify(cleanPromotion));

        images.forEach((img) => data.append("images", img));

        data.append("coordinates", `${Number(markerPosition[0])},${Number(markerPosition[1])}`);

        const token = localStorage.getItem("authToken");
        if (!token) {
            setError(
                "Вы не авторизованы! Пожалуйста, войдите в систему."
            );

            submitRef.current = false;
            setIsSubmitting(false);

            return;
        }

        let createdOrderId = null;

        const openCreatedOrder = (
            orderId,
            paymentResult = "pending"
        ) => {
            const user = JSON.parse(
                localStorage.getItem("user") || "{}"
            );

            if (!user?.id) {
                navigate("/orders", {
                    replace: true,
                });

                return;
            }

            const params = new URLSearchParams({
                orderId: String(orderId),
                promotionResult: paymentResult,
            });

            navigate(
                `/my-orders/${user.id}?${params.toString()}`,
                {
                    replace: true,
                }
            );
        };

        try {
            const response = await axios.post(`${apiUrl}/api/orders/`, data, {
                headers: {Authorization: `Bearer ${token}`, "Content-Type": "multipart/form-data"},
            });

            const orderId = response.data.id;

            createdOrderId = orderId;

            if (orderId) {
                draftPublishedRef.current = true;

                clearRegularOrderDraft(
                    draftUserId
                );
            }

            if (cleanPromotionTotal > 0) {
                const payment =
                    await chooseUnifiedPayment({
                        purpose: "promotion",
                        savedCard: profile?.tbankCardBound && profile?.autoCommissionProvider === "tbank" ? {
                                mask: profile.tbankCardMask,
                            }
                            : null,
                        amount: cleanPromotionTotal,

                        execute: selection =>
                            prepareUnifiedPayment({
                                paymentService: unifiedPaymentService,
                                purpose: "promotion",
                                selection,
                                payload: { orderId },
                            }),
                    });

                if (!payment) {
                    openCreatedOrder(orderId, "pending");
                    return;
                }

                const payResp = { data: payment };

                if (!payResp.data?.success) {
                    openCreatedOrder(
                        orderId,
                        "failed"
                    );

                    return;
                }

                if (
                    payResp.data.paidBySavedCard ||
                    payResp.data.paidBySavedSbp
                ) {
                    if (payResp.data.paid) {
                        alert("Заказ создан, продвижение оплачено");
                        navigate("/orders");
                        return;
                    }

                    openCreatedOrder(
                        orderId,
                        payResp.data.paymentProcessing === false
                            ? "failed"
                            : "processing"
                    );

                    return;
                }

                if (payResp.data.confirmationUrl) {
                    const result = await openPromotionPayment({
                        url: payResp.data.confirmationUrl,
                        checkStatus: async () => {
                            const response = await axios.get(
                                `${apiUrl}/api/payments/promotion/status`,
                                {
                                    params: {orderId},
                                    headers: {
                                        Authorization: `Bearer ${token}`,
                                    },
                                    timeout: 8000,
                                }
                            );

                            return response.data?.status;
                        },
                    });

                    if (result === "redirected") {
                        return;
                    }

                    openCreatedOrder(
                        orderId,
                        result === "succeeded"
                            ? "paid"
                            : result === "failed"
                                ? "failed"
                                : "processing"
                    );

                    return;
                }

                openCreatedOrder(
                    orderId,
                    "pending"
                );

                return;
            } else {
                alert("Заказ успешно создан");
                navigate("/orders");
            }
        } catch (err) {
            console.error("Ошибка при создании заказа:", err);
            if (createdOrderId) {
                openCreatedOrder(
                    createdOrderId,
                    err.paymentRejected === true
                        ? "failed"
                        : "pending"
                );

                return;
            }
            setError(
                err.response?.data?.message ||
                "Не удалось создать заказ. Попробуйте снова."
            );

            submitRef.current = false;
            setIsSubmitting(false);
        }
    };

    const toggleAsap = () => {
        const nextIsAsap = !isAsap;

        setIsAsap(nextIsAsap);

        if (nextIsAsap) {
            setTimeOpen(false);

            setFormData((prev) => ({
                ...prev,
                workTime: null,
            }));

            return;
        }

        setTimeOpen(true);

        setFormData((prev) => ({
            ...prev,
            workTime: prev.workTime || plusHour(new Date()),
        }));
    };




    return (
        <OrderWizard
            title="Создать заказ"
            steps={wizardSteps}
            step={wizardStep}
            onStepChange={goToWizardStep}
            onNext={nextWizardStep}
            onPublish={handleSubmit}
            publishLabel="Создать заказ"
            onSaveDraft={() => {
                const saved = saveRegularOrderDraft(
                    draftUserId,
                    {
                        formData,
                        serviceQuery,
                        selectedCategory,
                        selectedSubcategory,
                        selectedService,
                        serviceDetails,
                        markerPosition,
                        materialsRequired,
                        isAsap,
                        wizardStep,
                    }
                );

                if (!saved) {
                    window.alert(
                        "Не удалось сохранить черновик на устройстве"
                    );
                }

                return saved;
            }}

            onDiscardDraft={() => {
                draftPublishedRef.current = true;

                clearRegularOrderDraft(
                    draftUserId
                );
            }}
            busy={isSubmitting || imagesLoading || addrResolving}
            dirty={Boolean(
                selectedService ||
                serviceQuery.trim() ||
                formData.description.trim() ||
                formData.proposedSum ||
                images.length ||
                materialsRequired ||
                promotionTotal ||
                !isAsap ||
                addressMode === "custom"
            )}
            error={error}
            errorClassName="createOrderErrorToast__message"
            contentClassName="create-page cc-regular-composer"
            auxiliary={
                extraScreen === "promotion-payment"
                    ? {
                        title: "Оплата продвижения",

                        onBack: () => {
                            if (!isSubmitting) {
                                setExtraScreen(null);
                            }
                        },

                        content: (
                            <div className="cc-promotion-payment-screen">

                                <div className="cc-promotion-payment-amount">

                                    <small>К оплате</small>

                                    <strong>
                                        {promotionTotal} ₽
                                    </strong>

                                    <span>
                                        Продвижение заказа
                                    </span>

                                </div>



                                <button
                                    type="button"
                                    className="cc-button cc-button--primary cc-task-confirm"
                                    disabled={isSubmitting}
                                    onClick={() =>
                                        handleSubmit(null)
                                    }
                                >
                                    {isSubmitting
                                        ? "Создаём заказ…"
                                        : `Оплатить ${promotionTotal} ₽`}
                                </button>

                            </div>
                        ),
                    }
                    : extraScreen === "helpers"
                    ? {
                        title: "Помощь грузчиков",

                        onBack: cancelHelpersSettings,

                        content: (
                            <div className="cc-helpers-screen">

                                {helperFields
                                    .filter(field =>
                                        field.key === "helpersCount"
                                    )
                                    .map(field => (
                                        <div
                                            className="cc-helpers-card"
                                            key={field.key}
                                        >
                                            <span>
                                                Количество грузчиков
                                            </span>

                                            <div className="cc-helpers-counter">

                                                <button
                                                    type="button"
                                                    aria-label="Уменьшить количество грузчиков"
                                                    disabled={
                                                        Number(helpersDraft?.helpersCount) <= 1
                                                    }
                                                    onClick={() =>
                                                        setHelpersDraft(previous => ({
                                                            ...previous,
                                                            helpersCount:
                                                                Math.max(
                                                                    1,
                                                                    Number(previous.helpersCount) - 1
                                                                ),
                                                        }))
                                                    }
                                                >
                                                    −
                                                </button>

                                                <strong>
                                                    {helpersDraft?.helpersCount || 2}
                                                </strong>

                                                <button
                                                    type="button"
                                                    aria-label="Увеличить количество грузчиков"
                                                    disabled={
                                                        Number(helpersDraft?.helpersCount) >=
                                                        Number(field.max || 20)
                                                    }
                                                    onClick={() =>
                                                        setHelpersDraft(previous => ({
                                                            ...previous,
                                                            helpersCount:
                                                                Math.min(
                                                                    Number(field.max || 20),
                                                                    Number(previous.helpersCount) + 1
                                                                ),
                                                        }))
                                                    }
                                                >
                                                    +
                                                </button>

                                            </div>

                                        </div>
                                    ))}

                                {[
                                    {
                                        title: "Откуда забрать",
                                        floor: "floorFrom",
                                        elevator: "hasElevatorFrom",
                                    },
                                    {
                                        title: "Куда доставить",
                                        floor: "floorTo",
                                        elevator: "hasElevatorTo",
                                    },
                                ].map(group => {
                                    const fields = helperFields.filter(
                                        field =>
                                            field.key === group.floor ||
                                            field.key === group.elevator
                                    );

                                    if (!fields.length) return null;

                                    return (
                                        <div
                                            key={group.floor}
                                            className="cc-helpers-card"
                                        >
                                            <div className="cc-helpers-title">
                                                <MapPin size={20} />
                                                <strong>{group.title}</strong>
                                            </div>

                                            {fields.some(
                                                field => field.key === group.floor
                                            ) && (
                                                <label className="cc-helpers-row">
                                                    <span>Этаж</span>

                                                    <input
                                                        type="number"
                                                        min="0"
                                                        max="100"
                                                        className="control"
                                                        value={
                                                            helpersDraft?.[group.floor] ?? 1
                                                        }
                                                        onChange={event =>
                                                            setHelpersDraft(previous => ({
                                                                ...previous,
                                                                [group.floor]:
                                                                    event.target.value === ""
                                                                        ? ""
                                                                        : Number(event.target.value),
                                                            }))
                                                        }
                                                    />
                                                </label>
                                            )}

                                            {fields.some(
                                                field => field.key === group.elevator
                                            ) && (
                                                <label className="cc-helpers-row">
                                                    <span>Есть лифт</span>

                                                    <input
                                                        type="checkbox"
                                                        role="switch"
                                                        className="cc-task-material-input"
                                                        checked={
                                                            helpersDraft?.[group.elevator] === true
                                                        }
                                                        onChange={event =>
                                                            setHelpersDraft(previous => ({
                                                                ...previous,
                                                                [group.elevator]:
                                                                    event.target.checked,
                                                            }))
                                                        }
                                                    />

                                                    <span
                                                        className="cc-task-switch"
                                                        aria-hidden="true"
                                                    />
                                                </label>
                                            )}
                                        </div>
                                    );
                                })}

                                {helperFields.some(
                                    field => field.key === "helperHours"
                                ) && (
                                    <div className="cc-helpers-card">
                                        <label className="cc-helpers-row">
                                            <span>Часы работы грузчиков</span>

                                            <input
                                                type="number"
                                                min={
                                                    helperFields.find(
                                                        field => field.key === "helperHours"
                                                    )?.min ?? 1
                                                }
                                                max={
                                                    helperFields.find(
                                                        field => field.key === "helperHours"
                                                    )?.max ?? 24
                                                }
                                                className="control"
                                                value={helpersDraft?.helperHours ?? 1}
                                                onChange={event =>
                                                    setHelpersDraft(previous => ({
                                                        ...previous,
                                                        helperHours:
                                                            event.target.value === ""
                                                                ? ""
                                                                : Number(event.target.value),
                                                    }))
                                                }
                                            />
                                        </label>
                                    </div>
                                )}

                                <button
                                    type="button"
                                    className="cc-button cc-button--primary cc-task-confirm"
                                    disabled={
                                        !helpersDraft ||
                                        helperFields.some(field => {
                                            if (field.type !== "number") {
                                                return false;
                                            }

                                            const value =
                                                helpersDraft[field.key];

                                            const number = Number(value);

                                            return (
                                                value === "" ||
                                                value == null ||
                                                !Number.isFinite(number) ||
                                                (
                                                    field.min !== undefined &&
                                                    number < Number(field.min)
                                                ) ||
                                                (
                                                    field.max !== undefined &&
                                                    number > Number(field.max)
                                                ) ||
                                                (
                                                    field.key === "helpersCount" &&
                                                    (!Number.isInteger(number) || number < 1)
                                                )
                                            );
                                        })
                                    }
                                    onClick={confirmHelpersSettings}
                                >
                                    Подтвердить
                                </button>

                            </div>
                        ),
                    }
                    : extraScreen === "destination-map"
                    ? {
                        title: "Куда доставить",

                        onBack: () => setExtraScreen(null),

                        content: (
                            <YandexMapModal
                                embedded
                                isOpen={true}
                                onClose={() => setExtraScreen(null)}
                                initialLat={
                                    serviceDetails?.[
                                        destinationField?.coordinatesKey ||
                                        "destinationCoordinates"
                                    ]?.lat ?? markerPosition?.[0]
                                }
                                initialLng={
                                    serviceDetails?.[
                                        destinationField?.coordinatesKey ||
                                        "destinationCoordinates"
                                    ]?.lng ?? markerPosition?.[1]
                                }
                                onPick={picked => {
                                    setServiceDetails(previous => ({
                                        ...previous,

                                        destinationAddress:
                                            picked.address,

                                        [
                                            destinationField?.coordinatesKey ||
                                            "destinationCoordinates"
                                        ]: {
                                            lat: picked.lat,
                                            lng: picked.lng,
                                        },
                                    }));

                                    setExtraScreen(null);
                                }}
                            />
                        ),
                    }
                    : extraScreen === "services"
                            ? {
                                title: "Подходящие услуги",

                                onBack: () =>
                                    setExtraScreen(null),

                                content: (
                                    <div className="cc-task-extra">

                                        {serviceSuggestions.map(
                                            (option) => (
                                                <button
                                                    key={
                                                        option.subcategoryId
                                                            ? `subcategory-${option.subcategoryId}`
                                                            : `category-${option.categoryId}`
                                                    }

                                                    type="button"

                                                    className="cc-task-action"

                                                    onClick={() => {
                                                        handleServiceSelect(option);

                                                        setExtraScreen(null);
                                                    }}
                                                >
                                        <span className="cc-task-action-text">

                                            <strong>
                                                {option.subcategoryName ||
                                                    option.categoryName}
                                            </strong>

                                            {option.subcategoryName && (
                                                <small>
                                                    {option.categoryName}
                                                </small>
                                            )}

                                        </span>

                                                    <ChevronRight size={17} />

                                                </button>
                                            )
                                        )}

                                    </div>
                                ),
                            }
                            : showMapModal ? {
                    title: "Выбрать адрес на карте",
                onBack: () => setShowMapModal(false),
                content: (
                    <YandexMapModal embedded
                                                isOpen={showMapModal}
                                                onClose={() => setShowMapModal(false)}
                                                initialLat={markerPosition?.[0]}
                                                initialLng={markerPosition?.[1]}
                                                onPick={(picked) => {
        draftAddressRef.current = true;
                                                    setFormData((p) => ({...p, address: picked.address}));
                                                    setMarkerPosition([picked.lat, picked.lng]);
                                                    setAddressMode("custom");
                                                    setShowMapModal(false);
                                                }}
                                            />
                ),
            } : null}
        >
            <OrderWizardStep number={1}>
                {/* Service search */}
                    <div className="glass section-card">
                        <div
                            className="glass field serviceSearchField"
                            ref={serviceSearchBoxRef}
                        >
                            <label htmlFor="order-service-search" className="cc-sr-only">
                                Услуга
                            </label>

                            <div className="serviceSearchControlWrap">
                                <textarea
                                    className="control cc-task-input"

                                    id="order-service-search"

                                    rows={3}

                                    value={serviceQuery}

                                    onChange={handleServiceQueryChange}

                                    onFocus={(event) => {
                                        const field = event.currentTarget;

                                        const alignField = () => {
                                            if (
                                                !field.isConnected ||
                                                document.activeElement !== field
                                            ) return;

                                            const body = field.closest(
                                                ".cc-sheet__body"
                                            );

                                            if (!body) return;

                                            body.scrollTop = Math.max(
                                                0,
                                                body.scrollTop +
                                                field.getBoundingClientRect().top -
                                                body.getBoundingClientRect().top -
                                                4
                                            );
                                        };

                                        requestAnimationFrame(alignField);
                                        window.setTimeout(alignField, 350);

                                        if (
                                            serviceQuery.trim().length >= 2 &&
                                            !selectedService
                                        ) {
                                            setServiceSearchOpen(true);
                                        }
                                    }}

                                    placeholder="Напишите, что нужно сделать…"

                                    autoComplete="off"

                                    spellCheck="true"

                                    aria-label="Что нужно сделать?"
                                />

                                {serviceSearching && (
                                    <span
                                        className="serviceSearchSpinner"
                                        aria-label="Поиск"
                                    />
                                )}

                                {!serviceSearching && serviceQuery && (
                                    <button
                                        type="button"
                                        className="serviceSearchClear"
                                        onClick={handleServiceClear}
                                        aria-label="Очистить выбранную услугу"
                                        title="Очистить"
                                    >
                                        <X size={18} aria-hidden="true" />
                                    </button>
                                )}
                            </div>

                            {selectedService && (
                                <div className="selectedServiceCard">
                                    <div className="selectedServiceTop">
                                        <div className="selectedServiceCheck" aria-hidden="true">
                                            <Check size={16} strokeWidth={2.4} />
                                        </div>

                                        <div className="selectedServiceContent">
                                            <div className="selectedServiceName">
                                                {selectedService.subcategoryName ||
                                                    selectedService.categoryName}
                                            </div>

                                            {selectedService.subcategoryName && (
                                                <div className="selectedServiceCategory">
                                                    Категория: {selectedService.categoryName}
                                                </div>
                                            )}

                                            {!selectedService.subcategoryName && (
                                                <div className="selectedServiceCategory">
                                                    Выбрана общая категория
                                                </div>
                                            )}
                                        </div>
                                    </div>

                                    <button
                                        type="button"
                                        className="selectedServiceChange"
                                        onClick={() => {

                                            clearSelectedService();

                                            handleServiceQueryChange({
                                                target: {
                                                    value: formData.description,
                                                },
                                            });
                                        }}
                                    >
                                        Изменить
                                    </button>
                                </div>
                            )}

                            {!selectedService &&
                                serviceSearchOpen &&
                                serviceQuery.trim().length >= 2 && (
                                    <div className="serviceSuggestionPanel">
                                        <div className="serviceSuggestionTitle">
                                            {serviceSearching
                                                ? "Ищем подходящую услугу…"
                                                : serviceSuggestions.length > 0
                                                    ? "Возможно, вы имели в виду"
                                                    : "Подходящая услуга не найдена"}
                                        </div>

                                        {!serviceSearching &&
                                            serviceSuggestions.length > 0 && (
                                                <div className="serviceSuggestionList">
                                                    {serviceSuggestions.slice(0, 3).map((option) => {

                                                        const resultKey = option.subcategoryId
                                                            ? `subcategory-${option.subcategoryId}`
                                                            : `category-${option.categoryId}`;



                                                        return (
                                                            <button
                                                                key={resultKey}
                                                                type="button"
                                                                className="serviceSuggestionItem"
                                                                onMouseDown={(event) => {
                                                                    /*
                                                                     * Не даём input потерять фокус раньше,
                                                                     * чем отработает выбор результата.
                                                                     */
                                                                    event.preventDefault();
                                                                }}
                                                                onClick={() =>
                                                                    handleServiceSelect(option)
                                                                }
                                                            >
                                            <span className="serviceSuggestionMain">
                                                <span className="serviceSuggestionName">
                                                    {option.subcategoryName ||
                                                        option.categoryName}
                                                </span>

                                                <span className="serviceSuggestionCategory">
                                                    {option.subcategoryName
                                                        ? option.categoryName
                                                        : "Общая категория"}
                                                </span>
                                            </span>

                                                                <span
                                                                    className={`serviceSuggestionType ${
                                                                        option.subcategoryId
                                                                            ? "subcategory"
                                                                            : "category"
                                                                    }`}
                                                                >
                                                {option.subcategoryId
                                                    ? "Услуга"
                                                    : "Категория"}
                                            </span>
                                                            </button>
                                                        );
                                                    })}

{serviceSuggestions.length > 3 && (
                                                            <button
                                                                type="button"
                                                                className="cc-task-link"
                                                                onClick={() =>
                                                                    setExtraScreen("services")
                                                                }
                                                            >
                                                                Все варианты ({serviceSuggestions.length})

                                                                <ChevronRight size={16} />
                                                            </button>
                                                        )}

                                                </div>
                                            )}

                                        {!serviceSearching &&
                                            serviceSuggestions.length === 0 && (
                                                <div className="serviceSuggestionEmpty">
                                                    Попробуйте написать другими словами, например:
                                                    «нужен грузчик» или «починить розетку».
                                                </div>
                                            )}
                                    </div>
                                )}


                        </div>
                    </div>


                <div className="cc-task-quick-grid">

                    <label className="cc-task-quick-tile">
                        <input
                            type="file"
                            accept="image/*"
                            multiple
                            aria-label="Добавить фотографии"
                            disabled={imagesLoading}
                            onChange={handleImageChange}
                            className="cc-task-photo-input"
                        />

                        <div className="cc-task-quick-top">
                            <Paperclip size={23} />
                            <span aria-hidden="true">+</span>
                        </div>

                        <strong>Добавить фото</strong>

                        <small>
                            {imagesLoading
                                ? "Загрузка…"
                                : images.length
                                    ? `Добавлено: ${images.length}`
                                    : "Необязательно"}
                        </small>
                    </label>

                    <label className="cc-task-quick-tile">
                        <div className="cc-task-quick-top">
                            <ShoppingBasket size={23} />

                            <input
                                type="checkbox"
                                role="switch"
                                aria-label="Нужно купить материалы"
                                checked={materialsRequired}
                                onChange={(event) =>
                                    setMaterialsRequired(
                                        event.target.checked
                                    )
                                }
                                className="cc-task-material-input"
                            />

                            <span
                                className="cc-task-switch"
                                aria-hidden="true"
                            />
                        </div>

                        <strong>Купить материалы</strong>

                        <small>
                            {materialsRequired
                                ? "Необходимо"
                                : "Не требуется"}
                        </small>
                    </label>

                </div>


                {helpersSupported && (
                    <div className="cc-helpers-summary">

                        <button
                            type="button"
                            className="cc-helpers-summary-main"
                            onClick={openHelpersSettings}
                        >
                            <span
                                className="cc-helpers-symbol"
                                aria-hidden="true"
                            >
                                <svg
                                    width="24"
                                    height="24"
                                    viewBox="0 0 24 24"
                                    fill="none"
                                    stroke="currentColor"
                                    strokeWidth="1.7"
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                >
                                    <circle cx="9" cy="7" r="3" />
                                    <path d="M3 21v-3a6 6 0 0 1 12 0v3" />
                                    <path d="M17 4a3 3 0 0 1 0 6" />
                                    <path d="M18 14a5 5 0 0 1 3 4v3" />
                                </svg>
                            </span>

                            <span className="cc-helpers-summary-text">

                                <strong>Нужны грузчики</strong>

                                <small>
                                    {serviceDetails.helpersRequired
                                        ? `${serviceDetails.helpersCount || 2} чел. · Изменить`
                                        : "Не требуется"}
                                </small>

                            </span>
                        </button>

                        <label className="cc-helpers-toggle">

                            <input
                                type="checkbox"
                                role="switch"
                                aria-label="Нужны грузчики"
                                checked={
                                    serviceDetails.helpersRequired === true
                                }
                                className="cc-task-material-input"
                                onChange={event => {
                                    if (event.target.checked) {
                                        openHelpersSettings();
                                    } else {
                                        disableHelpers();
                                    }
                                }}
                            />

                            <span
                                className="cc-task-switch"
                                aria-hidden="true"
                            />

                        </label>

                    </div>
                )}

                {images.length > 0 && (
                    <div className="cc-order-photo-grid cc-task-photo-strip">
                        {images.map((image, index) => (
                            <OrderPhotoPreview
                                key={index}
                                file={image}
                                index={index}
                                onRemove={() =>
                                    setImages(previous =>
                                        previous.filter(
                                            (_, i) => i !== index
                                        )
                                    )
                                }
                            />
                        ))}
                    </div>
                )}

            </OrderWizardStep>

            <OrderWizardStep number={2}>
                <div className="glass header-card">
                        <div className="header-top">

                            <div className="headerMiniGrid cc-task-location-grid">

    <label className={
        "cc-task-quick-tile cc-task-time-tile" +
        (!isAsap && timeOpen ? " is-expanded" : "")
    }>

        <div className="cc-task-quick-top">
            <Timer size={23} />

            <input
                type="checkbox"
                role="switch"
                aria-label="Как можно скорее"
                checked={isAsap}
                onChange={() => {
                    setAddressOpen(false);
                    toggleAsap();
                }}
                className="cc-task-material-input"
            />

            <span
                className="cc-task-switch"
                aria-hidden="true"
            />
        </div>

        <strong>
            {isAsap
                ? "Как можно скорее"
                : "Ко времени"}
        </strong>

        <small>
            {isAsap
                ? "Время выполнения"
                : formData.workTime
                    ? new Date(formData.workTime)
                        .toLocaleString("ru-RU", {
                            day: "2-digit",
                            month: "2-digit",
                            hour: "2-digit",
                            minute: "2-digit",
                        })
                    : "Выбрать время"}
        </small>

        {!isAsap && !timeOpen && (
            <button
                type="button"
                className="cc-task-edit-time"
                onClick={(event) => {
                    event.preventDefault();
                    setAddressOpen(false);
                    setTimeOpen(true);
                }}
            >
                Изменить время
            </button>
        )}

    </label>

                                {/* LEFT: Address mini card */}
                                <div className={`miniCard ${addressOpen ? "open" : ""}`}>
                                    <button
                                        type="button"
                                        className="miniCardBtn cc-task-address-tile"
                                        onClick={() => {
                                            setTimeOpen(false);
                                            setAddressOpen((p) => !p);

                                        }}
                                    >
                                        <div className="miniTop">
                                            <MapPin size={23} aria-hidden="true" />
                                            <span className="miniChevron">{addressOpen ? (
                                                <ChevronUp size={17} aria-hidden="true" />
                                            ) : (
                                                <ChevronDown size={17} aria-hidden="true" />
                                            )}
                                            </span>
                                        </div>

                                        <div className={`miniValue ${formData.address ? "" : "danger"}`}>
                                            {destinationField
                                                ? "Откуда?"
                                                : formData.address
                                                    ? "Адрес заказа"
                                                    : "Указать адрес"}
                                        </div>

                                        {/* мелким — реальный адрес (если есть), иначе подсказка */}
                                        <div className="miniSub">
                                            {addrResolving
                                                ? "Определяем…"
                                                : formData.address
                                                    ? (
        compactRegularAddress(formData.address) ||
        "Адрес из профиля"
    )
    : "Нажмите, чтобы указать"}
                                        </div>
                                    </button>


                                </div>


                            </div>
                        </div>
                    </div>




                                    {addressOpen && (
                                        <div className="cc-task-address-panel">
                                            <div className="glass field">
                                                <label htmlFor="order-address" className="cc-sr-only">
                                                    Адрес заказа
                                                </label>
                                                <input
                                                    id="order-address"
                                                    className="control"
                                                    type="text"
                                                    placeholder="Введите адрес"
                                                    value={
                                                        markerPosition
                                                            ? compactExpressAddress(
                                                                formData.address
                                                            )
                                                            : formData.address
                                                    }
                                                    onChange={handleAddressChange}
                                                />

                                                {addrResolveError &&
                                                    <div className="inline-error">{addrResolveError}</div>}

                                                {addressSuggestions.length > 0 && (
                                                    <ul className="suggestions">
                                                        {addressSuggestions.map((s, i) => (
                                                            <li key={`${s.label}-${i}`}
                                                                onClick={() => handleAddressSelect(s)}>
                                                                {s.label}
                                                            </li>
                                                        ))}
                                                    </ul>
                                                )}
                                            </div>

                                            <div className="address-row" style={{marginTop: 10, paddingTop: 10}}>
                                                <div className="muted-strong">Использовать адрес из профиля?</div>

                                                <div className="chip-row">
                                                    <button
                                                        type="button"
                                                        className={`chip-btn ${addressMode === "profile" ? "active" : ""}`}
                                                        onClick={async () => {
                                                            setAddressMode("profile");
                                                            setAddrResolveError(null);

                                                            const addr = profile?.locationAddress;
                                                            const lat = Number(profile?.locationLat);
                                                            const lng = Number(profile?.locationLng);
                                                            const hasCoords = Number.isFinite(lat) && Number.isFinite(lng);

                                                            if (addr && !looksLikeCoordsString(addr)) {
                                                                setFormData((p) => ({...p, address: addr}));

                                                                if (hasCoords) {
                                                                    setMarkerPosition([lat, lng]);
                                                                    return;
                                                                }

                                                                setAddrResolving(true);

                                                                const resolved = await geocodeAddressYandex({
                                                                    address: addr,
                                                                    apiKey: YM_KEY,
                                                                });

                                                                setAddrResolving(false);

                                                                if (resolved) {
                                                                    setFormData((p) => ({
                                                                        ...p,
                                                                        address: resolved.address
                                                                    }));
                                                                    setMarkerPosition([resolved.lat, resolved.lng]);
                                                                    return;
                                                                }

                                                                setAddrResolveError("Адрес из профиля есть, но координаты не найдены. Выберите адрес из подсказки, GPS или на карте.");
                                                                return;
                                                            }

                                                            if (hasCoords) {
                                                                setMarkerPosition([lat, lng]);
                                                                setAddrResolving(true);
                                                                const resolved = await reverseGeocodeYandex({
                                                                    lat,
                                                                    lng,
                                                                    apiKey: YM_KEY
                                                                });
                                                                setAddrResolving(false);

                                                                if (resolved) setFormData((p) => ({
                                                                    ...p,
                                                                    address: resolved
                                                                }));
                                                                else setAddrResolveError("В профиле нет распознанного адреса. Введите вручную или выберите на карте.");
                                                                return;
                                                            }

                                                            setAddrResolveError("В профиле нет адреса. Введите вручную или выберите на карте.");
                                                        }}
                                                    >
                                                        Да, верно
                                                    </button>

                                                    <button
                                                        type="button"
                                                        className={`chip-btn ${addressMode === "custom" ? "active" : ""}`}
                                                        onClick={() => setAddressMode("custom")}
                                                    >
                                                        Изменить
                                                    </button>
                                                </div>

                                                {addressMode === "custom" && (
                                                    <div className="grid2" style={{marginTop: 10}}>
                                                        <button type="button" className="action-btn subtle"
                                                                onClick={() => setShowMapModal(true)}>
                                                            На карте
                                                        </button>
                                                        <button type="button" className="action-btn subtle"
                                                                onClick={detectGps} disabled={addrResolving}>
                                                            GPS
                                                        </button>
                                                    </div>
                                                )}
                                            </div>



        <button
            type="button"
            className="cc-button cc-button--primary cc-task-confirm"
            disabled={
                addrResolving ||
                !formData.address?.trim() ||
                !markerPosition ||
                addressSuggestions.length > 0
            }
            onClick={() => setAddressOpen(false)}
        >
            Подтвердить адрес
        </button>
    </div>
                                    )}


                {!isAsap && timeOpen && (
                    <div className="cc-task-date-card">

                        <strong>Дата и время выполнения</strong>

                        <div className="cc-task-date-grid">

                            <label>
                                <span>Дата</span>

                                <input
                                    type="date"
                                    className="control"
                                    min={
                                        new Date(Date.now() -
                                            new Date().getTimezoneOffset() * 60000)
                                            .toISOString()
                                            .slice(0, 10)
                                    }
                                    value={
                                        formData.workTime
                                            ? new Date(
                                                new Date(formData.workTime).getTime() -
                                                new Date(formData.workTime)
                                                    .getTimezoneOffset() * 60000
                                            ).toISOString().slice(0, 10)
                                            : ""
                                    }
                                    onChange={(event) => {
                                        if (!event.target.value) return;

                                        const [year, month, day] =
                                            event.target.value.split("-").map(Number);

                                        setFormData(previous => {
                                            const next = new Date(
                                                previous.workTime || Date.now()
                                            );

                                            next.setFullYear(year, month - 1, day);

                                            return {
                                                ...previous,
                                                workTime: next,
                                            };
                                        });
                                    }}
                                />
                            </label>

                            <label>
                                <span>Время</span>

                                <input
                                    type="time"
                                    className="control"
                                    value={
                                        formData.workTime
                                            ? new Date(formData.workTime)
                                                .toTimeString().slice(0, 5)
                                            : ""
                                    }
                                    onChange={(event) => {
                                        if (!event.target.value) return;

                                        const [hours, minutes] =
                                            event.target.value.split(":").map(Number);

                                        setFormData(previous => {
                                            const next = new Date(
                                                previous.workTime || Date.now()
                                            );

                                            next.setHours(hours, minutes, 0, 0);

                                            return {
                                                ...previous,
                                                workTime: next,
                                            };
                                        });
                                    }}
                                />
                            </label>

                        </div>

                        <button
                            type="button"
                            className="cc-button cc-button--primary cc-task-confirm"
                            disabled={
                                !formData.workTime ||
                                new Date(formData.workTime).getTime() <= Date.now()
                            }
                            onClick={() => setTimeOpen(false)}
                        >
                            Подтвердить время
                        </button>

                    </div>
                )}


                {!simplifiedRepair &&
                    selectedService?.formConfig?.fields?.length > 0 && (
                    <div className="cc-task-inline-details">

                        {destinationField && (
                            <div className="cc-destination-caption">
                                Куда?
                            </div>
                        )}

                        <div className={
                            destinationField
                                ? "cc-destination-row"
                                : "cc-other-service-fields"
                        }>

                            <DynamicServiceFields
                                config={{
                                    ...selectedService.formConfig,
                                    fields:
                                        selectedService.formConfig.fields.filter(
                                            field =>
                                                !(
                                                    Number(selectedService.categoryId) === 3 &&
                                                    (
                                                        field.key === "vehicleType" ||
                                                        (
                                                            helpersSupported &&
                                                            (
                                                                field.key === "helpersRequired" ||
                                                                helperFieldKeys.includes(field.key)
                                                            )
                                                        )
                                                    )
                                                ) &&
                                                (
                                                    !destinationField ||
                                                    field.key === "destinationAddress"
                                                )
                                        ),
                                }}
                                value={serviceDetails}
                                onChange={setServiceDetails}
                                yandexApiKey={YM_KEY}
                                formatAddress={compactExpressAddress}
                                resolveDestinationAddress={resolveDestinationAddress}
                                searchCenter={
                                    getAddressSearchCenter(
                                        markerPosition,
                                        {
                                            lat: profile?.locationLat,
                                            lng: profile?.locationLng,
                                        }
                                    )
                                }
                            />

                            {destinationField && (
                                <button
                                    type="button"
                                    className="cc-destination-map-button"
                                    aria-label="Выбрать второй адрес на карте"
                                    onClick={() =>
                                        setExtraScreen("destination-map")
                                    }
                                >
                                    <MapPin size={23} />
                                </button>
                            )}

                        </div>

                        {destinationField && (
                            <DynamicServiceFields
                                config={{
                                    ...selectedService.formConfig,
                                    fields:
                                        selectedService.formConfig.fields.filter(
                                            field =>
                                                field.key !== "destinationAddress" &&
                                                field.key !== "vehicleType" &&
                                                !(
                                                    helpersSupported &&
                                                    (
                                                        field.key === "helpersRequired" ||
                                                        helperFieldKeys.includes(field.key)
                                                    )
                                                )
                                        ),
                                }}
                                value={serviceDetails}
                                onChange={setServiceDetails}
                                yandexApiKey={YM_KEY}
                            />
                        )}

                    </div>
                )}

            </OrderWizardStep>


            <OrderWizardStep number={3}>

                <div className="cc-budget-layout">

                    {recommendedPrice && (
                        <div className="cc-budget-card">

                            <div className="cc-budget-title">
                                Рекомендуемая стоимость
                            </div>

                            <div className="cc-budget-range">
                                {recommendedPrice.minPrice.toLocaleString("ru-RU")}
                                {" – "}
                                {recommendedPrice.maxPrice.toLocaleString("ru-RU")}
                                {" ₽"}
                            </div>

                            {isHourlyCargo && (
                                <div className="cc-budget-rates">

                                    {recommendedPrice.firstHourPrice != null &&
                                        Number.isFinite(
                                            Number(recommendedPrice.firstHourPrice)
                                        ) && (
                                        <div className="cc-budget-row">
                                            <span>Первый час</span>

                                            <strong>
                                                {Number(
                                                    recommendedPrice.firstHourPrice
                                                ).toLocaleString("ru-RU")}
                                                {" ₽"}
                                            </strong>
                                        </div>
                                    )}

                                    {recommendedPrice.nextHourPrice != null &&
                                        Number.isFinite(
                                            Number(recommendedPrice.nextHourPrice)
                                        ) && (
                                        <div className="cc-budget-row">
                                            <span>Следующие часы</span>

                                            <strong>
                                                {Number(
                                                    recommendedPrice.nextHourPrice
                                                ).toLocaleString("ru-RU")}
                                                {" ₽/ч"}
                                            </strong>
                                        </div>
                                    )}

                                </div>
                            )}

                            <button
                                type="button"
                                className="cc-budget-apply"
                                onClick={() => {
                                    setFormData(previous => ({
                                        ...previous,
                                        proposedSum: String(
                                            recommendedPrice.recommendedPrice
                                        ),
                                    }));
                                }}
                            >
                                {Number(formData.proposedSum) ===
                                    Number(recommendedPrice.recommendedPrice)
                                    ? "Рекомендация применена"
                                    : "Использовать рекомендацию"}
                            </button>

                            {Array.isArray(
                                recommendedPrice.breakdown
                            ) &&
                                recommendedPrice.breakdown.length > 0 && (

                                <details className="cc-budget-details">

                                    <summary>
                                        <span>Как рассчитана стоимость</span>
                                        <ChevronDown size={17} />
                                    </summary>

                                    <div className="cc-budget-breakdown">

                                        {recommendedPrice.breakdown.map(
                                            (item, index) => (
                                                <div
                                                    className="cc-budget-row"
                                                    key={item.key || index}
                                                >
                                                    <span>
                                                        {item.label}
                                                    </span>

                                                    <strong>
                                                        {Math.round(
                                                            Number(item.amount)
                                                        ).toLocaleString("ru-RU")}
                                                        {" ₽"}
                                                    </strong>
                                                </div>
                                            )
                                        )}

                                        {isHourlyCargo && (
                                            <p className="cc-budget-note">
                                                Подача машины оплачивается
                                                один раз.
                                            </p>
                                        )}

                                    </div>

                                </details>
                            )}

                        </div>
                    )}

                    <div className="cc-budget-card cc-budget-offer">

                        <label htmlFor="order-proposed-sum">
                            Ваше предложение
                        </label>

                        <div className="cc-budget-input-wrap">

                            <input
                                className="control"
                                type="number"
                                id="order-proposed-sum"
                                min="1"
                                max="300000"
                                step="1"
                                inputMode="numeric"
                                placeholder="Укажите сумму"
                                value={formData.proposedSum}
                                onChange={event => {
                                    const value = event.target.value;

                                    if (value === "") {
                                        setFormData(previous => ({
                                            ...previous,
                                            proposedSum: "",
                                        }));
                                        return;
                                    }

                                    const number = Number(value);

                                    if (!Number.isFinite(number)) return;

                                    setFormData(previous => ({
                                        ...previous,
                                        proposedSum:
                                            number < 0
                                                ? ""
                                                : number > 300000
                                                    ? "300000"
                                                    : value,
                                    }));
                                }}
                                required
                            />

                            <span
                                className="cc-budget-currency"
                                aria-hidden="true"
                            >
                                ₽
                            </span>

                        </div>

                        <small className="cc-budget-caption">
                            {isHourlyCargo
                                ? `Ориентировочная оплата за ${
                                    recommendedPrice?.billedHours ||
                                    Number(serviceDetails?.estimatedHours) ||
                                    1
                                } ч`
                                : isIntercityCargo
                                    ? "Предлагаемая сумма за перевозку"
                                    : isWasteRemoval
                                        ? "Предлагаемая сумма за вывоз"
                                        : "Предлагаемая сумма за работу"}
                        </small>

                    </div>

                    <div className="cc-budget-note">

                        {isHourlyCargo
                            ? "Итоговая сумма зависит от фактического времени работы."
                            : "Окончательная стоимость согласовывается с исполнителем."}

                    </div>

                </div>

            </OrderWizardStep>


            <OrderWizardStep number={4}>

                <div className="cc-publication">

                    <div className="cc-publication-card">

                        <button
                            type="button"
                            className="cc-publication-heading"
                            onClick={() => goToWizardStep(1)}
                            aria-label="Изменить: Услуга"
                        >
                            <strong>
                                {selectedService?.subcategoryName ||
                                    selectedService?.categoryName ||
                                    "Услуга"}
                            </strong>

                            <Pencil size={16} />
                        </button>

                        <button
                            type="button"
                            className="cc-publication-route"
                            onClick={() => goToWizardStep(2)}
                            aria-label="Изменить: Адрес и время"
                        >

                            <span className="cc-publication-point">

                                <span className="cc-publication-point-icon">
                                    <MapPin size={20} />
                                </span>

                                <span className="cc-publication-point-text">

                                    <small>
                                        {destinationField
                                            ? "Откуда забрать"
                                            : "Адрес выполнения"}
                                    </small>

                                    <strong>
                                        {compactRegularAddress(
                                            formData.address
                                        ) || "Адрес не указан"}
                                    </strong>

                                </span>

                            </span>

                            {destinationField && (
                                <span className="cc-publication-point">

                                    <span className="cc-publication-point-icon">
                                        <MapPin size={20} />
                                    </span>

                                    <span className="cc-publication-point-text">

                                        <small>Куда доставить</small>

                                        <strong>
                                            {compactRegularAddress(
                                                serviceDetails.destinationAddress
                                            ) || "Адрес не указан"}
                                        </strong>

                                    </span>

                                </span>
                            )}

                            <span className="cc-publication-time">

                                <Timer size={16} />

                                {isAsap
                                    ? "Как можно скорее"
                                    : formData.workTime
                                        ? new Date(
                                            formData.workTime
                                        ).toLocaleString("ru-RU", {
                                            day: "2-digit",
                                            month: "2-digit",
                                            hour: "2-digit",
                                            minute: "2-digit",
                                        })
                                        : "Время не выбрано"}

                            </span>

                        </button>

                    </div>

                    <button
                        type="button"
                        className="cc-publication-card cc-publication-price"
                        onClick={() => goToWizardStep(3)}
                        aria-label="Изменить: Стоимость"
                    >

                        <span className="cc-publication-heading">

                            <span className="cc-publication-icon-title">
                                <Wallet size={20} />
                                <strong>Стоимость</strong>
                            </span>

                            <Pencil size={16} />

                        </span>

                        <span className={
                            "cc-publication-rates" +
                            (
                                isHourlyCargo &&
                                recommendedPrice?.nextHourPrice != null
                                    ? " is-hourly"
                                    : ""
                            )
                        }>

                            <span className="cc-publication-rate">

                                <small>
                                    {isHourlyCargo
                                        ? (
                                        Number(
                                            recommendedPrice?.billedHours ||
                                            serviceDetails?.estimatedHours ||
                                            1
                                        ) === 1
                                            ? "Первый час"
                                            : `За первые ${
                                                recommendedPrice?.billedHours ||
                                                Number(serviceDetails?.estimatedHours) ||
                                                1
                                            } ч`
                                    )
                                        : "Ваше предложение"}
                                </small>

                                <strong>
                                    {formData.proposedSum
                                        ? Number(
                                            formData.proposedSum
                                        ).toLocaleString("ru-RU")
                                        : "—"}
                                    {" ₽"}
                                </strong>

                            </span>

                            {isHourlyCargo &&
                                recommendedPrice?.nextHourPrice != null && (
                                <span className="cc-publication-rate">

                                    <small>
                                        Следующие часы
                                    </small>

                                    <strong>
                                        {Number(
                                            recommendedPrice.nextHourPrice
                                        ).toLocaleString("ru-RU")}
                                        {" ₽/ч"}
                                    </strong>

                                    <small>
                                        Рекомендуемая ставка
                                    </small>

                                </span>
                            )}

                        </span>

                        {paymentType === "cash" && (
                            <span className="cc-publication-caption">
                                Оплата напрямую исполнителю
                            </span>
                        )}

                    </button>

                    {!CASH_ONLY_RELEASE && (
                        <details className="cc-publication-card cc-publication-details">

                            <summary>
                                <span>Способ оплаты</span>
                                <ChevronDown size={17} />
                            </summary>

                            <div className="glass field">
                            <strong>Способ оплаты заказа</strong>

                            <label
                                style={{
                                    display: "flex",
                                    alignItems: "flex-start",
                                    gap: 10,
                                    marginTop: 12,
                                }}
                            >
                                <input
                                    type="radio"
                                    name="paymentType"
                                    value="cash"
                                    checked={paymentType === "cash"}
                                    onChange={() =>
                                        setPaymentType("cash")
                                    }
                                />

                                <span>
            <strong>Оплата напрямую исполнителю</strong>

            <small style={{ display: "block" }}>
                По договорённости между участниками.
            </small>
        </span>
                            </label>

                            {!CASH_ONLY_RELEASE && (
                                <>
                            <label
                                style={{
                                    display: "flex",
                                    alignItems: "flex-start",
                                    gap: 10,
                                    marginTop: 12,
                                    opacity: guaranteeChoiceEnabled ? 1 : 0.6,
                                }}
                            >
                                <input
                                    type="radio"
                                    name="paymentType"
                                    value="guarantee"
                                    checked={paymentType === "guarantee"}
                                    disabled={!guaranteeChoiceEnabled}
                                    onChange={() =>
                                        setPaymentType("guarantee")
                                    }
                                />

                                <span>
            <strong>Гарантийная сделка</strong>

            <small style={{ display: "block" }}>
                Деньги резервируются у платёжного
                партнёра до выполнения условий сделки.
            </small>
        </span>
                            </label>

                            {paymentType === "guarantee" &&
                                !guaranteeEligibility.verified && (
                                    <small>
                                        Для гарантии потребуется подтверждение
                                        личности заказчика.
                                    </small>
                                )}

                            {paymentType === "guarantee" &&
                                !guaranteeEligibility.operational && (
                                    <small>
                                        Гарантийные расчёты находятся
                                        на этапе подключения.
                                    </small>
                                )}
                                </>
                            )}
                        </div>

                        {!CASH_ONLY_RELEASE &&
                            process.env.NODE_ENV === "development" &&
                            paymentType === "guarantee" &&
                            guaranteePreviewKopecks !== null && (
                                <div
                                    className="glass field"
                                    style={{ marginTop: 12 }}
                                >
                                    <strong>
                                        Предварительный расчёт гарантии
                                    </strong>

                                    <small
                                        style={{
                                            display: "block",
                                            marginTop: 8,
                                        }}
                                    >
                                        Демонстрация. Банковские тарифы
                                        пока не подтверждены.
                                        Оплата гарантией отключена.
                                    </small>

                                    {guaranteePreviewLoading ? (
                                        <div style={{ marginTop: 12 }}>
                                            Рассчитываем…
                                        </div>
                                    ) : selectedGuaranteeQuote ? (
                                        <div
                                            style={{
                                                display: "grid",
                                                gap: 8,
                                                marginTop: 12,
                                            }}
                                        >
                                            <div>
                                                Стоимость работы:{" "}
                                                <b>
                                                    {formatGuaranteeRub(
                                                        selectedGuaranteeQuote
                                                            .workPriceKopecks
                                                    )}
                                                </b>
                                            </div>

                                            <div>
                                                Сбор с заказчика:{" "}
                                                <b>
                                                    {formatGuaranteeRub(
                                                        selectedGuaranteeQuote
                                                            .buyerFeeKopecks
                                                    )}
                                                </b>
                                            </div>

                                            <div>
                                                Итого заказчик оплатит:{" "}
                                                <b>
                                                    {formatGuaranteeRub(
                                                        selectedGuaranteeQuote
                                                            .customerTotalKopecks
                                                    )}
                                                </b>
                                            </div>

                                            <div>
                                                Сбор с исполнителя:{" "}
                                                <b>
                                                    {formatGuaranteeRub(
                                                        selectedGuaranteeQuote
                                                            .executorFeeKopecks
                                                    )}
                                                </b>
                                            </div>

                                            <div>
                                                Исполнителю к выплате:{" "}
                                                <b>
                                                    {formatGuaranteeRub(
                                                        selectedGuaranteeQuote
                                                            .executorPayoutKopecks
                                                    )}
                                                </b>
                                            </div>
                                        </div>
                                    ) : (
                                        <small>
                                            Для указанной суммы
                                            предварительный расчёт
                                            недоступен.
                                        </small>
                                    )}
                                </div>
                            )}

                        </details>
                    )}

                    <details className="cc-publication-card cc-publication-promotion">

                        <summary>

                            <span className="cc-publication-promo-icon">

                                <svg
                                    width="23"
                                    height="23"
                                    viewBox="0 0 24 24"
                                    fill="none"
                                    stroke="currentColor"
                                    strokeWidth="1.7"
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                    aria-hidden="true"
                                >
                                    <path d="M12 2c4 3 6 7 6 12l-6 4-6-4c0-5 2-9 6-12Z" />
                                    <circle cx="12" cy="10" r="2" />
                                    <path d="m6 11-3 5 4-1M18 11l3 5-4-1M10 19l2 3 2-3" />
                                </svg>

                            </span>

                            <span className="cc-publication-promo-text">

                                <strong>Продвинуть заказ</strong>

                                <small>
                                    {promotionTotal > 0
                                        ? "Продвижение выбрано"
                                        : `Необязательно · от ${
                                            PROMOTION_PRICES.highlight
                                        } ₽`}
                                </small>

                            </span>

                            {promotionTotal > 0 && (
                                <strong className="cc-publication-promo-price">
                                    {promotionTotal} ₽
                                </strong>
                            )}

                            <ChevronDown size={17} />

                        </summary>

                        <div className="cc-publication-promo-body">

                            <PromotionOptions
                                value={promotion}
                                onChange={setPromotion}
                            />



                        </div>

                    </details>

                    <div className="cc-publication-total">

                        <span>
                            {paymentType === "guarantee"
                                ? "К оплате по гарантии"
                                : "К оплате сейчас"}
                        </span>

                        <strong>
                            {paymentType === "guarantee"
                                ? selectedGuaranteeQuote
                                    ? formatGuaranteeRub(
                                        selectedGuaranteeQuote.customerTotalKopecks +
                                        promotionTotal * 100
                                    )
                                    : "—"
                                : `${promotionTotal} ₽`}
                        </strong>

                    </div>

                    <small className="cc-publication-caption">

                        {paymentType === "guarantee"
                            ? "Предварительный расчёт. Гарантийная оплата пока не подключена."
                            : promotionTotal > 0
                                ? "Сейчас оплачивается только продвижение."
                                : "Публикация бесплатная."}

                    </small>

                </div>

            </OrderWizardStep>
        </OrderWizard>
    );
}

function CreateOrderPage() {
    const { user, loading } =
        useAuth();

    if (loading || !user?.id) {
        return null;
    }

    return (
        <CreateOrderForm
            key={user.id}
            draftUserId={user.id}
        />
    );
}

export default CreateOrderPage;

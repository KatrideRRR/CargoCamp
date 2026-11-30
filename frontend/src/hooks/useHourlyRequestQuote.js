import {
    useState,
    useRef,
    useEffect,
    useCallback,
} from "react";
import axiosInstance from "../utils/axiosInstance";

import {
    isHourlyRequestCandidate,
    isHourlyRequestUiEnabled,
    isValidHourlyRequestQuote,
    getHourlyRequestConsentPayload,
} from "../utils/hourlyRequestQuote";

export default function useHourlyRequestQuote({
    order,
    proposedSum,
    open,
}) {
    const [quote, setQuote] = useState(null);
    const [accepted, setAccepted] = useState(false);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState("");

    const generationRef = useRef(0);
    const pendingRef = useRef(false);

    const orderId = order?.id;
    const amount = Number(proposedSum);

    const enabled =
        open &&
        isHourlyRequestUiEnabled() &&
        isHourlyRequestCandidate(order);

    const invalidatePendingQuote = useCallback(() => {
        generationRef.current++;
        pendingRef.current = false;
    }, []);

    const reset = useCallback(() => {
        invalidatePendingQuote();

        setQuote(null);
        setAccepted(false);
        setLoading(false);
        setError("");
    }, [invalidatePendingQuote]);

    useEffect(() => {
        reset();

        return invalidatePendingQuote;

    }, [
        orderId,
        amount,
        open,
        enabled,
        reset,
        invalidatePendingQuote,
    ]);

    const currentQuote =
        enabled &&
        isValidHourlyRequestQuote(
            quote,
            {
                orderId,
                proposedSum: amount,
            }
        )
            ? quote
            : null;

    const loadQuote = async () => {
        if (!enabled || pendingRef.current) {
            return false;
        }

        if (
            !Number.isSafeInteger(amount) ||
            amount < 1 ||
            amount > 300000
        ) {
            setError(
                "Укажите сумму от 1 до 300 000 ₽"
            );

            return false;
        }

        const generation =
            ++generationRef.current;

        pendingRef.current = true;

        setLoading(true);
        setError("");
        setAccepted(false);
        setQuote(null);

        try {
            const response = await axiosInstance.post(
                `/orders/${orderId}/hourly-quote`,
                {
                    proposedSum: amount,
                }
            );

            if (
                generation !== generationRef.current
            ) {
                return false;
            }

            const result = response.data;

            if (
                result?.success !== true ||
                !isValidHourlyRequestQuote(
                    result.quote,
                    {
                        orderId,
                        proposedSum: amount,
                    }
                )
            ) {
                throw new Error(
                    "Сервер вернул некорректные условия оплаты"
                );
            }

            setQuote(result.quote);

            return true;

        } catch (requestError) {
            if (
                generation === generationRef.current
            ) {
                setError(
                    requestError.response?.data?.message ||
                    requestError.message ||
                    "Не удалось рассчитать тариф"
                );
            }

            return false;

        } finally {
            if (
                generation === generationRef.current
            ) {
                pendingRef.current = false;
                setLoading(false);
            }
        }
    };

    const getPayload = () => {
        if (!enabled) {
            return {};
        }

        return getHourlyRequestConsentPayload({
            quote: currentQuote,
            accepted,
            orderId,
            proposedSum: amount,
        });
    };

    return {
        enabled,
        quote: currentQuote,

        accepted:
            Boolean(currentQuote) && accepted,

        loading,
        error,

        reset,
        loadQuote,
        getPayload,

        setAccepted,

        ready:
            !enabled ||
            (
                Boolean(currentQuote) &&
                accepted &&
                !loading
            ),
    };
}

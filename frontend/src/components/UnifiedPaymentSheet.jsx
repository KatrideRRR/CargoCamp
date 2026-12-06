import { CardBindingAgreement } from "./AgreementModal";
import React, {
    useEffect,
    useRef,
    useState,
} from "react";

import { Capacitor } from "@capacitor/core";
import BottomSheet from "./ui/BottomSheet";

import "../styles/unifiedPaymentSheet.css";

const PURPOSE_TITLES = {
    premium: "Оплата Premium",
    debt: "Погашение задолженности",
    promotion: "Оплата продвижения",
};

export default function UnifiedPaymentSheet({
    open,
    onClose,
    onConfirm,
    purpose,
    amount,
    paymentService,
    savedCard = null,
}) {
    const [capabilities, setCapabilities] =
        useState(null);

    const [accounts, setAccounts] =
        useState([]);

    const [banks, setBanks] =
        useState([]);

    const [selection, setSelection] =
        useState("redirect");

    const [bankId, setBankId] =
        useState("");

    const [methodId, setMethodId] =
        useState(null);

    const [saveAccount, setSaveAccount] =
        useState(false);

    const [search, setSearch] =
        useState("");

    const [loading, setLoading] =
        useState(false);

    const [banksLoading, setBanksLoading] =
        useState(false);

    const [submitting, setSubmitting] =
        useState(false);

    const [error, setError] =
        useState("");

    const submitLock = useRef(false);

    const available =
        capabilities?.purposes?.[purpose] || {};

    const platform = Capacitor.getPlatform();

    useEffect(() => {
        if (!open) return undefined;

        let active = true;

        setCapabilities(null);
        setAccounts([]);
        setBanks([]);
        setSelection("redirect");
        setBankId("");
        setMethodId(null);
        setSaveAccount(false);
        setSearch("");
        setError("");
        setLoading(true);

        Promise.all([
            paymentService.getCapabilities(),
            paymentService.getSavedAccounts()
                .catch(() => ({
                    accounts: [],
                    loadFailed: true,
                })),
        ])
            .then(([settings, saved]) => {
                if (!active) return;

                if (settings?.success === false) {
                    throw new Error(
                        "Не удалось получить способы оплаты"
                    );
                }

                setCapabilities(settings);
                setAccounts(saved.accounts || []);

                if (saved.loadFailed || saved.success === false) {
                    setError(
                        "Не удалось загрузить сохранённые счета. " +
                        "Можно выбрать другой способ оплаты."
                    );
                }
            })
            .catch(error => {
                if (active) {
                    setError(
                        error.message ||
                        "Не удалось загрузить способы оплаты"
                    );
                }
            })
            .finally(() => {
                if (active) setLoading(false);
            });

        return () => {
            active = false;
        };
    }, [open, paymentService]);

    useEffect(() => {
        if (
            !open ||
            selection !== "sbp" ||
            !available.sbp
        ) {
            return undefined;
        }

        let active = true;

        setBankId("");
        setBanks([]);
        setBanksLoading(true);
        setError("");

        paymentService.getBanks({
            platform,
            binding: saveAccount,
        })
            .then(result => {
                if (!active) return;

                if (result?.success === false) {
                    throw new Error(
                        "Не удалось загрузить банки"
                    );
                }

                setBanks(result.banks || []);
            })
            .catch(() => {
                if (active) {
                    setError(
                        "Не удалось загрузить список банков"
                    );
                }
            })
            .finally(() => {
                if (active) {
                    setBanksLoading(false);
                }
            });

        return () => {
            active = false;
        };
    }, [
        open,
        selection,
        saveAccount,
        platform,
        available.sbp,
        paymentService,
    ]);

    function choose(value, id = null) {
        setSelection(value);
        setMethodId(id);
        setError("");
        setSaveAccount(false);
        setBankId("");
    }

    async function confirm() {
        if (
            submitLock.current ||
            loading ||
            !capabilities
        ) {
            return;
        }

        if (selection === "sbp" && !bankId) {
            setError("Выберите банк");
            return;
        }

        if (
            selection === "saved_sbp" &&
            !methodId
        ) {
            setError("Выберите банковский счёт");
            return;
        }

        let paymentMode = selection;

        if (
            selection === "sbp" &&
            saveAccount
        ) {
            paymentMode = "sbp_bind";
        }

        if (
            selection === "redirect" &&
            saveAccount
        ) {
            paymentMode = "redirect_bind";
        }

        submitLock.current = true;
        setSubmitting(true);
        setError("");

        try {
            await onConfirm({
                provider: "tbank",
                paymentMode,
                platform,

                nspkBankId:
                    selection === "sbp"
                        ? bankId
                        : null,

                savedPaymentMethodId:
                    selection === "saved_sbp"
                        ? methodId
                        : null,

                agreementConfirmed:
                    saveAccount === true,
            });
        } catch (error) {
            setError(
                error?.response?.data?.error ||
                error.message ||
                "Не удалось начать оплату"
            );
        } finally {
            submitLock.current = false;
            setSubmitting(false);
        }
    }

    if (!open) return null;

    const filteredBanks = banks.filter(bank =>
        String(bank.name || "")
            .toLowerCase()
            .includes(
                search.trim().toLowerCase()
            )
    );

    const canSave =
        (
            selection === "sbp" &&
            available.sbpBinding
        ) ||
        (
            selection === "redirect" &&
            purpose === "premium"
        );

    const disabled =
        loading ||
        submitting ||
        !capabilities ||
        (
            selection === "sbp" &&
            (
                banksLoading ||
                !bankId
            )
        ) ||
        (
            selection === "saved_sbp" &&
            !methodId
        );

    return (
        <BottomSheet
            open={open}
            onClose={() => {
                if (!submitting) onClose();
            }}
            busy={submitting}
            showCloseButton={false}
            className="cc-unified-payment-panel"
            ariaLabel={PURPOSE_TITLES[purpose] || "Оплата"}
        >
            <section className="cc-payment-sheet">
                

                <header className="cc-payment-header">
                    <h2 id="cc-payment-title">
                        {PURPOSE_TITLES[purpose] ||
                            "Оплата"}
                    </h2>

                    <button
                        type="button"
                        className="cc-payment-close"
                        disabled={submitting}
                        onClick={onClose}
                        aria-label="Закрыть"
                    >
                        ×
                    </button>
                </header>

                <div className="cc-payment-content">
                    {amount != null && (
                        <div className="cc-payment-total">
                            <span>К оплате</span>

                            <strong>
                                {Number(amount)
                                    .toLocaleString("ru-RU")} ₽
                            </strong>
                        </div>
                    )}

                    {loading && (
                        <div className="cc-payment-hint">
                            Загрузка способов оплаты…
                        </div>
                    )}

                    {!loading && capabilities && (
                        <>
                            <div className="cc-payment-label">
                                Способ оплаты
                            </div>

                            <button
                                type="button"
                                disabled={submitting}
                                className={
                                    "cc-payment-option " +
                                    (
                                        selection === "redirect"
                                            ? "is-selected"
                                            : ""
                                    )
                                }
                                onClick={() =>
                                    choose("redirect")
                                }
                            >
                                <div>
                                    <strong>
                                        Банковская карта
                                    </strong>

                                    <small>
                                        Оплата на странице банка
                                    </small>
                                </div>

                                <span className="cc-payment-radio" />
                            </button>

                            {available.savedCard &&
                                savedCard && (
                                <button
                                    type="button"
                                    disabled={submitting}
                                    className={
                                        "cc-payment-option " +
                                        (
                                            selection === "saved_card"
                                                ? "is-selected"
                                                : ""
                                        )
                                    }
                                    onClick={() =>
                                        choose("saved_card")
                                    }
                                >
                                    <div>
                                        <strong>
                                            {savedCard.mask ||
                                                "Сохранённая карта"}
                                        </strong>

                                        <small>
                                            Сохранённая карта
                                        </small>
                                    </div>

                                    <span className="cc-payment-radio" />
                                </button>
                            )}

                            {available.sbp && (
                                <button
                                    type="button"
                                    disabled={submitting}
                                    className={
                                        "cc-payment-option " +
                                        (
                                            selection === "sbp"
                                                ? "is-selected"
                                                : ""
                                        )
                                    }
                                    onClick={() => choose("sbp")}
                                >
                                    <div>
                                        <strong>
                                            СБП
                                        </strong>

                                        <small>
                                            Через приложение вашего банка
                                        </small>
                                    </div>

                                    <span className="cc-payment-radio" />
                                </button>
                            )}

                            {available.savedSbp &&
                                accounts.map(account => {
                                    const id =
                                        account.id;

                                    return (
                                        <button
                                            key={id}
                                            type="button"
                                            disabled={submitting}
                                            className={
                                                "cc-payment-option " +
                                                (
                                                    selection ===
                                                        "saved_sbp" &&
                                                    methodId === id
                                                        ? "is-selected"
                                                        : ""
                                                )
                                            }
                                            onClick={() =>
                                                choose(
                                                    "saved_sbp",
                                                    id
                                                )
                                            }
                                        >
                                            <div>
                                                <strong>
                                                    {account.bankName ||
                                                        "Банковский счёт"}
                                                </strong>

                                                <small>
                                                    Сохранённый счёт СБП
                                                </small>
                                            </div>

                                            <span className="cc-payment-radio" />
                                        </button>
                                    );
                                })}

                            {canSave && selection === "redirect" && (
                                <CardBindingAgreement
                                    checked={saveAccount}
                                    onCheckedChange={setSaveAccount}
                                    disabled={submitting}
                                />
                            )}

{canSave && selection === "sbp" && (
                                <label className="cc-payment-consent">
                                    <input
                                        type="checkbox"
                                        checked={saveAccount}
                                        disabled={submitting}
                                        onChange={event =>
                                            setSaveAccount(
                                                event.target.checked
                                            )
                                        }
                                    />

                                    <div>
                                        <strong>
                                            Сохранить способ оплаты
                                        </strong>

                                        <small>
                                            Для следующих покупок.
                                            Автосписание комиссии
                                            подключается отдельно.
                                        </small>
                                    </div>
                                </label>
                            )}

                            {selection === "sbp" && (
                                <div className="cc-payment-banks">
                                    <div className="cc-payment-label">
                                        Выберите банк
                                    </div>

                                    <input
                                        type="search"
                                        placeholder="Поиск банка"
                                        value={search}
                                        disabled={submitting}
                                        onChange={event =>
                                            setSearch(
                                                event.target.value
                                            )
                                        }
                                    />

                                    <div className="cc-payment-bank-list">
                                        {banksLoading && (
                                            <p>
                                                Загрузка банков…
                                            </p>
                                        )}

                                        {!banksLoading &&
                                            filteredBanks.map(bank => (
                                            <button
                                                key={bank.bankId}
                                                type="button"
                                                disabled={submitting}
                                                className={
                                                    "cc-payment-bank " +
                                                    (
                                                        bankId ===
                                                        bank.nspkBankId
                                                            ? "is-selected"
                                                            : ""
                                                    )
                                                }
                                                onClick={() =>
                                                    setBankId(
                                                        bank.nspkBankId
                                                    )
                                                }
                                            >
                                                {bank.logo && (
                                                    <img
                                                        src={
                                                            /^[0-9]{12}$/.test(
                                                                bank.nspkBankId || ""
                                                            )
                                                                ? `https://api.cargocamp.ru/api/tbank-payments/sbp/logo/${bank.nspkBankId}`
                                                                : bank.logo
                                                        }
                                                        onError={event => {
                                                            event.currentTarget.style.display = "none";
                                                        }}
                                                        alt=""
                                                        loading="lazy"
                                                    />
                                                )}

                                                <span className="cc-payment-bank-name">
                                                    {bank.name}
                                                </span>

                                                <span className="cc-payment-radio" />
                                            </button>
                                        ))}
                                    </div>
                                </div>
                            )}
                        </>
                    )}

                    {error && (
                        <div
                            className="cc-payment-error"
                            role="alert"
                        >
                            {error}
                        </div>
                    )}
                </div>

                <footer className="cc-payment-footer">
                    <button
                        type="button"
                        className="cc-payment-submit"
                        disabled={disabled}
                        onClick={confirm}
                    >
                        {submitting
                            ? "Подготовка оплаты…"
                            : amount != null
                                ? `Оплатить ${Number(amount)
                                    .toLocaleString("ru-RU")} ₽`
                                : "Перейти к оплате"}
                    </button>

                    <small>
                        Безопасная оплата через Т-Банк
                    </small>
                </footer>
            </section>
        </BottomSheet>
    );
}

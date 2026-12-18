import React, {
    useCallback,
    useEffect,
    useId,
    useRef,
    useState,
} from "react";

import Modal from "react-modal";
import { Capacitor } from "@capacitor/core";
import {
    motion,
    useMotionValue,
    animate,
    useReducedMotion,
} from "framer-motion";

import { X } from "lucide-react";

import "../../styles/ui.css";

const CLOSE_TIMEOUT = 280;

let backgroundLockCount = 0;
let restoreBackground = null;

function lockSheetBackground() {
    const root = document.getElementById("root");

    if (!root) {
        return () => {};
    }

    backgroundLockCount += 1;

    if (backgroundLockCount === 1) {
        const scrollX = window.scrollX;
        const scrollY = window.scrollY;

        const properties = [
            "position",
            "top",
            "left",
            "right",
            "width",
            "height",
            "overflow",
            "pointer-events",
            "touch-action",
        ];

        const previous = properties.map(property => ({
            property,
            value: root.style.getPropertyValue(property),
            priority: root.style.getPropertyPriority(property),
        }));

        const wasInert = root.hasAttribute("inert");

        const styles = {
            position: "fixed",
            top: `-${scrollY}px`,
            left: `-${scrollX}px`,
            right: "0",
            width: "100%",
            height: "auto",
            overflow: "hidden",
            "pointer-events": "none",
            "touch-action": "none",
        };

        Object.entries(styles).forEach(([property, value]) => {
            root.style.setProperty(
                property,
                value,
                "important"
            );
        });

        root.setAttribute("inert", "");

        const preventBackgroundScroll = event => {
            if (
                !event.target.closest?.(
                    ".cc-sheet-portal, .ReactModalPortal"
                )
            ) {
                if (event.cancelable) {
                    event.preventDefault();
                }
            }
        };

        document.addEventListener(
            "touchmove",
            preventBackgroundScroll,
            { passive: false, capture: true }
        );

        restoreBackground = () => {
            document.removeEventListener(
                "touchmove",
                preventBackgroundScroll,
                true
            );

            previous.forEach(({property, value, priority}) => {
                if (value) {
                    root.style.setProperty(
                        property,
                        value,
                        priority
                    );
                } else {
                    root.style.removeProperty(property);
                }
            });

            if (!wasInert) {
                root.removeAttribute("inert");
            }

            window.scrollTo(scrollX, scrollY);
        };
    }

    let released = false;

    return () => {
        if (released) return;
        released = true;

        backgroundLockCount = Math.max(
            0,
            backgroundLockCount - 1
        );

        if (backgroundLockCount === 0) {
            restoreBackground?.();
            restoreBackground = null;
        }
    };
}


const BottomSheet = ({
                         open = false,
                         onClose,
                         title,
                         description,
                         children,
                         footer,
                         fixedContent = null,
                         dismissible = true,
                         busy = false,
                         showCloseButton = true,
                         closeOnBackdrop = true,
                         closeOnSwipe = true,
                         fullHeight = false,
                         nativeKeyboardLayout = false,
                         className = "",
                         ariaLabel = "Дополнительные действия",
                     }) => {
    const titleId = useId();
    const descriptionId = useId();

    const reducedMotion = useReducedMotion();

    const panelRef = useRef(null);

    const [viewport, setViewport] = useState(null);

    const useNativeKeyboardLayout =
        nativeKeyboardLayout &&
        Capacitor.getPlatform() === "ios";

    const isMobileWebWizard =
        Capacitor.getPlatform() === "web" &&
        !Capacitor.isNativePlatform() &&
        className.split(" ").includes("cc-order-wizard") &&
        typeof window.matchMedia === "function" &&
        window.matchMedia("(max-width: 768px) and (pointer: coarse)").matches;

    const webKeyboardOpen =
        isMobileWebWizard &&
        viewport?.keyboardOpen === true;

    const canDismiss =
        dismissible &&
        !busy &&
        typeof onClose === "function";

    const requestClose = useCallback(() => {
        if (!canDismiss) return;

        onClose();
    }, [canDismiss, onClose]);

    /*
     * VisualViewport помогает корректно размещать
     * шторку при открытой мобильной клавиатуре.
     */
    useEffect(() => {
        if (!open || useNativeKeyboardLayout) {
            return undefined;
        }

        const visualViewport = window.visualViewport;

        if (!visualViewport) return undefined;

        let expandedHeight = Math.max(
            window.innerHeight,
            visualViewport.height
        );

        const updateViewport = () => {
            expandedHeight = Math.max(
                expandedHeight,
                window.innerHeight,
                visualViewport.height
            );

            const focused = document.activeElement;

            const editing = Boolean(
                focused &&
                panelRef.current?.contains(focused) &&
                focused.matches(
                    'textarea, [contenteditable="true"], ' +
                    'input:not([type="checkbox"]):not([type="radio"])' +
                    ':not([type="file"]):not([type="button"])' +
                    ':not([type="range"]):not([type="submit"])'
                ) &&
                !focused.readOnly &&
                !focused.disabled
            );

            const keyboardOpen =
                isMobileWebWizard &&
                editing &&
                Math.abs((visualViewport.scale || 1) - 1) < 0.02 &&
                expandedHeight - visualViewport.height > 120;

            const bottom = Math.max(
                0,
                window.innerHeight -
                visualViewport.height -
                visualViewport.offsetTop
            );

            setViewport({
                height: visualViewport.height,
                bottom,
                keyboardOpen,
            });
        };

        updateViewport();

        visualViewport.addEventListener(
            "resize",
            updateViewport
        );

        visualViewport.addEventListener(
            "scroll",
            updateViewport
        );

        window.addEventListener(
            "resize",
            updateViewport
        );

        let focusFrame = 0;

        const updateAfterFocus = () => {
            cancelAnimationFrame(focusFrame);
            focusFrame = requestAnimationFrame(updateViewport);
        };

        if (isMobileWebWizard) {
            document.addEventListener("focusin", updateAfterFocus);
            document.addEventListener("focusout", updateAfterFocus);
        }

        return () => {
            visualViewport.removeEventListener(
                "resize",
                updateViewport
            );

            visualViewport.removeEventListener(
                "scroll",
                updateViewport
            );

            window.removeEventListener(
                "resize",
                updateViewport
            );

            if (isMobileWebWizard) {
                document.removeEventListener("focusin", updateAfterFocus);
                document.removeEventListener("focusout", updateAfterFocus);
            }

            cancelAnimationFrame(focusFrame);
            setViewport(null);
        };
    }, [open, useNativeKeyboardLayout, isMobileWebWizard]);

    useEffect(() => {
        if (!open || !webKeyboardOpen) return undefined;

        const frame = requestAnimationFrame(() => {
            const panel = panelRef.current;
            const field = document.activeElement;
            const body = panel?.querySelector(".cc-sheet__body");

            if (!body || !field || !body.contains(field)) return;

            const bounds = body.getBoundingClientRect();
            const input = field.getBoundingClientRect();

            if (input.bottom > bounds.bottom - 12) {
                body.scrollTop += input.bottom - bounds.bottom + 12;
            } else if (input.top < bounds.top + 12) {
                body.scrollTop -= bounds.top - input.top + 12;
            }
        });

        return () => cancelAnimationFrame(frame);
    }, [open, webKeyboardOpen, viewport?.height]);

    useEffect(() => {
        if (!open) return undefined;

        // Мастер создания заказа уже имеет
        // собственный механизм изоляции.
        if (className.split(" ").includes("cc-order-wizard")) {
            return undefined;
        }

        return lockSheetBackground();

    }, [open, className]);

    const sheetOffsetY = useMotionValue(0);

    const swipeStateRef = useRef(null);
    const swipeAnimationRef = useRef(null);
    const suppressClickRef = useRef(0);

    const swipeConfigRef = useRef(null);

    swipeConfigRef.current = {
        canDismiss,
        closeOnSwipe,
        requestClose,
        reducedMotion,
    };

    useEffect(() => {
        if (!open) return undefined;

        sheetOffsetY.set(0);
        swipeStateRef.current = null;
        suppressClickRef.current = 0;

        const resetSheet = () => {
            swipeAnimationRef.current?.stop();

            if (swipeConfigRef.current.reducedMotion) {
                sheetOffsetY.set(0);
                return;
            }

            swipeAnimationRef.current = animate(
                sheetOffsetY,
                0,
                {
                    type: "spring",
                    stiffness: 320,
                    damping: 32,
                    mass: 0.85,
                }
            );
        };

        const begin = (target, x, y, identifier) => {
            const panel = panelRef.current;
            const config = swipeConfigRef.current;

            if (
                !panel ||
                !config.canDismiss ||
                !config.closeOnSwipe ||
                target.closest?.(".cc-sheet") !== panel
            ) {
                return;
            }

            const bounds =
                panel.getBoundingClientRect();

            const relativeY = y - bounds.top;

            if (
                relativeY < 0 ||
                relativeY > bounds.height / 3
            ) {
                return;
            }

            // Карты и специальные элементы
            // сохраняют собственное управление.

            if (target.closest?.(
                ".exo-routeMap, .cc-embedded-map, " +
                "iframe, input[type=range], [data-no-sheet-swipe]"
            )) {
                return;
            }

            // Если содержимое уже прокручено,
            // сначала даём прокрутить его обратно.

            let node = target;

            while (node && node !== panel) {
                if (node.scrollTop > 2) {
                    return;
                }

                node = node.parentElement;
            }

            swipeAnimationRef.current?.stop();

            swipeStateRef.current = {
                identifier,
                x,
                y,
                offset: sheetOffsetY.get(),
                lastY: y,
                lastTime: performance.now(),
                velocity: 0,
                dragging: false,
            };
        };

        const move = (event, x, y) => {
            const gesture = swipeStateRef.current;

            if (!gesture) return;

            if (
                !swipeConfigRef.current.canDismiss ||
                !swipeConfigRef.current.closeOnSwipe
            ) {
                swipeStateRef.current = null;
                resetSheet();
                return;
            }

            const dy = y - gesture.y;
            const dx = Math.abs(x - gesture.x);

            if (!gesture.dragging) {
                if (
                    dy < -4 ||
                    (dx > 6 && dx > Math.abs(dy))
                ) {
                    swipeStateRef.current = null;
                    resetSheet();
                    return;
                }

                if (dy < 3 || dy < dx) {
                    return;
                }

                if (!event.cancelable) {
                    swipeStateRef.current = null;
                    resetSheet();
                    return;
                }

                gesture.dragging = true;
            }

            if (event.cancelable) {
                event.preventDefault();
            }

            const now = performance.now();

            gesture.velocity =
                (y - gesture.lastY) /
                Math.max(1, now - gesture.lastTime) *
                1000;

            gesture.lastY = y;
            gesture.lastTime = now;

            sheetOffsetY.set(
                Math.max(0, gesture.offset + dy)
            );
        };

        const finish = (event, cancelled = false) => {
            const gesture = swipeStateRef.current;

            swipeStateRef.current = null;

            if (!gesture?.dragging) {
                if (gesture) resetSheet();
                return;
            }

            if (event?.cancelable) {
                event.preventDefault();
            }

            // Не активируем кнопку после перетаскивания.

            suppressClickRef.current =
                performance.now() + 400;

            const config = swipeConfigRef.current;

            const distance = sheetOffsetY.get();

            const height =
                panelRef.current
                    ?.getBoundingClientRect().height ||
                window.innerHeight;

            const velocity =
                performance.now() - gesture.lastTime < 100
                    ? gesture.velocity
                    : 0;

            const shouldClose =
                !cancelled &&
                config.canDismiss &&
                config.closeOnSwipe &&
                velocity > -250 &&
                (
                    distance >= Math.min(
                        150,
                        height * 0.25
                    ) ||
                    (
                        distance >= 30 &&
                        velocity >= 600
                    )
                );

            if (!shouldClose) {
                resetSheet();
                return;
            }

            // Используем существующую анимацию
            // закрытия React Modal.
            //
            // Возврат offset нужен также для мастеров,
            // где onClose может открыть подтверждение,
            // не закрывая саму шторку.

            config.requestClose();

            swipeAnimationRef.current?.stop();

            swipeAnimationRef.current = animate(
                sheetOffsetY,
                0,
                {
                    duration: config.reducedMotion
                        ? 0
                        : 0.28,
                    ease: [0.22, 0.61, 0.36, 1],
                }
            );
        };

        const touchStart = event => {
            if (event.touches.length !== 1) {
                finish(event, true);
                return;
            }

            const touch = event.touches[0];

            begin(
                event.target,
                touch.clientX,
                touch.clientY,
                touch.identifier
            );
        };

        const touchMove = event => {
            const gesture = swipeStateRef.current;

            if (!gesture) return;

            if (event.touches.length !== 1) {
                finish(event, true);
                return;
            }

            const touch = Array.from(event.touches)
                .find(item =>
                    item.identifier === gesture.identifier
                );

            if (touch) {
                move(
                    event,
                    touch.clientX,
                    touch.clientY
                );
            }
        };

        const touchEnd = event => {
            const gesture = swipeStateRef.current;

            if (!gesture) return;

            const ended = Array.from(event.changedTouches)
                .some(item =>
                    item.identifier === gesture.identifier
                );

            if (ended) finish(event);
        };

        const touchCancel = event => {
            finish(event, true);
        };

        // Поддержка мыши в веб-версии.

        const mouseDown = event => {
            if (
                event.button !== 0 ||
                event.sourceCapabilities?.firesTouchEvents
            ) {
                return;
            }

            if (
                performance.now() <
                suppressClickRef.current
            ) {
                return;
            }

            begin(
                event.target,
                event.clientX,
                event.clientY,
                "mouse"
            );
        };

        const mouseMove = event => {
            if (
                swipeStateRef.current?.identifier
                !== "mouse"
            ) {
                return;
            }

            move(
                event,
                event.clientX,
                event.clientY
            );
        };

        const mouseUp = event => {
            if (
                swipeStateRef.current?.identifier
                === "mouse"
            ) {
                finish(event);
            }
        };

        const cancelGesture = () => {
            finish(null, true);
        };

        const preventDragClick = event => {
            if (
                panelRef.current?.contains(event.target) &&
                performance.now() <
                    suppressClickRef.current
            ) {
                event.preventDefault();
                event.stopPropagation();
                suppressClickRef.current = 0;
            }
        };

        const listeners = [
            ["touchstart", touchStart, true],
            ["touchmove", touchMove, false],
            ["touchend", touchEnd, false],
            ["touchcancel", touchCancel, false],
            ["mousedown", mouseDown, true],
            ["mousemove", mouseMove, false],
            ["mouseup", mouseUp, false],
            ["click", preventDragClick, false],
        ];

        listeners.forEach(
            ([type, handler, passive]) => {
                document.addEventListener(
                    type,
                    handler,
                    {
                        capture: true,
                        passive,
                    }
                );
            }
        );

        window.addEventListener(
            "blur",
            cancelGesture
        );

        return () => {
            listeners.forEach(([type, handler]) => {
                document.removeEventListener(
                    type,
                    handler,
                    true
                );
            });

            window.removeEventListener(
                "blur",
                cancelGesture
            );

            swipeAnimationRef.current?.stop();
            swipeStateRef.current = null;
        };

    }, [open, sheetOffsetY]);

    const handleAfterOpen = () => {
        panelRef.current?.focus({
            preventScroll: true,
        });
    };

    const overlayStyle = !useNativeKeyboardLayout && viewport
        ? {
            height: `${viewport.height}px`,
            bottom: `${viewport.bottom}px`,
            top: "auto",
        }
        : {};

    return (
        <Modal
            isOpen={open}
            onRequestClose={requestClose}
            onAfterOpen={handleAfterOpen}
            closeTimeoutMS={
                reducedMotion ? 0 : CLOSE_TIMEOUT
            }
            shouldCloseOnEsc={canDismiss}
            shouldCloseOnOverlayClick={
                canDismiss && closeOnBackdrop
            }
            shouldFocusAfterRender
            shouldReturnFocusAfterClose
            preventScroll
            ariaHideApp
            aria={{
                labelledby: title
                    ? titleId
                    : undefined,
                describedby: description
                    ? descriptionId
                    : undefined,
            }}
            contentLabel={
                title ? undefined : ariaLabel
            }
            bodyOpenClassName="cc-sheet-open"
            portalClassName="cc-sheet-portal"
            overlayClassName={{
                base: "cc-sheet-overlay",
                afterOpen:
                    "cc-sheet-overlay--after-open",
                beforeClose:
                    "cc-sheet-overlay--before-close",
            }}
            className={{
                base: fullHeight
                    ? "cc-sheet-container cc-sheet-container--full-height"
                    : "cc-sheet-container",
                afterOpen:
                    "cc-sheet-container--after-open",
                beforeClose:
                    "cc-sheet-container--before-close",
            }}
            style={{
                overlay: overlayStyle,
            }}
        >
            <motion.div
                ref={panelRef}
                style={{ y: sheetOffsetY }}
                tabIndex={-1}
                className={[
                    "cc-sheet",
                    fullHeight && "cc-sheet--full-height",
                    webKeyboardOpen && "cc-web-keyboard-open",
                    className,
                ]
                    .filter(Boolean)
                    .join(" ")}

            >
                <div
                    className="cc-sheet__grab-area"
                    aria-hidden="true"

                >
                    <span className="cc-sheet__handle" />
                </div>

                {(title ||
                    description ||
                    (showCloseButton &&
                        canDismiss)) && (
                    <header className="cc-sheet__header">
                        <div className="cc-sheet__heading">
                            {title && (
                                <h2
                                    id={titleId}
                                    className="cc-sheet__title"
                                >
                                    {title}
                                </h2>
                            )}

                            {description && (
                                <p
                                    id={descriptionId}
                                    className="cc-sheet__description"
                                >
                                    {description}
                                </p>
                            )}
                        </div>

                        {showCloseButton &&
                            canDismiss && (
                                <button
                                    type="button"
                                    className="cc-sheet__close"
                                    aria-label="Закрыть"
                                    onClick={requestClose}
                                >
                                    <X
                                        size={20}
                                        aria-hidden="true"
                                    />
                                </button>
                            )}
                    </header>
                )}

                {fixedContent && (
                    <div className="cc-sheet__fixed-content">
                        {fixedContent}
                    </div>
                )}

                <div
                    className="cc-sheet__body"
                    aria-busy={busy || undefined}
                >
                    {children}
                </div>

                {footer && (
                    <footer className="cc-sheet__footer">
                        {footer}
                    </footer>
                )}
            </motion.div>
        </Modal>
    );
};

export default BottomSheet;

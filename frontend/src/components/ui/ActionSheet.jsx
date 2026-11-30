import React from "react";

import BottomSheet from "./BottomSheet";
import Button from "./Button";

import "../../styles/actionSheet.css";

const ActionSheet = ({
                         open = false,
                         onClose,
                         title,
                         description,
                         icon,
                         tone = "neutral",
                         children,
                         actions = [],
                         busy = false,
                         dismissible = true,
                     }) => {
    return (
        <BottomSheet
            open={open}
            onClose={onClose}
            title={title}
            description={description}
            busy={busy}
            dismissible={dismissible}
            className="cc-action-sheet"
            footer={
                actions.length > 0 ? (
                    <div className="cc-action-sheet__actions">
                        {actions.map((action, index) => (
                            <Button
                                key={action.key || index}
                                fullWidth
                                variant={
                                    action.variant ||
                                    "primary"
                                }
                                onClick={action.onClick}
                                disabled={
                                    busy ||
                                    action.disabled
                                }
                                loading={action.loading}
                                leftIcon={action.icon}
                            >
                                {action.label}
                            </Button>
                        ))}
                    </div>
                ) : null
            }
        >
            <div className="cc-action-sheet__content">

                {icon && (
                    <div
                        className={
                            "cc-action-sheet__icon " +
                            `cc-action-sheet__icon--${tone}`
                        }
                        aria-hidden="true"
                    >
                        {icon}
                    </div>
                )}

                {children}

            </div>
        </BottomSheet>
    );
};

export default ActionSheet;
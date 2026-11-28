import {
    normalizeInAppNotification,
    getInAppNotificationTarget,
    shouldSuppressInAppNotification,
} from "./inAppNotifications";

const NOW =
    Date.parse(
        "2026-11-28T10:00:00.000Z"
    );

const notification = {
    id: 101,

    userId: 7,

    type: "new_message",

    title: "Новое сообщение",

    body: "Здравствуйте!",

    orderId: 45,

    orderType: "regular",

    messageId: 555,

    isRead: false,

    createdAt:
        new Date(NOW)
            .toISOString(),
};

describe(
    "In-app notifications",
    () => {
        test(
            "normalizes fresh notification",
            () => {
                const result =
                    normalizeInAppNotification(
                        notification,
                        7,
                        NOW
                    );

                expect(result)
                    .toMatchObject({
                        key:
                            "notification:101",

                        notificationId:
                            101,

                        userId: "7",

                        type:
                            "new_message",

                        orderId: 45,

                        orderType:
                            "regular",
                    });
            }
        );

        test(
            "ignores notification for another user",
            () => {
                expect(
                    normalizeInAppNotification(
                        notification,
                        9,
                        NOW
                    )
                ).toBeNull();
            }
        );

        test(
            "ignores already read notification",
            () => {
                expect(
                    normalizeInAppNotification(
                        {
                            ...notification,

                            isRead: true,
                        },
                        7,
                        NOW
                    )
                ).toBeNull();
            }
        );

        test(
            "ignores old notification",
            () => {
                expect(
                    normalizeInAppNotification(
                        {
                            ...notification,

                            createdAt:
                                new Date(
                                    NOW - 180000
                                ).toISOString(),
                        },
                        7,
                        NOW
                    )
                ).toBeNull();
            }
        );

        test(
            "ignores malformed notification",
            () => {
                expect(
                    normalizeInAppNotification(
                        null,
                        7,
                        NOW
                    )
                ).toBeNull();
            }
        );

        test(
            "preserves existing mandatory order dialogs",
            () => {
                for (const type of [
                    "order_request",
                    "order_completed",
                    "review_needed",
                    "express_cancelled",
                ]) {
                    expect(
                        normalizeInAppNotification(
                            {
                                ...notification,
                                type,
                            },
                            7,
                            NOW
                        )
                    ).toBeNull();
                }
            }
        );

        test(
            "opens correct order chat",
            () => {
                expect(
                    getInAppNotificationTarget(
                        notification,
                        7
                    )
                ).toBe(
                    "/messages/regular/45"
                );
            }
        );

        test(
            "opens express chat",
            () => {
                expect(
                    getInAppNotificationTarget(
                        {
                            ...notification,

                            orderType:
                                "express",
                        },
                        7
                    )
                ).toBe(
                    "/messages/express/45"
                );
            }
        );

        test(
            "suppresses message notification in current chat",
            () => {
                expect(
                    shouldSuppressInAppNotification(
                        notification,
                        "/messages/regular/45"
                    )
                ).toBe(true);
            }
        );

        test(
            "shows message notification in another chat",
            () => {
                expect(
                    shouldSuppressInAppNotification(
                        notification,
                        "/messages/regular/46"
                    )
                ).toBe(false);
            }
        );

        test(
            "opens order after successful debt payment",
            () => {
                expect(
                    getInAppNotificationTarget(
                        {
                            ...notification,

                            type:
                                "debt_order_request_sent",
                        },
                        7
                    )
                ).toBe(
                    "/order/45"
                );
            }
        );

        test(
            "opens profile verification",
            () => {
                expect(
                    getInAppNotificationTarget(
                        {
                            ...notification,

                            type:
                                "vehicle_verification",
                        },
                        7
                    )
                ).toBe(
                    "/profile?section=verification"
                );
            }
        );

        test(
            "does not trust arbitrary notification URLs",
            () => {
                expect(
                    getInAppNotificationTarget(
                        {
                            type: "unknown",

                            data: {
                                url:
                                    "https://example.test",
                            },
                        },
                        7
                    )
                ).toBeNull();
            }
        );
    }
);
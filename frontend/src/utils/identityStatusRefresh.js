export function subscribeToIdentityStatusChanges({
    socket,
    onRefresh,
    windowTarget = window,
    documentTarget = document,
}) {
    const refresh = () => {
        onRefresh();
    };

    const refreshWhenVisible = () => {
        if (
            documentTarget.visibilityState === "visible"
        ) {
            refresh();
        }
    };

    socket.on("identityStatusChanged", refresh);
    socket.on("connect", refresh);

    windowTarget.addEventListener(
        "focus",
        refresh
    );

    windowTarget.addEventListener(
        "appPullToRefresh",
        refresh
    );

    documentTarget.addEventListener(
        "visibilitychange",
        refreshWhenVisible
    );

    return () => {
        socket.off("identityStatusChanged", refresh);
        socket.off("connect", refresh);

        windowTarget.removeEventListener(
            "focus",
            refresh
        );

        windowTarget.removeEventListener(
            "appPullToRefresh",
            refresh
        );

        documentTarget.removeEventListener(
            "visibilitychange",
            refreshWhenVisible
        );
    };
}

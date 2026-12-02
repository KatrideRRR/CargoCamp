import React from "react";

import "../styles/ChatErrorBoundary.css";

export default class ChatErrorBoundary
    extends React.Component {

    constructor(props) {
        super(props);

        this.state = {
            failed: false,
            revision: 0,
        };
    }

    static getDerivedStateFromError() {
        return {
            failed: true,
        };
    }

    componentDidCatch(error) {
        // Не записываем сообщения переписки,
        // токены и персональные данные.
        console.error(
            "[CargoCamp] Chat rendering failed:",
            error?.name || "Error"
        );
    }

    retry = () => {
        this.setState(previous => ({
            failed: false,
            revision: previous.revision + 1,
        }));
    };

    render() {
        if (this.state.failed) {
            return (
                <div
                    className="cc-chat-recovery"
                    role="alert"
                >
                    <div className="cc-chat-recovery__card">
                        <strong>
                            Не удалось открыть чат
                        </strong>

                        <p>
                            Попробуйте открыть переписку
                            ещё раз.
                        </p>

                        <button
                            type="button"
                            onClick={this.retry}
                        >
                            Повторить
                        </button>

                        <button
                            type="button"
                            className="cc-chat-recovery__back"
                            onClick={this.props.onBack}
                        >
                            Вернуться назад
                        </button>
                    </div>
                </div>
            );
        }

        return (
            <React.Fragment key={this.state.revision}>
                {this.props.children}
            </React.Fragment>
        );
    }
}

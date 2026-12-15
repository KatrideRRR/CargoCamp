const path = require("path");
const fs = require("fs");
const dotenv = require("dotenv");

const envFile = fs.existsSync(
    path.resolve(__dirname, ".env.local")
)
    ? ".env.local"
    : ".env";

// Сначала загружаем настройки.
// Только потом подключаем сервисы.
dotenv.config({
    path: path.resolve(__dirname, envFile),
});

console.log(
    `✅ Загружен файл окружения: ${envFile}`
);

const {
    notifySystemError,
    flushSystemErrorSummaries,
    initializeIncidentJournal,
} = require("./services/adminNotificationService");

initializeIncidentJournal?.();

const {
    createHttpErrorObserver,
} = require("./services/operationalErrorMonitor");


const {
    createMutationAuditObserver,
} = require("./middlewares/mutationAuditObserver");


process.on("unhandledRejection", (reason) => {
    console.error("Unhandled Promise Rejection");

    void notifySystemError({
        module: "node",
        phase: "unhandled_rejection",
        severity: "high",
        error:
            reason instanceof Error
                ? reason
                : {
                    name: "UnhandledRejection",
                    code: "UNHANDLED_REJECTION",
                },
    });
});

let fatalErrorInProgress = false;

process.on("uncaughtException", (error) => {
    if (fatalErrorInProgress) return;

    fatalErrorInProgress = true;

    console.error(
        "Uncaught Exception:",
        error?.code || error?.name || "Error"
    );

    // При необратимом сбое процесс должен
    // завершиться и быть перезапущен supervisor.
    const exitTimer = setTimeout(() => {
        process.exit(1);
    }, 3000);

    void notifySystemError({
        module: "node",
        phase: "uncaught_exception",
        severity: "critical",
        error,
    }).finally(() => {
        clearTimeout(exitTimer);
        process.exit(1);
    });
});

const express = require("express");
const bodyParser = require("body-parser");
const cors = require("cors");
const http = require("http");
const jwt = require("jsonwebtoken");

const {uploadsRoot, contractsRoot,} = require("./config/storagePaths");
const publicUploadsPath = fs.realpathSync(uploadsRoot);
const privateContractsPath = fs.realpathSync(contractsRoot);
const relativeContractsPath = path.relative(publicUploadsPath, privateContractsPath);

const contractsInsideUploads =
    relativeContractsPath === "" ||
    (
        relativeContractsPath !== ".." &&
        !relativeContractsPath.startsWith(
            `..${path.sep}`
        ) &&
        !path.isAbsolute(relativeContractsPath)
    );

if (contractsInsideUploads) {
    throw new Error(
        "SECURITY: CONTRACTS_DIR не должен находиться внутри UPLOADS_DIR"
    );
}

const makeActionLogger = require("./utils/actionLogger");
const { initializeSocket } = require("./socket");
const orderRoutes = require("./routes/orders");
const authRoutes = require("./routes/auth");
const messagesRoutes = require("./routes/messages");
const categoryRouter = require("./routes/category");
const adminRoutes = require("./routes/admin");
const payments = require("./routes/payments");
const guaranteeQuoteRoutes = require("./routes/guaranteeQuotes");
const authenticateUser = require("./middlewares/userAuth");
const {CURRENT_OFFER,} = require("./services/publicOfferConsentService");
const {createOfferGuard,} = require("./services/publicOfferAccessPolicy");
const disputeRoutes = require("./routes/disputes");
const expressOrdersRoutes = require("./routes/expressorders");
const logActionMiddleware = require("./middlewares/logActionMiddleware");
const allowedOrigins = require("./config/allowedOrigins");
const tbankPaymentsRoutes = require("./routes/tbankPayments");
const paymentCardsRoutes = require("./routes/paymentCards");
const pushTokensRoutes = require("./routes/pushTokens");
const supportRoutes = require("./routes/support");
const benefitsRoutes = require("./routes/benefits");
const adminSupportRoutes = require("./routes/adminSupport");
const adminBenefitsRoutes = require("./routes/adminBenefits");
const identityRoutes = require("./routes/identity");
const adminIdentityRoutes = require("./routes/adminIdentity");
const verifiedContractsRoutes = require("./routes/verifiedContracts");
const signatureAgreementRoutes = require("./routes/signatureAgreement");
const contractSigningRoutes = require("./routes/contractSigning");
const actAcceptanceRoutes = require("./routes/actAcceptance");
const actRemediationRoutes = require("./routes/actRemediation");
const orderChangesRoutes = require("./routes/orderChanges");
const adminPepRoutes = require("./routes/adminPep");
const orderCompletionFlowRoutes = require("./routes/orderCompletionFlow");
const publicOfferRoutes = require("./routes/publicOffer");
const personalDataConsentRoutes = require("./routes/personalDataConsents");
const accountDeletionRoutes = require("./routes/accountDeletion");
const db = require("./models");
const sequelize = require("./config/database");

const uploadsDir = path.join(__dirname, "uploads");
const ordersUploadsDir = path.join(uploadsDir, "orders");

if (!fs.existsSync(uploadsDir)) {
    fs.mkdirSync(uploadsDir, { recursive: true });
}
if (!fs.existsSync(ordersUploadsDir)) {
    fs.mkdirSync(ordersUploadsDir, { recursive: true });
}

db.Sequelize = sequelize.constructor;
db.sequelize = sequelize;

const app = express();


app.use(
    createHttpErrorObserver({
        notifySystemError,
    })
);

// Минимальный публичный endpoint для
// независимого контроля доступности Node.js.
app.get("/healthz", (req, res) => {
    return res.status(200).json({
        status: "ok",
    });
});

app.use(
    express.json({
        verify: (req, res, buf) => {
            req.rawBody = buf;
        },
    })
);

const server = http.createServer(app);
const io = initializeSocket(server);

app.locals.io = io;

const { logAction } = makeActionLogger({ db });
app.locals.logAction = logAction;
app.set("logAction", logAction);


app.use(
    createMutationAuditObserver({
        write: (entry) =>
            db.ActionLog.create(entry),

        report: (error) =>
            notifySystemError({
                module: "mysql",
                phase: "mutation_action_log",
                severity: "high",
                error,
            }),
    })
);

app.use(logActionMiddleware);
app.use((req, res, next) => {
    req.logAction = typeof logAction === "function" ? logAction : async () => {};
    next();
});

const corsOptions = {
    origin: allowedOrigins,
    methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS", "PATCH"],
    allowedHeaders: ["Content-Type", "Authorization"],
    credentials: true,
};

app.set("etag", false);

app.use("/api", (req, res, next) => {
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
    res.setHeader("Pragma", "no-cache");
    res.setHeader("Expires", "0");
    res.setHeader("Surrogate-Control", "no-store");
    next();
});

app.use(cors(corsOptions));
app.options("*", cors(corsOptions));

app.use(bodyParser.json());
app.use("/uploads/upload-document", async (req, res, next) => {
        try {
            if (
                req.method !== "GET" &&
                req.method !== "HEAD"
            ) {
                return res.sendStatus(405);
            }

            const fileName = String(
                req.path || ""
            ).replace(/^\/+/, "");

            // Только один обычный файл.
            // Поддиректории и произвольные имена запрещены.
            if (
                fileName.includes("/") ||
                !/^\d+_\d+\.(jpg|jpeg|png|webp)$/i.test(
                    fileName
                )
            ) {
                return res.sendStatus(404);
            }

            const publicPath =
                `/uploads/upload-document/${fileName}`;

            const vehicleOwner =
                await db.User.findOne({
                    where: {
                        vehiclePhoto: publicPath,
                    },

                    attributes: [
                        "id",
                        "documentPhotos",
                    ],
                });

            // Не является действующим фото автомобиля.
            if (!vehicleOwner) {
                return res.sendStatus(404);
            }

            const legacyDocuments =
                Array.isArray(
                    vehicleOwner.documentPhotos
                )
                    ? vehicleOwner.documentPhotos
                    : [];

            /*
             * Если файл одновременно указан
             * как старый паспортный документ,
             * запрещаем его выдачу.
             *
             * Это возможно из-за совпадений
             * имён в прежнем механизме загрузки.
             */
            const isIdentityDocument =
                legacyDocuments.some((entry) => {
                    const savedName = String(
                        entry || ""
                    );

                    return (
                        savedName === fileName ||
                        savedName === publicPath ||
                        savedName.endsWith(
                            `/${fileName}`
                        )
                    );
                });

            if (isIdentityDocument) {
                return res.sendStatus(404);
            }

            res.setHeader(
                "X-Content-Type-Options",
                "nosniff"
            );

            return next();

        } catch (error) {
            console.error(
                "Ошибка проверки публичного файла:",
                error
            );

            return res.sendStatus(500);
        }
    });
app.use("/uploads", express.static(uploadsRoot, {
        dotfiles: "deny",

        setHeaders: (res) => {
            res.setHeader(
                "X-Content-Type-Options",
                "nosniff"
            );
        },
    }));
app.use("/contracts", (req, res) => {
    res.setHeader(
        "Cache-Control",
        "no-store, no-cache, must-revalidate"
    );

    res.setHeader(
        "X-Content-Type-Options",
        "nosniff"
    );

    return res.sendStatus(404);
});

console.log("Uploads directory:", uploadsRoot);
console.log("Contracts directory:", contractsRoot);


app.use(
    "/api",
    createOfferGuard({
        authenticate: authenticateUser,
        currentOffer: CURRENT_OFFER,

        findAcceptance: async (userId, offer) =>
            db.PublicOfferAcceptance.findOne({
                attributes: ["id"],
                where: {
                    userId,
                    offerVersion: offer.version,
                    offerSha256: offer.sha256,
                },
            }),
    })
);

app.use("/api/account-deletion", accountDeletionRoutes);
app.use("/api/legal/consents", personalDataConsentRoutes);
app.use("/api/contracts/acts", actRemediationRoutes);
app.use("/api/contracts/acts", actAcceptanceRoutes);
app.use("/api/contracts/signing", contractSigningRoutes);
app.use("/api/contracts/e-sign", signatureAgreementRoutes);
app.use("/api/contracts", verifiedContractsRoutes);
app.use("/api/orders", orderCompletionFlowRoutes(io));
app.use("/api/orders", orderRoutes(io));
app.use("/api/order-changes", orderChangesRoutes);
app.use("/api/disputes", disputeRoutes);
app.use("/api/auth", authRoutes);
app.use("/api/legal/offer", publicOfferRoutes);
app.use("/api/messages", messagesRoutes);
app.use("/api/category", categoryRouter);
app.use("/api/identity", identityRoutes);
app.use("/api/admin/identity", adminIdentityRoutes);
app.use("/api/admin/pep", adminPepRoutes);
app.use("/api/admin/mobile/session", require("./routes/adminMobileSession"));
app.use("/api/admin/notifications", require("./routes/adminNotifications"));
app.use("/api/admin/tasks", require("./routes/adminTasks"));
app.use("/api/admin", adminRoutes);
app.use("/api/admin/account-deletion", require("./routes/adminAccountDeletion"));
app.use("/api/payments/guarantee", guaranteeQuoteRoutes);
app.use("/api/payments", payments);
app.use("/api/express", expressOrdersRoutes);
app.use("/api/tbank-payments", tbankPaymentsRoutes);
app.use("/api/payment-cards", paymentCardsRoutes);
app.use("/api/push", pushTokensRoutes);
app.use("/api/support", supportRoutes);
app.use("/api/admin/support", adminSupportRoutes);
app.use("/api/benefits", benefitsRoutes);
app.use("/api/admin/benefits", adminBenefitsRoutes);

app.post("/api/token", (req, res) => {
    const { token } = req.body;

    if (!token) return res.sendStatus(401);

    jwt.verify(token, process.env.REFRESH_SECRET, (err, user) => {
        if (err) return res.sendStatus(403);

        const accessToken = jwt.sign(
            { id: user.id },
            process.env.ACCESS_SECRET,
            { expiresIn: "15m" }
        );

        res.json({ accessToken });
    });
});

app.use((error, req, res, next) => {

    console.error(
        "Unhandled Express error:",
        error?.code || error?.name || "Error"
    );

    res.locals.cargoCampErrorReported = true;

    void notifySystemError({
        error,
        req,
        phase: "express_unhandled",
    });


    return res.status(
        Number(error?.status) || 500
    ).json({
        success: false,
        message:
            process.env.NODE_ENV === "production"
                ? "Внутренняя ошибка сервера"
                : error?.message ||
                "Внутренняя ошибка сервера",
    });
});


const monitoringSummaryTimer = setInterval(() => {
    void flushSystemErrorSummaries();
}, 60_000);

monitoringSummaryTimer.unref?.();


const PORT = process.env.PORT;
const {
    recoverDebtPayments,
} = require("./services/debtPaymentReconciliationService");

const DEBT_PAYMENT_RECOVERY_INTERVAL =
    60 * 1000;

let debtRecoveryInProgress = false;

async function runDebtPaymentRecovery() {
    if (debtRecoveryInProgress) {
        return;
    }

    debtRecoveryInProgress = true;

    try {
        const result =
            await recoverDebtPayments({
                limit: 30,
            });

        if (
            result.processed > 0 ||
            result.errors > 0
        ) {
            console.info(
                "[DebtRecovery]",
                {
                    processed:
                    result.processed,

                    errors:
                    result.errors,
                }
            );
        }

    } catch (error) {
        console.error(
            "[DebtRecovery] Recovery failed:",
            {
                code:
                    error?.code ||
                    error?.name ||
                    "Error",
            }
        );

    } finally {
        debtRecoveryInProgress = false;
    }
}

const debtPaymentRecoveryTimer =
    setInterval(
        () => {
            void runDebtPaymentRecovery();
        },
        DEBT_PAYMENT_RECOVERY_INTERVAL
    );

debtPaymentRecoveryTimer.unref();

const SBP_BINDING_RECOVERY_INTERVAL =
    60 * 1000;

async function runSbpBindingRecovery() {

    try {
        const {
            recoverPendingSbpBindings,
        } = require(
            "./services/tbankSbpBindingRecoveryService"
        );

        const result =
            await recoverPendingSbpBindings({
                limit: 20,
            });

        if (
            !result.skipped &&
            result.selected > 0
        ) {
            console.info(
                "[SbpBindingRecovery]",
                {
                    selected: result.selected,
                    checked: result.checked,
                    saved: result.saved,
                    waiting: result.waiting,
                    failed: result.failed,
                }
            );
        }

    } catch {
        console.error(
            "[SbpBindingRecovery] Recovery failed"
        );
    }
}

const sbpBindingRecoveryTimer = setInterval(
    () => {
        void runSbpBindingRecovery();
    },
    SBP_BINDING_RECOVERY_INTERVAL
);

sbpBindingRecoveryTimer.unref();


const {
    recoverDebtBusinessCashExports,
} = require("./services/debtBusinessCashExportService");

async function runDebtBusinessCashRecovery() {
    try {
        const result =
            await recoverDebtBusinessCashExports({
                limit: 10,
            });

        if (
            result.exported > 0 ||
            result.errors > 0
        ) {
            console.info(
                "[DebtBusinessCash]",
                {
                    exported:
                    result.exported,

                    errors:
                    result.errors,
                }
            );
        }

    } catch (error) {
        console.error(
            "[DebtBusinessCash] Recovery failed:",
            {
                code:
                    error?.code ||
                    error?.name ||
                    "Error",
            }
        );
    }
}

const debtBusinessCashTimer =
    setInterval(
        () => {
            void runDebtBusinessCashRecovery();
        },
        60 * 1000
    );

debtBusinessCashTimer.unref();

const {
    recoverPaymentEmails,
} = require("./services/paymentEmailService");

async function runPaymentEmailRecovery() {
    try {
        const result = await recoverPaymentEmails();

        if (result.sent || result.errors) {
            console.info("[PaymentEmail]", {
                sent: result.sent,
                errors: result.errors,
            });
        }
    } catch (error) {
        console.error("[PaymentEmail] Recovery failed");

        void notifySystemError({
            module: "payments.email",
            phase: "recovery",
            severity: "medium",
            error: {
                name: "PaymentEmailRecoveryError",
                code: "PAYMENT_EMAIL_RECOVERY_FAILED",
            },
        });
    }
}

const paymentEmailTimer = setInterval(
    () => {
        void runPaymentEmailRecovery();
    },
    30 * 1000
);

paymentEmailTimer.unref();

const {
    recoverRejectedCharges,
} = require("./services/tbankRejectedChargeQueue");

async function runRejectedChargeRecovery() {
    try {
        await recoverRejectedCharges();
    } catch {
        console.error("[RejectedChargeRecovery] Recovery failed");
    }
}

const rejectedChargeTimer = setInterval(
    () => {
        void runRejectedChargeRecovery();
    },
    60 * 1000
);

rejectedChargeTimer.unref();

const {
    recoverAdminNotificationDeliveries,
} = require("./services/adminNotificationDeliveryService");

const {
    recoverAdminVerificationNotifications,
} = require("./services/adminVerificationNotificationRecovery");

const {
    recoverAdminResourceTasks,
} = require("./services/adminResourceTaskRecovery");

const {
    recoverAdminSupportTasks,
} = require("./services/adminSupportTaskRecovery");

let adminNotificationRecoveryRunning = false;

async function runAdminNotificationRecovery() {
    if (adminNotificationRecoveryRunning) return;

    adminNotificationRecoveryRunning = true;

    try {
        try {
            await recoverAdminVerificationNotifications();
        } catch (error) {
            console.error(
                "[AdminNotifications] verification recovery failed:",
                error?.code || error?.name || "Error"
            );
        }

        try {
            await recoverAdminResourceTasks();
        } catch (error) {
            console.error(
                "[AdminTasks] resource recovery failed:",
                error?.code || error?.name || "Error"
            );
        }

        try {
            await recoverAdminSupportTasks();
        } catch (error) {
            console.error(
                "[AdminTasks] support recovery failed:",
                error?.code || error?.name || "Error"
            );
        }

        try {
            await recoverAdminNotificationDeliveries();
        } catch (error) {
            console.error(
                "[AdminNotifications] delivery worker failed:",
                error?.code || error?.name || "Error"
            );
        }
    } finally {
        adminNotificationRecoveryRunning = false;
    }
}

const adminNotificationTimer = setInterval(
    runAdminNotificationRecovery,
    15000
);

adminNotificationTimer.unref();

server.listen(PORT, "0.0.0.0", () => {
    runAdminNotificationRecovery();

    void runRejectedChargeRecovery();

    void runPaymentEmailRecovery();

    void runDebtPaymentRecovery();

    void runDebtBusinessCashRecovery();

    console.log(
        `Server running on http://0.0.0.0:${PORT}`
    );
});
"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { Sequelize, DataTypes, QueryTypes, Op } = require("sequelize");
const express = require("express");

const {
    loadIsolatedRouter,
} = require("../helpers/loadIsolatedRouter");

test("Admin user activity: real MySQL statistics and reviews", async () => {
    const sequelize = new Sequelize(
        "cc_chat_test_only",
        "cc_chat_test",
        "cc_chat_test_local_only",
        {
            host: "127.0.0.1",
            port: 13316,
            dialect: "mysql",
            logging: false,
            pool: {
                max: 1,
                min: 0,
            },
        }
    );

    let server;

    try {
        const [identity] = await sequelize.query(`
            SELECT
                @@hostname AS hostName,
                DATABASE() AS dbName,
                CURRENT_USER() AS loginName
        `, {
            type: QueryTypes.SELECT,
        });

        assert.equal(
            identity.hostName,
            "cc-chat-mysql-test"
        );

        assert.equal(
            identity.dbName,
            "cc_chat_test_only"
        );

        assert.ok(
            identity.loginName.startsWith("cc_chat_test@")
        );

        const User = sequelize.define("ActivityTestUser", {
            id: {
                type: DataTypes.INTEGER,
                primaryKey: true,
            },
            username: DataTypes.STRING,
            rating: DataTypes.DECIMAL(3, 1),
        }, {
            tableName: "tmp_admin_activity_users",
            timestamps: false,
        });

        const orderFields = () => ({
            id: {
                type: DataTypes.INTEGER,
                primaryKey: true,
            },
            creatorId: DataTypes.INTEGER,
            executorId: DataTypes.INTEGER,
            status: DataTypes.STRING,
        });

        const Order = sequelize.define(
            "ActivityTestOrder",
            orderFields(),
            {
                tableName: "tmp_admin_activity_orders",
                timestamps: false,
            }
        );

        const ExpressOrder = sequelize.define(
            "ActivityTestExpressOrder",
            orderFields(),
            {
                tableName: "tmp_admin_activity_express",
                timestamps: false,
            }
        );

        // Use the real review model from the repository.
        const OrderReview = require(
            "../../models/OrderReview"
        )(sequelize);

        await sequelize.query(`
            CREATE TEMPORARY TABLE tmp_admin_activity_users (
                id INT PRIMARY KEY,
                username VARCHAR(255),
                rating DECIMAL(3,1)
            )
        `);

        for (const table of [
            "tmp_admin_activity_orders",
            "tmp_admin_activity_express",
        ]) {
            await sequelize.query(`
                CREATE TEMPORARY TABLE ${table} (
                    id INT PRIMARY KEY,
                    creatorId INT NOT NULL,
                    executorId INT NULL,
                    status VARCHAR(32) NOT NULL
                )
            `);
        }

        await sequelize.query(`
            CREATE TEMPORARY TABLE order_reviews (
                id INT AUTO_INCREMENT PRIMARY KEY,
                orderId INT NOT NULL,
                orderType ENUM('regular','express')
                    NOT NULL DEFAULT 'regular',
                fromUserId INT NOT NULL,
                toUserId INT NOT NULL,
                rating TINYINT NOT NULL,
                text TEXT NULL,
                createdAt DATETIME NOT NULL,
                updatedAt DATETIME NOT NULL
            )
        `);

        await User.bulkCreate([
            { id: 1, username: "Synthetic admin" },
            { id: 3, username: "Synthetic user", rating: 4.1 },
            { id: 4, username: "Synthetic participant" },
            { id: 5, username: "Synthetic empty profile" },
        ]);

        await Order.bulkCreate([
            {
                id: 1,
                creatorId: 3,
                executorId: 4,
                status: "completed",
            },
            {
                id: 2,
                creatorId: 4,
                executorId: 3,
                status: "completed",
            },
            {
                id: 3,
                creatorId: 3,
                executorId: 3,
                status: "completed",
            },
            {
                id: 4,
                creatorId: 3,
                status: "pending",
            },
            {
                id: 5,
                creatorId: 4,
                executorId: 4,
                status: "completed",
            },
        ]);

        await ExpressOrder.bulkCreate([
            {
                id: 1,
                creatorId: 3,
                executorId: 4,
                status: "completed",
            },
            {
                id: 2,
                creatorId: 4,
                executorId: 3,
                status: "completed",
            },
            {
                id: 3,
                creatorId: 3,
                executorId: 4,
                status: "cancelled",
            },
            {
                id: 4,
                creatorId: 4,
                executorId: 3,
                status: "in_progress",
            },
        ]);

        await OrderReview.bulkCreate([
            {
                orderId: 1,
                orderType: "regular",
                fromUserId: 4,
                toUserId: 3,
                rating: 5,
                text: "Synthetic review",
            },
            {
                orderId: 1,
                orderType: "express",
                fromUserId: 4,
                toUserId: 3,
                rating: 4,
                text: null,
            },
            {
                orderId: 2,
                fromUserId: 3,
                toUserId: 4,
                rating: 3,
                text: "Outgoing review",
            },
        ]);

        const router = loadIsolatedRouter("admin.js", {
            express,

            "../middlewares/adminAuth": {
                authMiddleware(req, res, next) {
                    const token = req.headers.authorization;

                    if (!token) {
                        return res.sendStatus(401);
                    }

                    req.user = {
                        id: 1,
                        role: token === "Bearer test-admin"
                            ? "admin"
                            : "user",
                    };

                    next();
                },

                adminMiddleware(req, res, next) {
                    if (req.user.role !== "admin") {
                        return res.sendStatus(403);
                    }

                    next();
                },
            },

            jsonwebtoken: {},

            "node-geocoder": () => ({}),

            sequelize: { Op },

            "../utils/launchPaymentPolicy":
                require("../../utils/launchPaymentPolicy"),

            "../services/notificationService": {
                notifyUser: async () => {},
            },

            "../models": {
                User,
                Order,
                ExpressOrder,
                OrderReview,
                sequelize,
                Message: {},
                Category: {},
                Subcategory: {},
                Service: {},
                Dispute: {},
                ActionLog: {},
            },

            bcrypt: {},

            "../services/recommendedPriceService": {},

            "../services/authSessionService": {},

            "../utils/adminSessionCookie":
                require("../../utils/adminSessionCookie"),

            "../utils/adminRoleSafety":
                require("../../utils/adminRoleSafety"),

            "../services/vehicleVerificationService": {},
        });

        const app = express();

        app.use(express.json());
        app.use("/api/admin", router);

        await new Promise((resolve, reject) => {
            server = app.listen(0, "127.0.0.1", resolve);
            server.once("error", reject);
        });

        const base =
            `http://127.0.0.1:${server.address().port}/api/admin`;

        async function get(path, token = "test-admin") {
            return fetch(base + path, {
                headers: token
                    ? { Authorization: `Bearer ${token}` }
                    : {},
            });
        }

        const response = await get("/users/3/profile-summary");

        assert.equal(response.status, 200);

        assert.deepEqual(await response.json(), {
            success: true,
            completedOrders: 5,
            totalOrders: 8,
            completedRegular: 3,
            completedExpress: 2,
            regularTotal: 4,
            expressTotal: 4,
            reviewsCount: 2,
        });

        console.log("OK: actual MySQL order counters");

        const reviewsResponse = await get("/users/3/reviews");

        assert.equal(reviewsResponse.status, 200);

        const reviewData = await reviewsResponse.json();

        assert.equal(reviewData.reviews.length, 2);
        assert.equal(Number(reviewData.user.rating), 4.1);

        assert.deepEqual(
            reviewData.reviews.map(row => row.orderType).sort(),
            ["express", "regular"]
        );

        assert.ok(
            reviewData.reviews.every(row => row.fromUserId === 4)
        );

        console.log("OK: actual received reviews");

        const emptyResponse = await get("/users/5/profile-summary");

        assert.equal(emptyResponse.status, 200);

        const empty = await emptyResponse.json();

        assert.equal(empty.completedOrders, 0);
        assert.equal(empty.totalOrders, 0);
        assert.equal(empty.reviewsCount, 0);

        console.log("OK: empty profile counters");

        assert.equal(
            (await get("/users/3/profile-summary", null)).status,
            401
        );

        assert.equal(
            (await get("/users/3/reviews", "test-user")).status,
            403
        );

        assert.equal(
            (await get("/users/999/profile-summary")).status,
            404
        );

        console.log("OK: access restrictions");

    } finally {
        if (server) {
            await new Promise(resolve => {
                server.close(resolve);
                server.closeAllConnections?.();
            });
        }

        await sequelize.close();
    }
});

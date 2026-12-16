module.exports = (sequelize, DataTypes) => {
    const ExpressOrder = sequelize.define(
        'ExpressOrder',
        {
            id: {
                type: DataTypes.INTEGER.UNSIGNED,
                primaryKey: true,
                autoIncrement: true,
            },

            /* === Участники === */
            creatorId: {
                type: DataTypes.INTEGER.UNSIGNED,
                allowNull: false,
                field: 'creator_id',
            },

            creatorSocialBenefitAtCreation: {
                type: DataTypes.BOOLEAN,
                allowNull: true,
                defaultValue: null,
                field: "creator_social_benefit_at_creation",
            },

            executorId: {
                type: DataTypes.INTEGER.UNSIGNED,
                allowNull: true,
                field: 'executor_id',
            },

            recipientPhone: {
                type: DataTypes.STRING(16),
                allowNull: true,
                field: 'recipient_phone',
            },

            executorVehicleBrand: {
                type: DataTypes.STRING(100),
                allowNull: true,
                field: "executor_vehicle_brand",
            },

            executorVehicleModel: {
                type: DataTypes.STRING(100),
                allowNull: true,
                field: "executor_vehicle_model",
            },

            executorVehicleColor: {
                type: DataTypes.STRING(100),
                allowNull: true,
                field: "executor_vehicle_color",
            },

            executorVehiclePlate: {
                type: DataTypes.STRING(30),
                allowNull: true,
                field: "executor_vehicle_plate",
            },

            executorVehiclePhoto: {
                type: DataTypes.STRING(255),
                allowNull: true,
                field: "executor_vehicle_photo",
            },

            /* === Тип заказа === */
            type: {
                type: DataTypes.ENUM('taxi', 'courier'),
                allowNull: false,
            },

            /* === Точка А (откуда) === */
            fromAddress: {
                type: DataTypes.STRING(255),
                allowNull: false,
                field: 'from_address',
            },
            fromLat: {
                type: DataTypes.DECIMAL(10, 7),
                allowNull: false,
                field: 'from_lat',
            },
            fromLng: {
                type: DataTypes.DECIMAL(10, 7),
                allowNull: false,
                field: 'from_lng',
            },

            /* === Точка Б (куда) === */
            toAddress: {
                type: DataTypes.STRING(255),
                allowNull: false,
                field: 'to_address',
            },
            toLat: {
                type: DataTypes.DECIMAL(10, 7),
                allowNull: false,
                field: 'to_lat',
            },
            toLng: {
                type: DataTypes.DECIMAL(10, 7),
                allowNull: false,
                field: 'to_lng',
            },

            /* === Расчёты маршрута === */
            distanceKm: {
                type: DataTypes.DECIMAL(6, 2),
                allowNull: true,
                field: 'distance_km',
            },
            estimatedTimeMin: {
                type: DataTypes.INTEGER,
                allowNull: true,
                field: 'estimated_time_min',
            },

            /* === Ценообразование === */
            basePrice: {
                type: DataTypes.INTEGER,
                allowNull: false,
                defaultValue: 0,
                field: 'base_price',
            },
            pricePerKm: {
                type: DataTypes.INTEGER,
                allowNull: false,
                defaultValue: 0,
                field: 'price_per_km',
            },
            totalPrice: {
                type: DataTypes.INTEGER,
                allowNull: false,
                field: 'total_price',
            },

            /* === Оплата === */
            paymentType: {
                type: DataTypes.ENUM('cash', 'guarantee'),
                allowNull: false,
                field: 'payment_type',
            },

            dealStatus: {
                type: DataTypes.ENUM('none', 'funds_held', 'captured', 'cancelled'),
                allowNull: false,
                defaultValue: 'none',
                field: 'deal_status',
            },

            /* === Статусы поездки === */
            status: {
                type: DataTypes.ENUM(
                    'created',
                    'reserved',
                    'accepted',
                    'on_the_way_to_A',
                    'arrived_at_A',
                    'waiting_at_A',
                    'picked_up',
                    'in_progress',
                    'completed',
                    'cancelled'
                ),
                allowNull: false,
                defaultValue: 'created',
            },

            reservationSourceOrderId: {
                type: DataTypes.INTEGER.UNSIGNED,
                allowNull: true,
                field: "reservation_source_order_id",
            },

            reservationApprovedAt: {
                type: DataTypes.DATE(3),
                allowNull: true,
                field: "reservation_approved_at",
            },

            reservationActivatedAt: {
                type: DataTypes.DATE(3),
                allowNull: true,
                field: "reservation_activated_at",
            },
            /* === Детали === */
            subcategory: {
                type: DataTypes.STRING(100),
                allowNull: true,
            },

            description: {
                type: DataTypes.TEXT,
                allowNull: true,
            },

            /* === Тайминги === */
            waitingStartedAt: {
                type: DataTypes.DATE,
                allowNull: true,
                field: 'waiting_started_at',
            },
            pickedUpAt: {
                type: DataTypes.DATE,
                allowNull: true,
                field: 'picked_up_at',
            },
            arrivedAt: {
                type: DataTypes.DATE,
                allowNull: true,
                field: 'arrived_at',
            },
            startedAt: {
                type: DataTypes.DATE,
                allowNull: true,
                field: 'started_at',
            },
            completedAt: {
                type: DataTypes.DATE,
                allowNull: true,
                field: 'completed_at',
            },
            creatorHidden: {
                type: DataTypes.BOOLEAN,
                allowNull: false,
                defaultValue: false,
            },
            creatorHiddenAt: {
                type: DataTypes.DATE,
                allowNull: true,
            },
            adminDeleted: {
                type: DataTypes.BOOLEAN,
                allowNull: false,
                defaultValue: false,
            },
            adminDeletedAt: {
                type: DataTypes.DATE,
                allowNull: true,
            },
            adminDeletedById: {
                type: DataTypes.INTEGER,
                allowNull: true,
            },

            recommendedPrice: {
                type: DataTypes.INTEGER,
                allowNull: true,
                field: "recommended_price",
            },

            pricingVersion: {
                type: DataTypes.INTEGER,
                allowNull: false,
                defaultValue: 1,
                field: "pricing_version",
            },

            commissionKopecks: {
                type: DataTypes.INTEGER,
                allowNull: false,
                defaultValue: 0,
                field: "commission_kopecks",
            },

            commissionStatus: {
                type: DataTypes.ENUM(
                    "none",
                    "paid",
                    "debt",
                    "waived"
                ),
                allowNull: false,
                defaultValue: "none",
                field: "commission_status",
            },

            commissionChargedAt: {
                type: DataTypes.DATE,
                allowNull: true,
                field: "commission_charged_at",
            },

        },
        {
            tableName: 'express_orders',
            defaultScope: {
                attributes: { exclude: ['recipientPhone'] },
            },
            underscored: true,
            timestamps: true,
            createdAt: 'created_at',
            updatedAt: 'updated_at',
            indexes: [
                { fields: ['creator_id'] },
                { fields: ['executor_id'] },
                { fields: ['status'] },
                { fields: ['type'] },
            ],
        }
    );

    /* === Ассоциации === */
    ExpressOrder.associate = (models) => {
        ExpressOrder.belongsTo(models.User, {
            foreignKey: 'creatorId',
            as: 'creator',
            onDelete: 'CASCADE',
        });

        ExpressOrder.belongsTo(models.User, {
            foreignKey: 'executorId',
            as: 'executor',
            onDelete: 'SET NULL',
        });
    };

    return ExpressOrder;
};
-- Hourly pricing agreement and final settlement.
-- Existing orders retain their original pricing terms.

ALTER TABLE `orders`
    ADD COLUMN `hourlyAgreement` JSON NULL,
    ADD COLUMN `hourlySettlement` JSON NULL,
    ADD COLUMN `settledPriceKopecks` INT NULL;

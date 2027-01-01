-- The most online bookings a salon takes in 24 hours, when the console sets it.
-- Null: worked out from its professionals (public-booking-caps.ts).
ALTER TABLE "tenants" ADD COLUMN "publicBookingsPerDay" INTEGER;

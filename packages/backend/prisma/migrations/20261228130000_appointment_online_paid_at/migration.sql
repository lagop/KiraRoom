-- When a booking's online payment was taken: the 15 minutes to undo a booking
-- made by mistake count from here, not from when she left to pay.
ALTER TABLE "appointments" ADD COLUMN "onlinePaidAt" TIMESTAMP(3);

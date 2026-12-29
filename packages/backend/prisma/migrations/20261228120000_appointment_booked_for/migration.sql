-- Who an online booking is for, when it is not the client it was matched to
-- (a mother booking for her child with her own phone).
ALTER TABLE "appointments" ADD COLUMN "bookedForName" TEXT;

-- It was written as the first line of the notes ("Reserva a nombre de X"),
-- by online bookings only: moved to its own column.
UPDATE "appointments"
SET "bookedForName" = left(trim(substring(split_part("notes", E'\n', 1) from '^Reserva a nombre de (.+)$')), 100),
    "notes" = nullif(trim(both E'\n' from substr("notes", length(split_part("notes", E'\n', 1)) + 1)), '')
WHERE "source" IN ('online', 'widget')
  AND split_part("notes", E'\n', 1) ~ '^Reserva a nombre de .+$';

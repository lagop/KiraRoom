-- "Depósitos anti-plantón, Próximamente, 5 €/mes": every salon already takes
-- deposits on its plan, so there is nothing to announce or sell. Never
-- purchasable, so nobody has it.
UPDATE "add_ons" SET "isActive" = false, "updatedAt" = CURRENT_TIMESTAMP
WHERE "key" = 'deposits_antinoshow' AND "purchasable" = false;

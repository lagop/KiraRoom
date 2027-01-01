-- What an invoice prints about the exemption of its 0 % lines (RD 1619/2012 art. 6.1.j).
ALTER TABLE "invoices" ADD COLUMN "exemptionNote" TEXT;

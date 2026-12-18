-- A WhatsApp number that Meta has not registered with the Cloud API (error
-- 133010): the panel said "Conectado" while nothing could be sent. Additive.
ALTER TABLE "whatsapp_connections" ADD COLUMN "notRegisteredAt" TIMESTAMP(3);

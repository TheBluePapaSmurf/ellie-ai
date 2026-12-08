-- Optional standing offer per product (Offer JSON from prompt-engine contracts; products module).
ALTER TABLE "products" ADD COLUMN "offer" JSONB;

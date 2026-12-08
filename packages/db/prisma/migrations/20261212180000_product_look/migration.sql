-- Product look: a visual description written from the product's photos (ProductLooks). Generation sends
-- one product photo + this text instead of up to 4 photos. look_source = the photo ids it was written from.
ALTER TABLE "products" ADD COLUMN "look" TEXT;
ALTER TABLE "products" ADD COLUMN "look_source" TEXT;

-- Short spoken product names for images and copy (ProductNames, products module).
ALTER TABLE "products" ADD COLUMN "short_name" TEXT, ADD COLUMN "short_brand" TEXT;

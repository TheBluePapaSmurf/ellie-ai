-- Personal product lists ("Sells well") and the A–Z library sort.

-- CreateTable
CREATE TABLE "product_lists" (
    "id" UUID NOT NULL,
    "user_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "product_lists_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "product_list_items" (
    "list_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "added_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "product_list_items_pkey" PRIMARY KEY ("list_id","product_id")
);

-- CreateIndex
CREATE INDEX "product_lists_user_id_created_at_idx" ON "product_lists"("user_id", "created_at");

-- One list name per user, case-insensitively (not expressible in the Prisma schema).
CREATE UNIQUE INDEX "product_lists_user_name_key" ON "product_lists"("user_id", lower("name"));

-- CreateIndex
CREATE INDEX "product_list_items_product_id_idx" ON "product_list_items"("product_id");

-- CreateIndex
CREATE INDEX "products_user_id_deleted_at_name_id_idx" ON "products"("user_id", "deleted_at", "name", "id");

-- AddForeignKey
ALTER TABLE "product_list_items" ADD CONSTRAINT "product_list_items_list_id_fkey" FOREIGN KEY ("list_id") REFERENCES "product_lists"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_list_items" ADD CONSTRAINT "product_list_items_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;

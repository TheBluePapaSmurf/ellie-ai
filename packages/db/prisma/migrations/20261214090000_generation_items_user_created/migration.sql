-- Usage report on the account page reads a user's items per month.
CREATE INDEX "generation_items_user_id_created_at_idx" ON "generation_items"("user_id", "created_at");

-- The fixed category enum becomes a table so the office can add, rename and hide categories.
ALTER TYPE "ExpenseCategory" RENAME TO "ExpenseCategory_old";

CREATE TABLE "ExpenseCategory" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "name_key" TEXT NOT NULL,
    "hidden" BOOLEAN NOT NULL DEFAULT false,
    "sort_order" INTEGER NOT NULL DEFAULT 100,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ExpenseCategory_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ExpenseCategory_name_key_key" ON "ExpenseCategory"("name_key");

INSERT INTO "ExpenseCategory" ("id", "name", "name_key", "sort_order") VALUES
    ('expcat-salary', 'Salary', 'salary', 10),
    ('expcat-electricity', 'Electricity', 'electricity', 20),
    ('expcat-stationery', 'Stationery', 'stationery', 30),
    ('expcat-maintenance', 'Maintenance', 'maintenance', 40),
    ('expcat-transport', 'Transport', 'transport', 50),
    ('expcat-other', 'Other', 'other', 1000);

ALTER TABLE "Expense" ADD COLUMN "category_id" TEXT;
UPDATE "Expense" SET "category_id" = 'expcat-' || lower("category"::text);
ALTER TABLE "Expense" ALTER COLUMN "category_id" SET NOT NULL;
ALTER TABLE "Expense" DROP COLUMN "category";
DROP TYPE "ExpenseCategory_old";

CREATE INDEX "Expense_category_id_idx" ON "Expense"("category_id");

ALTER TABLE "Expense" ADD CONSTRAINT "Expense_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "ExpenseCategory"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

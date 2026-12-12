CREATE TYPE "ExpenseCategory" AS ENUM ('SALARY', 'ELECTRICITY', 'STATIONERY', 'MAINTENANCE', 'TRANSPORT', 'OTHER');

CREATE TABLE "Expense" (
    "id" TEXT NOT NULL,
    "spent_on" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "category" "ExpenseCategory" NOT NULL,
    "mode" "FeePaymentMode" NOT NULL,
    "paid_to" TEXT,
    "bill_no" TEXT,
    "note" TEXT,
    "created_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "Expense_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "Expense_spent_on_idx" ON "Expense"("spent_on");

ALTER TABLE "Expense" ADD CONSTRAINT "Expense_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

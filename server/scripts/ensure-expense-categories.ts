/**
 * Turns the fixed expense category list into an editable table when `prisma migrate deploy` cannot run.
 * Safe to run again. Run `npm run db:ensure-expenses` first on a database without the Expense table.
 * Usage: npx tsx scripts/ensure-expense-categories.ts
 */
import "dotenv/config";
import { createHash, randomUUID } from "crypto";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const migrationName = "20261211140000_expense_categories";

async function main() {
  await prisma.$transaction(async (tx) => {
    const oldColumn = await tx.$queryRaw<{ n: number }[]>`
      SELECT count(*)::int AS n FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'Expense' AND column_name = 'category'
    `;
    const needsConversion = (oldColumn[0]?.n ?? 0) > 0;

    if (needsConversion) {
      await tx.$executeRawUnsafe(`
DO $$ BEGIN
  ALTER TYPE "ExpenseCategory" RENAME TO "ExpenseCategory_old";
EXCEPTION WHEN undefined_object OR duplicate_object THEN NULL;
END $$`);
    }

    await tx.$executeRawUnsafe(`
CREATE TABLE IF NOT EXISTS "ExpenseCategory" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "name_key" TEXT NOT NULL,
    "hidden" BOOLEAN NOT NULL DEFAULT false,
    "sort_order" INTEGER NOT NULL DEFAULT 100,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ExpenseCategory_pkey" PRIMARY KEY ("id")
)`);
    await tx.$executeRawUnsafe(`
CREATE UNIQUE INDEX IF NOT EXISTS "ExpenseCategory_name_key_key" ON "ExpenseCategory"("name_key")`);
    await tx.$executeRawUnsafe(`
INSERT INTO "ExpenseCategory" ("id", "name", "name_key", "sort_order") VALUES
    ('expcat-salary', 'Salary', 'salary', 10),
    ('expcat-electricity', 'Electricity', 'electricity', 20),
    ('expcat-stationery', 'Stationery', 'stationery', 30),
    ('expcat-maintenance', 'Maintenance', 'maintenance', 40),
    ('expcat-transport', 'Transport', 'transport', 50),
    ('expcat-other', 'Other', 'other', 1000)
ON CONFLICT DO NOTHING`);

    if (needsConversion) {
      await tx.$executeRawUnsafe(`ALTER TABLE "Expense" ADD COLUMN IF NOT EXISTS "category_id" TEXT`);
      await tx.$executeRawUnsafe(
        `UPDATE "Expense" SET "category_id" = 'expcat-' || lower("category"::text) WHERE "category_id" IS NULL`
      );
      await tx.$executeRawUnsafe(`ALTER TABLE "Expense" ALTER COLUMN "category_id" SET NOT NULL`);
      await tx.$executeRawUnsafe(`ALTER TABLE "Expense" DROP COLUMN "category"`);
      await tx.$executeRawUnsafe(`DROP TYPE IF EXISTS "ExpenseCategory_old"`);
    }

    await tx.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "Expense_category_id_idx" ON "Expense"("category_id")`);
    await tx.$executeRawUnsafe(`
DO $$ BEGIN
  ALTER TABLE "Expense" ADD CONSTRAINT "Expense_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "ExpenseCategory"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$`);

    const existing = await tx.$queryRaw<{ migration_name: string }[]>`
      SELECT migration_name FROM "_prisma_migrations" WHERE migration_name = ${migrationName}
    `;
    if (existing.length === 0) {
      const sqlPath = path.join(__dirname, `../prisma/migrations/${migrationName}/migration.sql`);
      const checksum = createHash("sha256").update(fs.readFileSync(sqlPath, "utf8")).digest("hex");
      const now = new Date();
      await tx.$executeRaw`
        INSERT INTO "_prisma_migrations" (id, checksum, finished_at, migration_name, logs, rolled_back_at, started_at, applied_steps_count)
        VALUES (${randomUUID()}, ${checksum}, ${now}, ${migrationName}, NULL, NULL, ${now}, 1)
      `;
      console.log("Recorded migration:", migrationName);
    }
  });
  console.log("Expense categories ready");
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());

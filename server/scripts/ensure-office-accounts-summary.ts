/**
 * Adds the office accounts-summary flag when `prisma migrate deploy` cannot run.
 * Existing office logins stay hidden until admin turns the flag on.
 * Usage: npx tsx scripts/ensure-office-accounts-summary.ts
 */
import "dotenv/config";
import { createHash, randomUUID } from "crypto";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const migrationName = "20261218170000_office_accounts_summary";

async function main() {
  await prisma.$executeRawUnsafe(`
ALTER TABLE "Office" ADD COLUMN IF NOT EXISTS "can_see_accounts_summary" BOOLEAN NOT NULL DEFAULT false`);

  const existing = await prisma.$queryRaw<{ migration_name: string }[]>`
    SELECT migration_name FROM "_prisma_migrations" WHERE migration_name = ${migrationName}
  `;
  if (existing.length === 0) {
    const sqlPath = path.join(__dirname, `../prisma/migrations/${migrationName}/migration.sql`);
    const checksum = createHash("sha256").update(fs.readFileSync(sqlPath, "utf8")).digest("hex");
    const now = new Date();
    await prisma.$executeRaw`
      INSERT INTO "_prisma_migrations" (id, checksum, finished_at, migration_name, logs, rolled_back_at, started_at, applied_steps_count)
      VALUES (${randomUUID()}, ${checksum}, ${now}, ${migrationName}, NULL, NULL, ${now}, 1)
    `;
    console.log("Recorded migration:", migrationName);
  }
  console.log("Office accounts-summary flag ready");
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());

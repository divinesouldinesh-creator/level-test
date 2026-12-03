import type { PrismaClient } from "@prisma/client";
import { istDayKey } from "./engagementCalendar.js";
import { academicYearKey, monthPeriodKey, postDueMonthlyCharges } from "./fees.js";

const RETRY_MS = 60_000;
const MAX_WAIT_MS = 86_400_000;

export function nextFeeMonthStart(now: Date): number {
  const [year, month] = monthPeriodKey(istDayKey(now)).split("-").map(Number);
  // `month` is 1-based, so this is the next month in Date.UTC.
  return Date.UTC(year, month, 1) - (5 * 60 + 30) * 60_000;
}

export async function rollOverMonthlyFees(db: PrismaClient, now = new Date()) {
  const today = istDayKey(now);
  const academicYear = academicYearKey(today);
  const throughPeriod = monthPeriodKey(today);
  let after: string | undefined;
  const failures: unknown[] = [];

  while (true) {
    const accounts: { id: string }[] = await db.feeAccount.findMany({
      where: {
        billingMode: "MONTHLY",
        members: { some: {} },
        // A student lookup can create an empty default account before any fee is agreed.
        OR: [{ discountEffectiveFrom: { not: null } }, { charges: { some: { kind: "MONTHLY" } } }],
        ...(after ? { id: { gt: after } } : {}),
      },
      orderBy: { id: "asc" },
      take: 100,
      select: { id: true },
    });
    if (!accounts.length) break;
    for (const { id } of accounts) {
      try {
        await postDueMonthlyCharges(db, id, academicYear, throughPeriod, { pruneFuture: false });
      } catch (error) {
        failures.push(new Error(`Could not post monthly fees for account ${id}`, { cause: error }));
      }
    }
    after = accounts[accounts.length - 1]!.id;
  }

  if (failures.length) throw new AggregateError(failures, "Monthly fee rollover incomplete");
}

export function startMonthlyFeeRollover(db: PrismaClient) {
  let completedPeriod: string | undefined;

  async function tick() {
    const now = new Date();
    const period = monthPeriodKey(istDayKey(now));
    let delay: number;
    try {
      if (completedPeriod !== period) {
        await rollOverMonthlyFees(db, now);
        completedPeriod = period;
      }
      delay = Math.min(MAX_WAIT_MS, Math.max(0, nextFeeMonthStart(now) - Date.now()));
    } catch (error) {
      console.error("Monthly fee rollover failed; retrying", error);
      delay = RETRY_MS;
    }
    setTimeout(() => void tick(), delay).unref();
  }

  void tick();
}

import assert from "node:assert/strict";
import { it } from "node:test";
import type { PrismaClient } from "@prisma/client";
import { feeTargetSummary } from "./fees.js";

it("splits this year's target and receipts, and keeps last year separate", async () => {
  const db = {
    feeAccount: {
      findMany: () => [
        {
          billingMode: "YEARLY",
          charges: [
            { kind: "OPENING", periodKey: "opening:2026-27", amount: 2000 },
            { kind: "YEARLY", periodKey: "2026-27", amount: 36000 },
          ],
          payments: [
            { amount: 10000, paidOn: "2026-05-01" },
            { amount: 5000, paidOn: "2026-12-02" },
            { amount: 1000, paidOn: "2026-03-20" },
          ],
        },
        {
          billingMode: "MONTHLY",
          charges: [
            { kind: "MONTHLY", periodKey: "2026-04", amount: 3000 },
            { kind: "MONTHLY", periodKey: "2026-12", amount: 3000 },
            { kind: "MONTHLY", periodKey: "2027-01", amount: 3000 },
            { kind: "ANNUAL", periodKey: "2026-27", amount: 1500 },
            { kind: "EXAM", periodKey: "2026-27", amount: 0 },
            { kind: "ADMISSION", periodKey: "2025-26", amount: 8000 },
            { kind: "REGISTRATION", periodKey: "2026-27", amount: 400 },
          ],
          payments: [
            { amount: 3000, paidOn: "2026-04-10" },
            { amount: 2000, paidOn: "2026-12-05" },
          ],
        },
      ],
    },
  } as unknown as PrismaClient;

  const summary = await feeTargetSummary(db, "2026-12-18");
  assert.equal(summary.academicYear, "2026-27");
  assert.deepEqual(summary.yearly, { target: 36000, received: 15000, stillToCollect: 21000 });
  assert.deepEqual(summary.monthlyThisMonth, { target: 3000, received: 2000, stillToCollect: 1000 });
  assert.deepEqual(summary.monthlyYearToDate, { target: 6000, received: 5000, stillToCollect: 1000 });
  assert.equal(summary.oneTimeTarget, 1900);
  assert.deepEqual(summary.monthlyWithOneTime, { target: 7900, received: 5000, stillToCollect: 2900 });
  assert.deepEqual(summary.total, { target: 43900, received: 20000, stillToCollect: 23900 });
  assert.equal(summary.lastYearBalance, 2000);
});

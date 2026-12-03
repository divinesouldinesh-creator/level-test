import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { PrismaClient } from "@prisma/client";
import { classFeeStatus, collectFeePayment, feeAccountSnapshot } from "./fees.js";
import { nextFeeMonthStart, rollOverMonthlyFees } from "./monthlyFeeRollover.js";

type TestCharge = { kind: string; periodKey: string; amount: number; feeAccountId: string };

function feeFixture() {
  const member = {
    studentId: "student",
    transportKm: 0,
    transportRupees: 500,
    student: {
      id: "student",
      fullName: "Test Student",
      classId: "class",
      schoolClass: { name: "Class 1", grade: "1" },
      section: { name: "A" },
      user: { studentLoginId: "STU1" },
    },
  };
  const account = {
    id: "family",
    billingMode: "MONTHLY",
    discountEffectiveFrom: "2026-09",
    monthlyDiscount: 500,
    members: [member],
    charges: [
      { feeAccountId: "family", kind: "OPENING", periodKey: "opening:2026-27", amount: 3500 },
      { feeAccountId: "family", kind: "MONTHLY", periodKey: "2026-09", amount: 3000 },
    ] as TestCharge[],
    payments: [{ id: "sept", amount: 1500, paidOn: "2026-09-10" }],
  };
  const accounts = [
    { ...account, id: "default", discountEffectiveFrom: null, charges: [] },
    account,
    { ...account, id: "yearly", billingMode: "YEARLY", charges: [] },
  ];
  const paymentTransaction = {
    feeReceiptSeq: { upsert: () => ({ lastNumber: 1 }) },
    feePayment: {
      create({ data }: { data: { amount: number; paidOn: string } }) {
        const payment = { id: "oct", ...data };
        account.payments.push(payment);
        return payment;
      },
    },
  };
  const db = {
    $transaction: (fn: (tx: typeof paymentTransaction) => unknown) => fn(paymentTransaction),
    feeAccount: {
      findMany({ where }: { where: { id?: { gt: string }; billingMode: string; OR: unknown[] } }) {
        assert.deepEqual(where.OR, [{ discountEffectiveFrom: { not: null } }, { charges: { some: { kind: "MONTHLY" } } }]);
        return accounts.filter((a) => a.id > (where.id?.gt ?? "") && a.billingMode === where.billingMode &&
          (a.discountEffectiveFrom || a.charges.some((c) => c.kind === "MONTHLY")));
      },
      findUnique({ where: { id } }: { where: { id: string } }) {
        const found = accounts.find((a) => a.id === id);
        if (!found) return null;
        return {
          ...found,
          charges: found.charges.map((c) => ({ ...c, id: c.periodKey, createdAt: new Date("2026-09-01") })),
          payments: found.payments.map((p) => ({ ...p, createdAt: new Date(p.paidOn) })),
        };
      },
    },
    feeCharge: {
      findMany: ({ where }: { where: { feeAccountId: string; periodKey: { in: string[] } } }) =>
        account.charges.filter((c) => c.feeAccountId === where.feeAccountId &&
          c.kind === "MONTHLY" && where.periodKey.in.includes(c.periodKey)),
      findFirst: () => ({ id: "existing" }),
      deleteMany: () => undefined,
      createMany({ data, skipDuplicates }: { data: TestCharge[]; skipDuplicates: boolean }) {
        assert.equal(skipDuplicates, true);
        for (const charge of data) {
          assert.equal(charge.feeAccountId, account.id);
          if (!account.charges.some((c) => c.kind === charge.kind && c.periodKey === charge.periodKey)) {
            account.charges.push(charge);
          }
        }
      },
    },
    feeStructure: {
      findMany: () => [{
        classId: "class",
        tuitionAmount: 3000,
        annualAmount: 0,
        registrationAmount: 0,
        admissionAmount: 0,
        examAmount: 0,
      }],
    },
    feeYearSetting: { findUnique: () => null },
    feeAccountMember: { findUnique: () => ({ feeAccountId: account.id }) },
    student: {
      findUnique: () => member.student,
      findMany: () => [{ ...member.student, feeMembership: { feeAccount: account } }],
    },
    section: { findFirst: () => ({ name: "A", schoolClass: { name: "Class 1" } }) },
  } as unknown as PrismaClient;
  return { db, account };
}

describe("monthly fee rollover", () => {
  const september = new Date("2026-09-30T18:29:59.999Z");
  const october = new Date("2026-09-30T18:30:00Z");
  const octoberSnapshot = { academicYear: "2026-27", monthPeriod: "2026-10" };

  it("uses midnight in India, including the calendar year boundary", () => {
    assert.equal(nextFeeMonthStart(september), october.getTime());
    assert.equal(nextFeeMonthStart(october), Date.parse("2026-10-31T18:30:00Z"));
    assert.equal(nextFeeMonthStart(new Date("2026-12-01T00:00:00Z")), Date.parse("2026-12-31T18:30:00Z"));
  });

  it("adds ₹3,000 on October 1 and doesn't add it again on a retry or payment", async (t) => {
    const { db, account } = feeFixture();
    const readBalance = async () => (await feeAccountSnapshot(db, "student", {
      ...octoberSnapshot,
      skipPost: true,
    }))?.balance;

    await rollOverMonthlyFees(db, september);
    assert.equal(await readBalance(), 5000);
    await Promise.all([rollOverMonthlyFees(db, october), rollOverMonthlyFees(db, october)]);
    assert.equal(await readBalance(), 8000);

    t.mock.timers.enable({ apis: ["Date"], now: october });
    const result = await collectFeePayment(db, { studentId: "student", amount: 2000, mode: "CASH", paidOn: "2026-10-01" });
    assert.ok("snapshot" in result);
    assert.equal(result.snapshot?.balance, 6000);
    assert.equal(account.charges.filter((c) => c.periodKey === "2026-10").length, 1);
    assert.equal(account.charges.find((c) => c.periodKey === "2026-09")?.amount, 3000);
  });

  it("catches up on missed months and exposes the same charges to the teacher", async (t) => {
    const { db, account } = feeFixture();
    const november = new Date("2026-11-12T00:00:00Z");
    t.mock.timers.enable({ apis: ["Date"], now: november });
    await rollOverMonthlyFees(db, november);
    assert.deepEqual(account.charges.filter((c) => c.kind === "MONTHLY").map((c) => c.periodKey),
      ["2026-09", "2026-10", "2026-11"]);
    assert.equal((await classFeeStatus(db, "class", "section"))?.students[0]?.balance, 11000);
  });
});

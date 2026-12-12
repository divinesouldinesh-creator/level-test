import assert from "node:assert/strict";
import { it } from "node:test";
import type { PrismaClient } from "@prisma/client";
import { classFeeStatus, searchOfficeFeeStudents } from "./fees.js";

function student(
  id: string,
  payments: { paidOn: string; amount: number }[],
  opening = 6000,
  billingMode: "MONTHLY" | "YEARLY" = "MONTHLY"
) {
  return {
    id,
    fullName: `Student ${id}`,
    user: { studentLoginId: `LOGIN${id}` },
    schoolClass: { name: "Class 1", grade: "1" },
    section: { name: "A" },
    feeMembership: {
      feeAccount: {
        billingMode,
        discountEffectiveFrom: null,
        charges: [
          { kind: "OPENING", periodKey: "opening:2026-27", amount: opening },
          { kind: "MONTHLY", periodKey: "2027-02", amount: 3000 },
        ],
        payments: payments.map((payment, index) => ({ ...payment, id: String(index) })),
      },
    },
  };
}

it("combines fee, balance and missed-payment filters on both pages across January", async (t) => {
  const students = [
    student("A", []),
    student("B", [{ paidOn: "2026-12-29", amount: 1000 }]),
    student("C", [{ paidOn: "2027-01-01", amount: 100 }]),
    student("D", [], 4000),
    student("E", [{ paidOn: "2027-01-31", amount: 500 }]),
    { ...student("F", []), feeMembership: null },
    student("G", [{ paidOn: "2026-12-29", amount: 6000 }]),
  ];
  const db = {
    student: { findMany: () => students },
    section: { findFirst: () => ({ name: "A", schoolClass: { name: "Class 1" } }) },
  } as unknown as PrismaClient;
  // Midnight on January 1 in India, while UTC is still in December.
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-31T18:30:00Z") });

  for (const [noPayment, expected] of [
    ["this-month", ["A", "B", "E"]],
    ["last-month", ["A", "C", "E"]],
    ["both", ["A", "E"]],
  ] as const) {
    const filters = { minBalance: 5000, pending: "1", noPayment } as const;
    const office = await searchOfficeFeeStudents(db, filters);
    const teacher = await classFeeStatus(db, "class", "section", filters);
    assert.deepEqual(office.students.map((row) => row.id), expected);
    assert.deepEqual(teacher?.students.map((row) => row.studentId), expected);
    assert.equal(teacher?.studentCount, 7);
    assert.equal(teacher?.dueCount, 5);
  }
  const report = await classFeeStatus(db, "class", "section", { q: "loginc", noPayment: "last-month" });
  assert.deepEqual(report?.students.map((row) => row.studentId), ["C"]);
  const pending = await searchOfficeFeeStudents(db, { pending: "1" });
  assert.deepEqual(pending.students.map((row) => row.id), ["A", "B", "C", "D", "E"]);
});

it("filters by monthly or yearly account on both pages", async () => {
  const students = [
    student("M1", []),
    student("Y1", [], 6000, "YEARLY"),
    student("M2", [], 4000),
    student("Y2", [{ paidOn: "2027-01-10", amount: 6000 }], 6000, "YEARLY"),
    { ...student("F", []), feeMembership: null },
  ];
  const db = {
    student: { findMany: () => students },
    section: { findFirst: () => ({ name: "A", schoolClass: { name: "Class 1" } }) },
  } as unknown as PrismaClient;

  for (const [billingMode, expected] of [
    ["MONTHLY", ["M1", "M2"]],
    ["YEARLY", ["Y1", "Y2"]],
  ] as const) {
    const office = await searchOfficeFeeStudents(db, { billingMode }, "2027-01-15");
    assert.deepEqual(office.students.map((row) => row.id), expected);
    assert.ok(office.students.every((row) => row.billingMode === billingMode));
  }
  const yearlyPending = await searchOfficeFeeStudents(db, { billingMode: "YEARLY", pending: "1" }, "2027-01-15");
  assert.deepEqual(yearlyPending.students.map((row) => row.id), ["Y1"]);
  const teacher = await classFeeStatus(db, "class", "section", { billingMode: "YEARLY" });
  assert.deepEqual(teacher?.students.map((row) => row.studentId).sort(), ["Y1", "Y2"]);
});

it("paginates office results after applying the balance filter", async () => {
  const students = Array.from({ length: 60 }, (_, index) =>
    student(String(index), [], index % 2 === 0 ? 6000 : 4000));
  const db = { student: { findMany: () => students } } as unknown as PrismaClient;
  const results = await searchOfficeFeeStudents(db, { minBalance: 5000, page: 2 }, "2027-01-01");
  assert.equal(results.total, 30);
  assert.deepEqual(results.students.map((row) => row.id), ["50", "52", "54", "56", "58"]);
});

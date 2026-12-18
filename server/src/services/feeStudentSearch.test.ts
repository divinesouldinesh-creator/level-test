import assert from "node:assert/strict";
import { it } from "node:test";
import type { PrismaClient } from "@prisma/client";
import { classFeeStatus, noPaymentByClass, searchOfficeFeeStudents } from "./fees.js";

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
    assert.equal(office.total, expected.length);
    assert.equal(office.studentCount, 6);
    assert.equal(office.dueCount, 5);
    assert.equal(office.academicYear, "2026-27");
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

it("leaves out students who owe nothing from the no-payment filter", async (t) => {
  const students = [
    // Paid the full year in April and owes nothing now.
    student("Y", [{ paidOn: "2026-04-10", amount: 9000 }], 6000, "YEARLY"),
    // Paid several months in advance, so the balance is zero.
    student("M", [{ paidOn: "2026-10-05", amount: 9000 }]),
    // Still owes and did not pay this month or last month.
    student("O", [{ paidOn: "2026-09-05", amount: 1000 }]),
  ];
  const db = {
    student: { findMany: () => students },
    section: { findFirst: () => ({ name: "A", schoolClass: { name: "Class 1" } }) },
  } as unknown as PrismaClient;
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-18T06:00:00Z") });

  for (const noPayment of ["this-month", "last-month", "both"] as const) {
    const office = await searchOfficeFeeStudents(db, { noPayment }, "2026-12-18");
    const teacher = await classFeeStatus(db, "class", "section", { noPayment });
    assert.deepEqual(office.students.map((row) => row.id), ["O"]);
    assert.deepEqual(teacher?.students.map((row) => row.studentId), ["O"]);
  }
});

it("compares no-payment percentages by class for a chosen month", async () => {
  function inClass(id: string, classId: string, className: string, payments: { paidOn: string; amount: number }[], opening = 6000) {
    return { ...student(id, payments, opening), classId, schoolClass: { name: className, grade: className } };
  }
  const students = [
    // Class 6: one unpaid, one paid this month, one paid in full earlier.
    inClass("6A", "c6", "Class 6", []),
    inClass("6B", "c6", "Class 6", [{ paidOn: "2026-12-02", amount: 1000 }]),
    inClass("6C", "c6", "Class 6", [{ paidOn: "2026-04-10", amount: 9000 }], 6000),
    // Class 7: two unpaid of two.
    inClass("7A", "c7", "Class 7", [{ paidOn: "2026-10-01", amount: 500 }]),
    inClass("7B", "c7", "Class 7", []),
    { ...student("F", []), classId: "c6", feeMembership: null },
  ];
  const db = {
    student: {
      findMany: ({ where }: { where?: { classId?: string } }) =>
        where?.classId ? students.filter((row) => row.classId === where.classId) : students,
    },
    schoolClass: {
      findUnique: ({ where }: { where: { id: string } }) => {
        const row = students.find((student) => student.classId === where.id);
        return row ? { name: row.schoolClass.name } : null;
      },
    },
  } as unknown as PrismaClient;

  const all = await noPaymentByClass(db, { month: "2026-12" }, "2026-12-18");
  assert.deepEqual(all.classes, [
    { classId: "c6", className: "Class 6", studentCount: 3, unpaidCount: 1, percent: 33.3 },
    { classId: "c7", className: "Class 7", studentCount: 2, unpaidCount: 2, percent: 100 },
  ]);
  assert.deepEqual(all.total, { studentCount: 5, unpaidCount: 3, percent: 60 });

  const one = await noPaymentByClass(db, { month: "2026-12", classId: "c6" }, "2026-12-18");
  assert.equal(one.classes.length, 1);
  assert.deepEqual(one.total, { studentCount: 3, unpaidCount: 1, percent: 33.3 });

  const october = await noPaymentByClass(db, { month: "2026-10" }, "2026-12-18");
  assert.equal(october.classes.find((row) => row.classId === "c7")?.unpaidCount, 1);

  const listed = await searchOfficeFeeStudents(db, { classId: "c6", noPaymentMonth: "2026-12" }, "2026-12-18");
  assert.deepEqual(listed.students.map((row) => row.id), ["6A"]);
});

it("paginates office results after applying the balance filter", async () => {
  const students = Array.from({ length: 60 }, (_, index) =>
    student(String(index), [], index % 2 === 0 ? 6000 : 4000));
  const db = { student: { findMany: () => students } } as unknown as PrismaClient;
  const results = await searchOfficeFeeStudents(db, { minBalance: 5000, page: 2 }, "2027-01-01");
  assert.equal(results.total, 30);
  assert.deepEqual(results.students.map((row) => row.id), ["50", "52", "54", "56", "58"]);
});

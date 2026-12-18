import type { NextFunction, Request, Response } from "express";
import { Router } from "express";
import { prisma } from "../lib/prisma.js";
import { istDayKey } from "../services/engagementCalendar.js";
import {
  academicYearKey,
  addManualCharge,
  collectFeePayment,
  deleteOptionalCharge,
  feeAccountSnapshot,
  deleteFeePayment,
  updateFamilyOneTimeCharge,
  updateFeePayment,
  generateMonthForStudent,
  linkFeeSiblings,
  listFeeCollections,
  listFeeStructures,
  monthPeriodKey,
  feeTargetSummary,
  noPaymentByClass,
  saveFamilyAccount,
  setLastYearBalance,
  saveFamilyBilling,
  saveFeeStructures,
  searchOfficeFeeStudents,
  setFeeAccountContact,
  setStudentTransport,
  unlinkFeeSibling,
} from "../services/fees.js";
import {
  cashFlowSummary,
  createExpense,
  createExpenseCategory,
  listExpenseCategories,
  listExpenses,
  updateExpense,
  updateExpenseCategory,
} from "../services/expenses.js";
import {
  collectFeeSchema,
  createAccountSchema,
  createExpenseCategorySchema,
  expenseFiltersSchema,
  expenseSchema,
  updateExpenseCategorySchema,
  familyBillingSchema,
  feeContactSchema,
  generateMonthSchema,
  lastYearBalanceSchema,
  linkSiblingSchema,
  manualChargeSchema,
  noPaymentByClassSchema,
  officeFeeStudentSearchSchema,
  saveFeeStructuresSchema,
  transportSchema,
  updateFeePaymentSchema,
  updateOneTimeSchema,
} from "../schemas/fees.js";

const router = Router();

function asyncHandler(fn: (req: Request, res: Response) => Promise<unknown>) {
  return (req: Request, res: Response, next: NextFunction) => {
    void Promise.resolve(fn(req, res)).catch((err: unknown) => {
      const code = err && typeof err === "object" && "code" in err ? String((err as { code: unknown }).code) : "";
      if (code === "P2021" || /does not exist/i.test(String(err))) {
        res.status(503).json({
          error: "Fee tables are missing. From the server folder run: npx prisma migrate deploy",
        });
        return;
      }
      next(err);
    });
  };
}

async function canSeeAccountsSummary(userId: string | undefined) {
  if (!userId) return false;
  const office = await prisma.office.findUnique({
    where: { userId },
    select: { canSeeAccountsSummary: true },
  });
  return Boolean(office?.canSeeAccountsSummary);
}

const dayKey = /^\d{4}-\d{2}-\d{2}$/;

function monthBounds(day = istDayKey()): { from: string; to: string } {
  const [year, month] = day.split("-").map(Number);
  const last = new Date(Date.UTC(year!, month!, 0)).getUTCDate();
  const mm = String(month).padStart(2, "0");
  return { from: `${year}-${mm}-01`, to: `${year}-${mm}-${String(last).padStart(2, "0")}` };
}

function inclusiveDayCount(from: string, to: string): number {
  if (to < from) return 0;
  const start = Date.parse(`${from}T00:00:00Z`);
  const end = Date.parse(`${to}T00:00:00Z`);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return 0;
  return Math.round((end - start) / 86400000) + 1;
}

function dayRange(req: Request): { from: string; to: string } | { error: string } {
  const bounds = monthBounds();
  const from = typeof req.query.from === "string" && dayKey.test(req.query.from) ? req.query.from : bounds.from;
  const to = typeof req.query.to === "string" && dayKey.test(req.query.to) ? req.query.to : bounds.to;
  const days = inclusiveDayCount(from, to);
  if (days === 0) return { error: "Choose a start date on or before the end date" };
  if (days > 400) return { error: "Choose a range of 400 days or less" };
  return { from, to };
}

router.use(async (req, res, next) => {
  const pathOnly = req.path.split("?")[0] || "/";
  const guarded =
    pathOnly === "/fees/targets" ||
    pathOnly === "/fees/expenses" ||
    pathOnly.startsWith("/fees/expenses/") ||
    pathOnly === "/fees/expense-categories" ||
    pathOnly.startsWith("/fees/expense-categories/");
  if (!guarded) {
    next();
    return;
  }
  try {
    if (await canSeeAccountsSummary(req.user?.sub)) {
      next();
      return;
    }
    res.status(403).json({ error: "This login cannot see the accounts summary." });
  } catch (err) {
    next(err);
  }
});

router.get(
  "/fees/collections",
  asyncHandler(async (req, res) => {
    const range = dayRange(req);
    if ("error" in range) return res.status(400).json({ error: range.error });
    const showSummary = await canSeeAccountsSummary(req.user?.sub);
    const collections = await listFeeCollections(prisma, range.from, range.to);
    if (!showSummary) {
      res.json({ ...collections, cashFlow: null });
      return;
    }
    res.json({ ...collections, cashFlow: await cashFlowSummary(prisma, range.from, range.to) });
  })
);

router.get(
  "/fees/expenses",
  asyncHandler(async (req, res) => {
    const range = dayRange(req);
    if ("error" in range) return res.status(400).json({ error: range.error });
    const filters = expenseFiltersSchema.safeParse(req.query);
    if (!filters.success) return res.status(400).json({ error: "Invalid expense filters." });
    res.json(await listExpenses(prisma, range.from, range.to, filters.data));
  })
);

router.post(
  "/fees/expenses",
  asyncHandler(async (req, res) => {
    const parsed = expenseSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json(parsed.error.flatten());
    const created = await createExpense(prisma, parsed.data, req.user?.sub);
    if ("error" in created) return res.status(created.status).json({ error: created.error });
    res.status(201).json(created);
  })
);

router.patch(
  "/fees/expenses/:expenseId",
  asyncHandler(async (req, res) => {
    const parsed = expenseSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json(parsed.error.flatten());
    const updated = await updateExpense(prisma, req.params.expenseId, parsed.data);
    if ("error" in updated) return res.status(updated.status).json({ error: updated.error });
    res.json(updated);
  })
);

router.get(
  "/fees/expense-categories",
  asyncHandler(async (_req, res) => {
    res.json(await listExpenseCategories(prisma));
  })
);

router.post(
  "/fees/expense-categories",
  asyncHandler(async (req, res) => {
    const parsed = createExpenseCategorySchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json(parsed.error.flatten());
    const created = await createExpenseCategory(prisma, parsed.data.name);
    if ("error" in created) return res.status(created.status).json({ error: created.error });
    res.status(201).json(created);
  })
);

router.patch(
  "/fees/expense-categories/:categoryId",
  asyncHandler(async (req, res) => {
    const parsed = updateExpenseCategorySchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json(parsed.error.flatten());
    const updated = await updateExpenseCategory(prisma, req.params.categoryId, parsed.data);
    if ("error" in updated) return res.status(updated.status).json({ error: updated.error });
    res.json(updated);
  })
);

router.get("/fees/meta", (_req, res) => {
  const today = istDayKey();
  res.json({
    today,
    academicYear: academicYearKey(today),
    monthPeriod: monthPeriodKey(today),
  });
});

router.get(
  "/fees/structures",
  asyncHandler(async (req, res) => {
    const academicYear =
      typeof req.query.academicYear === "string" && req.query.academicYear.trim()
        ? req.query.academicYear.trim()
        : academicYearKey();
    const data = await listFeeStructures(prisma, academicYear);
    res.json(data);
  })
);

router.put(
  "/fees/structures",
  asyncHandler(async (req, res) => {
    const parsed = saveFeeStructuresSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json(parsed.error.flatten());
    const data = await saveFeeStructures(
      prisma,
      parsed.data.academicYear,
      parsed.data.structures,
      parsed.data.transportRatePerKm
    );
    res.json(data);
  })
);

router.get(
  "/fees/targets",
  asyncHandler(async (_req, res) => {
    res.json(await feeTargetSummary(prisma));
  })
);

router.get(
  "/fees/no-payment-by-class",
  asyncHandler(async (req, res) => {
    const parsed = noPaymentByClassSchema.safeParse(req.query);
    if (!parsed.success) return res.status(400).json({ error: "Choose a month like 2026-12." });
    const today = istDayKey();
    if (parsed.data.month && parsed.data.month > monthPeriodKey(today)) {
      return res.status(400).json({ error: "Choose this month or an earlier month." });
    }
    res.json(await noPaymentByClass(prisma, parsed.data, today));
  })
);

router.get(
  "/fees/student-search",
  asyncHandler(async (req, res) => {
    const filters = officeFeeStudentSearchSchema.safeParse(req.query);
    if (!filters.success) return res.status(400).json({ error: "Invalid fee search filters." });
    res.json(await searchOfficeFeeStudents(prisma, filters.data));
  })
);

router.get(
  "/fees/students/:studentId",
  asyncHandler(async (req, res) => {
    const snapshot = await feeAccountSnapshot(prisma, req.params.studentId, { skipPost: true });
    if (!snapshot) return res.status(404).json({ error: "Student not found" });
    res.json(snapshot);
  })
);

router.post(
  "/fees/students/:studentId/pay",
  asyncHandler(async (req, res) => {
    const parsed = collectFeeSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json(parsed.error.flatten());
    const result = await collectFeePayment(prisma, {
      studentId: req.params.studentId,
      amount: parsed.data.amount,
      mode: parsed.data.mode,
      paidOn: parsed.data.paidOn,
      note: parsed.data.note,
      discount: parsed.data.discount,
      createdById: req.user?.sub,
    });
    if ("error" in result) return res.status(400).json({ error: result.error });
    res.json(result);
  })
);

router.put(
  "/fees/students/:studentId/last-year",
  asyncHandler(async (req, res) => {
    const parsed = lastYearBalanceSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json(parsed.error.flatten());
    const result = await setLastYearBalance(prisma, req.params.studentId, parsed.data.amount, req.user?.sub);
    if ("error" in result) return res.status(404).json({ error: result.error });
    res.json(result.snapshot);
  })
);

router.patch(
  "/fees/students/:studentId/one-time",
  asyncHandler(async (req, res) => {
    const parsed = updateOneTimeSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json(parsed.error.flatten());
    const result = await updateFamilyOneTimeCharge(prisma, req.params.studentId, parsed.data, req.user?.sub);
    if ("error" in result) return res.status(400).json({ error: result.error });
    res.json(result.snapshot);
  })
);

router.patch(
  "/fees/students/:studentId/payments/:paymentId",
  asyncHandler(async (req, res) => {
    const parsed = updateFeePaymentSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json(parsed.error.flatten());
    const result = await updateFeePayment(prisma, req.params.studentId, req.params.paymentId, parsed.data);
    if ("error" in result) return res.status(404).json({ error: result.error });
    res.json(result.snapshot);
  })
);

router.delete(
  "/fees/students/:studentId/payments/:paymentId",
  asyncHandler(async (req, res) => {
    const result = await deleteFeePayment(prisma, req.params.studentId, req.params.paymentId);
    if ("error" in result) return res.status(404).json({ error: result.error });
    res.json(result.snapshot);
  })
);

router.post(
  "/fees/students/:studentId/charge",
  asyncHandler(async (req, res) => {
    const parsed = manualChargeSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json(parsed.error.flatten());
    const student = await prisma.student.findUnique({
      where: { id: req.params.studentId },
      select: { id: true },
    });
    if (!student) return res.status(404).json({ error: "Student not found" });
    const created = await addManualCharge(prisma, {
      studentId: req.params.studentId,
      kind: parsed.data.kind,
      amount: parsed.data.amount,
      note: parsed.data.note,
      createdById: req.user?.sub,
    });
    if (created && "error" in created) return res.status(400).json({ error: created.error });
    const snapshot = await feeAccountSnapshot(prisma, req.params.studentId, { skipPost: true });
    res.json(snapshot);
  })
);

router.delete(
  "/fees/students/:studentId/charges/:chargeId",
  asyncHandler(async (req, res) => {
    const result = await deleteOptionalCharge(prisma, req.params.studentId, req.params.chargeId);
    if ("error" in result) return res.status(400).json({ error: result.error });
    const snapshot = await feeAccountSnapshot(prisma, req.params.studentId, { skipPost: true });
    res.json(snapshot);
  })
);

router.post(
  "/fees/students/:studentId/link-sibling",
  asyncHandler(async (req, res) => {
    const parsed = linkSiblingSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json(parsed.error.flatten());
    const result = await linkFeeSiblings(prisma, req.params.studentId, parsed.data.siblingStudentId);
    if (result && "error" in result) return res.status(400).json({ error: result.error });
    const snapshot = await feeAccountSnapshot(prisma, req.params.studentId);
    res.json(snapshot);
  })
);

router.post(
  "/fees/students/:studentId/unlink",
  asyncHandler(async (req, res) => {
    const result = await unlinkFeeSibling(prisma, req.params.studentId);
    if (result && "error" in result) return res.status(400).json({ error: result.error });
    const snapshot = await feeAccountSnapshot(prisma, req.params.studentId);
    res.json(snapshot);
  })
);

router.patch(
  "/fees/students/:studentId/transport",
  asyncHandler(async (req, res) => {
    const parsed = transportSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json(parsed.error.flatten());
    const student = await prisma.student.findUnique({
      where: { id: req.params.studentId },
      select: { id: true },
    });
    if (!student) return res.status(404).json({ error: "Student not found" });
    await setStudentTransport(prisma, req.params.studentId, parsed.data.transportKm);
    const snapshot = await feeAccountSnapshot(prisma, req.params.studentId);
    res.json(snapshot);
  })
);

router.put(
  "/fees/students/:studentId/account",
  asyncHandler(async (req, res) => {
    const parsed = createAccountSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json(parsed.error.flatten());
    const student = await prisma.student.findUnique({
      where: { id: req.params.studentId },
      select: { id: true },
    });
    if (!student) return res.status(404).json({ error: "Student not found" });
    const result = await saveFamilyAccount(prisma, req.params.studentId, parsed.data, req.user?.sub);
    if ("error" in result) return res.status(400).json({ error: result.error });
    const snapshot = await feeAccountSnapshot(prisma, req.params.studentId, { skipPost: true });
    res.json(snapshot);
  })
);

router.put(
  "/fees/students/:studentId/billing",
  asyncHandler(async (req, res) => {
    const parsed = familyBillingSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json(parsed.error.flatten());
    const student = await prisma.student.findUnique({
      where: { id: req.params.studentId },
      select: { id: true },
    });
    if (!student) return res.status(404).json({ error: "Student not found" });
    const result = await saveFamilyBilling(prisma, req.params.studentId, parsed.data, req.user?.sub);
    if ("error" in result) return res.status(404).json({ error: result.error });
    const snapshot = await feeAccountSnapshot(prisma, req.params.studentId);
    res.json(snapshot);
  })
);

router.patch(
  "/fees/students/:studentId/contact",
  asyncHandler(async (req, res) => {
    const parsed = feeContactSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json(parsed.error.flatten());
    const student = await prisma.student.findUnique({
      where: { id: req.params.studentId },
      select: { id: true },
    });
    if (!student) return res.status(404).json({ error: "Student not found" });
    await setFeeAccountContact(prisma, req.params.studentId, parsed.data);
    const snapshot = await feeAccountSnapshot(prisma, req.params.studentId);
    res.json(snapshot);
  })
);

router.post(
  "/fees/students/:studentId/generate-month",
  asyncHandler(async (req, res) => {
    const parsed = generateMonthSchema.pick({ periodKey: true, academicYear: true }).safeParse({
      periodKey: req.body?.periodKey,
      academicYear: req.body?.academicYear,
    });
    if (!parsed.success) return res.status(400).json(parsed.error.flatten());
    const result = await generateMonthForStudent(prisma, req.params.studentId, {
      academicYear: parsed.data.academicYear ?? academicYearKey(),
      periodKey: parsed.data.periodKey,
      createdById: req.user?.sub,
    });
    if ("error" in result) return res.status(404).json({ error: result.error });
    const snapshot = await feeAccountSnapshot(prisma, req.params.studentId);
    res.json(snapshot);
  })
);

export default router;

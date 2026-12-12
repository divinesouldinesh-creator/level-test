import type { FeePaymentMode, PrismaClient } from "@prisma/client";

export type ExpenseInput = {
  spentOn: string;
  amount: number;
  categoryId: string;
  mode: FeePaymentMode;
  paidTo: string | null;
  billNo: string | null;
  note: string | null;
};

export type ModeTotals = Record<FeePaymentMode, number>;

type Failure = { error: string; status: 400 | 404 | 409 };

const expenseSelect = {
  id: true,
  spentOn: true,
  amount: true,
  categoryId: true,
  category: { select: { name: true } },
  mode: true,
  paidTo: true,
  billNo: true,
  note: true,
} as const;

const categorySelect = { id: true, name: true, hidden: true } as const;

type SelectedExpense = {
  id: string;
  spentOn: string;
  amount: number;
  categoryId: string;
  category: { name: string };
  mode: FeePaymentMode;
  paidTo: string | null;
  billNo: string | null;
  note: string | null;
};

function toRow({ category, ...expense }: SelectedExpense) {
  return { ...expense, categoryName: category.name };
}

export function categoryNameKey(name: string): string {
  return name.trim().replace(/\s+/g, " ").toLowerCase();
}

export function totalsByMode(rows: { mode: FeePaymentMode; amount: number }[]): ModeTotals {
  const totals: ModeTotals = { CASH: 0, UPI: 0, BANK: 0 };
  for (const row of rows) totals[row.mode] += row.amount;
  return totals;
}

export async function listExpenseCategories(db: PrismaClient) {
  return db.expenseCategory.findMany({
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    select: categorySelect,
  });
}

async function nameTaken(db: PrismaClient, name: string, exceptId?: string) {
  const clash = await db.expenseCategory.findUnique({ where: { nameKey: categoryNameKey(name) }, select: { id: true } });
  return Boolean(clash && clash.id !== exceptId);
}

export async function createExpenseCategory(db: PrismaClient, name: string) {
  if (await nameTaken(db, name)) return { error: `A category called "${name}" already exists.`, status: 409 } as Failure;
  return db.expenseCategory.create({ data: { name, nameKey: categoryNameKey(name) }, select: categorySelect });
}

export async function updateExpenseCategory(db: PrismaClient, id: string, input: { name?: string; hidden?: boolean }) {
  const existing = await db.expenseCategory.findUnique({ where: { id }, select: { id: true } });
  if (!existing) return { error: "Category not found", status: 404 } as Failure;
  if (input.name !== undefined && (await nameTaken(db, input.name, id))) {
    return { error: `A category called "${input.name}" already exists.`, status: 409 } as Failure;
  }
  return db.expenseCategory.update({
    where: { id },
    data: {
      ...(input.name !== undefined ? { name: input.name, nameKey: categoryNameKey(input.name) } : {}),
      ...(input.hidden !== undefined ? { hidden: input.hidden } : {}),
    },
    select: categorySelect,
  });
}

/** New expenses need a visible category. An edit may keep the hidden category it already had. */
async function checkCategory(db: PrismaClient, categoryId: string, currentCategoryId?: string): Promise<Failure | null> {
  const category = await db.expenseCategory.findUnique({ where: { id: categoryId }, select: { hidden: true } });
  if (!category) return { error: "Choose a category from the list.", status: 400 };
  if (category.hidden && categoryId !== currentCategoryId) {
    return { error: "That category is hidden. Show it again under Manage categories, or choose another.", status: 400 };
  }
  return null;
}

export async function listExpenses(
  db: PrismaClient,
  from: string,
  to: string,
  filters: { categoryId?: string; mode?: FeePaymentMode } = {}
) {
  const expenses = await db.expense.findMany({
    where: {
      spentOn: { gte: from, lte: to },
      ...(filters.categoryId ? { categoryId: filters.categoryId } : {}),
      ...(filters.mode ? { mode: filters.mode } : {}),
    },
    orderBy: [{ spentOn: "desc" }, { createdAt: "desc" }],
    select: expenseSelect,
  });
  return {
    from,
    to,
    total: expenses.reduce((sum, expense) => sum + expense.amount, 0),
    count: expenses.length,
    byMode: totalsByMode(expenses),
    expenses: expenses.map(toRow),
  };
}

export async function createExpense(db: PrismaClient, input: ExpenseInput, createdById?: string) {
  const problem = await checkCategory(db, input.categoryId);
  if (problem) return problem;
  const created = await db.expense.create({
    data: { ...input, createdById: createdById ?? null },
    select: expenseSelect,
  });
  return toRow(created);
}

export async function updateExpense(db: PrismaClient, id: string, input: ExpenseInput) {
  const existing = await db.expense.findUnique({ where: { id }, select: { categoryId: true } });
  if (!existing) return { error: "Expense not found", status: 404 } as Failure;
  const problem = await checkCategory(db, input.categoryId, existing.categoryId);
  if (problem) return problem;
  const updated = await db.expense.update({ where: { id }, data: input, select: expenseSelect });
  return toRow(updated);
}

/** Money in, money out and the difference for each payment mode, over an inclusive day range. */
export async function cashFlowSummary(db: PrismaClient, from: string, to: string) {
  const [payments, expenses] = await Promise.all([
    db.feePayment.findMany({ where: { paidOn: { gte: from, lte: to } }, select: { mode: true, amount: true } }),
    db.expense.findMany({ where: { spentOn: { gte: from, lte: to } }, select: { mode: true, amount: true } }),
  ]);
  const collected = totalsByMode(payments);
  const spent = totalsByMode(expenses);
  const net: ModeTotals = {
    CASH: collected.CASH - spent.CASH,
    UPI: collected.UPI - spent.UPI,
    BANK: collected.BANK - spent.BANK,
  };
  const sum = (totals: ModeTotals) => totals.CASH + totals.UPI + totals.BANK;
  return {
    collected: { total: sum(collected), byMode: collected },
    spent: { total: sum(spent), byMode: spent },
    net: { total: sum(net), byMode: net },
  };
}

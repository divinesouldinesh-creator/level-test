import assert from "node:assert/strict";
import { it } from "node:test";
import type { PrismaClient } from "@prisma/client";
import { createExpenseCategorySchema, expenseSchema } from "../schemas/fees.js";
import {
  cashFlowSummary,
  createExpense,
  createExpenseCategory,
  listExpenses,
  updateExpense,
  updateExpenseCategory,
} from "./expenses.js";

type Category = { id: string; name: string; nameKey: string; hidden: boolean };

function categoryDb(seed: Category[], expenses: { id: string; categoryId: string }[] = []) {
  const categories = seed.map((category) => ({ ...category }));
  let created = 0;
  const db = {
    expenseCategory: {
      findUnique: ({ where }: { where: { id?: string; nameKey?: string } }) =>
        categories.find((c) => (where.id ? c.id === where.id : c.nameKey === where.nameKey)) ?? null,
      create: ({ data }: { data: { name: string; nameKey: string } }) => {
        const row = { id: `new-${++created}`, hidden: false, ...data };
        categories.push(row);
        return { id: row.id, name: row.name, hidden: row.hidden };
      },
      update: ({ where, data }: { where: { id: string }; data: Partial<Category> }) => {
        const row = categories.find((c) => c.id === where.id)!;
        Object.assign(row, data);
        return { id: row.id, name: row.name, hidden: row.hidden };
      },
    },
    expense: {
      findUnique: ({ where }: { where: { id: string } }) => expenses.find((e) => e.id === where.id) ?? null,
      create: ({ data }: { data: { categoryId: string } }) => ({
        id: "e-new",
        ...data,
        category: { name: categories.find((c) => c.id === data.categoryId)!.name },
      }),
      update: ({ where, data }: { where: { id: string }; data: { categoryId: string } }) => ({
        id: where.id,
        ...data,
        category: { name: categories.find((c) => c.id === data.categoryId)!.name },
      }),
    },
  } as unknown as PrismaClient;
  return { db, categories };
}

const fuel = { id: "fuel", name: "Fuel", nameKey: "fuel", hidden: false };
const annualDay = { id: "annual", name: "Annual Day", nameKey: "annual day", hidden: true };

function input(categoryId: string) {
  return expenseSchema.parse({ spentOn: "2026-12-11", amount: 500, categoryId, mode: "CASH" });
}

it("nets fee collections against expenses for each payment mode", async () => {
  const db = {
    feePayment: {
      findMany: () => [
        { mode: "CASH", amount: 5000 },
        { mode: "CASH", amount: 3000 },
        { mode: "UPI", amount: 4000 },
      ],
    },
    expense: {
      findMany: () => [
        { mode: "CASH", amount: 2500 },
        { mode: "BANK", amount: 1000 },
      ],
    },
  } as unknown as PrismaClient;

  const summary = await cashFlowSummary(db, "2026-12-01", "2026-12-31");
  assert.deepEqual(summary.collected, { total: 12000, byMode: { CASH: 8000, UPI: 4000, BANK: 0 } });
  assert.deepEqual(summary.spent, { total: 3500, byMode: { CASH: 2500, UPI: 0, BANK: 1000 } });
  assert.deepEqual(summary.net, { total: 8500, byMode: { CASH: 5500, UPI: 4000, BANK: -1000 } });
});

it("filters expenses by date, category and mode and shows the category name", async () => {
  let where: unknown;
  const db = {
    expense: {
      findMany: (args: { where: unknown }) => {
        where = args.where;
        return [
          { id: "1", amount: 700, mode: "CASH", categoryId: "fuel", category: { name: "Fuel" } },
          { id: "2", amount: 300, mode: "CASH", categoryId: "fuel", category: { name: "Fuel" } },
        ];
      },
    },
  } as unknown as PrismaClient;

  const result = await listExpenses(db, "2026-12-01", "2026-12-31", { categoryId: "fuel", mode: "CASH" });
  assert.deepEqual(where, { spentOn: { gte: "2026-12-01", lte: "2026-12-31" }, categoryId: "fuel", mode: "CASH" });
  assert.equal(result.total, 1000);
  assert.deepEqual(result.byMode, { CASH: 1000, UPI: 0, BANK: 0 });
  assert.equal(result.expenses[0]?.categoryName, "Fuel");
  assert.equal("category" in result.expenses[0]!, false);
});

it("adds a category and refuses the same name in different case or spacing", async () => {
  const { db, categories } = categoryDb([fuel]);
  const created = await createExpenseCategory(db, createExpenseCategorySchema.parse({ name: "  Sports   Day " }).name);
  assert.deepEqual(created, { id: "new-1", name: "Sports Day", hidden: false });
  assert.equal(categories.at(-1)?.nameKey, "sports day");

  const duplicate = await createExpenseCategory(db, "FUEL");
  assert.deepEqual(duplicate, { error: 'A category called "FUEL" already exists.', status: 409 });
  assert.equal(categories.length, 2);
});

it("renames and hides a category, allowing a case-only rename of itself", async () => {
  const { db, categories } = categoryDb([fuel, annualDay]);
  assert.deepEqual(await updateExpenseCategory(db, "fuel", { name: "FUEL" }), { id: "fuel", name: "FUEL", hidden: false });
  assert.equal(categories[0]?.nameKey, "fuel");

  const clash = await updateExpenseCategory(db, "fuel", { name: "annual day" });
  assert.equal("error" in clash && clash.status, 409);

  assert.deepEqual(await updateExpenseCategory(db, "fuel", { hidden: true }), { id: "fuel", name: "FUEL", hidden: true });
  const missing = await updateExpenseCategory(db, "nope", { hidden: true });
  assert.equal("error" in missing && missing.status, 404);
});

it("needs a visible category for a new expense but lets an edit keep its hidden one", async () => {
  const { db } = categoryDb([fuel, annualDay], [{ id: "old", categoryId: "annual" }]);

  const created = await createExpense(db, input("fuel"));
  assert.equal("error" in created ? created.error : created.categoryName, "Fuel");

  const hidden = await createExpense(db, input("annual"));
  assert.equal("error" in hidden && hidden.status, 400);
  const unknown = await createExpense(db, input("nope"));
  assert.equal("error" in unknown && unknown.status, 400);

  const kept = await updateExpense(db, "old", input("annual"));
  assert.equal("error" in kept ? kept.error : kept.categoryName, "Annual Day");

  const { db: db2 } = categoryDb([fuel, annualDay], [{ id: "other", categoryId: "fuel" }]);
  const movedToHidden = await updateExpense(db2, "other", input("annual"));
  assert.equal("error" in movedToHidden && movedToHidden.status, 400);

  const missing = await updateExpense(db, "missing", input("fuel"));
  assert.equal("error" in missing && missing.status, 404);
});

it("requires date, amount, category and mode but not the optional details", () => {
  const parsed = expenseSchema.parse({
    spentOn: "2026-12-11",
    amount: 1500,
    categoryId: "fuel",
    mode: "BANK",
    paidTo: "  ",
    billNo: "",
  });
  assert.equal(parsed.paidTo, null);
  assert.equal(parsed.billNo, null);
  assert.equal(parsed.note, null);
  assert.equal(expenseSchema.safeParse({ spentOn: "2026-12-11", amount: 0, categoryId: "x", mode: "CASH" }).success, false);
  assert.equal(expenseSchema.safeParse({ amount: 100, categoryId: "x", mode: "CASH" }).success, false);
  assert.equal(expenseSchema.safeParse({ spentOn: "2026-12-11", amount: 100, mode: "CASH" }).success, false);
  assert.equal(expenseSchema.safeParse({ spentOn: "2026-12-11", amount: 100, categoryId: "x" }).success, false);
  assert.equal(createExpenseCategorySchema.safeParse({ name: "   " }).success, false);
});

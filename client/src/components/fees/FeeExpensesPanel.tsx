import { useCallback, useEffect, useState, type FormEvent } from "react";
import { api } from "../../api";
import {
  formatInr,
  istToday,
  monthBounds,
  paymentModeLabel,
  paymentModes,
  type Expense,
  type ExpenseCategory,
  type FeePaymentMode,
  type ModeTotals,
} from "../../fees";

type ExpenseList = {
  from: string;
  to: string;
  total: number | null;
  count: number;
  byMode: ModeTotals | null;
  expenses: Expense[];
};

type Draft = {
  spentOn: string;
  amount: string;
  categoryId: string;
  mode: "" | FeePaymentMode;
  paidTo: string;
  billNo: string;
  note: string;
};

const NEW_CATEGORY = "__new__";

const emptyDraft = (): Draft => ({
  spentOn: istToday(),
  amount: "",
  categoryId: "",
  mode: "",
  paidTo: "",
  billNo: "",
  note: "",
});

function draftFrom(expense: Expense): Draft {
  return {
    spentOn: expense.spentOn,
    amount: String(expense.amount),
    categoryId: expense.categoryId,
    mode: expense.mode,
    paidTo: expense.paidTo ?? "",
    billNo: expense.billNo ?? "",
    note: expense.note ?? "",
  };
}

const inputClass = "mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 min-h-[44px]";
const smallButton = "rounded border border-slate-300 px-3 py-1 text-sm text-slate-700 hover:bg-slate-50 disabled:opacity-50";

function ManageCategories({
  categories,
  onChanged,
  onAdd,
}: {
  categories: ExpenseCategory[];
  onChanged: () => Promise<void>;
  onAdd: (name: string) => Promise<string | null>;
}) {
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameTo, setRenameTo] = useState("");
  const [newName, setNewName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(id: string, change: { name?: string; hidden?: boolean }) {
    setBusy(true);
    setError(null);
    const r = await api<ExpenseCategory>(`/api/v1/admin/fees/expense-categories/${id}`, { method: "PATCH", json: change });
    setBusy(false);
    if (!r.ok) {
      setError(r.error ?? "Could not update the category");
      return;
    }
    setRenamingId(null);
    await onChanged();
  }

  async function add(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    const problem = await onAdd(newName);
    setBusy(false);
    setError(problem);
    if (!problem) setNewName("");
  }

  return (
    <details className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <summary className="cursor-pointer font-semibold text-slate-900">Manage categories</summary>
      <p className="text-sm text-slate-600 mt-1">
        Rename a category to fix its name everywhere. Hide one you no longer use: it leaves the add form, but old
        expenses keep it.
      </p>
      <form className="mt-3 flex flex-wrap items-end gap-2" onSubmit={(event) => void add(event)}>
        <label className="text-sm text-slate-700">
          New category
          <input
            className={inputClass}
            maxLength={60}
            placeholder="e.g. Fuel"
            value={newName}
            onChange={(event) => setNewName(event.target.value)}
          />
        </label>
        <button type="submit" disabled={busy || !newName.trim()} className={`${smallButton} min-h-[44px]`}>
          Add
        </button>
      </form>
      {error ? <p className="text-sm text-red-600 mt-2">{error}</p> : null}
      <ul className="mt-3 divide-y divide-slate-100">
        {categories.map((category) => (
          <li key={category.id} className="flex flex-wrap items-center gap-2 py-2">
            {renamingId === category.id ? (
              <form
                className="flex flex-1 flex-wrap items-center gap-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  void save(category.id, { name: renameTo });
                }}
              >
                <input
                  autoFocus
                  className="rounded-lg border border-slate-300 px-3 py-1.5"
                  maxLength={60}
                  value={renameTo}
                  onChange={(event) => setRenameTo(event.target.value)}
                />
                <button type="submit" disabled={busy || !renameTo.trim()} className={smallButton}>
                  Save
                </button>
                <button type="button" className={smallButton} onClick={() => setRenamingId(null)}>
                  Cancel
                </button>
              </form>
            ) : (
              <>
                <span className={`flex-1 ${category.hidden ? "text-slate-400" : "text-slate-900"}`}>
                  {category.name}
                  {category.hidden ? " (hidden)" : ""}
                </span>
                <button
                  type="button"
                  className={smallButton}
                  disabled={busy}
                  onClick={() => {
                    setRenamingId(category.id);
                    setRenameTo(category.name);
                    setError(null);
                  }}
                >
                  Rename
                </button>
                <button
                  type="button"
                  className={smallButton}
                  disabled={busy}
                  onClick={() => void save(category.id, { hidden: !category.hidden })}
                >
                  {category.hidden ? "Show" : "Hide"}
                </button>
              </>
            )}
          </li>
        ))}
      </ul>
    </details>
  );
}

export function FeeExpensesPanel({ showTotals = false }: { showTotals?: boolean }) {
  const initial = monthBounds(istToday());
  const [month, setMonth] = useState(initial.month);
  const [from, setFrom] = useState(initial.from);
  const [to, setTo] = useState(initial.to);
  const [categoryFilter, setCategoryFilter] = useState("");
  const [modeFilter, setModeFilter] = useState<"" | FeePaymentMode>("");
  const [data, setData] = useState<ExpenseList | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [categories, setCategories] = useState<ExpenseCategory[]>([]);

  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingHiddenCategory, setEditingHiddenCategory] = useState<ExpenseCategory | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [addingCategory, setAddingCategory] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState("");
  const [categoryError, setCategoryError] = useState<string | null>(null);

  const loadCategories = useCallback(async () => {
    const r = await api<ExpenseCategory[]>("/api/v1/admin/fees/expense-categories");
    if (r.ok && r.data) setCategories(r.data);
  }, []);

  const load = useCallback(async () => {
    setLoadError(null);
    const params = new URLSearchParams({ from, to });
    if (categoryFilter) params.set("categoryId", categoryFilter);
    if (modeFilter) params.set("mode", modeFilter);
    const r = await api<ExpenseList>(`/api/v1/admin/fees/expenses?${params}`);
    if (!r.ok || !r.data) {
      setLoadError(r.error ?? "Could not load expenses");
      return;
    }
    setData(r.data);
  }, [from, to, categoryFilter, modeFilter]);

  useEffect(() => {
    void loadCategories();
  }, [loadCategories]);

  useEffect(() => {
    void load();
  }, [load]);

  const refreshAfterCategoryChange = useCallback(async () => {
    await Promise.all([loadCategories(), load()]);
  }, [loadCategories, load]);

  /** Returns an error message, or null when the category was added. */
  async function addCategory(name: string, select = false): Promise<string | null> {
    const r = await api<ExpenseCategory>("/api/v1/admin/fees/expense-categories", { method: "POST", json: { name } });
    if (!r.ok || !r.data) return r.error ?? "Could not add the category";
    await loadCategories();
    if (select) setDraft((current) => ({ ...current, categoryId: r.data!.id }));
    return null;
  }

  async function addCategoryFromForm() {
    setCategoryError(null);
    const error = await addCategory(newCategoryName, true);
    if (error) {
      setCategoryError(error);
      return;
    }
    setAddingCategory(false);
    setNewCategoryName("");
  }

  const formCategories = categories.filter((category) => !category.hidden);
  if (editingHiddenCategory && !formCategories.some((category) => category.id === editingHiddenCategory.id)) {
    formCategories.push(editingHiddenCategory);
  }

  function startEdit(expense: Expense) {
    setEditingId(expense.id);
    setDraft(draftFrom(expense));
    const current = categories.find((category) => category.id === expense.categoryId);
    setEditingHiddenCategory(current?.hidden ? current : null);
    setFormError(null);
    setSaved(null);
    setAddingCategory(false);
  }

  function resetForm() {
    setEditingId(null);
    setEditingHiddenCategory(null);
    setDraft(emptyDraft());
    setFormError(null);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setSaved(null);
    const amount = Number(draft.amount);
    if (!draft.spentOn) return setFormError("Choose a date.");
    if (!Number.isInteger(amount) || amount < 1) return setFormError("Enter an amount of at least ₹1.");
    if (!draft.categoryId) return setFormError("Choose a category.");
    if (!draft.mode) return setFormError("Choose a payment mode.");
    setFormError(null);
    setSaving(true);
    const body = {
      spentOn: draft.spentOn,
      amount,
      categoryId: draft.categoryId,
      mode: draft.mode,
      paidTo: draft.paidTo,
      billNo: draft.billNo,
      note: draft.note,
    };
    const r = await api<Expense>(
      editingId ? `/api/v1/admin/fees/expenses/${editingId}` : "/api/v1/admin/fees/expenses",
      { method: editingId ? "PATCH" : "POST", json: body }
    );
    setSaving(false);
    if (!r.ok) {
      setFormError(r.error ?? "Could not save the expense");
      return;
    }
    setSaved(editingId ? "Expense updated." : "Expense added.");
    resetForm();
    await load();
  }

  return (
    <div className="space-y-4">
      <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <h2 className="font-semibold text-slate-900">{editingId ? "Edit expense" : "Add expense"}</h2>
        <p className="text-sm text-slate-600 mt-1">
          Date, amount, category and payment mode are required. Expenses can be edited later but not deleted.
        </p>
        <form className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4" onSubmit={(event) => void submit(event)}>
          <label className="text-sm text-slate-700">
            Date *
            <input
              type="date"
              className={inputClass}
              value={draft.spentOn}
              onChange={(event) => setDraft({ ...draft, spentOn: event.target.value })}
            />
          </label>
          <label className="text-sm text-slate-700">
            Amount (₹) *
            <input
              className={inputClass}
              inputMode="numeric"
              placeholder="e.g. 2500"
              value={draft.amount}
              onChange={(event) => {
                const amount = event.target.value.replace(/[,₹\s]/g, "");
                if (/^\d{0,8}$/.test(amount)) setDraft({ ...draft, amount });
              }}
            />
          </label>
          <label className="text-sm text-slate-700">
            Category *
            <select
              className={inputClass}
              value={addingCategory ? NEW_CATEGORY : draft.categoryId}
              onChange={(event) => {
                if (event.target.value === NEW_CATEGORY) {
                  setAddingCategory(true);
                  setCategoryError(null);
                  return;
                }
                setAddingCategory(false);
                setDraft({ ...draft, categoryId: event.target.value });
              }}
            >
              <option value="">Choose…</option>
              {formCategories.map((category) => (
                <option key={category.id} value={category.id}>
                  {category.name}
                  {category.hidden ? " (hidden)" : ""}
                </option>
              ))}
              <option value={NEW_CATEGORY}>+ Add new category…</option>
            </select>
          </label>
          <label className="text-sm text-slate-700">
            Payment mode *
            <select
              className={inputClass}
              value={draft.mode}
              onChange={(event) => setDraft({ ...draft, mode: event.target.value as Draft["mode"] })}
            >
              <option value="">Choose…</option>
              {paymentModes.map((mode) => (
                <option key={mode} value={mode}>{paymentModeLabel[mode]}</option>
              ))}
            </select>
          </label>
          {addingCategory ? (
            <div className="flex flex-wrap items-end gap-2 rounded-lg bg-slate-50 p-3 sm:col-span-2 lg:col-span-4">
              <label className="text-sm text-slate-700">
                New category name
                <input
                  autoFocus
                  className={inputClass}
                  maxLength={60}
                  placeholder="e.g. Fuel"
                  value={newCategoryName}
                  onChange={(event) => setNewCategoryName(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      void addCategoryFromForm();
                    }
                  }}
                />
              </label>
              <button
                type="button"
                disabled={!newCategoryName.trim()}
                className="rounded-lg bg-brand-600 px-4 py-2 text-white font-medium min-h-[44px] disabled:opacity-50"
                onClick={() => void addCategoryFromForm()}
              >
                Add category
              </button>
              <button
                type="button"
                className="rounded-lg border border-slate-300 px-4 py-2 min-h-[44px]"
                onClick={() => {
                  setAddingCategory(false);
                  setNewCategoryName("");
                  setCategoryError(null);
                }}
              >
                Cancel
              </button>
              {categoryError ? <p className="w-full text-sm text-red-600">{categoryError}</p> : null}
            </div>
          ) : null}
          <label className="text-sm text-slate-700">
            Paid to
            <input
              className={inputClass}
              maxLength={120}
              placeholder="Person or shop"
              value={draft.paidTo}
              onChange={(event) => setDraft({ ...draft, paidTo: event.target.value })}
            />
          </label>
          <label className="text-sm text-slate-700">
            Bill / voucher no.
            <input
              className={inputClass}
              maxLength={60}
              value={draft.billNo}
              onChange={(event) => setDraft({ ...draft, billNo: event.target.value })}
            />
          </label>
          <label className="text-sm text-slate-700 sm:col-span-2">
            Note
            <input
              className={inputClass}
              maxLength={300}
              value={draft.note}
              onChange={(event) => setDraft({ ...draft, note: event.target.value })}
            />
          </label>
          <div className="flex flex-wrap items-center gap-3 sm:col-span-2 lg:col-span-4">
            <button
              type="submit"
              disabled={saving || addingCategory}
              className="rounded-lg bg-brand-600 px-4 py-2 text-white font-medium min-h-[44px] disabled:opacity-50"
            >
              {saving ? "Saving…" : editingId ? "Save changes" : "Add expense"}
            </button>
            {editingId ? (
              <button
                type="button"
                className="rounded-lg border border-slate-300 px-4 py-2 min-h-[44px]"
                onClick={resetForm}
              >
                Cancel
              </button>
            ) : null}
            {formError ? <p className="text-sm text-red-600">{formError}</p> : null}
            {saved ? <p className="text-sm text-emerald-700">{saved}</p> : null}
          </div>
        </form>
      </section>

      <ManageCategories
        categories={categories}
        onChanged={refreshAfterCategoryChange}
        onAdd={(name) => addCategory(name)}
      />

      <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <h2 className="font-semibold text-slate-900">Expenses</h2>
        {loadError ? <p className="text-sm text-red-600 mt-3">{loadError}</p> : null}
        <div className="mt-3 flex flex-wrap gap-3">
          <label className="text-sm">
            <span className="block text-slate-600 mb-1">Month</span>
            <input
              type="month"
              className="rounded-lg border px-3 py-2 min-h-[44px]"
              value={month}
              onChange={(event) => {
                const value = event.target.value;
                setMonth(value);
                if (!value) return;
                const bounds = monthBounds(`${value}-01`);
                setFrom(bounds.from);
                setTo(bounds.to);
              }}
            />
          </label>
          <label className="text-sm">
            <span className="block text-slate-600 mb-1">From</span>
            <input
              type="date"
              className="rounded-lg border px-3 py-2 min-h-[44px]"
              value={from}
              onChange={(event) => setFrom(event.target.value)}
            />
          </label>
          <label className="text-sm">
            <span className="block text-slate-600 mb-1">To</span>
            <input
              type="date"
              className="rounded-lg border px-3 py-2 min-h-[44px]"
              value={to}
              onChange={(event) => setTo(event.target.value)}
            />
          </label>
          <label className="text-sm">
            <span className="block text-slate-600 mb-1">Category</span>
            <select
              className="rounded-lg border bg-white px-3 py-2 min-h-[44px]"
              value={categoryFilter}
              onChange={(event) => setCategoryFilter(event.target.value)}
            >
              <option value="">All categories</option>
              {categories.map((category) => (
                <option key={category.id} value={category.id}>
                  {category.name}
                  {category.hidden ? " (hidden)" : ""}
                </option>
              ))}
            </select>
          </label>
          <label className="text-sm">
            <span className="block text-slate-600 mb-1">Payment mode</span>
            <select
              className="rounded-lg border bg-white px-3 py-2 min-h-[44px]"
              value={modeFilter}
              onChange={(event) => setModeFilter(event.target.value as "" | FeePaymentMode)}
            >
              <option value="">All modes</option>
              {paymentModes.map((mode) => (
                <option key={mode} value={mode}>{paymentModeLabel[mode]}</option>
              ))}
            </select>
          </label>
        </div>

        {data ? (
          <>
            {showTotals && data.total != null && data.byMode ? (
              <>
                <p className="mt-4 text-sm text-slate-800">
                  Spent {formatInr(data.total)} · {data.count} {data.count === 1 ? "expense" : "expenses"}
                </p>
                <p className="mt-1 text-sm text-slate-600">
                  {paymentModes.map((mode) => `${paymentModeLabel[mode]} ${formatInr(data.byMode![mode])}`).join(" · ")}
                </p>
              </>
            ) : (
              <p className="mt-4 text-sm text-slate-600">
                {data.count} {data.count === 1 ? "expense" : "expenses"}
              </p>
            )}
            <div className="mt-3 overflow-x-auto">
              <table className="min-w-full text-sm">
                <thead className="bg-slate-50 text-left text-slate-600">
                  <tr>
                    <th className="p-2">Date</th>
                    <th className="p-2">Category</th>
                    <th className="p-2">Paid to</th>
                    <th className="p-2">Bill no.</th>
                    <th className="p-2">Mode</th>
                    <th className="p-2">Note</th>
                    <th className="p-2 text-right">Amount</th>
                    <th className="p-2" />
                  </tr>
                </thead>
                <tbody>
                  {data.expenses.length === 0 ? (
                    <tr>
                      <td className="p-3 text-slate-500" colSpan={8}>
                        No expense in this range.
                      </td>
                    </tr>
                  ) : (
                    data.expenses.map((expense) => (
                      <tr
                        key={expense.id}
                        className={`border-t border-slate-100 ${editingId === expense.id ? "bg-amber-50" : ""}`}
                      >
                        <td className="p-2 whitespace-nowrap">{expense.spentOn}</td>
                        <td className="p-2">{expense.categoryName}</td>
                        <td className="p-2">{expense.paidTo || "—"}</td>
                        <td className="p-2">{expense.billNo || "—"}</td>
                        <td className="p-2">{paymentModeLabel[expense.mode]}</td>
                        <td className="p-2">{expense.note || "—"}</td>
                        <td className="p-2 text-right">{formatInr(expense.amount)}</td>
                        <td className="p-2 text-right">
                          <button
                            type="button"
                            className="rounded border px-3 py-1 text-slate-700 hover:bg-slate-50"
                            onClick={() => {
                              startEdit(expense);
                              window.scrollTo({ top: 0, behavior: "smooth" });
                            }}
                          >
                            Edit
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </>
        ) : (
          !loadError && <p className="mt-3 text-sm text-slate-500">Loading expenses…</p>
        )}
      </section>
    </div>
  );
}

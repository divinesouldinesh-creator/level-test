import { useCallback, useEffect, useState } from "react";
import { api } from "../../api";
import {
  formatInr,
  istToday,
  monthBounds,
  paymentModeLabel as modeLabel,
  paymentModes,
  type FeePaymentMode,
  type ModeTotals,
} from "../../fees";

type CollectionRow = {
  id: string;
  amount: number;
  mode: FeePaymentMode;
  receiptNo: string;
  paidOn: string;
  family: string;
};

type TargetLine = { target: number; received: number; stillToCollect: number };

type Targets = {
  academicYear: string;
  month: string;
  yearly: TargetLine;
  monthlyThisMonth: TargetLine;
  monthlyYearToDate: TargetLine;
  oneTimeTarget: number;
  monthlyWithOneTime: TargetLine;
  total: TargetLine;
  lastYearBalance: number;
};

type Collections = {
  from: string;
  to: string;
  total: number;
  count: number;
  payments: CollectionRow[];
  cashFlow: Record<"collected" | "spent" | "net", { total: number; byMode: ModeTotals }> | null;
};

function signedInr(n: number): string {
  return n < 0 ? `−${formatInr(-n)}` : formatInr(n);
}

function monthName(month: string): string {
  return new Intl.DateTimeFormat("en-IN", { month: "long", year: "numeric", timeZone: "UTC" }).format(
    new Date(`${month}-01T00:00:00Z`)
  );
}

function TargetTable({ targets }: { targets: Targets }) {
  const rows = [
    ["Yearly accounts, full year", targets.yearly, false],
    [`Monthly accounts, ${monthName(targets.month)}`, targets.monthlyThisMonth, false],
    ["Monthly accounts, April to this month", targets.monthlyYearToDate, false],
    ["One-time fees this year", null, false],
    ["Monthly accounts with one-time fees", targets.monthlyWithOneTime, false],
    ["This year's total", targets.total, true],
  ] as const;
  return (
    <div className="mt-3 overflow-x-auto rounded-lg border border-slate-200">
      <table className="min-w-full text-sm">
        <thead className="bg-slate-50 text-left text-slate-600">
          <tr>
            <th className="p-2">Academic year {targets.academicYear}</th>
            <th className="p-2 text-right">Target</th>
            <th className="p-2 text-right">Received</th>
            <th className="p-2 text-right">Still to collect</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([label, line, strong]) => (
            <tr key={label} className={`border-t border-slate-100 ${strong ? "font-semibold" : ""}`}>
              <td className="p-2 text-slate-700">{label}</td>
              <td className="p-2 text-right">{formatInr(line ? line.target : targets.oneTimeTarget)}</td>
              <td className="p-2 text-right">{line ? formatInr(line.received) : "—"}</td>
              <td className={`p-2 text-right ${line && line.stillToCollect < 0 ? "text-emerald-700" : line ? "text-rose-700" : ""}`}>
                {line ? signedInr(line.stillToCollect) : "—"}
              </td>
            </tr>
          ))}
          <tr className="border-t border-slate-200">
            <td className="p-2 text-slate-700">Last year's unpaid balance</td>
            <td className="p-2 text-right">{formatInr(targets.lastYearBalance)}</td>
            <td className="p-2 text-right text-slate-400">—</td>
            <td className="p-2 text-right">{formatInr(targets.lastYearBalance)}</td>
          </tr>
        </tbody>
      </table>
      <p className="px-2 py-2 text-xs text-slate-500">
        This year's total uses April to this month for monthly accounts, so this month is not counted twice.
        Last year's balance is not included in the targets.
        One-time fees are the annual, registration, admission and exam amounts actually charged on each account, not the class fee structure. A family that was not charged adds nothing.
        A receipt is not split between one-time fees and monthly fees. Received on monthly accounts is shown again on the combined monthly line, against monthly fees plus one-time fees.
        A negative still-to-collect means more was received than the target, usually an advance payment.
      </p>
    </div>
  );
}

function CashFlowTable({
  cashFlow,
}: {
  cashFlow: Record<"collected" | "spent" | "net", { total: number; byMode: ModeTotals }>;
}) {
  const lines = [
    ["collected", "Collected"],
    ["spent", "Spent"],
    ["net", "Balance"],
  ] as const;
  return (
    <div className="mt-4 overflow-x-auto rounded-lg border border-slate-200">
      <table className="min-w-full text-sm">
        <thead className="bg-slate-50 text-left text-slate-600">
          <tr>
            <th className="p-2" />
            {paymentModes.map((mode) => (
              <th key={mode} className="p-2 text-right">{modeLabel[mode]}</th>
            ))}
            <th className="p-2 text-right">Total</th>
          </tr>
        </thead>
        <tbody>
          {lines.map(([key, label]) => {
            const line = cashFlow[key];
            const isNet = key === "net";
            const tone = (n: number) => (isNet ? (n < 0 ? "text-rose-700" : "text-emerald-700") : "");
            return (
              <tr key={key} className={`border-t border-slate-100 ${isNet ? "font-semibold" : ""}`}>
                <td className="p-2 text-slate-700">{label}</td>
                {paymentModes.map((mode) => (
                  <td key={mode} className={`p-2 text-right ${tone(line.byMode[mode])}`}>
                    {signedInr(line.byMode[mode])}
                  </td>
                ))}
                <td className={`p-2 text-right ${tone(line.total)}`}>{signedInr(line.total)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

type DatePreset = "today" | "yesterday" | "month" | "custom";

const presets: [DatePreset, string][] = [
  ["today", "Today"],
  ["yesterday", "Yesterday"],
  ["month", "This month"],
  ["custom", "Custom"],
];

function dayBefore(day: string): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() - 1);
  return date.toISOString().slice(0, 10);
}

function presetRange(preset: Exclude<DatePreset, "custom">): { from: string; to: string } {
  const today = istToday();
  if (preset === "today") return { from: today, to: today };
  if (preset === "yesterday") {
    const yesterday = dayBefore(today);
    return { from: yesterday, to: yesterday };
  }
  const { from, to } = monthBounds(today);
  return { from, to };
}

function readableDay(day: string): string {
  return new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(
    new Date(`${day}T00:00:00Z`)
  );
}

function rangeLabel(from: string, to: string): string {
  return from === to ? readableDay(from) : `${readableDay(from)} – ${readableDay(to)}`;
}

export function FeeCollectionsPanel({ showSummary = false }: { showSummary?: boolean }) {
  const initial = presetRange("month");
  const [preset, setPreset] = useState<DatePreset>("month");
  const [from, setFrom] = useState(initial.from);
  const [to, setTo] = useState(initial.to);
  const [data, setData] = useState<Collections | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [modeFilter, setModeFilter] = useState<"" | FeePaymentMode>("");
  const [targets, setTargets] = useState<Targets | null>(null);
  const [targetError, setTargetError] = useState<string | null>(null);

  const rows = data ? data.payments.filter((payment) => !modeFilter || payment.mode === modeFilter) : [];
  const total = rows.reduce((sum, payment) => sum + payment.amount, 0);
  const byMode = paymentModes.map((mode) => {
    const list = data?.payments.filter((payment) => payment.mode === mode) ?? [];
    return { mode, total: list.reduce((sum, payment) => sum + payment.amount, 0), count: list.length };
  });

  const load = useCallback(async (start: string, end: string) => {
    setError(null);
    const r = await api<Collections>(
      `/api/v1/admin/fees/collections?from=${encodeURIComponent(start)}&to=${encodeURIComponent(end)}`
    );
    if (!r.ok || !r.data) {
      setError(r.error ?? "Could not load payments");
      return;
    }
    setData(r.data);
  }, []);

  useEffect(() => {
    void load(from, to);
  }, [from, to, load]);

  useEffect(() => {
    if (!showSummary) return;
    void api<Targets>("/api/v1/admin/fees/targets").then((r) => {
      if (!r.ok || !r.data) {
        setTargetError(r.error ?? "Could not load fee targets");
        return;
      }
      setTargets(r.data);
    });
  }, [showSummary]);

  return (
    <div className="space-y-4">
    {showSummary ? (
    <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <h2 className="font-semibold text-slate-900">This year</h2>
      <p className="text-sm text-slate-600 mt-1">
        Fee target, money received and what is still to collect for the academic year.
      </p>
      {targetError ? <p className="mt-3 text-sm text-red-600">{targetError}</p> : null}
      {targets ? <TargetTable targets={targets} /> : !targetError ? (
        <p className="mt-3 text-sm text-slate-500">Loading targets…</p>
      ) : null}
    </section>
    ) : null}

    <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <h2 className="font-semibold text-slate-900">Collections</h2>
      <p className="text-sm text-slate-600 mt-1">
        Fees collected, expenses paid and the balance left for each payment mode, for the dates below.
      </p>
      {error ? <p className="text-sm text-red-600 mt-3">{error}</p> : null}
      <div className="mt-3 flex flex-wrap items-end gap-3">
        <div className="flex flex-wrap gap-1 rounded-xl border border-slate-200 bg-slate-100 p-1" role="group" aria-label="Dates">
          {presets.map(([id, label]) => (
            <button
              key={id}
              type="button"
              aria-pressed={preset === id}
              onClick={() => {
                setPreset(id);
                if (id === "custom") return;
                const range = presetRange(id);
                setFrom(range.from);
                setTo(range.to);
              }}
              className={`rounded-lg px-4 py-2 text-sm font-medium min-h-[40px] ${
                preset === id
                  ? "bg-white text-brand-900 shadow-sm border border-slate-200"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        {preset === "custom" ? (
          <>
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
          </>
        ) : null}
        <label className="text-sm">
          <span className="block text-slate-600 mb-1">Payment mode</span>
          <select
            className="rounded-lg border bg-white px-3 py-2 min-h-[44px]"
            value={modeFilter}
            onChange={(event) => setModeFilter(event.target.value as "" | FeePaymentMode)}
          >
            <option value="">All modes</option>
            {paymentModes.map((mode) => (
              <option key={mode} value={mode}>{modeLabel[mode]}</option>
            ))}
          </select>
        </label>
      </div>
      {from && to ? <p className="mt-2 text-sm text-slate-600">Showing {rangeLabel(from, to)}</p> : null}

      {data ? (
        <>
          {data.cashFlow ? (
            <CashFlowTable cashFlow={data.cashFlow} />
          ) : (
            <p className="mt-4 text-sm text-slate-800">
              Collected {formatInr(data.total)} · {data.count} {data.count === 1 ? "receipt" : "receipts"}
            </p>
          )}
          <h3 className="mt-5 font-medium text-slate-900">Fee receipts</h3>
          <p className="mt-1 text-sm text-slate-800">
            {modeFilter ? `${modeLabel[modeFilter]}: ` : ""}
            {formatInr(total)} · {rows.length} {rows.length === 1 ? "receipt" : "receipts"}
          </p>
          <p className="mt-1 text-sm text-slate-600">
            {byMode.map((m) => `${modeLabel[m.mode]} ${formatInr(m.total)} (${m.count})`).join(" · ")}
          </p>
          <div className="mt-3 overflow-x-auto">
            <table className="min-w-full text-sm">
              <thead className="bg-slate-50 text-left text-slate-600">
                <tr>
                  <th className="p-2">Date</th>
                  <th className="p-2">Receipt</th>
                  <th className="p-2">Family</th>
                  <th className="p-2">Mode</th>
                  <th className="p-2 text-right">Amount</th>
                </tr>
              </thead>
              <tbody>
                {rows.length === 0 ? (
                  <tr>
                    <td className="p-3 text-slate-500" colSpan={5}>
                      {modeFilter ? `No ${modeLabel[modeFilter]} payment in this range.` : "No payment in this range."}
                    </td>
                  </tr>
                ) : (
                  rows.map((payment) => (
                    <tr key={payment.id} className="border-t border-slate-100">
                      <td className="p-2">{payment.paidOn}</td>
                      <td className="p-2">{payment.receiptNo}</td>
                      <td className="p-2">{payment.family || "—"}</td>
                      <td className="p-2">{modeLabel[payment.mode]}</td>
                      <td className="p-2 text-right">{formatInr(payment.amount)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </>
      ) : (
        <p className="mt-3 text-sm text-slate-500">Loading payments…</p>
      )}
    </section>
    </div>
  );
}

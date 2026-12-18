import { useEffect, useState } from "react";
import { api } from "../../api";
import { istToday } from "../../fees";

type ClassOption = { id: string; name: string };

type ClassRow = {
  classId: string;
  className: string;
  studentCount: number;
  unpaidCount: number;
  percent: number;
};

type Summary = {
  month: string;
  classes: ClassRow[];
  total: { studentCount: number; unpaidCount: number; percent: number };
};

function monthLabel(month: string): string {
  return new Intl.DateTimeFormat("en-IN", { month: "long", year: "numeric", timeZone: "UTC" }).format(
    new Date(`${month}-01T00:00:00Z`)
  );
}

function formatPercent(value: number): string {
  return `${value % 1 === 0 ? value.toFixed(0) : value.toFixed(1)}%`;
}

export function FeeNoPaymentSummary({
  classes,
  onShowStudents,
}: {
  classes: ClassOption[];
  onShowStudents: (classId: string, month: string) => void;
}) {
  const thisMonth = istToday().slice(0, 7);
  const [classId, setClassId] = useState("");
  const [month, setMonth] = useState(thisMonth);
  const [data, setData] = useState<Summary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    const params = new URLSearchParams({ month });
    if (classId) params.set("classId", classId);
    void api<Summary>(`/api/v1/admin/fees/no-payment-by-class?${params}`)
      .then((r) => {
        if (!active) return;
        if (!r.ok || !r.data) {
          setError(r.error ?? "Could not load the no-payment summary");
          setData(null);
          return;
        }
        setData(r.data);
      })
      .catch(() => {
        if (active) setError("Could not load the no-payment summary");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [classId, month]);

  const rows = data?.classes ?? [];
  const showTotal = !classId && rows.length > 1;

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <h2 className="font-semibold text-slate-900">No payment, still due</h2>
      <p className="text-sm text-slate-600 mt-1">
        Students who still owe money and made no payment in the chosen month. Students who already paid in full are not counted.
        Click a class to see those students.
      </p>
      <div className="mt-3 flex flex-wrap gap-3">
        <label className="text-sm">
          <span className="block text-slate-600 mb-1">Class</span>
          <select
            className="rounded-lg border bg-white px-3 py-2 min-h-[44px]"
            value={classId}
            onChange={(event) => setClassId(event.target.value)}
          >
            <option value="">All classes</option>
            {classes.map((item) => (
              <option key={item.id} value={item.id}>{item.name}</option>
            ))}
          </select>
        </label>
        <label className="text-sm">
          <span className="block text-slate-600 mb-1">Month</span>
          <input
            type="month"
            className="rounded-lg border px-3 py-2 min-h-[44px]"
            max={thisMonth}
            value={month}
            onChange={(event) => {
              if (event.target.value) setMonth(event.target.value);
            }}
          />
        </label>
      </div>

      {error ? <p className="mt-3 text-sm text-red-600">{error}</p> : null}
      {loading ? <p className="mt-3 text-sm text-slate-500">Loading…</p> : null}
      {data && !loading ? (
        <>
          <p className="mt-3 text-sm text-slate-700">
            {monthLabel(data.month)}:{" "}
            <span className="font-medium text-slate-900">{data.total.unpaidCount}</span> of {data.total.studentCount} students
            ({formatPercent(data.total.percent)})
            {classId ? "" : " across the school"}.
          </p>
          {rows.length === 0 ? (
            <p className="mt-2 text-sm text-slate-600">No fee accounts in this class.</p>
          ) : (
            <div className="mt-3 overflow-x-auto">
              <table className="min-w-full text-sm">
                <thead className="bg-slate-50 text-left text-slate-600">
                  <tr>
                    <th className="p-2">Class</th>
                    <th className="p-2 text-right">Students</th>
                    <th className="p-2 text-right">No payment, still due</th>
                    <th className="p-2 text-right">Percentage</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.classId} className="border-t border-slate-100">
                      <td className="p-2">
                        <button
                          type="button"
                          className="font-medium text-brand-800 hover:underline"
                          onClick={() => onShowStudents(row.classId, data.month)}
                        >
                          {row.className}
                        </button>
                      </td>
                      <td className="p-2 text-right">{row.studentCount}</td>
                      <td className="p-2 text-right">{row.unpaidCount}</td>
                      <td className="p-2 text-right font-medium">{formatPercent(row.percent)}</td>
                    </tr>
                  ))}
                  {showTotal ? (
                    <tr className="border-t border-slate-200 font-semibold">
                      <td className="p-2">All classes</td>
                      <td className="p-2 text-right">{data.total.studentCount}</td>
                      <td className="p-2 text-right">{data.total.unpaidCount}</td>
                      <td className="p-2 text-right">{formatPercent(data.total.percent)}</td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          )}
        </>
      ) : null}
    </section>
  );
}

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../../api";
import { formatInr, type FeeAccountSnapshot } from "../../fees";
import { emptyFeeSearchFilters, FeeSearchFilters, feeSearchFilterParams } from "./FeeSearchFilters";
import { FeeNoPaymentSummary } from "./FeeNoPaymentSummary";

type StudentHit = {
  id: string;
  fullName: string;
  username: string;
  className: string;
  classLabel: string;
  sectionName: string;
  balance?: number;
  billingMode?: "MONTHLY" | "YEARLY" | null;
};

type ClassOption = { id: string; name: string };

type Toast = { type: "ok" | "err"; message: string };

function sessionMonths(academicYear: string): { key: string; label: string }[] {
  const start = Number(academicYear.slice(0, 4));
  if (!start) return [];
  const keys: string[] = [];
  for (let month = 4; month <= 12; month++) keys.push(`${start}-${String(month).padStart(2, "0")}`);
  for (let month = 1; month <= 3; month++) keys.push(`${start + 1}-${String(month).padStart(2, "0")}`);
  return keys.map((key) => ({
    key,
    label: new Date(Date.UTC(Number(key.slice(0, 4)), Number(key.slice(5)) - 1, 1)).toLocaleDateString("en-IN", {
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    }),
  }));
}

const oneTimeRows = [
  { key: "annual", label: "Annual" },
  { key: "admission", label: "Activity" },
  { key: "registration", label: "Registration" },
  { key: "exam", label: "Exam" },
] as const;

function studentSearchUrl(term: string, classId: string): string | null {
  const q = term.trim();
  if (q.length < 2) return null;
  const params = new URLSearchParams();
  params.set("q", q);
  if (classId) params.set("classId", classId);
  params.set("page", "1");
  params.set("pageSize", "20");
  params.set("brief", "1");
  return `/api/v1/admin/students?${params}`;
}

function WorkingNote({ label }: { label: string }) {
  return (
    <p className="mt-2 flex items-center gap-2 text-sm text-slate-600">
      <span
        className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-slate-300 border-t-slate-700"
        aria-hidden
      />
      {label}
    </p>
  );
}

function AccountFeeSummary({ account }: { account: FeeAccountSnapshot }) {
  const from = account.discountEffectiveFrom
    ? sessionMonths(account.academicYear).find((m) => m.key === account.discountEffectiveFrom)?.label
    : null;
  return (
    <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm space-y-1">
      <p>
        <span className="text-slate-600">Payment plan: </span>
        <span className="font-medium text-slate-900">{account.billingMode === "YEARLY" ? "Yearly" : "Monthly"}</span>
      </p>
      <p>
        <span className="text-slate-600">Standard fee: </span>
        <span className="font-medium text-slate-900">{formatInr(account.grossMonthly)} / month</span>
      </p>
      <p>
        <span className="text-slate-600">Discount: </span>
        <span className="font-medium text-slate-900">{formatInr(account.monthlyDiscount)}</span>
      </p>
      <p>
        <span className="text-slate-600">{account.billingMode === "YEARLY" ? "Agreed yearly fee: " : "Payable: "}</span>
        <span className="font-medium text-slate-900">
          {account.billingMode === "YEARLY"
            ? `${formatInr(account.yearlyPayable)} for ${account.academicYear}`
            : `${formatInr(account.netMonthly)} / month`}
        </span>
      </p>
      {account.members.some((m) => m.transportAmount > 0) ? (
        <p>
          <span className="text-slate-600">Transport: </span>
          <span className="font-medium text-slate-900">
            {account.members.map((m) => `${m.fullName} ${formatInr(m.transportAmount)}`).join(", ")} / month
          </span>
        </p>
      ) : null}
      {oneTimeRows.map((row) => {
        const line = account.concessions[row.key];
        if (line.gross <= 0 && !line.waived) return null;
        return (
          <p key={row.key}>
            <span className="text-slate-600">{row.label}: </span>
            <span className="font-medium text-slate-900">{line.waived ? "Nil" : formatInr(line.net)}</span>
            {line.discount > 0 && !line.waived ? <span className="text-slate-600"> (standard {formatInr(line.gross)})</span> : null}
          </p>
        );
      })}
      {from ? <p className="text-slate-600">From {from}. Earlier months stay as they were.</p> : null}
      {account.paid > 0 ? (
        <p>
          <span className="text-slate-600">Paid {formatInr(account.paid)}. Outstanding </span>
          <span className="font-medium text-slate-900">{formatInr(account.balance)}</span>
        </p>
      ) : null}
    </div>
  );
}


export function FeeAccountPanel({ openStudentId }: { openStudentId?: string | null }) {
  const [q, setQ] = useState("");
  const [classId, setClassId] = useState("");
  const [classes, setClasses] = useState<ClassOption[]>([]);
  const [hits, setHits] = useState<StudentHit[]>([]);
  const [filters, setFilters] = useState(emptyFeeSearchFilters);
  const [noPaymentMonth, setNoPaymentMonth] = useState("");
  const [page, setPage] = useState(1);
  const [matchCount, setMatchCount] = useState<number | null>(null);
  const [feeSummary, setFeeSummary] = useState<{
    academicYear: string;
    className: string | null;
    studentCount: number;
    dueCount: number;
  } | null>(null);
  const [pageSize, setPageSize] = useState(25);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [studentId, setStudentId] = useState("");
  const [account, setAccount] = useState<FeeAccountSnapshot | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<Toast | null>(null);
  const [siblingQ, setSiblingQ] = useState("");
  const [siblingClassId, setSiblingClassId] = useState("");
  const [siblingHits, setSiblingHits] = useState<StudentHit[]>([]);
  const [siblingId, setSiblingId] = useState("");
  const [addingSibling, setAddingSibling] = useState(false);
  const chosenQuery = useRef<string | null>(null);
  const searchGen = useRef(0);
  const [searching, setSearching] = useState(false);
  const [siblingSearching, setSiblingSearching] = useState(false);
  const [opening, setOpening] = useState(false);

  const showToast = useCallback((t: Toast) => {
    setToast(t);
    window.setTimeout(() => setToast(null), 4000);
  }, []);

  const loadAccount = useCallback(async (id: string) => {
    setOpening(true);
    setBusy(true);
    setErr(null);
    try {
      const r = await api<FeeAccountSnapshot>(`/api/v1/admin/fees/students/${id}`);
      if (!r.ok || !r.data) {
        setErr(r.error ?? "Could not open this account");
        setAccount(null);
        return;
      }
      setAccount(r.data);
    } finally {
      setBusy(false);
      setOpening(false);
    }
  }, []);

  const selectStudent = useCallback(
    async (id: string, name?: string, keepSearch = false) => {
      if (!keepSearch) {
        searchGen.current += 1;
        setSearching(false);
        setMatchCount(null);
        setFeeSummary(null);
        chosenQuery.current = name ?? "";
        setQ(name ?? "");
        setHits([]);
      }
      setStudentId(id);
      setSiblingQ("");
      setSiblingId("");
      setSiblingHits([]);
      setAddingSibling(false);
      await loadAccount(id);
    },
    [loadAccount]
  );

  useEffect(() => {
    if (openStudentId) void selectStudent(openStudentId);
  }, [openStudentId, selectStudent]);

  useEffect(() => {
    void (async () => {
      const r = await api<ClassOption[]>("/api/v1/admin/classes");
      if (!r.ok || !r.data) return;
      setClasses([...r.data].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })));
    })();
  }, []);

  useEffect(() => {
    setSearchError(null);
    setMatchCount(null);
    setFeeSummary(null);
    setHits([]);
    if (chosenQuery.current != null && q.trim() === chosenQuery.current.trim()) {
      setSearching(false);
      return;
    }
    chosenQuery.current = null;
    const params = feeSearchFilterParams(filters);
    if (noPaymentMonth) params.set("noPaymentMonth", noPaymentMonth);
    let url = studentSearchUrl(q, classId);
    if (params.toString()) {
      if (q.trim()) params.set("q", q.trim());
      if (classId) params.set("classId", classId);
      params.set("page", String(page));
      url = `/api/v1/admin/fees/student-search?${params}`;
    }
    if (!url) {
      setSearching(false);
      return;
    }
    setSearching(true);
    const gen = ++searchGen.current;
    const t = window.setTimeout(() => {
      void (async () => {
        const r = await api<{
          students: StudentHit[];
          total?: number;
          pageSize?: number;
          academicYear?: string;
          className?: string | null;
          studentCount?: number;
          dueCount?: number;
        }>(url);
        if (gen !== searchGen.current) return;
        if (r.ok && r.data) {
          setHits(r.data.students);
          setMatchCount(r.data.total ?? null);
          if (r.data.pageSize) setPageSize(r.data.pageSize);
          if (r.data.academicYear && r.data.studentCount != null && r.data.dueCount != null) {
            setFeeSummary({
              academicYear: r.data.academicYear,
              className: r.data.className ?? null,
              studentCount: r.data.studentCount,
              dueCount: r.data.dueCount,
            });
          }
        } else {
          setSearchError(r.error ?? "Could not search students");
        }
        setSearching(false);
      })().catch(() => {
        if (gen !== searchGen.current) return;
        setSearchError("Could not search students");
        setSearching(false);
      });
    }, 250);
    return () => {
      window.clearTimeout(t);
      searchGen.current += 1;
      setSearching(false);
    };
  }, [q, classId, filters, page, noPaymentMonth]);

  useEffect(() => {
    const url = studentSearchUrl(siblingQ, siblingClassId);
    if (!url) {
      setSiblingSearching(false);
      setSiblingHits([]);
      setSiblingId("");
      return;
    }
    setSiblingSearching(true);
    let active = true;
    const t = window.setTimeout(() => {
      void (async () => {
        const r = await api<{ students: StudentHit[] }>(url);
        if (!active) return;
        setSiblingHits(r.data?.students ?? []);
        setSiblingSearching(false);
      })();
    }, 250);
    return () => {
      active = false;
      window.clearTimeout(t);
      setSiblingSearching(false);
    };
  }, [siblingQ, siblingClassId]);

  const siblingFilter = useMemo(() => {
    const inAccount = new Set(account?.members.map((m) => m.studentId) ?? []);
    return siblingHits.filter((s) => !inAccount.has(s.id));
  }, [account, siblingHits]);

  async function linkSibling() {
    if (!studentId || !siblingId) return;
    setBusy(true);
    const r = await api<FeeAccountSnapshot>(`/api/v1/admin/fees/students/${studentId}/link-sibling`, {
      method: "POST",
      json: { siblingStudentId: siblingId },
    });
    setBusy(false);
    if (!r.ok || !r.data) {
      showToast({ type: "err", message: r.error ?? "Could not link sibling" });
      return;
    }
    setAccount(r.data);
    setSiblingQ("");
    setSiblingId("");
    setSiblingHits([]);
    setAddingSibling(false);
    showToast({ type: "ok", message: "Sibling added. They now share this family account." });
  }


  return (
    <div className="space-y-4">
      {toast ? (
        <p className={`text-sm ${toast.type === "ok" ? "text-emerald-700" : "text-red-600"}`}>{toast.message}</p>
      ) : null}
      {err ? <p className="text-sm text-red-600">{err}</p> : null}

      <FeeNoPaymentSummary
        classes={classes}
        onShowStudents={(nextClassId, month) => {
          chosenQuery.current = null;
          setQ("");
          setClassId(nextClassId);
          setFilters(emptyFeeSearchFilters);
          setNoPaymentMonth(month);
          setPage(1);
        }}
      />

      <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <h2 className="font-semibold text-slate-900">Find student</h2>
        <p className="text-sm text-slate-600 mt-1">Search by name or student ID, or use the fee filters to find matching accounts.</p>
        <div className="mt-3 grid gap-3 md:grid-cols-2">
          <label className="text-sm">
            <span className="block text-slate-600 mb-1">Class</span>
            <select
              className="w-full rounded-lg border px-3 py-2 min-h-[44px]"
              value={classId}
              onChange={(e) => {
                chosenQuery.current = null;
                setPage(1);
                setNoPaymentMonth("");
                setClassId(e.target.value);
              }}
            >
              <option value="">All classes</option>
              {classes.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <label className="text-sm">
            <span className="block text-slate-600 mb-1">Name or student ID</span>
            <input
              className="w-full rounded-lg border px-3 py-2 min-h-[44px]"
              placeholder="Name or student ID"
              value={q}
              maxLength={120}
              onChange={(e) => {
                chosenQuery.current = null;
                setPage(1);
                setNoPaymentMonth("");
                setQ(e.target.value);
              }}
            />
          </label>
        </div>
        <div className="mt-3">
          <FeeSearchFilters value={filters} onChange={(value) => {
            if (chosenQuery.current !== null) setQ("");
            chosenQuery.current = null;
            setPage(1);
            setNoPaymentMonth("");
            setFilters(value);
          }} />
        </div>
        {noPaymentMonth ? (
          <p className="mt-3 text-sm text-slate-700">
            Showing students with no payment in {noPaymentMonth} who still owe money.
            <button
              type="button"
              className="ml-2 text-brand-800 hover:underline"
              onClick={() => {
                setNoPaymentMonth("");
                setPage(1);
              }}
            >
              Clear
            </button>
          </p>
        ) : null}
        {searchError ? <p className="mt-2 text-sm text-red-600">{searchError}</p> : null}
        {searching ? <WorkingNote label="Searching…" /> : opening ? <WorkingNote label="Opening account…" /> : null}
        {feeSummary && matchCount !== null && !searching ? (
          <p className="mt-3 text-sm text-slate-700">
            {feeSummary.className ? `${feeSummary.className} · ` : ""}
            {feeSummary.academicYear}.{" "}
            <span className="font-medium text-slate-900">{feeSummary.dueCount}</span> still to pay of {feeSummary.studentCount}.
            {matchCount !== feeSummary.studentCount ? ` Showing ${matchCount} matches.` : null}
          </p>
        ) : null}
        {matchCount === 0 ? <p className="mt-2 text-sm text-slate-600">No students match these filters.</p> : null}
        {hits.length > 0 ? (
          <ul className="mt-2 divide-y divide-slate-100 rounded-lg border border-slate-200">
            {hits.map((s) => (
              <li key={s.id}>
                <button
                  type="button"
                  className="w-full text-left px-3 py-2.5 hover:bg-slate-50 min-h-[44px]"
                  disabled={opening || busy}
                  onClick={() => void selectStudent(s.id, s.fullName, s.balance !== undefined)}
                >
                  <span className="font-medium text-slate-900">{s.fullName}</span>
                  {s.balance !== undefined ? (
                    <span className="block text-sm text-slate-600">
                      {[
                        s.username,
                        s.className,
                        s.sectionName,
                        s.billingMode === "YEARLY" ? "Yearly" : s.billingMode === "MONTHLY" ? "Monthly" : null,
                      ].filter(Boolean).join(" · ")} · Balance {formatInr(s.balance)}
                    </span>
                  ) : null}
                </button>
              </li>
            ))}
          </ul>
        ) : null}
        {matchCount !== null && (matchCount > pageSize || page > 1) ? (
          <div className="mt-2 flex flex-wrap items-center gap-3 text-sm text-slate-700">
            <button type="button" className="rounded border px-3 py-1 disabled:opacity-50" disabled={page === 1}
              onClick={() => setPage((current) => current - 1)}>Previous</button>
            <span>Page {page} · {matchCount} matches</span>
            <button type="button" className="rounded border px-3 py-1 disabled:opacity-50" disabled={page * pageSize >= matchCount}
              onClick={() => setPage((current) => current + 1)}>Next</button>
          </div>
        ) : null}
      </section>

      {account ? (
        <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm space-y-4">
          <div className="space-y-3">
            <p className="font-medium text-slate-900">{account.members.map((m) => m.fullName).join(", ")}</p>
            {addingSibling ? null : (
              <button
                type="button"
                className="rounded-lg border px-4 py-2 text-sm font-medium min-h-[44px]"
                onClick={() => setAddingSibling(true)}
              >
                Add sibling
              </button>
            )}
            {addingSibling ? (
            <>
            <div className="grid gap-3 md:grid-cols-2">
              <label className="text-sm">
                <span className="block text-slate-600 mb-1">Class</span>
                <select
                  className="w-full rounded-lg border px-3 py-2 min-h-[44px]"
                  value={siblingClassId}
                  onChange={(e) => {
                    setSiblingClassId(e.target.value);
                    setSiblingId("");
                  }}
                >
                  <option value="">All classes</option>
                  {classes.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="text-sm">
                <span className="block text-slate-600 mb-1">Name</span>
                <input
                  className="w-full rounded-lg border px-3 py-2 min-h-[44px]"
                  value={siblingQ}
                  onChange={(e) => setSiblingQ(e.target.value)}
                  placeholder="Name"
                />
                {siblingSearching ? <WorkingNote label="Searching…" /> : null}
              </label>
              {siblingQ.trim().length >= 2 ? (
                <label className="text-sm md:col-span-2">
                  <span className="block text-slate-600 mb-1">Sibling</span>
                  <select
                    className="w-full rounded-lg border px-3 py-2 min-h-[44px]"
                    value={siblingId}
                    onChange={(e) => setSiblingId(e.target.value)}
                  >
                    <option value="">{siblingFilter.length ? "Select" : "No match"}</option>
                    {siblingFilter.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.fullName}
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}
            </div>
            {siblingQ.trim().length >= 2 ? (
              <button
                type="button"
                className="rounded-lg bg-brand-600 text-white px-4 py-2 text-sm font-semibold min-h-[44px] disabled:opacity-50"
                disabled={busy || !siblingId}
                onClick={() => void linkSibling()}
              >
                Add to this account
              </button>
            ) : null}
            </>
            ) : null}
            {addingSibling ? null : <AccountFeeSummary account={account} />}
          </div>
        </section>
      ) : (
        <p className="text-slate-600">Search a student to open the family account.</p>
      )}
    </div>
  );
}

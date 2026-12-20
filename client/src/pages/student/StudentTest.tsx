import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { api } from "../../api";
import { useAuth } from "../../auth";
import { AppShell } from "../../components/AppShell";
import { studentNav } from "../../studentNav";
import { QuestionImage } from "../../components/QuestionImage";
import { QuestionResponse } from "../../components/QuestionResponse";
import {
  formatNumeric,
  isDraftAnswered,
  isNumericType,
  toSubmitAnswer,
  type DraftAnswer,
  type QuestionType,
} from "../../questionTypes";

type Q = {
  id: string;
  type?: QuestionType;
  stem: string;
  stemImageUrl?: string | null;
  options: string[];
  optionImageUrls?: (string | null)[];
  topicId: string;
};
type SavedTestProgress = {
  answers: Record<string, DraftAnswer>;
  idx: number;
};

type ReviewItem = {
  id: string;
  type?: QuestionType;
  stem: string;
  stemImageUrl?: string | null;
  options: string[];
  optionImageUrls?: (string | null)[];
  selectedOption: number | null;
  numericAnswer?: number | null;
  correctOption: number;
  correctNumeric?: number | null;
  isCorrect: boolean;
  topicId: string;
  topicName: string;
};

type ReportReason = "WRONG_ANSWER" | "UNCLEAR" | "BAD_DIAGRAM" | "OTHER";

const REPORT_REASONS: { id: ReportReason; label: string }[] = [
  { id: "WRONG_ANSWER", label: "Wrong answer" },
  { id: "UNCLEAR", label: "Unclear question" },
  { id: "BAD_DIAGRAM", label: "Bad or missing diagram" },
  { id: "OTHER", label: "Other" },
];

type ReviewPayload = {
  score: number;
  maxScore: number;
  percentage: number;
  questions: ReviewItem[];
  reportedQuestionIds?: string[];
};

type PracticeState = { picks: number[]; solved: boolean };

type TutorFollowUp = { question: string; reply: string };

type QuestionHelp = {
  idea: string;
  whyMissed: string;
  whyCorrect: string;
  followUps?: TutorFollowUp[];
};

const MAX_FOLLOW_UPS = 4;

type TestResult = {
  score: number;
  maxScore: number;
  percentage: number;
  band: string;
  topicWise: { topicId: string; topicName: string; correct: number; total: number; percentage: number }[];
  strongTopics: string[];
  weakTopics: string[];
  suggestedNextLevelId: string | null;
  subjectId: string;
  levelId: string | null;
  kind: "level" | "chapter";
  negativeMarking?: boolean;
  wrongPenalty?: number;
  wrongCount?: number;
  unansweredCount?: number;
  penaltyTotal?: number;
};

function formatMarks(n: number): string {
  return Number.parseFloat(n.toFixed(2)).toString();
}

function progressKey(testId?: string): string | null {
  return testId ? `student-test-progress:${testId}` : null;
}

function isReviewSkipped(q: ReviewItem): boolean {
  if (q.isCorrect) return false;
  if (isNumericType(q.type)) return q.numericAnswer == null;
  return q.selectedOption == null;
}

function BackToTests({ subjectId }: { subjectId: string | null }) {
  const to = subjectId ? `/student/part/${subjectId}/test` : "/student/subjects";
  return (
    <Link to={to} className="text-brand-600 text-sm font-medium">
      ← Back to tests
    </Link>
  );
}

function parseTestResult(data: Record<string, unknown>): TestResult | null {
  const subjectId = typeof data.subjectId === "string" ? data.subjectId : "";
  const levelId = typeof data.levelId === "string" ? data.levelId : null;
  if (!subjectId) return null;
  const kind = data.kind === "chapter" || !levelId ? "chapter" : "level";
  return {
    score: data.score as number,
    maxScore: data.maxScore as number,
    percentage: data.percentage as number,
    band: data.band as string,
    topicWise: (data.topicWise as TestResult["topicWise"]) ?? [],
    strongTopics: (data.strongTopics as string[]) ?? [],
    weakTopics: (data.weakTopics as string[]) ?? [],
    suggestedNextLevelId: (data.suggestedNextLevelId as string | null) ?? null,
    subjectId,
    levelId,
    kind,
    negativeMarking: Boolean(data.negativeMarking) || Number(data.wrongPenalty ?? 0) > 0,
    wrongPenalty: typeof data.wrongPenalty === "number" ? data.wrongPenalty : 0,
    wrongCount: typeof data.wrongCount === "number" ? data.wrongCount : undefined,
    unansweredCount: typeof data.unansweredCount === "number" ? data.unansweredCount : undefined,
    penaltyTotal: typeof data.penaltyTotal === "number" ? data.penaltyTotal : undefined,
  };
}

export function StudentTest() {
  const { testId } = useParams();
  const navigate = useNavigate();
  const { logout, auth } = useAuth();
  const [loading, setLoading] = useState(true);
  const [questions, setQuestions] = useState<Q[]>([]);
  const [answers, setAnswers] = useState<Record<string, DraftAnswer>>({});
  const [idx, setIdx] = useState(0);
  const [done, setDone] = useState<TestResult | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [reviewOpen, setReviewOpen] = useState(false);
  const [reviewLoading, setReviewLoading] = useState(false);
  const [reviewItems, setReviewItems] = useState<ReviewItem[] | null>(null);
  const [reviewErr, setReviewErr] = useState<string | null>(null);
  const [reviewFilter, setReviewFilter] = useState<"wrong" | "all">("wrong");
  const [practice, setPractice] = useState<Record<string, PracticeState>>({});
  const [reportedIds, setReportedIds] = useState<Set<string>>(new Set());
  const [reportFor, setReportFor] = useState<string | null>(null);
  const [reportReason, setReportReason] = useState<ReportReason>("WRONG_ANSWER");
  const [reportNote, setReportNote] = useState("");
  const [reportBusy, setReportBusy] = useState(false);
  const [reportErr, setReportErr] = useState<string | null>(null);
  const [helpById, setHelpById] = useState<Record<string, QuestionHelp>>({});
  const [helpBusyId, setHelpBusyId] = useState<string | null>(null);
  const [helpErrById, setHelpErrById] = useState<Record<string, string>>({});
  const [followDraftById, setFollowDraftById] = useState<Record<string, string>>({});
  const [followBusyId, setFollowBusyId] = useState<string | null>(null);
  const [followErrById, setFollowErrById] = useState<Record<string, string>>({});
  const [startingLevel, setStartingLevel] = useState<string | null>(null);
  const [subjectId, setSubjectId] = useState<string | null>(null);
  const [wrongPenalty, setWrongPenalty] = useState(0);
  const [allowSkip, setAllowSkip] = useState(false);

  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [idx]);

  useEffect(() => {
    function blockCopyHotkeys(e: KeyboardEvent) {
      const key = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && (key === "c" || key === "x" || key === "a" || key === "u" || key === "s" || key === "p")) {
        e.preventDefault();
      }
    }
    function blockContextMenu(e: MouseEvent) {
      e.preventDefault();
    }
    const protectActive = !done || reviewOpen;
    if (protectActive) {
      window.addEventListener("keydown", blockCopyHotkeys);
      window.addEventListener("contextmenu", blockContextMenu);
    }
    return () => {
      window.removeEventListener("keydown", blockCopyHotkeys);
      window.removeEventListener("contextmenu", blockContextMenu);
    };
  }, [done, reviewOpen]);

  useEffect(() => {
    if (!testId || questions.length === 0) return;
    const key = progressKey(testId);
    if (!key) return;
    const raw = localStorage.getItem(key);
    if (!raw) return;
    try {
      const saved = JSON.parse(raw) as SavedTestProgress;
      const validIds = new Set(questions.map((q) => q.id));
      const restoredAnswers: Record<string, DraftAnswer> = {};
      for (const [qid, opt] of Object.entries(saved.answers ?? {})) {
        if (!validIds.has(qid)) continue;
        if (opt && typeof opt === "object") {
          restoredAnswers[qid] = opt as DraftAnswer;
          continue;
        }
        if (typeof opt === "number" && Number.isInteger(opt) && opt >= 0 && opt <= 3) {
          restoredAnswers[qid] = { selectedOption: opt };
        }
      }
      setAnswers(restoredAnswers);
      const maxIdx = Math.max(0, questions.length - 1);
      setIdx(Math.min(Math.max(saved.idx ?? 0, 0), maxIdx));
    } catch {
      localStorage.removeItem(key);
    }
  }, [testId, questions]);

  useEffect(() => {
    if (!testId || questions.length === 0 || done) return;
    const key = progressKey(testId);
    if (!key) return;
    const payload: SavedTestProgress = { answers, idx };
    localStorage.setItem(key, JSON.stringify(payload));
  }, [testId, questions, answers, idx, done]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setDone(null);
    setQuestions([]);
    setAnswers({});
    setIdx(0);
    setErr(null);
    setReviewOpen(false);
    setReviewItems(null);
    setReviewErr(null);
    setReviewFilter("wrong");
    setPractice({});
    setStartingLevel(null);
    setSubjectId(null);
    setWrongPenalty(0);
    setAllowSkip(false);

    void (async () => {
      const r = await api<unknown>(`/api/v1/student/tests/${testId}`);
      if (cancelled) return;
      setLoading(false);
      if (!r.ok) {
        setErr(r.error ?? "Failed");
        return;
      }
      const data = r.data as Record<string, unknown>;
      if (typeof data.subjectId === "string") setSubjectId(data.subjectId);
      if (typeof data.wrongPenalty === "number") setWrongPenalty(data.wrongPenalty);
      setAllowSkip(data.kind === "chapter");
      if (data.status === "completed") {
        const key = progressKey(testId);
        if (key) localStorage.removeItem(key);
        const result = parseTestResult(data);
        if (!result) {
          setErr("Could not load results");
          return;
        }
        setDone(result);
        return;
      }
      const qs = (data.questions as Q[]) ?? [];
      setQuestions(qs);
      setIdx(0);
    })();

    return () => {
      cancelled = true;
    };
  }, [testId]);

  const current = questions[idx];
  const progress = questions.length
    ? Math.round(((idx + (isDraftAnswered(current?.type, answers[current?.id ?? ""]) ? 1 : 0)) / questions.length) * 100)
    : 0;

  async function openReview() {
    setReviewOpen(true);
    if (reviewItems) return;
    setReviewLoading(true);
    setReviewErr(null);
    const r = await api<ReviewPayload>(`/api/v1/student/tests/${testId}/review`);
    setReviewLoading(false);
    if (!r.ok || !r.data) {
      setReviewErr(r.error ?? "Could not load review");
      return;
    }
    setReviewItems(r.data.questions);
    setReportedIds(new Set(r.data.reportedQuestionIds ?? []));
  }

  function openReport(questionId: string) {
    setReportFor(questionId);
    setReportReason("WRONG_ANSWER");
    setReportNote("");
    setReportErr(null);
  }

  async function submitReport(questionId: string) {
    if (!testId || reportBusy) return;
    setReportBusy(true);
    setReportErr(null);
    const r = await api<{ ok: boolean; alreadyReported: boolean }>(
      `/api/v1/student/tests/${testId}/questions/${questionId}/report`,
      { method: "POST", json: { reason: reportReason, note: reportNote } }
    );
    setReportBusy(false);
    if (!r.ok) {
      setReportErr(r.error ?? "Could not send the report");
      return;
    }
    setReportedIds((prev) => new Set(prev).add(questionId));
    setReportFor(null);
  }

  async function askHelp(questionId: string) {
    if (!testId || helpBusyId) return;
    setHelpBusyId(questionId);
    setHelpErrById((prev) => {
      const next = { ...prev };
      delete next[questionId];
      return next;
    });
    const r = await api<QuestionHelp>(`/api/v1/student/tests/${testId}/questions/${questionId}/explain`, {
      method: "POST",
    });
    setHelpBusyId(null);
    if (!r.ok || !r.data) {
      setHelpErrById((prev) => ({ ...prev, [questionId]: r.error ?? "Could not load help" }));
      return;
    }
    setHelpById((prev) => ({
      ...prev,
      [questionId]: { ...r.data!, followUps: r.data!.followUps ?? [] },
    }));
  }

  async function askFollowUp(questionId: string) {
    if (!testId || followBusyId || helpBusyId) return;
    const question = (followDraftById[questionId] ?? "").trim();
    if (!question) {
      setFollowErrById((prev) => ({ ...prev, [questionId]: "Type a short question first." }));
      return;
    }
    const used = helpById[questionId]?.followUps?.length ?? 0;
    if (used >= MAX_FOLLOW_UPS) return;
    setFollowBusyId(questionId);
    setFollowErrById((prev) => {
      const next = { ...prev };
      delete next[questionId];
      return next;
    });
    const r = await api<{ reply: string; followUps: TutorFollowUp[] }>(
      `/api/v1/student/tests/${testId}/questions/${questionId}/explain/follow-up`,
      { method: "POST", json: { question } }
    );
    setFollowBusyId(null);
    if (!r.ok || !r.data) {
      setFollowErrById((prev) => ({ ...prev, [questionId]: r.error ?? "Could not answer that" }));
      return;
    }
    setHelpById((prev) => {
      const cur = prev[questionId];
      if (!cur) return prev;
      return { ...prev, [questionId]: { ...cur, followUps: r.data!.followUps } };
    });
    setFollowDraftById((prev) => ({ ...prev, [questionId]: "" }));
  }

  function practicePick(item: ReviewItem, optIdx: number) {
    setPractice((prev) => {
      const cur = prev[item.id] ?? { picks: [], solved: false };
      if (cur.solved) return prev;
      if (cur.picks.includes(optIdx)) return prev;
      const picks = [...cur.picks, optIdx];
      const solved = optIdx === item.correctOption;
      return { ...prev, [item.id]: { picks, solved } };
    });
  }

  function resetPractice(itemId: string) {
    setPractice((prev) => {
      const next = { ...prev };
      delete next[itemId];
      return next;
    });
  }

  async function submitAll() {
    if (!testId) return;
    const missing = questions.filter((q) => !isDraftAnswered(q.type, answers[q.id]));
    if (!allowSkip && missing.length) {
      setErr("Answer all questions before submitting.");
      return;
    }
    setSubmitting(true);
    setErr(null);
    const r = await api<Record<string, unknown>>(`/api/v1/student/tests/${testId}/submit`, {
      method: "POST",
      json: {
        answers: questions.map((q) => toSubmitAnswer(q.id, q.type, answers[q.id])),
      },
    });
    setSubmitting(false);
    if (!r.ok || !r.data) {
      setErr(r.error ?? "Submit failed");
      return;
    }
    const result = parseTestResult(r.data);
    if (!result) {
      setErr("Could not load results");
      return;
    }
    const key = progressKey(testId);
    if (key) localStorage.removeItem(key);
    setSubjectId(result.subjectId);
    setDone(result);
  }

  async function startLevel(levelId: string) {
    if (!done) return;
    setStartingLevel(levelId);
    setErr(null);
    const r = await api<{ testId: string }>("/api/v1/student/tests/start", {
      method: "POST",
      json: { subjectId: done.subjectId, levelId },
    });
    setStartingLevel(null);
    if (!r.ok || !r.data?.testId) {
      setErr(r.error ?? "Could not start test");
      return;
    }
    navigate(`/student/test/${r.data.testId}`);
  }

  if (loading) {
    return (
      <div className="min-h-dvh flex items-center justify-center text-slate-600 p-4">
        Loading test…
      </div>
    );
  }

  if (done) {
    const chartData = done.topicWise.map((t) => ({
      name: t.topicName.length > 12 ? t.topicName.slice(0, 10) + "…" : t.topicName,
      pct: t.percentage,
    }));
    return (
      <AppShell
        title="Results"
        onLogout={logout}
        nav={[...studentNav]}
        sidebarKicker="Student"
      >
        <BackToTests subjectId={done.subjectId || subjectId} />
        <h1 className="text-2xl font-bold mt-2">Your result</h1>
        <div className="mt-4 grid gap-4 sm:grid-cols-3">
          <div className="rounded-xl bg-white border p-4 shadow-sm">
            <p className="text-sm text-slate-500">Score</p>
            <p className={`text-3xl font-bold ${done.score < 0 ? "text-rose-700" : "text-brand-800"}`}>
              {formatMarks(done.score)}/{done.maxScore}
            </p>
            {done.kind === "chapter" && done.negativeMarking && (done.wrongPenalty ?? 0) > 0 ? (
              <p className="mt-1 text-xs text-slate-500">
                −{formatMarks(done.wrongPenalty ?? 0)} for each wrong
                {done.wrongCount != null ? ` (${done.wrongCount} wrong)` : ""}
                {done.unansweredCount != null && done.unansweredCount > 0
                  ? ` · ${done.unansweredCount} blank (0 marks)`
                  : ""}
                {done.penaltyTotal != null && done.penaltyTotal > 0
                  ? ` · −${formatMarks(done.penaltyTotal)} total`
                  : ""}
                . Marks can go below 0; percentage stays at 0%.
              </p>
            ) : done.kind === "chapter" && done.unansweredCount != null && done.unansweredCount > 0 ? (
              <p className="mt-1 text-xs text-slate-500">{done.unansweredCount} left blank (0 marks).</p>
            ) : null}
          </div>
          <div className="rounded-xl bg-white border p-4 shadow-sm">
            <p className="text-sm text-slate-500">Percentage</p>
            <p className="text-3xl font-bold text-brand-800">{done.percentage.toFixed(1)}%</p>
          </div>
          <div className="rounded-xl bg-white border p-4 shadow-sm">
            <p className="text-sm text-slate-500">Band</p>
            <p className="text-2xl font-bold text-slate-800">{done.band}</p>
          </div>
        </div>
        <div className="mt-6 rounded-xl bg-white border p-4 overflow-x-auto">
          <p className="font-semibold mb-2">Topic-wise</p>
          <div className="h-64 min-w-[280px]">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData} margin={{ top: 8, right: 8, left: 0, bottom: 8 }}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                <YAxis domain={[0, 100]} tick={{ fontSize: 11 }} />
                <Tooltip />
                <Bar dataKey="pct" fill="#0284c7" radius={[4, 4, 0, 0]} name="%" />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
        <div className="mt-4 grid sm:grid-cols-2 gap-4">
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4">
            <p className="font-semibold text-emerald-900">Strong topics</p>
            <p className="text-emerald-800 mt-1">{done.strongTopics.length ? done.strongTopics.join(", ") : "—"}</p>
          </div>
          <div className="rounded-xl border border-rose-200 bg-rose-50 p-4">
            <p className="font-semibold text-rose-900">Weak topics</p>
            <p className="text-rose-800 mt-1">{done.weakTopics.length ? done.weakTopics.join(", ") : "—"}</p>
          </div>
        </div>
        {done.kind === "chapter" ? (
          <p className="mt-4 text-slate-600">You can tick different chapters and take another test any time.</p>
        ) : done.suggestedNextLevelId ? (
          <p className="mt-4 text-brand-800 font-medium">Next level unlocked. Start it now, or retest this level.</p>
        ) : done.percentage > 80 ? (
          <p className="mt-4 text-slate-600">This is the highest level. You can retest it any time.</p>
        ) : (
          <p className="mt-4 text-slate-600">Score above 80% to unlock the next level, or retest this one.</p>
        )}

        {!reviewOpen ? (
          <div className="mt-6 rounded-xl border border-indigo-200 bg-indigo-50/50 p-4">
            <p className="font-semibold text-slate-900">Learn from your mistakes</p>
            <p className="mt-1 text-sm text-slate-700">
              Open the review to see the correct answer for every question. You can also re-attempt the questions you
              missed — practice picks do not change your score.
            </p>
            <button
              type="button"
              onClick={() => void openReview()}
              className="mt-3 rounded-xl bg-indigo-600 text-white px-5 py-3 text-sm font-semibold min-h-[44px]"
            >
              Review &amp; practice
            </button>
          </div>
        ) : (
          <div
            className="mt-6 rounded-xl border border-slate-200 bg-white p-4 select-none"
            onCopy={(e) => e.preventDefault()}
            onCut={(e) => e.preventDefault()}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="font-semibold text-slate-900">Review &amp; practice</p>
                <p className="text-xs text-slate-500">If a question looks wrong, report it. Your score stays the same.</p>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <div className="inline-flex rounded-lg border border-slate-200 overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setReviewFilter("wrong")}
                    className={`px-3 py-1.5 ${
                      reviewFilter === "wrong" ? "bg-rose-100 text-rose-800 font-medium" : "bg-white text-slate-600"
                    }`}
                  >
                    Wrong only
                  </button>
                  <button
                    type="button"
                    onClick={() => setReviewFilter("all")}
                    className={`px-3 py-1.5 ${
                      reviewFilter === "all" ? "bg-slate-100 text-slate-900 font-medium" : "bg-white text-slate-600"
                    }`}
                  >
                    All
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => setReviewOpen(false)}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-slate-700"
                >
                  Hide
                </button>
              </div>
            </div>

            {reviewLoading ? (
              <p className="mt-3 text-sm text-slate-500">Loading review…</p>
            ) : reviewErr ? (
              <p className="mt-3 text-sm text-rose-700">{reviewErr}</p>
            ) : reviewItems == null ? null : reviewItems.length === 0 ? (
              <p className="mt-3 text-sm text-slate-500">No questions to review.</p>
            ) : (
              (() => {
                const filtered =
                  reviewFilter === "wrong" ? reviewItems.filter((q) => !q.isCorrect) : reviewItems;
                if (reviewFilter === "wrong" && filtered.length === 0) {
                  return (
                    <p className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
                      Perfect score — nothing wrong to review. Switch to <span className="font-medium">All</span> to
                      revisit your answers.
                    </p>
                  );
                }
                const labels = ["A", "B", "C", "D"];
                return (
                  <ol className="mt-4 space-y-4">
                    {filtered.map((q, i) => {
                      const ps = practice[q.id] ?? { picks: [], solved: false };
                      const wrongPicks = new Set(ps.picks.filter((p) => p !== q.correctOption));
                      const showCorrectStatic = ps.picks.length === 0; // before any practice click
                      const skipped = isReviewSkipped(q);
                      return (
                        <li
                          key={q.id}
                          className="rounded-xl border border-slate-200 bg-white p-3"
                          onCopy={(e) => e.preventDefault()}
                          onCut={(e) => e.preventDefault()}
                        >
                          <div className="flex flex-wrap items-baseline justify-between gap-2">
                            <p className="font-medium text-slate-900 whitespace-pre-wrap">
                              {i + 1}. {q.stem}
                            </p>
                            {q.isCorrect ? (
                              <span className="text-xs rounded-full bg-emerald-100 text-emerald-800 px-2 py-0.5">
                                ✓ Correct
                              </span>
                            ) : skipped ? (
                              <span className="text-xs rounded-full bg-slate-100 text-slate-700 px-2 py-0.5">
                                Skipped
                              </span>
                            ) : (
                              <span className="text-xs rounded-full bg-rose-100 text-rose-800 px-2 py-0.5">
                                ✗ Wrong
                              </span>
                            )}
                          </div>
                          <QuestionImage
                            src={q.stemImageUrl}
                            className="mt-2 max-h-56 w-full object-contain rounded-lg border border-slate-100 bg-slate-50"
                          />
                          <p className="mt-1 text-xs text-slate-500">Chapter: {q.topicName}</p>
                          {!q.isCorrect && isNumericType(q.type) && q.numericAnswer != null ? (
                            <p className="mt-1 text-xs text-slate-500">
                              Your original answer:{" "}
                              <span className="font-medium text-rose-700">{formatNumeric(q.numericAnswer)}</span>
                            </p>
                          ) : null}
                          {!q.isCorrect && !isNumericType(q.type) && q.selectedOption != null ? (
                            <p className="mt-1 text-xs text-slate-500">
                              Your original answer:{" "}
                              <span className="font-medium text-rose-700">{labels[q.selectedOption]}</span>
                            </p>
                          ) : null}

                          {isNumericType(q.type) ? (
                            <p className="mt-3 text-sm text-slate-700">
                              Correct answer:{" "}
                              <span className="font-semibold text-emerald-800">{formatNumeric(q.correctNumeric)}</span>
                            </p>
                          ) : (
                          <div className="mt-3 grid gap-2 sm:grid-cols-2">
                            {q.options.map((opt, idx) => {
                              const isCorrect = idx === q.correctOption;
                              const wasOriginal = idx === q.selectedOption;
                              const isWrongPick = wrongPicks.has(idx);
                              let cls =
                                "w-full text-left rounded-lg border px-3 py-2 text-sm min-h-[44px] transition";
                              let suffix = "";
                              if (q.isCorrect) {
                                if (isCorrect) {
                                  cls += " border-emerald-400 bg-emerald-50 text-emerald-900";
                                  suffix = "  ✓";
                                } else {
                                  cls += " border-slate-200 bg-white text-slate-700";
                                }
                              } else if (showCorrectStatic) {
                                if (isCorrect) {
                                  cls += " border-emerald-400 bg-emerald-50 text-emerald-900";
                                  suffix = "  ✓ correct";
                                } else if (wasOriginal) {
                                  cls += " border-rose-300 bg-rose-50 text-rose-800";
                                  suffix = "  ✗ your pick";
                                } else {
                                  cls += " border-slate-200 bg-white text-slate-700";
                                }
                              } else if (ps.solved) {
                                if (isCorrect) {
                                  cls += " border-emerald-400 bg-emerald-50 text-emerald-900";
                                  suffix = "  ✓";
                                } else if (isWrongPick) {
                                  cls += " border-rose-300 bg-rose-50 text-rose-700";
                                } else {
                                  cls += " border-slate-200 bg-white text-slate-700";
                                }
                              } else if (isWrongPick) {
                                cls += " border-rose-300 bg-rose-50 text-rose-700 opacity-70 cursor-not-allowed";
                                suffix = "  ✗";
                              } else {
                                cls += " border-slate-300 bg-white text-slate-800 hover:border-indigo-400";
                              }
                              const disabled = q.isCorrect || ps.solved || showCorrectStatic === false ? !!isWrongPick : false;
                              const clickable = !q.isCorrect && !showCorrectStatic && !ps.solved && !isWrongPick;
                              return (
                                <button
                                  key={idx}
                                  type="button"
                                  onClick={() => clickable && practicePick(q, idx)}
                                  disabled={!clickable && !showCorrectStatic ? true : disabled}
                                  className={cls}
                                >
                                  <span className="font-semibold mr-2">{labels[idx]}.</span>
                                  {opt}
                                  <QuestionImage
                                    src={q.optionImageUrls?.[idx]}
                                    className="mt-2 max-h-40 w-full object-contain rounded-lg border border-slate-100 bg-white"
                                  />
                                  {suffix ? <span className="text-xs ml-2">{suffix}</span> : null}
                                </button>
                              );
                            })}
                          </div>
                          )}

                          {!q.isCorrect && !isNumericType(q.type) ? (
                            <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
                              {showCorrectStatic ? (
                                <button
                                  type="button"
                                  onClick={() => setPractice((p) => ({ ...p, [q.id]: { picks: [], solved: false } }))}
                                  className="rounded-lg border border-indigo-300 bg-white text-indigo-700 px-3 py-1.5"
                                >
                                  Try this question again
                                </button>
                              ) : ps.solved ? (
                                <>
                                  <span className="text-emerald-700">
                                    Got it on attempt {ps.picks.length}.
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => resetPractice(q.id)}
                                    className="rounded-lg border border-slate-300 bg-white text-slate-700 px-3 py-1.5"
                                  >
                                    Reset
                                  </button>
                                </>
                              ) : (
                                <>
                                  <span className="text-slate-600">
                                    Pick the right answer. Wrong picks turn red — keep trying.
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => resetPractice(q.id)}
                                    className="rounded-lg border border-slate-300 bg-white text-slate-700 px-3 py-1.5"
                                  >
                                    Reset
                                  </button>
                                </>
                              )}
                            </div>
                          ) : null}

                          {!q.isCorrect ? (
                            <div className="mt-3">
                              {helpById[q.id] ? (
                                <div className="rounded-lg border border-indigo-200 bg-indigo-50 p-3 text-sm text-slate-800 space-y-2">
                                  <p>
                                    <span className="font-semibold text-indigo-900">The idea. </span>
                                    {helpById[q.id].idea}
                                  </p>
                                  <p>
                                    <span className="font-semibold text-indigo-900">Your answer. </span>
                                    {helpById[q.id].whyMissed}
                                  </p>
                                  <p>
                                    <span className="font-semibold text-indigo-900">Why the right answer works. </span>
                                    {helpById[q.id].whyCorrect}
                                  </p>
                                  {(helpById[q.id].followUps ?? []).map((turn, i) => (
                                    <div key={`${q.id}-fu-${i}`} className="rounded-md border border-indigo-100 bg-white/70 p-2 space-y-1">
                                      <p>
                                        <span className="font-semibold text-indigo-900">You asked. </span>
                                        {turn.question}
                                      </p>
                                      <p>
                                        <span className="font-semibold text-indigo-900">Answer. </span>
                                        {turn.reply}
                                      </p>
                                    </div>
                                  ))}
                                  {(helpById[q.id].followUps?.length ?? 0) < MAX_FOLLOW_UPS ? (
                                    <form
                                      className="pt-1 space-y-2"
                                      onSubmit={(e) => {
                                        e.preventDefault();
                                        void askFollowUp(q.id);
                                      }}
                                    >
                                      <label className="block text-xs font-medium text-indigo-900" htmlFor={`follow-${q.id}`}>
                                        Still stuck? Ask about this question.
                                      </label>
                                      <textarea
                                        id={`follow-${q.id}`}
                                        value={followDraftById[q.id] ?? ""}
                                        onChange={(e) =>
                                          setFollowDraftById((prev) => ({ ...prev, [q.id]: e.target.value.slice(0, 400) }))
                                        }
                                        rows={2}
                                        maxLength={400}
                                        placeholder="Ask a short question about this item"
                                        className="w-full rounded-lg border border-indigo-200 bg-white px-2 py-1.5 text-sm"
                                      />
                                      {followErrById[q.id] ? (
                                        <p className="text-xs text-rose-700">{followErrById[q.id]}</p>
                                      ) : null}
                                      <button
                                        type="submit"
                                        disabled={followBusyId === q.id || helpBusyId === q.id}
                                        className="rounded-lg border border-indigo-300 bg-white text-indigo-700 px-3 py-1.5 text-xs font-medium disabled:opacity-50"
                                      >
                                        {followBusyId === q.id ? "Thinking…" : "Ask"}
                                      </button>
                                    </form>
                                  ) : (
                                    <p className="text-xs text-indigo-800">You have used the follow-up questions for this item.</p>
                                  )}
                                </div>
                              ) : (
                                <>
                                  <button
                                    type="button"
                                    disabled={helpBusyId === q.id}
                                    onClick={() => void askHelp(q.id)}
                                    className="rounded-lg border border-indigo-300 bg-white text-indigo-700 px-3 py-1.5 text-xs font-medium disabled:opacity-50"
                                  >
                                    {helpBusyId === q.id ? "Preparing help…" : "Help me understand"}
                                  </button>
                                  {helpErrById[q.id] ? (
                                    <p className="mt-2 text-xs text-rose-700">{helpErrById[q.id]}</p>
                                  ) : null}
                                </>
                              )}
                            </div>
                          ) : null}

                          {reportedIds.has(q.id) ? (
                            <p className="mt-3 text-xs font-medium text-amber-800">Reported. A teacher will check this question.</p>
                          ) : reportFor === q.id ? (
                            <form
                              className="mt-3 space-y-2 rounded-lg border border-amber-200 bg-amber-50 p-3"
                              onSubmit={(e) => {
                                e.preventDefault();
                                void submitReport(q.id);
                              }}
                            >
                              <p className="text-xs font-medium text-slate-800">What’s wrong with this question?</p>
                              <div className="flex flex-wrap gap-2">
                                {REPORT_REASONS.map((reason) => (
                                  <label key={reason.id} className="inline-flex items-center gap-1 text-xs text-slate-700">
                                    <input
                                      type="radio"
                                      name={`report-${q.id}`}
                                      checked={reportReason === reason.id}
                                      onChange={() => setReportReason(reason.id)}
                                    />
                                    {reason.label}
                                  </label>
                                ))}
                              </div>
                              <textarea
                                value={reportNote}
                                onChange={(e) => setReportNote(e.target.value)}
                                maxLength={500}
                                rows={2}
                                placeholder="Optional note"
                                className="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-sm"
                              />
                              {reportErr ? <p className="text-xs text-rose-700">{reportErr}</p> : null}
                              <div className="flex flex-wrap gap-2">
                                <button
                                  type="submit"
                                  disabled={reportBusy}
                                  className="rounded-lg bg-amber-600 text-white px-3 py-1.5 text-xs font-medium disabled:opacity-50"
                                >
                                  {reportBusy ? "Sending…" : "Send report"}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setReportFor(null)}
                                  className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
                                >
                                  Cancel
                                </button>
                              </div>
                            </form>
                          ) : (
                            <button
                              type="button"
                              onClick={() => openReport(q.id)}
                              className="mt-3 rounded-lg border border-amber-300 bg-white text-amber-900 px-3 py-1.5 text-xs font-medium"
                            >
                              Report this question
                            </button>
                          )}
                        </li>
                      );
                    })}
                  </ol>
                );
              })()
            )}
          </div>
        )}

        {err && <p className="text-red-600 mt-4">{err}</p>}
        <div className="mt-8 flex flex-col sm:flex-row gap-3">
          {done.kind === "level" && done.suggestedNextLevelId ? (
            <button
              type="button"
              disabled={startingLevel !== null}
              onClick={() => void startLevel(done.suggestedNextLevelId!)}
              className="rounded-xl bg-brand-600 text-white px-6 py-4 text-base font-semibold min-h-[52px] disabled:opacity-60"
            >
              {startingLevel === done.suggestedNextLevelId ? "Starting…" : "Go to next level"}
            </button>
          ) : null}
          {done.kind === "level" && done.levelId ? (
          <button
            type="button"
            disabled={startingLevel !== null}
            onClick={() => void startLevel(done.levelId!)}
            className="rounded-xl border border-slate-300 bg-white px-6 py-4 text-base font-semibold min-h-[52px] disabled:opacity-60"
          >
            {startingLevel === done.levelId ? "Starting…" : "Retest this level"}
          </button>
          ) : (
          <Link
            to={`/student/part/${done.subjectId}/test`}
            className="rounded-xl border border-slate-300 bg-white px-6 py-4 text-base font-semibold min-h-[52px] inline-flex items-center justify-center"
          >
            Pick chapters again
          </Link>
          )}
        </div>
      </AppShell>
    );
  }

  if (!current) {
    return (
      <AppShell title={auth.profile?.fullName ?? "Test"} onLogout={logout} nav={[...studentNav]}
        sidebarKicker="Student">
        <BackToTests subjectId={subjectId} />
        <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-4">
          <p className="font-semibold text-amber-900">No questions available for this test.</p>
          <p className="text-amber-800 text-sm mt-1">
            {err ?? "This test does not have question rows yet. Please go back and start a new test."}
          </p>
        </div>
      </AppShell>
    );
  }

  return (
    <AppShell title={auth.profile?.fullName ?? "Test"} onLogout={logout} nav={[...studentNav]}
        sidebarKicker="Student">
      <BackToTests subjectId={subjectId} />
      <div className="mb-4 mt-4">
        <div className="h-2 rounded-full bg-slate-200 overflow-hidden">
          <div className="h-full bg-brand-500 transition-all" style={{ width: `${progress}%` }} />
        </div>
        <p className="text-sm text-slate-600 mt-2">
          Question {idx + 1} of {questions.length}
          {allowSkip
            ? ` · ${questions.filter((q) => isDraftAnswered(q.type, answers[q.id])).length} answered`
            : ""}
        </p>
        {allowSkip ? (
          <p className="mt-1 text-xs text-amber-800">
            {wrongPenalty > 0
              ? `Negative marking: −${formatMarks(wrongPenalty)} for each wrong answer. Left blank scores 0. Marks can go below 0.`
              : "You can skip questions. Left blank scores 0."}
          </p>
        ) : wrongPenalty > 0 ? (
          <p className="mt-1 text-xs text-amber-800">
            Negative marking: −{formatMarks(wrongPenalty)} for each wrong answer. Marks can go below 0.
          </p>
        ) : null}
      </div>
      <div
        className="rounded-2xl border border-slate-200 bg-white p-4 md:p-6 shadow-sm select-none"
        onCopy={(e) => e.preventDefault()}
        onCut={(e) => e.preventDefault()}
      >
        <p className="text-lg md:text-xl font-medium leading-relaxed">{current.stem}</p>
        <QuestionImage src={current.stemImageUrl} />
        <QuestionResponse
          type={current.type}
          options={current.options}
          optionImageUrls={current.optionImageUrls}
          selectedOption={answers[current.id]?.selectedOption}
          numericRaw={answers[current.id]?.numericRaw}
          onSelect={(i) => setAnswers((a) => ({ ...a, [current.id]: { selectedOption: i } }))}
          onNumeric={(raw) => setAnswers((a) => ({ ...a, [current.id]: { numericRaw: raw } }))}
        />
        {allowSkip && isDraftAnswered(current.type, answers[current.id]) ? (
          <button
            type="button"
            onClick={() =>
              setAnswers((a) => {
                const next = { ...a };
                delete next[current.id];
                return next;
              })
            }
            className="mt-3 text-sm font-medium text-slate-600 underline-offset-2 hover:underline"
          >
            Clear answer (leave blank)
          </button>
        ) : null}
      </div>
      <div className="mt-6 flex flex-col sm:flex-row gap-3">
        <button
          type="button"
          disabled={idx === 0}
          onClick={() => setIdx((i) => Math.max(0, i - 1))}
          className="rounded-xl border border-slate-300 px-6 py-4 text-base font-medium min-h-[52px] disabled:opacity-40"
        >
          Previous
        </button>
        {idx < questions.length - 1 ? (
          <button
            type="button"
            onClick={() => setIdx((i) => i + 1)}
            className="rounded-xl bg-brand-600 text-white px-6 py-4 text-base font-semibold min-h-[52px] flex-1"
          >
            Next
          </button>
        ) : null}
        {idx === questions.length - 1 ? (
          <button
            type="button"
            disabled={submitting}
            onClick={() => void submitAll()}
            className="rounded-xl bg-emerald-600 text-white px-6 py-4 text-base font-semibold min-h-[52px] disabled:opacity-60 flex-1"
          >
            {submitting ? "Submitting…" : "Submit test"}
          </button>
        ) : null}
      </div>
      {allowSkip ? (
        <p className="mt-2 text-xs text-slate-500">
          {questions.filter((q) => !isDraftAnswered(q.type, answers[q.id])).length} unanswered will score 0.
        </p>
      ) : null}
      {err && <p className="text-red-600 mt-4">{err}</p>}
    </AppShell>
  );
}

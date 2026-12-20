import { useState } from "react";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router-dom";
import { api, setToken } from "../api";
import { CHOOSE_STUDENT_PATH, ROLE_HOME, useAuth, type Role } from "../auth";

export function LoginPage() {
  const nav = useNavigate();
  const [params] = useSearchParams();
  const addingStudent = params.has("add");
  const { auth, savedStudents, applySession } = useAuth();
  const [mode, setMode] = useState<"student" | "staff">("student");
  const [studentId, setStudentId] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    setBusy(true);
    const sid = studentId.trim();
    const em = email.trim();
    const pwd = password;
    const body =
      mode === "student"
        ? { studentId: sid, password: pwd }
        : { email: em, password: pwd };
    const r = await api<{
      token: string;
      user: {
        role: Role;
        profile: { fullName?: string; studentId?: string; className?: string } | null;
      };
    }>("/api/v1/auth/login", {
      method: "POST",
      json: body,
    });
    setBusy(false);
    if (!r.ok || !r.data?.token) {
      setErr(r.error ?? "Login failed");
      return;
    }
    setToken(r.data.token);
    applySession(r.data.user.role, r.data.user.profile ?? null);
    nav(ROLE_HOME[r.data.user.role], { replace: true });
  }

  if (auth.role) {
    return <Navigate to={ROLE_HOME[auth.role]} replace />;
  }
  if (savedStudents.length > 0 && !addingStudent) {
    return <Navigate to={CHOOSE_STUDENT_PATH} replace />;
  }

  return (
    <div
      className="min-h-dvh flex flex-col items-center justify-center p-4 bg-gradient-to-b from-brand-50 to-slate-100"
      style={{ paddingTop: "max(1rem, env(safe-area-inset-top))", paddingBottom: "max(1rem, env(safe-area-inset-bottom))" }}
    >
      {savedStudents.length > 0 ? (
        <div className="w-full max-w-md mb-3">
          <Link to={CHOOSE_STUDENT_PATH} replace className="text-sm font-medium text-brand-700">
            ← Back to choose child
          </Link>
        </div>
      ) : null}
      <div className="w-full max-w-md rounded-2xl bg-white shadow-lg border border-slate-100 p-6 md:p-8">
        <h1 className="text-2xl font-bold text-brand-900 text-center">
          {addingStudent ? "Add another child" : mode === "staff" ? "Staff sign in" : "Level Test"}
        </h1>
        <p className="text-slate-600 text-center mt-2 text-sm">
          {addingStudent
            ? "Log in with the other child's student ID. Both stay saved on this phone."
            : mode === "staff"
              ? "Teachers, office, principal, and admin sign in with school email."
              : "Use your printed student ID (e.g. C12001) to sign in."}
        </p>

        <form onSubmit={submit} className="mt-6 space-y-4">
          {mode === "student" ? (
            <label className="block">
              <span className="text-sm font-medium text-slate-700">Student ID</span>
              <input
                className="mt-1 w-full rounded-lg border border-slate-200 px-4 py-3 text-base min-h-[48px]"
                value={studentId}
                onChange={(e) => setStudentId(e.target.value)}
                autoComplete="username"
                autoCapitalize="characters"
                autoCorrect="off"
                spellCheck={false}
                required
              />
            </label>
          ) : (
            <label className="block">
              <span className="text-sm font-medium text-slate-700">Email</span>
              <input
                type="email"
                className="mt-1 w-full rounded-lg border border-slate-200 px-4 py-3 text-base min-h-[48px]"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                autoComplete="email"
                required
              />
            </label>
          )}
          <label className="block">
            <span className="text-sm font-medium text-slate-700">Password</span>
            <div className="relative mt-1">
              <input
                type={showPassword ? "text" : "password"}
                className="w-full rounded-lg border border-slate-200 px-4 py-3 pr-12 text-base min-h-[48px]"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="current-password"
                required
              />
              <button
                type="button"
                className="absolute inset-y-0 right-0 flex items-center px-3 text-slate-500 hover:text-slate-800"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? "Hide password" : "Show password"}
              >
                {showPassword ? (
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    className="h-5 w-5"
                    aria-hidden="true"
                  >
                    <path d="M3 3l18 18" strokeLinecap="round" />
                    <path d="M10.6 10.6a2 2 0 002.8 2.8" strokeLinecap="round" />
                    <path
                      d="M9.9 5.1A10.8 10.8 0 0112 5c5 0 9.3 3.1 11 7-1 2.2-2.7 4.1-4.8 5.4M6.1 6.1C4.2 7.4 2.7 9.1 2 12c1.7 3.9 6 7 10 7 1.6 0 3.1-.3 4.5-.9"
                      strokeLinecap="round"
                    />
                  </svg>
                ) : (
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    className="h-5 w-5"
                    aria-hidden="true"
                  >
                    <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" strokeLinejoin="round" />
                    <circle cx="12" cy="12" r="3" />
                  </svg>
                )}
              </button>
            </div>
          </label>
          {err && <p className="text-red-600 text-sm">{err}</p>}
          <button
            type="submit"
            disabled={busy}
            className="w-full rounded-xl bg-brand-600 text-white py-4 text-lg font-semibold min-h-[52px] disabled:opacity-60"
          >
            {busy ? "Signing in…" : "Sign in"}
          </button>
          {mode === "student" ? (
            <p className="text-xs text-slate-500 text-center">
              Forgot your ID or password? Ask your class teacher or school office.
            </p>
          ) : null}
        </form>

        {!addingStudent ? (
          <div className="mt-6 pt-4 border-t border-slate-100 text-center">
            <button
              type="button"
              onClick={() => {
                setErr(null);
                setMode(mode === "student" ? "staff" : "student");
              }}
              className="text-xs font-medium text-slate-500 hover:text-brand-700 py-1 px-2"
            >
              {mode === "student" ? "Staff member? Sign in with email" : "← Back to Student sign in"}
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
}

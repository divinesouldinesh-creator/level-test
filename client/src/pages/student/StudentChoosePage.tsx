import { Navigate, useNavigate } from "react-router-dom";
import { ROLE_HOME, useAuth } from "../../auth";

export function StudentChoosePage() {
  const navigate = useNavigate();
  const { auth, savedStudents, switchStudent, removeStudent, beginAddStudent } = useAuth();

  if (auth.role && auth.role !== "STUDENT") {
    return <Navigate to={ROLE_HOME[auth.role]} replace />;
  }
  if (savedStudents.length === 0) {
    return <Navigate to="/login" replace />;
  }

  function choose(userId: string) {
    switchStudent(userId);
    navigate("/student", { replace: true });
  }

  function remove(userId: string, name: string) {
    if (!window.confirm(`Remove ${name} from this phone? They will need their student ID and password to log in again.`)) {
      return;
    }
    removeStudent(userId);
  }

  function addAnother() {
    beginAddStudent();
    navigate("/login?add=1");
  }

  return (
    <div
      className="min-h-dvh flex flex-col items-center justify-center p-4 bg-gradient-to-b from-brand-50 to-slate-100"
      style={{ paddingTop: "max(1rem, env(safe-area-inset-top))", paddingBottom: "max(1rem, env(safe-area-inset-bottom))" }}
    >
      <div className="w-full max-w-md">
        <h1 className="text-2xl font-bold text-brand-900 text-center">Who&apos;s studying?</h1>
        <p className="mt-1 text-sm text-slate-600 text-center">Tap your name to continue.</p>

        <ul className="mt-6 space-y-3">
          {savedStudents.map((s) => {
            const name = s.fullName || s.studentId || "Student";
            return (
              <li key={s.userId} className="flex items-stretch gap-2">
                <button
                  type="button"
                  onClick={() => choose(s.userId)}
                  className="flex-1 flex items-center gap-4 rounded-2xl border border-slate-200 bg-white p-4 text-left shadow-sm min-h-[72px] active:bg-brand-50"
                >
                  <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-brand-600 text-xl font-bold text-white">
                    {name.charAt(0).toUpperCase()}
                  </span>
                  <span className="min-w-0">
                    <span className="block text-lg font-semibold text-slate-900 truncate">{name}</span>
                    <span className="block text-sm text-slate-500 truncate">
                      {[s.className, s.studentId].filter(Boolean).join(" · ")}
                    </span>
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => remove(s.userId, name)}
                  className="shrink-0 rounded-2xl border border-slate-200 bg-white px-3 text-xs font-medium text-slate-500 min-w-[64px]"
                  aria-label={`Remove ${name} from this phone`}
                >
                  Remove
                </button>
              </li>
            );
          })}
        </ul>

        <button
          type="button"
          onClick={addAnother}
          className="mt-4 w-full rounded-2xl border-2 border-dashed border-brand-300 bg-white/60 py-4 text-base font-semibold text-brand-700 min-h-[56px]"
        >
          + Add another child
        </button>
      </div>
    </div>
  );
}

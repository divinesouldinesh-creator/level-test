import React, { useState } from "react";
import { Link, NavLink, useNavigate } from "react-router-dom";
import { CHOOSE_STUDENT_PATH, useAuth } from "../auth";

export type AppShellNavItem = { to: string; label: string; end?: boolean };

export function AppShell({
  title,
  nav,
  children,
  onLogout,
  sidebarKicker = "Teacher portal",
}: {
  title: string;
  nav: AppShellNavItem[];
  children: React.ReactNode;
  onLogout: () => void;
  /** Small label above the user name. */
  sidebarKicker?: string;
}) {
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();
  const { auth, savedStudents, beginAddStudent } = useAuth();
  const isStudent = auth.role === "STUDENT";
  const canSwitchStudent = isStudent && savedStudents.length > 1;
  const firstName = auth.profile?.fullName?.trim().split(/\s+/)[0];

  const linkClass = ({ isActive }: { isActive: boolean }) =>
    `block rounded-lg px-4 py-3 text-base font-medium min-h-[44px] flex items-center ${
      isActive ? "bg-brand-600 text-white" : "text-slate-700 hover:bg-slate-100"
    }`;

  return (
    <div className="min-h-dvh flex flex-col md:flex-row">
      <header
        className="md:hidden flex items-center justify-between border-b border-slate-200 bg-white px-4 py-3 sticky top-0 z-20"
        style={{ paddingTop: "max(0.75rem, env(safe-area-inset-top))" }}
      >
        <span className="font-semibold text-brand-900 truncate">{title}</span>
        <div className="flex shrink-0 items-center gap-2 pl-2">
          {canSwitchStudent ? (
            <Link
              to={CHOOSE_STUDENT_PATH}
              className="rounded-full bg-brand-50 border border-brand-200 px-3 py-2 text-sm font-medium text-brand-800 min-h-[44px] inline-flex items-center"
              aria-label="Switch child"
            >
              {firstName ?? "Switch"} ⇄
            </Link>
          ) : null}
          <button
            type="button"
            className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-medium min-h-[44px] min-w-[44px]"
            aria-label="Open menu"
            onClick={() => setOpen(true)}
          >
            Menu
          </button>
        </div>
      </header>

      {open && (
        <button
          type="button"
          className="fixed inset-0 z-30 bg-black/40 md:hidden"
          aria-label="Close menu"
          onClick={() => setOpen(false)}
        />
      )}

      <aside
        className={`fixed inset-y-0 left-0 z-40 w-72 max-w-[85vw] bg-white border-r border-slate-200 transform transition-transform md:static md:translate-x-0 md:flex md:flex-col ${
          open ? "translate-x-0" : "-translate-x-full"
        }`}
        style={{ paddingTop: "env(safe-area-inset-top)", paddingBottom: "env(safe-area-inset-bottom)" }}
      >
        <div className="p-4 border-b border-slate-100 hidden md:block">
          <p className="text-xs uppercase tracking-wide text-slate-500">{sidebarKicker}</p>
          <p className="font-semibold text-brand-900">{title}</p>
        </div>
        <nav className="p-3 flex-1 space-y-1 overflow-y-auto">
          {nav.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end ?? item.to === "/"}
              className={linkClass}
              onClick={() => setOpen(false)}
            >
              {item.label}
            </NavLink>
          ))}
        </nav>
        <div className="p-3 border-t border-slate-100 space-y-2">
          {canSwitchStudent ? (
            <Link
              to={CHOOSE_STUDENT_PATH}
              onClick={() => setOpen(false)}
              className="block w-full rounded-lg bg-brand-50 border border-brand-200 px-4 py-3 text-center text-base font-medium text-brand-800 min-h-[44px]"
            >
              Switch child
            </Link>
          ) : isStudent ? (
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                beginAddStudent();
                navigate("/login?add=1");
              }}
              className="block w-full rounded-lg bg-brand-50 border border-brand-200 px-4 py-3 text-center text-base font-medium text-brand-800 min-h-[44px]"
            >
              + Add another child
            </button>
          ) : null}
          <Link
            to="/login"
            onClick={() => {
              onLogout();
              setOpen(false);
            }}
            className="block w-full rounded-lg border border-slate-200 px-4 py-3 text-center text-base font-medium min-h-[44px]"
          >
            Log out
          </Link>
        </div>
      </aside>

      <main className="flex-1 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] md:p-8 max-w-6xl w-full mx-auto">
        {children}
      </main>
    </div>
  );
}

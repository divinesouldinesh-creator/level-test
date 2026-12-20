import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import { api, getToken, setToken } from "./api";

export type Role = "ADMIN" | "TEACHER" | "STUDENT" | "OFFICE" | "PRINCIPAL";

export type AuthState = {
  role: Role | null;
  loading: boolean;
  profile: {
    fullName?: string;
    studentId?: string;
    className?: string;
    canSeeAccountsSummary?: boolean;
  } | null;
};

/** A student signed in on this device. Siblings sharing a phone each get one entry. */
export type SavedStudent = {
  userId: string;
  token: string;
  fullName?: string;
  className?: string;
  studentId?: string;
};

const PROFILE_KEY = "authProfile";
const SAVED_STUDENTS_KEY = "savedStudents";
const ROLES: Role[] = ["ADMIN", "TEACHER", "STUDENT", "OFFICE", "PRINCIPAL"];

export const ROLE_HOME: Record<Role, string> = {
  STUDENT: "/student",
  TEACHER: "/teacher",
  ADMIN: "/admin",
  OFFICE: "/office",
  PRINCIPAL: "/principal",
};

export const CHOOSE_STUDENT_PATH = "/student/choose";

const Ctx = createContext<{
  auth: AuthState;
  savedStudents: SavedStudent[];
  refresh: () => Promise<void>;
  applySession: (role: Role, profile: AuthState["profile"]) => void;
  /** Removes the current user from this device. */
  logout: () => void;
  switchStudent: (userId: string) => void;
  removeStudent: (userId: string) => void;
  /** Signs out of the active session but keeps saved students, so another child can log in. */
  beginAddStudent: () => void;
} | null>(null);

function isRole(value: unknown): value is Role {
  return typeof value === "string" && (ROLES as string[]).includes(value);
}

type JwtPayload = { sub?: unknown; role?: unknown; exp?: unknown };

function decodeJwtPayload(token: string): JwtPayload | null {
  try {
    const part = token.split(".")[1];
    if (!part) return null;
    const padded = part.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(part.length / 4) * 4, "=");
    return JSON.parse(atob(padded)) as JwtPayload;
  } catch {
    return null;
  }
}

function isTokenExpired(payload: JwtPayload): boolean {
  return typeof payload.exp === "number" && payload.exp * 1000 < Date.now();
}

/** User id and role of a usable token, or null when it is malformed or expired. */
function readToken(token: string): { userId: string; role: Role } | null {
  const payload = decodeJwtPayload(token);
  if (!payload || !isRole(payload.role) || typeof payload.sub !== "string" || isTokenExpired(payload)) return null;
  return { userId: payload.sub, role: payload.role };
}

function profileFromLogin(
  p: { fullName?: string; studentId?: string; className?: string; canSeeAccountsSummary?: boolean } | null
): AuthState["profile"] {
  if (!p) return null;
  return {
    fullName: p.fullName,
    studentId: p.studentId,
    className: p.className,
    canSeeAccountsSummary: p.canSeeAccountsSummary,
  };
}

function readCachedProfile(): AuthState["profile"] {
  try {
    const raw = localStorage.getItem(PROFILE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as AuthState["profile"];
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

function writeCachedProfile(profile: AuthState["profile"]) {
  if (!profile) localStorage.removeItem(PROFILE_KEY);
  else localStorage.setItem(PROFILE_KEY, JSON.stringify(profile));
}

function readSavedStudents(): SavedStudent[] {
  try {
    const raw = localStorage.getItem(SAVED_STUDENTS_KEY);
    const parsed = raw ? (JSON.parse(raw) as SavedStudent[]) : [];
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((s) => s && typeof s.token === "string" && readToken(s.token)?.role === "STUDENT");
  } catch {
    return [];
  }
}

function writeSavedStudents(list: SavedStudent[]) {
  if (list.length) localStorage.setItem(SAVED_STUDENTS_KEY, JSON.stringify(list));
  else localStorage.removeItem(SAVED_STUDENTS_KEY);
}

function upsertSavedStudent(list: SavedStudent[], entry: SavedStudent): SavedStudent[] {
  const idx = list.findIndex((s) => s.userId === entry.userId);
  if (idx === -1) return [...list, entry];
  const next = [...list];
  next[idx] = entry;
  return next;
}

/** Saved-student entry for the active session, when the active user is a student. */
function activeStudentEntry(profile: AuthState["profile"]): SavedStudent | null {
  const token = getToken();
  if (!token) return null;
  const info = readToken(token);
  if (!info || info.role !== "STUDENT") return null;
  return {
    userId: info.userId,
    token,
    fullName: profile?.fullName,
    className: profile?.className,
    studentId: profile?.studentId,
  };
}

function readInitialAuth(): AuthState {
  const token = getToken();
  if (!token) return { role: null, loading: false, profile: null };
  const info = readToken(token);
  if (!info) {
    setToken(null);
    writeCachedProfile(null);
    return { role: null, loading: false, profile: null };
  }
  return { role: info.role, loading: false, profile: readCachedProfile() };
}

function readInitialSavedStudents(): SavedStudent[] {
  let list = readSavedStudents();
  // Students signed in before saved accounts existed get added to the list.
  const active = activeStudentEntry(readCachedProfile());
  if (active && !list.some((s) => s.userId === active.userId)) list = [...list, active];
  writeSavedStudents(list);
  return list;
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [auth, setAuth] = useState<AuthState>(readInitialAuth);
  const [savedStudents, setSavedStudents] = useState<SavedStudent[]>(readInitialSavedStudents);

  const updateSavedStudents = useCallback((change: (list: SavedStudent[]) => SavedStudent[]) => {
    setSavedStudents((prev) => {
      const next = change(prev);
      writeSavedStudents(next);
      return next;
    });
  }, []);

  const clearActiveSession = useCallback(() => {
    setToken(null);
    writeCachedProfile(null);
    setAuth({ role: null, loading: false, profile: null });
  }, []);

  const applySession = useCallback(
    (role: Role, profile: AuthState["profile"]) => {
      const next = profileFromLogin(profile);
      writeCachedProfile(next);
      setAuth({ role, loading: false, profile: next });
      const entry = activeStudentEntry(next);
      if (entry) updateSavedStudents((list) => upsertSavedStudent(list, entry));
    },
    [updateSavedStudents]
  );

  const refresh = useCallback(async () => {
    const token = getToken();
    if (!token) {
      clearActiveSession();
      return;
    }
    const r = await api<{
      role: Role;
      profile: {
        type: string;
        fullName: string;
        studentId?: string;
        className?: string;
        canSeeAccountsSummary?: boolean;
      } | null;
    }>("/api/v1/auth/me");
    // The user may have switched child while this request was in flight.
    if (getToken() !== token) return;
    if (!r.ok || !r.data) {
      // Offline or server waking up: keep the cached session instead of logging out.
      if (r.status !== 401 && r.status !== 403) return;
      const userId = readToken(token)?.userId;
      if (userId) updateSavedStudents((list) => list.filter((s) => s.userId !== userId));
      clearActiveSession();
      return;
    }
    applySession(r.data.role, r.data.profile);
  }, [applySession, clearActiveSession, updateSavedStudents]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const logout = useCallback(() => {
    const token = getToken();
    const userId = token ? readToken(token)?.userId : undefined;
    if (userId) updateSavedStudents((list) => list.filter((s) => s.userId !== userId));
    clearActiveSession();
  }, [clearActiveSession, updateSavedStudents]);

  const switchStudent = useCallback(
    (userId: string) => {
      const entry = savedStudents.find((s) => s.userId === userId);
      if (!entry) return;
      setToken(entry.token);
      const profile = { fullName: entry.fullName, studentId: entry.studentId, className: entry.className };
      writeCachedProfile(profile);
      setAuth({ role: "STUDENT", loading: false, profile });
      void refresh();
    },
    [savedStudents, refresh]
  );

  const removeStudent = useCallback(
    (userId: string) => {
      updateSavedStudents((list) => list.filter((s) => s.userId !== userId));
      const token = getToken();
      if (token && readToken(token)?.userId === userId) clearActiveSession();
    },
    [clearActiveSession, updateSavedStudents]
  );

  return (
    <Ctx.Provider
      value={{
        auth,
        savedStudents,
        refresh,
        applySession,
        logout,
        switchStudent,
        removeStudent,
        beginAddStudent: clearActiveSession,
      }}
    >
      {children}
    </Ctx.Provider>
  );
}

export function useAuth() {
  const v = useContext(Ctx);
  if (!v) throw new Error("useAuth outside provider");
  return v;
}

/** Where a signed-in user lands when opening the app. */
export function homePathFor(role: Role, savedStudents: SavedStudent[]): string {
  if (role === "STUDENT" && savedStudents.length > 1) return CHOOSE_STUDENT_PATH;
  return ROLE_HOME[role];
}

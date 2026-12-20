import { Router } from "express";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { prisma, isDatabaseUnreachable } from "../lib/prisma.js";
import { signToken, authMiddleware } from "../middleware/auth.js";
import { recordStudentLogin } from "../services/studentEngagement.js";

const router = Router();

const loginSchema = z.object({
  studentId: z.string().optional(),
  password: z.string(),
  email: z.string().email().optional(),
});

function normalizeLoginInput(parsed: z.infer<typeof loginSchema>) {
  const studentId = parsed.studentId?.trim() || undefined;
  const email = parsed.email?.trim().toLowerCase() || undefined;
  const password = parsed.password;
  return { studentId, email, password };
}

type ProfileInput = {
  studentLoginId: string | null;
  role: string;
  student: { fullName: string; schoolClass?: { name: string } | null } | null;
  teacher: { fullName: string } | null;
  admin: { fullName: string } | null;
  office: { fullName: string; canSeeAccountsSummary?: boolean } | null;
  principal: { fullName: string } | null;
};

function profileFromUser(user: ProfileInput, className?: string | null) {
  if (user.student) {
    return {
      type: "student" as const,
      fullName: user.student.fullName,
      studentId: user.studentLoginId,
      className: className ?? user.student.schoolClass?.name,
    };
  }
  if (user.teacher) {
    return { type: "teacher" as const, fullName: user.teacher.fullName };
  }
  if (user.admin) {
    return { type: "admin" as const, fullName: user.admin.fullName };
  }
  if (user.office) {
    return {
      type: "office" as const,
      fullName: user.office.fullName,
      canSeeAccountsSummary: Boolean(user.office.canSeeAccountsSummary),
    };
  }
  if (user.principal) {
    return { type: "principal" as const, fullName: user.principal.fullName };
  }
  if (user.role === "OFFICE") {
    return { type: "office" as const, fullName: "Office" };
  }
  if (user.role === "PRINCIPAL") {
    return { type: "principal" as const, fullName: "Principal" };
  }
  return null;
}

async function loadPrincipalProfile(userId: string): Promise<{ fullName: string } | null> {
  try {
    return await prisma.principal.findUnique({
      where: { userId },
      select: { fullName: true },
    });
  } catch {
    return null;
  }
}

async function loadOfficeProfile(
  userId: string
): Promise<{ fullName: string; canSeeAccountsSummary: boolean } | null> {
  try {
    return await prisma.office.findUnique({
      where: { userId },
      select: { fullName: true, canSeeAccountsSummary: true },
    });
  } catch {
    // Office table / role may not be migrated yet
    return null;
  }
}

router.post("/login", async (req, res) => {
  try {
    const body = req.body as Record<string, unknown> | undefined;
    if (body && typeof body === "object") {
      if (typeof body.studentId === "string") body.studentId = body.studentId.trim();
      if (typeof body.email === "string") body.email = body.email.trim();
    }
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.flatten() });
      return;
    }
    const { password, studentId, email } = normalizeLoginInput(parsed.data);

    let user = null;
    if (studentId) {
      user = await prisma.user.findFirst({
        where: { studentLoginId: { equals: studentId, mode: "insensitive" }, role: "STUDENT" },
        include: { student: { include: { schoolClass: true } }, teacher: true, admin: true },
      });
    } else if (email) {
      user = await prisma.user.findFirst({
        where: { email },
        include: {
          teacher: true,
          admin: true,
          student: { include: { schoolClass: true } },
        },
      });
    } else {
      res.status(400).json({ error: "Provide studentId or email" });
      return;
    }

    if (!user) {
      res.status(401).json({ error: "Invalid credentials" });
      return;
    }

    const ok = await bcrypt.compare(password, user.passwordHash);
    if (!ok) {
      res.status(401).json({ error: "Invalid credentials" });
      return;
    }

    if (
      (user.role === "STUDENT" || user.role === "TEACHER" || user.role === "OFFICE" || user.role === "PRINCIPAL") &&
      user.passwordPlain !== password
    ) {
      prisma.user
        .update({ where: { id: user.id }, data: { passwordPlain: password } })
        .catch((saveErr) => console.error("save login password failed", saveErr));
    }

    const office = user.role === "OFFICE" ? await loadOfficeProfile(user.id) : null;
    const principal = user.role === "PRINCIPAL" ? await loadPrincipalProfile(user.id) : null;

    if (user.student?.id) {
      try {
        await recordStudentLogin(prisma, user.student.id);
      } catch (loginErr) {
        console.error("record student login failed", loginErr);
      }
    }

    const token = signToken(user.id, user.role);
    res.json({
      token,
      user: {
        id: user.id,
        role: user.role,
        email: user.email,
        studentLoginId: user.studentLoginId,
        profile: profileFromUser(
          { ...user, office, principal },
          user.student?.schoolClass?.name
        ),
      },
    });
  } catch (err) {
    console.error("login failed", err);
    if (isDatabaseUnreachable(err)) {
      res.status(503).json({ error: "Database is unreachable. Try again in a moment." });
      return;
    }
    res.status(500).json({ error: "Server error" });
  }
});

router.get("/me", authMiddleware, async (req, res) => {
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.user!.sub },
      include: { student: { include: { schoolClass: true } }, teacher: true, admin: true },
    });
    if (!user) {
      res.status(404).json({ error: "Not found" });
      return;
    }
    const office = user.role === "OFFICE" ? await loadOfficeProfile(user.id) : null;
    const principal = user.role === "PRINCIPAL" ? await loadPrincipalProfile(user.id) : null;
    res.json({
      id: user.id,
      role: user.role,
      email: user.email,
      studentLoginId: user.studentLoginId,
      profile: profileFromUser(
        { ...user, office, principal },
        user.student?.schoolClass?.name
      ),
    });
  } catch (err) {
    console.error("auth/me failed", err);
    if (isDatabaseUnreachable(err)) {
      res.status(503).json({ error: "Database is unreachable. Try again in a moment." });
      return;
    }
    res.status(500).json({ error: "Server error" });
  }
});

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1),
  newPassword: z.string().min(6).max(64),
});

router.patch("/change-password", authMiddleware, async (req, res) => {
  const p = changePasswordSchema.safeParse(req.body);
  if (!p.success) {
    res.status(400).json({ error: p.error.flatten() });
    return;
  }
  if (p.data.currentPassword === p.data.newPassword) {
    res.status(400).json({ error: "New password must be different from current password" });
    return;
  }
  const user = await prisma.user.findUnique({ where: { id: req.user!.sub } });
  if (!user) {
    res.status(404).json({ error: "User not found" });
    return;
  }
  const ok = await bcrypt.compare(p.data.currentPassword, user.passwordHash);
  if (!ok) {
    res.status(400).json({ error: "Current password is incorrect" });
    return;
  }
  const passwordHash = await bcrypt.hash(p.data.newPassword, 10);
  await prisma.user.update({
    where: { id: user.id },
    data: {
      passwordHash,
      ...(user.role === "STUDENT" || user.role === "TEACHER" || user.role === "OFFICE" || user.role === "PRINCIPAL"
        ? { passwordPlain: p.data.newPassword }
        : {}),
    },
  });
  res.json({ ok: true });
});

export default router;

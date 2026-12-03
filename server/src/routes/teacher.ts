import { Router } from "express";
import { AttendanceStatus } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { authMiddleware, requireRole } from "../middleware/auth.js";
import { attendanceReportForStudent, attendanceSummaryForClassSection } from "../services/attendanceReport.js";
import {
  attendanceReportQuerySchemaWithStudent,
  attendanceSummaryQuerySchema,
} from "../schemas/attendanceReportQuery.js";
import {
  generateSingleStudentRow,
  saveStudentAccounts,
} from "../services/studentAccounts.js";
import { updateStudentNameSchema } from "../schemas/student.js";
import { addIstDays, istDayKey, istDayUtcRange, istInclusiveDayRangeUtc, previousIstDayKey } from "../services/engagementCalendar.js";
import { CACHE_KEY, CACHE_TTL_MS, cacheGetOrSet, invalidateCatalog } from "../lib/memoryCache.js";
import classroomAssessmentRoutes, { classroomHistoryForStudent } from "./teacherClassroom.js";
import careCallRoutes from "./teacherCareCalls.js";
import { subjectIdsHidingTeacherMarks, topicIdsWithHiddenTeacherMarks } from "../services/teacherMarksVisibility.js";
import { holidayNameForDate } from "../services/schoolHolidays.js";
import { classFeeStatus } from "../services/fees.js";
import { feeStudentFiltersSchema } from "../schemas/fees.js";

const router = Router();
router.use(authMiddleware, requireRole("TEACHER"));
router.use(classroomAssessmentRoutes);
router.use(careCallRoutes);

function dateOnly(value: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const d = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(d.getTime())) return null;
  return d;
}

/** Topic IDs for weak-topic / per-student topic stats when subject and/or level filters apply. */
async function topicIdsForAnalyticsFilter(subjectId?: string, levelId?: string): Promise<string[] | undefined> {
  if (!subjectId && !levelId) return undefined;
  let fromSubject: Set<string> | undefined;
  let fromLevel: Set<string> | undefined;
  if (subjectId) {
    const rows = await prisma.question.groupBy({
      by: ["topicId"],
      where: { subjectId },
    });
    fromSubject = new Set(rows.map((r) => r.topicId));
  }
  if (levelId) {
    const lp = await prisma.levelTopicParticipation.findMany({
      where: { levelId },
      select: { topicId: true },
    });
    fromLevel = new Set(lp.map((x) => x.topicId));
  }
  if (subjectId && levelId) {
    if (!fromSubject!.size || !fromLevel!.size) return [];
    return [...fromSubject!].filter((t) => fromLevel!.has(t));
  }
  if (subjectId) return fromSubject!.size ? [...fromSubject!] : [];
  if (levelId) return fromLevel!.size ? [...fromLevel!] : [];
  return undefined;
}

router.get("/classes", async (_req, res) => {
  const payload = await cacheGetOrSet(CACHE_KEY.teacherClasses, CACHE_TTL_MS.teacherClasses, async () => {
    const classes = await prisma.schoolClass.findMany({
      include: { sections: true, _count: { select: { students: true } } },
      orderBy: { name: "asc" },
    });
    return classes.map((c) => ({
      id: c.id,
      name: c.name,
      grade: c.grade,
      sections: c.sections.map((s) => ({ id: s.id, name: s.name })),
      studentCount: c._count.students,
    }));
  });
  res.json(payload);
});

router.get("/fees/status", async (req, res) => {
  const classId = typeof req.query.classId === "string" ? req.query.classId : "";
  const sectionId = typeof req.query.sectionId === "string" ? req.query.sectionId : "";
  if (!classId || !sectionId) {
    res.status(400).json({ error: "classId and sectionId are required" });
    return;
  }
  const filters = feeStudentFiltersSchema.safeParse(req.query);
  if (!filters.success) {
    res.status(400).json({ error: "Invalid fee search filters." });
    return;
  }
  const status = await classFeeStatus(prisma, classId, sectionId, filters.data);
  if (!status) {
    res.status(404).json({ error: "Class section not found" });
    return;
  }
  res.json(status);
});

router.get("/sections/:sectionId/students", async (req, res) => {
  const students = await prisma.student.findMany({
    where: { sectionId: req.params.sectionId },
    include: { user: { select: { studentLoginId: true } } },
    orderBy: { fullName: "asc" },
  });
  res.json(
    students.map((s) => ({
      id: s.id,
      fullName: s.fullName,
      studentLoginId: s.user.studentLoginId,
    }))
  );
});

const createStudentSchema = z.object({
  fullName: z.string().trim().min(1).max(200),
  classId: z.string().min(1),
  sectionId: z.string().min(1),
});

router.post("/students", async (req, res) => {
  const p = createStudentSchema.safeParse(req.body);
  if (!p.success) return res.status(400).json(p.error.flatten());

  const section = await prisma.section.findFirst({
    where: { id: p.data.sectionId, classId: p.data.classId },
    include: { schoolClass: true },
  });
  if (!section) {
    return res.status(400).json({ error: "Invalid class and section" });
  }

  try {
    const row = await generateSingleStudentRow(prisma, p.data);
    const result = await saveStudentAccounts(prisma, [row]);
    if (result.created === 0) {
      return res.status(409).json({
        error: result.errors[0] ?? "Could not create student (login ID may already exist)",
      });
    }
    res.status(201).json({
      fullName: row.fullName,
      studentLoginId: row.studentLoginId,
      password: row.password,
      className: section.schoolClass.name,
      sectionName: section.name,
    });
  } catch (e) {
    res.status(400).json({ error: String(e) });
  }
});

router.patch("/students/:studentId", async (req, res) => {
  const p = updateStudentNameSchema.safeParse(req.body);
  if (!p.success) return res.status(400).json(p.error.flatten());

  const studentId = req.params.studentId;
  const existing = await prisma.student.findUnique({ where: { id: studentId } });
  if (!existing) return res.status(404).json({ error: "Student not found" });

  const student = await prisma.student.update({
    where: { id: studentId },
    data: { fullName: p.data.fullName },
    include: {
      schoolClass: { select: { name: true } },
      section: { select: { name: true } },
      user: { select: { studentLoginId: true } },
    },
  });

  res.json({
    id: student.id,
    fullName: student.fullName,
    studentLoginId: student.user.studentLoginId,
    className: student.schoolClass.name,
    sectionName: student.section.name,
  });
});

router.get("/attendance", async (req, res) => {
  const classId = typeof req.query.classId === "string" ? req.query.classId : "";
  const sectionId = typeof req.query.sectionId === "string" ? req.query.sectionId : "";
  const dateInput = typeof req.query.date === "string" ? req.query.date : "";
  if (!classId || !sectionId || !dateInput) {
    res.status(400).json({ error: "classId, sectionId and date are required" });
    return;
  }
  const date = dateOnly(dateInput);
  if (!date) {
    res.status(400).json({ error: "date must be YYYY-MM-DD" });
    return;
  }

  const [students, session, holidayName] = await Promise.all([
    prisma.student.findMany({
      where: { classId, sectionId },
      include: { user: { select: { studentLoginId: true } } },
      orderBy: { fullName: "asc" },
    }),
    prisma.attendanceSession.findUnique({
      where: { classId_sectionId_date: { classId, sectionId, date } },
      include: { entries: true },
    }),
    holidayNameForDate(prisma, dateInput),
  ]);
  const statusMap = new Map(session?.entries.map((e) => [e.studentId, e]) ?? []);

  res.json({
    classId,
    sectionId,
    date: dateInput,
    marked: Boolean(session),
    isHoliday: holidayName != null,
    holidayName,
    notes: session?.notes ?? "",
    students: students.map((s) => ({
      id: s.id,
      fullName: s.fullName,
      studentLoginId: s.user.studentLoginId,
      status: statusMap.get(s.id)?.status ?? "PRESENT",
      remark: statusMap.get(s.id)?.remark ?? "",
    })),
  });
});

router.get("/attendance/marked-dates", async (req, res) => {
  const classId = typeof req.query.classId === "string" ? req.query.classId : "";
  const sectionId = typeof req.query.sectionId === "string" ? req.query.sectionId : "";
  const fromInput = typeof req.query.from === "string" ? req.query.from : "";
  const toInput = typeof req.query.to === "string" ? req.query.to : "";
  if (!classId || !sectionId || !fromInput || !toInput) {
    res.status(400).json({ error: "classId, sectionId, from and to are required" });
    return;
  }
  const from = dateOnly(fromInput);
  const to = dateOnly(toInput);
  if (!from || !to) {
    res.status(400).json({ error: "from and to must be YYYY-MM-DD" });
    return;
  }
  if (from.getTime() > to.getTime()) {
    res.status(400).json({ error: "from must be on or before to" });
    return;
  }

  const sessions = await prisma.attendanceSession.findMany({
    where: { classId, sectionId, date: { gte: from, lte: to } },
    select: { date: true },
    orderBy: { date: "asc" },
  });

  res.json({
    classId,
    sectionId,
    from: fromInput,
    to: toInput,
    dates: sessions.map((s) => s.date.toISOString().slice(0, 10)),
  });
});

const attendanceSaveSchema = z.object({
  classId: z.string().min(1),
  sectionId: z.string().min(1),
  date: z.string().min(1),
  notes: z.string().optional(),
  entries: z.array(
    z.object({
      studentId: z.string().min(1),
      status: z.nativeEnum(AttendanceStatus),
      remark: z.string().optional(),
    })
  ),
});

router.put("/attendance", async (req, res) => {
  const p = attendanceSaveSchema.safeParse(req.body);
  if (!p.success) return res.status(400).json(p.error.flatten());
  const date = dateOnly(p.data.date);
  if (!date) return res.status(400).json({ error: "date must be YYYY-MM-DD" });

  const holidayName = await holidayNameForDate(prisma, p.data.date);
  if (holidayName) {
    return res.status(400).json({
      error: `${p.data.date} is a holiday (${holidayName}). Attendance cannot be marked.`,
    });
  }

  const students = await prisma.student.findMany({
    where: { classId: p.data.classId, sectionId: p.data.sectionId },
    select: { id: true },
  });
  const allowedIds = new Set(students.map((s) => s.id));
  const invalidId = p.data.entries.find((e) => !allowedIds.has(e.studentId));
  if (invalidId) {
    return res.status(400).json({ error: "All attendance entries must belong to selected class and section" });
  }

  const session = await prisma.attendanceSession.upsert({
    where: { classId_sectionId_date: { classId: p.data.classId, sectionId: p.data.sectionId, date } },
    update: {
      notes: p.data.notes?.trim() || null,
      takenById: req.user?.sub,
    },
    create: {
      classId: p.data.classId,
      sectionId: p.data.sectionId,
      date,
      notes: p.data.notes?.trim() || null,
      takenById: req.user?.sub,
    },
  });

  await prisma.$transaction([
    prisma.attendanceEntry.deleteMany({ where: { sessionId: session.id } }),
    prisma.attendanceEntry.createMany({
      data: p.data.entries.map((e) => ({
        sessionId: session.id,
        studentId: e.studentId,
        status: e.status,
        remark: e.remark?.trim() || null,
      })),
    }),
  ]);

  res.json({ ok: true, sessionId: session.id, savedCount: p.data.entries.length });
});

router.get("/attendance/report", async (req, res) => {
  const parsed = attendanceReportQuerySchemaWithStudent.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json(parsed.error.flatten());
    return;
  }
  const report = await attendanceReportForStudent(prisma, parsed.data.studentId, {
    range: parsed.data.range,
    anchorDate: parsed.data.date,
    from: parsed.data.from,
    to: parsed.data.to,
  });
  if (!report) {
    res.status(404).json({ error: "Student not found" });
    return;
  }
  if ("error" in report) {
    res.status(400).json({ error: report.error });
    return;
  }
  res.json(report);
});

router.get("/attendance/summary", async (req, res) => {
  const parsed = attendanceSummaryQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json(parsed.error.flatten());
    return;
  }
  const summary = await attendanceSummaryForClassSection(
    prisma,
    parsed.data.classId,
    parsed.data.sectionId,
    {
      range: parsed.data.range,
      anchorDate: parsed.data.date,
      from: parsed.data.from,
      to: parsed.data.to,
    }
  );
  if (!summary) {
    res.status(404).json({ error: "Class or section not found" });
    return;
  }
  if ("error" in summary) {
    res.status(400).json({ error: summary.error });
    return;
  }
  res.json(summary);
});

router.get("/students/search", async (req, res) => {
  const classId = req.query.classId as string | undefined;
  const q = (req.query.q as string | undefined)?.trim();
  if (!classId) {
    res.status(400).json({ error: "classId required" });
    return;
  }
  if (!q || q.length < 2) {
    res.json([]);
    return;
  }
  const students = await prisma.student.findMany({
    where: {
      classId,
      OR: [
        { fullName: { contains: q, mode: "insensitive" } },
        { user: { studentLoginId: { contains: q, mode: "insensitive" } } },
      ],
    },
    include: {
      user: { select: { studentLoginId: true } },
      schoolClass: true,
    },
    orderBy: { fullName: "asc" },
    take: 10,
  });
  res.json(
    students.map((s) => ({
      id: s.id,
      fullName: s.fullName,
      studentLoginId: s.user.studentLoginId,
      className: s.schoolClass.name,
    }))
  );
});

router.get("/subjects", async (req, res) => {
  const classId = typeof req.query.classId === "string" ? req.query.classId.trim() : "";
  if (classId) {
    const links = await prisma.classSubject.findMany({
      where: { classId, classTestVisible: true },
      include: {
        subject: {
          select: {
            id: true,
            name: true,
            code: true,
            levels: { orderBy: { order: "asc" }, select: { id: true, name: true, order: true } },
          },
        },
      },
    });
    const subjects = links
      .map((l) => ({ ...l.subject, classTestOnly: !l.studentVisible }))
      .sort((a, b) => Number(a.classTestOnly) - Number(b.classTestOnly) || a.name.localeCompare(b.name));
    res.json(subjects);
    return;
  }

  const subjects = await cacheGetOrSet(CACHE_KEY.teacherSubjects, CACHE_TTL_MS.catalog, () =>
    prisma.subject.findMany({
      where: {
        OR: [{ classSubjects: { none: {} } }, { classSubjects: { some: { studentVisible: true } } }],
      },
      orderBy: { name: "asc" },
      select: {
        id: true,
        name: true,
        code: true,
        levels: { orderBy: { order: "asc" }, select: { id: true, name: true, order: true } },
      },
    })
  );
  res.json(subjects);
});

router.post("/classroom-subjects", async (req, res) => {
  const schema = z.object({
    classId: z.string().min(1),
    name: z.string().trim().min(1).max(80),
    mode: z.enum(["MARKS", "ORAL"]).default("MARKS"),
    levels: z.array(z.string().trim().min(1).max(60)).max(12).optional(),
  });
  const p = schema.safeParse(req.body);
  if (!p.success) return res.status(400).json({ error: "Enter a subject name" });

  const schoolClass = await prisma.schoolClass.findUnique({ where: { id: p.data.classId }, select: { id: true } });
  if (!schoolClass) return res.status(404).json({ error: "Class not found" });

  const name = p.data.name.trim();
  const levelNames: string[] = [];
  if (p.data.mode === "ORAL") {
    const seen = new Set<string>();
    for (const level of p.data.levels ?? []) {
      const levelName = level.trim();
      const key = levelName.toLowerCase();
      if (!levelName || seen.has(key)) continue;
      seen.add(key);
      levelNames.push(levelName);
    }
  }
  if (p.data.mode === "ORAL" && levelNames.length === 0) {
    return res.status(400).json({ error: "Enter at least one level name" });
  }

  const duplicate = await prisma.classSubject.findFirst({
    where: {
      classId: p.data.classId,
      classTestVisible: true,
      subject: { name: { equals: name, mode: "insensitive" } },
    },
    select: { id: true },
  });
  if (duplicate) return res.status(400).json({ error: "That subject is already on the class test list" });

  const subject = await prisma.subject.create({
    data: {
      name,
      code: p.data.mode === "ORAL" ? "ORAL" : null,
      levels:
        p.data.mode === "ORAL"
          ? { create: levelNames.map((levelName, order) => ({ name: levelName, order })) }
          : undefined,
      classSubjects: {
        create: {
          classId: p.data.classId,
          studentVisible: false,
          classTestVisible: true,
        },
      },
    },
    select: {
      id: true,
      name: true,
      code: true,
      levels: { orderBy: { order: "asc" }, select: { id: true, name: true, order: true } },
    },
  });
  invalidateCatalog();
  res.json({ ...subject, classTestOnly: true });
});

router.get("/analytics/weak-topics", async (req, res) => {
  const classId = req.query.classId as string | undefined;
  const subjectId = req.query.subjectId as string | undefined;
  const levelId = req.query.levelId as string | undefined;
  const whereStudent = classId ? { classId } : {};

  const topicFilter = await topicIdsForAnalyticsFilter(subjectId, levelId);
  if (topicFilter?.length === 0) {
    res.json({ weakest: [] });
    return;
  }

  const rows = await prisma.topicPerformance.groupBy({
    by: ["topicId"],
    where: {
      student: whereStudent,
      ...(topicFilter ? { topicId: { in: topicFilter } } : {}),
    },
    _sum: { correctTotal: true, attemptedTotal: true },
    _count: { _all: true },
  });

  const topics = await prisma.topic.findMany({
    where: { id: { in: rows.map((r) => r.topicId) } },
  });
  const topicMap = new Map(topics.map((t) => [t.id, t]));
  const subjectLabel = subjectId
    ? (await prisma.subject.findUnique({ where: { id: subjectId }, select: { name: true } }))?.name
    : undefined;

  const withPct = rows
    .map((r) => {
      const t = topicMap.get(r.topicId);
      const attempted = r._sum.attemptedTotal ?? 0;
      const correct = r._sum.correctTotal ?? 0;
      const pct = attempted ? (100 * correct) / attempted : 0;
      return {
        topicId: r.topicId,
        topicName: t?.name,
        subjectName: subjectLabel,
        avgPercentage: Math.round(pct * 10) / 10,
        students: r._count._all,
      };
    })
    .sort((a, b) => a.avgPercentage - b.avgPercentage);

  res.json({ weakest: withPct.slice(0, 15) });
});

router.get("/analytics/student/:studentId/progress", async (req, res) => {
  const progress = await prisma.studentProgress.findMany({
    where: { studentId: req.params.studentId },
    include: { level: true, subject: true },
    orderBy: [{ subjectId: "asc" }, { level: { order: "asc" } }],
  });
  const hiddenSubjects = await subjectIdsHidingTeacherMarks();
  res.json(
    progress.map((p) => {
      const marksHidden = hiddenSubjects.has(p.subjectId);
      return {
        subject: p.subject.name,
        level: p.level.name,
        unlocked: p.unlocked,
        lastPercentage: marksHidden ? null : p.lastPercentage,
        lastAttemptAt: p.lastAttemptAt,
        marksHidden,
      };
    })
  );
});

router.get("/analytics/topic-ryg", async (req, res) => {
  const topicId = req.query.topicId as string;
  if (!topicId) {
    res.status(400).json({ error: "topicId required" });
    return;
  }

  const perStudent = await prisma.topicPerformance.findMany({
    where: { topicId },
    include: { student: true },
  });

  let red = 0,
    yellow = 0,
    green = 0;
  for (const row of perStudent) {
    const pct =
      row.attemptedTotal > 0 ? (100 * row.correctTotal) / row.attemptedTotal : 0;
    if (pct < 50) red++;
    else if (pct < 80) yellow++;
    else green++;
  }

  res.json({ topicId, red, yellow, green, totalStudents: perStudent.length });
});

router.get("/analytics/students", async (req, res) => {
  const classId = req.query.classId as string | undefined;
  const subjectId = req.query.subjectId as string | undefined;
  const levelId = req.query.levelId as string | undefined;
  const status = req.query.status as string | undefined; // RED | YELLOW | GREEN
  const studentId = typeof req.query.studentId === "string" && req.query.studentId ? req.query.studentId : undefined;
  const page = Math.max(1, Number.parseInt(String(req.query.page ?? "1"), 10) || 1);
  const pageSize = Math.min(100, Math.max(1, Number.parseInt(String(req.query.pageSize ?? "50"), 10) || 50));
  const skip = (page - 1) * pageSize;
  const statusFilter = status && status !== "ALL" ? status : undefined;
  const hiddenSubjects = await subjectIdsHidingTeacherMarks();
  const filterHidesMarks = Boolean(subjectId && hiddenSubjects.has(subjectId));
  const hiddenTopics = filterHidesMarks ? new Set<string>() : await topicIdsWithHiddenTeacherMarks(hiddenSubjects);
  const studentWhere = {
    ...(classId ? { classId } : {}),
    ...(studentId ? { id: studentId } : {}),
  };

  const studentSelect = {
    id: true,
    fullName: true,
    schoolClass: { select: { name: true } },
    user: { select: { studentLoginId: true } },
  } as const;
  const paginateInDb = !statusFilter && !studentId;

  const [counted, students] = paginateInDb
    ? await Promise.all([
        prisma.student.count({ where: studentWhere }),
        prisma.student.findMany({
          where: studentWhere,
          select: studentSelect,
          orderBy: { fullName: "asc" },
          skip,
          take: pageSize,
        }),
      ])
    : [
        0,
        await prisma.student.findMany({
          where: studentWhere,
          select: studentSelect,
          orderBy: { fullName: "asc" },
        }),
      ];

  const ids = students.map((s) => s.id);
  const topicFilterList = await topicIdsForAnalyticsFilter(subjectId, levelId);
  const topicFilterActive = topicFilterList !== undefined;
  const allowedTopicIds = topicFilterActive ? new Set(topicFilterList) : null;

  const progress =
    ids.length === 0
      ? []
      : await prisma.studentProgress.findMany({
          where: {
            studentId: { in: ids },
            ...(subjectId ? { subjectId } : {}),
            ...(levelId ? { levelId } : {}),
          },
          select: {
            studentId: true,
            subjectId: true,
            lastPercentage: true,
            level: { select: { name: true, order: true } },
          },
        });

  const progressByStudent = new Map<string, typeof progress>();
  for (const p of progress) {
    const arr = progressByStudent.get(p.studentId) ?? [];
    arr.push(p);
    progressByStudent.set(p.studentId, arr);
  }

  const ranked = students
    .map((s) => {
      const pRows = (progressByStudent.get(s.id) ?? []).sort((a, b) => a.level.order - b.level.order);
      const current = pRows[pRows.length - 1] ?? null;
      const visibleRows = pRows.filter((p) => !hiddenSubjects.has(p.subjectId));
      const scoreRow = filterHidesMarks ? null : (visibleRows[visibleRows.length - 1] ?? null);
      const latestScore = scoreRow?.lastPercentage ?? null;
      const marksHidden = filterHidesMarks
        ? pRows.length > 0
        : pRows.length > 0 && visibleRows.length === 0;
      let zone: "RED" | "YELLOW" | "GREEN" | "NA" = "NA";
      if (!marksHidden && latestScore != null) {
        if (latestScore < 50) zone = "RED";
        else if (latestScore < 80) zone = "YELLOW";
        else zone = "GREEN";
      }
      return {
        id: s.id,
        studentLoginId: s.user.studentLoginId,
        fullName: s.fullName,
        className: s.schoolClass.name,
        currentLevel: current?.level.name ?? "Not Started",
        latestScore,
        marksHidden,
        status: zone,
        suggestedAction: marksHidden
          ? "Marks hidden"
          : zone === "RED"
            ? `Retake ${current?.level.name ?? "current level"}`
            : zone === "YELLOW"
              ? `Practice ${current?.level.name ?? "current level"}`
              : zone === "GREEN"
                ? "Move to next level"
                : "Start first level",
      };
    })
    .filter((r) => (statusFilter ? r.status === statusFilter : true));

  const total = paginateInDb ? counted : ranked.length;
  const pageRows = paginateInDb || studentId ? ranked : ranked.slice(skip, skip + pageSize);
  const pageIds = pageRows.map((r) => r.id);

  const emptyPerf: {
    studentId: string;
    topicId: string;
    correctTotal: number;
    attemptedTotal: number;
    topic: { name: string };
  }[] = [];
  const emptyLast: { studentId: string; _max: { completedAt: Date | null } }[] = [];

  const [perf, lastTestRows] =
    pageIds.length === 0
      ? [emptyPerf, emptyLast]
      : await Promise.all([
          allowedTopicIds && allowedTopicIds.size === 0
            ? Promise.resolve(emptyPerf)
            : prisma.topicPerformance.findMany({
                where: {
                  studentId: { in: pageIds },
                  ...(allowedTopicIds && allowedTopicIds.size > 0 ? { topicId: { in: [...allowedTopicIds] } } : {}),
                },
                select: {
                  studentId: true,
                  topicId: true,
                  correctTotal: true,
                  attemptedTotal: true,
                  topic: { select: { name: true } },
                },
              }),
          prisma.test.groupBy({
            by: ["studentId"],
            where: {
              studentId: { in: pageIds },
              status: "COMPLETED",
              completedAt: { not: null },
              ...(subjectId ? { subjectId } : {}),
              ...(levelId ? { levelId } : {}),
            },
            _max: { completedAt: true },
          }),
        ]);

  const lastTestByStudent = new Map(lastTestRows.map((r) => [r.studentId, r._max.completedAt]));
  const perfByStudent = new Map<string, typeof perf>();
  for (const p of perf) {
    const arr = perfByStudent.get(p.studentId) ?? [];
    arr.push(p);
    perfByStudent.set(p.studentId, arr);
  }

  const out = pageRows.map((s) => {
    const topicRows = filterHidesMarks
      ? []
      : (perfByStudent.get(s.id) ?? []).filter(
          (tp) => (!allowedTopicIds || allowedTopicIds.has(tp.topicId)) && !hiddenTopics.has(tp.topicId)
        );
    const scored = topicRows.map((tp) => {
      const pct = tp.attemptedTotal > 0 ? (100 * tp.correctTotal) / tp.attemptedTotal : 0;
      return { name: tp.topic.name, pct };
    });
    const weakTopics = scored
      .filter((t) => t.pct < 50)
      .sort((a, b) => a.pct - b.pct)
      .slice(0, 3)
      .map((t) => t.name);
    const strongTopics = scored
      .filter((t) => t.pct >= 80)
      .sort((a, b) => b.pct - a.pct)
      .slice(0, 3)
      .map((t) => t.name);
    const lastCompletedTestAt = lastTestByStudent.get(s.id) ?? null;
    const marksHidden = s.marksHidden || (filterHidesMarks && Boolean(lastCompletedTestAt));
    return {
      ...s,
      marksHidden,
      weakTopics: marksHidden ? [] : weakTopics,
      strongTopics: marksHidden ? [] : strongTopics,
      lastCompletedTestAt,
    };
  });

  res.json({
    students: out,
    total,
    page: studentId ? 1 : page,
    pageSize: studentId ? out.length : pageSize,
    marksHidden: filterHidesMarks,
  });
});

/** Completed skill tests for a class on one IST day or a recent range (last 7 / 30 days). */
router.get("/analytics/tests-by-date", async (req, res) => {
  const classId = typeof req.query.classId === "string" ? req.query.classId : "";
  const subjectId = typeof req.query.subjectId === "string" ? req.query.subjectId : "";
  const levelId = typeof req.query.levelId === "string" ? req.query.levelId : "";
  const preset = typeof req.query.preset === "string" ? req.query.preset : "today";
  const dateParam = typeof req.query.date === "string" ? req.query.date : "";
  const scopedClassId = classId && classId !== "ALL" ? classId : "";

  const today = istDayKey();
  let fromDayKey: string;
  let toDayKey: string;

  if (preset === "yesterday") {
    fromDayKey = previousIstDayKey(today);
    toDayKey = fromDayKey;
  } else if (preset === "last7") {
    const from = addIstDays(today, -6);
    if (!from) {
      res.status(400).json({ error: "Invalid date range" });
      return;
    }
    fromDayKey = from;
    toDayKey = today;
  } else if (preset === "last30") {
    const from = addIstDays(today, -29);
    if (!from) {
      res.status(400).json({ error: "Invalid date range" });
      return;
    }
    fromDayKey = from;
    toDayKey = today;
  } else if (preset === "custom" || (dateParam && preset !== "today")) {
    fromDayKey = dateParam || today;
    toDayKey = fromDayKey;
  } else {
    fromDayKey = today;
    toDayKey = today;
  }

  const range =
    fromDayKey === toDayKey
      ? istDayUtcRange(fromDayKey)
      : istInclusiveDayRangeUtc(fromDayKey, toDayKey);
  if (!range) {
    res.status(400).json({ error: "date must be YYYY-MM-DD" });
    return;
  }

  const tests = await prisma.test.findMany({
    where: {
      status: "COMPLETED",
      completedAt: { gte: range.start, lt: range.end },
      ...(scopedClassId ? { student: { classId: scopedClassId } } : {}),
      ...(subjectId ? { subjectId } : {}),
      ...(levelId ? { levelId } : {}),
    },
    include: {
      student: {
        select: {
          id: true,
          fullName: true,
          user: { select: { studentLoginId: true } },
          schoolClass: { select: { id: true, name: true } },
        },
      },
      subject: { select: { id: true, name: true, code: true, teacherMarksVisible: true } },
      level: { select: { id: true, name: true, order: true } },
      attempts: { select: { percentage: true, score: true, maxScore: true } },
    },
    orderBy: [{ completedAt: "desc" }, { student: { fullName: "asc" } }],
    take: 1000,
  });

  res.json({
    dayKey: fromDayKey === toDayKey ? fromDayKey : `${fromDayKey} → ${toDayKey}`,
    fromDayKey,
    toDayKey,
    count: tests.length,
    items: tests.map((t) => {
      const marksHidden = !t.subject.teacherMarksVisible;
      return {
        testId: t.id,
        studentId: t.student.id,
        studentName: t.student.fullName,
        studentLoginId: t.student.user.studentLoginId,
        classId: t.student.schoolClass.id,
        className: t.student.schoolClass.name,
        subjectId: t.subject.id,
        subjectName: t.subject.name,
        subjectCode: t.subject.code,
        levelId: t.level?.id ?? null,
        levelName: t.level?.name ?? "Chapters",
        percentage: marksHidden ? null : (t.attempts[0]?.percentage ?? null),
        score: marksHidden ? null : (t.attempts[0]?.score ?? null),
        maxScore: marksHidden ? null : (t.attempts[0]?.maxScore ?? null),
        marksHidden,
        completedAt: t.completedAt,
      };
    }),
  });
});

/** Per-student practice streaks and whether they practiced on a chosen IST day. */
router.get("/analytics/daily-practice", async (req, res) => {
  const classId = typeof req.query.classId === "string" ? req.query.classId : "";
  const scopedClassId = classId && classId !== "ALL" ? classId : "";
  const preset = typeof req.query.preset === "string" ? req.query.preset : "today";
  const dateParam = typeof req.query.date === "string" ? req.query.date : "";
  const status = typeof req.query.status === "string" ? req.query.status : "all";
  // all | practiced | not_practiced

  const today = istDayKey();
  let dayKey = today;
  if (preset === "yesterday") dayKey = previousIstDayKey(today);
  else if (preset === "custom") dayKey = dateParam || today;

  const range = istDayUtcRange(dayKey);
  if (!range) {
    res.status(400).json({ error: "date must be YYYY-MM-DD" });
    return;
  }

  const students = await prisma.student.findMany({
    where: scopedClassId ? { classId: scopedClassId } : undefined,
    include: {
      schoolClass: { select: { id: true, name: true } },
      user: { select: { studentLoginId: true } },
      engagement: true,
    },
    orderBy: [{ schoolClass: { name: "asc" } }, { fullName: "asc" }],
  });

  const studentIds = students.map((s) => s.id);

  const [dailyDone, testsDone, masteryDone] =
    studentIds.length === 0
      ? [[], [], []]
      : await Promise.all([
          prisma.dailyChallenge.findMany({
            where: { studentId: { in: studentIds }, dayKey, status: "COMPLETED" },
            select: { studentId: true, percentage: true, subject: { select: { teacherMarksVisible: true } } },
          }),
          prisma.test.findMany({
            where: {
              studentId: { in: studentIds },
              status: "COMPLETED",
              completedAt: { gte: range.start, lt: range.end },
            },
            select: { studentId: true },
            distinct: ["studentId"],
          }),
          prisma.masterySession.findMany({
            where: {
              studentId: { in: studentIds },
              status: "COMPLETED",
              completedAt: { gte: range.start, lt: range.end },
            },
            select: { studentId: true },
            distinct: ["studentId"],
          }),
        ]);

  const dailyByStudent = new Map(dailyDone.map((d) => [d.studentId, d]));
  const testedSet = new Set(testsDone.map((t) => t.studentId));
  const masterySet = new Set(masteryDone.map((m) => m.studentId));

  const items = students.map((s) => {
    const eng = s.engagement;
    const daily = dailyByStudent.get(s.id);
    const practicedOnDay =
      eng?.lastPracticeDay === dayKey ||
      Boolean(daily) ||
      testedSet.has(s.id) ||
      masterySet.has(s.id);

    return {
      studentId: s.id,
      studentName: s.fullName,
      studentLoginId: s.user.studentLoginId,
      classId: s.schoolClass.id,
      className: s.schoolClass.name,
      practiceStreak: eng?.practiceStreak ?? 0,
      bestPracticeStreak: eng?.bestPracticeStreak ?? 0,
      lastPracticeDay: eng?.lastPracticeDay ?? null,
      practicedOnDay,
      dailyChallengeCompleted: Boolean(daily),
      dailyChallengePct: daily?.subject.teacherMarksVisible ? (daily.percentage ?? null) : null,
      levelTestCompleted: testedSet.has(s.id),
      masteryCompleted: masterySet.has(s.id),
      xpTotal: eng?.xpTotal ?? 0,
    };
  });

  const filtered =
    status === "practiced"
      ? items.filter((i) => i.practicedOnDay)
      : status === "not_practiced"
        ? items.filter((i) => !i.practicedOnDay)
        : items;

  filtered.sort((a, b) => {
    if (b.practiceStreak !== a.practiceStreak) return b.practiceStreak - a.practiceStreak;
    return a.studentName.localeCompare(b.studentName);
  });

  const practicedCount = items.filter((i) => i.practicedOnDay).length;

  res.json({
    dayKey,
    totalStudents: items.length,
    practicedCount,
    notPracticedCount: items.length - practicedCount,
    items: filtered,
  });
});

router.get("/analytics/student/:studentId/detail", async (req, res) => {
  const subjectId = req.query.subjectId as string | undefined;
  const student = await prisma.student.findUnique({
    where: { id: req.params.studentId },
    include: {
      schoolClass: true,
      user: { select: { studentLoginId: true } },
    },
  });
  if (!student) {
    res.status(404).json({ error: "Student not found" });
    return;
  }

  const progress = await prisma.studentProgress.findMany({
    where: {
      studentId: student.id,
      ...(subjectId ? { subjectId } : {}),
    },
    include: { level: true, subject: true },
    orderBy: [{ subjectId: "asc" }, { level: { order: "asc" } }],
  });
  const topicPerf = await prisma.topicPerformance.findMany({
    where: {
      studentId: student.id,
    },
    include: { topic: true },
  });
  const tests = await prisma.test.findMany({
    where: { studentId: student.id, status: "COMPLETED", ...(subjectId ? { subjectId } : {}) },
    include: { level: true, attempts: true, subject: { select: { id: true, teacherMarksVisible: true } } },
    orderBy: { completedAt: "desc" },
    take: 12,
  });
  const classroomAssessments = await classroomHistoryForStudent(student.id, subjectId);
  const hiddenSubjects = await subjectIdsHidingTeacherMarks();
  const filterHidesMarks = Boolean(subjectId && hiddenSubjects.has(subjectId));
  const hiddenTopics = filterHidesMarks ? new Set<string>() : await topicIdsWithHiddenTeacherMarks(hiddenSubjects);

  const namedTopicPerf = filterHidesMarks ? [] : topicPerf.filter((tp) => !hiddenTopics.has(tp.topicId));
  const weakTopics = namedTopicPerf
    .map((tp) => {
      const pct = tp.attemptedTotal > 0 ? (100 * tp.correctTotal) / tp.attemptedTotal : 0;
      return { topicName: tp.topic.name, percentage: Math.round(pct * 10) / 10 };
    })
    .filter((t) => t.percentage < 50)
    .sort((a, b) => a.percentage - b.percentage);
  const strongTopics = namedTopicPerf
    .map((tp) => {
      const pct = tp.attemptedTotal > 0 ? (100 * tp.correctTotal) / tp.attemptedTotal : 0;
      return { topicName: tp.topic.name, percentage: Math.round(pct * 10) / 10 };
    })
    .filter((t) => t.percentage >= 80)
    .sort((a, b) => b.percentage - a.percentage);

  const lastProgressDate = progress
    .map((p) => p.lastAttemptAt)
    .filter(Boolean)
    .sort((a, b) => b!.getTime() - a!.getTime())[0] ?? null;
  const lastTestAttempt = tests[0]?.completedAt ?? null;
  const now = Date.now();
  const daysSinceLastActivity = lastTestAttempt ? Math.floor((now - new Date(lastTestAttempt).getTime()) / (1000 * 60 * 60 * 24)) : null;

  res.json({
    student: {
      id: student.id,
      fullName: student.fullName,
      studentLoginId: student.user.studentLoginId,
      className: student.schoolClass.name,
    },
    marksHidden:
      filterHidesMarks ||
      progress.some((p) => hiddenSubjects.has(p.subjectId)) ||
      tests.some((t) => !t.subject.teacherMarksVisible),
    levelProgress: progress.map((p) => {
      const marksHidden = hiddenSubjects.has(p.subjectId);
      return {
        subject: p.subject.name,
        level: p.level.name,
        unlocked: p.unlocked,
        score: marksHidden ? null : p.lastPercentage,
        marksHidden,
        lastAttemptAt: p.lastAttemptAt,
      };
    }),
    weakTopics,
    strongTopics,
    tests: tests.map((t) => {
      const marksHidden = !t.subject.teacherMarksVisible;
      return {
        testId: t.id,
        level: t.level?.name ?? "Chapters",
        percentage: marksHidden ? null : (t.attempts[0]?.percentage ?? null),
        marksHidden,
        completedAt: t.completedAt,
      };
    }),
    classroomAssessments,
    lastTestAttempt,
    lastProgressDate,
    daysSinceLastActivity,
    alerts: {
      noTestIn14Days: daysSinceLastActivity != null ? daysSinceLastActivity >= 14 : true,
      noProgressIn30Days: lastProgressDate
        ? Math.floor((now - new Date(lastProgressDate).getTime()) / (1000 * 60 * 60 * 24)) >= 30
        : true,
    },
  });
});

router.get("/analytics/topic/:topicId/weak-students", async (req, res) => {
  const classId = req.query.classId as string | undefined;
  const topicId = req.params.topicId;
  const hiddenSubjects = await subjectIdsHidingTeacherMarks();
  if (hiddenSubjects.size > 0) {
    const hiddenQuestion = await prisma.question.findFirst({
      where: { topicId, subjectId: { in: [...hiddenSubjects] } },
      select: { id: true },
    });
    if (hiddenQuestion) {
      const topic = await prisma.topic.findUnique({ where: { id: topicId }, select: { name: true } });
      res.json({
        topicId,
        topicName: topic?.name ?? null,
        weakCount: 0,
        students: [],
        marksHidden: true,
      });
      return;
    }
  }
  const rows = await prisma.topicPerformance.findMany({
    where: {
      topicId,
      ...(classId ? { student: { classId } } : {}),
    },
    include: {
      student: {
        include: { schoolClass: true, user: { select: { studentLoginId: true } } },
      },
      topic: true,
    },
    orderBy: { updatedAt: "desc" },
  });
  const weak = rows
    .map((r) => ({
      studentId: r.studentId,
      studentName: r.student.fullName,
      studentLoginId: r.student.user.studentLoginId,
      className: r.student.schoolClass.name,
      percentage: r.attemptedTotal ? Math.round((100 * r.correctTotal) / r.attemptedTotal) : 0,
      attempted: r.attemptedTotal,
    }))
    .filter((r) => r.percentage < 50)
    .sort((a, b) => a.percentage - b.percentage);

  res.json({
    topicId,
    topicName: rows[0]?.topic.name ?? null,
    weakCount: weak.length,
    students: weak,
    marksHidden: false,
  });
});

export default router;

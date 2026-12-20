import { lazy, Suspense, useEffect } from "react";
import { Navigate, Route, Routes, useSearchParams } from "react-router-dom";
import { App as CapacitorApp } from "@capacitor/app";
import { Capacitor } from "@capacitor/core";
import { getToken } from "./api";
import { AuthProvider, CHOOSE_STUDENT_PATH, homePathFor, ROLE_HOME, useAuth } from "./auth";
import { LoginPage } from "./pages/LoginPage";

const AdminLayout = lazy(() =>
  import("./layouts/AdminLayout").then((m) => ({ default: m.AdminLayout }))
);
const OfficeLayout = lazy(() =>
  import("./layouts/OfficeLayout").then((m) => ({ default: m.OfficeLayout }))
);
const PrincipalLayout = lazy(() =>
  import("./layouts/PrincipalLayout").then((m) => ({ default: m.PrincipalLayout }))
);
const StudentHomePage = lazy(() =>
  import("./pages/student/StudentHomePage").then((m) => ({ default: m.StudentHomePage }))
);
const StudentSubjectAreasPage = lazy(() =>
  import("./pages/student/StudentSubjectAreasPage").then((m) => ({ default: m.StudentSubjectAreasPage }))
);
const StudentSubjectAreaPage = lazy(() =>
  import("./pages/student/StudentSubjectAreaPage").then((m) => ({ default: m.StudentSubjectAreaPage }))
);
const StudentSubjectFixPage = lazy(() =>
  import("./pages/student/StudentSubjectFixPage").then((m) => ({ default: m.StudentSubjectFixPage }))
);
const StudentPartHubPage = lazy(() =>
  import("./pages/student/StudentPartHubPage").then((m) => ({ default: m.StudentPartHubPage }))
);
const StudentPartLearnPage = lazy(() =>
  import("./pages/student/StudentPartLearnPage").then((m) => ({ default: m.StudentPartLearnPage }))
);
const StudentLevels = lazy(() =>
  import("./pages/student/StudentLevels").then((m) => ({ default: m.StudentLevels }))
);
const StudentTest = lazy(() =>
  import("./pages/student/StudentTest").then((m) => ({ default: m.StudentTest }))
);
const StudentDailyChallengeHubPage = lazy(() =>
  import("./pages/student/StudentDailyChallengeHubPage").then((m) => ({
    default: m.StudentDailyChallengeHubPage,
  }))
);
const StudentDailyChallengePage = lazy(() =>
  import("./pages/student/StudentDailyChallengePage").then((m) => ({
    default: m.StudentDailyChallengePage,
  }))
);
const StudentMasteryPage = lazy(() =>
  import("./pages/student/StudentMasteryPage").then((m) => ({ default: m.StudentMasteryPage }))
);
const StudentChoosePage = lazy(() =>
  import("./pages/student/StudentChoosePage").then((m) => ({ default: m.StudentChoosePage }))
);
const StudentAttendancePage = lazy(() =>
  import("./pages/student/StudentAttendancePage").then((m) => ({ default: m.StudentAttendancePage }))
);
const AdminHome = lazy(() => import("./pages/admin/AdminHome").then((m) => ({ default: m.AdminHome })));
const AdminStudentsPage = lazy(() =>
  import("./pages/admin/AdminStudentsPage").then((m) => ({ default: m.AdminStudentsPage }))
);
const AdminCurriculumPage = lazy(() =>
  import("./pages/admin/AdminCurriculumPage").then((m) => ({ default: m.AdminCurriculumPage }))
);
const AdminCoveragePage = lazy(() =>
  import("./pages/admin/AdminCoveragePage").then((m) => ({ default: m.AdminCoveragePage }))
);
const AdminQuestionBankPage = lazy(() =>
  import("./pages/admin/AdminQuestionBankPage").then((m) => ({ default: m.AdminQuestionBankPage }))
);
const AdminStaffPage = lazy(() =>
  import("./pages/admin/AdminStaffPage").then((m) => ({ default: m.AdminStaffPage }))
);
const AdminTeachersPage = lazy(() =>
  import("./pages/admin/AdminTeachersPage").then((m) => ({ default: m.AdminTeachersPage }))
);
const AdminSecurityPage = lazy(() =>
  import("./pages/admin/AdminSecurityPage").then((m) => ({ default: m.AdminSecurityPage }))
);
const AdminSchoolBrandingPage = lazy(() =>
  import("./pages/admin/AdminSchoolBrandingPage").then((m) => ({ default: m.AdminSchoolBrandingPage }))
);
const AdminTopicLessonsPage = lazy(() =>
  import("./pages/admin/AdminTopicLessonsPage").then((m) => ({ default: m.AdminTopicLessonsPage }))
);
const AdminAttendancePage = lazy(() =>
  import("./pages/admin/AdminAttendancePage").then((m) => ({ default: m.AdminAttendancePage }))
);
const AdminClassTestUploadsPage = lazy(() =>
  import("./pages/admin/AdminClassTestUploadsPage").then((m) => ({ default: m.AdminClassTestUploadsPage }))
);
const AdminCareCallQuestionsPage = lazy(() =>
  import("./pages/admin/AdminCareCallQuestionsPage").then((m) => ({ default: m.AdminCareCallQuestionsPage }))
);
const AdminPrincipalActionsPage = lazy(() =>
  import("./pages/admin/AdminPrincipalActionsPage").then((m) => ({ default: m.AdminPrincipalActionsPage }))
);
const OfficeOverviewPage = lazy(() =>
  import("./pages/office/OfficeOverviewPage").then((m) => ({ default: m.OfficeOverviewPage }))
);
const OfficeFeesPage = lazy(() =>
  import("./pages/office/OfficeFeesPage").then((m) => ({ default: m.OfficeFeesPage }))
);
const OfficeTransportPage = lazy(() =>
  import("./pages/office/OfficeTransportPage").then((m) => ({ default: m.OfficeTransportPage }))
);
const TeacherOverviewPage = lazy(() =>
  import("./pages/teacher/TeacherOverviewPage").then((m) => ({ default: m.TeacherOverviewPage }))
);
const TeacherAttendancePage = lazy(() =>
  import("./pages/teacher/TeacherAttendancePage").then((m) => ({ default: m.TeacherAttendancePage }))
);
const TeacherFeeStatusPage = lazy(() =>
  import("./pages/teacher/TeacherFeeStatusPage").then((m) => ({ default: m.TeacherFeeStatusPage }))
);
const TeacherAnalyticsPage = lazy(() =>
  import("./pages/teacher/TeacherAnalyticsPage").then((m) => ({ default: m.TeacherAnalyticsPage }))
);
const TeacherDailyPracticePage = lazy(() =>
  import("./pages/teacher/TeacherDailyPracticePage").then((m) => ({ default: m.TeacherDailyPracticePage }))
);
const TeacherClassroomTestPage = lazy(() =>
  import("./pages/teacher/TeacherClassroomTestPage").then((m) => ({ default: m.TeacherClassroomTestPage }))
);
const TeacherCareCallPage = lazy(() =>
  import("./pages/teacher/TeacherCareCallPage").then((m) => ({ default: m.TeacherCareCallPage }))
);

function PageFallback() {
  return (
    <div className="min-h-dvh flex items-center justify-center text-slate-600">Loading…</div>
  );
}

function Guard({
  role,
  children,
}: {
  role: "ADMIN" | "TEACHER" | "STUDENT" | "OFFICE" | "PRINCIPAL";
  children: React.ReactNode;
}) {
  const { auth } = useAuth();
  if (auth.loading) {
    return <PageFallback />;
  }
  if (auth.role !== role) {
    return <Navigate to="/login" replace />;
  }
  return <>{children}</>;
}

function OfficeFeeRedirect({ tab }: { tab: string }) {
  const [params] = useSearchParams();
  const next = new URLSearchParams(params);
  next.set("tab", tab);
  return <Navigate to={`/office/fees?${next.toString()}`} replace />;
}

function HomeRedirect() {
  const { auth, savedStudents } = useAuth();
  if (auth.role) return <Navigate to={homePathFor(auth.role, savedStudents)} replace />;
  return <Navigate to={savedStudents.length ? CHOOSE_STUDENT_PATH : "/login"} replace />;
}

const EXIT_PATHS = new Set(["/login", CHOOSE_STUDENT_PATH, ...Object.values(ROLE_HOME)]);

function isExitScreen(): boolean {
  const { pathname, search } = window.location;
  // Adding another child from the picker: back should return to the picker.
  if (pathname === "/login" && new URLSearchParams(search).has("add")) return false;
  // Opened "Switch child" from inside the app: back returns to the current child.
  if (pathname === CHOOSE_STUDENT_PATH && getToken()) return false;
  return EXIT_PATHS.has(pathname);
}

function useAndroidBackButton() {
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    const handle = CapacitorApp.addListener("backButton", ({ canGoBack }) => {
      if (!canGoBack || isExitScreen()) {
        void CapacitorApp.exitApp();
      } else {
        window.history.back();
      }
    });
    return () => {
      void handle.then((h) => h.remove());
    };
  }, []);
}

function AppRoutes() {
  useAndroidBackButton();
  return (
    <Suspense fallback={<PageFallback />}>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path={CHOOSE_STUDENT_PATH} element={<StudentChoosePage />} />
        <Route
          path="/student"
          element={
            <Guard role="STUDENT">
              <StudentHomePage />
            </Guard>
          }
        />
        <Route
          path="/student/subjects"
          element={
            <Guard role="STUDENT">
              <StudentSubjectAreasPage />
            </Guard>
          }
        />
        <Route
          path="/student/subjects/:area/fix"
          element={
            <Guard role="STUDENT">
              <StudentSubjectFixPage />
            </Guard>
          }
        />
        <Route
          path="/student/subjects/:area"
          element={
            <Guard role="STUDENT">
              <StudentSubjectAreaPage />
            </Guard>
          }
        />
        <Route
          path="/student/part/:subjectId"
          element={
            <Guard role="STUDENT">
              <StudentPartHubPage />
            </Guard>
          }
        />
        <Route
          path="/student/part/:subjectId/learn"
          element={
            <Guard role="STUDENT">
              <StudentPartLearnPage />
            </Guard>
          }
        />
        <Route
          path="/student/part/:subjectId/test"
          element={
            <Guard role="STUDENT">
              <StudentLevels />
            </Guard>
          }
        />
        <Route path="/student/skills" element={<Navigate to="/student/subjects" replace />} />
        <Route
          path="/student/daily"
          element={
            <Guard role="STUDENT">
              <StudentDailyChallengeHubPage />
            </Guard>
          }
        />
        <Route
          path="/student/daily/:challengeId"
          element={
            <Guard role="STUDENT">
              <StudentDailyChallengePage />
            </Guard>
          }
        />
        <Route
          path="/student/mastery/:masteryId"
          element={
            <Guard role="STUDENT">
              <StudentMasteryPage />
            </Guard>
          }
        />
        <Route
          path="/student/subject/:subjectId/levels"
          element={
            <Guard role="STUDENT">
              <StudentLevels />
            </Guard>
          }
        />
        <Route
          path="/student/test/:testId"
          element={
            <Guard role="STUDENT">
              <StudentTest />
            </Guard>
          }
        />
        <Route
          path="/student/attendance"
          element={
            <Guard role="STUDENT">
              <StudentAttendancePage />
            </Guard>
          }
        />
        <Route path="/student/syllabus/*" element={<Navigate to="/student/subjects" replace />} />
        <Route
          path="/teacher"
          element={
            <Guard role="TEACHER">
              <TeacherOverviewPage />
            </Guard>
          }
        />
        <Route
          path="/teacher/fees"
          element={
            <Guard role="TEACHER">
              <TeacherFeeStatusPage />
            </Guard>
          }
        />
        <Route
          path="/teacher/attendance"
          element={
            <Guard role="TEACHER">
              <TeacherAttendancePage />
            </Guard>
          }
        />
        <Route path="/teacher/analytics" element={<Navigate to="/teacher/skill/analytics" replace />} />
        <Route
          path="/teacher/skill/analytics"
          element={
            <Guard role="TEACHER">
              <TeacherAnalyticsPage />
            </Guard>
          }
        />
        <Route
          path="/teacher/class-tests"
          element={
            <Guard role="TEACHER">
              <TeacherClassroomTestPage />
            </Guard>
          }
        />
        <Route
          path="/teacher/care-calls"
          element={
            <Guard role="TEACHER">
              <TeacherCareCallPage />
            </Guard>
          }
        />
        <Route
          path="/teacher/daily-practice"
          element={
            <Guard role="TEACHER">
              <TeacherDailyPracticePage />
            </Guard>
          }
        />
        <Route path="/teacher/syllabus" element={<Navigate to="/teacher" replace />} />
        <Route
          path="/admin"
          element={
            <Guard role="ADMIN">
              <AdminLayout />
            </Guard>
          }
        >
          <Route index element={<AdminHome />} />
          <Route path="curriculum" element={<AdminCurriculumPage />} />
          <Route path="coverage" element={<AdminCoveragePage />} />
          <Route path="question-bank" element={<AdminQuestionBankPage />} />
          <Route path="topic-lessons" element={<AdminTopicLessonsPage />} />
          <Route path="students" element={<AdminStudentsPage />} />
          <Route path="attendance" element={<AdminAttendancePage />} />
          <Route path="class-tests" element={<AdminClassTestUploadsPage />} />
          <Route path="care-calls" element={<AdminCareCallQuestionsPage />} />
          <Route path="principal-actions" element={<AdminPrincipalActionsPage />} />
          <Route path="staff" element={<AdminStaffPage />} />
          <Route path="teachers" element={<Navigate to="/admin/staff" replace />} />
          <Route path="branding" element={<AdminSchoolBrandingPage />} />
          <Route path="security" element={<AdminSecurityPage />} />
        </Route>
        <Route
          path="/office"
          element={
            <Guard role="OFFICE">
              <OfficeLayout />
            </Guard>
          }
        >
          <Route index element={<OfficeOverviewPage />} />
          <Route path="fees" element={<OfficeFeesPage />} />
          <Route path="fee-structure" element={<OfficeFeeRedirect tab="structure" />} />
          <Route path="account" element={<OfficeFeeRedirect tab="account" />} />
          <Route path="collect" element={<OfficeFeeRedirect tab="collect" />} />
          <Route path="school-totals" element={<OfficeFeeRedirect tab="totals" />} />
          <Route path="students" element={<AdminStudentsPage mode="list" />} />
          <Route path="transport" element={<OfficeTransportPage />} />
          <Route path="attendance" element={<AdminAttendancePage simple />} />
          <Route path="teachers" element={<AdminTeachersPage />} />
        </Route>
        <Route
          path="/principal"
          element={
            <Guard role="PRINCIPAL">
              <PrincipalLayout />
            </Guard>
          }
        >
          <Route index element={<AdminPrincipalActionsPage />} />
          <Route
            path="security"
            element={
              <AdminSecurityPage
                title="Password"
                description="Change your principal login password."
              />
            }
          />
        </Route>
        <Route path="/" element={<HomeRedirect />} />
      </Routes>
    </Suspense>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <AppRoutes />
    </AuthProvider>
  );
}

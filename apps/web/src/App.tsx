import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ConfigProvider, Result, Button } from "antd";
import enGB from "antd/locale/en_GB";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { lazy, Suspense, useCallback, useState } from "react";
import { theme } from "./app/theme";
import { Shell } from "./app/Shell";
import { ErrorBoundary } from "./app/ErrorBoundary";
import { SessionBoundary, SessionProvider, useSession } from "./auth/session";
import { ForgotPasswordPage, LoginPage, ResetPasswordPage } from "./auth/pages";
import { ProfilePage } from "./auth/ProfilePage";
const EmployeeAttendance = lazy(() =>
  import("./features/attendance/EmployeeAttendance").then((module) => ({
    default: module.EmployeeAttendance,
  })),
);
const AttendanceList = lazy(() =>
  import("./features/attendance/AttendanceList").then((module) => ({
    default: module.AttendanceList,
  })),
);
const SessionPage = lazy(() =>
  import("./features/attendance/SessionPage").then((module) => ({
    default: module.SessionPage,
  })),
);
const EmployeeDirectory = lazy(() =>
  import("./features/employees/EmployeeDirectory").then((module) => ({
    default: module.EmployeeDirectory,
  })),
);
const EmployeePage = lazy(() =>
  import("./features/employees/EmployeePage").then((module) => ({
    default: module.EmployeePage,
  })),
);
const EvidenceQueue = lazy(() =>
  import("./features/hr/EvidenceQueue").then((module) => ({
    default: module.EvidenceQueue,
  })),
);
import { HrFilterProvider } from "./features/hr/FilterContext";
import { PunchProvider } from "./features/attendance/PunchProvider";
import { Loading } from "./shared/ui";
import "./App.css";
export function AppRoutes({
  resetToken = "",
  onResetConsumed,
}: {
  resetToken?: string;
  onResetConsumed?: () => void;
}) {
  return (
    <Suspense fallback={<Loading />}>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/forgot-password" element={<ForgotPasswordPage />} />
        <Route
          path="/reset-password"
          element={
            <ResetPasswordPage
              token={resetToken}
              onConsumed={onResetConsumed}
            />
          }
        />
        <Route element={<SessionBoundary />}>
          <Route
            element={
              <PunchProvider>
                <HrFilterProvider>
                  <Shell />
                </HrFilterProvider>
              </PunchProvider>
            }
          >
            <Route index element={<Home />} />
            <Route path="/employee" element={<EmployeeAttendance />} />
            <Route path="/employee/history" element={<AttendanceList />} />
            <Route path="/employee/history/:id" element={<SessionPage />} />
            <Route path="/profile" element={<ProfilePage />} />
            <Route element={<SessionBoundary hr />}>
              <Route path="/hr/attendance" element={<AttendanceList hr />} />
              <Route path="/hr/attendance/:id" element={<SessionPage hr />} />
              <Route path="/hr/employees" element={<EmployeeDirectory />} />
              <Route
                path="/hr/employees/new"
                element={<EmployeePage key="new" />}
              />
              <Route path="/hr/employees/:id" element={<EmployeePage />} />
              <Route path="/hr/evidence" element={<EvidenceQueue />} />
            </Route>
          </Route>
        </Route>
        <Route
          path="*"
          element={
            <Result
              status="404"
              title="Page not found"
              extra={<Button href="/">Go to workspace</Button>}
            />
          }
        />
      </Routes>
    </Suspense>
  );
}
function Home() {
  const { employee } = useSession();
  return (
    <Navigate
      to={employee?.role === "HR_ADMIN" ? "/hr/attendance" : "/employee"}
      replace
    />
  );
}
export function SessionReadyRoutes({
  resetToken = "",
  onResetConsumed,
}: {
  resetToken?: string;
  onResetConsumed?: () => void;
}) {
  const { loading } = useSession();
  return loading ? (
    <Loading />
  ) : (
    <AppRoutes resetToken={resetToken} onResetConsumed={onResetConsumed} />
  );
}
export default function App({ resetToken = "" }: { resetToken?: string }) {
  const [credential, setCredential] = useState(resetToken);
  const onResetConsumed = useCallback(() => setCredential(""), []);
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: { retry: false, staleTime: 15000 },
          mutations: { retry: false },
        },
      }),
  );
  return (
    <ConfigProvider theme={theme} locale={enGB}>
      <ErrorBoundary>
        <QueryClientProvider client={client}>
          <BrowserRouter>
            <SessionProvider>
              <SessionReadyRoutes
                resetToken={credential}
                onResetConsumed={onResetConsumed}
              />
            </SessionProvider>
          </BrowserRouter>
        </QueryClientProvider>
      </ErrorBoundary>
    </ConfigProvider>
  );
}

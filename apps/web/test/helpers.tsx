import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ConfigProvider } from "antd";
import enGB from "antd/locale/en_GB";
import { MemoryRouter } from "react-router-dom";
import { render } from "@testing-library/react";
import { vi } from "vitest";
import type { Employee, Evidence, Shift } from "../src/api/contracts";
import { SessionProvider } from "../src/auth/session";
import { SessionReadyRoutes } from "../src/App";
export const employee: Employee = {
  id: 1,
  employeeNumber: "EMP-01",
  fullName: "Alex Sample",
  email: "alex@example.com",
  departmentId: 1,
  role: "EMPLOYEE",
  isActive: true,
  workTimezone: "Asia/Jayapura",
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
};
export const shift: Shift = {
  id: null,
  employeeId: 1,
  workDate: "2026-12-05",
  assignmentId: 1,
  policyVersionId: 1,
  departmentId: 1,
  workTimezone: "Asia/Jayapura",
  graceMinutes: 5,
  plannedStartUtc: "2026-12-05T13:00:00.000000Z",
  plannedEndUtc: "2026-12-05T21:00:00.000000Z",
  status: "NOT_CHECKED_IN",
  checkedInAt: null,
  checkedOutAt: null,
  elapsedMicroseconds: null,
  punctuality: null,
  checkedInLocation: null,
  checkedOutLocation: null,
};
export const evidence: Evidence = {
  id: 10,
  sessionId: 5,
  employeeId: 1,
  eventType: "CHECK_IN",
  submittedAt: "2026-12-05T13:00:00.000000Z",
  location: { source: "NONE", status: "PERMISSION_DENIED", address: null },
  source: "MANUAL",
  validationState: "PASSED",
  storageState: "STORED",
  expiresAt: "2099-01-01T00:00:00Z",
  reviewStatus: "PENDING",
  reviewerEmployeeId: null,
  decidedAt: null,
  reason: null,
  mediaType: "image/jpeg",
  byteSize: 100,
  width: 100,
  height: 100,
};
export function mockApi(
  handler: (path: string, init: RequestInit) => unknown | Promise<unknown>,
) {
  const mock = vi.fn(async (url: string, init: RequestInit = {}) => {
    const body = await handler(url.replace("/api/", ""), init);
    if (body instanceof Response) return body;
    if (body === undefined)
      return Response.json({ message: "Missing fixture" }, { status: 404 });
    return Response.json(body);
  });
  vi.stubGlobal("fetch", mock);
  return mock;
}
export function renderRoutes(path = "/", token = "") {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, staleTime: 0, gcTime: Infinity },
      mutations: { retry: false },
    },
  });
  const view = render(
    <ConfigProvider locale={enGB}>
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[path]}>
          <SessionProvider>
            <SessionReadyRoutes resetToken={token} />
          </SessionProvider>
        </MemoryRouter>
      </QueryClientProvider>
    </ConfigProvider>,
  );
  return { ...view, client };
}

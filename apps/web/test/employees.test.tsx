import { afterEach, expect, it, vi } from "vitest";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { employee, mockApi, renderRoutes } from "./helpers";
import { clearPrivateRequests } from "../src/api/client";
afterEach(() => {
  clearPrivateRequests();
  vi.unstubAllGlobals();
});
it("retains employee values after a duplicate response and never sends role escalation fields", async () => {
  const fetcher = mockApi((path) =>
    path === "auth/me"
      ? { ...employee, role: "HR_ADMIN" }
      : path === "departments"
        ? [{ id: 1, code: "HR", name: "People" }]
        : Response.json(
            { message: "Employee number or email already exists" },
            { status: 409 },
          ),
  );
  renderRoutes("/hr/employees/new");
  await userEvent.type(
    await screen.findByLabelText("Employee number", { exact: true }),
    "NEW-001",
  );
  await userEvent.type(
    screen.getByLabelText("Full name", { exact: true }),
    "New Person",
  );
  await userEvent.type(
    screen.getByLabelText("Work email", { exact: true }),
    "new@example.test",
  );
  await userEvent.click(screen.getByLabelText("Department", { exact: true }));
  await userEvent.click(screen.getByRole("option", { name: "People (HR)" }));
  await userEvent.click(
    screen.getByRole("button", { name: "Create employee", exact: true }),
  );
  await screen.findByText(/The employee number or email may already be in use/);
  expect(screen.getByLabelText("Full name", { exact: true })).toHaveValue(
    "New Person",
  );
  expect(screen.getByLabelText("Work email", { exact: true })).toHaveValue(
    "new@example.test",
  );
  const [, init] = fetcher.mock.calls.find(
    ([path]) => path === "/api/employees",
  )!;
  const body = JSON.parse(String(init.body));
  expect(body).toMatchObject({
    employeeNumber: "NEW-001",
    fullName: "New Person",
    departmentId: 1,
    workTimezone: "Asia/Jakarta",
  });
  expect(body).not.toHaveProperty("role");
});

it("omits the initial Workforce cursor and uses only positive next cursors", async () => {
  const fetcher = mockApi((path) => {
    if (path === "auth/me") return { ...employee, role: "HR_ADMIN" };
    if (path === "departments") return [];
    if (path.includes("afterId=0"))
      return Response.json({ message: "Invalid afterId" }, { status: 400 });
    return {
      items: [employee],
      nextAfterId: path.includes("afterId=1") ? null : 1,
    };
  });
  renderRoutes("/hr/employees");
  await userEvent.click(
    await screen.findByRole("button", { name: "Next", exact: true }),
  );
  expect(await screen.findByText(/Page 2 · 1 records/)).toBeInTheDocument();
  expect(
    fetcher.mock.calls.some(([url]) => url === "/api/employees?limit=25"),
  ).toBe(true);
  expect(fetcher.mock.calls.some(([url]) => url.includes("afterId=0"))).toBe(
    false,
  );
  expect(fetcher.mock.calls.some(([url]) => url.includes("afterId=1"))).toBe(
    true,
  );
});

import { expect, test } from "@playwright/test";
import { resolve } from "node:path";
test.skip(
  !process.env.PHASE7_WEB_ORIGIN,
  "Use npm run test:phase7 with disposable services.",
);
test.describe.configure({ mode: "serial" });
const password = process.env.PHASE7_PASSWORD!;
const photo = resolve("../attendance-service/test/fixtures/astronaut.png");
async function login(
  page: import("@playwright/test").Page,
  email: string,
  value = password,
) {
  await page.goto("/login");
  await page.getByLabel("Work email", { exact: true }).fill(email);
  await page.getByLabel("Password", { exact: true }).fill(value);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
}
async function logout(page: import("@playwright/test").Page) {
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await page
    .getByRole("button", { name: "Yes, sign out", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Sign in to your workspace" }),
  ).toBeVisible();
}
async function latestMail(email: string) {
  let mail: { text?: string } = {};
  await expect
    .poll(async () => {
      const res = await fetch(
        `${process.env.PHASE7_MAIL_ORIGIN}/latest?email=${encodeURIComponent(email)}`,
      );
      mail = await res.json();
      return res.ok;
    })
    .toBe(true);
  return mail.text!.match(
    /http:\/\/\S+\/reset-password#token=[A-Za-z0-9_-]+/u,
  )![0];
}
test("employee: actual manual CICO, exact retry, server receipts, refresh and role boundary", async ({
  page,
  context,
}, testInfo) => {
  await context.grantPermissions(["camera"]);
  await page.addInitScript(() => {
    navigator.geolocation.getCurrentPosition = (_success, error) =>
      error?.({
        code: 1,
        message: "Simulated permission denial",
      } as GeolocationPositionError);
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, "p7emp@example.test", "incorrect-password");
  await expect(
    page.getByText("Incorrect email or password, or the account is inactive."),
  ).toBeVisible();
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "My attendance", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("WORK DATE · WITA").first()).toBeVisible();
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "My attendance", exact: true }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: testInfo.outputPath("employee-mobile.png"),
    fullPage: true,
  });
  await page
    .getByRole("button", { name: "Clock in", exact: true })
    .first()
    .click();
  console.log("PHASE7_BROWSER_STAGE camera-start");
  await page.getByRole("button", { name: "Start camera" }).click();
  await expect(
    page.getByRole("button", { name: "Capture photo" }),
  ).toBeEnabled();
  await page.getByRole("button", { name: "Capture photo" }).click();
  await expect(
    page.getByAltText("Attendance photo preview before submission"),
  ).toBeVisible();
  await page.getByRole("button", { name: "Retake / replace photo" }).click();
  await page.getByRole("button", { name: "Start camera" }).click();
  await expect(
    page.getByRole("button", { name: "Capture photo" }),
  ).toBeEnabled();
  await page.getByRole("button", { name: "Capture photo" }).click();
  const cameraReply = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === "/api/attendance/check-in",
  );
  await page.getByRole("button", { name: "Submit clock in" }).click();
  const rejected = await cameraReply;
  expect(rejected.status()).toBe(400);
  expect((await rejected.json()).code).toBe("NO_FACE_DETECTED");
  await expect(page.getByText(/No face was detected/).last()).toBeVisible();
  console.log("PHASE7_BROWSER_STAGE select-manual");
  await page.getByText("Manual upload", { exact: true }).click();
  console.log("PHASE7_BROWSER_STAGE manual-selected");
  await page.getByLabel("JPEG or PNG photo (up to 5 MiB)").setInputFiles(photo);
  await expect(
    page.getByAltText("Attendance photo preview before submission"),
  ).toBeVisible();
  console.log("PHASE7_BROWSER_STAGE manual-preview");
  // Lose only the browser's response after the gateway actually commits it.
  let originalKey = "";
  await page.route(
    "**/api/attendance/check-in?**",
    async (route) => {
      originalKey = route.request().headers()["idempotency-key"];
      await route.fetch();
      await route.abort("failed");
    },
    { times: 1 },
  );
  await page.getByRole("button", { name: "Submit clock in" }).click();
  await expect(
    page.getByText("Submission requires reconciliation").first(),
  ).toBeVisible();
  console.log("PHASE7_BROWSER_STAGE uncertain-replay");
  const replay = page.waitForRequest((req) =>
    req.url().includes("/api/attendance/check-in?"),
  );
  await page
    .getByRole("button", { name: "Retry identical submission" })
    .last()
    .click();
  expect((await replay).headers()["idempotency-key"]).toBe(originalKey);
  await expect(page.getByText("Clock-in confirmed")).toBeVisible();
  console.log("PHASE7_BROWSER_STAGE clock-in-confirmed");
  await page
    .getByRole("link", { name: "View saved attendance and evidence status" })
    .click();
  await expect(page.getByText("Pending review")).toBeVisible();
  await expect(page.getByText("Photo check passed")).toBeVisible();
  await page.getByRole("button", { name: "Clock out", exact: true }).click();
  await page.getByText("Manual upload", { exact: true }).click();
  await page.getByLabel("JPEG or PNG photo (up to 5 MiB)").setInputFiles(photo);
  await page.getByRole("button", { name: "Submit clock out" }).click();
  await expect(page.getByText("Clock-out confirmed")).toBeVisible();
  await expect(
    page.getByRole("alert").filter({ hasText: "Clock-out confirmed" }),
  ).toContainText("WITA");
  await page.reload();
  await expect(page.getByText("Paired", { exact: true })).toBeVisible();
  await expect(
    page.getByText("Elapsed interval", { exact: true }),
  ).toBeVisible();
  await page.goto("/hr/employees");
  await expect(
    page.getByText("Access restricted", { exact: true }),
  ).toBeVisible();
  await page.goto("/profile");
  await logout(page);
  expect(
    await page.evaluate(() => [localStorage.length, sessionStorage.length]),
  ).toEqual([0, 0]);
  expect((await page.request.get("/api/auth/me")).status()).toBe(401);
});
test("HR: monitoring filters, protected photograph, immutable approval/rejection, directory and account changes", async ({
  page,
}, testInfo) => {
  await login(page, "p7hr@example.test");
  await expect(
    page.getByRole("heading", { name: "Attendance monitoring", exact: true }),
  ).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath("hr-desktop.png"),
    fullPage: true,
  });
  await page.getByLabel("Employee number (exact)").fill("P7EMP");
  await page.getByRole("button", { name: "Apply filters" }).click();
  await page
    .getByRole("row")
    .filter({ hasText: "Browser P7EMP" })
    .getByRole("link")
    .click();
  await expect(
    page.getByRole("heading", { name: /Attendance session/ }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "View protected photo" })
    .first()
    .click();
  await expect(
    page.getByAltText(/Protected attendance evidence/),
  ).toBeVisible();
  await page.getByRole("button", { name: "Close photo" }).click();
  await expect(
    page.getByAltText(/Protected attendance evidence/),
  ).not.toBeVisible();
  const panels = page.locator(".evidence-panel");
  await panels
    .first()
    .getByLabel("Reason (required for either decision; maximum 500 characters)")
    .fill("Photo inspected in isolated browser integration test.");
  await panels.first().getByRole("button", { name: "Review decision" }).click();
  await page.getByRole("button", { name: "Confirm approval" }).click();
  await expect(panels.first().getByText("Final review decision")).toBeVisible();
  await panels.last().getByLabel("Decision", { exact: true }).click();
  await page.getByRole("option", { name: "Reject", exact: true }).click();
  await panels
    .last()
    .getByLabel("Reason (required for either decision; maximum 500 characters)")
    .fill("Rejected in isolated review test; event must stay unchanged.");
  await panels.last().getByRole("button", { name: "Review decision" }).click();
  await page.getByRole("button", { name: "Confirm rejection" }).click();
  await expect(panels.last().getByText("Final review decision")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Review decision" }),
  ).toHaveCount(0);
  await page.getByRole("link", { name: "Back to records" }).click();
  await expect(page.getByLabel("Employee number (exact)")).toHaveValue("P7EMP");
  await page
    .getByRole("link", { name: "Employee directory", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Employee directory", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Next", exact: true }).click();
  await expect(page.getByText(/Page 2 ·/)).toBeVisible();
  await page.getByRole("button", { name: "Previous", exact: true }).click();
  await page
    .getByRole("link", { name: "Create employee", exact: true })
    .click();
  await page.getByLabel("Employee number", { exact: true }).fill("P7CREATED");
  await page
    .getByLabel("Full name", { exact: true })
    .fill("Created Through Browser");
  await page
    .getByLabel("Work email", { exact: true })
    .fill("p7created@example.test");
  await page.getByLabel("Department", { exact: true }).click();
  await page.getByRole("option", { name: /Browser Test Department/ }).click();
  await page
    .getByRole("button", { name: "Create employee", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Created Through Browser", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Edit employee", exact: true })
    .click();
  await page
    .getByLabel("Full name", { exact: true })
    .fill("Edited Through Browser");
  await page.getByRole("button", { name: "Save employee changes" }).click();
  await expect(
    page.getByRole("heading", { name: "Edited Through Browser" }),
  ).toBeVisible();
  const schedules = page.getByRole("region", { name: "Work schedules" });
  await schedules.getByLabel("Policy version (from page below)").click();
  await page.getByRole("option", { name: /P7ALLDAY v1/ }).click();
  await schedules
    .getByLabel("Effective from", { exact: true })
    .fill("2090-01-01");
  await schedules.getByRole("button", { name: "Assign schedule" }).click();
  await expect(
    schedules.getByText("2090-01-01", { exact: true }),
  ).toBeVisible();
  await schedules.getByRole("button", { name: "Shorten assignment" }).click();
  await page.getByLabel("Exclusive end date").fill("2091-01-01");
  await page.getByRole("button", { name: "Confirm future end date" }).click();
  await expect(
    schedules.getByText("2091-01-01", { exact: true }),
  ).toBeVisible();
  await schedules
    .getByRole("button", { name: "Publish policy version" })
    .click();
  await page.getByLabel("Policy code", { exact: true }).fill("P7WEB");
  await page
    .getByRole("button", { name: "Publish policy", exact: true })
    .click();
  await expect(schedules.getByText(/P7WEB · v1/)).toBeVisible();
  await page.getByRole("button", { name: "Deactivate account" }).click();
  const statusReply = page.waitForResponse(
    (response) =>
      response.request().method() === "PATCH" &&
      /\/api\/employees\/\d+$/.test(new URL(response.url()).pathname),
  );
  await page.getByRole("button", { name: "Confirm account change" }).click();
  expect((await statusReply).status()).toBe(200);
  await expect(page.getByText("Inactive", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Activate account" }).click();
  await page.getByRole("button", { name: "Confirm account change" }).click();
  await expect(page.getByText("Active", { exact: true })).toBeVisible();
  await page
    .getByRole("button", { name: "Send password setup/reset email" })
    .click();
  await expect(page.getByText(/Setup\/reset requested/)).toBeVisible();
  await latestMail("p7created@example.test");
  await logout(page);
});
test("HR can update today's WFH timezone and the employee sees 08:00–17:00 local time", async ({
  page,
  browser,
}) => {
  page.setDefaultTimeout(15000);
  const employee = await browser.newPage({
    baseURL: process.env.PHASE7_WEB_ORIGIN,
  });
  employee.setDefaultTimeout(15000);
  try {
    await login(employee, "p7travel@example.test");
    await expect(employee.getByText("WORK DATE · WIB")).toBeVisible();
    const current = await (
      await employee.request.get("/api/attendance/current")
    ).json();
    const date = new Date(Date.parse(current.asOf) + 9 * 60 * 60 * 1000)
      .toISOString()
      .slice(0, 10);
    const employeeId = process.env.PHASE7_TRAVEL_ID;
    const employeePath = `/hr/employees/${employeeId}`;
    const assignmentId = current.shifts[0].assignmentId;
    expect(
      (
        await employee.request.get(
          `/api/hr/attendance/employees/${employeeId}/assignments/${assignmentId}/timezones`,
        )
      ).status(),
    ).toBe(403);

    await login(page, "p7hr@example.test");
    await expect(
      page.getByRole("heading", { name: "Attendance monitoring", exact: true }),
    ).toBeVisible();
    await page.goto(employeePath);
    await page
      .getByRole("button", { name: "Work timezones", exact: true })
      .click();
    const dialog = page.getByRole("dialog", { name: /Work timezones/ });
    await dialog.getByLabel("WFH timezone").click();
    await page
      .getByRole("option", { name: "WIT (Asia/Jayapura)", exact: true })
      .click();
    await dialog.getByLabel("First work date").fill(date);
    await dialog.getByRole("button", { name: "Add timezone period" }).click();
    await expect(
      dialog.getByRole("row").filter({ hasText: "WIT" }),
    ).toContainText(date);

    await employee
      .getByRole("button", { name: "Refresh", exact: true })
      .click();
    const shift = employee
      .locator(".shift-summary")
      .filter({ hasText: "WORK DATE · WIT" });
    await expect(shift).toContainText("08:00:00 WIT");
    await expect(shift).toContainText("17:00:00 WIT");
    await expect(shift).toContainText("Grace: 5 minutes");

    await dialog.getByRole("button", { name: "End or cancel period" }).click();
    await dialog.getByLabel("New exclusive end date").fill(date);
    await dialog.getByRole("button", { name: "Save end date" }).click();
    await expect(
      dialog.getByRole("row").filter({ hasText: "WIT" }),
    ).toHaveCount(0);
    await employee
      .getByRole("button", { name: "Refresh", exact: true })
      .click();
    await expect(employee.getByText("WORK DATE · WIB")).toBeVisible();
    await expect(shift).toHaveCount(0);
  } finally {
    await employee.close();
  }
});
test("password setup/reset: actual backend email generation, fragment cleanup, consumption and session revocation", async ({
  page,
}) => {
  const setupLink = await latestMail("p7created@example.test");
  await page.goto(setupLink);
  await page
    .getByLabel("New password", { exact: true })
    .fill("Initial password for created employee");
  await page
    .getByLabel("Repeat password", { exact: true })
    .fill("Initial password for created employee");
  await page.getByRole("button", { name: "Save password" }).click();
  await expect(page.getByText("Password saved", { exact: true })).toBeVisible();
  await login(
    page,
    "p7created@example.test",
    "Initial password for created employee",
  );
  await expect(
    page.getByRole("heading", { name: "My attendance", exact: true }),
  ).toBeVisible();
  await logout(page);
  await login(page, "p7reset@example.test");
  await expect(
    page.getByRole("heading", { name: "My attendance", exact: true }),
  ).toBeVisible();
  await page.goto("/forgot-password");
  await page
    .getByLabel("Work email", { exact: true })
    .fill("p7reset@example.test");
  await page.getByRole("button", { name: "Email me a link" }).click();
  await expect(page.getByText("Request accepted")).toBeVisible();
  const link = await latestMail("p7reset@example.test");
  await page.goto(link);
  await expect(page).toHaveURL(/\/reset-password$/);
  await page
    .getByLabel("New password", { exact: true })
    .fill("A new password for the browser test");
  await page
    .getByLabel("Repeat password", { exact: true })
    .fill("A new password for the browser test");
  await page.getByRole("button", { name: "Save password" }).click();
  await expect(page.getByText("Password saved", { exact: true })).toBeVisible();
  expect((await page.request.get("/api/auth/me")).status()).toBe(401);
  await page.goto(link);
  await page
    .getByLabel("New password", { exact: true })
    .fill("A new password for the browser test");
  await page
    .getByLabel("Repeat password", { exact: true })
    .fill("A new password for the browser test");
  await page.getByRole("button", { name: "Save password" }).click();
  await expect(
    page.getByText(
      "The link is invalid, already used, or expired. Request a new link.",
    ),
  ).toBeVisible();
  await login(
    page,
    "p7reset@example.test",
    "A new password for the browser test",
  );
  await expect(
    page.getByRole("heading", { name: "My attendance", exact: true }),
  ).toBeVisible();
  await logout(page);
});

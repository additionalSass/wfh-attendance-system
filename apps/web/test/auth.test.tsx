import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { employee, mockApi, renderRoutes } from "./helpers";
import { passwordValid, takeResetToken } from "../src/auth/pages";
import { clearPrivateRequests } from "../src/api/client";
afterEach(() => {
  clearPrivateRequests();
  vi.unstubAllGlobals();
});
const denied = () =>
  Response.json({ message: "Unauthorized" }, { status: 401 });
describe("account lifecycle", () => {
  it("restores a session before showing private content and blocks HR routes for an employee", async () => {
    let finish!: (v: unknown) => void;
    mockApi((path) =>
      path === "auth/me"
        ? new Promise((resolve) => {
            finish = resolve;
          })
        : undefined,
    );
    renderRoutes("/hr/employees");
    expect(screen.queryByText("Employee directory")).not.toBeInTheDocument();
    finish(employee);
    expect(await screen.findByText("Access restricted")).toBeInTheDocument();
    expect(screen.queryByText("Create employee")).not.toBeInTheDocument();
  });
  it("reports invalid credentials, then signs in and lands in the employee workspace", async () => {
    let accepts = false;
    mockApi((path) =>
      path === "auth/me"
        ? denied()
        : path === "auth/login"
          ? accepts
            ? employee
            : denied()
          : path === "attendance/current"
            ? { asOf: "2026-12-06T00:00:00Z", shifts: [] }
            : { items: [], nextAfterId: null },
    );
    renderRoutes("/login");
    await userEvent.type(
      await screen.findByLabelText("Work email"),
      employee.email,
    );
    await userEvent.type(
      screen.getByLabelText("Password"),
      "a long sample password",
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Sign in", exact: true }),
    );
    expect(
      await screen.findByText(
        "Incorrect email or password, or the account is inactive.",
      ),
    ).toBeInTheDocument();
    accepts = true;
    await userEvent.click(
      screen.getByRole("button", { name: "Sign in", exact: true }),
    );
    expect(
      await screen.findByText("No current shift assigned"),
    ).toBeInTheDocument();
  });
  it("accepts reset requests without disclosing account existence", async () => {
    const requests = mockApi((path) =>
      path === "auth/me"
        ? denied()
        : path === "auth/password-reset/request"
          ? new Response(null, { status: 202 })
          : undefined,
    );
    renderRoutes("/forgot-password");
    await userEvent.type(
      await screen.findByLabelText("Work email"),
      "unknown@example.com",
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Email me a link" }),
    );
    expect(await screen.findByText("Request accepted")).toBeInTheDocument();
    expect(screen.getByText(/If an active account exists/)).toBeInTheDocument();
    expect(
      requests.mock.calls.filter(([url]) =>
        url.endsWith("password-reset/request"),
      ),
    ).toHaveLength(1);
  });
  it.each([false, true])(
    "handles a reset confirmation (valid=%s)",
    async (valid) => {
      mockApi((path) =>
        path === "auth/me"
          ? denied()
          : path === "auth/password-reset/confirm"
            ? new Response(
                valid
                  ? null
                  : JSON.stringify({
                      message: "Invalid or expired reset token",
                    }),
                { status: valid ? 204 : 400 },
              )
            : undefined,
      );
      renderRoutes("/reset-password", "x".repeat(43));
      await userEvent.type(
        await screen.findByLabelText("New password"),
        "a long valid passphrase",
      );
      await userEvent.type(
        screen.getByLabelText("Repeat password"),
        "a long valid passphrase",
      );
      await userEvent.click(
        screen.getByRole("button", { name: "Save password" }),
      );
      expect(
        await screen.findByText(
          valid
            ? "Password saved"
            : "The link is invalid, already used, or expired. Request a new link.",
        ),
      ).toBeInTheDocument();
    },
  );
  it("consumes same-document reset links again after a completed reset", async () => {
    let confirmations = 0;
    mockApi((path) =>
      path === "auth/me"
        ? denied()
        : path === "auth/password-reset/confirm"
          ? new Response(
              ++confirmations === 1
                ? null
                : JSON.stringify({ message: "Invalid or expired reset token" }),
              { status: confirmations === 1 ? 204 : 400 },
            )
          : undefined,
    );
    renderRoutes("/reset-password", "x".repeat(43));
    await userEvent.type(
      await screen.findByLabelText("New password"),
      "a long valid passphrase",
    );
    await userEvent.type(
      screen.getByLabelText("Repeat password"),
      "a long valid passphrase",
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Save password" }),
    );
    await screen.findByText("Password saved");
    window.history.replaceState(
      null,
      "",
      "/reset-password#token=" + "x".repeat(43),
    );
    fireEvent(window, new HashChangeEvent("hashchange"));
    expect(await screen.findByLabelText("New password")).toBeInTheDocument();
    expect(window.location.hash).toBe("");
    await userEvent.type(
      screen.getByLabelText("New password"),
      "a long valid passphrase",
    );
    await userEvent.type(
      screen.getByLabelText("Repeat password"),
      "a long valid passphrase",
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Save password" }),
    );
    expect(
      await screen.findByText(
        "The link is invalid, already used, or expired. Request a new link.",
      ),
    ).toBeInTheDocument();
    window.history.replaceState(null, "", "/");
  });
  it("shows a missing-token recovery action and removes fragments without persistent storage", () => {
    window.history.replaceState(
      null,
      "",
      "/reset-password#token=" + "a".repeat(43),
    );
    expect(takeResetToken()).toBe("a".repeat(43));
    expect(window.location.hash).toBe("");
    expect(takeResetToken()).toBe("");
    expect(window.location.href).not.toContain("token=");
    window.history.replaceState(null, "", "/");
  });
  it("uses Unicode code points for password minimum and UTF-16 units for maximum", () => {
    expect(passwordValid("🙂".repeat(14))).toBe(false);
    expect(passwordValid("🙂".repeat(15))).toBe(true);
    expect(passwordValid("🙂".repeat(65))).toBe(false);
  });
  it("does not claim logout on network failure; successful logout clears private caches", async () => {
    let offline = true;
    mockApi((path) => {
      if (path === "auth/me") return employee;
      if (path === "auth/logout") {
        if (offline) throw new TypeError("offline");
        return new Response(null, { status: 204 });
      }
      return { items: [], nextAfterId: null };
    });
    const { client } = renderRoutes("/profile");
    await screen.findByRole("heading", { name: "My profile" });
    client.setQueryData(["secret-employee"], "private");
    await userEvent.click(
      screen.getByRole("button", { name: "Sign out", exact: true }),
    );
    await userEvent.click(
      screen.getByRole("button", { name: /Yes, sign out/ }),
    );
    expect(
      await screen.findByText(/Sign-out could not be confirmed/),
    ).toBeInTheDocument();
    expect(client.getQueryData(["secret-employee"])).toBe("private");
    offline = false;
    await userEvent.click(
      await screen.findByRole("button", { name: /Yes, sign out/ }),
    );
    expect(
      await screen.findByRole("heading", { name: "Sign in to your workspace" }),
    ).toBeInTheDocument();
    expect(client.getQueryData(["secret-employee"])).toBeUndefined();
  });
  it("expires private content on 401 but preserves it on permission-denied 403", async () => {
    let code = 403;
    mockApi((path) =>
      path === "auth/me"
        ? employee
        : Response.json({ message: "Refused" }, { status: code }),
    );
    renderRoutes("/employee");
    expect(
      (await screen.findAllByText(/Access denied/)).length,
    ).toBeGreaterThan(0);
    expect(screen.getByText("Alex Sample")).toBeInTheDocument();
    code = 401;
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() =>
      expect(
        screen.getByRole("heading", { name: "Sign in to your workspace" }),
      ).toBeInTheDocument(),
    );
    expect(screen.queryByText("Alex Sample")).not.toBeInTheDocument();
  });
});

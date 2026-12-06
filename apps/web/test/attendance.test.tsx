import { PendingSubmission } from "../src/features/attendance/AttendanceAction";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ConfigProvider } from "antd";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { employee, evidence, mockApi, renderRoutes, shift } from "./helpers";
import {
  PunchProvider,
  usePunch,
} from "../src/features/attendance/PunchProvider";
import { ProtectedPhotoViewer } from "../src/features/hr/ProtectedPhotoViewer";
import { EvidenceReviewPanel } from "../src/features/hr/EvidenceReviewPanel";
import {
  AttendanceTimeline,
  ShiftSummary,
} from "../src/features/attendance/components";
import { clearPrivateRequests } from "../src/api/client";
import { duration } from "../src/shared/format";
afterEach(() => {
  clearPrivateRequests();
  vi.unstubAllGlobals();
});
function wrap(children: React.ReactNode) {
  return render(
    <ConfigProvider>
      <QueryClientProvider
        client={
          new QueryClient({
            defaultOptions: {
              queries: { retry: false },
              mutations: { retry: false },
            },
          })
        }
      >
        <MemoryRouter>{children}</MemoryRouter>
      </QueryClientProvider>
    </ConfigProvider>,
  );
}
function PunchProbe() {
  const punch = usePunch();
  return (
    <>
      <button
        onClick={() => {
          void punch.submit(
            "check-in",
            new Blob(["photo"], { type: "image/jpeg" }),
            shift,
            "CAMERA",
          );
        }}
      >
        Submit
      </button>
      <button onClick={() => void punch.retry()}>Retry</button>
      <p>{punch.receipt?.submittedAt}</p>
      <p>{punch.pending ? "PENDING" : "CLEAR"}</p>
      <p>{punch.reconciliation}</p>
      <p>{punch.error}</p>
    </>
  );
}
describe("attendance integration and domain components", () => {
  it("preserves the exact payload and key for uncertain retry and only then shows the server time", async () => {
    vi.stubGlobal("isSecureContext", false);
    let attempts = 0;
    const fetcher = mockApi((path) => {
      if (path.startsWith("attendance/check-in")) {
        if (++attempts === 1) throw new TypeError("lost response");
        return {
          eventId: 10,
          sessionId: 5,
          eventType: "CHECK_IN",
          submittedAt: "2026-12-06T01:00:00.123456Z",
        };
      }
      if (path === "attendance/current")
        return { asOf: "2026-12-06T01:00:00Z", shifts: [{ ...shift, id: 5 }] };
      return { ...shift, id: 5, events: [evidence] };
    });
    wrap(
      <PunchProvider>
        <PunchProbe />
      </PunchProvider>,
    );
    await userEvent.click(screen.getByText("Submit"));
    await screen.findByText("PENDING");
    await screen.findByText(/The server has a record for this action/);
    expect(
      screen.queryByText("2026-12-06T01:00:00.123456Z"),
    ).not.toBeInTheDocument();
    await userEvent.click(screen.getByText("Retry"));
    await screen.findByText("2026-12-06T01:00:00.123456Z");
    const calls = fetcher.mock.calls.filter(([url]) =>
      url.includes("check-in?"),
    );
    expect(calls).toHaveLength(2);
    expect(calls[0][0]).toBe(calls[1][0]);
    expect(calls[0][1].body).toBe(calls[1][1].body);
    expect(calls[0][1].headers).toEqual(calls[1][1].headers);
    expect(calls[0][0]).toContain("source=CAMERA");
  });
  it("disables identical retry until server reconciliation has finished", async () => {
    vi.stubGlobal("isSecureContext", false);
    let release!: (value: unknown) => void;
    mockApi((path) => {
      if (path.startsWith("attendance/check-in"))
        throw new TypeError("lost response");
      return new Promise((resolve) => {
        release = resolve;
      });
    });
    wrap(
      <PunchProvider>
        <PunchProbe />
        <PendingSubmission />
      </PunchProvider>,
    );
    await userEvent.click(screen.getByText("Submit"));
    expect(
      await screen.findByRole("button", { name: /Retry identical submission/ }),
    ).toBeDisabled();
    await act(async () => release({ shifts: [] }));
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /Retry identical submission/ }),
      ).toBeEnabled(),
    );
  });
  it("prevents repeated submission during location/photo work", async () => {
    vi.stubGlobal("isSecureContext", false);
    let done!: (result: unknown) => void;
    const fetcher = mockApi(
      () =>
        new Promise((resolve) => {
          done = resolve;
        }),
    );
    wrap(
      <PunchProvider>
        <PunchProbe />
      </PunchProvider>,
    );
    const button = screen.getByText("Submit");
    fireEvent.click(button);
    fireEvent.click(button);
    fireEvent.click(button);
    await waitFor(() => expect(fetcher).toHaveBeenCalledOnce());
    await act(async () =>
      done({
        eventId: 10,
        sessionId: 5,
        eventType: "CHECK_IN",
        submittedAt: "2026-12-06T01:00:00Z",
      }),
    );
  });
  it("technical no-face rejection requires another capture and does not claim acceptance", async () => {
    vi.stubGlobal("isSecureContext", false);
    mockApi(() =>
      Response.json(
        { code: "NO_FACE_DETECTED", message: "No face" },
        { status: 400 },
      ),
    );
    wrap(
      <PunchProvider>
        <PunchProbe />
      </PunchProvider>,
    );
    await userEvent.click(screen.getByText("Submit"));
    expect(await screen.findByText(/No face was detected/)).toBeInTheDocument();
    expect(screen.getByText("CLEAR")).toBeInTheDocument();
    expect(screen.queryByText("PENDING")).not.toBeInTheDocument();
  });
  it("presents overnight dates, historical WIT and precise elapsed interval without payroll claims", () => {
    wrap(
      <>
        <ShiftSummary
          shift={{
            ...shift,
            checkedInAt: "2026-12-05T13:00:00Z",
            checkedOutAt: "2026-12-06T01:05:00Z",
          }}
        />
        <AttendanceTimeline
          shift={{
            ...shift,
            checkedInAt: "2026-12-05T13:00:00Z",
            checkedOutAt: "2026-12-06T01:05:00Z",
            elapsedMicroseconds: "43500123456",
          }}
        />
      </>,
    );
    expect(screen.getAllByText(/WIT/).length).toBeGreaterThan(1);
    expect(
      screen.getByText("12 hours 5 minutes 0 seconds"),
    ).toBeInTheDocument();
    expect(duration(null)).toBe("Not paired");
  });
  it("filters and paginates through the API without inventing counts", async () => {
    const fetcher = mockApi((path) =>
      path === "auth/me"
        ? { ...employee, role: "HR_ADMIN" }
        : path === "departments"
          ? [{ id: 1, code: "HR", name: "People" }]
          : {
              items: [{ ...shift, id: 5, status: "COMPLETED", employee }],
              nextAfterId: path.includes("afterId=5") ? null : 5,
            },
    );
    renderRoutes("/hr/attendance?status=COMPLETED");
    await screen.findByText("Alex Sample");
    await userEvent.click(
      await screen.findByRole("button", { name: "Next", exact: true }),
    );
    await waitFor(() =>
      expect(
        fetcher.mock.calls.some(([url]) => url.includes("afterId=5")),
      ).toBe(true),
    );
    expect(
      screen.getByText(/Page 2 · 1 records on this page/),
    ).toBeInTheDocument();
    expect(
      fetcher.mock.calls
        .filter(([url]) => url.includes("hr/attendance?"))
        .every(([url]) => url.includes("status=COMPLETED")),
    ).toBe(true);
  });
});
describe("HR evidence privacy and immutable review", () => {
  it("fetches a protected photo on demand and releases its temporary URL when closed", async () => {
    const fetcher = mockApi(
      () =>
        new Response(new Blob(["jpeg"], { type: "image/jpeg" }), {
          headers: { "Content-Type": "image/jpeg" },
        }),
    );
    wrap(<ProtectedPhotoViewer eventId={10} />);
    expect(fetcher).not.toHaveBeenCalled();
    await userEvent.click(
      screen.getByRole("button", { name: "View protected photo" }),
    );
    await screen.findByAltText("Protected attendance evidence for event 10");
    expect(fetcher.mock.calls[0][1]).toMatchObject({
      credentials: "same-origin",
      cache: "no-store",
    });
    await userEvent.click(screen.getByRole("button", { name: "Close photo" }));
    await waitFor(() =>
      expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:preview"),
    );
  });
  it.each([
    [410, "EVIDENCE_EXPIRED", "Photo retention has ended."],
    [
      503,
      "EVIDENCE_UNREADABLE",
      "The photo cannot be decrypted or verified. Contact the system operator.",
    ],
  ])("handles protected photo error %s", async (status, code, message) => {
    mockApi(() =>
      Response.json(
        { code, message: "Unavailable" },
        { status: Number(status) },
      ),
    );
    wrap(<ProtectedPhotoViewer eventId={10} />);
    await userEvent.click(
      screen.getByRole("button", { name: "View protected photo" }),
    );
    expect(await screen.findByText(String(message))).toBeInTheDocument();
    expect(
      screen.queryByRole("img", { name: /Protected attendance/ }),
    ).not.toBeInTheDocument();
  });
  it.each(["APPROVED", "REJECTED"] as const)(
    "requires a reason and confirmation for %s, then refreshes final history",
    async (decision) => {
      let final = false;
      const fetcher = mockApi((path, init) => {
        if (path.endsWith("/review")) {
          const input = JSON.parse(String(init.body));
          final = true;
          return {
            ...input,
            eventId: 10,
            reviewerEmployeeId: 2,
            decidedAt: "2026-12-06T01:00:00Z",
          };
        }
        return {
          items: final
            ? [
                {
                  decision,
                  eventId: 10,
                  reviewerEmployeeId: 2,
                  reason: "Review reason",
                  decidedAt: "2026-12-06T01:00:00Z",
                },
              ]
            : [],
        };
      });
      wrap(<EvidenceReviewPanel evidence={evidence} zone="Asia/Jayapura" />);
      expect(
        screen.getByRole("button", { name: "Review decision" }),
      ).toBeDisabled();
      if (decision === "REJECTED") {
        await userEvent.click(
          screen.getByLabelText("Decision", { exact: true }),
        );
        await userEvent.click(
          screen.getByRole("option", { name: "Reject", exact: true }),
        );
      }
      await userEvent.type(
        screen.getByLabelText(/Reason \(required/),
        "Review reason",
      );
      await userEvent.click(
        screen.getByRole("button", { name: "Review decision" }),
      );
      expect(
        fetcher.mock.calls.filter(([path]) => path.endsWith("/review")),
      ).toHaveLength(0);
      await userEvent.click(
        screen.getByRole("button", {
          name:
            decision === "APPROVED" ? "Confirm approval" : "Confirm rejection",
        }),
      );
      expect(
        await screen.findByText("Final review decision"),
      ).toBeInTheDocument();
      const calls = fetcher.mock.calls.filter(([path]) =>
        path.endsWith("/review"),
      );
      expect(calls).toHaveLength(1);
      expect(JSON.parse(String(calls[0][1].body))).toEqual({
        decision,
        reason: "Review reason",
      });
      expect(
        screen.queryByRole("button", { name: "Review decision" }),
      ).not.toBeInTheDocument();
    },
  );
  it("retries an uncertain review with the original decision, reason and key", async () => {
    let attempts = 0;
    const fetcher = mockApi((path, init) => {
      if (path.endsWith("/review")) {
        if (++attempts === 1) throw new TypeError("lost response");
        return {
          ...JSON.parse(String(init.body)),
          eventId: 10,
          reviewerEmployeeId: 2,
          decidedAt: "2026-12-06T01:00:00Z",
        };
      }
      return { items: [] };
    });
    wrap(<EvidenceReviewPanel evidence={evidence} zone="Asia/Jayapura" />);
    await userEvent.type(
      screen.getByLabelText(/Reason \(required/),
      "Frozen review reason",
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Review decision" }),
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Confirm approval" }),
    );
    const retryButtons = await screen.findAllByRole("button", {
      name: /Retry identical decision/,
    });
    await waitFor(() => expect(retryButtons.at(-1)).toBeEnabled());
    await userEvent.click(retryButtons.at(-1)!);
    await screen.findByText("Final review decision");
    const calls = fetcher.mock.calls.filter(([path]) =>
      path.endsWith("/review"),
    );
    expect(calls).toHaveLength(2);
    expect(calls[0][1].headers).toEqual(calls[1][1].headers);
    expect(calls[0][1].body).toEqual(calls[1][1].body);
  });
  it("never offers another decision for expired or final evidence", () => {
    mockApi(() => ({ items: [] }));
    wrap(
      <>
        <EvidenceReviewPanel
          evidence={{ ...evidence, expiresAt: "2020-01-01T00:00:00Z" }}
          zone="Asia/Jakarta"
        />
        <EvidenceReviewPanel
          evidence={{ ...evidence, id: 11, reviewStatus: "REJECTED" }}
          zone="Asia/Jakarta"
        />
      </>,
    );
    expect(
      screen.queryByRole("button", { name: "Review decision" }),
    ).not.toBeInTheDocument();
  });
});

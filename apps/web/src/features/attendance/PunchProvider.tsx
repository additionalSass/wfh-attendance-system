/* oxlint-disable react/only-export-components -- Domain components and their typed hooks share one module. */
import { createContext, useContext, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api, ApiError, errorText, uncertain } from "../../api/client";
import { preparePunch, sendPunch } from "../../attendance";
import type { PunchRequest } from "../../attendance";
import type {
  Evidence,
  Receipt,
  Shift,
  SessionDetail,
} from "../../api/contracts";
type Intent = { request: PunchRequest; shift: Shift; terminal?: boolean };
interface PunchState {
  pending: Intent | null;
  busy: boolean;
  receipt: (Receipt & { workTimezone: Shift["workTimezone"] }) | null;
  message: string;
  error: string;
  reconciliation: string;
  submit: (
    operation: "check-in" | "check-out",
    photo: Blob,
    shift: Shift,
    source: Evidence["source"],
  ) => Promise<boolean>;
  retry: () => Promise<boolean>;
  reconcile: () => Promise<void>;
  clearResolved: () => void;
}
const Context = createContext<PunchState | null>(null);
export function PunchProvider({ children }: { children: React.ReactNode }) {
  const query = useQueryClient();
  const [pending, setPending] = useState<Intent | null>(null);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const mounted = useRef(true);
  const [receipt, setReceipt] = useState<PunchState["receipt"]>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [reconciliation, setReconciliation] = useState("");
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    if (!pending && !busy) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [pending, busy]);
  async function reconcile(intent = pending) {
    if (!intent) return;
    try {
      let id = intent.shift.id;
      if (!id) {
        const current = await api<{ shifts: Shift[] }>("attendance/current");
        id =
          current.shifts.find((s) => s.workDate === intent.shift.workDate)
            ?.id ?? null;
      }
      const detail = id
        ? await api<SessionDetail>(`attendance/sessions/${id}`)
        : null;
      const type = intent.request.path.startsWith("attendance/check-in?")
        ? "CHECK_IN"
        : "CHECK_OUT";
      if (mounted.current)
        setReconciliation(
          detail?.events.some((e) => e.eventType === type)
            ? "The server has a record for this action. Replay the identical request to recover its original receipt; do not create a new event."
            : "No matching record was found yet. The outcome remains uncertain; retry the identical request within 24 hours.",
        );
    } catch {
      if (mounted.current)
        setReconciliation(
          "Server status could not be checked. Keep this page open and check again when the service is available.",
        );
    }
    await query.invalidateQueries({ queryKey: ["attendance"] });
  }
  async function send(intent: Intent) {
    setError("");
    setMessage("The server is validating your photo and recording attendance…");
    setReconciliation("");
    try {
      const result = await sendPunch(intent.request);
      if (!mounted.current) return false;
      setReceipt({ ...result, workTimezone: intent.shift.workTimezone });
      setPending(null);
      setMessage("Attendance confirmed by the server.");
      await query.invalidateQueries({ queryKey: ["attendance"] });
      return true;
    } catch (e) {
      if (!mounted.current) return false;
      setMessage("");
      setError(errorText(e));
      if (uncertain(e)) {
        setPending(intent);
        await reconcile(intent);
      } else if (
        e instanceof ApiError &&
        ["RECEIPT_EXPIRED", "KEY_CONFLICT", "PUNCH_EXISTS"].includes(
          e.code ?? "",
        )
      ) {
        setPending({ ...intent, terminal: true });
        await reconcile(intent);
      } else {
        setPending(null);
        if (
          e instanceof ApiError &&
          ["SHIFT_CHANGED", "NO_OPEN_SHIFT"].includes(e.code ?? "")
        )
          await query.invalidateQueries({
            queryKey: ["attendance", "current"],
          });
      }
      return false;
    }
  }
  async function submit(
    operation: "check-in" | "check-out",
    photo: Blob,
    shift: Shift,
    source: Evidence["source"],
  ) {
    if (lock.current || pending) return false;
    lock.current = true;
    setBusy(true);
    setReceipt(null);
    setError("");
    try {
      setMessage("Requesting your location once for this attendance event…");
      const request = await preparePunch(
        operation,
        photo,
        {
          workDate: shift.workDate,
          sessionId: shift.id ?? undefined,
          workTimezone: shift.workTimezone,
        },
        source,
      );
      if (!mounted.current) return false;
      const intent = { request, shift };
      setPending(intent);
      return await send(intent);
    } catch (e) {
      if (mounted.current) setError(errorText(e));
      return false;
    } finally {
      lock.current = false;
      if (mounted.current) {
        setBusy(false);
        setMessage("");
      }
    }
  }
  async function retry() {
    if (lock.current || !pending || pending.terminal) return false;
    lock.current = true;
    setBusy(true);
    try {
      return await send(pending);
    } finally {
      lock.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  return (
    <Context.Provider
      value={{
        pending,
        busy,
        receipt,
        message,
        error,
        reconciliation,
        submit,
        retry,
        reconcile: () => reconcile(),
        clearResolved: () => {
          setPending(null);
          setError("");
          setReconciliation("");
        },
      }}
    >
      {children}
    </Context.Provider>
  );
}
export function usePunch() {
  const value = useContext(Context);
  if (!value) throw new Error("PunchProvider required");
  return value;
}

/* oxlint-disable react/only-export-components -- Domain components and their typed hooks share one module. */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Navigate, Outlet } from "react-router-dom";
import { Alert, Button, Result } from "antd";
import type { Employee } from "../api/contracts";
import {
  api,
  ApiError,
  clearPrivateRequests,
  json,
  sessionExpiredEvent,
} from "../api/client";
import { ErrorNotice, Loading } from "../shared/ui";
interface SessionContext {
  employee: Employee | null;
  loading: boolean;
  error: unknown;
  expired: boolean;
  restore: () => Promise<void>;
  invalidate: () => void;
  login: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
}
const Context = createContext<SessionContext | null>(null);
export function SessionProvider({ children }: { children: React.ReactNode }) {
  const query = useQueryClient();
  const [employee, setEmployee] = useState<Employee | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const [expired, setExpired] = useState(false);
  const version = useRef(0);
  const identity = useRef<Employee | null>(null);
  const channel = useRef<BroadcastChannel | null>(null);
  const clear = useCallback(() => {
    version.current++;
    clearPrivateRequests();
    void query.cancelQueries();
    query.clear();
    identity.current = null;
    setEmployee(null);
  }, [query]);
  const restore = useCallback(async () => {
    const revision = version.current;
    try {
      const person = await api<Employee>("auth/me");
      if (revision !== version.current) return;
      const previous = identity.current;
      if (
        previous &&
        (previous.id !== person.id || previous.role !== person.role)
      )
        clear();
      identity.current = person;
      setEmployee(person);
      setError(null);
    } catch (e) {
      if (revision !== version.current) return;
      if (e instanceof ApiError && e.status === 401) {
        if (identity.current) setExpired(true);
        clear();
        setError(null);
      } else setError(e);
    } finally {
      if (revision === version.current || !identity.current) setLoading(false);
    }
  }, [clear]);
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- Restore identity from the server on provider mount.
    void restore();
    const expiredSession = () => {
      setExpired(true);
      clear();
      setLoading(false);
    };
    const focus = () => {
      void restore();
    };
    window.addEventListener(sessionExpiredEvent, expiredSession);
    window.addEventListener("focus", focus);
    if (typeof BroadcastChannel !== "undefined") {
      channel.current = new BroadcastChannel("wfh-session");
      channel.current.onmessage = () => {
        clear();
        setLoading(true);
        void restore();
      };
    }
    return () => {
      window.removeEventListener(sessionExpiredEvent, expiredSession);
      window.removeEventListener("focus", focus);
      channel.current?.close();
    };
  }, [clear, restore]);
  async function login(email: string, password: string) {
    clear();
    const revision = version.current;
    const person = await json<Employee>("auth/login", { email, password });
    if (revision !== version.current) return;
    identity.current = person;
    setEmployee(person);
    setExpired(false);
    setError(null);
    setLoading(false);
    channel.current?.postMessage("changed");
  }
  async function logout() {
    await json("auth/logout", {}); // Never claim revocation if this request fails.
    clear();
    setError(null);
    setExpired(false);
    channel.current?.postMessage("changed");
  }
  return (
    <Context.Provider
      value={{
        employee,
        loading,
        error,
        expired,
        restore,
        invalidate: () => {
          clear();
          channel.current?.postMessage("changed");
        },
        login,
        logout,
      }}
    >
      {children}
    </Context.Provider>
  );
}
export function useSession() {
  const value = useContext(Context);
  if (!value) throw new Error("SessionProvider required");
  return value;
}
export function SessionBoundary({ hr = false }: { hr?: boolean }) {
  const session = useSession();
  if (session.loading) return <Loading />;
  if (session.error)
    return (
      <div className="boundary">
        <ErrorNotice
          error={session.error}
          retry={() => void session.restore()}
        />
      </div>
    );
  if (!session.employee) return <Navigate to="/login" replace />;
  if (hr && session.employee.role !== "HR_ADMIN")
    return (
      <Result
        status="403"
        title="Access restricted"
        subTitle="This page is available only to HR administrators."
        extra={<Button href="/employee">Go to My attendance</Button>}
      />
    );
  return <Outlet key={`${session.employee.id}:${session.employee.role}`} />;
}
export function SessionMessage() {
  const { expired } = useSession();
  return expired ? (
    <Alert
      type="warning"
      showIcon
      title="Your session has expired. Please sign in again."
    />
  ) : null;
}

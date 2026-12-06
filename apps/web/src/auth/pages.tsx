/* oxlint-disable react/only-export-components -- Domain components and their typed hooks share one module. */
import { useEffect, useState } from "react";
import { Alert, Button, Form, Input } from "antd";
import { Link, Navigate } from "react-router-dom";
import { ApiError, errorText, json } from "../api/client";
import { useSession, SessionMessage } from "./session";
export function takeResetToken() {
  const params = new URLSearchParams(window.location.hash.slice(1));
  const token = params.get("token") ?? "";
  if (window.location.hash)
    window.history.replaceState(
      null,
      "",
      window.location.pathname + window.location.search,
    );
  return /^[A-Za-z0-9_-]{43}$/u.test(token) ? token : "";
}
export function passwordValid(value: string) {
  return Array.from(value).length >= 15 && value.length <= 128;
}
function AuthFrame({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <main className="auth-layout">
      <aside className="auth-intro">
        <span className="brand-kicker">WORKSPACE • WFH</span>
        <h1>
          Present from home.
          <br />
          Connected at work.
        </h1>
        <p>
          Record attendance and manage employee information in one organized
          workspace.
        </p>
        <div className="auth-note">
          An attendance platform demonstration for Indonesian workplaces.
        </div>
      </aside>
      <section className="auth-form">
        <div className="auth-mark" aria-hidden="true">
          W
        </div>
        <h2>{title}</h2>
        {children}
      </section>
    </main>
  );
}
export function LoginPage() {
  const session = useSession();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (session.employee)
    return (
      <Navigate
        to={
          session.employee.role === "HR_ADMIN" ? "/hr/attendance" : "/employee"
        }
        replace
      />
    );
  return (
    <AuthFrame title="Sign in to your workspace">
      <p className="muted">Use the account prepared by HR.</p>
      <SessionMessage />
      <Form
        layout="vertical"
        onFinish={async ({
          email,
          password,
        }: {
          email: string;
          password: string;
        }) => {
          if (busy) return;
          setBusy(true);
          setError("");
          try {
            await session.login(email, password);
          } catch (e) {
            setError(
              e instanceof ApiError && e.status === 401
                ? "Incorrect email or password, or the account is inactive."
                : errorText(e),
            );
          } finally {
            setBusy(false);
          }
        }}
      >
        <Form.Item
          name="email"
          label="Work email"
          rules={[
            {
              required: true,
              type: "email",
              message: "Enter a valid email address.",
            },
          ]}
        >
          <Input autoComplete="username" type="email" maxLength={254} />
        </Form.Item>
        <Form.Item
          name="password"
          label="Password"
          rules={[{ required: true, message: "Enter your password." }]}
        >
          <Input.Password autoComplete="current-password" maxLength={128} />
        </Form.Item>
        {error && <Alert role="alert" type="error" title={error} showIcon />}
        <Button type="primary" htmlType="submit" block loading={busy}>
          Sign in
        </Button>
      </Form>
      <Link to="/forgot-password">
        Forgot your password or need to set one up?
      </Link>
    </AuthFrame>
  );
}
export function ForgotPasswordPage() {
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");
  return (
    <AuthFrame title="Set up or reset your password">
      <p className="muted">
        Enter your work email to request a password setup link.
      </p>
      {sent ? (
        <Alert
          type="success"
          showIcon
          title="Request accepted"
          description="If an active account exists and a new link can be issued, instructions will be sent to your email. Check your inbox and spam folder. Links last 30 minutes. Use an existing valid link before requesting another."
        />
      ) : (
        <Form
          layout="vertical"
          onFinish={async ({ email }: { email: string }) => {
            if (busy) return;
            setBusy(true);
            setError("");
            try {
              await json("auth/password-reset/request", { email });
              setSent(true);
            } catch (e) {
              setError(errorText(e));
            } finally {
              setBusy(false);
            }
          }}
        >
          <Form.Item
            name="email"
            label="Work email"
            rules={[
              {
                required: true,
                type: "email",
                message: "Enter a valid email address.",
              },
            ]}
          >
            <Input type="email" autoComplete="username" maxLength={254} />
          </Form.Item>
          {error && <Alert role="alert" type="error" title={error} showIcon />}
          <Button type="primary" htmlType="submit" block loading={busy}>
            Email me a link
          </Button>
        </Form>
      )}
      <Link to="/login">Back to sign in</Link>
    </AuthFrame>
  );
}
export function ResetPasswordPage({
  token: initialToken,
  onConsumed,
}: {
  token: string;
  onConsumed?: () => void;
}) {
  const session = useSession();
  useEffect(() => {
    onConsumed?.();
  }, [onConsumed]);
  const [token, setToken] = useState(initialToken);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    // An email link can navigate within the same document. Consume that fragment too.
    const consume = () => {
      if (!window.location.hash) return;
      const incoming = takeResetToken();
      setToken(incoming);
      setDone(false);
      setError("");
    };
    window.addEventListener("hashchange", consume);
    return () => window.removeEventListener("hashchange", consume);
  }, []);
  return (
    <AuthFrame title="Set a new password">
      {done ? (
        <Alert
          type="success"
          title="Password saved"
          description="All previous account sessions were revoked. Sign in with your new password."
          showIcon
        />
      ) : !token ? (
        <Alert
          type="warning"
          title="Invalid or missing link"
          description={
            <Link to="/forgot-password">Request a new email link</Link>
          }
          showIcon
        />
      ) : (
        <>
          <p className="muted">
            Use at least 15 Unicode characters and at most 128 UTF-16 units.
            Long passphrases are allowed.
          </p>
          <Form
            layout="vertical"
            onFinish={async ({ password }: { password: string }) => {
              if (busy) return;
              setBusy(true);
              setError("");
              try {
                await json("auth/password-reset/confirm", { token, password });
                setToken("");
                setDone(true);
                session.invalidate();
              } catch (e) {
                setError(
                  e instanceof ApiError && e.status === 400
                    ? "The link is invalid, already used, or expired. Request a new link."
                    : errorText(e),
                );
              } finally {
                setBusy(false);
              }
            }}
          >
            <Form.Item
              name="password"
              label="New password"
              rules={[
                {
                  validator: (_, value: string) =>
                    passwordValid(value ?? "")
                      ? Promise.resolve()
                      : Promise.reject(
                          new Error(
                            "Use at least 15 Unicode characters and at most 128 UTF-16 units.",
                          ),
                        ),
                },
              ]}
            >
              <Input.Password autoComplete="new-password" maxLength={128} />
            </Form.Item>
            <Form.Item
              name="confirm"
              label="Repeat password"
              dependencies={["password"]}
              rules={[
                ({ getFieldValue }) => ({
                  validator: (_, value: string) =>
                    value && value === getFieldValue("password")
                      ? Promise.resolve()
                      : Promise.reject(
                          new Error("The passwords do not match."),
                        ),
                }),
              ]}
            >
              <Input.Password autoComplete="new-password" maxLength={128} />
            </Form.Item>
            {error && (
              <Alert role="alert" type="error" title={error} showIcon />
            )}
            <Button type="primary" block htmlType="submit" loading={busy}>
              Save password
            </Button>
          </Form>
          <Link to="/forgot-password">Request a new link</Link>
        </>
      )}
      <Link to="/login">Back to sign in</Link>
    </AuthFrame>
  );
}

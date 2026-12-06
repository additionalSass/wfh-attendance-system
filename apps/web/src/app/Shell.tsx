import { useState } from "react";
import { Alert, Button, Layout, Modal, Tag } from "antd";
import { NavLink, Outlet, useNavigate } from "react-router-dom";
import { useSession } from "../auth/session";
import { errorText } from "../api/client";
import { zones } from "../shared/format";
export function Shell() {
  const { employee, logout } = useSession();
  const navigate = useNavigate();
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (!employee) return null;
  const hr = employee.role === "HR_ADMIN";
  return (
    <Layout className="app-shell">
      <a href="#main" className="skip-link">
        Skip navigation
      </a>
      <Layout.Header className="shell-header">
        <div className="brand">
          <span className="brand-symbol">W</span>
          <span>
            Workspace <small>WFH Attendance</small>
          </span>
        </div>
        <div className="header-person">
          <span>{employee.fullName}</span>
          <Tag>{hr ? "HR administrator" : "Employee"}</Tag>
          <Button onClick={() => setConfirm(true)}>Sign out</Button>
        </div>
      </Layout.Header>
      <Layout>
        <aside className="shell-sidebar">
          <div className="workspace-label">
            {hr ? "PEOPLE OPERATIONS" : "EMPLOYEE WORKSPACE"}
          </div>
          <nav aria-label="Main navigation">
            {hr && (
              <>
                <NavLink to="/hr/attendance">Attendance monitoring</NavLink>
                <NavLink to="/hr/employees">Employee directory</NavLink>
                <NavLink to="/hr/evidence">Evidence review</NavLink>
              </>
            )}
            <NavLink to="/employee" end>
              My attendance
            </NavLink>
            <NavLink to="/employee/history">My history</NavLink>
            <NavLink to="/profile">My profile</NavLink>
          </nav>
          <div className="sidebar-note">
            Profile timezone
            <br />
            <strong>{zones[employee.workTimezone]}</strong>
            <br />
            <span>{employee.workTimezone}</span>
          </div>
        </aside>
        <Layout.Content id="main" className="workspace" tabIndex={-1}>
          <Outlet key={`${employee.id}:${employee.role}`} />
        </Layout.Content>
      </Layout>
      <Modal
        title="Sign out of your workspace?"
        open={confirm}
        onCancel={() => !busy && setConfirm(false)}
        closable={!busy}
        mask={{ closable: !busy }}
        footer={
          <>
            <Button disabled={busy} onClick={() => setConfirm(false)}>
              Cancel
            </Button>
            <Button
              type="primary"
              loading={busy}
              onClick={async () => {
                if (busy) return;
                setBusy(true);
                setError("");
                try {
                  await logout();
                  navigate("/login", { replace: true });
                } catch (e) {
                  setError(
                    `Sign-out could not be confirmed. Your server session may still be active. ${errorText(e)}`,
                  );
                } finally {
                  setBusy(false);
                }
              }}
            >
              Yes, sign out
            </Button>
          </>
        }
      >
        <p>
          Photo previews and private application data will be cleared. Check any
          uncertain submissions in attendance history after signing in again.
        </p>
        {error && <Alert type="error" role="alert" title={error} showIcon />}
      </Modal>
    </Layout>
  );
}

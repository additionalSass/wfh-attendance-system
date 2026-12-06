import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Alert, Button, Card, Descriptions, Modal, Space, Tag } from "antd";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api, errorText, json } from "../../api/client";
import type { Department, Employee, EmployeeInput } from "../../api/contracts";
import { useSession } from "../../auth/session";
import { ErrorNotice, Loading, PageTitle } from "../../shared/ui";
import { instant } from "../../shared/format";
import { EmployeeForm } from "./EmployeeForm";
import { SchedulePanel } from "./SchedulePanel";
export function EmployeePage() {
  const { id } = useParams();
  const isNew = !id;
  const navigate = useNavigate();
  const query = useQueryClient();
  const session = useSession();
  const [editing, setEditing] = useState(isNew);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [emailChange, setEmailChange] = useState<EmployeeInput | null>(null);
  const [statusConfirm, setStatusConfirm] = useState(false);
  const employee = useQuery({
    queryKey: ["employees", Number(id)],
    queryFn: ({ signal }) => api<Employee>(`employees/${id}`, { signal }),
    enabled: !isNew,
  });
  const departments = useQuery({
    queryKey: ["departments"],
    queryFn: ({ signal }) => api<Department[]>("departments", { signal }),
  });
  if ((employee.isPending && !isNew) || departments.isPending)
    return <Loading />;
  if (employee.error || departments.error)
    return (
      <ErrorNotice
        error={employee.error ?? departments.error}
        retry={() => {
          void employee.refetch();
          void departments.refetch();
        }}
      />
    );
  const person = employee.data;
  async function save(values: EmployeeInput) {
    if (busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const saved = await json<Employee>(
        isNew ? "employees" : `employees/${id}`,
        values,
        isNew ? "POST" : "PATCH",
      );
      await query.invalidateQueries({ queryKey: ["employees"] });
      setEmailChange(null);
      setEditing(false);
      if (isNew) navigate(`/hr/employees/${saved.id}`, { replace: true });
      if (saved.id === session.employee?.id) await session.restore();
      setNotice(
        isNew
          ? "Employee account created. Send a setup link, then assign a shift."
          : "Employee changes saved.",
      );
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <PageTitle
        title={isNew ? "Create employee" : person!.fullName}
        subtitle={
          isNew
            ? "HR-authorized employee account creation."
            : `${person!.employeeNumber} · Employee ID ${person!.id}`
        }
        actions={<Link to="/hr/employees">Back to directory</Link>}
      />
      {error && <Alert type="error" role="alert" title={error} showIcon />}
      {notice && <Alert type="success" role="status" title={notice} showIcon />}
      <Card
        title="Master data"
        extra={
          person &&
          !editing && (
            <Button onClick={() => setEditing(true)}>Edit employee</Button>
          )
        }
      >
        {editing ? (
          <>
            <EmployeeForm
              employee={person}
              departments={departments.data ?? []}
              busy={busy}
              onSave={(v) => {
                if (person && v.email.trim().toLowerCase() !== person.email)
                  setEmailChange(v);
                else void save(v);
              }}
            />
            {!isNew && (
              <Button disabled={busy} onClick={() => setEditing(false)}>
                Cancel editing
              </Button>
            )}
          </>
        ) : (
          person && (
            <>
              <Descriptions
                column={{ xs: 1, sm: 2 }}
                items={[
                  {
                    key: "name",
                    label: "Full name",
                    children: person.fullName,
                  },
                  {
                    key: "number",
                    label: "Employee number",
                    children: person.employeeNumber,
                  },
                  { key: "email", label: "Work email", children: person.email },
                  {
                    key: "department",
                    label: "Department",
                    children:
                      departments.data?.find(
                        (d) => d.id === person.departmentId,
                      )?.name ?? `#${person.departmentId}`,
                  },
                  {
                    key: "timezone",
                    label: "Work timezone",
                    children: person.workTimezone,
                  },
                  {
                    key: "role",
                    label: "Role",
                    children:
                      person.role === "HR_ADMIN"
                        ? "HR administrator"
                        : "Employee",
                  },
                  {
                    key: "status",
                    label: "Account",
                    children: (
                      <Tag color={person.isActive ? "success" : "default"}>
                        {person.isActive ? "Active" : "Inactive"}
                      </Tag>
                    ),
                  },
                  {
                    key: "created",
                    label: "Created",
                    children: instant(person.createdAt, person.workTimezone),
                  },
                ]}
              />
              <Space wrap>
                <Button
                  danger={person.isActive}
                  disabled={person.id === session.employee?.id || busy}
                  onClick={() => setStatusConfirm(true)}
                >
                  {person.isActive ? "Deactivate account" : "Activate account"}
                </Button>
                <Button
                  loading={busy}
                  disabled={!person.isActive}
                  onClick={async () => {
                    setBusy(true);
                    setError("");
                    try {
                      await json("auth/password-reset/request", {
                        email: person.email,
                      });
                      setNotice(
                        "Setup/reset requested. If an eligible link can be issued, the mailbox owner will receive it. Existing links remain valid for 30 minutes.",
                      );
                    } catch (e) {
                      setError(errorText(e));
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  Send password setup/reset email
                </Button>
              </Space>
              <p className="help-note">
                Deactivation retains historical attendance. Role changes are not
                offered in this interface.
              </p>
            </>
          )
        )}
      </Card>
      {person && <SchedulePanel employee={person} />}
      <Modal
        title="Confirm email change"
        open={!!emailChange}
        onCancel={() => !busy && setEmailChange(null)}
        confirmLoading={busy}
        okText="Change email and revoke sessions"
        cancelText="Cancel"
        onOk={() => emailChange && void save(emailChange)}
      >
        <p>
          All sessions will be revoked and the existing password cleared. The
          new mailbox owner must set a password through email.
        </p>
        {error && <Alert type="error" title={error} />}
      </Modal>
      <Modal
        title={
          person?.isActive
            ? "Deactivate this account?"
            : "Activate this account?"
        }
        open={statusConfirm}
        onCancel={() => !busy && setStatusConfirm(false)}
        confirmLoading={busy}
        okText="Confirm account change"
        cancelText="Cancel"
        onOk={async () => {
          if (!person || busy) return;
          setBusy(true);
          setError("");
          try {
            await json(
              `employees/${person.id}`,
              { isActive: !person.isActive },
              "PATCH",
            );
            setStatusConfirm(false);
            setNotice("Account status updated; previous sessions revoked.");
            await query.invalidateQueries({ queryKey: ["employees"] });
          } catch (e) {
            setError(errorText(e));
          } finally {
            setBusy(false);
          }
        }}
      >
        <p>
          Existing sessions will be revoked. Original attendance records are
          retained.
        </p>
        {error && <Alert type="error" title={error} />}
      </Modal>
    </>
  );
}

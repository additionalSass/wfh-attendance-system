import { Alert, Button, Form, Input, Select } from "antd";
import type { Department, Employee, EmployeeInput } from "../../api/contracts";
import { zones } from "../../shared/format";
export function EmployeeForm({
  employee,
  departments,
  busy,
  onSave,
}: {
  employee?: Employee;
  departments: Department[];
  busy: boolean;
  onSave: (values: EmployeeInput) => void;
}) {
  const fields = employee
    ? {
        employeeNumber: employee.employeeNumber,
        fullName: employee.fullName,
        email: employee.email,
        departmentId: employee.departmentId,
        workTimezone: employee.workTimezone,
      }
    : { workTimezone: "Asia/Jakarta" };
  return (
    <Form<EmployeeInput>
      className="employee-form"
      layout="vertical"
      initialValues={fields}
      onFinish={onSave}
      disabled={busy}
    >
      <div className="form-grid">
        <Form.Item
          name="employeeNumber"
          label="Employee number"
          rules={[
            {
              required: true,
              pattern: /^[a-z0-9][a-z0-9._-]{0,31}$/iu,
              message:
                "Use 1–32 letters, digits, dots, underscores or hyphens, starting with a letter or digit.",
            },
          ]}
        >
          <Input maxLength={32} autoComplete="off" />
        </Form.Item>
        <Form.Item
          name="fullName"
          label="Full name"
          rules={[
            {
              required: true,
              whitespace: true,
              max: 150,
              message: "Enter a full name of up to 150 characters.",
            },
          ]}
        >
          <Input maxLength={150} autoComplete="name" />
        </Form.Item>
        <Form.Item
          name="email"
          label="Work email"
          rules={[
            {
              required: true,
              type: "email",
              max: 254,
              message: "Enter a valid work email.",
            },
          ]}
        >
          <Input type="email" maxLength={254} autoComplete="email" />
        </Form.Item>
        <Form.Item
          name="departmentId"
          label="Department"
          rules={[{ required: true, message: "Select a department." }]}
        >
          <Select
            virtual={false}
            options={departments.map((d) => ({
              value: d.id,
              label: `${d.name} (${d.code})`,
            }))}
          />
        </Form.Item>
        <Form.Item
          name="workTimezone"
          label="Work timezone"
          rules={[{ required: true, message: "Select a work timezone." }]}
        >
          <Select
            virtual={false}
            options={Object.entries(zones).map(([value, label]) => ({
              value,
              label: `${label} · ${value}`,
            }))}
          />
        </Form.Item>
      </div>
      <Alert
        type="info"
        showIcon
        title={
          employee ? "Account and schedule changes" : "New employee account"
        }
        description={
          employee
            ? "Changing email clears the existing password and revokes all sessions. The new mailbox owner must request a password setup link. A timezone change applies to new assignments; historical records and existing assignment timezones stay intact."
            : "New accounts have the Employee role. The mailbox owner sets a password using an emailed link. Assign a shift after creating the account."
        }
      />
      <Button type="primary" htmlType="submit" loading={busy}>
        {employee ? "Save employee changes" : "Create employee"}
      </Button>
    </Form>
  );
}

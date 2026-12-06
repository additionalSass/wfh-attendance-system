import { Card, Descriptions } from "antd";
import { Link } from "react-router-dom";
import { useSession } from "./session";
import { PageTitle } from "../shared/ui";
import { zones } from "../shared/format";
export function ProfilePage() {
  const { employee } = useSession();
  if (!employee) return null;
  return (
    <>
      <PageTitle title="My profile" subtitle="Your account is managed by HR." />
      <Card>
        <Descriptions
          column={{ xs: 1, sm: 2 }}
          items={[
            { key: "name", label: "Full name", children: employee.fullName },
            {
              key: "number",
              label: "Employee number",
              children: employee.employeeNumber,
            },
            { key: "email", label: "Work email", children: employee.email },
            {
              key: "department",
              label: "Department ID",
              children: employee.departmentId,
            },
            {
              key: "role",
              label: "Role",
              children:
                employee.role === "HR_ADMIN" ? "HR administrator" : "Employee",
            },
            {
              key: "zone",
              label: "Profile timezone",
              children: `${zones[employee.workTimezone]} · ${employee.workTimezone}`,
            },
          ]}
        />
        <Link to="/forgot-password">Request a password reset by email</Link>
        <p className="help-note">
          Assigned shifts and historical attendance use their own saved
          timezones. Contact HR to update employee details.
        </p>
      </Card>
    </>
  );
}

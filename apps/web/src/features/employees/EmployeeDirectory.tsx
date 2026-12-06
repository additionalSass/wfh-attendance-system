import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button, Card, InputNumber, Space, Table, Tag } from "antd";
import { Link, useNavigate } from "react-router-dom";
import { api } from "../../api/client";
import type { Employee, Department, Page } from "../../api/contracts";
import {
  CursorPager,
  ErrorNotice,
  NoData,
  PageTitle,
  useCursor,
} from "../../shared/ui";
import { zones } from "../../shared/format";
export function EmployeeDirectory() {
  const cursor = useCursor();
  const navigate = useNavigate();
  const [lookup, setLookup] = useState<number | null>(null);
  const list = useQuery({
    queryKey: ["employees", "list", cursor.afterId],
    queryFn: ({ signal }) =>
      api<Page<Employee>>(
        `employees?${cursor.afterId ? `afterId=${cursor.afterId}&` : ""}limit=25`,
        {
          signal,
        },
      ),
  });
  const departments = useQuery({
    queryKey: ["departments"],
    queryFn: ({ signal }) => api<Department[]>("departments", { signal }),
  });
  return (
    <>
      <PageTitle
        title="Employee directory"
        subtitle="Employee master data, account status and work schedules."
        actions={
          <Link className="primary-link" to="/hr/employees/new">
            Create employee
          </Link>
        }
      />
      <Card>
        <div className="list-toolbar">
          <Space>
            <label htmlFor="employee-lookup">Open employee ID</label>
            <InputNumber
              id="employee-lookup"
              min={1}
              max={4294967295}
              precision={0}
              value={lookup}
              onChange={setLookup}
            />
            <Button
              disabled={!lookup}
              onClick={() => navigate(`/hr/employees/${lookup}`)}
            >
              Open
            </Button>
          </Space>
          <Button onClick={() => void list.refetch()}>Refresh</Button>
        </div>
        <p className="muted">
          Ascending employee ID · 25 per page · Includes inactive accounts.
          Directory search is not available.
        </p>
        {list.error && (
          <ErrorNotice error={list.error} retry={() => void list.refetch()} />
        )}
        {departments.error && (
          <ErrorNotice
            error={departments.error}
            retry={() => void departments.refetch()}
          />
        )}
        <Table<Employee>
          rowKey="id"
          size="small"
          pagination={false}
          loading={list.isFetching}
          dataSource={list.data?.items ?? []}
          scroll={{ x: 800 }}
          locale={{ emptyText: <NoData text="No employees on this page." /> }}
          columns={[
            {
              title: "Employee",
              render: (_, e) => (
                <>
                  <Link to={`/hr/employees/${e.id}`}>{e.fullName}</Link>
                  <p className="muted">
                    {e.employeeNumber} · ID {e.id}
                  </p>
                </>
              ),
            },
            { title: "Email", dataIndex: "email" },
            {
              title: "Department",
              dataIndex: "departmentId",
              render: (id) =>
                departments.data?.find((d) => d.id === id)?.name ?? `#${id}`,
            },
            {
              title: "Timezone",
              dataIndex: "workTimezone",
              render: (v: Employee["workTimezone"]) => zones[v],
            },
            {
              title: "Role",
              dataIndex: "role",
              render: (v) =>
                v === "HR_ADMIN" ? "HR administrator" : "Employee",
            },
            {
              title: "Account",
              dataIndex: "isActive",
              render: (v) => (
                <Tag color={v ? "success" : "default"}>
                  {v ? "Active" : "Inactive"}
                </Tag>
              ),
            },
          ]}
        />
        {list.data && (
          <CursorPager
            count={list.data.items.length}
            nextId={list.data.nextAfterId}
            cursor={cursor}
            busy={list.isFetching}
          />
        )}
      </Card>
    </>
  );
}

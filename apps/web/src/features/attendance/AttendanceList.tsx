import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button, Card, Table } from "antd";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import { api } from "../../api/client";
import type { Department, Page, Shift } from "../../api/contracts";
import { AttendanceFilterBar, filterKeys } from "./AttendanceFilterBar";
import type { AttendanceFilters } from "./AttendanceFilterBar";
import {
  CursorPager,
  ErrorNotice,
  NoData,
  PageTitle,
  StatusTag,
  useCursor,
} from "../../shared/ui";
import { duration, instant, workDate, zones } from "../../shared/format";
import { useHrFilters } from "../hr/FilterContext";
export function AttendanceList({ hr = false }: { hr?: boolean }) {
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const cursor = useCursor();
  const privateFilters = useHrFilters();
  const [ownNumber] = useState("");
  const number = hr ? privateFilters.employeeNumber : ownNumber;
  const filters: AttendanceFilters = Object.fromEntries(
    filterKeys.flatMap((k) => (params.get(k) ? [[k, params.get(k)!]] : [])),
  );
  if (number) filters.employeeNumber = number;
  const queryParams = new URLSearchParams({
    ...filters,
    afterId: String(cursor.afterId),
    limit: "25",
  });
  const path = hr ? "hr/attendance" : "attendance/history";
  const list = useQuery({
    queryKey: ["attendance", path, queryParams.toString()],
    queryFn: ({ signal }) =>
      api<Page<Shift>>(`${path}?${queryParams}`, { signal }),
  });
  const departments = useQuery({
    queryKey: ["departments"],
    queryFn: ({ signal }) => api<Department[]>("departments", { signal }),
    enabled: hr,
  });
  const columns = [
    ...(hr
      ? [
          {
            title: "Employee",
            key: "employee",
            render: (_: unknown, s: Shift) => (
              <>
                <strong>
                  {s.employee?.fullName ?? `Employee #${s.employeeId}`}
                </strong>
                <div className="muted">
                  {s.employee?.employeeNumber ??
                    "Directory reference unavailable"}
                </div>
              </>
            ),
          },
        ]
      : []),
    {
      title: "Work date",
      key: "date",
      render: (_: unknown, s: Shift) => (
        <Link
          to={hr ? `/hr/attendance/${s.id}` : `/employee/history/${s.id}`}
          state={{ returnTo: location.pathname + location.search }}
        >
          {workDate(s.workDate)}
        </Link>
      ),
    },
    {
      title: "Zone",
      key: "zone",
      render: (_: unknown, s: Shift) => zones[s.workTimezone],
    },
    {
      title: "Clock in",
      key: "in",
      render: (_: unknown, s: Shift) => instant(s.checkedInAt, s.workTimezone),
    },
    {
      title: "Clock out",
      key: "out",
      render: (_: unknown, s: Shift) => instant(s.checkedOutAt, s.workTimezone),
    },
    {
      title: "Pairing",
      dataIndex: "status",
      render: (v: string) => <StatusTag value={v} />,
    },
    {
      title: "Punctuality",
      dataIndex: "punctuality",
      render: (v: string) => <StatusTag value={v} />,
    },
    {
      title: "Elapsed interval",
      dataIndex: "elapsedMicroseconds",
      render: duration,
    },
  ];
  return (
    <>
      <PageTitle
        title={hr ? "Attendance monitoring" : "My attendance history"}
        subtitle={
          hr
            ? "Read-only attendance facts. Evidence decisions are recorded separately."
            : "Your recorded sessions, including overnight shifts."
        }
        actions={<Button onClick={() => void list.refetch()}>Refresh</Button>}
      />
      <Card className="report-card">
        <AttendanceFilterBar
          key={JSON.stringify(filters)}
          hr={hr}
          departments={departments.data}
          filters={filters}
          onApply={(value) => {
            if (hr)
              privateFilters.setEmployeeNumber(value.employeeNumber ?? "");
            setParams(
              new URLSearchParams(
                Object.fromEntries(
                  filterKeys.flatMap((k) => (value[k] ? [[k, value[k]!]] : [])),
                ),
              ),
            );
          }}
        />
        {hr && departments.error && (
          <ErrorNotice
            error={departments.error}
            retry={() => void departments.refetch()}
          />
        )}
        <div className="list-caption">
          <h2>Attendance records</h2>
          <span>Ascending record ID · 25 per page</span>
        </div>
        {list.error && (
          <ErrorNotice error={list.error} retry={() => void list.refetch()} />
        )}
        <Table<Shift>
          rowKey={(s) => String(s.id)}
          columns={columns}
          dataSource={list.data?.items ?? []}
          pagination={false}
          size="small"
          loading={list.isFetching}
          scroll={{ x: 1000 }}
          locale={{
            emptyText: (
              <NoData text="No recorded attendance matches these filters." />
            ),
          }}
        />
        {list.data && (
          <CursorPager
            count={list.data.items.length}
            nextId={list.data.nextAfterId}
            cursor={cursor}
            busy={list.isFetching}
          />
        )}
        <p className="help-note">
          Only recorded sessions appear. This report does not classify absences
          or calculate payroll hours. Manual review filters match evidence
          within a session.
        </p>
      </Card>
    </>
  );
}

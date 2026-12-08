import { useQuery } from "@tanstack/react-query";
import { Alert, Button, Card, Space } from "antd";
import { Link } from "react-router-dom";
import { api } from "../../api/client";
import type { Shift, Page } from "../../api/contracts";
import { ErrorNotice, Loading, PageTitle } from "../../shared/ui";
import { instant } from "../../shared/format";
import { AttendanceAction, PunchFeedback } from "./AttendanceAction";
import { ShiftSummary, AttendanceTimeline } from "./components";
export function EmployeeAttendance() {
  const current = useQuery({
    queryKey: ["attendance", "current"],
    queryFn: ({ signal }) =>
      api<{ asOf: string; shifts: Shift[] }>("attendance/current", { signal }),
  });
  const incomplete = useQuery({
    queryKey: ["attendance", "incomplete"],
    queryFn: ({ signal }) =>
      api<Page<Shift>>("attendance/history?status=CHECKED_IN&limit=50", {
        signal,
      }),
  });
  return (
    <>
      <PageTitle
        title="My attendance"
        subtitle="Record your arrival and departure with a photograph. If your WFH location changes, ask HR to update your work timezone before clocking in."
        actions={
          <Button
            onClick={() => {
              void current.refetch();
              void incomplete.refetch();
            }}
          >
            Refresh
          </Button>
        }
      />
      <PunchFeedback />
      {current.isPending ? (
        <Loading />
      ) : current.error ? (
        <ErrorNotice
          error={current.error}
          retry={() => void current.refetch()}
        />
      ) : (
        <>
          <p className="muted">
            Last checked with server: {instant(current.data.asOf)}
          </p>
          {!current.data.shifts.length && (
            <Alert
              type="info"
              title="No current shift assigned"
              description="Contact HR to arrange a work schedule. Older open sessions can still be checked out from your history."
              showIcon
            />
          )}
          <div className="shift-grid">
            {current.data.shifts.map((shift) => (
              <Card key={shift.workDate}>
                <ShiftSummary shift={shift} />
                <AttendanceAction
                  shift={shift}
                  checkInClosed={
                    shift.status === "NOT_CHECKED_IN" &&
                    Date.parse(current.data.asOf) >=
                      Date.parse(shift.plannedEndUtc)
                  }
                />
                <AttendanceTimeline shift={shift} />
                {shift.id && (
                  <Link to={`/employee/history/${shift.id}`}>
                    View evidence status
                  </Link>
                )}
              </Card>
            ))}
          </div>
        </>
      )}
      {incomplete.error && (
        <ErrorNotice
          error={incomplete.error}
          retry={() => void incomplete.refetch()}
        />
      )}
      {incomplete.data &&
        incomplete.data.items.filter(
          (s) => !current.data?.shifts.some((v) => v.id === s.id),
        ).length > 0 && (
          <Card title="Earlier sessions awaiting clock-out">
            <p>These sessions keep their original work date and timezone.</p>
            {incomplete.data.items
              .filter((s) => !current.data?.shifts.some((v) => v.id === s.id))
              .map((shift) => (
                <div className="older-session" key={shift.id}>
                  <ShiftSummary shift={shift} />
                  <Space wrap>
                    <Link to={`/employee/history/${shift.id}`}>
                      Open session and clock out
                    </Link>
                  </Space>
                </div>
              ))}
            {incomplete.data.nextAfterId && (
              <Link to="/employee/history?status=CHECKED_IN">
                View more open sessions
              </Link>
            )}
          </Card>
        )}
      <NoDataFooter />
    </>
  );
}
function NoDataFooter() {
  return (
    <p className="help-note">
      Camera photos are checked for face presence. This does not establish
      identity, liveness, physical presence or continuous work.
    </p>
  );
}

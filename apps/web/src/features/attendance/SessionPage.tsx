import { useNow } from "../../shared/useNow";
import { useQuery } from "@tanstack/react-query";
import { Button, Card, Descriptions, Space } from "antd";
import { Link, useLocation, useParams } from "react-router-dom";
import { api } from "../../api/client";
import type { Department, Employee, SessionDetail } from "../../api/contracts";
import { ErrorNotice, Loading, PageTitle, StatusTag } from "../../shared/ui";
import { ShiftSummary, AttendanceTimeline } from "./components";
import { AttendanceAction, PunchFeedback } from "./AttendanceAction";
import { EvidenceReviewPanel } from "../hr/EvidenceReviewPanel";
import { instant } from "../../shared/format";
export function SessionPage({ hr = false }: { hr?: boolean }) {
  const now = useNow();
  const { id } = useParams();
  const location = useLocation();
  const path = hr ? "hr/attendance" : "attendance";
  const session = useQuery({
    queryKey: ["attendance", path, "session", id],
    queryFn: ({ signal }) =>
      api<SessionDetail>(`${path}/sessions/${id}`, { signal }),
  });
  const person = useQuery({
    queryKey: ["employees", session.data?.employeeId],
    queryFn: ({ signal }) =>
      api<Employee>(`employees/${session.data!.employeeId}`, { signal }),
    enabled: hr && !!session.data,
  });
  const departments = useQuery({
    queryKey: ["departments"],
    queryFn: ({ signal }) => api<Department[]>("departments", { signal }),
    enabled: hr,
  });
  if (session.isPending) return <Loading />;
  if (session.error)
    return (
      <ErrorNotice error={session.error} retry={() => void session.refetch()} />
    );
  const s = session.data;
  const fallback = hr ? "/hr/attendance" : "/employee/history";
  const from =
    typeof location.state?.returnTo === "string" &&
    location.state.returnTo.startsWith(fallback)
      ? location.state.returnTo
      : fallback;
  return (
    <>
      <PageTitle
        title={`Attendance session #${s.id}`}
        subtitle="Original events, schedule snapshots and evidence status."
        actions={
          <Space>
            <Link to={from}>Back to records</Link>
            <Button onClick={() => void session.refetch()}>Refresh</Button>
          </Space>
        }
      />
      <Card>
        <ShiftSummary shift={s} />
        {hr && (
          <>
            <Descriptions
              column={{ xs: 1, sm: 2 }}
              size="small"
              items={[
                {
                  key: "person",
                  label: "Employee (current directory)",
                  children: person.data
                    ? `${person.data.fullName} · ${person.data.employeeNumber}`
                    : `Employee #${s.employeeId}`,
                },
                {
                  key: "department",
                  label: "Historical department",
                  children: `${departments.data?.find((d) => d.id === s.departmentId)?.name ?? "Department"} (#${s.departmentId})`,
                },
              ]}
            />
            {person.error && (
              <ErrorNotice
                error={person.error}
                retry={() => void person.refetch()}
              />
            )}
          </>
        )}
        <AttendanceTimeline shift={s} />
        {!hr && (
          <>
            <PunchFeedback />
            {s.status === "CHECKED_IN" && <AttendanceAction shift={s} />}
          </>
        )}
      </Card>
      <Card title="Photographic evidence">
        {s.events.map((e) =>
          hr ? (
            <EvidenceReviewPanel
              key={e.id}
              evidence={e}
              zone={s.workTimezone}
            />
          ) : (
            <section className="evidence-panel" key={e.id}>
              <h3>
                {e.eventType === "CHECK_IN" ? "Clock in" : "Clock out"} · Event
                #{e.id}
              </h3>
              <Space wrap>
                <StatusTag value={e.reviewStatus} />
                <StatusTag value={e.validationState} kind="validation" />
              </Space>
              <p>
                Source: {e.source === "MANUAL" ? "Manual upload" : "Camera"} ·{" "}
                {instant(e.submittedAt, s.workTimezone)}
              </p>
              <p>
                Photo:{" "}
                {e.storageState === "PURGED" || Date.parse(e.expiresAt) <= now
                  ? "Retention ended"
                  : "Stored"}{" "}
                · Retention ends: {instant(e.expiresAt, s.workTimezone)}
              </p>
              {e.reason && (
                <p>
                  HR decision: {e.reason} ·{" "}
                  {instant(e.decidedAt, s.workTimezone)} · Reviewer #
                  {e.reviewerEmployeeId}
                </p>
              )}
              <p className="muted">
                Original UTC event time: <code>{e.submittedAt}</code>. Photo
                content is restricted to HR.
              </p>
            </section>
          ),
        )}
      </Card>
    </>
  );
}

import { Alert, Descriptions, Space, Timeline } from "antd";
import { Link } from "react-router-dom";
import type { Receipt, Shift } from "../../api/contracts";
import { instant, duration, workDate, zones } from "../../shared/format";
import { locationText } from "../../location-display";
import { StatusTag } from "../../shared/ui";
export function ShiftSummary({ shift }: { shift: Shift }) {
  return (
    <div className="shift-summary">
      <div>
        <span className="eyebrow">WORK DATE · {zones[shift.workTimezone]}</span>
        <h2>{workDate(shift.workDate)}</h2>
        <p>
          {instant(shift.plannedStartUtc, shift.workTimezone)} →{" "}
          {instant(shift.plannedEndUtc, shift.workTimezone)}
        </p>
      </div>
      <Space wrap>
        <StatusTag value={shift.status} />
        <StatusTag value={shift.punctuality} />
      </Space>
      <p className="muted">
        Policy #{shift.policyVersionId} · Assignment #{shift.assignmentId} ·
        Grace: {shift.graceMinutes} minutes
      </p>
    </div>
  );
}
export function AttendanceTimeline({ shift }: { shift: Shift }) {
  return (
    <>
      <Timeline
        items={[
          {
            title: "Clock in",
            content: (
              <>
                <strong>
                  {instant(shift.checkedInAt, shift.workTimezone)}
                </strong>
                <p>{locationText(shift.checkedInLocation)}</p>
              </>
            ),
          },
          {
            title: "Clock out",
            content: (
              <>
                <strong>
                  {instant(shift.checkedOutAt, shift.workTimezone)}
                </strong>
                <p>{locationText(shift.checkedOutLocation)}</p>
              </>
            ),
          },
        ]}
      />
      <Descriptions
        size="small"
        column={1}
        items={[
          {
            key: "elapsed",
            label: "Elapsed interval",
            children: duration(shift.elapsedMicroseconds),
          },
        ]}
      />
      <p className="muted">
        Elapsed time between paired events. Breaks and continuous work are not
        verified.
      </p>
    </>
  );
}
export function AttendanceReceipt({
  receipt,
}: {
  receipt: Receipt & { workTimezone: Shift["workTimezone"] };
}) {
  return (
    <Alert
      type="success"
      showIcon
      title={
        receipt.eventType === "CHECK_IN"
          ? "Clock-in confirmed"
          : "Clock-out confirmed"
      }
      description={
        <>
          <p>{instant(receipt.submittedAt, receipt.workTimezone)}</p>
          <p>
            Server event #{receipt.eventId} · Session #{receipt.sessionId}
          </p>
          <Link to={`/employee/history/${receipt.sessionId}`}>
            View saved attendance and evidence status
          </Link>
        </>
      }
    />
  );
}

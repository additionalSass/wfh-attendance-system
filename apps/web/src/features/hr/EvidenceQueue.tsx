import { useQuery } from "@tanstack/react-query";
import { Button, Card, Table } from "antd";
import { Link } from "react-router-dom";
import { api } from "../../api/client";
import type { Evidence, Page } from "../../api/contracts";
import {
  CursorPager,
  ErrorNotice,
  NoData,
  PageTitle,
  StatusTag,
  useCursor,
} from "../../shared/ui";
import { instant } from "../../shared/format";
import { locationText } from "../../location-display";
export function EvidenceQueue() {
  const cursor = useCursor();
  const queue = useQuery({
    queryKey: ["attendance", "pending", cursor.afterId],
    queryFn: ({ signal }) =>
      api<Page<Evidence>>(
        `hr/attendance/evidence/pending?limit=25&afterId=${cursor.afterId}`,
        { signal },
      ),
  });
  return (
    <>
      <PageTitle
        title="Evidence review"
        subtitle="Available manual photographs awaiting a final HR decision."
        actions={<Button onClick={() => void queue.refetch()}>Refresh</Button>}
      />
      <Card>
        {queue.error && (
          <ErrorNotice error={queue.error} retry={() => void queue.refetch()} />
        )}
        <Table<Evidence>
          size="small"
          rowKey="id"
          pagination={false}
          loading={queue.isFetching}
          dataSource={queue.data?.items ?? []}
          scroll={{ x: 850 }}
          locale={{
            emptyText: (
              <NoData text="No available manual evidence is awaiting review." />
            ),
          }}
          columns={[
            {
              title: "Employee",
              render: (_, e) => (
                <>
                  <strong>
                    {e.employee?.fullName ?? `Employee #${e.employeeId}`}
                  </strong>
                  <p className="muted">{e.employee?.employeeNumber}</p>
                </>
              ),
            },
            {
              title: "Event",
              render: (_, e) => (
                <Link to={`/hr/attendance/${e.sessionId}`}>
                  {e.eventType === "CHECK_IN" ? "Clock in" : "Clock out"} · #
                  {e.id}
                </Link>
              ),
            },
            {
              title: "Submitted (WIB)",
              dataIndex: "submittedAt",
              render: (v) => instant(v),
            },
            {
              title: "Recorded location",
              dataIndex: "location",
              render: locationText,
            },
            {
              title: "Review",
              dataIndex: "reviewStatus",
              render: (v) => <StatusTag value={v} />,
            },
          ]}
        />
        {queue.data && (
          <CursorPager
            count={queue.data.items.length}
            nextId={queue.data.nextAfterId}
            cursor={cursor}
            busy={queue.isFetching}
          />
        )}
        <p className="help-note">
          Open a session to view its saved timezone, inspect the protected photo
          and record a final decision. Expired or unavailable photos are
          excluded from this queue.
        </p>
      </Card>
    </>
  );
}

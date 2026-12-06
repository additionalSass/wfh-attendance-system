/* oxlint-disable react/only-export-components -- Domain components and their typed hooks share one module. */
import { Alert, Button, Empty, Space, Spin, Tag } from "antd";
import { useSearchParams } from "react-router-dom";
import { errorText } from "../api/client";
const labels: Record<string, [string, string]> = {
  NOT_CHECKED_IN: ["Not clocked in", "default"],
  CHECKED_IN: ["Awaiting clock-out", "processing"],
  COMPLETED: ["Paired", "success"],
  ON_TIME: ["On time", "success"],
  LATE: ["Late", "warning"],
  PENDING: ["Pending review", "warning"],
  APPROVED: ["Approved", "success"],
  REJECTED: ["Rejected", "error"],
  PASSED: ["Photo check passed", "success"],
  FAILED: ["Photo check failed", "error"],
  STORED: ["Stored", "default"],
  PURGED: ["Photo purged under retention", "default"],
  STAGED: ["Processing", "processing"],
};
export function StatusTag({
  value,
  kind,
}: {
  value: string | null;
  kind?: "validation";
}) {
  if (!value) return <span>—</span>;
  const [text, color] =
    kind === "validation" && value === "PENDING"
      ? ["Photo check pending", "warning"]
      : (labels[value] ?? [value, "default"]);
  return <Tag color={color}>{text}</Tag>;
}
export function PageTitle({
  title,
  subtitle,
  actions,
}: {
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
}) {
  return (
    <div className="page-title">
      <div>
        <h1>{title}</h1>
        {subtitle && <p className="muted">{subtitle}</p>}
      </div>
      {actions && <div className="title-actions">{actions}</div>}
    </div>
  );
}
export function Loading() {
  return (
    <div className="loading" role="status">
      <Spin />
      <span>Loading…</span>
    </div>
  );
}
export function ErrorNotice({
  error,
  retry,
}: {
  error: unknown;
  retry?: () => void;
}) {
  return (
    <Alert
      type="error"
      showIcon
      title="Request unsuccessful"
      description={errorText(error)}
      action={retry && <Button onClick={retry}>Try again</Button>}
    />
  );
}
export function NoData({ text = "No data to display." }: { text?: string }) {
  return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={text} />;
}
// Cursor history lives in the URL, carries no total, and never implies random page access.
export function useCursor() {
  const [params, setParams] = useSearchParams();
  const parsed = (params.get("cursor") ?? "")
    .split(",")
    .filter((v) => /^[1-9]\d{0,9}$/u.test(v))
    .map(Number);
  const change = (values: number[]) => {
    const p = new URLSearchParams(params);
    if (values.length) p.set("cursor", values.join(","));
    else p.delete("cursor");
    setParams(p);
  };
  return {
    afterId: parsed.at(-1) ?? 0,
    index: parsed.length + 1,
    next: (id: number) => change([...parsed, id]),
    previous: () => change(parsed.slice(0, -1)),
  };
}
export function CursorPager({
  count,
  nextId,
  cursor,
  busy,
}: {
  count: number;
  nextId: number | null;
  cursor: ReturnType<typeof useCursor>;
  busy?: boolean;
}) {
  return (
    <div className="pager">
      <span aria-live="polite">
        Page {cursor.index} · {count} records on this page
      </span>
      <Space>
        <Button disabled={busy || cursor.index === 1} onClick={cursor.previous}>
          Previous
        </Button>
        <Button
          disabled={busy || nextId === null}
          onClick={() => nextId !== null && cursor.next(nextId)}
        >
          Next
        </Button>
      </Space>
    </div>
  );
}

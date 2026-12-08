import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Alert,
  Button,
  Card,
  Form,
  Input,
  InputNumber,
  Modal,
  Select,
  Space,
  Table,
} from "antd";
import { api, errorText, json } from "../../api/client";
import type { Assignment, Employee, Page, Policy } from "../../api/contracts";
import { ErrorNotice } from "../../shared/ui";
import { zones } from "../../shared/format";
import { AssignmentTimezones } from "./AssignmentTimezones";
export function SchedulePanel({ employee }: { employee: Employee }) {
  const base = `hr/attendance/employees/${employee.id}/assignments`;
  const [assignmentAfter, setAssignmentAfter] = useState<number[]>([]);
  const [policyAfter, setPolicyAfter] = useState<number[]>([]);
  const assignments = useQuery({
    queryKey: [
      "attendance",
      "assignments",
      employee.id,
      assignmentAfter.at(-1),
    ],
    queryFn: ({ signal }) =>
      api<Page<Assignment>>(
        `${base}?limit=25&afterId=${assignmentAfter.at(-1) ?? 0}`,
        { signal },
      ),
  });
  const policies = useQuery({
    queryKey: ["attendance", "policies", policyAfter.at(-1)],
    queryFn: ({ signal }) =>
      api<Page<Policy>>(
        `hr/attendance/policies?limit=25&afterId=${policyAfter.at(-1) ?? 0}`,
        { signal },
      ),
  });
  const [publishOpen, setPublishOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [close, setClose] = useState<Assignment | null>(null);
  const [until, setUntil] = useState("");
  const [assignmentForm] = Form.useForm();
  const [policyForm] = Form.useForm();
  async function write(path: string, body: unknown, after: () => void) {
    if (busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await json(path, body);
      after();
      setNotice("Schedule change accepted by the server.");
      await assignments.refetch();
      await policies.refetch();
    } catch (e) {
      setError(
        errorText(e) +
          " If the response was lost, inspect the list before submitting again.",
      );
    } finally {
      setBusy(false);
    }
  }
  const policyColumns = [
    {
      title: "Policy",
      render: (_: unknown, p: Policy) => `${p.code} · v${p.version} · #${p.id}`,
    },
    {
      title: "Local hours",
      render: (_: unknown, p: Policy) =>
        `${p.localStart}–${p.localEnd}${p.endDayOffset ? " (+1 day)" : ""}`,
    },
    { title: "Grace (min)", dataIndex: "graceMinutes" },
  ];
  return (
    <Card title="Work schedules" role="region" aria-label="Work schedules">
      <p>
        Assignments start with the employee’s profile timezone. Use Work
        timezones to schedule a different WFH timezone. Start dates are
        inclusive and end dates are exclusive. Recorded attendance keeps its
        original schedule.
      </p>
      {error && <Alert type="error" role="alert" title={error} showIcon />}
      {notice && <Alert type="success" role="status" title={notice} showIcon />}
      {assignments.error && (
        <ErrorNotice
          error={assignments.error}
          retry={() => void assignments.refetch()}
        />
      )}
      <Table<Assignment>
        size="small"
        rowKey="id"
        dataSource={assignments.data?.items}
        pagination={false}
        loading={assignments.isFetching}
        scroll={{ x: 760 }}
        columns={[
          {
            title: "Assignment / policy",
            render: (_, a) => `#${a.id} / #${a.policyVersionId}`,
          },
          { title: "From", dataIndex: "effectiveFrom" },
          {
            title: "Until (exclusive)",
            dataIndex: "effectiveUntil",
            render: (v) => v ?? "Open-ended",
          },
          { title: "Base timezone", render: (_, a) => zones[a.workTimezone] },
          {
            title: "Local hours",
            render: (_, a) =>
              `${a.localStart}–${a.localEnd}${a.endDayOffset ? " (+1 day)" : ""}`,
          },
          {
            title: "Action",
            render: (_, a) => (
              <Space wrap>
                <AssignmentTimezones
                  assignment={a}
                  path={`${base}/${a.id}/timezones`}
                  active={employee.isActive}
                />
                <Button
                  size="small"
                  onClick={() => {
                    setError("");
                    setClose(a);
                    setUntil("");
                  }}
                >
                  Shorten assignment
                </Button>
              </Space>
            ),
          },
        ]}
      />
      <LocalPager
        history={assignmentAfter}
        setHistory={setAssignmentAfter}
        next={assignments.data?.nextAfterId ?? null}
        busy={assignments.isFetching}
      />
      <h3>Assign a policy</h3>
      <Form
        form={assignmentForm}
        layout="vertical"
        onFinish={(v: {
          policyVersionId: number;
          effectiveFrom: string;
          effectiveUntil?: string;
        }) =>
          void write(
            base,
            { ...v, effectiveUntil: v.effectiveUntil || null },
            () => assignmentForm.resetFields(),
          )
        }
        disabled={busy || !employee.isActive}
      >
        <div className="form-grid">
          <Form.Item
            name="policyVersionId"
            label="Policy version (from page below)"
            rules={[{ required: true, message: "Select a policy version." }]}
          >
            <Select
              virtual={false}
              options={policies.data?.items.map((p) => ({
                value: p.id,
                label: `${p.code} v${p.version} · ${p.localStart}–${p.localEnd}${p.endDayOffset ? " (+1 day)" : ""}`,
              }))}
            />
          </Form.Item>
          <Form.Item
            name="effectiveFrom"
            label="Effective from"
            rules={[{ required: true, message: "Select a start date." }]}
          >
            <Input type="date" />
          </Form.Item>
          <Form.Item
            name="effectiveUntil"
            label="Effective until (optional, exclusive)"
            dependencies={["effectiveFrom"]}
            rules={[
              ({ getFieldValue }) => ({
                validator: (_, v) =>
                  !v ||
                  !getFieldValue("effectiveFrom") ||
                  v > getFieldValue("effectiveFrom")
                    ? Promise.resolve()
                    : Promise.reject(
                        new Error("End must be later than start."),
                      ),
              }),
            ]}
          >
            <Input type="date" />
          </Form.Item>
        </div>
        <Button type="primary" htmlType="submit" loading={busy}>
          Assign schedule
        </Button>
      </Form>
      <div className="section-heading">
        <h3>Policy versions</h3>
        <Button
          onClick={() => {
            setError("");
            setPublishOpen(true);
          }}
        >
          Publish policy version
        </Button>
      </div>
      {policies.error && (
        <ErrorNotice
          error={policies.error}
          retry={() => void policies.refetch()}
        />
      )}
      <Table<Policy>
        rowKey="id"
        size="small"
        dataSource={policies.data?.items}
        columns={policyColumns}
        pagination={false}
        loading={policies.isFetching}
        scroll={{ x: 500 }}
      />
      <LocalPager
        history={policyAfter}
        setHistory={setPolicyAfter}
        next={policies.data?.nextAfterId ?? null}
        busy={policies.isFetching}
      />
      <Modal
        title="Publish an immutable policy version"
        open={publishOpen}
        onCancel={() => !busy && setPublishOpen(false)}
        footer={null}
        destroyOnHidden
      >
        <Form
          form={policyForm}
          layout="vertical"
          initialValues={{
            code: "NORMAL",
            version: 1,
            localStart: "08:00:00",
            localEnd: "17:00:00",
            endDayOffset: 0,
            graceMinutes: 0,
          }}
          onFinish={(v: Omit<Policy, "id">) =>
            void write("hr/attendance/policies", v, () => {
              setPublishOpen(false);
              policyForm.resetFields();
            })
          }
          disabled={busy}
        >
          <Form.Item
            name="code"
            label="Policy code"
            rules={[
              {
                required: true,
                pattern: /^[A-Z0-9_-]{1,32}$/u,
                message:
                  "Use 1–32 uppercase letters, digits, hyphens or underscores.",
              },
            ]}
          >
            <Input maxLength={32} />
          </Form.Item>
          <Form.Item
            name="version"
            label="Version"
            rules={[{ required: true, message: "Enter a version." }]}
          >
            <InputNumber min={1} max={65535} precision={0} />
          </Form.Item>
          <Form.Item
            name="localStart"
            label="Start (HH:mm:ss)"
            rules={[
              {
                required: true,
                pattern: /^(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/u,
                message: "Use HH:mm:ss.",
              },
            ]}
          >
            <Input />
          </Form.Item>
          <Form.Item
            name="localEnd"
            label="End (HH:mm:ss)"
            rules={[
              {
                required: true,
                pattern: /^(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/u,
                message: "Use HH:mm:ss.",
              },
            ]}
          >
            <Input />
          </Form.Item>
          <Form.Item
            name="endDayOffset"
            label="End day"
            rules={[{ required: true, message: "Select an end day." }]}
          >
            <Select
              virtual={false}
              options={[
                { value: 0, label: "Same day" },
                { value: 1, label: "Next day" },
              ]}
            />
          </Form.Item>
          <Form.Item
            name="graceMinutes"
            label="Grace minutes"
            rules={[{ required: true, message: "Enter grace minutes." }]}
          >
            <InputNumber min={0} max={65535} precision={0} />
          </Form.Item>
          <p>Use next day when the end time is at or before the start time.</p>
          {error && <Alert role="alert" type="error" title={error} />}
          <Button htmlType="submit" type="primary" loading={busy}>
            Publish policy
          </Button>
        </Form>
      </Modal>
      <Modal
        title={`Shorten assignment #${close?.id}`}
        open={!!close}
        onCancel={() => !busy && setClose(null)}
        confirmLoading={busy}
        okText="Confirm future end date"
        cancelText="Cancel"
        okButtonProps={{ disabled: !until }}
        onOk={() =>
          close &&
          void write(
            `${base}/${close.id}/close`,
            { effectiveUntil: until },
            () => setClose(null),
          )
        }
      >
        <p>
          Only a future local date that does not exclude recorded sessions is
          accepted by the server.
        </p>
        <label htmlFor="close-assignment">Exclusive end date</label>
        <Input
          id="close-assignment"
          type="date"
          value={until}
          onChange={(e) => setUntil(e.target.value)}
        />
        {error && <Alert role="alert" type="error" title={error} />}
      </Modal>
    </Card>
  );
}
function LocalPager({
  history,
  setHistory,
  next,
  busy,
}: {
  history: number[];
  setHistory: (value: number[]) => void;
  next: number | null;
  busy: boolean;
}) {
  return (
    <div className="pager">
      <span>Page {history.length + 1} · Ascending ID</span>
      <Space>
        <Button
          disabled={!history.length || busy}
          onClick={() => setHistory(history.slice(0, -1))}
        >
          Previous
        </Button>
        <Button
          disabled={next === null || busy}
          onClick={() => next !== null && setHistory([...history, next])}
        >
          Next
        </Button>
      </Space>
    </div>
  );
}

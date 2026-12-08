import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Alert, Button, Form, Input, Modal, Select, Space, Table } from "antd";
import { api, errorText, json } from "../../api/client";
import type {
  Assignment,
  AssignmentTimezone,
  Page,
  Zone,
} from "../../api/contracts";
import { zones } from "../../shared/format";
import { CursorPager, ErrorNotice } from "../../shared/ui";

export function AssignmentTimezones({
  assignment,
  path,
  active,
}: {
  assignment: Assignment;
  path: string;
  active: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [history, setHistory] = useState<number[]>([]);
  const [ending, setEnding] = useState<AssignmentTimezone | null>(null);
  const [endDate, setEndDate] = useState("");
  const [form] = Form.useForm();
  const query = useQueryClient();
  const key = ["attendance", "assignment-timezones", assignment.id];
  const afterId = history.at(-1) ?? 0;
  const periods = useQuery({
    queryKey: [...key, afterId],
    queryFn: ({ signal }) =>
      api<Page<AssignmentTimezone>>(`${path}?limit=25&afterId=${afterId}`, {
        signal,
      }),
    enabled: open,
  });
  async function save(url: string, body: unknown, onSuccess: () => void) {
    if (busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await json(url, body);
      onSuccess();
      setHistory([]);
      setNotice("Work timezone schedule updated.");
    } catch (e) {
      setError(errorText(e));
    } finally {
      await query.invalidateQueries({ queryKey: key });
      setBusy(false);
    }
  }
  return (
    <>
      <Button
        size="small"
        onClick={() => {
          setOpen(true);
          setHistory([]);
        }}
      >
        Work timezones
      </Button>
      <Modal
        title={`Work timezones · Assignment #${assignment.id}`}
        open={open}
        destroyOnHidden
        width={720}
        footer={null}
        closable={!busy}
        onCancel={() => {
          if (busy) return;
          setOpen(false);
          setError("");
          setNotice("");
          setEnding(null);
        }}
      >
        <p>
          Base timezone: {zones[assignment.workTimezone]}. Add a dated period
          when the employee works in a different timezone. The base applies
          again after the exclusive end date.
        </p>
        {periods.error && (
          <ErrorNotice
            error={periods.error}
            retry={() => void periods.refetch()}
          />
        )}
        <Table<AssignmentTimezone>
          size="small"
          rowKey="id"
          pagination={false}
          loading={periods.isFetching}
          dataSource={periods.data?.items}
          scroll={{ x: 545 }}
          columns={[
            { title: "Timezone", render: (_, p) => zones[p.workTimezone] },
            { title: "From", dataIndex: "effectiveFrom" },
            {
              title: "Until (exclusive)",
              render: (_, p) => p.effectiveUntil ?? "Open-ended",
            },
            {
              title: "Action",
              render: (_, p) => (
                <Button
                  size="small"
                  disabled={busy}
                  onClick={() => {
                    setError("");
                    setNotice("");
                    setEndDate("");
                    setEnding(p);
                  }}
                >
                  End or cancel period
                </Button>
              ),
            },
          ]}
        />
        {periods.data && (
          <CursorPager
            count={periods.data.items.length}
            nextId={periods.data.nextAfterId}
            busy={busy || periods.isFetching}
            cursor={{
              afterId,
              index: history.length + 1,
              next: (id) => setHistory([...history, id]),
              previous: () => setHistory(history.slice(0, -1)),
            }}
          />
        )}
        {error && <Alert role="alert" type="error" showIcon title={error} />}
        {notice && (
          <Alert role="status" type="success" showIcon title={notice} />
        )}
        {ending ? (
          <Form
            layout="vertical"
            disabled={busy}
            onFinish={() =>
              void save(
                `${path}/${ending.id}/close`,
                { effectiveUntil: endDate },
                () => setEnding(null),
              )
            }
          >
            <p>
              Choose the first date to return to the base timezone. Choose{" "}
              {ending.effectiveFrom} to cancel the entire period.
            </p>
            <Form.Item
              label="New exclusive end date"
              htmlFor={`timezone-period-end-${assignment.id}`}
            >
              <Input
                id={`timezone-period-end-${assignment.id}`}
                required
                type="date"
                min={ending.effectiveFrom}
                max={ending.effectiveUntil ?? undefined}
                value={endDate}
                onChange={(event) => setEndDate(event.target.value)}
              />
            </Form.Item>
            <Space>
              <Button
                onClick={() => {
                  setEnding(null);
                  setError("");
                }}
              >
                Back
              </Button>
              <Button
                htmlType="submit"
                type="primary"
                disabled={!endDate}
                loading={busy}
              >
                Save end date
              </Button>
            </Space>
          </Form>
        ) : (
          <Form
            name={`assignment-timezone-${assignment.id}`}
            form={form}
            preserve={false}
            layout="vertical"
            disabled={busy || !active}
            onFinish={(value: {
              workTimezone: Zone;
              effectiveFrom: string;
              effectiveUntil?: string;
            }) =>
              void save(
                path,
                { ...value, effectiveUntil: value.effectiveUntil || null },
                () => form.resetFields(),
              )
            }
          >
            <div className="form-grid">
              <Form.Item
                name="workTimezone"
                label="WFH timezone"
                rules={[
                  {
                    required: true,
                    message: "Select the timezone at the work location.",
                  },
                ]}
              >
                <Select
                  virtual={false}
                  options={Object.entries(zones).map(([value, label]) => ({
                    value,
                    label: `${label} (${value})`,
                  }))}
                />
              </Form.Item>
              <Form.Item
                name="effectiveFrom"
                label="First work date"
                rules={[
                  { required: true, message: "Select the first work date." },
                ]}
              >
                <Input
                  type="date"
                  min={assignment.effectiveFrom}
                  max={assignment.effectiveUntil ?? undefined}
                />
              </Form.Item>
              <Form.Item
                name="effectiveUntil"
                label="Exclusive end date"
                dependencies={["effectiveFrom"]}
                rules={[
                  {
                    required: !!assignment.effectiveUntil,
                    message: "An end date is required for this assignment.",
                  },
                  ({ getFieldValue }) => ({
                    validator: (_, value) =>
                      !value ||
                      !getFieldValue("effectiveFrom") ||
                      value > getFieldValue("effectiveFrom")
                        ? Promise.resolve()
                        : Promise.reject(
                            new Error("End must be later than start."),
                          ),
                  }),
                ]}
              >
                <Input
                  type="date"
                  max={assignment.effectiveUntil ?? undefined}
                />
              </Form.Item>
            </div>
            <Button htmlType="submit" type="primary" loading={busy}>
              Add timezone period
            </Button>
          </Form>
        )}
      </Modal>
    </>
  );
}

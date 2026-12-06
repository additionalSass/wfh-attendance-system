/* oxlint-disable react/only-export-components -- Domain components and their typed hooks share one module. */
import { Button, Form, Input, Select, Space } from "antd";
import type { Department } from "../../api/contracts";
export type AttendanceFilters = {
  from?: string;
  through?: string;
  status?: string;
  punctuality?: string;
  source?: string;
  reviewStatus?: string;
  departmentId?: string;
  employeeNumber?: string;
};
export const filterKeys = [
  "from",
  "through",
  "status",
  "punctuality",
  "source",
  "reviewStatus",
  "departmentId",
] as const;
const choices = (values: [string, string][]) =>
  values.map(([value, label]) => ({ value, label }));
export function AttendanceFilterBar({
  filters,
  onApply,
  departments,
  hr,
}: {
  filters: AttendanceFilters;
  onApply: (filters: AttendanceFilters) => void;
  departments?: Department[];
  hr?: boolean;
}) {
  const [form] = Form.useForm();
  return (
    <Form
      className="filter-bar"
      form={form}
      layout="vertical"
      initialValues={filters}
      onFinish={(value: AttendanceFilters) =>
        onApply(Object.fromEntries(Object.entries(value).filter(([, v]) => v)))
      }
    >
      <div className="filter-fields">
        <Form.Item name="from" label="Work date from">
          <Input type="date" />
        </Form.Item>
        <Form.Item
          name="through"
          label="Work date through"
          dependencies={["from"]}
          rules={[
            ({ getFieldValue }) => ({
              validator: (_, v: string) =>
                !v || !getFieldValue("from") || v >= getFieldValue("from")
                  ? Promise.resolve()
                  : Promise.reject(
                      new Error("End date must follow the start date."),
                    ),
            }),
          ]}
        >
          <Input type="date" />
        </Form.Item>
        {hr && (
          <>
            <Form.Item
              name="employeeNumber"
              label="Employee number (exact)"
              rules={[
                {
                  pattern: /^[a-z0-9][a-z0-9._-]{0,31}$/iu,
                  message: "Use an exact employee number (1–32 characters).",
                },
              ]}
            >
              <Input maxLength={32} autoComplete="off" />
            </Form.Item>
            <Form.Item name="departmentId" label="Historical department">
              <Select
                virtual={false}
                allowClear
                options={departments?.map((d) => ({
                  value: String(d.id),
                  label: d.name,
                }))}
              />
            </Form.Item>
          </>
        )}
        <Form.Item name="status" label="Pairing">
          <Select
            virtual={false}
            allowClear
            options={choices([
              ["CHECKED_IN", "Awaiting clock-out"],
              ["COMPLETED", "Paired"],
            ])}
          />
        </Form.Item>
        <Form.Item name="punctuality" label="Punctuality">
          <Select
            virtual={false}
            allowClear
            options={choices([
              ["ON_TIME", "On time"],
              ["LATE", "Late"],
            ])}
          />
        </Form.Item>
        <Form.Item name="source" label="Photo source">
          <Select
            virtual={false}
            allowClear
            options={choices([
              ["CAMERA", "Camera"],
              ["MANUAL", "Manual upload"],
            ])}
          />
        </Form.Item>
        <Form.Item name="reviewStatus" label="Manual evidence">
          <Select
            virtual={false}
            allowClear
            options={choices([
              ["PENDING", "Pending"],
              ["APPROVED", "Approved"],
              ["REJECTED", "Rejected"],
            ])}
          />
        </Form.Item>
      </div>
      <Space>
        <Button type="primary" htmlType="submit">
          Apply filters
        </Button>
        <Button
          onClick={() => {
            form.resetFields();
            form.setFieldsValue(
              Object.fromEntries(
                [...filterKeys, "employeeNumber"].map((k) => [k, undefined]),
              ),
            );
            onApply({});
          }}
        >
          Clear filters
        </Button>
      </Space>
    </Form>
  );
}

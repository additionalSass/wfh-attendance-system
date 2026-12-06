import { useNow } from "../../shared/useNow";
import { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Alert,
  Button,
  Descriptions,
  Input,
  Modal,
  Select,
  Space,
  Table,
} from "antd";
import { api, errorText, json, uncertain } from "../../api/client";
import type { Audit, Evidence, Review, Zone } from "../../api/contracts";
import { instant } from "../../shared/format";
import { locationText } from "../../location-display";
import { ErrorNotice, StatusTag } from "../../shared/ui";
import { ProtectedPhotoViewer } from "./ProtectedPhotoViewer";
type Decision = { key: string; decision: Review["decision"]; reason: string };
export function EvidenceReviewPanel({
  evidence,
  zone,
}: {
  evidence: Evidence;
  zone: Zone;
}) {
  const now = useNow();
  const query = useQueryClient();
  const [auditOpen, setAuditOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [decision, setDecision] = useState<Review["decision"]>("APPROVED");
  const [intent, setIntent] = useState<Decision | null>(null);
  const [confirmation, setConfirmation] = useState(false);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<Review | null>(null);
  const audit = useQuery({
    queryKey: ["evidence", evidence.id, "audit"],
    queryFn: ({ signal }) =>
      api<{ items: Audit[] }>(`hr/attendance/evidence/${evidence.id}/audit`, {
        signal,
      }),
    enabled: auditOpen,
  });
  const history = useQuery({
    queryKey: ["evidence", evidence.id, "reviews"],
    queryFn: ({ signal }) =>
      api<{ items: Review[] }>(
        `hr/attendance/evidence/${evidence.id}/reviews`,
        { signal },
      ),
  });
  const ended =
    evidence.storageState === "PURGED" || Date.parse(evidence.expiresAt) <= now;
  const eligible =
    evidence.source === "MANUAL" &&
    evidence.validationState === "PASSED" &&
    evidence.storageState === "STORED" &&
    evidence.reviewStatus === "PENDING" &&
    !ended &&
    !result &&
    !history.data?.items.length;
  const validReason =
    reason.trim().length > 0 && Array.from(reason.trim()).length <= 500;
  async function send(payload: Decision) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const review = await json<Review>(
        `hr/attendance/evidence/${evidence.id}/review`,
        { decision: payload.decision, reason: payload.reason },
        "POST",
        payload.key,
      );
      setResult(review);
      setIntent(null);
      setConfirmation(false);
      await Promise.all([
        query.invalidateQueries({ queryKey: ["attendance"] }),
        query.invalidateQueries({ queryKey: ["evidence"] }),
      ]);
    } catch (e) {
      setError(errorText(e));
      if (!uncertain(e)) {
        setIntent(null);
        setConfirmation(false);
      }
      await Promise.all([
        query.invalidateQueries({ queryKey: ["attendance"] }),
        query.invalidateQueries({ queryKey: ["evidence"] }),
      ]);
    } finally {
      setBusy(false);
      lock.current = false;
    }
  }
  return (
    <section
      className="evidence-panel"
      aria-label={`Evidence event ${evidence.id}`}
    >
      <div className="section-heading">
        <h3>
          {evidence.eventType === "CHECK_IN"
            ? "Clock-in evidence"
            : "Clock-out evidence"}{" "}
          · #{evidence.id}
        </h3>
        <Space wrap>
          <StatusTag
            value={
              result?.decision ??
              history.data?.items[0]?.decision ??
              evidence.reviewStatus
            }
          />
          <StatusTag value={evidence.validationState} kind="validation" />
        </Space>
      </div>
      <Descriptions
        size="small"
        column={{ xs: 1, sm: 2 }}
        items={[
          {
            key: "source",
            label: "Source",
            children: evidence.source === "CAMERA" ? "Camera" : "Manual upload",
          },
          {
            key: "submitted",
            label: "Submitted",
            children: instant(evidence.submittedAt, zone),
          },
          {
            key: "place",
            label: "Recorded location",
            children: locationText(evidence.location),
          },
          {
            key: "storage",
            label: "Photo availability",
            children: ended ? (
              "Retention ended"
            ) : (
              <StatusTag value={evidence.storageState} />
            ),
          },
          {
            key: "expiry",
            label: "Photo retention ends",
            children: instant(evidence.expiresAt, zone),
          },
          {
            key: "original",
            label: "Original event time (UTC)",
            children: (
              <code className="break-word">{evidence.submittedAt}</code>
            ),
          },
        ]}
      />
      <Space wrap>
        {!ended && (
          <ProtectedPhotoViewer
            eventId={evidence.id}
            onViewed={() => {
              void query.invalidateQueries({
                queryKey: ["evidence", evidence.id, "audit"],
              });
            }}
          />
        )}
        <Button onClick={() => setAuditOpen((v) => !v)}>
          {auditOpen ? "Hide access audit" : "Inspect access audit"}
        </Button>
      </Space>
      {history.error && (
        <ErrorNotice
          error={history.error}
          retry={() => void history.refetch()}
        />
      )}
      {(result || history.data?.items[0]) && (
        <Alert
          type="info"
          showIcon
          title="Final review decision"
          description={
            <>
              {(result ?? history.data!.items[0]).decision === "APPROVED"
                ? "Approved"
                : "Rejected"}{" "}
              · Reviewer #
              {(result ?? history.data!.items[0]).reviewerEmployeeId}
              <p>{(result ?? history.data!.items[0]).reason}</p>
              <p>
                {instant((result ?? history.data!.items[0]).decidedAt, zone)}
              </p>
            </>
          }
        />
      )}
      {eligible && (
        <div className="review-fields">
          <label htmlFor={`decision-${evidence.id}`}>Decision</label>
          <Select
            virtual={false}
            id={`decision-${evidence.id}`}
            value={decision}
            disabled={!!intent}
            onChange={setDecision}
            options={[
              { value: "APPROVED", label: "Approve" },
              { value: "REJECTED", label: "Reject" },
            ]}
          />
          <label htmlFor={`reason-${evidence.id}`}>
            Reason (required for either decision; maximum 500 characters)
          </label>
          <Input.TextArea
            id={`reason-${evidence.id}`}
            value={reason}
            disabled={!!intent}
            rows={3}
            onChange={(e) => setReason(e.target.value)}
            aria-describedby={`reason-help-${evidence.id}`}
          />
          <p id={`reason-help-${evidence.id}`} className="muted">
            Decisions are final. Original attendance timestamps remain
            unchanged.
          </p>
          <Button
            type="primary"
            disabled={!validReason || busy || !!intent}
            onClick={() => setConfirmation(true)}
          >
            Review decision
          </Button>
        </div>
      )}
      {error && <Alert type="error" role="alert" title={error} showIcon />}
      {intent && (
        <Alert
          type="warning"
          title="Review outcome not confirmed"
          description={
            <>
              <p>
                Do not submit a different decision. Review history has been
                refreshed; replay the identical request to recover its original
                receipt.
              </p>
              <Button
                loading={busy}
                disabled={busy}
                onClick={() => void send(intent)}
              >
                Retry identical decision
              </Button>
            </>
          }
          showIcon
        />
      )}
      <Modal
        title="Confirm final evidence decision"
        open={confirmation}
        onCancel={() => !intent && setConfirmation(false)}
        closable={!intent}
        mask={{ closable: false }}
        footer={
          <>
            <Button
              disabled={busy || !!intent}
              onClick={() => setConfirmation(false)}
            >
              Cancel
            </Button>
            <Button
              type="primary"
              danger={decision === "REJECTED"}
              loading={busy}
              disabled={!!intent || !validReason}
              onClick={() => {
                if (lock.current) return;
                const payload: Decision = {
                  decision,
                  reason: reason.trim(),
                  key: crypto.randomUUID(),
                };
                setIntent(payload);
                void send(payload);
              }}
            >
              Confirm {decision === "APPROVED" ? "approval" : "rejection"}
            </Button>
          </>
        }
      >
        <p>{reason}</p>
        <p>This decision cannot be reversed.</p>
        {intent && (
          <Button
            loading={busy}
            disabled={busy}
            onClick={() => void send(intent)}
          >
            Retry identical decision
          </Button>
        )}
        {error && <Alert role="alert" type="error" title={error} showIcon />}
      </Modal>
      {auditOpen && (
        <div className="audit-table">
          {audit.error && (
            <ErrorNotice
              error={audit.error}
              retry={() => void audit.refetch()}
            />
          )}
          <p className="muted">
            First 100 audit entries in ascending ID order.
          </p>
          <Table<Audit>
            size="small"
            rowKey="id"
            pagination={false}
            loading={audit.isFetching}
            dataSource={audit.data?.items}
            columns={[
              {
                title: "Action",
                dataIndex: "action",
                render: (v) =>
                  v === "PHOTO_ACCESSED" ? "Photo accessed" : "Review decided",
              },
              { title: "HR employee ID", dataIndex: "actorEmployeeId" },
              {
                title: "Recorded",
                dataIndex: "recordedAt",
                render: (v) => instant(v, zone),
              },
            ]}
            scroll={{ x: 500 }}
          />
        </div>
      )}
    </section>
  );
}

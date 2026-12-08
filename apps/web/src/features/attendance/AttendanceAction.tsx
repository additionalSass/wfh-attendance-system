import { useState } from "react";
import { Alert, Button, Modal, Radio, Space } from "antd";
import { Link } from "react-router-dom";
import type { Evidence, Shift } from "../../api/contracts";
import { CameraCapture } from "./CameraCapture";
import { ManualEvidenceUpload, PhotoPreview } from "./PhotoPreview";
import { usePunch } from "./PunchProvider";
import { AttendanceReceipt } from "./components";
export function AttendanceAction({
  shift,
  checkInClosed = false,
}: {
  shift: Shift;
  checkInClosed?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [receiptAtOpen, setReceiptAtOpen] = useState<number | null>(null);
  const [source, setSource] = useState<Evidence["source"]>("CAMERA");
  const [photo, setPhoto] = useState<Blob | null>(null);
  const punch = usePunch();
  const operation =
    shift.status === "NOT_CHECKED_IN" ? "check-in" : "check-out";
  const label = operation === "check-in" ? "Clock in" : "Clock out";
  function close() {
    if (punch.busy || punch.pending) return;
    setOpen(false);
    setPhoto(null);
  }
  return (
    <>
      <Button
        type="primary"
        size="large"
        disabled={
          checkInClosed ||
          shift.status === "COMPLETED" ||
          !!punch.pending ||
          punch.busy
        }
        onClick={() => {
          setPhoto(null);
          setReceiptAtOpen(punch.receipt?.eventId ?? null);
          setOpen(true);
        }}
      >
        {label}
      </Button>
      <p className="muted">
        {checkInClosed
          ? "Clock-in closed at the scheduled end of this shift."
          : "The server verifies availability and assigns the recorded time. Pending or rejected evidence does not prevent clock-out."}
      </p>
      <Modal
        title={`${label} · ${shift.workDate}`}
        open={
          open && (!punch.receipt || punch.receipt.eventId === receiptAtOpen)
        }
        onCancel={close}
        closable={!punch.busy && !punch.pending}
        mask={{ closable: false }}
        destroyOnHidden
        footer={null}
      >
        {!punch.pending && !punch.busy && (
          <>
            <Radio.Group
              aria-label="Photo source"
              value={source}
              onChange={(e) => {
                setSource(e.target.value);
                setPhoto(null);
              }}
              options={[
                { label: "Live camera", value: "CAMERA" },
                { label: "Manual upload", value: "MANUAL" },
              ]}
              optionType="button"
            />
            <div className="capture-body">
              {photo ? (
                <PhotoPreview photo={photo} onRetake={() => setPhoto(null)} />
              ) : source === "CAMERA" ? (
                <CameraCapture onCapture={setPhoto} />
              ) : (
                <ManualEvidenceUpload onSelect={setPhoto} />
              )}
            </div>
            <Alert
              type="info"
              showIcon
              title="One-time location request"
              description="When you submit, your browser may ask for your location. Location failure does not block attendance. The server may use an approximate IP city as a fallback. No continuous tracking takes place."
            />
          </>
        )}
        {punch.message && (
          <p role="status" aria-live="polite">
            {punch.message}
          </p>
        )}
        {punch.error && (
          <Alert role="alert" type="error" showIcon title={punch.error} />
        )}
        {punch.pending ? (
          <PendingSubmission />
        ) : (
          <Space>
            <Button onClick={close} disabled={punch.busy}>
              Cancel
            </Button>
            <Button
              type="primary"
              loading={punch.busy}
              disabled={!photo || punch.busy}
              onClick={async () => {
                if (!photo) return;
                const success = await punch.submit(
                  operation,
                  photo,
                  shift,
                  source,
                );
                setPhoto(null); // Technical rejection requires a new capture or selection.
                if (success) setOpen(false);
              }}
            >
              Submit {label.toLowerCase()}
            </Button>
          </Space>
        )}
      </Modal>
    </>
  );
}
export function PendingSubmission() {
  const punch = usePunch();
  if (!punch.pending) return null;
  return (
    <Alert
      type="warning"
      showIcon
      title="Submission requires reconciliation"
      description={
        <>
          <p>
            {punch.reconciliation ||
              "Keep this page open. The result has not been confirmed. Do not create another attendance event."}
          </p>
          <p>
            The exact photo, location and request key stay in memory. Replay is
            supported for 24 hours.
          </p>
          <Space wrap>
            <Button
              loading={punch.busy}
              disabled={punch.busy || punch.pending.terminal}
              onClick={() => void punch.retry()}
            >
              Retry identical submission
            </Button>
            <Button
              disabled={punch.busy}
              onClick={() => void punch.reconcile()}
            >
              Check server status
            </Button>
            <Link to="/employee/history">Inspect my history</Link>
            {punch.pending.terminal && (
              <Button
                onClick={() =>
                  Modal.confirm({
                    title: "Have you checked the recorded attendance?",
                    content:
                      "Only clear this request after checking history. A new request will have a different key; it cannot recover the original receipt.",
                    okText: "I checked my history",
                    cancelText: "Keep request",
                    onOk: punch.clearResolved,
                  })
                }
              >
                Resolve after inspecting history
              </Button>
            )}
          </Space>
        </>
      }
    />
  );
}
export function PunchFeedback() {
  const punch = usePunch();
  return (
    <div className="punch-feedback">
      {punch.pending && <PendingSubmission />}
      {!punch.pending && punch.error && (
        <Alert type="error" role="alert" title={punch.error} showIcon />
      )}
      {punch.receipt && <AttendanceReceipt receipt={punch.receipt} />}
    </div>
  );
}

import { useEffect, useRef, useState } from "react";
import { Alert, Button, Modal } from "antd";
import { photoBlob, errorText } from "../../api/client";
import { useObjectUrl } from "../../shared/useObjectUrl";
import { Loading } from "../../shared/ui";
export function ProtectedPhotoViewer({
  eventId,
  onViewed,
}: {
  eventId: number;
  onViewed?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [blob, setBlob] = useState<Blob | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const controller = useRef<AbortController | null>(null);
  const url = useObjectUrl(blob);
  useEffect(() => () => controller.current?.abort(), [eventId]);
  function close() {
    controller.current?.abort();
    setOpen(false);
    setBlob(null);
    setLoading(false);
  }
  async function load() {
    controller.current?.abort();
    const request = new AbortController();
    controller.current = request;
    setOpen(true);
    setBlob(null);
    setLoading(true);
    setError("");
    try {
      const content = await photoBlob(eventId, request.signal);
      if (request.signal.aborted) return;
      setBlob(content);
      onViewed?.();
    } catch (e) {
      if (!request.signal.aborted) setError(errorText(e));
    } finally {
      if (!request.signal.aborted) setLoading(false);
    }
  }
  return (
    <>
      <Button onClick={() => void load()}>View protected photo</Button>
      <Modal
        title={`Attendance photo · Event #${eventId}`}
        open={open}
        onCancel={close}
        footer={<Button onClick={close}>Close photo</Button>}
        destroyOnHidden
      >
        <p className="muted">
          Access is authorized and recorded by the server. Close the viewer when
          finished.
        </p>
        {loading && <Loading />}
        {error && <Alert role="alert" type="error" showIcon title={error} />}
        {url && (
          <img
            className="protected-photo"
            src={url}
            alt={`Protected attendance evidence for event ${eventId}`}
          />
        )}
      </Modal>
    </>
  );
}

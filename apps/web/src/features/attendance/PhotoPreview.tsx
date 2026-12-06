import { useState } from "react";
import { Alert, Button } from "antd";
import { useObjectUrl } from "../../shared/useObjectUrl";
import { validatePhoto } from "../../attendance";
export function PhotoPreview({
  photo,
  onRetake,
}: {
  photo: Blob;
  onRetake: () => void;
}) {
  const url = useObjectUrl(photo);
  return (
    <div className="photo-preview">
      {url && (
        <img src={url} alt="Attendance photo preview before submission" />
      )}
      <Button onClick={onRetake}>Retake / replace photo</Button>
    </div>
  );
}
export function ManualEvidenceUpload({
  onSelect,
}: {
  onSelect: (photo: Blob) => void;
}) {
  const [error, setError] = useState("");
  return (
    <section>
      <Alert
        type="info"
        title="Manual uploads require HR review"
        description="The attendance event is recorded when the photo is accepted. HR reviews the evidence separately."
        showIcon
      />
      <label className="upload-label">
        JPEG or PNG photo (up to 5 MiB)
        <input
          type="file"
          accept="image/jpeg,image/png"
          onChange={(e) => {
            const file = e.target.files?.[0];
            setError("");
            if (!file) return;
            try {
              validatePhoto(file);
              onSelect(file);
            } catch (e) {
              setError((e as Error).message);
            } finally {
              e.target.value = "";
            }
          }}
        />
      </label>
      <p className="muted">
        Default server limits: 8192 pixels per side, 20 million pixels.
        Face-presence checks run on the server.
      </p>
      {error && <Alert role="alert" type="error" title={error} showIcon />}
    </section>
  );
}

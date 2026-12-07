import { useEffect, useRef, useState } from "react";
import { Alert, Button, Space } from "antd";
export function CameraCapture({
  onCapture,
}: {
  onCapture: (photo: Blob) => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const alive = useRef(true);
  const attempt = useRef(0);
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const stop = () => {
    stream.current?.getTracks().forEach((track) => track.stop());
    stream.current = null;
  };
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      stop();
    };
  }, []);
  async function start() {
    if (busy) return;
    stop();
    setReady(false);
    setBusy(true);
    setError("");
    const revision = ++attempt.current;
    try {
      if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia)
        throw new Error("UNSUPPORTED");
      const media = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: "user",
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
        audio: false,
      });
      if (!alive.current || revision !== attempt.current) {
        media.getTracks().forEach((track) => track.stop());
        return;
      }
      stream.current = media;
      if (video.current) {
        video.current.srcObject = media;
        await video.current.play();
      }
    } catch (e) {
      if (!alive.current || revision !== attempt.current) return;
      stop();
      const name = e && typeof e === "object" && "name" in e ? e.name : "";
      setError(
        name === "NotAllowedError"
          ? "Camera permission denied. Allow camera access in your browser settings or use manual upload."
          : name === "NotFoundError"
            ? "No camera found. Connect a camera or use manual upload."
            : "The camera could not be started. Use a browser with HTTPS or choose manual upload.",
      );
    } finally {
      if (alive.current && revision === attempt.current) setBusy(false);
    }
  }
  function updateReadiness() {
    const el = video.current;
    setReady(Boolean(stream.current && el?.videoWidth && el.videoHeight));
  }
  function capture() {
    const el = video.current;
    if (!el?.videoWidth || !el.videoHeight) {
      setReady(false);
      setError(
        "Waiting for a camera frame. Restart the camera if the preview stays blank.",
      );
      return;
    }
    const canvas = document.createElement("canvas");
    const scale = Math.min(1, 1600 / Math.max(el.videoWidth, el.videoHeight));
    canvas.width = Math.round(el.videoWidth * scale);
    canvas.height = Math.round(el.videoHeight * scale);
    const context = canvas.getContext("2d");
    if (!context) {
      setError(
        "Photo capture is unsupported in this browser. Use manual upload.",
      );
      return;
    }
    context.drawImage(el, 0, 0, canvas.width, canvas.height);
    canvas.toBlob(
      (blob) => {
        if (!alive.current) return;
        if (!blob) {
          setError("The photo could not be captured. Try again.");
          return;
        }
        stop();
        onCapture(blob);
      },
      "image/jpeg",
      0.9,
    );
  }
  return (
    <section aria-label="Camera photo capture">
      <p>
        Allow camera access to take an attendance photo. The microphone is not
        used. Keep your face clearly visible.
      </p>
      <video
        ref={video}
        className="camera-video"
        aria-label="Live camera preview"
        muted
        playsInline
        autoPlay
        onLoadedData={updateReadiness}
        onResize={updateReadiness}
        onPlaying={updateReadiness}
      />
      {error && <Alert role="alert" type="warning" title={error} showIcon />}
      <Space wrap>
        <Button onClick={() => void start()} loading={busy}>
          Start camera
        </Button>
        <Button type="primary" onClick={capture} disabled={!ready || busy}>
          Capture photo
        </Button>
      </Space>
    </section>
  );
}

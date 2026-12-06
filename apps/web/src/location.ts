export type CaptureLocation =
  | {
      status: "CAPTURED";
      latitude: number;
      longitude: number;
      accuracyMeters: number;
      capturedAt: string;
    }
  | {
      status:
        | "PERMISSION_DENIED"
        | "POSITION_UNAVAILABLE"
        | "TIMEOUT"
        | "UNSUPPORTED";
    };

// Invoked by a punch action only. Never watchPosition or background tracking.
export function captureLocation(): Promise<CaptureLocation> {
  if (!globalThis.isSecureContext || !navigator.geolocation)
    return Promise.resolve({ status: "UNSUPPORTED" });
  return new Promise((resolve) => {
    let complete = false;
    const finish = (value: CaptureLocation) => {
      if (complete) return;
      complete = true;
      clearTimeout(timer);
      resolve(value);
    };
    // Also bounds a permission prompt left unanswered by the user.
    const timer = setTimeout(() => finish({ status: "TIMEOUT" }), 8500);
    try {
      navigator.geolocation.getCurrentPosition(
        (position) => {
          const { latitude, longitude, accuracy } = position.coords;
          if (
            !Number.isFinite(latitude) ||
            latitude < -90 ||
            latitude > 90 ||
            !Number.isFinite(longitude) ||
            longitude < -180 ||
            longitude > 180 ||
            !Number.isFinite(accuracy) ||
            accuracy < 0 ||
            accuracy > 999999999.999 ||
            !Number.isFinite(position.timestamp) ||
            position.timestamp < 0 ||
            position.timestamp > 253402300799999
          ) {
            finish({ status: "POSITION_UNAVAILABLE" });
            return;
          }
          finish({
            status: "CAPTURED",
            latitude: Number(latitude.toFixed(6)),
            longitude: Number(longitude.toFixed(6)),
            accuracyMeters: Number(accuracy.toFixed(3)),
            capturedAt: new Date(position.timestamp).toISOString(),
          });
        },
        (error) =>
          finish({
            status:
              error.code === 1
                ? "PERMISSION_DENIED"
                : error.code === 3
                  ? "TIMEOUT"
                  : "POSITION_UNAVAILABLE",
          }),
        { enableHighAccuracy: false, timeout: 8000, maximumAge: 0 },
      );
    } catch {
      finish({ status: "POSITION_UNAVAILABLE" });
    }
  });
}

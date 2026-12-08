import { captureLocation } from "./location";
import { api } from "./api/client";
import type { Receipt, Evidence, Zone } from "./api/contracts";
export { api, ApiError } from "./api/client";
export type PunchRequest = {
  path: string;
  key: string;
  photo: Blob;
  location: string;
};
export function validatePhoto(photo: Blob) {
  if (
    !photo.size ||
    photo.size > 5 * 1024 * 1024 ||
    !["image/jpeg", "image/png"].includes(photo.type)
  )
    throw new Error("Use a JPEG/PNG photo between 1 byte and 5 MiB.");
}
export async function preparePunch(
  operation: "check-in" | "check-out",
  photo: Blob,
  target: { workDate?: string; sessionId?: number; workTimezone?: Zone },
  source: Evidence["source"] = "MANUAL",
): Promise<PunchRequest> {
  validatePhoto(photo);
  if (
    operation === "check-out" &&
    (!Number.isInteger(target.sessionId) || target.sessionId! < 1)
  )
    throw new Error(
      "Select the original clock-in session to record clock-out.",
    );
  const query = new URLSearchParams({ source });
  if (operation === "check-in") {
    if (target.workDate) query.set("workDate", target.workDate);
    if (target.workTimezone)
      query.set("expectedWorkTimezone", target.workTimezone);
  } else {
    query.set("sessionId", String(target.sessionId));
  }
  return {
    path: `attendance/${operation}?${query}`,
    key: crypto.randomUUID(),
    photo,
    location: JSON.stringify(await captureLocation()),
  };
}
export function sendPunch(request: PunchRequest) {
  return api<Receipt>(request.path, {
    method: "POST",
    headers: {
      "Content-Type": "application/octet-stream",
      "Idempotency-Key": request.key,
      "X-Attendance-Location": request.location,
    },
    body: request.photo,
  });
}

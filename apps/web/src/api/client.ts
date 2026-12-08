export class ApiError extends Error {
  status: number;
  code?: string;
  constructor(status: number, message: string, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
export const sessionExpiredEvent = "wfh:session-expired";
let privateRequests = new AbortController();
let identityVersion = 0;
// Abort old identity requests, including photograph reads, before accepting a new session.
export function clearPrivateRequests() {
  identityVersion++;
  privateRequests.abort();
  privateRequests = new AbortController();
}
async function request(path: string, init: RequestInit = {}) {
  const sessionSignal = privateRequests.signal;
  const response = await fetch("/api/" + path, {
    ...init,
    credentials: "same-origin",
    cache: "no-store",
    referrerPolicy: "no-referrer",
    redirect: "error",
    signal: AbortSignal.any([
      sessionSignal,
      AbortSignal.timeout(30000),
      ...(init.signal ? [init.signal] : []),
    ]),
  });
  if (sessionSignal.aborted)
    throw new DOMException("Session changed", "AbortError");
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    if (sessionSignal.aborted)
      throw new DOMException("Session changed", "AbortError");
    if (response.status === 401 && !path.startsWith("auth/"))
      window.dispatchEvent(new Event(sessionExpiredEvent));
    throw new ApiError(
      response.status,
      typeof body?.message === "string" ? body.message : "Request failed",
      body?.code,
    );
  }
  return response;
}
export async function api<T = unknown>(
  path: string,
  init?: RequestInit,
): Promise<T> {
  const version = identityVersion;
  const response = await request(path, init);
  if (response.status === 204 || response.status === 202) return undefined as T;
  try {
    const data = (await response.json()) as T;
    if (version !== identityVersion)
      throw new DOMException("Session changed", "AbortError");
    return data;
  } catch (error) {
    if (version !== identityVersion) throw error;
    throw new ApiError(502, "Invalid server response");
  }
}
export function json<T = unknown>(
  path: string,
  body: unknown,
  method = "POST",
  key?: string,
) {
  return api<T>(path, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(key ? { "Idempotency-Key": key } : {}),
    },
    body: JSON.stringify(body),
  });
}
export async function photoBlob(id: number, signal: AbortSignal) {
  const response = await request(`hr/attendance/evidence/${id}/photo`, {
    signal,
  });
  if (response.headers.get("content-type")?.split(";")[0] !== "image/jpeg")
    throw new ApiError(502, "Invalid image response");
  return response.blob();
}
export function errorText(error: unknown): string {
  if (!(error instanceof ApiError))
    return "The connection was interrupted or the service did not respond. Check your network and try again.";
  const codes: Record<string, string> = {
    NO_FACE_DETECTED:
      "No face was detected. Retake the photo with your face upright and well lit.",
    INVALID_PHOTO:
      "The photo could not be processed. Use a clear JPEG/PNG, up to 5 MiB, 8192 pixels per side and 20 million pixels.",
    NO_OPEN_SHIFT:
      "No assigned shift is open for this date. Refresh the schedule or contact HR.",
    AMBIGUOUS_SHIFT: "Select the intended shift start date.",
    PUNCH_EXISTS:
      "This attendance event is already recorded. Check history before continuing.",
    CHECK_IN_REQUIRED: "This session has no clock-in event.",
    CLOCK_ORDER:
      "The server clock is behind the recorded clock-in. Wait briefly and retry clock-out.",
    KEY_CONFLICT:
      "The request key was used with different data. Inspect attendance history.",
    RECEIPT_EXPIRED:
      "The 24-hour replay window has ended. Inspect history; avoid duplicate submissions.",
    REVIEW_FINAL:
      "This evidence already has a final decision. Refresh to see it.",
    EVIDENCE_INELIGIBLE:
      "This evidence is unavailable or no longer eligible for review.",
    EVIDENCE_EXPIRED: "Photo retention has ended.",
    EVIDENCE_UNREADABLE:
      "The photo cannot be decrypted or verified. Contact the system operator.",
    EVIDENCE_MISSING:
      "The photo is missing from storage. Contact the system operator.",
    ASSIGNMENT_OVERLAP: "Assignment dates overlap another schedule.",
    INVALID_CLOSURE:
      "The end date must shorten the assignment on a future local date.",
    HISTORICAL_SESSION: "This change would affect recorded attendance.",
    TIMEZONE_OVERLAP:
      "Work timezone periods cannot overlap. End the existing period first.",
    TIMEZONE_OUTSIDE_ASSIGNMENT:
      "The timezone period must fit within the assignment dates.",
    PAST_TIMEZONE_CHANGE:
      "Choose a work date that has not passed in either timezone.",
    INVALID_TIMEZONE_END:
      "Select an earlier end date, or the start date to cancel the whole period.",
    INACTIVE_EMPLOYEE: "The employee account is inactive.",
    SHIFT_CHANGED: "The shift changed during processing. Refresh the schedule.",
  };
  if (error.code && codes[error.code]) return codes[error.code];
  if (error.status === 401)
    return "Your session is invalid or has expired. Please sign in again.";
  if (error.status === 403)
    return "Access denied. Check your permissions and the application address.";
  if (error.status === 404)
    return "The record was not found or is inaccessible to this account.";
  if (error.status === 409)
    return "The data conflicts with an existing record. The employee number or email may already be in use.";
  if (error.status === 429)
    return "Too many requests. Wait before trying again.";
  if (error.status === 413) return "The photo exceeds 5 MiB.";
  if (error.status >= 500)
    return "The service is temporarily unavailable. Try again later.";
  if (error.message === "Invalid or expired reset token")
    return "The link is invalid, already used, or expired. Request a new link.";
  return "The data could not be accepted. Check the fields and try again.";
}
// A transport/5xx result may follow a committed transaction. Keep its exact payload.
export function uncertain(error: unknown) {
  return (
    !(error instanceof ApiError) ||
    error.status >= 500 ||
    [408, 429].includes(error.status)
  );
}

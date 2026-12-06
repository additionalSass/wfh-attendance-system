# Phase 7 photo-evidence integration contract

All paths below are client-facing Gateway paths. Keep the existing cookie authentication, exact Origin/CSRF behavior and Workforce role checks. Internal Attendance paths/actor headers/private storage are not browser APIs. [Complete attendance/schedule/filter contract](attendance-api.md) · [Working curl demonstration](phase6-verification.md).

## Submit one binary image

| Method/path | Query |
|---|---|
| `POST /api/attendance/check-in` | Required `source=CAMERA` or `MANUAL`; optional `workDate=YYYY-MM-DD` |
| `POST /api/attendance/check-out` | Required source and `sessionId` returned by check-in |

Headers: `Content-Type: application/octet-stream`, a printable ASCII `Idempotency-Key` of 1–128 bytes, session cookie (browser-managed), configured Origin. Body: exactly the photograph bytes, up to 5 MiB. No JSON, multipart, base64, URLs, filenames, file paths, digests or employee IDs. JPEG and PNG are detected from content; both are sanitized to JPEG. Client MIME and EXIF do not assign validation/time. Queries reject unknown fields.

```ts
const response = await fetch('/api/attendance/check-in?source=CAMERA', {
  method: 'POST',
  credentials: 'same-origin',
  headers: { 'Content-Type': 'application/octet-stream', 'Idempotency-Key': crypto.randomUUID() },
  body: capturedPhotoBlob,
});
```

Keep a request's key, bytes, source and explicit occurrence/session fields unchanged across network retries. Reuse that key after 429/503/timeouts; use bounded backoff and honor Retry-After where present. A retake or source change creates a different logical payload and needs a fresh key **only if the earlier request did not commit**. If the result is uncertain, replay the original bytes/key first and inspect history. The supported retry window is 24 hours from original receipt creation and is never extended.

A successful response is HTTP 200:

```json
{"eventId":456,"sessionId":123,"eventType":"CHECK_IN","submittedAt":"2026-12-06T01:00:00.123456Z"}
```

Checkout has the same shape with `eventType=CHECK_OUT`. Successful replay returns the exact original receipt. No validation or review status is fabricated in this receipt. Read `GET /api/attendance/sessions/:sessionId` or history for event evidence metadata: `source`, `validationState=PASSED`, `storageState=STORED|PURGED`, original decoded `mediaType/byteSize/width/height`, `expiresAt`, `reviewStatus` and final review fields. MANUAL has PENDING/APPROVED/REJECTED; CAMERA has null. Original decoded input dimensions may differ from normalized JPEG orientation; metadata size/type do not describe the encrypted object. `expiresAt` must be used to display ended retention even if physical purge has not yet changed STORED to PURGED.

Official time comes from MySQL **after** decoding/inference/storage. Show a pending submission state; do not present browser capture time as a successful punch. Server lateness, elapsed duration, timezone, overnight pairing and work-date snapshots are authoritative. Pending or rejected check-in evidence still permits checkout.

## Errors

Bodies normally have `{statusCode,code,message}`. Parser/media/auth guards may use their existing generic `INVALID_REQUEST` response. Treat the status as authoritative and handle an absent `code` safely.

| Status/code | Client behavior |
|---|---|
| 400 `INVALID_INPUT` | Correct required source, occurrence/session ID, key or nonempty body |
| 400 `INVALID_PHOTO` | Ask for another JPEG/PNG within image limits; includes corrupt, animated, oversized decoded images and normalized-output limits |
| 400 `NO_FACE_DETECTED` | Ask for a clearer, upright, sufficiently lit face; do not claim identity/liveness verification |
| 401 | Session expired/revoked/inactive; sign in again |
| 403 | Wrong Origin or role; photo-content access is HR_ADMIN only |
| 404 `NOT_FOUND` | Missing record or session outside employee ownership |
| 409 `KEY_CONFLICT` | Same scoped key already used with different semantic payload |
| 409 `PUNCH_EXISTS` | Punch already recorded; refresh history |
| 409 `RECEIPT_EXPIRED` | Supported replay window ended; inspect history |
| 409 schedule/business errors | Refresh current occurrence; preserve original intent for uncertain retries |
| 409 `REVIEW_FINAL` / `EVIDENCE_INELIGIBLE` | Refresh immutable review/lifecycle state |
| 410 `EVIDENCE_EXPIRED` | Do not retry viewing photo; show retention ended |
| 413 | Incoming photo exceeds 5 MiB |
| 415 | Binary upload media contract was not followed |
| 429 `UPLOAD_BUSY` / `UPLOAD_RATE_LIMIT` | Bounded delay and retry same logical request; default actor limit 60/min/instance |
| 503 `EVIDENCE_BUSY` / `ATTENDANCE_BUSY` | Capacity contention; bounded retry with identical key and bytes |
| 503 `DETECTOR_UNAVAILABLE` / `EVIDENCE_UNAVAILABLE` | Technical processing/storage unavailable; no plaintext fallback |
| 503 `EVIDENCE_MISSING` / `EVIDENCE_UNREADABLE` | HR cannot view stored content; report operational issue, do not fabricate it |
| 503 dependency/audit errors | Retry or report temporarily unavailable; no unaudited photograph is released |

All rejected photo preparations leave no successful attendance event or receipt. A valid existing receipt may be replayed even if processing/storage later becomes unavailable. Idempotency checks intentionally occur before reprocessing already committed bytes.

## HR content and decisions

`GET /api/hr/attendance/evidence/:eventId/photo` returns actual sanitized `image/jpeg` bytes after current HR authorization, context authentication, decryption and access-audit commit. Headers include `Cache-Control: private, no-store`, `X-Content-Type-Options: nosniff` and a fixed inline filename. It returns no storage URL/key or encryption material. For browser viewing use a credentialed fetch to a Blob, create an object URL, and revoke it on replacement/unmount; do not put photo bytes in localStorage, service-worker caches, analytics or console logs.

`GET .../:eventId` returns metadata. `GET .../:eventId/audit` returns `{items}` with up to the first 100 `{id,actorEmployeeId,action,recordedAt}` entries. `GET .../:eventId/reviews` returns the existing final review history. Pending manual queue: `GET /api/hr/attendance/evidence/pending` with its existing cursor. Monitoring filters and employee-number enrichment remain in the attendance API document.

`POST .../:eventId/review` uses JSON `{decision:"APPROVED"|"REJECTED",reason:"required nonblank reason"}` and its own Idempotency-Key. A reason is at most 500 Unicode code points. Success returns the immutable final review with DB-assigned `decidedAt`. Same review/key replays; another decision cannot reverse it. Technical/storage/expiry checks and actual object authentication are repeated before a new decision. UI must disable decision controls after a final decision/expiry, but backend enforcement remains authoritative. HR has no editing/replacement/delete controls for punch facts or photos.

## Browser capture expectations

Request camera permission in an HTTPS secure context following a deliberate user action. Display permission/error state, preview, capture and retake. Stop media tracks when leaving capture. Preserve the exact captured Blob while a submission is pending or its outcome is uncertain. A manual file-input alternative declares MANUAL and explains pending HR review. Check local type/size for usability, then send raw bytes. Source is an untrusted workflow declaration: CAMERA does not prove trusted live capture. Require explicit new capture/selection after technical rejection.

Frontend validation cannot replace backend decoding, face inference, timestamps, authorization, idempotency, retention or cryptography. Do not ship keys, KEM shared secrets or AES keys to the browser. Phase 7 supplies the ERP-style employee/HR interfaces; Phase 8 completes HTTPS deployment, application containers, browser E2E, production host validation and capacity testing.

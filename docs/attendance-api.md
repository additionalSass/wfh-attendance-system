# Gateway API

Browser requests use the session cookie. Writes need the exact `PUBLIC_APP_ORIGIN` and a JSON body where applicable. Punches use a binary body. Sessions expire after eight hours. Workforce stores only the session token hash. The cookie is HttpOnly and SameSite=Strict, with Secure enabled on HTTPS. The gateway resolves the current Workforce identity before forwarding protected attendance requests over pinned mTLS.

## Accounts

| Method and path | Request or result |
| --- | --- |
| `POST /api/auth/login` | `{email,password}` sets the session cookie and returns the employee. |
| `GET /api/auth/me` | Current employee, or 401 if the session is no longer valid. |
| `POST /api/auth/logout` | Send `{}` to revoke the session and clear the cookie. |
| `POST /api/auth/password-reset/request` | `{email}` returns 202. Setup and reset use a single-use link valid for 30 minutes. |
| `POST /api/auth/password-reset/confirm` | `{token,password}` returns 204 after setting the password and revoking old sessions. |
| `GET /api/departments`, `GET /api/employees` | HR-only department list and paginated employee directory. |
| `GET /api/employees/:id` | HR-only employee details. |
| `POST /api/employees` | HR creates an active employee with `employeeNumber`, `fullName`, `email`, `departmentId`, and `workTimezone`. The employee sets the initial password by email. |
| `PATCH /api/employees/:id` | HR updates employee data and can change active status. The API also accepts role changes for other employees. |
| `DELETE /api/employees/:id` | HR deactivates the account and retains the employee record for attendance history. |

An email change clears the password. Email, role, and active-status changes revoke sessions. Use `Asia/Jakarta`, `Asia/Makassar`, or `Asia/Jayapura` for `workTimezone`.

## Employee attendance

| Method and path | Request or result |
| --- | --- |
| `GET /api/attendance/current` | `{asOf,shifts}` for the employee's current occurrences, including a still-open overnight shift. |
| `POST /api/attendance/check-in?source=CAMERA` | Optional `workDate=YYYY-MM-DD` selects the assigned occurrence. |
| `POST /api/attendance/check-out?source=MANUAL&sessionId=41` | Uses the session ID from check-in, including for overnight shifts. |
| `GET /api/attendance/history` | Page of the caller's recorded sessions. |
| `GET /api/attendance/sessions/:id` | Saved session and events. The caller must own the session. |

For both punches, send one JPEG or PNG up to 5 MiB as `application/octet-stream`. Either route accepts `CAMERA` or `MANUAL`. Include a fresh `Idempotency-Key` per intended punch or review, using a 1–128 character ASCII HTTP token. Optional [location metadata](attendance-location.md) travels in a header.

After an uncertain response, resend the same key, bytes, source, date or session ID, and location. For 24 hours, a matching retry returns the original receipt. Changing the input with the same key returns `409 KEY_CONFLICT`. Once the window ends, check history before creating another request.

```json
{"eventId":70,"sessionId":41,"eventType":"CHECK_IN","submittedAt":"2026-12-06T01:05:00.000000Z"}
```

MySQL assigns the timestamp after photo preparation. Check-in is open from midnight on the assigned work date until the planned end, exclusively. An overnight shift can still accept check-in the next morning. Pass `workDate` if two occurrences overlap. Checkout can follow the planned end. Lateness starts after the saved grace period, and elapsed time is the difference between the two punches in microseconds.

For a standard shift, 08:00 and 17:00 are the planned local start and end. An early check-in or a checkout before or after the planned end records the actual time. For example, with a five-minute grace period, 08:05:00 is on time and any later check-in is late. A shift starting at 22:00 and ending at 06:00 keeps its start date and timezone through checkout.

`GET /api/attendance/current` returns the effective `workTimezone` and the UTC bounds for each work date. Check-in may send `expectedWorkTimezone` from that response. The server returns `409 SHIFT_CHANGED` if the currently configured timezone differs. Refresh the schedule before sending a new submission. An exact retry must preserve this parameter when the original request supplied it. Checkout uses the original session ID and the timezone already saved on that session.

If the database clock is behind the saved check-in time, the server returns `409 CLOCK_ORDER` and leaves the session open. Retry checkout after the clock catches up.

Common photo errors are `400 INVALID_PHOTO`, `400 NO_FACE_DETECTED`, `413` for oversized bodies, and `415` for the wrong content type. On transient 429 or 503 responses, back off and keep the original request for retry.

## HR attendance and schedules

Paths in this table start with `/api/hr/attendance`.

| Method and suffix | Request or result |
| --- | --- |
| `GET` on the base path, `GET /sessions/:id` | Monitor saved sessions across employees. |
| `GET /evidence/pending` | Page of unexpired, actionable manual evidence. |
| `GET /evidence/:eventId` | Photo metadata and review state. |
| `GET /evidence/:eventId/photo` | Private JPEG after decryption and a committed access audit. Expired photos return 410. |
| `GET /evidence/:eventId/audit`, `GET /evidence/:eventId/reviews` | First 100 audit entries and the final decision, if any. |
| `POST /evidence/:eventId/review` | `{decision,reason}` and an idempotency key. Manual evidence gets one final `APPROVED` or `REJECTED` decision. Give a nonblank reason of at most 500 characters. |
| `GET /policies`, `POST /policies` | List or publish versions with `code`, `version`, `localStart`, `localEnd`, `endDayOffset`, and `graceMinutes`. Use HH:MM:SS and offset 0 for same-day or 1 for overnight. |
| `GET /employees/:employeeId/assignments`, `POST /employees/:employeeId/assignments` | List or assign `{policyVersionId,effectiveFrom,effectiveUntil?}`. The start date is inclusive and the end date is exclusive. |
| `POST /employees/:employeeId/assignments/:id/close` | Shorten the assignment with `{effectiveUntil}`. |
| `GET /employees/:employeeId/assignments/:id/timezones` | List timezone periods for the assignment. Supports `afterId` and `limit`. |
| `POST /employees/:employeeId/assignments/:id/timezones` | Set `{workTimezone,effectiveFrom,effectiveUntil?}` for the employee’s WFH location. The end date is exclusive and required if the assignment itself has an end date. |
| `POST /employees/:employeeId/assignments/:id/timezones/:timezoneId/close` | Set an earlier `{effectiveUntil}`. Use the period’s start date to cancel the entire period if it has not affected recorded attendance or a past work date. |

Use `Asia/Jakarta` (WIB), `Asia/Makassar` (WITA), or `Asia/Jayapura` (WIT). A period can begin on the current local work date if the employee has yet to check in and that date has not passed in either the base or replacement timezone. Periods must fit within their assignment and cannot overlap. The base timezone applies to dates outside a replacement period. Shortening the assignment also ends or cancels any replacement dates it excludes. Browser geolocation is saved separately and may be unavailable.

Review decisions are separate records linked to immutable attendance events. Pending or rejected manual evidence still allows checkout.

Pages return `{items,nextAfterId}` in ascending ID order. Omit `afterId` on the first request, then pass the returned cursor with the same filters. Limit is at most 100. History and HR monitoring accept inclusive `from` and `through` work dates, `status` (CHECKED_IN or COMPLETED), `punctuality`, photo `source`, and `reviewStatus`. HR can also filter by historical `departmentId` and either `employeeId` or exact `employeeNumber`. These lists cover sessions with recorded punches.

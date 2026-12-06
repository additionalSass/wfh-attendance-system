# Attendance location

The browser requests a position once, when the employee submits a punch. A reverse geocoder can turn it into an address. If capture fails, an approved IP provider can supply an approximate city, labeled as such in HR. Capture and lookup failures still allow attendance.

## Capture and reads

Both punch routes accept optional `X-Attendance-Location` JSON up to 512 bytes. A captured position looks like this.

```json
{"status":"CAPTURED","latitude":-6.123456,"longitude":106.123456,"accuracyMeters":25,"capturedAt":"2026-12-06T01:02:03.123Z"}
```

Use only `status` for `PERMISSION_DENIED`, `POSITION_UNAVAILABLE`, `TIMEOUT`, `UNSUPPORTED`, or `NOT_PROVIDED`. An omitted header is equivalent to `NOT_PROVIDED` and skips IP lookup. Malformed metadata returns 400. Keep the same header when retrying a punch.

Session summaries return `checkedInLocation` and `checkedOutLocation`. Event and evidence detail return `location`. The object includes `source` (BROWSER, IP, or NONE), capture `status`, optional coordinates and capture time, `address`, `provider`, and `geocodeStatus` (RESOLVED, UNAVAILABLE, or NOT_REQUESTED). The gateway derives the lookup IP from the connection or explicitly trusted proxy. IP fallback stores city-level text with null coordinates and capture time.

## Configure providers

Providers are off by default. Use organization-approved HTTPS endpoints that can receive employee location data. Loopback HTTP is accepted during development. Provider URLs must be free of credentials, query strings, and fragments. Keep location headers out of request logs. If running behind a proxy, set `GATEWAY_TRUSTED_PROXIES` to the exact trusted addresses or CIDRs.

| Environment settings | Endpoint contract |
| --- | --- |
| `ATTENDANCE_GEOCODER_URL`, `ATTENDANCE_GEOCODER_NAME` | GET with `format=jsonv2&lat=…&lon=…&addressdetails=0`, returns JSON with `display_name`. |
| `ATTENDANCE_IP_GEOCODER_URL`, `ATTENDANCE_IP_GEOCODER_NAME` | GET with `ip=…`, returns JSON with `city` and optional `region` and `country`. |

Lookups time out after 1.5 seconds and use at most four concurrent slots per Attendance instance. Each punch stores its location once, in the same transaction as the event. The location follows [attendance metadata retention](evidence.md#retention). Existing databases need the location migration and updated [writer grants](database.md#apply-migrations).

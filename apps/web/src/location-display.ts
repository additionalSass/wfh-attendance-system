export type { LocationLog } from "./api/contracts";
import type { LocationLog } from "./api/contracts";
export function locationText(v?: LocationLog | null) {
  if (!v) return "No attendance recorded";
  if (v.address)
    return v.source === "IP"
      ? `${v.address} — Approximate city (IP location)`
      : v.address;
  if (v.status === "CAPTURED") return "Location captured; address unavailable";
  const reasons: Record<string, string> = {
    PERMISSION_DENIED: "permission denied",
    TIMEOUT: "request timed out",
    POSITION_UNAVAILABLE: "device could not find a location",
    UNSUPPORTED: "browser location unavailable",
    NOT_PROVIDED: "not provided",
  };
  return `Location unavailable (${reasons[v.status] ?? "not available"})`;
}

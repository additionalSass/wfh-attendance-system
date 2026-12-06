import type { Zone } from "../api/contracts";
export const zones: Record<Zone, string> = {
  "Asia/Jakarta": "WIB",
  "Asia/Makassar": "WITA",
  "Asia/Jayapura": "WIT",
};
export function instant(
  value: string | null | undefined,
  zone: Zone = "Asia/Jakarta",
) {
  if (!value) return "Not recorded";
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "Time unavailable";
  return (
    new Intl.DateTimeFormat("id-ID", {
      timeZone: zone,
      dateStyle: "medium",
      timeStyle: "medium",
      hourCycle: "h23",
    })
      .format(date)
      .replace(/(\d{2})\.(\d{2})\.(\d{2})/u, "$1:$2:$3") +
    " " +
    zones[zone]
  );
}
export function workDate(value: string) {
  return new Intl.DateTimeFormat("id-ID", {
    timeZone: "UTC",
    dateStyle: "medium",
  }).format(new Date(value + "T12:00:00Z"));
}
export function duration(microseconds: string | null) {
  if (microseconds === null) return "Not paired";
  const seconds = BigInt(microseconds) / 1000000n;
  return `${seconds / 3600n} hours ${(seconds % 3600n) / 60n} minutes ${seconds % 60n} seconds`;
}

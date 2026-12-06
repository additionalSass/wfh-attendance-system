import { describe, expect, it } from "vitest";
import { locationText } from "../src/location-display";
describe("HR-readable place labels", () => {
  it("shows the browser-derived street address directly", () => {
    expect(
      locationText({
        source: "BROWSER",
        status: "CAPTURED",
        address: "Jalan Hayam Wuruk, Jakarta",
      }),
    ).toBe("Jalan Hayam Wuruk, Jakarta");
  });
  it("labels IP-derived cities as approximate", () => {
    expect(
      locationText({
        source: "IP",
        status: "PERMISSION_DENIED",
        address: "Jakarta, Indonesia",
      }),
    ).toBe("Jakarta, Indonesia — Approximate city (IP location)");
  });
  it("provides plain-language missing-address labels without technical coordinates or enums", () => {
    expect(
      locationText({
        source: "NONE",
        status: "PERMISSION_DENIED",
        address: null,
      }),
    ).toBe("Location unavailable (permission denied)");
    expect(
      locationText({ source: "BROWSER", status: "CAPTURED", address: null }),
    ).toBe("Location captured; address unavailable");
    expect(locationText(null)).toBe("No attendance recorded");
  });
});

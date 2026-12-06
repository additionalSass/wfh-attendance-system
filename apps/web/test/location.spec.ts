import { afterEach, describe, expect, it, vi } from "vitest";
import { captureLocation } from "../src/location";
import { preparePunch, sendPunch } from "../src/attendance";
const position = {
  coords: {
    latitude: -6.123456789,
    longitude: 106.123456789,
    accuracy: 12.34567,
  },
  timestamp: Date.parse("2026-12-06T01:02:03.123Z"),
};
function browser(getCurrentPosition: unknown) {
  vi.stubGlobal("isSecureContext", true);
  vi.stubGlobal("navigator", { geolocation: { getCurrentPosition } });
}
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
describe("one-time browser capture", () => {
  it("uses getCurrentPosition with finite low-cost options and a lightweight JSON projection", async () => {
    const getter = vi.fn((success) => success(position));
    browser(getter);
    const location = await captureLocation();
    expect(location).toEqual({
      status: "CAPTURED",
      latitude: -6.123457,
      longitude: 106.123457,
      accuracyMeters: 12.346,
      capturedAt: "2026-12-06T01:02:03.123Z",
    });
    expect(getter.mock.calls[0][2]).toEqual({
      enableHighAccuracy: false,
      timeout: 8000,
      maximumAge: 0,
    });
    expect(JSON.stringify(location).length).toBeLessThan(200);
  });
  it.each([
    [1, "PERMISSION_DENIED"],
    [2, "POSITION_UNAVAILABLE"],
    [3, "TIMEOUT"],
  ])("records error %s as %s", async (code, status) => {
    browser((_success: unknown, error: (e: unknown) => void) =>
      error({ code }),
    );
    expect(await captureLocation()).toEqual({ status });
  });
  it("handles insecure contexts and unsupported browsers", async () => {
    vi.stubGlobal("isSecureContext", false);
    expect(await captureLocation()).toEqual({ status: "UNSUPPORTED" });
    vi.stubGlobal("isSecureContext", true);
    vi.stubGlobal("navigator", {});
    expect(await captureLocation()).toEqual({ status: "UNSUPPORTED" });
  });
  it("bounds unanswered permission prompts and ignores late callbacks", async () => {
    vi.useFakeTimers();
    let success: (v: unknown) => void = () => {};
    browser((callback: typeof success) => {
      success = callback;
    });
    const result = captureLocation();
    await vi.advanceTimersByTimeAsync(8500);
    expect(await result).toEqual({ status: "TIMEOUT" });
    success(position);
    expect(await result).toEqual({ status: "TIMEOUT" });
  });
  it("handles invalid coordinates and synchronous browser failures", async () => {
    browser((success: (v: unknown) => void) =>
      success({ ...position, coords: { ...position.coords, latitude: NaN } }),
    );
    expect(await captureLocation()).toEqual({ status: "POSITION_UNAVAILABLE" });
    browser(() => {
      throw new Error("blocked");
    });
    expect(await captureLocation()).toEqual({ status: "POSITION_UNAVAILABLE" });
  });
  it("retries exactly the same key, bytes and location without recapturing", async () => {
    const getter = vi.fn((success) => success(position));
    browser(getter);
    const photo = new Blob(["synthetic"], { type: "image/png" });
    const prepared = await preparePunch("check-in", photo, {
      workDate: "2026-12-06",
    });
    const fetcher = vi
      .fn()
      .mockImplementation(() => Promise.resolve(Response.json({ eventId: 1 })));
    vi.stubGlobal("fetch", fetcher);
    await sendPunch(prepared);
    await sendPunch(prepared);
    expect(getter).toHaveBeenCalledTimes(1);
    expect(fetcher.mock.calls[0][0]).toEqual(fetcher.mock.calls[1][0]);
    expect(fetcher.mock.calls[0][1].headers).toEqual(
      fetcher.mock.calls[1][1].headers,
    );
    expect(fetcher.mock.calls[0][1].body).toBe(fetcher.mock.calls[1][1].body);
    expect(fetcher.mock.calls[0][1]).toMatchObject({
      body: photo,
      credentials: "same-origin",
      headers: {
        "X-Attendance-Location": prepared.location,
        "Idempotency-Key": prepared.key,
      },
    });
  });
});

import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CameraCapture } from "../src/features/attendance/CameraCapture";
import {
  ManualEvidenceUpload,
  PhotoPreview,
} from "../src/features/attendance/PhotoPreview";
afterEach(() => vi.unstubAllGlobals());
function camera(getUserMedia: unknown) {
  vi.stubGlobal("isSecureContext", true);
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: { getUserMedia },
  });
}
describe("camera and photograph handling (simulated devices)", () => {
  it("requests video only after an explicit action and stops all tracks on unmount", async () => {
    const stop = vi.fn();
    const media = { getTracks: () => [{ stop }] };
    const getUserMedia = vi.fn().mockResolvedValue(media);
    camera(getUserMedia);
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
    const view = render(<CameraCapture onCapture={vi.fn()} />);
    expect(getUserMedia).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Start camera" }));
    await waitFor(() =>
      expect(getUserMedia).toHaveBeenCalledWith(
        expect.objectContaining({ audio: false, video: expect.any(Object) }),
      ),
    );
    view.unmount();
    expect(stop).toHaveBeenCalled();
  });
  it("shows permission denial and a manual-upload recovery explanation", async () => {
    camera(
      vi.fn().mockRejectedValue(new DOMException("denied", "NotAllowedError")),
    );
    render(<CameraCapture onCapture={vi.fn()} />);
    await userEvent.click(screen.getByRole("button", { name: "Start camera" }));
    expect(
      await screen.findByText(/Camera permission denied/),
    ).toBeInTheDocument();
  });
  it("releases late camera grants when the user already left the workflow", async () => {
    let finish!: (v: unknown) => void;
    const stop = vi.fn();
    camera(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const view = render(<CameraCapture onCapture={vi.fn()} />);
    await userEvent.click(screen.getByRole("button", { name: "Start camera" }));
    view.unmount();
    finish({ getTracks: () => [{ stop }] });
    await waitFor(() => expect(stop).toHaveBeenCalledOnce());
  });
  it("captures a JPEG, stops tracks and offers a preview/retake with URL cleanup", async () => {
    const stop = vi.fn();
    camera(vi.fn().mockResolvedValue({ getTracks: () => [{ stop }] }));
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      drawImage: vi.fn(),
    } as unknown as CanvasRenderingContext2D);
    const photo = new Blob(["camera-image"], { type: "image/jpeg" });
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(
      (callback) => callback(photo),
    );
    const capture = vi.fn();
    const view = render(<CameraCapture onCapture={capture} />);
    await userEvent.click(screen.getByRole("button", { name: "Start camera" }));
    const video = screen.getByLabelText("Live camera preview");
    fireEvent.loadedData(video);
    expect(
      screen.getByRole("button", { name: "Capture photo" }),
    ).toBeDisabled();
    Object.defineProperties(video, {
      videoWidth: { value: 1280 },
      videoHeight: { value: 720 },
    });
    fireEvent.resize(video);
    await userEvent.click(
      screen.getByRole("button", { name: "Capture photo" }),
    );
    expect(capture).toHaveBeenCalledWith(photo);
    expect(stop).toHaveBeenCalled();
    view.unmount();
    const retake = vi.fn();
    const preview = render(<PhotoPreview photo={photo} onRetake={retake} />);
    expect(
      await screen.findByAltText("Attendance photo preview before submission"),
    ).toHaveAttribute("src", "blob:preview");
    await userEvent.click(
      screen.getByRole("button", { name: "Retake / replace photo" }),
    );
    expect(retake).toHaveBeenCalledOnce();
    preview.unmount();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:preview");
  });
  it("rejects unsupported/oversized manual files and explains HR review", async () => {
    const select = vi.fn();
    render(<ManualEvidenceUpload onSelect={select} />);
    expect(
      screen.getByText("Manual uploads require HR review"),
    ).toBeInTheDocument();
    const input = screen.getByLabelText("JPEG or PNG photo (up to 5 MiB)");
    fireEvent.change(input, {
      target: { files: [new File(["x"], "x.gif", { type: "image/gif" })] },
    });
    expect(
      await screen.findByText(/Use a JPEG\/PNG photo between/),
    ).toBeInTheDocument();
    expect(select).not.toHaveBeenCalled();
    const photo = new File(["photo"], "x.png", { type: "image/png" });
    fireEvent.change(input, { target: { files: [photo] } });
    expect(select).toHaveBeenCalledWith(photo);
  });
});

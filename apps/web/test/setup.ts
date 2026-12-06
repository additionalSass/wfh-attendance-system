import "@testing-library/jest-dom/vitest";
import { cleanup, configure } from "@testing-library/react";
configure({ asyncUtilTimeout: 5000 });
import { afterEach, vi } from "vitest";
Object.defineProperty(window, "matchMedia", {
  writable: true,
  value: vi.fn().mockImplementation((query) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })),
});
class ResizeObserverMock {
  observe() {}
  unobserve() {}
  disconnect() {}
}
Object.defineProperty(globalThis, "ResizeObserver", {
  configurable: true,
  writable: true,
  value: ResizeObserverMock,
});
window.getComputedStyle = new Proxy(window.getComputedStyle, {
  apply: (target, self, args) => Reflect.apply(target, self, [args[0]]),
});
URL.createObjectURL = vi.fn(() => "blob:preview");
URL.revokeObjectURL = vi.fn();
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

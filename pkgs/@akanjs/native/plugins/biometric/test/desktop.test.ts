import { describe, expect, test } from "bun:test";
import type { AkanNativeError } from "../../../packages/core/src/index.ts";
import type { DesktopContext } from "../../../packages/desktop/src/plugin.ts";
import { createDesktopBiometric, macStatus, windowsStatus } from "../src/desktop.ts";
import type { AuthenticateOptions, BiometricStatus } from "../src/index.ts";

interface Call {
  op: string;
  args?: Record<string, unknown>;
}

const setup = (platform: "darwin" | "win32", answer: (op: string) => unknown) => {
  const calls: Call[] = [];
  const { methods } = createDesktopBiometric(platform);
  const context = (signal?: AbortSignal) =>
    ({
      window: 3,
      signal,
      shell: async (op: string, args?: Record<string, unknown>) => {
        calls.push({ op, args });
        return answer(op);
      },
    }) as unknown as DesktopContext;
  const authenticate = methods.authenticate as (args: unknown, ctx: DesktopContext) => Promise<void>;
  const isAvailable = methods.isAvailable as (args: unknown, ctx: DesktopContext) => Promise<BiometricStatus>;
  return {
    calls,
    status: () => isAvailable(undefined, context()),
    authenticate: (args: AuthenticateOptions, signal?: AbortSignal) => authenticate(args, context(signal)),
    code: (args: unknown) =>
      authenticate(args, context()).then(
        () => "resolved",
        (error: AkanNativeError) => error.code,
      ),
  };
};

describe("biometric on a Mac", () => {
  test("status: the sensor, why it cannot be used, and the password", () => {
    expect(macStatus({ type: 1, code: 0, credential: true })).toEqual({
      available: true,
      type: "fingerprint",
      deviceCredential: true,
    });
    for (const [type, code, kind, reason] of [
      [0, -6, "none", "noHardware"],
      [1, -6, "fingerprint", "unavailable"],
      [1, -7, "fingerprint", "notEnrolled"],
      [1, -5, "fingerprint", "notEnrolled"],
      [1, -8, "fingerprint", "lockedOut"],
      [1, -13, "fingerprint", "unavailable"],
    ] as const)
      expect(macStatus({ type, code, credential: false })).toEqual({
        available: false,
        type: kind,
        reason,
        deviceCredential: false,
      });
  });

  test("authenticate: what the prompt is given, and what each LAError becomes", async () => {
    let answer = { code: 0, message: "" };
    const mac = setup("darwin", () => answer);
    await mac.authenticate({ reason: "open your notes", cancelTitle: "Not now", allowDeviceCredential: true });
    await mac.authenticate({ reason: "open your notes" });
    expect(mac.calls).toEqual([
      { op: "biometric.authenticate", args: { reason: "open your notes", cancelTitle: "Not now", credential: true } },
      { op: "biometric.authenticate", args: { reason: "open your notes", cancelTitle: "", credential: false } },
    ]);
    for (const [code, expected] of [
      [-1, "PERMISSION_DENIED"],
      [-2, "CANCELLED"],
      [-6, "UNSUPPORTED"],
      [-8, "PERMISSION_DENIED"],
      [-9, "CANCELLED"],
      [-10, "INTERNAL"],
    ] as const) {
      answer = { code, message: "said by macOS" };
      expect(await mac.code({ reason: "x" })).toBe(expected);
    }
    expect(await mac.authenticate({ reason: "x" }).catch((error: Error) => error.message)).toBe("said by macOS");
  });

  test("arguments are looked at before a prompt shows", async () => {
    const mac = setup("darwin", () => ({ code: 0 }));
    for (const args of [undefined, {}, { reason: "" }, { reason: 1 }])
      expect(await mac.code(args)).toBe("INVALID_ARGS");
    expect(await mac.code({ reason: "x", cancelTitle: 1 })).toBe("INVALID_ARGS");
    expect(await mac.code({ reason: "x", allowDeviceCredential: "yes" })).toBe("INVALID_ARGS");
    expect(mac.calls).toEqual([]);
  });

  test("one prompt at a time, and a call that is given up takes its prompt away", async () => {
    let end: (answer: unknown) => void = () => undefined;
    const mac = setup("darwin", (op) =>
      op === "biometric.authenticate"
        ? new Promise((resolve) => {
            end = resolve;
          })
        : null,
    );
    const controller = new AbortController();
    const first = mac.authenticate({ reason: "x" }, controller.signal).catch((error: AkanNativeError) => error.code);
    expect(await mac.code({ reason: "y" })).toBe("CANCELLED");
    controller.abort();
    expect(mac.calls.map((call) => call.op)).toEqual(["biometric.authenticate", "biometric.cancel"]);
    end({ code: -9, message: "" });
    expect(await first).toBe("CANCELLED");
    const next = mac.authenticate({ reason: "z" });
    end({ code: 0 });
    await next;
  });
});

describe("biometric on Windows", () => {
  test("status: never biometrics alone, and whether Windows Hello can ask", () => {
    expect(windowsStatus({ hello: 0, sensors: 8 | 2 })).toEqual({
      available: false,
      type: "fingerprint",
      reason: "unavailable",
      deviceCredential: true,
    });
    for (const [hello, sensors, type, reason, deviceCredential] of [
      [0, 0, "none", "unavailable", true],
      [4, 2, "face", "unavailable", true],
      [1, 0, "none", "noHardware", false],
      [2, 16, "iris", "notEnrolled", false],
      [3, 8, "fingerprint", "denied", false],
      [-1, 0, "none", "unavailable", false],
    ] as const)
      expect(windowsStatus({ hello, sensors })).toEqual({ available: false, type, reason, deviceCredential });
  });

  test("authenticate: over the calling window, with the PIN allowed only", async () => {
    let answer = { code: 0 };
    const windows = setup("win32", () => answer);
    expect(await windows.code({ reason: "Open your notes" })).toBe("UNSUPPORTED");
    expect(windows.calls).toEqual([]);
    await windows.authenticate({ reason: "Open your notes", cancelTitle: "Not now", allowDeviceCredential: true });
    expect(windows.calls).toEqual([{ op: "biometric.authenticate", args: { reason: "Open your notes", window: 3 } }]);
    for (const [code, expected] of [
      [1, "UNSUPPORTED"],
      [2, "PERMISSION_DENIED"],
      [3, "PERMISSION_DENIED"],
      [4, "INTERNAL"],
      [5, "PERMISSION_DENIED"],
      [6, "CANCELLED"],
      [99, "INTERNAL"],
    ] as const) {
      answer = { code };
      expect(await windows.code({ reason: "x", allowDeviceCredential: true })).toBe(expected);
    }
  });
});

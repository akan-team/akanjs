// Desktop: the shell asks the system and answers with its codes; their meaning is decided here.
// - macOS: LAContext (native/desktop/src/biometric.rs): Touch ID, and with allowDeviceCredential an Apple Watch or
//   the password as well. No entitlement and no usage text, unlike Face ID on iOS.
// - Windows: Windows Hello over the calling window (win/biometric.rs). Its prompt always takes the PIN too, so it
//   cannot answer a call for biometrics only.
// - Linux: refused in the manifest. polkit and fprintd ask for the user's login, not for an app.
import { AkanNativeError, type ErrorCode } from "../../../packages/core/src/index.ts";
import { defineDesktopPlugin, type DesktopContext } from "../../../packages/desktop/src/plugin.ts";
import type {
  AuthenticateOptions,
  BiometricApi,
  BiometricStatus,
  BiometricUnavailableReason,
  BiometryType,
} from "./index.ts";

/** LABiometryType. */
const MAC_TYPES: Readonly<Record<number, BiometryType>> = { 1: "fingerprint", 2: "face", 4: "iris" };

/** LAError.Code. */
const MAC_REASONS: Readonly<Record<number, BiometricUnavailableReason>> = {
  [-5]: "notEnrolled",
  [-7]: "notEnrolled",
  [-8]: "lockedOut",
};
const MAC_FAILURES: Readonly<Record<number, ErrorCode>> = {
  [-1]: "PERMISSION_DENIED",
  [-2]: "CANCELLED",
  [-3]: "CANCELLED",
  [-4]: "CANCELLED",
  [-5]: "PERMISSION_DENIED",
  [-6]: "UNSUPPORTED",
  [-7]: "PERMISSION_DENIED",
  [-8]: "PERMISSION_DENIED",
  [-9]: "CANCELLED",
  [-11]: "UNSUPPORTED",
  [-12]: "UNSUPPORTED",
  [-13]: "UNSUPPORTED",
  [-1004]: "CANCELLED",
};

export interface MacStatus {
  type: number;
  /** Why biometrics cannot be used, as LAError.Code; 0 when they can. */
  code: number;
  credential: boolean;
}

export const macStatus = ({ type, code, credential }: MacStatus): BiometricStatus => {
  const kind = MAC_TYPES[type] ?? "none";
  const status = { available: code === 0, type: kind, deviceCredential: credential };
  if (code === 0) return status;
  //? -6 (not available) with a sensor is a Mac whose lid is closed.
  return { ...status, reason: MAC_REASONS[code] ?? (code === -6 && kind === "none" ? "noHardware" : "unavailable") };
};

/** WINBIO_BIOMETRIC_TYPE. */
const WINDOWS_SENSORS: readonly (readonly [bit: number, type: BiometryType])[] = [
  [8, "fingerprint"],
  [2, "face"],
  [16, "iris"],
];

/** UserConsentVerifierAvailability. */
const WINDOWS_REASONS: Readonly<Record<number, BiometricUnavailableReason>> = {
  1: "noHardware",
  2: "notEnrolled",
  3: "denied",
};

/** UserConsentVerificationResult. */
const WINDOWS_FAILURES: Readonly<Record<number, readonly [code: ErrorCode, message: string]>> = {
  1: ["UNSUPPORTED", "Windows Hello is not on this PC"],
  2: ["PERMISSION_DENIED", "Windows Hello is not set up for this user"],
  3: ["PERMISSION_DENIED", "a policy turned Windows Hello off"],
  4: ["INTERNAL", "Windows Hello is busy"],
  5: ["PERMISSION_DENIED", "too many failed attempts"],
  6: ["CANCELLED", "the user cancelled"],
};

export interface WindowsStatus {
  /** UserConsentVerifierAvailability, or -1 where Windows has no Hello prompt for an app's window. */
  hello: number;
  /** The sensors of the PC, WINBIO_BIOMETRIC_TYPE bits. */
  sensors: number;
}

export const windowsStatus = ({ hello, sensors }: WindowsStatus): BiometricStatus => ({
  available: false,
  type: WINDOWS_SENSORS.find(([bit]) => (sensors & bit) !== 0)?.[1] ?? "none",
  reason: WINDOWS_REASONS[hello] ?? "unavailable",
  deviceCredential: hello === 0 || hello === 4,
});

const checked = (args: AuthenticateOptions): AuthenticateOptions => {
  const { reason, cancelTitle, allowDeviceCredential } = args ?? {};
  if (typeof reason !== "string" || reason === "")
    throw new AkanNativeError("INVALID_ARGS", "reason must be a non-empty string");
  if (cancelTitle !== undefined && typeof cancelTitle !== "string")
    throw new AkanNativeError("INVALID_ARGS", "cancelTitle must be a string");
  if (allowDeviceCredential !== undefined && typeof allowDeviceCredential !== "boolean")
    throw new AkanNativeError("INVALID_ARGS", "allowDeviceCredential must be a boolean");
  return { reason, cancelTitle, allowDeviceCredential };
};

export const createDesktopBiometric = (platform: NodeJS.Platform = process.platform) => {
  const windows = platform === "win32";
  let asking = false;

  const ask = async (args: Record<string, unknown>, ctx: DesktopContext) => {
    if (asking) throw new AkanNativeError("CANCELLED", "another authentication is in progress");
    const cancel = () =>
      void ctx
        .shell("biometric.cancel")
        .catch((error: unknown) => console.warn("[akan-native] biometric.cancel failed", error));
    asking = true;
    ctx.signal?.addEventListener("abort", cancel, { once: true });
    try {
      return (await ctx.shell("biometric.authenticate", args)) as { code: number; message?: string };
    } finally {
      asking = false;
      ctx.signal?.removeEventListener("abort", cancel);
    }
  };

  return defineDesktopPlugin<BiometricApi>({
    id: "biometric",
    methods: {
      async isAvailable(_args, ctx) {
        const status = await ctx.shell("biometric.status");
        return windows ? windowsStatus(status as WindowsStatus) : macStatus(status as MacStatus);
      },
      async authenticate(args, ctx) {
        const { reason, cancelTitle = "", allowDeviceCredential = false } = checked(args);
        if (windows && !allowDeviceCredential)
          throw new AkanNativeError(
            "UNSUPPORTED",
            "Windows Hello always takes its PIN as well: ask with allowDeviceCredential: true",
          );
        const { code, message } = await ask(
          windows ? { reason, window: ctx.window } : { reason, cancelTitle, credential: allowDeviceCredential },
          ctx,
        );
        if (code === 0) return;
        if (!windows) throw new AkanNativeError(MAC_FAILURES[code] ?? "INTERNAL", message || `LAError ${code}`);
        const [failure, text] = WINDOWS_FAILURES[code] ?? ["INTERNAL", `Windows Hello answered ${code}`];
        throw new AkanNativeError(failure, text);
      },
    },
  });
};

export default createDesktopBiometric();

// The App Sandbox, which every app of the Mac App Store runs in. `--sandbox` signs a build for it without a store or an
// account, so that an app's own test tells what stops working there.
// https://developer.apple.com/documentation/security/app-sandbox

import { closeSync, openSync, readSync } from "node:fs";
import type { PlistValue } from "./plist.ts";

const SANDBOX = "com.apple.security.app-sandbox";

/** Bun's JIT needs its right in the sandbox even without the hardened runtime: `bun:ffi` makes the app's window with it. */
const APP_RIGHTS: Record<string, PlistValue> = {
  [SANDBOX]: true,
  "com.apple.security.cs.allow-jit": true,
  "com.apple.security.network.client": true,
  //? A carried server listens on this computer's own address, which is a listening socket as any other.
  "com.apple.security.network.server": true,
  "com.apple.security.files.user-selected.read-write": true,
  "com.apple.security.print": true,
};

const USAGE_RIGHTS: Record<string, string> = {
  NSCameraUsageDescription: "com.apple.security.device.camera",
  NSMicrophoneUsageDescription: "com.apple.security.device.microphone",
  NSLocationUsageDescription: "com.apple.security.personal-information.location",
  NSLocationWhenInUseUsageDescription: "com.apple.security.personal-information.location",
  NSContactsUsageDescription: "com.apple.security.personal-information.addressbook",
  NSCalendarsUsageDescription: "com.apple.security.personal-information.calendars",
  NSBluetoothAlwaysUsageDescription: "com.apple.security.device.bluetooth",
};

/** The main executable's rights in the sandbox: every app's, those of its usage texts, then the app's own. */
export function sandboxEntitlements(
  infoPlist: Record<string, PlistValue>,
  extra: Record<string, PlistValue> = {},
): Record<string, PlistValue> {
  const asked = Object.keys(infoPlist).flatMap((key) => {
    const right = USAGE_RIGHTS[key];
    return right ? [[right, true] as const] : [];
  });
  return { ...APP_RIGHTS, ...Object.fromEntries(asked), ...extra };
}

/** A program the app starts takes exactly these two: with any other the system ends it as it starts. */
export const INHERITED_SANDBOX: Record<string, PlistValue> = { [SANDBOX]: true, "com.apple.security.inherit": true };

const MH_EXECUTE = 2;

/** Whether a Mach-O file is a program, not a library: only a program carries entitlements. */
export function isProgram(file: string): boolean {
  const head = Buffer.alloc(4096);
  const fd = openSync(file, "r");
  try {
    readSync(fd, head, 0, head.length, 0);
    const magic = head.readUInt32BE(0);
    if (magic === 0xcffaedfe || magic === 0xcefaedfe) return head.readUInt32LE(12) === MH_EXECUTE;
    //? A file for several CPUs holds one kind for all of them; the first one's offset is at 16 (64-bit: the low half at 20).
    if (magic !== 0xcafebabe && magic !== 0xcafebabf) return false;
    const slice = Buffer.alloc(16);
    readSync(fd, slice, 0, 16, head.readUInt32BE(magic === 0xcafebabe ? 16 : 20));
    return slice.readUInt32LE(12) === MH_EXECUTE;
  } finally {
    closeSync(fd);
  }
}

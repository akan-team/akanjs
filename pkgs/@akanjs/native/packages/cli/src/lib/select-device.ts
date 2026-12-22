import { androidDevices } from "../platforms/android-devices.ts";
import type { TargetPlatform } from "../platforms/index.ts";
import { iosDevices, physicalIosDevice } from "../platforms/ios-devices.ts";
import { AkanNativeError } from "./api-task.ts";
import type { Device, DeviceSelector } from "./launch.ts";
import type { IosBuild, IosSigning } from "./prepare.ts";

const plainName = (s: string) => s.replace(/[‘’]/g, "'").toLowerCase();

export async function selectDevice(
  platform: TargetPlatform,
  selector: DeviceSelector | undefined,
): Promise<string | undefined> {
  if (selector === undefined || typeof selector === "string") return selector;
  if (platform !== "ios" && platform !== "android")
    throw new AkanNativeError("DEVICE_FAILED", `a device is chosen on ios and android, not on ${platform}`);
  const all = platform === "ios" ? await iosDevices() : await androidDevices();
  const running = (d: Device) => d.state === "booted" || d.state === "connected";
  const found =
    "id" in selector
      ? all.find((d) => d.id === selector.id)
      : "name" in selector
        ? all.find((d) => plainName(d.name) === plainName(selector.name))
        : (all.find((d) => d.kind === selector.kind && running(d)) ??
          all.find((d) => d.kind === selector.kind && d.state === "shutdown"));
  const listed = all.map((d) => `${d.name} (${d.kind}, ${d.state})`).join(", ") || "none";
  if (!found)
    throw new AkanNativeError(
      "DEVICE_FAILED",
      `no ${platform} device matches ${JSON.stringify(selector)}; devices: ${listed}`,
    );
  const why: Partial<Record<Device["state"], string>> = {
    unpaired:
      "is not paired with this Mac: connect it, unlock it, trust this Mac, and open Xcode's Devices and Simulators window once",
    unavailable: "is out of reach: connect it with a cable or put it on the same network, and unlock it",
    unauthorized: "has not allowed USB debugging from this computer: confirm the prompt on the device",
    offline: "is offline for adb: reconnect it",
  };
  const problem = why[found.state];
  if (problem) throw new AkanNativeError("DEVICE_FAILED", `${found.name} ${problem}`);
  return found.id;
}

/** A paired iPhone by name or id means an iPhone build (O1-2, O4-4); anything else is a simulator unless `ios.device`. */
export async function iosTargets(
  platform: TargetPlatform,
  device: string | undefined,
  ios: { signing?: IosSigning; device?: boolean } | undefined,
): Promise<{ ios?: IosBuild }> {
  const iphone = platform === "ios" && device ? await physicalIosDevice(device) : null;
  if (iphone) return { ios: { device: true, signing: ios?.signing, target: { udid: iphone.udid, name: iphone.name } } };
  return ios?.device ? { ios: { device: true, signing: ios.signing } } : {};
}

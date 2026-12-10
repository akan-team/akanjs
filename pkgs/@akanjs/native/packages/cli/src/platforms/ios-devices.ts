// iOS simulators and paired iPhones: listing them, picking one, and booting a simulator (docs/research/ios.md §4.8).

import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { exec, execOrThrow } from "../lib/exec.ts";
import type { Device } from "../lib/launch.ts";
import { CliError, log, ToolchainError } from "../lib/log.ts";

export interface SimDevice {
  udid: string;
  name: string;
  state: string;
  runtime: string;
}

export async function simulators(): Promise<SimDevice[]> {
  const out = JSON.parse(
    (await execOrThrow(["xcrun", "simctl", "list", "devices", "available", "-j"], { echo: false })).stdout,
  ) as {
    devices: Record<string, { udid: string; name: string; state: string }[]>;
  };
  return Object.entries(out.devices).flatMap(([runtime, devices]) => devices.map((d) => ({ ...d, runtime })));
}

/** "com.apple.CoreSimulator.SimRuntime.iOS-26-5" → "26.5". */
const runtimeVersion = (runtime: string) => /iOS-(\d+(?:-\d+)*)$/.exec(runtime)?.[1]?.replaceAll("-", ".") ?? runtime;

export const simulatorDevice = (d: SimDevice): Device => ({
  platform: "ios",
  id: d.udid,
  name: d.name,
  kind: "simulator",
  os: runtimeVersion(d.runtime),
  state: d.state === "Booted" ? "booted" : "shutdown",
});

const plainName = (s: string) => s.replace(/[\u2018\u2019]/g, "'").toLowerCase();

/**
 * `wanted` (a simulator's name or UDID), else a booted iPhone, else the newest iOS runtime's iPhone,
 * else a new device (docs/research/ios.md §4.8). A name that matches no simulator is an error, not a
 * quiet fallback: it is often an iPhone that is not paired, or a typo.
 */
export async function ensureSimulator(wanted: string | undefined, headless: boolean): Promise<SimDevice> {
  const all = (await simulators()).filter((d) => d.runtime.includes("iOS"));
  const named = wanted ? all.find((d) => d.udid === wanted || plainName(d.name) === plainName(wanted)) : undefined;
  if (wanted && !named) {
    const phone = (await allPhysicalIosDevices()).find(
      (d) => d.id === wanted || d.udid === wanted || plainName(d.name) === plainName(wanted),
    );
    if (phone && !phone.paired)
      throw new CliError(
        `${phone.name} is not paired with this Mac: connect it, unlock it, trust this Mac, and open Xcode's Devices and Simulators window once`,
      );
    throw new CliError(
      `no simulator or paired iPhone called ${JSON.stringify(wanted)} (simulators: ${[...new Set(all.map((d) => d.name))].join(", ") || "none"})`,
    );
  }
  let device =
    named ??
    all.find((d) => d.state === "Booted" && d.name.startsWith("iPhone")) ??
    all.filter((d) => d.name.startsWith("iPhone")).sort((a, b) => b.runtime.localeCompare(a.runtime))[0];
  if (!device) {
    const runtimes = JSON.parse(
      (await execOrThrow(["xcrun", "simctl", "list", "runtimes", "-j"], { echo: false })).stdout,
    ) as {
      runtimes: {
        identifier: string;
        version: string;
        isAvailable: boolean;
        platform?: string;
        supportedDeviceTypes?: { identifier: string; name: string }[];
      }[];
    };
    const runtime = runtimes.runtimes
      .filter((r) => r.isAvailable && r.identifier.includes("iOS"))
      .sort((a, b) => b.version.localeCompare(a.version, undefined, { numeric: true }))[0];
    if (!runtime) throw new ToolchainError("no iOS simulator runtime installed (Xcode → Settings → Components)");
    const type = (runtime.supportedDeviceTypes ?? [])
      .filter((t) => t.name.startsWith("iPhone") && !t.name.includes("SE"))
      .at(-1);
    if (!type) throw new CliError(`no iPhone device type for ${runtime.identifier}`);
    log.step(`creating simulator ${type.name} (${runtime.version})`);
    const udid = (
      await execOrThrow(["xcrun", "simctl", "create", type.name, type.identifier, runtime.identifier], { echo: false })
    ).stdout.trim();
    device = { udid, name: type.name, state: "Shutdown", runtime: runtime.identifier };
  }
  if (device.state !== "Booted") {
    log.step(`booting ${device.name}`);
    await exec(["xcrun", "simctl", "boot", device.udid], { echo: false });
  }
  await execOrThrow(["xcrun", "simctl", "bootstatus", device.udid, "-b"], { echo: false });
  if (!headless) await exec(["open", "-a", "Simulator"], { echo: false });
  return { ...device, state: "Booted" };
}

export interface PhysicalIosDevice {
  /** devicectl's identifier. */
  id: string;
  name: string;
  udid: string;
  os: string;
  /** connected, disconnected (devicectl connects on demand), unavailable (not reachable). */
  tunnel: string;
}

/** Paired iPhones and iPads (`xcrun devicectl list devices`). */
export async function physicalIosDevices(): Promise<PhysicalIosDevice[]> {
  return (await allPhysicalIosDevices()).filter((d) => d.paired);
}

/** Every iPhone and iPad devicectl knows, paired or not. */
async function allPhysicalIosDevices(): Promise<(PhysicalIosDevice & { paired: boolean })[]> {
  const dir = mkdtempSync(join(tmpdir(), "akan-native-devices-"));
  try {
    const out = join(dir, "devices.json");
    const result = await exec(["xcrun", "devicectl", "list", "devices", "--json-output", out], { echo: false });
    if (result.code !== 0 || !existsSync(out)) return [];
    const devices = (JSON.parse(readFileSync(out, "utf8")).result?.devices ?? []) as {
      identifier: string;
      deviceProperties?: { name?: string; osVersionNumber?: string };
      hardwareProperties?: { udid?: string; platform?: string; reality?: string };
      connectionProperties?: { tunnelState?: string; pairingState?: string };
    }[];
    return devices
      .filter((d) => d.hardwareProperties?.reality === "physical" && d.hardwareProperties?.platform === "iOS")
      .map((d) => ({
        id: d.identifier,
        name: d.deviceProperties?.name ?? "",
        udid: d.hardwareProperties?.udid ?? "",
        os: d.deviceProperties?.osVersionNumber ?? "",
        tunnel: d.connectionProperties?.tunnelState ?? "",
        paired: d.connectionProperties?.pairingState === "paired",
      }));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** The paired device `wanted` names (its name, with ' or ’, its UDID or devicectl id), else null (a simulator then). */
export async function physicalIosDevice(wanted: string): Promise<PhysicalIosDevice | null> {
  return (
    (await physicalIosDevices()).find(
      (d) => d.id === wanted || d.udid === wanted || plainName(d.name) === plainName(wanted),
    ) ?? null
  );
}

export const phoneDevice = (d: PhysicalIosDevice & { paired?: boolean }): Device => ({
  platform: "ios",
  id: d.id,
  name: d.name,
  kind: "device",
  os: d.os,
  state: d.paired === false ? "unpaired" : d.tunnel === "unavailable" ? "unavailable" : "connected",
});

/** iOS simulators and iPhones (docs/api.md devices), booted and connected ones first. */
export async function iosDevices(): Promise<Device[]> {
  const sims = (await simulators()).filter((d) => d.runtime.includes("iOS")).map(simulatorDevice);
  const phones = (await allPhysicalIosDevices()).map(phoneDevice);
  const rank = (d: Device) => (d.state === "booted" || d.state === "connected" ? 0 : 1);
  return [...phones, ...sims].sort((a, b) => rank(a) - rank(b));
}

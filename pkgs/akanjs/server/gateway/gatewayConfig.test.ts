import { describe, expect, spyOn, test } from "bun:test";
import { tmpdir } from "node:os";
import path from "node:path";
import { UnixSocketPath } from "../lifecycle/unixSocketPath";
import { GatewayConfig } from "./gatewayConfig";

const serverPath = path.join(tmpdir(), "akan-gateway-config", "server.ts");
const configOf = (runtimeDir: string, replica = "0,0,1") => new GatewayConfig(serverPath, { runtimeDir, replica });
const socketOf = (config: GatewayConfig, idx: number) =>
  config.childUpstreamOf(idx, config.roleOf(idx)).http.socketPath;

describe("GatewayConfig child sockets", () => {
  test("names a child's socket with one length for every run and replica, carrying no pid", () => {
    const configs = Array.from({ length: 20 }, () => configOf("/srv/app/runtime", "0,0,100"));
    const names = configs.flatMap((config) =>
      Array.from({ length: 100 }, (_, idx) => path.basename(socketOf(config, idx))),
    );

    expect(new Set(names.map((name) => name.length))).toEqual(new Set([27]));
    for (const name of names) expect(name).toMatch(/^akan-child-[0-9a-f]{8}-\d{2}\.sock$/);
    expect(names.some((name) => name.includes(String(process.pid)))).toBe(false);
    expect(new Set(configs.map((config) => config.socketRunId)).size).toBe(configs.length);
  });

  test("keeps the sockets in a runtime folder whose paths fit", () => {
    const runtimeDir = path.resolve("/srv/app/runtime");
    const config = configOf(runtimeDir, "0,0,2");

    expect(config.childSocketDir).toBe(runtimeDir);
    expect(path.dirname(socketOf(config, 1))).toBe(runtimeDir);
  });

  test("holds every child's socket path under the Windows limit for a 150-character runtime folder", () => {
    const limit = spyOn(UnixSocketPath, "limitOf").mockReturnValue(107);
    try {
      const runtimeDir = path.join(tmpdir(), "w".repeat(150 - tmpdir().length - "/runtime".length - 1), "runtime");
      expect(runtimeDir).toHaveLength(150);
      for (let run = 0; run < 10; run++) {
        const config = configOf(runtimeDir, "1,1,10");

        expect(config.childSocketDir).toBe(UnixSocketPath.fallbackDirOf(runtimeDir));
        for (let idx = 0; idx < config.replica.total; idx++)
          expect(UnixSocketPath.lengthOf(socketOf(config, idx))).toBeLessThanOrEqual(107);
      }
    } finally {
      limit.mockRestore();
    }
  });

  test("decides the folder by the longest index it will spawn", () => {
    const limit = spyOn(UnixSocketPath, "limitOf").mockReturnValue(107);
    try {
      const root = path.resolve("/");
      const longest = path.basename(socketOf(configOf(root, "0,0,100"), 99)).length + 1;
      const runtimeDir = path.join(root, "r".repeat(107 - longest - root.length));

      expect(configOf(runtimeDir, "0,0,100").childSocketDir).toBe(runtimeDir);
      expect(configOf(runtimeDir, "0,0,101").childSocketDir).toBe(UnixSocketPath.fallbackDirOf(runtimeDir));
    } finally {
      limit.mockRestore();
    }
  });
});

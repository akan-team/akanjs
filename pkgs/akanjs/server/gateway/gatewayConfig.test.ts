import { describe, expect, spyOn, test } from "bun:test";
import { tmpdir } from "node:os";
import path from "node:path";
import { UnixSocketPath } from "../lifecycle/unixSocketPath";
import { GatewayConfig } from "./gatewayConfig";

const serverPath = path.join(tmpdir(), "akan-gateway-config", "server.ts");
const configOf = (runtimeDir: string, replica = "0,0,1") => new GatewayConfig(serverPath, { runtimeDir, replica });
const socketOf = (config: GatewayConfig, idx: number) =>
  config.childUpstreamOf(idx, config.roleOf(idx)).http.socketPath;

test("GatewayConfig hands a replica Bun's fetch cap raised, or the number the operator set", () => {
  const previous = process.env.BUN_CONFIG_MAX_HTTP_REQUESTS;
  const handed = () => configOf("/srv/app/runtime").childEnv(0, "all").BUN_CONFIG_MAX_HTTP_REQUESTS;
  try {
    delete process.env.BUN_CONFIG_MAX_HTTP_REQUESTS;
    expect(handed()).toBe("65535");
    process.env.BUN_CONFIG_MAX_HTTP_REQUESTS = "300";
    expect(handed()).toBe("300");
  } finally {
    if (previous === undefined) delete process.env.BUN_CONFIG_MAX_HTTP_REQUESTS;
    else process.env.BUN_CONFIG_MAX_HTTP_REQUESTS = previous;
  }
});

test("GatewayConfig hands its replicas one key for their own calls, new for every gateway, and none to a server without one", () => {
  const previous = process.env.AKAN_OWN_CALL_KEY;
  process.env.AKAN_OWN_CALL_KEY = "inherited";
  try {
    const config = configOf("/srv/app/runtime", "0,0,2");
    const keys = [0, 1].map((idx) => config.childEnv(idx, "all").AKAN_OWN_CALL_KEY);
    expect(keys).toEqual([config.ownCallKey, config.ownCallKey]);
    expect(config.ownCallKey).toMatch(/^[\w-]{43}$/);
    expect(config.ownCallKey).not.toBe(config.childEnv(0, "all").AKAN_CLIENT_REPORT_KEY);
    expect(configOf("/srv/app/runtime").ownCallKey).not.toBe(config.ownCallKey);
    const solo = new GatewayConfig(serverPath, { runtimeDir: "/srv/app/runtime", solo: true });
    expect(Object.keys(solo.childEnv(0, "all"))).not.toContain("AKAN_OWN_CALL_KEY");
  } finally {
    if (previous === undefined) delete process.env.AKAN_OWN_CALL_KEY;
    else process.env.AKAN_OWN_CALL_KEY = previous;
  }
});

test("GatewayConfig has a page's own call wait no longer than a timer takes", () => {
  const previous = process.env.AKAN_UPSTREAM_WAIT_MS;
  try {
    process.env.AKAN_UPSTREAM_WAIT_MS = "99999999999";
    expect(configOf("/srv/app/runtime").upstreamWaitMs).toBe(2 ** 31 - 1);
  } finally {
    if (previous === undefined) delete process.env.AKAN_UPSTREAM_WAIT_MS;
    else process.env.AKAN_UPSTREAM_WAIT_MS = previous;
  }
});

describe("GatewayConfig ports", () => {
  const names = ["PORT", "AKAN_WS_BASE_PORT"] as const;
  const withEnv = <T>(env: { [key in (typeof names)[number]]?: string }, run: () => T): T => {
    const previous = names.map((name) => [name, process.env[name]] as const);
    try {
      for (const name of names) delete process.env[name];
      Object.assign(process.env, env);
      return run();
    } finally {
      for (const [name, value] of previous)
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
    }
  };
  const portsOf = (env: Parameters<typeof withEnv>[0], replica = "0,0,1") =>
    withEnv(env, () => {
      const config = configOf("/srv/app/runtime", replica);
      const ws = Array.from(
        { length: config.replica.total },
        (_, idx) => config.childUpstreamOf(idx, config.roleOf(idx)).ws,
      );
      return [config.port, ...ws.map((upstream) => upstream?.port)];
    });

  test("a replica takes websockets at the port plus 10000 and its number", () => {
    expect(portsOf({}, "0,0,2")).toEqual([8282, 18_282, 18_283]);
    expect(portsOf({ PORT: "80" })).toEqual([80, 10_080]);
    expect(portsOf({ PORT: "55535" })).toEqual([55_535, 65_535]);
    expect(portsOf({ PORT: "9000", AKAN_WS_BASE_PORT: "9100" }, "1,1,1")).toEqual([9000, 9100, undefined, 9102]);
  });

  test("a replica whose port would lie past the last one there is takes any free one", () => {
    expect(portsOf({ PORT: "55536" })).toEqual([55_536, 0]);
    expect(portsOf({ PORT: "65535" }, "0,0,2")).toEqual([65_535, 0, 0]);
    expect(portsOf({ PORT: "55534" }, "0,0,3")).toEqual([55_534, 65_534, 65_535, 0]);
    expect(portsOf({ PORT: "9000", AKAN_WS_BASE_PORT: "65535" }, "0,0,2")).toEqual([9000, 65_535, 0]);
    expect(portsOf({ PORT: "9000", AKAN_WS_BASE_PORT: "0" }, "0,0,2")).toEqual([9000, 0, 0]);
  });

  test("an empty variable sets no port", () => {
    expect(portsOf({ PORT: "", AKAN_WS_BASE_PORT: " " })).toEqual([8282, 18_282]);
  });
});

describe("GatewayConfig child sockets", () => {
  test("names a child's socket by a random run id, with one length for every run and replica", () => {
    const configs = Array.from({ length: 20 }, () => configOf("/srv/app/runtime", "0,0,100"));
    const names = configs.flatMap((config) =>
      Array.from({ length: 100 }, (_, idx) => path.basename(socketOf(config, idx))),
    );

    expect(new Set(names.map((name) => name.length))).toEqual(new Set([27]));
    for (const name of names) expect(name).toMatch(/^akan-child-[0-9a-f]{8}-\d{2}\.sock$/);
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

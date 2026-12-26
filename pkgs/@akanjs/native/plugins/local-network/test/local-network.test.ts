import { dlopen, type Pointer } from "bun:ffi";
import { afterEach, describe, expect, test } from "bun:test";
import { closeSync, openSync } from "node:fs";
import { AkanNativeError } from "../../../packages/core/src/index.ts";
import { installMockHost, type MockHost } from "../../../packages/core/src/testing.ts";
import type { DesktopContext } from "../../../packages/desktop/src/plugin.ts";
import { browse, type DiscoveryEvents, parseAddress, parseTxt } from "../src/bonjour.ts";
import { createDesktopLocalNetwork } from "../src/desktop.ts";
import { discoverServices, localNetwork, type LocalService } from "../src/index.ts";

let host: MockHost | null = null;
const permissionsBefore = Object.getOwnPropertyDescriptor(navigator, "permissions");
afterEach(() => {
  host?.uninstall();
  host = null;
  if (permissionsBefore) Object.defineProperty(navigator, "permissions", permissionsBefore);
  else Reflect.deleteProperty(navigator, "permissions");
});

const printer: LocalService = {
  name: "Shop printer",
  type: "_ipp._tcp",
  host: "printer.local",
  port: 631,
  addresses: ["192.168.0.20"],
  txt: { rp: "ipp/print" },
};

const browserWith = (query: (descriptor: { name: string }) => Promise<unknown>) =>
  Object.defineProperty(navigator, "permissions", { value: { query }, configurable: true });

describe("local-network", () => {
  test("a browser that knows the permission tells its state, another one nothing", async () => {
    const asked: string[] = [];
    browserWith(async ({ name }) => {
      asked.push(name);
      return { state: "prompt" };
    });
    expect(await localNetwork.checkPermission()).toEqual({ access: "prompt" });
    expect(await localNetwork.requestPermission()).toEqual({ access: "prompt" });
    expect(asked).toEqual(["local-network", "local-network"]);
    browserWith(async () => {
      throw new TypeError("'local-network' is not a valid enum value of type PermissionName.");
    });
    expect(await localNetwork.checkPermission()).toEqual({ access: "unknown" });
  });

  test("the desktops: macOS tells no app the answer, Windows and Linux ask nothing", async () => {
    const ctx = {} as DesktopContext;
    for (const [platform, access] of [
      ["darwin", "unknown"],
      ["win32", "granted"],
      ["linux", "granted"],
    ] as const) {
      const { methods } = createDesktopLocalNetwork(platform);
      expect(await methods.checkPermission?.(undefined, ctx)).toEqual({ access });
      expect(await methods.requestPermission?.(undefined, ctx)).toEqual({ access });
    }
  });

  test("a phone's answer reaches the page, and so does a refusal of an app that never named it", async () => {
    host = installMockHost({
      platform: "android",
      plugins: {
        "local-network": {
          methods: {
            checkPermission: () => ({ access: "prompt-with-rationale" }),
            requestPermission: () => {
              throw new AkanNativeError("NOT_ALLOWED", "localNetwork.access");
            },
          },
        },
      },
    });
    expect(await localNetwork.checkPermission()).toEqual({ access: "prompt-with-rationale" });
    expect(await localNetwork.requestPermission().catch((e: { code?: string }) => e.code)).toBe("NOT_ALLOWED");
  });

  test("discoverServices: its own lists alone, and one stop", async () => {
    const started = Promise.withResolvers<{ id: string; type: string }>();
    const stopped = Promise.withResolvers<unknown>();
    let stops = 0;
    host = installMockHost({
      platform: "ios",
      plugins: {
        "local-network": {
          methods: {
            startDiscovery: (args) => started.resolve(args as { id: string; type: string }),
            stopDiscovery: (args) => {
              stops++;
              stopped.resolve(args);
            },
          },
          events: ["services", "discoveryError"],
        },
      },
    });
    const seen: LocalService[][] = [];
    const errors: string[] = [];
    const stop = discoverServices("_ipp._tcp", (services) => seen.push(services), {
      onError: ({ code }) => errors.push(code),
    });
    const { id, type } = await started.promise;
    expect(type).toBe("_ipp._tcp");
    host.emit("local-network", "services", { id, services: [printer] });
    host.emit("local-network", "services", { id: "another", services: [] });
    host.emit("local-network", "discoveryError", { id, code: "PERMISSION_DENIED", message: "denied" });
    host.emit("local-network", "discoveryError", { id: "another", code: "INTERNAL", message: "" });
    expect(seen).toEqual([[printer]]);
    expect(errors).toEqual(["PERMISSION_DENIED"]);
    stop();
    stop();
    expect(await stopped.promise).toEqual({ id });
    expect(stops).toBe(1);
    expect(host.subscriptions("local-network", "services")).toBe(0);
  });

  test("a type the config does not name, and a browser, are told to onError", async () => {
    const refusal = () =>
      new Promise<string>((resolve) => {
        discoverServices("_ipp._tcp", () => {}, { onError: ({ code }) => resolve(code) });
      });
    expect(await refusal()).toBe("UNSUPPORTED");
    expect(localNetwork.isSupported("pickService")).toBe(false);
    host = installMockHost({
      platform: "android",
      plugins: {
        "local-network": {
          methods: {
            startDiscovery: () => {
              throw new AkanNativeError("NOT_ALLOWED", "localNetwork.services");
            },
          },
          events: ["services", "discoveryError"],
        },
      },
    });
    expect(await refusal()).toBe("NOT_ALLOWED");
  });
});

describe("local-network on the desktop", () => {
  const desktop = () => {
    const running = new Map<string, DiscoveryEvents>();
    const emitted: unknown[] = [];
    const owned: (() => unknown)[] = [];
    const ctx = {
      window: 2,
      localServices: ["_ipp._tcp"],
      emit: (...event: unknown[]) => void emitted.push(event),
      document: { own: (dispose: () => unknown) => void owned.push(dispose) },
    } as unknown as DesktopContext;
    const look = (type: string, events: DiscoveryEvents) => {
      running.set(type, events);
      return () => void running.delete(type);
    };
    return { running, emitted, owned, ctx, look };
  };

  test("a discovery tells its own window, and ends with the page", async () => {
    const { running, emitted, owned, ctx, look } = desktop();
    const { methods } = createDesktopLocalNetwork("darwin", look);
    await methods.startDiscovery?.({ id: "a", type: "_ipp._tcp" }, ctx);
    running.get("_ipp._tcp")?.onServices([printer]);
    running.get("_ipp._tcp")?.onError(new AkanNativeError("PERMISSION_DENIED", "denied"));
    expect(emitted).toEqual([
      ["services", { id: "a", services: [printer] }, { window: 2 }],
      ["discoveryError", { id: "a", code: "PERMISSION_DENIED", message: "denied" }, { window: 2 }],
    ]);
    for (const dispose of owned) dispose();
    expect(running.size).toBe(0);
    await methods.startDiscovery?.({ id: "a", type: "_ipp._tcp" }, ctx);
    await methods.stopDiscovery?.({ id: "a" }, ctx);
    expect(running.size).toBe(0);
  });

  test("a type the config does not name, and a system without it, look for nothing", () => {
    const { running, ctx, look } = desktop();
    const start = (platform: NodeJS.Platform, type: string) => () =>
      createDesktopLocalNetwork(platform, look).methods.startDiscovery?.({ id: "a", type }, ctx);
    expect(start("darwin", "_http._tcp")).toThrow(expect.objectContaining({ code: "NOT_ALLOWED" }));
    expect(start("linux", "_ipp._tcp")).toThrow(expect.objectContaining({ code: "UNSUPPORTED" }));
    expect(running.size).toBe(0);
  });

  test("Bonjour's records: notes with and without a value, addresses of both kinds", () => {
    const entry = (value: string) => [value.length, ...Buffer.from(value)];
    expect(parseTxt(new Uint8Array([...entry("rp=ipp/print"), ...entry("a=b=c"), ...entry("flag"), 0]))).toEqual({
      rp: "ipp/print",
      a: "b=c",
      flag: "",
    });
    expect(parseAddress(new Uint8Array([16, 2, 0, 0, 192, 168, 0, 20]))).toBe("192.168.0.20");
    const v6 = [0xfd, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0x12];
    expect(parseAddress(new Uint8Array([28, 30, 0, 0, 0, 0, 0, 0, ...v6, 0, 0, 0, 0]))).toBe("fd00::12");
  });

  //? Announced and looked for on this computer alone: nothing goes to the network, and macOS asks nobody.
  test.skipIf(process.platform !== "darwin")(
    "macOS finds a printer that comes, and tells when it goes",
    async () => {
      const type = "_akantest._tcp";
      const announced = Bun.spawn(["dns-sd", "-lo", "-R", "Shop printer", type, "local", "8931", "rp=ipp/print"], {
        stdout: "ignore",
        stderr: "ignore",
      });
      const waiting = new Map([1, 0].map((count) => [count, Promise.withResolvers<LocalService[]>()]));
      const failed = Promise.withResolvers<never>();
      const stop = browse(
        type,
        { onServices: (services) => waiting.get(services.length)?.resolve(services), onError: failed.reject },
        0xffffffff,
      );
      const listOf = (count: number) => Promise.race([waiting.get(count)?.promise, failed.promise]);
      try {
        expect(await listOf(1)).toEqual([
          expect.objectContaining({ name: "Shop printer", type, port: 8931, txt: { rp: "ipp/print" } }),
        ]);
        announced.kill();
        expect(await listOf(0)).toEqual([]);
      } finally {
        announced.kill();
        stop();
      }
    },
    30_000,
  );

  test.skipIf(process.platform !== "darwin")(
    "macOS finds a device whose name is not UTF-8, and the others beside it",
    async () => {
      const system = dlopen("libSystem.B.dylib", {
        DNSServiceRegister: {
          args: ["ptr", "u32", "u32", "ptr", "ptr", "ptr", "ptr", "u16", "u16", "ptr", "ptr", "ptr"],
          returns: "i32",
        },
        DNSServiceRefDeallocate: { args: ["ptr"], returns: "void" },
      });
      const type = "_akantest3._tcp";
      const announce = (name: Buffer) => {
        const out = new BigUint64Array(1);
        const [bytes, kind] = [Buffer.concat([name, Buffer.alloc(1)]), Buffer.from(`${type}\0`)];
        const localOnly = 0xffffffff;
        expect(
          system.symbols.DNSServiceRegister(out, 0, localOnly, bytes, kind, null, null, 631, 0, null, null, null),
        ).toBe(0);
        return Number(out[0]) as Pointer;
      };
      const announced = [
        announce(Buffer.from("Büro", "latin1")),
        announce(Buffer.alloc(40, 0xfc)),
        announce(Buffer.from("Shop printer")),
      ];
      const found = Promise.withResolvers<string[]>();
      const stop = browse(
        type,
        {
          onServices: (services) => services.length === 3 && found.resolve(services.map(({ name }) => name)),
          onError: found.reject,
        },
        0xffffffff,
      );
      try {
        expect(await found.promise).toEqual(["B\ufffdro", "Shop printer", "\ufffd".repeat(40)]);
      } finally {
        stop();
        for (const each of announced) system.symbols.DNSServiceRefDeallocate(each);
        system.close();
      }
    },
    10_000,
  );

  //? The computer's Bonjour service starts again after a crash, and every connection to it ends.
  test.skipIf(process.platform !== "darwin")(
    "a device that left while macOS's Bonjour was away is off the list",
    async () => {
      const libc = dlopen("libSystem.B.dylib", { shutdown: { args: ["i32", "i32"], returns: "i32" } });
      const type = "_akantest2._tcp";
      const announced = Bun.spawn(["dns-sd", "-lo", "-R", "Shop printer", type, "local", "8931"], {
        stdout: "ignore",
        stderr: "ignore",
      });
      //? `browse` opens its socket next, under the number that is free now.
      const socket = openSync("/dev/null", "r");
      closeSync(socket);
      const lists: string[][] = [];
      const errors: string[] = [];
      const stop = browse(
        type,
        {
          onServices: (services) => lists.push(services.map(({ name }) => name)),
          onError: ({ code }) => errors.push(code),
        },
        0xffffffff,
      );
      const listOf = async (length: number) => {
        for (let i = 0; i < 100; i++) {
          if (lists.at(-1)?.length === length) return lists.at(-1);
          await Bun.sleep(100);
        }
        throw new Error(`no list of ${length} came: ${JSON.stringify(lists)}`);
      };
      try {
        expect(await listOf(1)).toEqual(["Shop printer"]);
        announced.kill();
        expect(libc.symbols.shutdown(socket, 2)).toBe(0);
        await listOf(0);
        expect(errors).toEqual(["INTERNAL"]);
      } finally {
        announced.kill();
        stop();
        libc.close();
      }
    },
    30_000,
  );
});

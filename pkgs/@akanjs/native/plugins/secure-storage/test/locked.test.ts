// Guarded secrets with a scripted shell: nothing here reaches a Keychain or shows a prompt.
import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AkanNativeError } from "../../../packages/core/src/index.ts";
import type { DesktopContext } from "../../../packages/desktop/src/plugin.ts";
import { createDesktopSecureStorage } from "../src/desktop.ts";

interface Call {
  op: string;
  args?: Record<string, unknown>;
}

const dir = mkdtempSync(join(tmpdir(), "akan-native-locked-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const service = "com.example.app.akan-native.secure-storage.locked";

const setup = (
  answer: (op: string, args?: Record<string, unknown>) => unknown,
  platform: NodeJS.Platform = "darwin",
) => {
  const calls: Call[] = [];
  const { methods } = createDesktopSecureStorage({ platform });
  const call = async (method: string, args?: unknown, signal?: AbortSignal): Promise<unknown> => {
    const ctx = {
      app: { id: "com.example.app", name: "Example", version: "1.0.0" },
      appDataDir: dir,
      signal,
      shell: async (op: string, args?: Record<string, unknown>) => {
        calls.push({ op, args });
        return answer(op, args);
      },
    } as unknown as DesktopContext;
    return (methods as Record<string, (args: unknown, ctx: DesktopContext) => unknown>)[method]?.(args, ctx);
  };
  const code = (method: string, args?: unknown, signal?: AbortSignal) =>
    call(method, args, signal).then(
      () => "resolved",
      (error: AkanNativeError) => error.code,
    );
  return { calls, call, code };
};

describe("guarded secrets on a Mac", () => {
  test("set, get, remove and clear reach a store of their own", async () => {
    const mac = setup((op) => (op === "locked.get" ? { code: 0, value: "s3cr3t" } : { code: 0 }));
    await mac.call("setLocked", { key: "vault", value: "s3cr3t" });
    expect(await mac.call("getLocked", { key: "vault", reason: "open your vault" })).toEqual({ value: "s3cr3t" });
    await mac.call("remove", { key: "vault" });
    await mac.call("clear");
    expect(mac.calls).toEqual([
      { op: "locked.set", args: { service, account: "vault", value: "s3cr3t" } },
      { op: "locked.get", args: { service, account: "vault", reason: "open your vault" } },
      { op: "locked.remove", args: { service, account: "vault" } },
      { op: "locked.remove", args: { service } },
    ]);
  });

  test("a key without a guarded secret is null", async () => {
    const mac = setup(() => ({ code: 0, value: null }));
    expect(await mac.call("getLocked", { key: "vault", reason: "open your vault" })).toEqual({ value: null });
  });

  test("what each code of the Keychain becomes", async () => {
    for (const [status, expected] of [
      [-128, "CANCELLED"],
      [-25293, "PERMISSION_DENIED"],
      [-25308, "PERMISSION_DENIED"],
      [-34018, "UNSUPPORTED"],
      [-50, "INTERNAL"],
    ] as const) {
      const mac = setup((op) => (op === "biometric.status" ? { credential: true } : { code: status }));
      expect(await mac.code("getLocked", { key: "vault", reason: "open your vault" })).toBe(expected);
      expect(await mac.code("setLocked", { key: "vault", value: "v" })).toBe(expected);
    }
  });

  test("a user without a password is told so, whatever the Keychain answered", async () => {
    const mac = setup((op) => (op === "biometric.status" ? { credential: false } : { code: -50 }));
    const refused = await mac.call("setLocked", { key: "vault", value: "v" }).catch((error: AkanNativeError) => error);
    expect(refused).toMatchObject({ code: "PERMISSION_DENIED", message: expect.stringContaining("password") });
  });

  test("without a profile, removing and clearing plain secrets works as before", async () => {
    const mac = setup(() => ({ code: -34018 }));
    expect(await mac.code("remove", { key: "token" })).toBe("resolved");
    expect(await mac.code("clear")).toBe("resolved");
  });

  test("arguments are looked at before anything is asked", async () => {
    const mac = setup(() => ({ code: 0 }));
    for (const args of [undefined, { key: "", value: "v" }, { key: "vault" }, { key: "vault", value: 1 }])
      expect(await mac.code("setLocked", args)).toBe("INVALID_ARGS");
    for (const args of [undefined, { key: "vault" }, { key: "vault", reason: "" }, { key: "", reason: "r" }])
      expect(await mac.code("getLocked", args)).toBe("INVALID_ARGS");
    expect(mac.calls).toEqual([]);
  });

  test("one prompt at a time, and a call that is given up takes its prompt away", async () => {
    let end: (answer: unknown) => void = () => undefined;
    const mac = setup((op) =>
      op === "locked.get"
        ? new Promise((resolve) => {
            end = resolve;
          })
        : null,
    );
    const controller = new AbortController();
    const first = mac.code("getLocked", { key: "a", reason: "r" }, controller.signal);
    expect(await mac.code("getLocked", { key: "b", reason: "r" })).toBe("CANCELLED");
    controller.abort();
    expect(mac.calls.map(({ op }) => op)).toEqual(["locked.get", "locked.cancel"]);
    end({ code: -128, value: null });
    expect(await first).toBe("CANCELLED");
    const next = mac.call("getLocked", { key: "a", reason: "r" });
    end({ code: 0, value: "v" });
    expect(await next).toEqual({ value: "v" });
  });
});

describe("a Mac keeps the order the page wrote in", () => {
  /** The shell answers from threads of its own: here the first write takes the longest. */
  const keychain = () => {
    const kept = new Map<string, string>();
    let wait = 40;
    const prompts: (() => void)[] = [];
    const mac = setup(async (op, args) => {
      if (op === "locked.cancel") return null;
      const { account, value } = args as { account?: string; value?: string };
      if (op === "locked.get") {
        const found = kept.get(account ?? "") ?? null;
        await new Promise<void>((resolve) => prompts.push(resolve));
        return { code: 0, value: found };
      }
      await Bun.sleep((wait -= 15));
      if (op === "locked.set") kept.set(account ?? "", value ?? "");
      else if (account === undefined) kept.clear();
      else kept.delete(account);
      return { code: 0 };
    });
    return { ...mac, kept, prompts };
  };

  test("the last value of a key stays, and a removal takes what was written before it", async () => {
    const mac = keychain();
    await Promise.all([
      mac.call("setLocked", { key: "vault", value: "old" }),
      mac.call("setLocked", { key: "vault", value: "new" }),
    ]);
    expect(mac.kept.get("vault")).toBe("new");
    const other = keychain();
    await Promise.all([other.call("setLocked", { key: "vault", value: "old" }), other.call("clear")]);
    expect([...other.kept]).toEqual([]);
  });

  test("a value is read after the writes before it, and no write waits for a prompt", async () => {
    const mac = keychain();
    const written = mac.call("setLocked", { key: "vault", value: "new" });
    const read = mac.call("getLocked", { key: "vault", reason: "open your vault" });
    await written;
    while (mac.prompts.length === 0) await Bun.sleep(1);
    await mac.call("setLocked", { key: "vault", value: "newer" });
    mac.prompts[0]?.();
    expect(await read).toEqual({ value: "new" });
  });

  test("a read that is given up while it waits for a write asks nobody", async () => {
    const mac = keychain();
    const controller = new AbortController();
    const written = mac.call("setLocked", { key: "vault", value: "new" });
    const read = mac.code("getLocked", { key: "vault", reason: "open your vault" }, controller.signal);
    controller.abort();
    await written;
    expect(await read).toBe("CANCELLED");
    expect(mac.calls.map(({ op }) => op)).toEqual(["locked.set", "locked.cancel"]);
  });

  test("a write that failed holds up none after it", async () => {
    const codes = [-50, 0];
    const mac = setup((op) => (op === "biometric.status" ? { credential: true } : { code: codes.shift() }));
    const written = [1, 2].map((n) => mac.code("setLocked", { key: "vault", value: `v${n}` }));
    expect(await Promise.all(written)).toEqual(["INTERNAL", "resolved"]);
  });
});

test("Windows and Linux refuse guarded secrets, and ask their shell for none", async () => {
  for (const platform of ["win32", "linux"] as const) {
    const desktop = setup(() => ({ code: 0 }), platform);
    expect(await desktop.code("setLocked", { key: "vault", value: "v" })).toBe("UNSUPPORTED");
    expect(await desktop.code("getLocked", { key: "vault", reason: "r" })).toBe("UNSUPPORTED");
    expect(await desktop.code("remove", { key: "vault" })).toBe("resolved");
    expect(desktop.calls).toEqual([]);
  }
});

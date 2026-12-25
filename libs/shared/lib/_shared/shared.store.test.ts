import { afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { configureTestEnv } from "akanjs/test";

let st: typeof import("../st").st;
let fetch: typeof import("../useClient").fetch;
let cnst: typeof import("../cnst");
const kept = new Map<string, string>();
const auths: (string | null | undefined)[] = [];
const env = { side: "client", renderMode: "csr" };

configureTestEnv();

beforeAll(async () => {
  const base = { ...(await import("akanjs/base")) };
  const client = await import("akanjs/client");
  const util = await import("@libs/util/webkit");
  const storageOf = {
    getItem: async (key: string) => kept.get(key) ?? null,
    setItem: async (key: string, value: string) => void kept.set(key, value),
    removeItem: async (key: string) => void kept.delete(key),
  };
  mock.module("@libs/util/webkit", () => ({ ...util, loadPushDeviceId: async () => "device-1" }));
  mock.module("akanjs/client", () => ({
    ...client,
    router: { push: () => undefined, refresh: () => undefined },
    setAuth: ({ jwt }: { jwt?: string | null }) => void auths.push(jwt),
    secretStorage: storageOf,
    clearStoredAuthToken: async () => undefined,
  }));
  ({ st } = await import("../st"));
  ({ fetch } = await import("../useClient"));
  cnst = await import("../cnst");
  mock.module("akanjs/base", () => ({ ...base, getEnv: () => ({ ...base.getEnv(), ...env }) }));
});

afterEach(() => {
  kept.clear();
  auths.length = 0;
});

describe("signing out of an app that keeps its refresh tokens itself", () => {
  const waysOut = [
    ["signoutUser", () => st.do.logout(), ["device-1", "member", "operator"]],
    ["signoutAdmin", () => st.do.signoutAdmin(), ["device-1", "operator", "member"]],
    ["leaveAndSignoutSelf", () => st.do.removeSelf({}), [null, "device-1", "operator"]],
  ] as const;
  for (const [endpoint, signOut, handed] of waysOut)
    test(`${endpoint} hands both tokens over, and the app keeps neither identity`, async () => {
      const { loadRefreshToken, saveRefreshToken } = await import("@libs/shared/webkit");
      await saveRefreshToken("user", "member");
      await saveRefreshToken("admin", "operator");
      st.set({ self: new cnst.User({ id: "0".repeat(24) }), me: new cnst.Admin({ id: "1".repeat(24) }) } as never);
      const asked = mock(async (..._args: unknown[]) => ({ jwt: "" }));
      Object.assign(fetch, { [endpoint]: asked, getSelf: async () => null });

      await signOut();

      expect(asked.mock.calls).toEqual([[...handed]]);
      expect(await Promise.all([loadRefreshToken("user"), loadRefreshToken("admin")])).toEqual([null, null]);
      expect(auths).toEqual([""]);
      expect([st.get().self.id, st.get().me.id].filter((id) => !!id)).toEqual([]);
    });
});

import { beforeAll, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";

const seen = { reloads: 0, patches: [] as object[] };
const held = { me: { id: "" }, self: { id: "" } };
const env = { renderMode: "ssr" };
let effects: (() => void)[] = [];

const draw = async (props: { selfId?: string | null; meId?: string | null }) => {
  const { Bridge } = await import("./Bridge");
  effects = [];
  Bridge(props);
  for (const effect of effects) effect();
};

beforeAll(async () => {
  class Blank {
    id = "";
    set(value: object) {
      return Object.assign(this, value);
    }
  }
  mock.module("react", () => ({ useEffect: (effect: () => void) => void effects.push(effect) }));
  const base = { ...(await import("akanjs/base")) };
  mock.module("akanjs/base", () => ({ ...base, getEnv: () => env }));
  mock.module("akanjs/webkit", () => ({ useFetch: () => ({ fulfilled: true, value: undefined }) }));
  const { ConstantRegistry } = await import("akanjs/constant");
  spyOn(ConstantRegistry, "getDatabase").mockReturnValue({ full: Blank } as never);
  mock.module("@libs/shared/client", () => ({
    cnst: { Admin: Blank },
    st: { get: () => held, set: (patch: object) => void (Object.keys(patch).length && seen.patches.push(patch)) },
  }));
  Object.assign(globalThis, { window: { location: { reload: () => (seen.reloads += 1) } } });
});

beforeEach(() => {
  Object.assign(seen, { reloads: 0, patches: [] });
  held.self.id = "";
  env.renderMode = "ssr";
});

describe("Auth.Bridge", () => {
  test("a page drawn for another account loads anew, so no store keeps the first one's records", async () => {
    await draw({ selfId: "a" });
    await draw({ selfId: "a" });
    expect(seen.reloads).toBe(0);
    await draw({ selfId: null });
    await draw({ selfId: "b" });
    expect(seen.reloads).toBe(1);
  });

  test("a native shell is left to finish its sign-in", async () => {
    env.renderMode = "csr";
    await draw({ selfId: "c" });
    expect(seen.reloads).toBe(0);
  });

  test("a page drawn for nobody forgets the person, and an account that could not be read does not", async () => {
    held.self.id = "a";
    await draw({ meId: undefined, selfId: "c" });
    expect(seen.patches).toEqual([]);
    await draw({ selfId: null });
    expect(seen.patches).toHaveLength(1);
  });
});

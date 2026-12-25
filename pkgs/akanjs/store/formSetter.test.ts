import { beforeAll, describe, expect, test } from "bun:test";
import { Int, SLICE_META } from "akanjs/base";
import { formSetterNames } from "akanjs/common";
import { ConstantRegistry, via } from "akanjs/constant";
import type { ClientSignal, FetchProxy } from "akanjs/fetch";
import { makeFormSetter } from "./action";
import { ownPostSetHook } from "./postSetHook";
import { store } from "./store";
import { StoreInstance } from "./storeInstance";
import { StoreRegistry } from "./storeRegistry";

const Input = via((f) => ({ title: f(String), toBiz: f(String).optional(), tags: f([String]) }));
const Obj = via(Input, () => ({}));
const Light = via(Obj, ["title"] as const, () => ({}));
const Full = via(Obj, Light, () => ({}));
const Insight = via(Full, (f) => ({ count: f(Int, { default: 0 }) }));
ConstantRegistry.buildModel("hookSheet", Input, Obj, Full, Light, Insight, {});

const WarnInput = via((f) => ({ toBiz: f(String).optional() }));
const WarnObj = via(WarnInput, () => ({}));
const WarnLight = via(WarnObj, ["toBiz"] as const, () => ({}));
const WarnFull = via(WarnObj, WarnLight, () => ({}));
const WarnInsight = via(WarnFull, (f) => ({ count: f(Int, { default: 0 }) }));
ConstantRegistry.buildModel("warnSheet", WarnInput, WarnObj, WarnFull, WarnLight, WarnInsight, {});

type Actions = { [key: string]: (...args: unknown[]) => unknown };

const contextOf = (extra: Actions = {}) => {
  const state: { [key: string]: { [key: string]: unknown } } = { hookSheetForm: { title: "", toBiz: null, tags: [] } };
  const actions = makeFormSetter("hookSheet", { serializedSignal: {} } as unknown as FetchProxy<unknown>);
  const ctx: Actions & { set: (recipe: unknown) => void; get: () => unknown } = {
    ...(actions as unknown as Actions),
    ...extra,
    set: (recipe: unknown) => {
      if (typeof recipe === "function") (recipe as (draft: typeof state) => void)(state);
      else Object.assign(state, recipe);
    },
    get: () => state,
  };
  return { ctx, state };
};

let names: ReturnType<typeof formSetterNames>;
beforeAll(() => {
  names = formSetterNames("HookSheet", "toBiz");
});

describe("generated field setter", () => {
  test("the setter writes the field with no hook declared", () => {
    const { ctx, state } = contextOf();

    ctx[names.setFieldOnModel]?.call(ctx, "acme");
    expect(state.hookSheetForm.toBiz).toBe("acme");
  });

  test("a _postSet hook runs after the write, so it reads the new value", () => {
    const seen: unknown[] = [];
    const { ctx, state } = contextOf({
      [ownPostSetHook("hookSheet", names.postSetField)]: function (this: { get: () => unknown }, value: unknown) {
        seen.push([value, (this.get() as { hookSheetForm: { toBiz: unknown } }).hookSheetForm.toBiz]);
        return undefined;
      },
    });

    ctx[names.setFieldOnModel]?.call(ctx, "acme");
    expect(seen).toEqual([["acme", "acme"]]);
    expect(state.hookSheetForm.toBiz).toBe("acme");
  });

  test("the hook can reach the other generated actions, which is what a cascade needs", () => {
    const { ctx, state } = contextOf({
      [ownPostSetHook("hookSheet", names.postSetField)]: function (this: Actions, value: unknown) {
        if (value) this.addTagsOnHookSheet?.call(this, [`from:${String(value)}`]);
        return undefined;
      },
    });

    ctx[names.setFieldOnModel]?.call(ctx, "acme");
    expect(state.hookSheetForm.tags).toEqual(["from:acme"]);
  });

  test("clearing the field runs the hook too, with null", () => {
    const seen: unknown[] = [];
    const { ctx } = contextOf({
      [ownPostSetHook("hookSheet", names.postSetField)]: (value: unknown) => void seen.push(value),
    });

    ctx[names.setFieldOnModel]?.call(ctx, null);
    expect(seen).toEqual([null]);
  });

  test("a hook is per field — writing another field does not run it", () => {
    const seen: unknown[] = [];
    const { ctx } = contextOf({
      [ownPostSetHook("hookSheet", names.postSetField)]: (value: unknown) => void seen.push(value),
    });

    ctx.setTitleOnHookSheet?.call(ctx, "unrelated");
    expect(seen).toEqual([]);
  });
});

describe("two models with a field of one name", () => {
  const signalOf = <RefName extends string>(refName: RefName) =>
    ({
      refName,
      _slice: { [SLICE_META]: {} },
      cnst: ConstantRegistry.getDatabase(refName),
      fetch: new Proxy({}, { get: () => async () => null }),
      serializedSignal: { prefix: refName, endpoint: {}, slice: { "": { args: [] } } },
      slices: [],
    }) as unknown as ClientSignal<RefName>;

  test("each store's hook runs for its own form, whichever store registers last", () => {
    const seen: string[] = [];
    class HookSheetStore extends store(signalOf("hookSheet"), () => ({})) {
      _postSetToBiz(value: unknown) {
        seen.push(`hookSheet:${value}`);
      }
      _postSetTitle(value: unknown) {
        seen.push(`title:${value}`);
      }
    }
    class WarnSheetStore extends store(signalOf("warnSheet"), () => ({})) {
      _postSetToBiz(value: unknown) {
        seen.push(`warnSheet:${value}`);
      }
    }
    const root = StoreRegistry.merge(
      "twoHooksRoot",
      StoreRegistry.register(HookSheetStore),
      StoreRegistry.register(WarnSheetStore),
    );
    const { do: actions } = new StoreInstance(root) as unknown as { do: Actions };

    actions.setToBizOnHookSheet?.("a");
    actions.setToBizOnWarnSheet?.("b");
    actions.setTitleOnHookSheet?.("c");
    expect(seen).toEqual(["hookSheet:a", "warnSheet:b", "title:c"]);
  });

  test("a model without a hook runs no other model's", () => {
    const seen: unknown[] = [];
    class HookSheetStore extends store(signalOf("hookSheet"), () => ({})) {}
    class WarnSheetStore extends store(signalOf("warnSheet"), () => ({})) {
      _postSetToBiz(value: unknown) {
        seen.push(value);
      }
    }
    const root = StoreRegistry.merge(
      "oneHookRoot",
      StoreRegistry.register(HookSheetStore),
      StoreRegistry.register(WarnSheetStore),
    );
    const { do: actions } = new StoreInstance(root) as unknown as { do: Actions };

    actions.setToBizOnHookSheet?.("a");
    expect(seen).toEqual([]);
  });
});

describe("post-set hook validation", () => {
  test("a misspelled hook field is named on the console", () => {
    const warned: string[] = [];
    const original = console.warn;
    console.warn = (message: string) => void warned.push(message);
    class WarnSheetStore extends store("warnSheet" as const, () => ({ warnSheetForm: {} })) {
      _postSetToBiz() {}
      _postSetToBizz() {}
    }
    StoreRegistry.register(WarnSheetStore);
    console.warn = original;
    expect(warned).toEqual(["[warnSheetStore] _postSetToBizz matches no field of warnSheet, so it will never run."]);
  });
});

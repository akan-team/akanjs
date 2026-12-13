import { describe, expect, test } from "bun:test";
import { FIELD_META, Int } from "akanjs/base";

import { FieldObjectCache } from "./fieldObjectCache";
import { FieldPlan } from "./fieldPlan";
import { defaultPlanOf } from "./getDefault";
import { via } from "./via";

describe("a lib model an app extends", () => {
  test("serves the app's fields after its default, plan and an instance were read before the app extended it", () => {
    const Input = via((field) => ({ name: field(String, { default: "lib" }) }));
    const Obj = via(Input, () => ({}));
    const Light = via(Obj, ["name"] as const, () => ({}));
    class Full extends via(Obj, Light, () => ({})) {}
    const Insight = via(Full, (field) => ({ count: field(Int, { default: 0 }) }));
    const lib = { Input, Obj, Light, Full, Insight };
    expect(lib.Input.getDefault()).toEqual({ name: "lib" });
    expect(Object.keys(lib.Full.getDefault())).not.toContain("nick");
    expect(defaultPlanOf(lib.Obj[FIELD_META]).shared.nick).toBeUndefined();
    expect(FieldPlan.of(lib.Input).entries.map((entry) => entry.key)).toEqual(["name"]);
    expect(new lib.Full().name).toBe("lib");
    expect(new lib.Light().name).toBe("lib");
    expect(lib.Insight.getDefault()).toMatchObject({ count: 0 });

    const AppInput = via((field) => ({ nick: field(String, { default: "app" }) }), lib.Input);
    const AppObject = via(AppInput, () => ({}), lib.Obj);
    const AppLight = via(AppObject, ["nick"] as const, () => ({}), lib.Light);
    class AppFull extends via(AppObject, AppLight, () => ({}), lib.Full) {}
    const AppInsight = via(AppFull, (field) => ({ total: field(Int, { default: 7 }) }), lib.Insight);

    expect(AppInput.getDefault()).toEqual({ name: "lib", nick: "app" });
    expect(new AppInput()).toMatchObject({ name: "lib", nick: "app" });
    expect(AppObject.getDefault()).toMatchObject({ name: "lib", nick: "app" });
    expect(new AppLight().nick).toBe("app");
    expect(new AppFull()).toMatchObject({ name: "lib", nick: "app" });
    expect(AppFull.getDefault()).toMatchObject({ name: "lib", nick: "app" });
    expect(AppInsight.getDefault()).toMatchObject({ count: 0, total: 7 });

    expect(lib.Input.getDefault() as object).toEqual({ name: "lib", nick: "app" });
    expect(FieldPlan.of(lib.Input).entries.map((entry) => entry.key)).toEqual(["name", "nick"]);
    expect(new lib.Full()).toMatchObject({ name: "lib", nick: "app" });
    expect(lib.Full.getDefault()).toMatchObject({ nick: "app" });
    expect(lib.Insight.getDefault()).toMatchObject({ count: 0, total: 7 });
  });

  test("recomputes whether a model resolves asynchronously once a scalar below it gains a resolve field", () => {
    const Child = via((field) => ({ label: field(String) }));
    const Parent = via((field) => ({ child: field(Child) }));
    expect(FieldPlan.of(Parent).resolvesAsync).toBe(false);
    const Related = via(
      via((field) => ({ title: field(String) })),
      () => ({}),
    );
    via((field) => ({ related: field(Related) }), Child);
    expect(FieldPlan.of(Parent).resolvesAsync).toBe(true);
  });
});

describe("FieldObjectCache", () => {
  test("builds once per field object and again after the object is extended in place", () => {
    const fieldObj = via((field) => ({ name: field(String) }))[FIELD_META];
    const extra = via((field) => ({ nick: field(String) }))[FIELD_META];
    let builds = 0;
    const keys = new FieldObjectCache((target) => {
      builds += 1;
      return Object.keys(target);
    });
    expect(keys.of(fieldObj)).toEqual(["name"]);
    expect(keys.of(fieldObj)).toEqual(["name"]);
    expect(builds).toBe(1);
    const generation = FieldObjectCache.generation;
    expect(FieldObjectCache.extend(fieldObj, extra)).toBe(fieldObj);
    expect(FieldObjectCache.generation).toBe(generation + 1);
    expect(keys.of(fieldObj)).toEqual(["name", "nick"]);
    expect(keys.of(extra)).toEqual(["nick"]);
    expect(builds).toBe(3);
  });
});

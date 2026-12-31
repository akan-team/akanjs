import { describe, expect, test } from "bun:test";
import {
  CLIENT_VALUE,
  FIELD_META,
  ID,
  type PrimitiveAgentFace,
  PrimitiveRegistry,
  PrimitiveScalar,
  SERVER_VALUE,
} from "akanjs/base";
import { formSetterNames } from "akanjs/common";
import { type ConstantField, ConstantRegistry, via } from "akanjs/constant";
import { FormFields } from "./formFields";

interface FieldNoteDoc {
  lines: string[];
}
class FieldNote extends PrimitiveScalar {
  static override refName = "FieldNote";
  static override [SERVER_VALUE]: FieldNoteDoc;
  static override [CLIENT_VALUE]: FieldNoteDoc;
  static override agent: PrimitiveAgentFace<FieldNoteDoc> = {
    schema: { type: "string" },
    read: (value) => value.lines.join("\n"),
  };
}
PrimitiveRegistry.register(FieldNote);

const Input = via((f) => ({
  title: f(String),
  body: f(FieldNote),
  drafts: f([FieldNote]),
  byLocale: f(Map, { of: FieldNote }),
}));
const Obj = via(Input, () => ({}));
const Light = via(Obj, ["title"] as const, () => ({}));
const Full = via(Obj, Light, () => ({}));
const Insight = via(Full, () => ({}));
ConstantRegistry.buildModel("fieldNotePage", Input, Obj, Full, Light, Insight, {});

const fields = Full[FIELD_META] as unknown as { [key: string]: ConstantField };

describe("FormFields with an agent-faced primitive", () => {
  test("publishes no setter shape for it, alone, in an array, or as a map's values", () => {
    expect(FormFields.schema(fields.body)).toBeNull();
    expect(FormFields.schema(fields.drafts)).toBeNull();
    expect(FormFields.schema(fields.byLocale)).toBeNull();
    expect(FormFields.schema(fields.title)).toEqual({ type: "string" });
  });

  test("leaves it out of the form patch, which the editor owning the field writes instead", () => {
    expect(FormFields.patchable("fieldNotePage").map(({ key }) => key)).toEqual(["title"]);
  });
});

describe("FormFields.checked of an id", () => {
  class Visit extends via((f) => ({ customer: f(ID), title: f(String) })) {}
  ConstantRegistry.buildScalar("formFieldsVisit", Visit, {});
  const Refs = via((f) => ({
    customer: f(ID),
    watchers: f([ID]),
    byRole: f(Map, { of: ID }),
    visits: f([Visit]),
  }));
  const refs = Refs[FIELD_META] as unknown as { [key: string]: ConstantField };
  const id = "6b364fc388074e29de7322b8";
  const told = (path: string) =>
    `Argument "${path}" of fillOrderForm must be the id of a record: 24 hexadecimal characters, never its name.`;
  const check = (key: string, value: unknown) => FormFields.checked("fillOrderForm", key, refs[key], value);

  test("tells a model that sent a record's name what the field takes, wherever the id stands", () => {
    expect(() => check("customer", "Kim Mina")).toThrow(told("customer"));
    expect(() => check("watchers", [id, "Kim Mina"])).toThrow(told("watchers[1]"));
    expect(() => check("byRole", { owner: "Kim Mina" })).toThrow(told("byRole.owner"));
    expect(() => check("visits", [{ customer: "Kim Mina" }])).toThrow(told("visits[0].customer"));
    expect(() => check("customer", 7)).toThrow('"customer" of fillOrderForm must be a string.');
  });

  test("takes an id as it is, and the empty one that clears the field", () => {
    expect(check("customer", id)).toBe(id);
    expect(check("customer", "")).toBe("");
    expect(check("watchers", [id])).toEqual([id]);
    expect(check("visits", [{ customer: id, title: "Kim Mina" }])).toEqual([{ customer: id, title: "Kim Mina" }]);
  });
});

describe("FormFields.ref", () => {
  test("finds the setter of a model registered after an earlier lookup, as a page loading a model later does", () => {
    expect(FormFields.ref(formSetterNames("FieldNotePage", "title").setFieldOnModel)?.refName).toBe("fieldNotePage");
    const LateInput = via((f) => ({ caption: f(String) }));
    const LateObj = via(LateInput, () => ({}));
    const LateLight = via(LateObj, ["caption"] as const, () => ({}));
    const LateFull = via(LateObj, LateLight, () => ({}));
    ConstantRegistry.buildModel(
      "lateNotePage",
      LateInput,
      LateObj,
      LateFull,
      LateLight,
      via(LateFull, () => ({})),
      {},
    );

    expect(FormFields.ref(formSetterNames("LateNotePage", "caption").setFieldOnModel)).toMatchObject({
      refName: "lateNotePage",
      key: "caption",
    });
  });
});

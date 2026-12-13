import { describe, expect, test } from "bun:test";
import { type Dayjs, enumOf, FIELD_META, Float, ID, Int } from "akanjs/base";
import {
  type ConstantFieldKind,
  type ExtractFieldInfoObject,
  type FieldBuilder,
  type FieldFlags,
  type FieldInfoObjectToFieldObject,
  type FieldResolver,
  via,
} from ".";

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type Assert<T extends true> = T;

class Tone extends enumOf("fieldInferenceTone", ["warm", "cool"] as const) {}

const PointInput = via((f) => ({
  x: f(Int, { default: 0 }),
  y: f(Float, { default: 0 }),
}));
const BadgeInput = via((f) => ({ label: f(String) }));
const BadgeObject = via(BadgeInput, () => ({}));
const BadgeLight = via(BadgeObject, ["label"] as const, () => ({}));

const buildKinds = (f: FieldBuilder) => ({
  text: f(String),
  int: f(Int),
  float: f(Float),
  flag: f(Boolean),
  at: f(Date),
  ref: f(ID),
  tone: f(Tone),
  tones: f([Tone]),
  texts: f([String]),
  grid: f([[Int]]),
  note: f(String).optional(),
  withDefault: f(Int, { default: 3 }),
  explicit: f<"a" | "b">(String),
  explicitNumber: f<number>(Int),
  settings: f(Map, { of: String }),
  point: f(PointInput),
  points: f([PointInput]),
  badge: f(BadgeLight),
  badges: f([BadgeLight]),
  visualText: f.visual(String),
  hiddenText: f.hidden(String),
  secretText: f.secret(String),
});
const buildResolved = (r: FieldResolver) => ({
  derived: r(Int),
  derivedNote: r(String).optional(),
});
type Kinds = ExtractFieldInfoObject<ReturnType<typeof buildKinds>>;
type KindFields = FieldInfoObjectToFieldObject<ReturnType<typeof buildKinds>>;
type Resolved = FieldInfoObjectToFieldObject<ReturnType<typeof buildResolved>>;

type _ValueAssertions = [
  Assert<Equal<Kinds["text"], string>>,
  Assert<Equal<Kinds["int"], number>>,
  Assert<Equal<Kinds["float"], number>>,
  Assert<Equal<Kinds["flag"], boolean>>,
  Assert<Equal<Kinds["at"], Dayjs>>,
  Assert<Equal<Kinds["ref"], string>>,
  Assert<Equal<Kinds["tone"], "warm" | "cool">>,
  Assert<Equal<Kinds["tones"], ("warm" | "cool")[]>>,
  Assert<Equal<Kinds["texts"], string[]>>,
  Assert<Equal<Kinds["grid"], number[][]>>,
  Assert<Equal<Kinds["note"], string | null>>,
  Assert<Equal<Kinds["withDefault"], number>>,
  Assert<Equal<Kinds["explicit"], "a" | "b">>,
  Assert<Equal<Kinds["explicitNumber"], number>>,
  Assert<Equal<Kinds["settings"], Map<string, string>>>,
  Assert<Equal<Kinds["point"], InstanceType<typeof PointInput>>>,
  Assert<Equal<Kinds["points"], InstanceType<typeof PointInput>[]>>,
  Assert<Equal<Kinds["badge"], InstanceType<typeof BadgeLight>>>,
  Assert<Equal<Kinds["badges"], InstanceType<typeof BadgeLight>[]>>,
  Assert<Equal<Kinds["visualText"], string>>,
  Assert<Equal<Kinds["hiddenText"], string>>,
  Assert<Equal<Kinds["secretText"], string | null>>,
];

type FlagsOf<Field extends { _flags: FieldFlags; nullable: boolean }> = {
  nullable: Field["nullable"];
  _isRelation: Field["_flags"]["relation"];
  _isEnum: Field["_flags"]["enum"];
  _isPrimitive: Field["_flags"]["primitive"];
  _isScalar: Field["_flags"]["scalar"];
  _isHidden: Field["_flags"]["hidden"];
  _isSecret: Field["_flags"]["secret"];
  _isMap: Field["_flags"]["map"];
};
type Flags<
  Nullable extends boolean,
  Relation extends boolean,
  Enum extends boolean,
  Primitive extends boolean,
  Scalar extends boolean,
  Hidden extends boolean,
  Secret extends boolean,
  IsMap extends boolean,
> = {
  nullable: Nullable;
  _isRelation: Relation;
  _isEnum: Enum;
  _isPrimitive: Primitive;
  _isScalar: Scalar;
  _isHidden: Hidden;
  _isSecret: Secret;
  _isMap: IsMap;
};
type _FlagAssertions = [
  Assert<Equal<FlagsOf<KindFields["text"]>, Flags<false, false, false, true, false, false, false, false>>>,
  Assert<Equal<FlagsOf<KindFields["note"]>, Flags<true, false, false, true, false, false, false, false>>>,
  Assert<Equal<FlagsOf<KindFields["tone"]>, Flags<false, false, true, false, false, false, false, false>>>,
  Assert<Equal<FlagsOf<KindFields["tones"]>, Flags<false, false, true, false, false, false, false, false>>>,
  Assert<Equal<FlagsOf<KindFields["settings"]>, Flags<false, false, false, false, false, false, false, true>>>,
  Assert<Equal<FlagsOf<KindFields["point"]>, Flags<false, false, false, false, true, false, false, false>>>,
  Assert<Equal<FlagsOf<KindFields["badge"]>, Flags<false, true, false, false, false, false, false, false>>>,
  Assert<Equal<FlagsOf<KindFields["badges"]>, Flags<false, true, false, false, false, false, false, false>>>,
  Assert<Equal<FlagsOf<KindFields["hiddenText"]>, Flags<false, false, false, true, false, true, false, false>>>,
  Assert<Equal<FlagsOf<KindFields["secretText"]>, Flags<true, false, false, true, false, false, true, false>>>,
  Assert<Equal<KindFields["text"]["fieldType"], "property">>,
  Assert<Equal<KindFields["visualText"]["fieldType"], "property">>,
  Assert<Equal<KindFields["hiddenText"]["fieldType"], "hidden">>,
  Assert<Equal<KindFields["secretText"]["fieldType"], "secret">>,
  Assert<Equal<Resolved["derived"]["fieldType"], "resolve">>,
  Assert<Equal<FlagsOf<Resolved["derivedNote"]>["nullable"], true>>,
  Assert<Equal<KindFields["withDefault"]["default"], number | ((doc: { id: string }) => number)>>,
  Assert<Equal<ConstantFieldKind, "property" | "hidden" | "secret" | "resolve">>,
];

const KindInput = via(buildKinds);
const KindObject = via(KindInput, (f) => ({ extra: f(String).optional() }));
const KindLight = via(KindObject, ["text", "tone", "badge"] as const, (r) => ({ summary: r(String) }));
const KindFull = via(KindObject, KindLight, (r) => ({ total: r(Int) }));
const KindInsight = via(KindFull, (f) => ({ warmCount: f(Int, { default: 0 }) }));
const KindExtended = via((f) => ({ added: f(Int) }), PointInput);

type _ModelAssertions = [
  Assert<Equal<(typeof KindInput)["_ModelType"], "input" | "scalar">>,
  Assert<Equal<(typeof KindObject)["_ModelType"], "object">>,
  Assert<Equal<(typeof KindLight)["_ModelType"], "light">>,
  Assert<Equal<(typeof KindFull)["_ModelType"], "full">>,
  Assert<Equal<(typeof KindInsight)["_ModelType"], "insight">>,
  Assert<Equal<(typeof KindExtended)["_ModelType"], "input">>,
  Assert<Equal<InstanceType<typeof KindObject>["extra"], string | null>>,
  Assert<Equal<InstanceType<typeof KindObject>["createdAt"], Dayjs>>,
  Assert<
    Equal<
      Exclude<keyof (typeof KindLight)["_OwnSchema"], "set">,
      "id" | "createdAt" | "updatedAt" | "removedAt" | "text" | "tone" | "badge" | "summary"
    >
  >,
  Assert<Equal<InstanceType<typeof KindFull>["total"], number>>,
  Assert<Equal<InstanceType<typeof KindFull>["summary"], string>>,
  Assert<Equal<InstanceType<typeof KindFull>["secretText"], string | null>>,
  Assert<Equal<InstanceType<typeof KindInsight>["count"], number>>,
  Assert<Equal<InstanceType<typeof KindInsight>["warmCount"], number>>,
  Assert<Equal<keyof (typeof KindExtended)["_OwnSchema"], "x" | "y" | "added">>,
  Assert<Equal<(typeof KindInput)["_OptionalKey"], "note" | "secretText">>,
  Assert<Equal<(typeof KindInput)["_RelationKey"], "badge" | "badges">>,
  Assert<Equal<(typeof KindInput)["_EnumKey"], "tone" | "tones">>,
  Assert<Equal<(typeof KindInput)["_ScalarKey"], "point" | "points">>,
  Assert<Equal<(typeof KindInput)["_MapKey"], "settings">>,
  Assert<Equal<(typeof KindInput)["_HiddenKey"], "hiddenText">>,
  Assert<Equal<(typeof KindInput)["_SecretKey"], "secretText">>,
  Assert<Equal<(typeof KindFull)["_RelationKey"], never>>,
];

describe("field inference", () => {
  test("the models the assertions above type still build", () => {
    expect(Object.keys(KindFull[FIELD_META])).toContain("total");
    expect(Object.keys(KindInsight[FIELD_META])).toEqual(["count", "warmCount"]);
  });
});

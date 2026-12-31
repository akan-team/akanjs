import { describe, expect, spyOn, test } from "bun:test";
import {
  Any,
  Binary,
  CLIENT_VALUE,
  type Dayjs,
  dayjs,
  DEFAULT_VALUE,
  type EnumInstance,
  enumOf,
  FIELD_META,
  Float,
  ID,
  ImageResult,
  Int,
  PrimitiveRegistry,
  PrimitiveScalar,
  ScalarError,
  SERVER_VALUE,
} from "akanjs/base";
import { deepObjectify } from "akanjs/common";
import { immerable, produce } from "immer";
import {
  type ConstantCls,
  ConstantField,
  ConstantRegistry,
  deserialize,
  deserializeValue,
  type DocumentModel,
  type ExtractFieldInfoObject,
  type FieldBuilder,
  type FieldInfoObjectToFieldObject,
  getDefault,
  immerify,
  makePurify,
  type NonFunctionalKeys,
  type PurifiedModel,
  serialize,
  serializeCarried,
  serializeValue,
  via,
  withSharedInstances,
} from ".";

const Role = enumOf("ConstantTestRole", ["admin", "user"] as const);

const CoordinateInput = via((f) => ({
  lat: f(Int, { default: 37 }),
  lng: f(Int, { default: 127 }),
}));
ConstantRegistry.buildScalar("constantTestCoordinate", CoordinateInput, { CoordinateInput });

const AddressInput = via((f) => ({
  city: f(String),
  zip: f(Int, { default: 10000 }),
  coordinate: f(CoordinateInput),
}));
ConstantRegistry.buildScalar("constantTestAddress", AddressInput, { AddressInput });

const ComplexInput = via((f) => ({
  settings: f(Map, { of: String }),
  cube: f([[[[Int]]]] as never),
  addressCube: f([[[AddressInput]]] as never),
  primaryAddress: f(AddressInput),
  addressBook: f(Map, { of: AddressInput as unknown as typeof PrimitiveScalar }),
}));
ConstantRegistry.buildScalar("constantTestComplex", ComplexInput, { ComplexInput });

const BooleanState = via((f) => ({
  enabled: f(Boolean),
}));
ConstantRegistry.buildScalar("constantTestBooleanState", BooleanState, { BooleanState });

// `isEnum` recognises the `class X extends enumOf(...) {}` shape every model writes, not the bare factory result.
class RoleKind extends enumOf("constantTestRoleKind", ["admin", "user"] as const) {}
const RoleState = via((f) => ({
  role: f(RoleKind),
  roles: f([RoleKind]),
}));
ConstantRegistry.buildScalar("constantTestRoleState", RoleState, { RoleState });

const UserInput = via((f) => ({
  name: f(String, { text: "title" }),
  age: f(Int, { default: 20 }),
  role: f(String, { default: "user", text: "filter" }),
  tags: f([String], { text: "tag" }),
  metadata: f(Map, { of: String }),
  password: f.secret(String),
}));
const UserObject = via(UserInput, (f) => ({
  note: f(String).optional(),
}));
const UserLight = via(UserObject, ["name", "role"] as const, (r) => ({
  profileText: r(String),
}));
class MethodUserLight extends via(UserObject, ["name", "role"] as const, (r) => ({
  profileText: r(String),
})) {
  hello() {
    return "hello" as const;
  }
}
const UserFull = via(UserObject, UserLight, (r) => ({
  addressLabel: r(String),
}));
const UserInsight = via(UserFull, (f) => ({
  activeCount: f(Int, { default: 0, accumulate: { role: "admin" } }),
}));
const userModel = ConstantRegistry.buildModel(
  "constantTestUser",
  UserInput,
  UserObject,
  UserFull,
  UserLight,
  UserInsight,
  { UserInput, UserObject, UserFull, UserLight, UserInsight, Role, statusLabel: "active" },
);

const TeamInput = via((f) => ({
  owner: f(UserLight),
  members: f([UserLight]),
}));
const TeamObject = via(TeamInput, (f) => ({
  title: f(String),
}));
const TeamLight = via(TeamObject, ["owner", "members", "title"] as const, (r) => ({}));
const TeamFull = via(TeamObject, TeamLight, (r) => ({}));
const TeamInsight = via(TeamFull, (f) => ({}));
ConstantRegistry.buildModel("constantTestTeam", TeamInput, TeamObject, TeamFull, TeamLight, TeamInsight, {
  TeamInput,
  TeamObject,
  TeamFull,
  TeamLight,
  TeamInsight,
});

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type Assert<T extends true> = T;

const buildTypeOptimizedFields = (f: FieldBuilder) => ({
  status: f(Role),
  related: f(UserLight),
  relatedList: f([UserLight]),
  metadataMap: f(Map, { of: String }),
  hiddenValue: f.hidden(String),
  secretValue: f.secret(String),
});
const buildRelationMethodFields = (f: FieldBuilder) => ({
  owner: f(MethodUserLight),
  members: f([MethodUserLight]),
});
const buildNumericFieldTypeChecks = (f: FieldBuilder) => ({
  int: f<number>(Int),
  float: f<number>(Float),
  // @ts-expect-error Number is not an Akan scalar; choose Int or Float explicitly.
  number: f(Number),
  // @ts-expect-error Number arrays must choose Int or Float explicitly.
  numberList: f([Number]),
  // @ts-expect-error Explicit number fields still need Int or Float.
  explicitNumber: f<number>(Number),
});
type TypeOptimizedFieldObject = FieldInfoObjectToFieldObject<ReturnType<typeof buildTypeOptimizedFields>>;
type TypeOptimizedInputRef = ConstantCls<
  ExtractFieldInfoObject<ReturnType<typeof buildTypeOptimizedFields>>,
  TypeOptimizedFieldObject
>;
type NumericFieldTypeCheckResult = ReturnType<typeof buildNumericFieldTypeChecks>;
type RelationMethodSchema = ExtractFieldInfoObject<ReturnType<typeof buildRelationMethodFields>>;
const TypeOptimizedExtendedInput = via(
  (f) => ({
    extraCount: f(Int),
  }),
  UserInput,
);

type _TypeOptimizedAssertions = [
  Assert<Equal<TypeOptimizedInputRef["_EnumKey"], "status">>,
  Assert<Equal<TypeOptimizedInputRef["_RelationKey"], "related" | "relatedList">>,
  Assert<Equal<TypeOptimizedInputRef["_MapKey"], "metadataMap">>,
  Assert<Equal<TypeOptimizedInputRef["_HiddenKey"], "hiddenValue">>,
  Assert<Equal<TypeOptimizedInputRef["_SecretKey"], "secretValue">>,
  Assert<
    Equal<
      keyof (typeof TypeOptimizedExtendedInput)["_OwnSchema"],
      "name" | "age" | "role" | "tags" | "metadata" | "password" | "extraCount"
    >
  >,
  Assert<Equal<keyof NumericFieldTypeCheckResult, "int" | "float" | "number" | "numberList" | "explicitNumber">>,
];
type _RelationMethodAssertions = [
  Assert<Equal<RelationMethodSchema["owner"], InstanceType<typeof MethodUserLight>>>,
  Assert<Equal<RelationMethodSchema["members"], InstanceType<typeof MethodUserLight>[]>>,
  Assert<Equal<ReturnType<RelationMethodSchema["owner"]["hello"]>, "hello">>,
  Assert<Equal<ReturnType<InstanceType<typeof MethodUserLight>["set"]>, InstanceType<typeof MethodUserLight>>>,
  Assert<Equal<DocumentModel<RelationMethodSchema>["owner"], string>>,
  Assert<Equal<DocumentModel<RelationMethodSchema>["members"], string[]>>,
  Assert<Equal<PurifiedModel<RelationMethodSchema>["owner"], string>>,
  Assert<Equal<Extract<NonFunctionalKeys<InstanceType<typeof MethodUserLight>>, "hello">, never>>,
  Assert<Equal<Extract<NonFunctionalKeys<InstanceType<typeof MethodUserLight>>, "name">, "name">>,
];
const HiddenFieldInput = via((f) => ({
  encoding: f.hidden(String),
  origin: f.hidden(String).optional(),
}));
type HiddenFieldInputDoc = DocumentModel<(typeof HiddenFieldInput)["_DatabaseSchema"]>;
type _HiddenFieldAssertions = [
  Assert<Equal<HiddenFieldInputDoc["encoding"], string>>,
  Assert<Equal<Pick<HiddenFieldInputDoc, "origin">, { origin?: string | undefined }>>,
];
type _UnknownModelAssertions = [
  Assert<Equal<PurifiedModel<unknown>, unknown>>,
  Assert<Equal<DocumentModel<unknown>, unknown>>,
];

const validUserId = "1234567890abcdef12345678";
const validChildId = "abcdefabcdefabcdefabcdef";
const complexInput = (input: Record<string, unknown>) => input as never;
const complexOf = (cube: number[][][][]) =>
  new ComplexInput(
    complexInput({
      settings: { theme: "dark" },
      cube,
      addressCube: [[[{ city: "Seoul", coordinate: { lat: 37, lng: 127 } }]]],
      primaryAddress: { city: "Jeju", coordinate: { lat: 33, lng: 126 } },
      addressBook: { home: { city: "Seoul", coordinate: { lat: 37, lng: 127 } } },
    }),
  );

const createUser = () =>
  new UserFull({
    id: validUserId,
    name: "Ada",
    age: 31,
    role: "admin",
    tags: ["founder", "engineer"],
    metadata: { locale: "ko" } as never,
    password: "secret",
    note: "hello",
    profileText: "Ada profile",
    addressLabel: "Seoul",
    createdAt: "2026-01-01T00:00:00.000Z" as never,
    updatedAt: "2026-01-02T00:00:00.000Z" as never,
  });

describe("via and ConstantField", () => {
  test("builds field metadata and default values", () => {
    expect(UserInput.modelType).toBe("input");
    expect(UserObject.modelType).toBe("object");
    expect(UserLight.modelType).toBe("light");
    expect(UserFull.modelType).toBe("full");
    expect(UserInsight.modelType).toBe("insight");

    const nameField = UserFull[FIELD_META].name;
    const metadataField = UserFull[FIELD_META].metadata;
    const passwordField = UserFull[FIELD_META].password;

    expect(nameField).toBeInstanceOf(ConstantField);
    expect(nameField.modelRef).toBe(String);
    expect(metadataField.isMap).toBe(true);
    expect(metadataField.of).toBe(String);
    expect(passwordField.fieldType).toBe("secret");
    expect(passwordField.select).toBe(false);

    expect(UserFull.getDefault()).toMatchObject({
      name: "",
      age: 20,
      role: "user",
      tags: [],
      metadata: undefined,
      note: null,
      addressLabel: "",
      password: null,
    });
    expect(UserFull.text.title.has("name")).toBe(true);
    expect(UserFull.text.tag.has("tags")).toBe(true);
    expect(UserFull.text.filter.has("role")).toBe(true);
  });

  test("takes the page's `Date` for the registered one after a fake clock replaced it", () => {
    const own = globalThis.Date;
    const Clock = class extends own {} as DateConstructor;
    globalThis.Date = Clock;
    try {
      const Visit = via((f) => ({
        at: f(Date),
        all: f([[Date]]),
        by: f(Map, { of: Date }),
      }));
      const { at, all, by } = Visit[FIELD_META];
      expect([at.modelRef, all.modelRef, by.of]).toEqual([own, own, own]);
      expect([at.isClass, all.arrDepth, Visit.children.size]).toEqual([false, 2, 0]);
      expect(dayjs.isDayjs(new Visit({ at: dayjs("2026-01-02") }).at)).toBe(true);
    } finally {
      globalThis.Date = own;
    }
  });
  test("defers a default thunk to the first getDefault call and runs it again at the next", () => {
    let calls = 0;
    const LazyInput = via((f) => ({
      token: f(String, {
        default: () => {
          calls += 1;
          return `token-${calls}`;
        },
      }),
    }));

    expect(calls).toBe(0);
    expect(LazyInput.getDefault().token).toBe("token-1");
    expect(LazyInput.getDefault().token).toBe("token-2");
    expect(calls).toBe(2);
  });

  test("crystalizes constructor input into typed runtime values", () => {
    const user = createUser();

    expect(user.createdAt.toISOString()).toBe(dayjs("2026-01-01T00:00:00.000Z").toISOString());
    expect(user.metadata).toBeInstanceOf(Map);
    expect(user.metadata.get("locale")).toBe("ko");

    user.set({ age: 32 });

    expect(user.age).toBe(32);

    const address = new AddressInput({ city: "Seoul" } as never);
    expect(address.city).toBe("Seoul");
    expect(address.zip).toBe(10000);
  });

  test("keeps map entries when re-crystalizing an already crystalized value", () => {
    const user = createUser();
    const copiedUser = new UserFull(user as never);

    expect(copiedUser.metadata).toBeInstanceOf(Map);
    expect(copiedUser.metadata.get("locale")).toBe("ko");

    const complex = new ComplexInput(
      complexInput({
        settings: { theme: "dark" },
        addressBook: { home: { city: "Seoul", zip: 12345, coordinate: { lat: 37, lng: 127 } } },
      }),
    ) as { settings: Map<string, string>; addressBook: Map<string, InstanceType<typeof AddressInput>> };
    const copiedComplex = new ComplexInput(complex as never) as typeof complex;

    expect(copiedComplex.settings.get("theme")).toBe("dark");
    expect(copiedComplex.addressBook.get("home")).toBeInstanceOf(AddressInput);
    expect(copiedComplex.addressBook.get("home")?.city).toBe("Seoul");
  });

  test("supports maps, deep nested objects, and high-dimensional arrays", () => {
    const cube = [
      [
        [
          [1, 2],
          [3, 4],
        ],
      ],
    ];
    const addressCube = [
      [
        [
          { city: "Seoul", zip: 12345, coordinate: { lat: 37, lng: 127 } },
          { city: "Busan", zip: 23456, coordinate: { lat: 35, lng: 129 } },
        ],
      ],
    ];
    const complex = new ComplexInput(
      complexInput({
        settings: { theme: "dark", locale: "ko" } as never,
        cube,
        addressCube,
        primaryAddress: { city: "Jeju", coordinate: { lat: 33, lng: 126 } },
        addressBook: {
          home: { city: "Seoul", zip: 12345, coordinate: { lat: 37, lng: 127 } },
          office: { city: "Pangyo", coordinate: { lat: 37, lng: 127 } },
        } as never,
      }),
    );
    const cubeField = ComplexInput[FIELD_META].cube;
    const addressCubeField = ComplexInput[FIELD_META].addressCube;
    const primaryAddressField = ComplexInput[FIELD_META].primaryAddress;
    const addressBookField = ComplexInput[FIELD_META].addressBook;

    expect(cubeField.arrDepth).toBe(4);
    expect(cubeField.modelRef).toBe(Int as unknown as typeof cubeField.modelRef);
    expect(addressCubeField.arrDepth).toBe(3);
    expect(addressCubeField.modelRef).toBe(AddressInput as unknown as typeof addressCubeField.modelRef);
    expect(addressCubeField.isScalar).toBe(true);
    expect(primaryAddressField.isClass).toBe(true);
    expect(primaryAddressField.isScalar).toBe(true);
    expect(addressBookField.isMap).toBe(true);
    expect(addressBookField.of).toBe(AddressInput as unknown as typeof addressBookField.of);

    const complexValue = complex as {
      settings: Map<string, string>;
      cube: number[][][][];
      primaryAddress: InstanceType<typeof AddressInput>;
      addressCube: InstanceType<typeof AddressInput>[][][];
      addressBook: Map<string, InstanceType<typeof AddressInput>>;
    };
    expect(complexValue.settings).toBeInstanceOf(Map);
    expect(complexValue.settings.get("theme")).toBe("dark");
    expect(complexValue.cube).toEqual(cube);
    expect(complexValue.primaryAddress).toBeInstanceOf(AddressInput);
    expect(complexValue.primaryAddress.coordinate).toBeInstanceOf(CoordinateInput);
    expect(complexValue.primaryAddress.zip).toBe(10000);
    expect(complexValue.addressCube[0][0][1]).toBeInstanceOf(AddressInput);
    expect(complexValue.addressCube[0][0][1].coordinate.lat).toBe(35);
    expect(complexValue.addressBook).toBeInstanceOf(Map);
    expect(complexValue.addressBook.get("office")?.zip).toBe(10000);
  });
});

describe("ConstantRegistry", () => {
  test("registers model refs and resolves model names", () => {
    expect(ConstantRegistry.getDatabase("constantTestUser")).toBe(userModel);
    expect(ConstantRegistry.getScalar("constantTestAddress").model).toBe(AddressInput as never);
    expect(ConstantRegistry.getRefName(UserFull)).toBe("constantTestUser");
    expect(ConstantRegistry.getModelName(UserInput)).toBe("ConstantTestUserInput");
    expect(ConstantRegistry.getModelName(UserObject)).toBe("ConstantTestUserObject");
    expect(ConstantRegistry.getModelName(UserLight)).toBe("LightConstantTestUser");
    expect(ConstantRegistry.getModelName(UserFull)).toBe("ConstantTestUser");
    expect(ConstantRegistry.getModelName(UserInsight)).toBe("ConstantTestUserInsight");
    expect(ConstantRegistry.getModelName(ID)).toBe("ID");
    expect(ConstantRegistry.value.get("statusLabel")).toBe("active");
  });

  test("a class nobody registered has no name, and asking for one is refused unless it may be missing", () => {
    class Unregistered extends via((field) => ({ name: field(String) })) {}
    expect(ConstantRegistry.has(Unregistered)).toBe(false);
    expect(ConstantRegistry.getRefName(Unregistered, { allowEmpty: true })).toBeUndefined();
    expect(() => ConstantRegistry.getRefName(Unregistered)).toThrow("No ref name for modelRef: Unregistered");
    expect(() => ConstantRegistry.getModelName(Unregistered)).toThrow("No ref name for modelRef: Unregistered");
  });

  test("records which app or lib registered each entry, first registrant first", () => {
    class OriginLibStatus extends enumOf("originLibStatus", ["on", "off"] as const) {}
    const OriginLibModel = via((field) => ({ name: field(String) }));
    const OriginAppModel = via((field) => ({ note: field(String) }), OriginLibModel);
    const OriginScalar = via((field) => ({ lat: field(Int) }));
    const build = (Model: typeof OriginLibModel, origin: string, exports: Record<string, unknown>) =>
      ConstantRegistry.buildModel("constantOriginItem", Model, Model, Model, Model, Model, exports, origin);

    build(OriginLibModel, "shared", { OriginLibStatus });
    build(OriginAppModel as unknown as typeof OriginLibModel, "shop", { OriginLibStatus });
    ConstantRegistry.buildScalar("constantOriginGeo", OriginScalar, {}, "shared");
    ConstantRegistry.buildScalar(
      "constantOriginGeo",
      via((field) => ({ lat: field(Int) })),
      {},
      "shop",
    );

    expect(ConstantRegistry.getOrigin("database", "constantOriginItem")).toEqual(["shared", "shop"]);
    expect(ConstantRegistry.getOrigin("enum", "originLibStatus")).toEqual(["shared"]);
    expect(ConstantRegistry.getOrigin("scalar", "constantOriginGeo")).toEqual(["shared", "shop"]);
    expect(ConstantRegistry.getOrigin("database", "constantTestUser")).toEqual([]);
    expect(() => ConstantRegistry.assertConsistentRefNames()).not.toThrow();
  });

  test("serializes and deserializes primitive and model values", () => {
    expect(ConstantRegistry.serialize(Int, 7 as never)).toBe(7 as never);
    expect(ConstantRegistry.deserialize(Int, "7")).toBe(7 as never);

    const user = createUser();
    const serialized = ConstantRegistry.serialize(UserFull, user);

    expect(serialized).toMatchObject({
      id: validUserId,
      name: "Ada",
      age: 31,
      role: "admin",
      tags: ["founder", "engineer"],
      metadata: { locale: "ko" },
    });
    expect(serialized.createdAt).toBeInstanceOf(Date);

    const deserialized = ConstantRegistry.deserialize(UserFull, serialized);

    expect(deserialized.createdAt.toISOString()).toBe(user.createdAt.toISOString());
    expect(deserialized.metadata).toEqual({ locale: "ko" } as never);
  });

  test("serializes a map through the value type it declares", () => {
    const start = dayjs("2026-01-02T03:04:05.000Z");
    const serialized = ConstantRegistry.serialize(Map, new Map([["start", start]]), false, Date) as unknown as {
      start: Date;
    };

    expect(serialized.start).toBeInstanceOf(Date);
    expect(serialized.start.toISOString()).toBe(start.toISOString());

    const restored = ConstantRegistry.deserialize(Map, serialized, false, Date) as unknown as Map<string, Dayjs>;

    expect(restored).toBeInstanceOf(Map);
    expect(restored.get("start")?.toISOString()).toBe(start.toISOString());
    expect(ConstantRegistry.deserialize(Map, { a: "1", b: "2" }, false, Int)).toEqual(
      new Map([
        ["a", 1],
        ["b", 2],
      ]) as never,
    );
    expect(() => ConstantRegistry.serialize(Map, new Map([["start", start]]))).toThrow("value type");
  });

  test("a map of lists builds, saves and travels like any other map", () => {
    const Shelf = via((f) => ({
      days: f(Map, { of: [Date] }),
      byTeam: f(Map, { of: [String] }),
      addresses: f(Map, { of: [AddressInput as unknown as typeof PrimitiveScalar] }),
    }));
    const day = "2026-01-02T03:04:05.000Z";
    const answer = { days: { a: [day] }, byTeam: { a: ["x", "y"] }, addresses: { a: [{ city: "Seoul" }] } };
    const shelf = new Shelf(answer as never);

    expect(shelf.byTeam).toEqual(new Map([["a", ["x", "y"]]]) as never);
    expect((shelf.days as unknown as Map<string, Dayjs[]>).get("a")?.[0]?.toISOString()).toBe(day);
    expect((shelf.addresses as unknown as Map<string, object[]>).get("a")?.[0]).toBeInstanceOf(AddressInput);
    expect(makePurify(Shelf)(shelf as never)).toMatchObject({ byTeam: { a: ["x", "y"] } });
    const sent = serialize(Shelf, 0, shelf, "object", {}) as unknown as { byTeam: unknown };
    expect(sent.byTeam).toEqual({ a: ["x", "y"] });
  });

  test("serializes a map inside a map's values, which JSON would write as an empty object", () => {
    class Tally extends via((f) => ({ counts: f(Map, { of: Int }), at: f(Date) })) {}
    ConstantRegistry.buildScalar("tally", Tally, { Tally });
    const Board = via((f) => ({
      tallies: f(Map, { of: Tally as unknown as typeof PrimitiveScalar }),
      rounds: f(Map, { of: [Tally as unknown as typeof PrimitiveScalar] }),
      days: f(Map, { of: Date }),
    }));
    const at = "2026-01-02T03:04:05.000Z";
    const tally = () => ({ counts: new Map([["a", 1]]), at: dayjs(at) });
    const wire = { counts: { a: 1 }, at };
    const board = { tallies: new Map([["x", tally()]]), rounds: new Map([["x", [tally()]]]), days: new Map() };
    const sent = { tallies: { x: wire }, rounds: { x: [wire] }, days: {} };

    for (const value of [board, new Board(board as never)])
      for (const type of ["object", "input"] as const)
        expect(JSON.parse(JSON.stringify(serialize(Board, 0, value, type, {})))).toEqual(sent);
  });

  test("serializes a map that toJSON made a plain object, as a stored relation's document is read", () => {
    const Room = via((f) => ({ reads: f(Map, { of: Int }) }));

    expect(serialize(Room, 0, { reads: { a: 1 } }, "object", {}) as unknown).toEqual({ reads: { a: 1 } });
    expect(serialize(Room, 0, { reads: new Map([["a", 1]]) }, "object", {}) as unknown).toEqual({ reads: { a: 1 } });
  });
});

describe("serialize, deserialize, purify, and immerify", () => {
  test("normalizes numeric boolean values from persisted rows", () => {
    expect(serialize(Boolean, 0, 1, "object", {}) as unknown as boolean).toBe(true);
    expect(serialize(Boolean, 0, 0, "object", {}) as unknown as boolean).toBe(false);
    expect(deserialize(Boolean, 0, 1, {}) as unknown as boolean).toBe(true);
    expect(deserialize(Boolean, 0, 0, {}) as unknown as boolean).toBe(false);
    expect(serialize(BooleanState, 0, { enabled: 1 }, "object", {}) as unknown as { enabled: boolean }).toEqual({
      enabled: true,
    });
    expect(serialize(BooleanState, 0, { enabled: 0 }, "object", {}) as unknown as { enabled: boolean }).toEqual({
      enabled: false,
    });
    expect(() => serialize(Boolean, 0, 2, "object", {})).toThrow("Invalid Boolean value: 2");
  });

  test("handles arrays and nullable values", () => {
    const serialized = serialize(String, 1, ["a", "b"], "object", {});
    expect(serialized).toEqual(["a", "b"] as never);
    expect(serialize(String, 0, null, "object", { nullable: true })).toBeNull();
    expect(() => serialize(String, 0, null, "object", { key: "name" })).toThrow('Missing value for "name" (String)');

    expect(deserialize(String, 1, ["a", "b"], {})).toEqual(["a", "b"] as never);
    expect(deserialize(String, 0, null, { nullable: true })).toBeNull();
    expect(() => deserialize(String, 0, null, { key: "name" })).toThrow('Missing value for "name" (String)');
    expect(() => deserialize(Int, 0, undefined, {})).toThrow(/^Missing value \(Int\)$/);
  });

  test("reads an answered scalar's optional map as null, and refuses what an answer or a caller left out", () => {
    const Tally = via((f) => ({
      name: f(String),
      open: f(Boolean, { default: false }),
      sums: f(Map, { of: Int }).optional(),
      byDay: f(Map, { of: Int }),
    }));
    ConstantRegistry.buildScalar("constantTestTally", Tally, { Tally });
    const whole = { name: "a", open: true, sums: null, byDay: { mon: 1 } };
    const read = (value: object) => deserialize(Tally, 0, value, {}) as unknown;
    expect(read(serialize(Tally, 0, { ...whole, sums: undefined }, "object", {}) as object)).toEqual(whole);
    expect(() => read({ ...whole, byDay: undefined })).toThrow('Missing value for "byDay" (Map)');
    expect(() => read({ ...whole, open: undefined })).toThrow('Missing value for "open" (Boolean)');
    expect(() => ConstantRegistry.deserialize(Tally, { name: "a", byDay: {} })).toThrow('Missing value for "open"');
  });

  test("a message names a type, never its source", () => {
    const NamedPlace = via((f) => ({ city: f(String) }));
    const NamedInput = via((f) => ({ avg: f(Float), place: f(NamedPlace), rates: f(Map, { of: Float }) }));
    ConstantRegistry.buildScalar("constantTestNamedPlace", NamedPlace, { NamedPlace });
    ConstantRegistry.buildScalar("constantTestNamed", NamedInput, { NamedInput });
    const whole = { avg: 1, place: { city: "Seoul" }, rates: new Map() };
    const messageOf = (patch: object) => {
      try {
        serialize(NamedInput, 0, { ...whole, ...patch }, "object", {});
        return "";
      } catch (error) {
        return (error as Error).message;
      }
    };
    expect(messageOf({})).toBe("");
    expect(messageOf({ avg: null })).toBe('Missing value for "avg" (Float)');
    expect(messageOf({ place: null })).toBe('Missing value for "place" (ConstantTestNamedPlace)');
    expect(messageOf({ rates: undefined })).toBe('Missing value for "rates" (Map)');
    class Unregistered {}
    for (const run of [serializeValue, deserializeValue])
      expect(() => run(Unregistered as never, 1)).toThrow(/function for Unregistered$/);
  });

  test("answers a model's primitive fields as serialize answers a lone primitive", () => {
    const PrimitiveFieldsInput = via((f) => ({
      name: f(String),
      nick: f(String).optional(),
      payload: f(Any),
      count: f(Int),
    }));
    ConstantRegistry.buildScalar("constantTestPrimitiveFields", PrimitiveFieldsInput, { PrimitiveFieldsInput });
    const serializeFields = (value: object) => serialize(PrimitiveFieldsInput, 0, value, "object", {});

    expect(serializeFields({ name: "a", nick: undefined, payload: { x: 1 }, count: 2 })).toEqual({
      name: "a",
      nick: null,
      payload: { x: 1 },
      count: 2,
    } as never);
    expect(() => serializeFields({ name: null, payload: 1, count: 2 })).toThrow('Missing value for "name"');
    expect(() => serializeFields({ name: "a", payload: null, count: 2 })).toThrow("Required Any value");
    expect(() => serialize(Any, 0, null, "object", {})).toThrow("Required Any value");
    expect(() => serializeFields({ name: "a", payload: 1, count: 1.5 })).toThrow("Invalid Int value: 1.5");
  });

  test("names the field a wrong value was refused in, through the value objects and lists that hold it", () => {
    const RefusedLine = via((f) => ({ amount: f(Int), at: f(Date).optional() }));
    ConstantRegistry.buildScalar("constantTestRefusedLine", RefusedLine, { RefusedLine });
    const RefusedBill = via((f) => ({
      title: f(String),
      first: f(RefusedLine),
      lines: f([RefusedLine]),
      pages: f([Int]),
    }));
    ConstantRegistry.buildScalar("constantTestRefusedBill", RefusedBill, { RefusedBill });
    const bill = { title: "a", first: { amount: 1 }, lines: [{ amount: 1 }], pages: [1] };
    const refusalOf = (run: () => unknown) => {
      try {
        run();
      } catch (error) {
        return error;
      }
      return null;
    };
    const send = (changed: object) => serialize(RefusedBill, 0, { ...bill, ...changed }, "input", {});

    expect(refusalOf(() => send({ first: { amount: 1.5 } }))).toBeInstanceOf(ScalarError);
    expect(() => send({ first: { amount: 1.5 } })).toThrow('Invalid Int value: 1.5 in "first.amount"');
    expect(() => send({ lines: [{ amount: 1 }, { amount: Number.NaN }] })).toThrow('value: NaN in "lines.amount"');
    expect(() => send({ pages: [1, "x"] })).toThrow('Invalid Int value: x in "pages"');
    expect(() => serializeCarried(RefusedBill as never, { first: { amount: 2.5 } })).toThrow('2.5 in "first.amount"');
    expect(() => send({ title: null })).toThrow('Missing value for "title" (String)');
    expect(send({})).toEqual({ ...bill, first: { amount: 1, at: null }, lines: [{ amount: 1, at: null }] } as never);
  });

  test("answers a blank-default String as the empty string it holds, and still drops one an input leaves blank", () => {
    const BlankTarget = via((f) => ({ ref: f(String, { default: "" }), note: f(String).optional() }));
    ConstantRegistry.buildScalar("constantTestBlankTarget", BlankTarget, { BlankTarget });
    const BlankHolder = via((f) => ({ name: f(String, { default: "" }), target: f(BlankTarget) }));
    ConstantRegistry.buildScalar("constantTestBlankHolder", BlankHolder, { BlankHolder });
    const roundTrip = (value: object) =>
      deserialize(BlankHolder, 0, JSON.parse(JSON.stringify(serialize(BlankHolder, 0, value, "object", {}))), {});

    expect(roundTrip({ name: "", target: { ref: "", note: "" } })).toEqual({
      name: "",
      target: { ref: "", note: "" },
    } as never);
    expect(roundTrip({ name: "", target: { ref: null, note: undefined } })).toEqual({
      name: "",
      target: { ref: null, note: null },
    } as never);
    expect(JSON.parse(JSON.stringify(serialize(String, 0, "", "object", { nullable: true })))).toBe("");
    expect(serialize(BlankHolder, 0, { name: "", target: { ref: "", note: "" } }, "input", {})).toEqual({
      name: undefined,
      target: { ref: undefined, note: undefined },
    } as never);
    expect(serialize(String, 0, "", "input", { nullable: true })).toBeUndefined();
  });

  test("refuses a value outside its enum wherever the enum was declared", () => {
    // `enumOf` erases to `String` in every argRef and modelRef, so without this the parser passed any string.
    expect(deserialize(String, 0, "admin", { enum: RoleKind as EnumInstance })).toBe("admin" as never);
    expect(deserialize(String, 1, ["admin", "user"], { enum: RoleKind as EnumInstance })).toEqual([
      "admin",
      "user",
    ] as never);
    expect(deserialize(String, 0, null, { nullable: true, enum: RoleKind as EnumInstance })).toBeNull();
    expect(() => deserialize(String, 0, "root", { key: "role", enum: RoleKind as EnumInstance })).toThrow(
      "not one of admin, user",
    );
    expect(() => deserialize(String, 1, ["admin", "root"], { key: "roles", enum: RoleKind as EnumInstance })).toThrow(
      "Invalid Enum Value",
    );
    // A field of a scalar carries its enum into the same check.
    expect(deserialize(RoleState, 0, { role: "user", roles: ["admin"] }, {})).toEqual({
      role: "user",
      roles: ["admin"],
    } as never);
    expect(() => deserialize(RoleState, 0, { role: "root", roles: [] }, {})).toThrow("Invalid Enum Value in role");
    // And the form path a store purifies before it sends, which answers an invalid form with `null`.
    expect(RoleState.purify({ role: "admin", roles: ["user"] })).toEqual({ role: "admin", roles: ["user"] });
    expect(RoleState.purify({ role: "root" as never, roles: [] })).toBeNull();
    expect(RoleState.purify({ role: "admin", roles: ["root" as never] })).toBeNull();
  });

  test("serializes and deserializes complex schema shapes", () => {
    const complex = complexOf([[[[1, 2, 3]]]]);

    const serialized = serialize(ComplexInput, 0, complex, "object", {});

    expect(serialized).toMatchObject({
      settings: { theme: "dark" },
      cube: [[[[1, 2, 3]]]],
      addressCube: [[[{ city: "Seoul", zip: 10000, coordinate: { lat: 37, lng: 127 } }]]],
      primaryAddress: { city: "Jeju", zip: 10000, coordinate: { lat: 33, lng: 126 } },
      addressBook: { home: { city: "Seoul", zip: 10000, coordinate: { lat: 37, lng: 127 } } },
    });

    const deserialized = deserialize(ComplexInput, 0, serialized, {}) as unknown as {
      settings: Record<string, string>;
      cube: number[][][][];
      addressCube: { coordinate: { lat: number; lng: number } }[][][];
      primaryAddress: { coordinate: { lng: number } };
      addressBook: Record<string, { coordinate: { lng: number } }>;
    };

    expect(deserialized.settings).toEqual({ theme: "dark" });
    expect(deserialized.cube).toEqual([[[[1, 2, 3]]]]);
    expect(deserialized.addressCube[0][0][0].coordinate.lat).toBe(37);
    expect(deserialized.primaryAddress.coordinate.lng).toBe(126);
    expect(deserialized.addressBook.home.coordinate.lng).toBe(127);
  });

  test("preserves resolved relation objects when serializing response objects", () => {
    const user = createUser();
    const team = new TeamFull({
      id: validChildId,
      owner: user,
      members: [user],
      title: "Core",
      createdAt: "2026-01-01T00:00:00.000Z" as never,
      updatedAt: "2026-01-02T00:00:00.000Z" as never,
    });

    const objectSerialized = serialize(TeamFull, 0, team, "object", {}) as unknown as {
      owner: { id: string; name: string };
      members: { id: string; name: string }[];
    };
    const inputSerialized = serialize(TeamFull, 0, team, "input", {}) as unknown as {
      owner: string;
      members: string[];
    };

    expect(objectSerialized.owner).toMatchObject({ id: validUserId, name: "Ada" });
    expect(objectSerialized.members[0]).toMatchObject({ id: validUserId, name: "Ada" });
    expect(inputSerialized.owner).toBe(validUserId);
    expect(inputSerialized.members).toEqual([validUserId]);
  });

  test("builds a relation once per deserialize pass and shares it across every row naming it", () => {
    const ownerObj = { id: validUserId, name: "Ada", age: 31, role: "admin", tags: [], addressLabel: "Seoul" };
    const rows = [
      { id: validChildId, title: "Core", owner: ownerObj, members: [ownerObj] },
      { id: validChildId, title: "Platform", owner: { ...ownerObj }, members: [{ ...ownerObj }] },
    ];

    const teams = deserialize(TeamFull, 1, rows, {
      convertFn: (value) => new TeamFull(value as never),
    }) as unknown as { owner: object; members: object[] }[];

    expect(teams[0].owner).toBeInstanceOf(UserLight);
    expect(teams[0].owner).toBe(teams[0].members[0]);
    expect(teams[0].owner).toBe(teams[1].owner);
    expect(teams[1].members[0]).toBe(teams[0].owner);
    // A second response is a second pass, so it does not reuse the first one's instances.
    const later = deserialize(TeamFull, 1, rows, {
      convertFn: (value) => new TeamFull(value as never),
    }) as unknown as { owner: object }[];
    expect(later[0].owner).not.toBe(teams[0].owner);
  });

  test("two scalars in one map stay apart though their `id` is the same, which names no document", () => {
    const Seat = via((field) => ({ id: field(String), row: field(Int) }));
    const Hall = via((field) => ({ seats: field(Map, { of: Seat }) }));
    ConstantRegistry.buildScalar("constantTestSeat", Seat, {});
    ConstantRegistry.buildScalar("constantTestHall", Hall, {});
    const { seats } = withSharedInstances(
      () => new Hall({ seats: new Map([1, 2].map((row) => [`s${row}`, { id: "aisle", row }])) } as never),
    );
    expect([...seats.values()].map((seat) => [seat.id, seat.row])).toEqual([
      ["aisle", 1],
      ["aisle", 2],
    ]);
  });

  test("keeps an already-crystalized relation instead of copying it", () => {
    const owner = new UserLight({ id: validUserId, name: "Ada" } as never);
    const team = new TeamFull({ id: validChildId, title: "Core", owner, members: [owner] } as never);

    expect(team.owner).toBe(owner);
    expect(team.members[0]).toBe(owner);
  });

  test("purifies valid input and rejects invalid values", () => {
    const user = createUser();
    const purified = UserFull.purify(user);

    expect(purified).toMatchObject({
      id: validUserId,
      name: "Ada",
      role: "admin",
      metadata: { locale: "ko" },
    });

    expect(UserFull.purify({ ...UserFull.getDefault(), id: "bad-user" })).toBeNull();
    expect(UserObject.purify({ id: validChildId } as never, true)).toBe(validChildId as never);
    expect(() => UserObject.purify({} as never, true)).toThrow("Invalid Value (No ID)");
  });

  test("purify holds a form to the limits the server's input check enforces", () => {
    const Limited = via((f) => ({
      rating: f(Int, { min: 1, max: 5 }),
      nickname: f(String, { maxlength: 4 }),
      email: f(String, { type: "email" }).optional(),
      tags: f([String], { minlength: 1, maxlength: 2 }),
    }));
    const form = (patch: object = {}) => ({ rating: 3, nickname: "kit", email: null, tags: ["a long tag"], ...patch });

    expect(Limited.purify(form() as never)).toEqual({ rating: 3, nickname: "kit", email: null, tags: ["a long tag"] });
    expect(Limited.purify(form({ email: "" }) as never)).toMatchObject({ email: null });
    expect(Limited.purify(form({ rating: 6 }) as never)).toBeNull();
    expect(Limited.purify(form({ rating: 0 }) as never)).toBeNull();
    expect(Limited.purify(form({ nickname: "kitty" }) as never)).toBeNull();
    expect(Limited.purify(form({ email: "kit" }) as never)).toBeNull();
    expect(Limited.purify(form({ tags: [] }) as never)).toBeNull();
    expect(Limited.purify(form({ tags: ["a", "b", "c"] }) as never)).toBeNull();
  });

  test("purifies complex schema shapes", () => {
    const complex = complexOf([[[[1]]]]);

    expect(ComplexInput.purify(complex)).toMatchObject({
      settings: { theme: "dark" },
      cube: [[[[1]]]],
      addressCube: [[[{ city: "Seoul", zip: 10000, coordinate: { lat: 37, lng: 127 } }]]],
      primaryAddress: { city: "Jeju", zip: 10000, coordinate: { lat: 33, lng: 126 } },
      addressBook: { home: { city: "Seoul", zip: 10000, coordinate: { lat: 37, lng: 127 } } },
    });

    expect(ComplexInput.purify({ ...ComplexInput.getDefault(), cube: [[1]] } as never)).toBeNull();
  });

  test("marks plain model objects as immerable recursively", () => {
    const user = createUser();
    const plain = serialize(UserFull, 0, user, "object", {}) as unknown as typeof user;
    const immered = immerify(UserFull as never, plain);

    expect((immered as unknown as Record<symbol, unknown>)[immerable]).toBe(true);
    const address = immerify(AddressInput as never, { city: "Seoul", zip: 12345 });
    expect((address as Record<symbol, unknown>)[immerable]).toBe(true);
  });

  test("keeps a Date field behind a prototype accessor that every field reader still reaches", () => {
    const user = createUser();
    const iso = "2026-01-01T00:00:00.000Z";

    expect(dayjs.isDayjs(user.createdAt)).toBe(true);
    expect(user.createdAt).toBe(user.createdAt);
    expect("createdAt" in user).toBe(true);
    expect(Object.keys(user)).not.toContain("createdAt");
    expect((JSON.parse(JSON.stringify(user)) as { createdAt: string }).createdAt).toBe(iso);
    expect(immerify(UserFull as never, user).createdAt.toISOString()).toBe(iso);
    expect((deepObjectify(user) as { createdAt: Dayjs }).createdAt.toISOString()).toBe(iso);
    expect(new UserFull().set(user as never).createdAt.toISOString()).toBe(iso);

    user.set({ createdAt: "2027-01-01T00:00:00.000Z" as never });
    expect(user.createdAt.toISOString()).toBe("2027-01-01T00:00:00.000Z");
    user.createdAt = dayjs("2028-01-01T00:00:00.000Z");
    expect(user.createdAt.toISOString()).toBe("2028-01-01T00:00:00.000Z");
  });

  test("says once which dates a spread copy of a record left out, and nothing of a whole one or a partial one", () => {
    const warn = spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      const user = createUser();
      new UserFull().set(user as never).set({ name: "Kim" } as never);
      new UserFull(serialize(UserFull, 0, user, "object", {}) as never);
      new UserFull(1 as never);
      expect(warn).not.toHaveBeenCalled();

      const copy = new UserFull().set({ ...user, name: "Kim" } as never);
      new UserFull({ ...user } as never);
      expect(copy.createdAt.isSame(user.createdAt)).toBe(false);
      const said = warn.mock.calls.map(([line]) => String(line));
      expect(said.filter((line) => line.includes("createdAt got no value"))).toHaveLength(1);
      expect(said.join("\n")).toContain("().set(record)");
    } finally {
      warn.mockRestore();
    }
  });

  test("writes a Date field on an immer draft copy-on-write and leaves a read-only draft as is", () => {
    const user = createUser();
    const untouched = produce(user, (draft) => {
      void draft.createdAt.format();
    });
    expect(untouched).toBe(user);

    const next = produce(user, (draft) => {
      draft.createdAt = dayjs("2030-01-01T00:00:00.000Z");
      draft.name = "Grace";
    });
    expect(next).toBeInstanceOf(UserFull);
    expect(next.createdAt.toISOString()).toBe("2030-01-01T00:00:00.000Z");
    expect(next.name).toBe("Grace");
    expect(user.createdAt.toISOString()).toBe("2026-01-01T00:00:00.000Z");
    expect(user.name).toBe("Ada");
  });

  test("evaluates a default thunk only for a field the source leaves out", () => {
    let calls = 0;
    const Stamp = via((f) => ({
      at: f(Date, {
        default: () => {
          calls += 1;
          return dayjs("2026-05-05T00:00:00.000Z");
        },
      }),
      label: f(String, { default: "x" }),
    }));

    const given = new Stamp({ at: "2026-01-01T00:00:00.000Z" } as never);
    expect(calls).toBe(0);
    expect(given.at.toISOString()).toBe("2026-01-01T00:00:00.000Z");

    const defaulted = new Stamp();
    expect(calls).toBe(1);
    expect(defaulted.at.toISOString()).toBe("2026-05-05T00:00:00.000Z");
    expect(defaulted.label).toBe("x");
  });
});

describe("Binary as a model field", () => {
  test("fails the class build, naming the File model as the way to store bytes", () => {
    expect(() => via((f) => ({ blob: f(Binary) }))).toThrow('Field "blob" is Binary, which is not storable');
    expect(() => via((f) => ({ blobs: f([Binary]) }))).toThrow('Field "blobs" is Binary, which is not storable');
    expect(() => via((f) => ({ blobs: f(Map, { of: Binary }) }))).toThrow("is Binary, which is not storable");
  });
});

describe("ImageResult as a model field", () => {
  test("fails the class build like Binary, since its base64 would ride every read of the row", () => {
    expect(() => via((f) => ({ shot: f(ImageResult) }))).toThrow('Field "shot" is ImageResult, which is not storable');
  });
});

interface OutlineDoc {
  root: { children: string[] };
}
class Outline extends PrimitiveScalar {
  static override refName = "Outline";
  static override [SERVER_VALUE]: OutlineDoc;
  static override [CLIENT_VALUE]: OutlineDoc;
  static override [DEFAULT_VALUE]: OutlineDoc = { root: { children: [] } };
}
PrimitiveRegistry.register(Outline);

describe("a primitive with a structured default", () => {
  const OutlinePage = via((f) => ({ title: f(String), outline: f(Outline) }));

  test("hands every filled object its own copy, the way an array default is", () => {
    const first = getDefault<{ outline: OutlineDoc }>(OutlinePage[FIELD_META]);
    const second = getDefault<{ outline: OutlineDoc }>(OutlinePage[FIELD_META]);
    first.outline.root.children.push("leaked");
    expect(second.outline).toEqual({ root: { children: [] } });
    expect(Outline[DEFAULT_VALUE]).toEqual({ root: { children: [] } });
  });

  test("a constructed instance does not share it either", () => {
    const first = new OutlinePage() as unknown as { outline: OutlineDoc };
    const second = new OutlinePage() as unknown as { outline: OutlineDoc };
    expect(first.outline).toEqual({ root: { children: [] } });
    expect(first.outline).not.toBe(second.outline);
  });

  test("an instance default such as a Dayjs is still shared, since only its own API changes it", () => {
    const DatedPage = via((f) => ({ at: f(Date) }));
    expect(getDefault<{ at: Dayjs }>(DatedPage[FIELD_META]).at).toBe(
      getDefault<{ at: Dayjs }>(DatedPage[FIELD_META]).at,
    );
  });
});

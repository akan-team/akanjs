import { describe, expect, mock, test } from "bun:test";
import { AsyncLocalStorage } from "node:async_hooks";
import { Any, dayjs, FIELD_META, ID, Int, LOADER_META, type PrimitiveScalar } from "akanjs/base";
import {
  ConstantRegistry,
  type DocumentModel,
  type FieldToValue,
  InputParser,
  type QueryOf,
  via,
} from "akanjs/constant";
import {
  by,
  convertAggregateMatch,
  createArrayElementLoader,
  createArrayLoader,
  createDocumentId,
  createDocumentQueryHelper,
  createLoader,
  createQueryLoader,
  type DatabaseCls,
  type DatabaseInstance,
  type DatabaseInstanceOf,
  DatabaseRegistry,
  DataLoader,
  DocumentQueryEvaluator,
  documentQueryHelper,
  type DocumentSaveOptions,
  DocumentSchema,
  encodeDocumentValue,
  fieldValueProblem,
  fillMissingFilterArgs,
  FilterQueryError,
  from,
  getFilterInfoByKey,
  getFilterMeta,
  getFilterSortByKey,
  getLoaderInfos,
  into,
  isBuiltQueryNode,
  isDocumentId,
  isDocumentQueryNode,
  type ModelCls,
  queryNodeProblem,
  resolveFilterQuery,
  sanitizeJson,
  type SchemaOf,
  splitFilterArgs,
} from ".";

type Equal<Left, Right> =
  (<Type>() => Type extends Left ? 1 : 2) extends <Type>() => Type extends Right ? 1 : 2 ? true : false;
type Expect<Type extends true> = Type;
type IsAny<Type> = 0 extends 1 & Type ? true : false;

const DocumentTestCoordinateInput = via((f) => ({
  lat: f(Int, { default: 37 }),
  lng: f(Int, { default: 127 }),
}));
ConstantRegistry.buildScalar("documentTestCoordinate", DocumentTestCoordinateInput, { DocumentTestCoordinateInput });

const DocumentTestAddressInput = via((f) => ({
  city: f(String),
  coordinate: f(DocumentTestCoordinateInput),
}));
ConstantRegistry.buildScalar("documentTestAddress", DocumentTestAddressInput, { DocumentTestAddressInput });

const DocumentTestItemInput = via((f) => ({
  ownerId: f(ID),
  title: f(String),
  score: f(Int, { default: 0 }),
  tags: f([String]),
  metadata: f(Map, { of: String }),
  scoreCube: f([[[Int]]] as never),
  addressCube: f([[[DocumentTestAddressInput]]] as never),
  primaryAddress: f(DocumentTestAddressInput),
  addressBook: f(Map, { of: DocumentTestAddressInput as unknown as typeof PrimitiveScalar }),
  archived: f(Boolean, { default: false }),
}));
const DocumentTestItemObject = via(DocumentTestItemInput, (f) => ({
  memo: f(String).optional(),
}));
const DocumentTestItemLight = via(DocumentTestItemObject, ["title", "score"] as const, (f) => ({
  searchText: f(String),
}));
const DocumentTestItemFull = via(DocumentTestItemObject, DocumentTestItemLight, (f) => ({
  ownerTitle: f(String),
}));
const DocumentTestItemInsight = via(DocumentTestItemFull, (f) => ({
  count: f(Int, { default: 0, accumulate: {} }),
  highScoreCount: f(Int, { default: 0, accumulate: { score: { gte: 10 } } }),
  taggedCount: f(Int, { default: 0, accumulate: { tags: { oneOf: ["featured", "urgent"] } } }),
}));
const documentTestItemModel = ConstantRegistry.buildModel(
  "documentTestItem",
  DocumentTestItemInput,
  DocumentTestItemObject,
  DocumentTestItemFull,
  DocumentTestItemLight,
  DocumentTestItemInsight,
  {
    DocumentTestItemInput,
    DocumentTestItemObject,
    DocumentTestItemFull,
    DocumentTestItemLight,
    DocumentTestItemInsight,
  },
);

class DocumentTestDocMixin {
  label() {
    const doc = this as unknown as { title: string; score: number };
    return `${doc.title}:${doc.score}`;
  }
}
const DocumentTestDocMixinRef = DocumentTestDocMixin as unknown as DatabaseCls<
  InstanceType<typeof DocumentTestDocMixin>
>;

class DocumentTestModelMixin {
  static schemaTouched = false;
  static modelKind() {
    return "document-test-model";
  }
  static _onSchema(schema: SchemaOf) {
    DocumentTestModelMixin.schemaTouched = true;
    schema.index({ ownerId: 1 });
  }
}
const DocumentTestModelMixinRef = DocumentTestModelMixin as unknown as ModelCls<{
  modelKind: () => string;
  schemaTouched: boolean;
}>;
const DocumentTestItemInputRef = DocumentTestItemInput as unknown as DatabaseCls<
  InstanceType<typeof DocumentTestItemInput>
>;
class DocumentTestItemInsightDoc extends by(DocumentTestItemInsight) {}

class LibFilter extends from(DocumentTestItemFull, (makeFilter) => ({
  query: {
    byOwner: makeFilter()
      .arg("ownerId", ID, { ref: "user" })
      .query((ownerId) => ({ ownerId })),
  },
  sort: {
    highScore: { score: -1 },
  },
})) {}

class DocumentTestFilter extends from(
  DocumentTestItemFull,
  (makeFilter) => ({
    query: {
      byTitle: makeFilter()
        .arg("title", String)
        .opt("archived", Boolean, { default: false })
        .query((title, archived, q) => q.all({ title }, q.when(archived !== undefined, { archived }))),
    },
    sort: {
      lowScore: { score: 1 },
    },
  }),
  LibFilter,
) {}

class DocumentTestDoc extends by(DocumentTestItemFull, DocumentTestDocMixinRef) {}
class DocumentTestParentDoc extends by(DocumentTestItemObject) {
  addRole(role: string) {
    void role;
    return this;
  }
  subRole(role: string) {
    void role;
    return this;
  }
  addBadgeCount() {
    return this;
  }
}
type DocumentTestParentDocContract = {
  id: string;
  title: string;
  addRole(role: string): unknown;
  subRole(role: string): unknown;
  addBadgeCount(): unknown;
};
const DocumentTestParentDocRef = DocumentTestParentDoc as unknown as DatabaseCls<DocumentTestParentDocContract>;
const documentTestParentDocs = [DocumentTestParentDocRef] as const;
const DocumentTestChildDocRef = by(DocumentTestItemFull, ...documentTestParentDocs);
type DocumentTestChildDocFromRef = DatabaseInstanceOf<typeof DocumentTestChildDocRef>;

class DocumentTestModel extends into(
  DocumentTestDoc,
  DocumentTestFilter,
  documentTestItemModel,
  (loader) => ({
    byOwner: loader.byField("ownerId", { archived: false }),
    byTags: loader.byArrayField("tags"),
    byOwnerTitle: loader.byQuery(["ownerId", "title"] as const),
  }),
  DocumentTestModelMixinRef,
) {}

class DocumentTestScalar extends by(DocumentTestItemInput) {}

class DocumentParentClassUserInput extends via((f) => ({
  nickname: f(String),
})) {}
class DocumentParentClassUserObject extends via(DocumentParentClassUserInput, (f) => ({
  roles: f([String]),
})) {}
class DocumentParentClassLightUser extends via(DocumentParentClassUserObject, ["nickname"] as const, (f) => ({})) {}
class DocumentParentClassUser extends via(DocumentParentClassUserObject, DocumentParentClassLightUser, (f) => ({})) {}

class DocumentSocialClassUserInput extends via(
  (f) => ({
    interests: f([String]),
  }),
  DocumentParentClassUserInput,
) {}
class DocumentSocialClassUserObject extends via(
  DocumentSocialClassUserInput,
  (f) => ({
    gender: f(String),
  }),
  DocumentParentClassUserObject,
) {}
class DocumentSocialClassLightUser extends via(
  DocumentSocialClassUserObject,
  ["nickname"] as const,
  (f) => ({}),
  DocumentParentClassLightUser,
) {}
class DocumentSocialClassUser extends via(
  DocumentSocialClassUserObject,
  DocumentSocialClassLightUser,
  (f) => ({}),
  DocumentParentClassUser,
) {}

class DocumentAppClassUserInput extends via(
  (f) => ({
    height: f(Int),
    languages: f([String]),
  }),
  DocumentSocialClassUserInput,
) {}
class DocumentAppClassUserObject extends via(
  DocumentAppClassUserInput,
  (f) => ({
    bloodType: f(String),
    education: f(String).optional(),
    location: f(String),
    lastLoginAt: f.hidden(Date, { default: () => dayjs(), example: dayjs() }),
  }),
  DocumentSocialClassUserObject,
) {}
class DocumentAppClassLightUser extends via(
  DocumentAppClassUserObject,
  ["nickname"] as const,
  (f) => ({}),
  DocumentSocialClassLightUser,
) {}
class DocumentAppClassUser extends via(
  DocumentAppClassUserObject,
  DocumentAppClassLightUser,
  (f) => ({}),
  DocumentSocialClassUser,
) {}
class DocumentAppClassUserInsight extends via(DocumentAppClassUser, (f) => ({})) {}
const documentAppClassUserModelInfo = ConstantRegistry.buildModel(
  "documentAppClassUser",
  DocumentAppClassUserInput,
  DocumentAppClassUserObject,
  DocumentAppClassUser,
  DocumentAppClassLightUser,
  DocumentAppClassUserInsight,
  {
    DocumentAppClassUserInput,
    DocumentAppClassUserObject,
    DocumentAppClassUser,
    DocumentAppClassLightUser,
    DocumentAppClassUserInsight,
  },
);
// `by` resolves the refName from ConstantRegistry, so an insight doc class cannot precede its buildModel call.
class DocumentAppClassUserInsightDoc extends by(DocumentAppClassUserInsight) {}
class DocumentAppClassUserDoc extends by(DocumentAppClassUser) {
  setEducation(education: string | undefined) {
    this.set({ education });
    return this;
  }
}
class DocumentAppClassUserFilter extends from(DocumentAppClassUser, () => ({ query: {}, sort: {} })) {}
class DocumentAppClassUserModel extends into(
  DocumentAppClassUserDoc,
  DocumentAppClassUserFilter,
  documentAppClassUserModelInfo,
  () => ({}),
) {}
const documentAppClassUserDatabase = DatabaseRegistry.buildModel(
  "documentAppClassUser",
  DocumentAppClassUserInput as unknown as DatabaseCls<InstanceType<typeof DocumentAppClassUserInput>>,
  DocumentAppClassUserDoc,
  DocumentAppClassUserModel,
  DocumentAppClassUserObject,
  DocumentAppClassUserInsightDoc,
  DocumentAppClassUserFilter,
);
const DocumentNoActionDocRef = class DocumentNoActionDoc {} as unknown as DatabaseCls<Record<string, never>>;
class DocumentAppClassUserDocWithNoActionParent extends by(DocumentAppClassUser, DocumentNoActionDocRef) {
  setEducation(education: string | undefined) {
    this.set({ education });
    return this;
  }
}

type DocumentTestModelGetReturn = Awaited<ReturnType<DocumentTestModel["getDocumentTestItem"]>>;
type _DocumentModelActionTypeAssertions = [
  Expect<Equal<IsAny<DocumentTestModelGetReturn>, false>>,
  Expect<Equal<DocumentTestModelGetReturn, DocumentTestDoc>>,
];
type _DocumentMethodInheritanceAssertions = [
  Expect<Equal<IsAny<DocumentTestChildDocFromRef["addRole"]>, false>>,
  Expect<Equal<"addRole" extends keyof DocumentTestChildDocFromRef ? true : false, true>>,
  Expect<Equal<"subRole" extends keyof DocumentTestChildDocFromRef ? true : false, true>>,
  Expect<Equal<"addBadgeCount" extends keyof DocumentTestChildDocFromRef ? true : false, true>>,
  Expect<DocumentTestChildDocFromRef extends DocumentTestParentDocContract ? true : false>,
];
type DocumentAppClassUserEndpointReturn = DocumentModel<FieldToValue<typeof DocumentAppClassUser>>;
type DocumentAppClassUserRegisteredDoc = (typeof documentAppClassUserDatabase)["_Doc"];
type _ExtendedViaClassDocumentSchemaAssertions = [
  Expect<Equal<IsAny<DocumentAppClassUserDoc>, false>>,
  Expect<Equal<IsAny<DocumentAppClassUserDocWithNoActionParent>, false>>,
  Expect<Equal<"height" extends keyof DocumentAppClassUserDoc ? true : false, true>>,
  Expect<Equal<"bloodType" extends keyof DocumentAppClassUserDoc ? true : false, true>>,
  Expect<Equal<"location" extends keyof DocumentAppClassUserDoc ? true : false, true>>,
  Expect<Equal<"languages" extends keyof DocumentAppClassUserDoc ? true : false, true>>,
  Expect<Equal<undefined extends DocumentAppClassUserDoc["lastLoginAt"] ? true : false, false>>,
  Expect<Equal<null extends DocumentAppClassUserDoc["lastLoginAt"] ? true : false, false>>,
  Expect<Equal<"setEducation" extends keyof DocumentAppClassUserDocWithNoActionParent ? true : false, true>>,
  Expect<Equal<"height" extends keyof DocumentAppClassUserRegisteredDoc ? true : false, true>>,
  Expect<Equal<"bloodType" extends keyof DocumentAppClassUserRegisteredDoc ? true : false, true>>,
  Expect<
    { height: number; bloodType: string; location: string; languages: string[] } extends Parameters<
      DocumentAppClassUserDoc["set"]
    >[0]
      ? true
      : false
  >,
  Expect<
    {
      height: number;
      bloodType: string;
      location: string;
      languages: string[];
    } extends Partial<DocumentAppClassUserRegisteredDoc>
      ? true
      : false
  >,
  Expect<DocumentAppClassUserDoc extends DocumentAppClassUserEndpointReturn ? true : false>,
];

describe("by, from, into, and DatabaseRegistry", () => {
  test("takes the names of its own fields, and an option handed on, in a save that refuses to overwrite", async () => {
    const save = mock(async (options?: object) => options);
    const doc = { set: () => doc, save } as unknown as DocumentTestDoc;
    const handedOn: DocumentSaveOptions = { refuseOverwrite: true };
    await doc.save(handedOn);
    await doc.set({ memo: "read" }).save({ refuseOverwrite: ["title", "archived"] });
    // @ts-expect-error a field the model has not
    await doc.save({ refuseOverwrite: ["nowhere"] });
    // @ts-expect-error every write moves it, so no save would be let through
    await doc.save({ refuseOverwrite: ["updatedAt"] });
    expect(save.mock.calls.map(([options]) => options)).toEqual([
      handedOn,
      { refuseOverwrite: ["title", "archived"] },
      { refuseOverwrite: ["nowhere"] },
      { refuseOverwrite: ["updatedAt"] },
    ]);
  });

  test("builds document classes with constant metadata and mixed methods", () => {
    const doc = Object.assign(new DocumentTestDoc(), { title: "Alpha", score: 7 });
    const metadataField = DocumentTestDoc[FIELD_META].metadata;
    const scoreCubeField = DocumentTestDoc[FIELD_META].scoreCube;
    const addressCubeField = DocumentTestDoc[FIELD_META].addressCube;
    const primaryAddressField = DocumentTestDoc[FIELD_META].primaryAddress;
    const addressBookField = DocumentTestDoc[FIELD_META].addressBook;

    expect(DocumentTestDoc.refName).toBe("documentTestItem");
    expect(DocumentTestDoc[FIELD_META].title.modelRef).toBe(String);
    expect(metadataField.isMap).toBe(true);
    expect(metadataField.of).toBe(String);
    expect(scoreCubeField.arrDepth).toBe(3);
    expect(scoreCubeField.modelRef).toBe(Int as unknown as typeof scoreCubeField.modelRef);
    expect(addressCubeField.arrDepth).toBe(3);
    expect(addressCubeField.modelRef).toBe(DocumentTestAddressInput as unknown as typeof addressCubeField.modelRef);
    expect(addressCubeField.isScalar).toBe(true);
    expect(primaryAddressField.isClass).toBe(true);
    expect(primaryAddressField.isScalar).toBe(true);
    expect(addressBookField.isMap).toBe(true);
    expect(addressBookField.of).toBe(DocumentTestAddressInput as unknown as typeof addressBookField.of);
    expect(doc.label()).toBe("Alpha:7");
  });

  test("validates deep nested document fixture values", () => {
    const doc = new DocumentTestItemFull({
      ownerId: "1234567890abcdef12345678",
      title: "Complex",
      score: 9,
      tags: ["deep"],
      metadata: { locale: "ko", mode: "dark" } as never,
      scoreCube: [
        [
          [1, 2],
          [3, 4],
        ],
      ] as never,
      addressCube: [
        [
          [
            { city: "Seoul", coordinate: { lat: 37, lng: 127 } },
            { city: "Busan", coordinate: { lat: 35, lng: 129 } },
          ],
        ],
      ] as never,
      primaryAddress: { city: "Jeju", coordinate: { lat: 33, lng: 126 } } as never,
      addressBook: {
        home: { city: "Seoul", coordinate: { lat: 37, lng: 127 } },
        office: { city: "Pangyo", coordinate: { lat: 37, lng: 127 } },
      } as never,
    } as never) as InstanceType<typeof DocumentTestItemFull> & {
      metadata: Map<string, string>;
      scoreCube: number[][][];
      addressCube: InstanceType<typeof DocumentTestAddressInput>[][][];
      primaryAddress: InstanceType<typeof DocumentTestAddressInput>;
      addressBook: Map<string, InstanceType<typeof DocumentTestAddressInput>>;
    };
    const scoreCube = doc.scoreCube as number[][][];
    const addressCube = doc.addressCube as InstanceType<typeof DocumentTestAddressInput>[][][];

    expect(doc.metadata).toBeInstanceOf(Map);
    expect(doc.metadata.get("mode")).toBe("dark");
    expect(scoreCube[0][1][1]).toBe(4);
    expect(doc.primaryAddress).toBeInstanceOf(DocumentTestAddressInput);
    expect(doc.primaryAddress.coordinate).toBeInstanceOf(DocumentTestCoordinateInput);
    expect(addressCube[0][0][1]).toBeInstanceOf(DocumentTestAddressInput);
    expect(addressCube[0][0][1].coordinate.lat).toBe(35);
    expect(doc.addressBook).toBeInstanceOf(Map);
    expect(
      (doc.addressBook.get("office") as InstanceType<typeof DocumentTestAddressInput> | undefined)?.coordinate.lng,
    ).toBe(127);
  });

  test("builds and merges filter metadata", () => {
    const filterMeta = getFilterMeta(DocumentTestFilter);

    expect(Object.keys(filterMeta.query).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))).toEqual([
      "any",
      "byOwner",
      "byTitle",
    ]);
    expect(filterMeta.query.byTitle.argNames).toEqual(["title", "archived"]);
    expect(filterMeta.query.byTitle.args).toEqual([
      { name: "title", argRef: String, option: undefined },
      { name: "archived", argRef: Boolean, option: { default: false, nullable: true } },
    ]);
    expect(filterMeta.query.byOwner.args).toEqual([{ name: "ownerId", argRef: ID, option: { ref: "user" } }]);
    expect(filterMeta.sort).toEqual({
      latest: { createdAt: -1 },
      oldest: { createdAt: 1 },
      relevance: {},
      highScore: { score: -1 },
      lowScore: { score: 1 },
    });
    expect([...DocumentTestFilter.sortField].sort()).toEqual(["createdAt", "score"]);
    expect(getFilterInfoByKey(DocumentTestFilter, "byTitle")).toBe(filterMeta.query.byTitle);
    expect(getFilterSortByKey(DocumentTestFilter, "highScore")).toEqual({ score: -1 });
    expect(() => getFilterInfoByKey(DocumentTestFilter, "missing")).toThrow("queryMeta is not defined");
  });

  test("fills omitted optional filter args before the query helper", () => {
    const byTitle = getFilterInfoByKey(DocumentTestFilter, "byTitle");

    expect(fillMissingFilterArgs(byTitle, ["Alpha"])).toEqual(["Alpha", undefined]);
    expect(byTitle.queryFn?.(...fillMissingFilterArgs(byTitle, ["Alpha"]), documentQueryHelper)).toEqual({
      kind: "all",
      queries: [{ title: "Alpha" }, {}],
    });
  });

  test("splits a trailing query option from the filter's own args", () => {
    const byTitle = getFilterInfoByKey(DocumentTestFilter, "byTitle");

    // The args are spread into the filter function, so an option read as an arg lands in a filter slot and
    // changes the query. Every key naming a query option is the test — the values may all be null or absent.
    expect(splitFilterArgs(byTitle, ["Alpha", { sample: 2 }])).toEqual({
      queryArgs: ["Alpha", undefined],
      queryOption: { sample: 2 },
    });
    expect(splitFilterArgs(byTitle, ["Alpha", { sort: null, limit: null }]).queryArgs).toEqual(["Alpha", undefined]);
    expect(splitFilterArgs(byTitle, ["Alpha", {}]).queryArgs).toEqual(["Alpha", undefined]);
    expect(splitFilterArgs(byTitle, ["Alpha", true, { limit: 5 }])).toEqual({
      queryArgs: ["Alpha", true],
      queryOption: { limit: 5 },
    });

    // A filter arg is a scalar, a date, an id or an array — never a bare object of option keys.
    expect(splitFilterArgs(byTitle, ["Alpha", true]).queryArgs).toEqual(["Alpha", true]);
    expect(splitFilterArgs(byTitle, ["Alpha", []]).queryArgs).toEqual(["Alpha", []]);
    expect(splitFilterArgs(byTitle, ["Alpha", new Date(0)]).queryArgs).toEqual(["Alpha", new Date(0)]);
    expect(splitFilterArgs(byTitle, ["Alpha", dayjs(0)]).queryArgs).toEqual(["Alpha", dayjs(0)]);
    expect(splitFilterArgs(byTitle, ["Alpha", null]).queryArgs).toEqual(["Alpha", null]);
  });

  test("compiles a query key and its args into the filter's own query", () => {
    expect(resolveFilterQuery(DocumentTestFilter, "byTitle", ["Alpha", true])).toEqual({
      kind: "all",
      queries: [{ title: "Alpha" }, { archived: true }],
    });
    // No key at all is the `any` filter every model carries, which is what a listing with no filter picked means.
    expect(resolveFilterQuery(DocumentTestFilter)).toEqual({ removedAt: { empty: true } });
    // An omitted optional reaches the query as `undefined`, exactly as the other filter call paths pad it.
    expect(resolveFilterQuery(DocumentTestFilter, "byTitle", ["Alpha"])).toEqual({
      kind: "all",
      queries: [{ title: "Alpha" }, {}],
    });
    // The declared type is what parses the value, so an id the wire spelled wrong is refused here.
    expect(() => resolveFilterQuery(DocumentTestFilter, "byOwner", ["not-an-id"])).toThrow(
      'Invalid filter argument "ownerId" for key: byOwner',
    );
    expect(() => resolveFilterQuery(DocumentTestFilter, "byTitle", [])).toThrow(
      'Missing filter argument "title" for key: byTitle',
    );
    expect(() => resolveFilterQuery(DocumentTestFilter, "missing")).toThrow(FilterQueryError);
    // Args past the ones the filter declared are dropped: the caller names a filter, never a query.
    expect(resolveFilterQuery(DocumentTestFilter, "byOwner", ["1234567890abcdef12345678", "extra"])).toEqual({
      ownerId: "1234567890abcdef12345678",
    });
  });

  test("executes filter query functions with document query helpers", () => {
    const byTitle = getFilterInfoByKey(DocumentTestFilter, "byTitle");
    const byOwner = getFilterInfoByKey(DocumentTestFilter, "byOwner");

    expect(byTitle.queryFn?.("Alpha", false, documentQueryHelper)).toEqual({
      kind: "all",
      queries: [{ title: "Alpha" }, { archived: false }],
    });
    expect(byOwner.queryFn?.("1234567890abcdef12345678", documentQueryHelper)).toEqual({
      ownerId: "1234567890abcdef12345678",
    });
  });

  test("defines insight accumulates as document query filters", () => {
    const insightFields = DocumentTestItemInsight[FIELD_META];

    expect(insightFields.count.getProps().accumulate).toEqual({});
    expect(insightFields.highScoreCount.getProps().accumulate).toEqual({ score: { gte: 10 } });
    expect(insightFields.taggedCount.getProps().accumulate).toEqual({ tags: { oneOf: ["featured", "urgent"] } });
  });

  test("exposes typed insight and count query methods on an into model", () => {
    const assertModelQueryMethods = async (model: DocumentTestModel) => {
      const countByTitle: number = await model.countByTitle("Alpha", false);
      const insightByOwner: DocumentModel<InstanceType<typeof DocumentTestItemInsight>> =
        await model.insightByOwner("1234567890abcdef12345678");
      const insight = await model.insightByTitle("Alpha", false);
      // Arithmetic, not a computation: it fails to compile the moment the insight falls back to `unknown`.
      const accumulated: number = insight.count + insight.highScoreCount + insight.taggedCount;
      return { countByTitle, insightByOwner, accumulated };
    };

    expect(assertModelQueryMethods).toBeFunction();
  });

  test("exposes typed database query methods for filter keys", () => {
    type DocumentTestDatabase = DatabaseInstance<
      "documentTestItem",
      InstanceType<typeof DocumentTestItemInput>,
      InstanceType<typeof DocumentTestDoc>,
      InstanceType<typeof DocumentTestItemObject>,
      InstanceType<typeof DocumentTestItemInsight>,
      InstanceType<typeof DocumentTestFilter>
    >;
    const assertQueryMethods = (database: DocumentTestDatabase) => {
      const listByTitle: Promise<InstanceType<typeof DocumentTestDoc>[]> = database.listByTitle("Alpha", false, {
        limit: 10,
        sort: "lowScore",
        select: { title: true },
      });
      const listIdsByTitle: Promise<string[]> = database.listIdsByTitle("Alpha", false, { skip: 1 });
      const findByTitle: Promise<InstanceType<typeof DocumentTestDoc> | null> = database.findByTitle("Alpha", false, {
        sort: "highScore",
        select: { title: true },
      });
      const findIdByTitle: Promise<string | null> = database.findIdByTitle("Alpha", false);
      const pickByTitle: Promise<InstanceType<typeof DocumentTestDoc>> = database.pickByTitle("Alpha", false);
      const pickIdByTitle: Promise<string> = database.pickIdByTitle("Alpha", false);
      const existsByTitle: Promise<string | null> = database.existsByTitle("Alpha", false);
      const countByTitle: Promise<number> = database.countByTitle("Alpha", false);
      const insightByTitle: Promise<InstanceType<typeof DocumentTestItemInsight>> = database.insightByTitle(
        "Alpha",
        false,
      );
      const queryByTitle = database.queryByTitle("Alpha", false);
      const listByOwner: Promise<InstanceType<typeof DocumentTestDoc>[]> = database.listByOwner(
        "1234567890abcdef12345678",
        { sort: "oldest" },
      );
      return {
        listByTitle,
        listIdsByTitle,
        findByTitle,
        findIdByTitle,
        pickByTitle,
        pickIdByTitle,
        existsByTitle,
        countByTitle,
        insightByTitle,
        queryByTitle,
        listByOwner,
      };
    };

    expect(assertQueryMethods).toBeFunction();
  });

  test("combines loader metadata and model mixins with into", () => {
    const schema = new DocumentSchema();

    expect((DocumentTestModel as typeof DocumentTestModel & { modelKind: () => string }).modelKind()).toBe(
      "document-test-model",
    );
    expect(Object.keys(getLoaderInfos(DocumentTestModel)).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))).toEqual([
      "byOwner",
      "byOwnerTitle",
      "byTags",
    ]);
    expect(DocumentTestModel[LOADER_META].byOwner).toMatchObject({
      type: "field",
      field: "ownerId",
      defaultQuery: { archived: false },
    });
    const { byTags } = DocumentTestModel[LOADER_META];
    expect(byTags).toMatchObject({ type: "arrayField", field: "tags" });
    const tag: typeof byTags.queryArg = "one tag";
    // @ts-expect-error asked one element at a time, never by the whole list
    const tags: typeof byTags.queryArg = ["one tag"];
    expect([tag, tags]).toBeTruthy();
    expect(DocumentTestModel[LOADER_META].byOwnerTitle).toMatchObject({
      type: "query",
      field: ["ownerId", "title"],
    });

    DocumentTestModel._libsOnSchema(schema);

    expect(DocumentTestModelMixin.schemaTouched).toBe(true);
    expect(schema.indexes).toEqual([{ fields: { ownerId: 1 } }]);
  });

  test("registers document models and scalars", () => {
    const dbModel = DatabaseRegistry.buildModel(
      "documentTestItem",
      DocumentTestItemInputRef,
      DocumentTestDoc,
      DocumentTestModel,
      DocumentTestItemObject,
      DocumentTestItemInsightDoc,
      DocumentTestFilter,
    );
    const scalar = DatabaseRegistry.buildScalar("documentTestScalar", DocumentTestScalar);

    expect(DatabaseRegistry.getDatabase("documentTestItem")).toBe(dbModel);
    expect(DatabaseRegistry.getDatabase("missingDocument", { allowEmpty: true })).toBeUndefined();
    expect(() => DatabaseRegistry.getDatabase("missingDocument")).toThrow("No database document model info");
    expect(DatabaseRegistry.getScalar("documentTestScalar")).toBe(scalar);
    expect(DatabaseRegistry.getScalar("missingScalar", { allowEmpty: true })).toBeUndefined();
    expect(() => DatabaseRegistry.getScalar("missingScalar")).toThrow("No scalar model");
  });

  test("serves the latest registration of a refName, as an app re-declaring its lib's model", () => {
    const register = () =>
      DatabaseRegistry.buildModel(
        "documentOverrideItem",
        DocumentTestItemInputRef,
        DocumentTestDoc,
        DocumentTestModel,
        DocumentTestItemObject,
        DocumentTestItemInsightDoc,
        DocumentTestFilter,
      );
    register();
    const appModel = register();
    class LibScalar extends by(DocumentTestItemInput) {}
    class AppScalar extends by(DocumentTestItemInput) {}
    DatabaseRegistry.buildScalar("documentOverrideScalar", LibScalar);
    DatabaseRegistry.buildScalar("documentOverrideScalar", AppScalar);

    expect(DatabaseRegistry.getDatabase("documentOverrideItem")).toBe(appModel);
    expect(DatabaseRegistry.getScalar("documentOverrideScalar")).toBe(AppScalar);
  });
});

describe("document query helpers and schemas", () => {
  test("builds document query helper nodes", () => {
    const q = createDocumentQueryHelper();

    expect(q.all({ title: "Alpha" }, null, undefined, false, { score: q.gte(10) })).toEqual({
      kind: "all",
      queries: [{ title: "Alpha" }, { score: { kind: "op", op: "gte", value: 10 } }],
    });
    expect(q.any({ title: "Alpha" }, { title: "Beta" })).toEqual({
      kind: "any",
      queries: [{ title: "Alpha" }, { title: "Beta" }],
    });
    expect(q.not({ archived: true })).toEqual({ kind: "not", query: { archived: true } });
    expect(q.oneOf(["a", "b"])).toEqual({ kind: "op", op: "oneOf", value: ["a", "b"] });
    expect(q.notOneOf(["c"])).toEqual({ kind: "op", op: "notOneOf", value: ["c"] });
    expect(q.between(1, 3)).toEqual({ kind: "op", op: "between", value: [1, 3] });
    expect(q.exists("title")).toEqual({ title: { kind: "op", op: "exists" } });
    expect(q.missing("memo")).toEqual({ memo: { kind: "op", op: "missing" } });
    expect(q.empty("removedAt")).toEqual({ removedAt: { kind: "op", op: "empty" } });
    expect(q.has("tag-a")).toEqual({ kind: "op", op: "has", value: "tag-a" });
    expect(q.contains("Alpha")).toEqual({ kind: "op", op: "contains", value: "Alpha" });
    expect(q.raw("score > ?", [10])).toEqual({ kind: "raw", sql: "score > ?", params: [10] });
    expect(q.when(true, { title: "Alpha" })).toEqual({ title: "Alpha" });
    expect(q.when(false, { title: "Alpha" })).toEqual({});
  });

  test("reads a node only from a node's whole shape, so a model's own kind field stays a field", () => {
    const q = createDocumentQueryHelper();
    const nodes = [q.all(), q.any({ a: 1 }), q.not({}), q.gte(1), q.raw("1 = 1"), q.search("x", { prefix: true })];
    for (const node of [...nodes, { kind: "op", op: "exists" }]) expect(isDocumentQueryNode(node)).toBe(true);
    const fieldQueries = [
      { kind: "image" },
      { kind: "all" },
      { kind: "op" },
      { kind: "op", op: "image" },
      { kind: "not", status: "draft" },
      { kind: "search" },
      { kind: q.oneOf(["image", "video"]) },
      { kind: "all", queries: [], title: "Alpha" },
      [{ kind: "all", queries: [] }],
    ];
    for (const query of fieldQueries) expect(isDocumentQueryNode(query)).toBe(false);
  });

  test("takes a raw or search condition only as q built it, and never a condition a request carried", () => {
    const q = createDocumentQueryHelper();
    const [raw, search] = [q.raw("score > ?", [10]), q.search("kit")];
    const [rawCopy, searchCopy] = [{ ...raw }, JSON.parse(JSON.stringify(search))];
    const [requested] = InputParser.parse(Any, 0, [{ kind: "all", queries: [] }], { key: "args" }) as object[];

    expect([isBuiltQueryNode(raw), isBuiltQueryNode(search), isBuiltQueryNode(rawCopy)]).toEqual([true, true, false]);
    expect([queryNodeProblem(raw), queryNodeProblem(search), queryNodeProblem(q.all())]).toEqual([null, null, null]);
    expect(queryNodeProblem(rawCopy)).toContain("must be built by q.raw()");
    expect(queryNodeProblem(searchCopy)).toContain("must be built by q.search()");
    expect(isDocumentQueryNode(requested) && queryNodeProblem(requested)).toContain("arrived as a request value");
  });

  test("refuses a combinator at a field, and an operator object at a field when a request carried it", () => {
    const q = createDocumentQueryHelper();
    const [requested, requestedNode] = InputParser.parse(
      Any,
      0,
      [{ ne: "draft" }, { kind: "op", op: "ne", value: "draft" }],
      { key: "args" },
    ) as object[];

    expect(fieldValueProblem("score", q.gte(1))).toBeNull();
    expect(fieldValueProblem("score", { gte: 1 })).toBeNull();
    expect(fieldValueProblem("meta", { label: "kit" })).toBeNull();
    expect(fieldValueProblem("score", q.any())).toContain("q.any({ score: ... })");
    expect(fieldValueProblem("score", q.all({ score: 1 }))).toContain("q.all({ score: ... })");
    expect(fieldValueProblem("score", q.raw("1 = 1"))).toContain("put it beside the field's condition");
    expect(fieldValueProblem("status", requested)).toContain("arrived in a request and holds query operators");
    expect(fieldValueProblem("status", requestedNode)).toContain("arrived in a request and holds query operators");
    expect(fieldValueProblem("status", q.ne("draft"))).toBeNull();
  });

  test("names q's own operator for one of MongoDB, at a nested path too, where it would match no row in silence", () => {
    expect(fieldValueProblem("span.from", { $gte: 1 })).toBe(
      '"span.from" is asked with $gte, which is no operator here: use q.gte()',
    );
    expect(fieldValueProblem("status", { $in: ["draft"] })).toContain("use q.oneOf()");
    expect(fieldValueProblem("prices", { $5: 1 })).toBeNull();
  });

  test("creates and validates document ids", () => {
    const now = new Date("2026-01-01T00:00:00.000Z").getTime();
    const id = createDocumentId(now);
    const timestampHex = Math.floor(now / 1000)
      .toString(16)
      .padStart(8, "0");

    expect(id).toMatch(/^[0-9a-f]{24}$/);
    expect(id.startsWith(timestampHex)).toBe(true);
    expect(isDocumentId(id)).toBe(true);
    expect(isDocumentId("not-an-id")).toBe(false);
  });

  test("sanitizes and encodes document values", () => {
    const date = new Date("2026-01-02T03:04:05.000Z");
    const dateValue = date.getTime();
    const day = dayjs("2026-01-03T00:00:00.000Z");
    const nested = {
      map: new Map([
        [
          "home",
          {
            city: "Seoul",
            visitedAt: date,
            matrix: [[day, undefined], [new Date("2026-01-04T00:00:00.000Z")]],
          },
        ],
      ]),
      cube: [
        [
          [date, day],
          [undefined, null],
        ],
      ],
    };
    const nestedSanitized = {
      map: {
        home: {
          city: "Seoul",
          visitedAt: dateValue,
          matrix: [[day.valueOf()], [new Date("2026-01-04T00:00:00.000Z").getTime()]],
        },
      },
      cube: [[[dateValue, day.valueOf()], [null]]],
    };

    expect(sanitizeJson({ date, day, skip: undefined, nested: { ok: true }, list: [1, undefined, date] })).toEqual({
      date: dateValue,
      day: day.valueOf(),
      nested: { ok: true },
      list: [1, dateValue],
    });
    expect(sanitizeJson(new Map([["date", date]]))).toEqual({ date: dateValue });
    expect(sanitizeJson(nested)).toEqual(nestedSanitized);
    expect(() => sanitizeJson(JSON.parse('{"__proto__":"unsafe"}'))).toThrow("Unsafe JSON key");
    expect(() => sanitizeJson({ constructor: "unsafe" })).toThrow("Unsafe JSON key");

    expect(encodeDocumentValue(undefined)).toBeUndefined();
    expect(encodeDocumentValue(null)).toBeNull();
    expect(encodeDocumentValue(date)).toBe(dateValue);
    expect(encodeDocumentValue(day)).toBe(day.valueOf());
    expect(encodeDocumentValue([date, { keep: true }])).toEqual([dateValue, JSON.stringify({ keep: true })]);
    expect(encodeDocumentValue({ date, nested: { ok: true } })).toBe(
      JSON.stringify({ date: dateValue, nested: { ok: true } }),
    );
    expect(encodeDocumentValue(nested)).toBe(JSON.stringify(nestedSanitized));
  });

  test("stores schema hooks and index descriptors", () => {
    const schema = new DocumentSchema<DocumentTestDoc>();
    const preSave = () => undefined;
    const afterUpdate = () => undefined;

    schema
      .pre("save", preSave)
      .post("remove", () => undefined)
      .post("update", afterUpdate)
      .index({ ownerId: 1, score: -1 }, { name: "owner_score", unique: true })
      .index({ title: "text", memo: "text" })
      .createIndex("active_title")
      .path("archived", 1)
      .path("title", 1)
      .where((q) => ({ archived: q.eq(false) }))
      .done();

    expect(schema.preHooks.get("save")).toEqual([preSave]);
    expect(schema.postHooks.get("remove")).toHaveLength(1);
    expect(schema.postHooks.get("update")).toEqual([afterUpdate]);
    expect(schema.indexes).toEqual([
      { name: "owner_score", unique: true, fields: { ownerId: 1, score: -1 } },
      { fields: { title: "text", memo: "text" } },
      {
        name: "active_title",
        fields: { archived: 1, title: 1 },
        where: { archived: { kind: "op", op: "eq", value: false } },
      },
    ]);
  });

  test("contextually types schema hook documents", () => {
    const schema: SchemaOf<DocumentTestModel, DocumentTestDoc> = new DocumentSchema<DocumentTestDoc>();

    schema.pre<DocumentTestDoc>("save", function (next) {
      const score: number = this.score;
      this.title = `${this.title}:${score}`;
      next?.();
    });

    expect(schema.preHooks.get("save")).toHaveLength(1);
  });

  test("converts aggregate match date values recursively", () => {
    const date = new Date("2026-01-02T00:00:00.000Z");
    const day = dayjs("2026-01-03T00:00:00.000Z");
    const nestedDate = new Date("2026-01-04T00:00:00.000Z");

    expect(
      convertAggregateMatch({
        createdAt: date,
        nested: {
          day,
          list: [date, { from: day }],
          cube: [[[nestedDate], [day]]],
          mapLike: { home: { visitedAt: nestedDate } },
        },
        plain: "value",
      }),
    ).toEqual({
      createdAt: date.getTime(),
      nested: {
        day: day.valueOf(),
        list: [date.getTime(), { from: day.valueOf() }],
        cube: [[[nestedDate.getTime()], [day.valueOf()]]],
        mapLike: { home: { visitedAt: nestedDate.getTime() } },
      },
      plain: "value",
    });
  });
});

describe("data loaders", () => {
  const items = [
    { id: "1", ownerId: "owner-a", title: "Alpha", tags: ["red", "blue"], archived: false },
    { id: "2", ownerId: "owner-b", title: "Beta", tags: ["red"], archived: false },
    { id: "3", ownerId: "owner-a", title: "Gamma", tags: ["green"], archived: true },
  ];
  type TestLoaderItem = (typeof items)[number];
  type TestLoaderItemWithKey = TestLoaderItem & { key: string };

  const createFakeModel = (result = items) => {
    const queries: unknown[] = [];
    return {
      queries,
      model: {
        async find(query: unknown) {
          queries.push(query);
          return result;
        },
      },
    };
  };

  test("createLoader batches field lookup and preserves requested order", async () => {
    const fake = createFakeModel();
    const loader = createLoader<string, TestLoaderItem | null>(fake.model, "id", { archived: false });

    const result = await loader.loadMany(["2", "1", "missing"]);

    expect(fake.queries).toEqual([
      {
        archived: false,
        id: { kind: "op", op: "oneOf", value: ["2", "1", "missing"] },
      },
    ]);
    expect(result).toEqual([items[1], items[0], null]);
  });

  test("createArrayLoader returns matching lists for each requested field", async () => {
    const fake = createFakeModel();
    const loader = createArrayLoader<string, TestLoaderItem[]>(fake.model, "ownerId");

    const result = await loader.loadMany(["owner-a", "owner-b", "missing"]);

    expect(fake.queries).toEqual([
      {
        ownerId: { kind: "op", op: "oneOf", value: ["owner-a", "owner-b", "missing"] },
      },
    ]);
    expect(result).toEqual([[items[0], items[2]], [items[1]], []]);
  });

  test("createArrayElementLoader groups documents by array elements", async () => {
    const fake = createFakeModel();
    const loader = createArrayElementLoader<string, TestLoaderItemWithKey[] | null>(fake.model, "tags");

    const result = await loader.loadMany(["red", "green", "missing"]);

    expect(fake.queries).toEqual([
      {
        tags: { kind: "op", op: "oneOf", value: ["red", "green", "missing"] },
      },
    ]);
    expect(result).toEqual([
      [
        { ...items[0], key: "red" },
        { ...items[1], key: "red" },
      ],
      [{ ...items[2], key: "green" }],
      null,
    ]);
  });

  test("createQueryLoader batches composite query keys", async () => {
    const fake = createFakeModel();
    const loader = createQueryLoader<{ ownerId: string; title: string }, TestLoaderItem | null>(
      fake.model,
      ["ownerId", "title"],
      { archived: false },
    );

    const result = await loader.loadMany([
      { ownerId: "owner-a", title: "Alpha" },
      { ownerId: "owner-b", title: "Beta" },
      { ownerId: "missing", title: "Missing" },
    ]);

    expect(fake.queries).toEqual([
      {
        kind: "all",
        queries: [
          {
            kind: "any",
            queries: [
              { ownerId: "owner-a", title: "Alpha" },
              { ownerId: "owner-b", title: "Beta" },
              { ownerId: "missing", title: "Missing" },
            ],
          },
          { archived: false },
        ],
      },
    ]);
    expect(result).toEqual([items[0], items[1], null]);
  });

  describe("against the real query evaluator", () => {
    const evaluatorFields = via((field) => ({
      ownerId: field(String),
      title: field(String),
      tags: field([String]),
    }))[FIELD_META];
    const evaluator = new DocumentQueryEvaluator(evaluatorFields);
    const evaluatingModel = (rows: Record<string, unknown>[]) => ({
      async find(query: QueryOf<unknown>) {
        return rows.filter((row) =>
          evaluator.evaluate(query as never, DocumentQueryEvaluator.rowViewOf({ id: "a".repeat(24), ...row })),
        );
      },
    });

    test("createQueryLoader keeps composite keys apart when their concatenations collide", async () => {
      const rows = [
        { ownerId: "1", title: "23", note: "first" },
        { ownerId: "12", title: "3", note: "second" },
      ];
      const loader = createQueryLoader<{ ownerId: string; title: string }, Record<string, unknown> | null>(
        evaluatingModel(rows),
        ["ownerId", "title"],
      );

      const result = await loader.loadMany([
        { ownerId: "12", title: "3" },
        { ownerId: "1", title: "23" },
        { ownerId: "123", title: "" },
      ]);

      expect(result.map((row) => (row as Record<string, unknown> | null)?.note ?? null)).toEqual([
        "second",
        "first",
        null,
      ]);
    });

    test("createArrayLoader groups rows by a scalar field", async () => {
      const rows = [
        { ownerId: "owner-a", title: "Alpha" },
        { ownerId: "owner-b", title: "Beta" },
        { ownerId: "owner-a", title: "Gamma" },
      ];
      const loader = createArrayLoader<string, Record<string, unknown>[]>(evaluatingModel(rows), "ownerId");

      const result = await loader.loadMany(["owner-a", "owner-b", "missing"]);

      expect(result.map((list) => (list as Record<string, unknown>[]).map((row) => row.title))).toEqual([
        ["Alpha", "Gamma"],
        ["Beta"],
        [],
      ]);
    });

    test("createArrayLoader groups rows by membership when the field is an array", async () => {
      const rows = [
        { title: "Alpha", tags: ["red", "blue"] },
        { title: "Beta", tags: ["red"] },
        { title: "Gamma", tags: ["green"] },
      ];
      const loader = createArrayLoader<string, Record<string, unknown>[]>(evaluatingModel(rows), "tags");

      const result = await loader.loadMany(["red", "green", "missing"]);

      expect(result.map((list) => (list as Record<string, unknown>[]).map((row) => row.title))).toEqual([
        ["Alpha", "Beta"],
        ["Gamma"],
        [],
      ]);
    });
  });

  test("DataLoader batches loads in a microtask", async () => {
    const batches: string[][] = [];
    const loader = new DataLoader<string, string>(async (keys) => {
      batches.push([...keys]);
      return keys.map((key) => `value:${key}`);
    });

    const values = await Promise.all([loader.load("a"), loader.load("b")]);

    expect(values).toEqual(["value:a", "value:b"]);
    expect(batches).toEqual([["a", "b"]]);
  });

  test("DataLoader asks for a key once per batch, and answers each caller of it in the order they asked", async () => {
    const batches: string[][] = [];
    const loader = new DataLoader<string, { key: string }>(async (keys) => {
      batches.push([...keys]);
      return keys.map((key) => ({ key }));
    });
    const settled: string[] = [];
    const loadOf = (key: string, caller: string) =>
      loader.load(key).then((value) => {
        settled.push(caller);
        return value;
      });

    const [a, b, aAgain, c, bAgain] = await Promise.all([
      loadOf("a", "first"),
      loadOf("b", "second"),
      loadOf("a", "third"),
      loadOf("c", "fourth"),
      loadOf("b", "fifth"),
    ]);

    expect(batches).toEqual([["a", "b", "c"]]);
    expect([a, b, aAgain, c, bAgain]).toEqual([{ key: "a" }, { key: "b" }, { key: "a" }, { key: "c" }, { key: "b" }]);
    expect([aAgain, bAgain]).toEqual([a, b]);
    expect(aAgain).toBe(a);
    expect(settled).toEqual(["first", "second", "third", "fourth", "fifth"]);
  });

  test("DataLoader takes two keys for one when cacheKeyFn names them alike, and sends the first of them", async () => {
    const batches: object[][] = [];
    const answer = async (keys: readonly { owner: string; title?: string }[]) => {
      batches.push([...keys]);
      return keys.map(({ owner }) => `loaded:${owner}`);
    };
    const byOwner = new DataLoader<{ owner: string; title?: string }, string, string>(answer, {
      cacheKeyFn: ({ owner }) => owner,
    });
    expect(
      await byOwner.loadMany([{ owner: "a", title: "first" }, { owner: "b" }, { owner: "a", title: "second" }]),
    ).toEqual(["loaded:a", "loaded:b", "loaded:a"]);
    expect(batches).toEqual([[{ owner: "a", title: "first" }, { owner: "b" }]]);

    batches.length = 0;
    const byIdentity = new DataLoader<{ owner: string }, string>(answer);
    const key = { owner: "a" };
    expect(await byIdentity.loadMany([key, { owner: "a" }, key])).toEqual(["loaded:a", "loaded:a", "loaded:a"]);
    expect(batches).toEqual([[{ owner: "a" }, { owner: "a" }]]);
  });

  test("DataLoader fails every caller of a failed key and no caller of another key", async () => {
    const copy = (value: { key: string }) => {
      if (value.key === "uncopyable") throw new Error("copy failed");
      return { ...value };
    };
    const loader = new DataLoader<string, { key: string }>(
      async (keys) => keys.map((key) => (key === "bad" ? new Error("bad key") : { key })),
      { copy },
    );

    const [ok, bad, badAgain, okAgain, uncopyable, uncopyableAgain] = await Promise.allSettled(
      ["ok", "bad", "bad", "ok", "uncopyable", "uncopyable"].map((key) => loader.load(key)),
    );

    expect([ok, okAgain, uncopyable]).toEqual([
      { status: "fulfilled", value: { key: "ok" } },
      { status: "fulfilled", value: { key: "ok" } },
      { status: "fulfilled", value: { key: "uncopyable" } },
    ]);
    expect((ok as PromiseFulfilledResult<object>).value).not.toBe((okAgain as PromiseFulfilledResult<object>).value);
    expect([bad, badAgain, uncopyableAgain].map((result) => (result as PromiseRejectedResult).reason?.message)).toEqual(
      ["bad key", "bad key", "copy failed"],
    );
  });

  test("DataLoader rejects every caller of a batch that fails, once each, whether it rejects, throws or miscounts", async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on("unhandledRejection", onUnhandled);
    try {
      const failures: Record<string, (keys: readonly string[]) => Promise<string[]> | string[]> = {
        rejects: async () => {
          throw new Error("store down");
        },
        throws: () => {
          throw new Error("store down");
        },
        miscounts: (keys) => keys.slice(1),
      };
      for (const [name, fail] of Object.entries(failures)) {
        let calls = 0;
        const loader = new DataLoader<string, string>((keys) => {
          calls++;
          return fail(keys);
        });
        const rejections: string[] = [];
        const settled = await Promise.allSettled(
          ["a", "b", "a"].map((key) =>
            loader.load(key).catch((error: Error) => {
              rejections.push(key);
              throw error;
            }),
          ),
        );
        expect([name, calls, rejections, settled.map(({ status }) => status)]).toEqual([
          name,
          1,
          ["a", "b", "a"],
          ["rejected", "rejected", "rejected"],
        ]);
      }
      await new Promise((resolve) => setImmediate(resolve));
      expect(unhandled).toEqual([]);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });

  test("DataLoader rejects every caller of a batch function that answers with something other than an array", async () => {
    for (const answer of [null, { a: "loaded:a" }, "ab"]) {
      const loader = new DataLoader<string, string>(async () => answer as unknown as string[]);
      const settled = await Promise.allSettled(["a", "b", "a"].map((key) => loader.load(key)));
      expect(settled.map((result) => (result as PromiseRejectedResult).reason?.message)).toEqual(
        Array.from({ length: 3 }, () => "DataLoader expected 2 values, received no array"),
      );
    }
  });

  test("createArrayLoader gives two callers of one field equal lists of their own", async () => {
    const fake = createFakeModel();
    const loader = createArrayLoader<string, TestLoaderItem[]>(fake.model, "ownerId");

    const [first, second] = await Promise.all([loader.load("owner-a"), loader.load("owner-a")]);

    expect(fake.queries).toEqual([{ ownerId: { kind: "op", op: "oneOf", value: ["owner-a"] } }]);
    expect(first).toEqual([items[0], items[2]]);
    expect(second).toEqual(first);
    expect(second).not.toBe(first);
  });

  test("DataLoader sends 500 distinct keys a batch unless told otherwise, and answers each caller its own key", async () => {
    const sizes: number[] = [];
    const answer = async (keys: readonly string[]) => {
      sizes.push(keys.length);
      if (keys.includes("fails")) throw new Error("store down");
      return keys.map((key) => ({ key }));
    };
    const keys = Array.from({ length: 1201 }, (_, index) => `k${index}`);
    const asked = keys.flatMap((key, index) =>
      index % 4 ? [key] : [key, keys[(index * 7 + 650) % keys.length] ?? key],
    );

    const loaded = (await new DataLoader(answer).loadMany(asked)) as { key: string }[];

    expect(sizes).toEqual([500, 500, 201]);
    expect(loaded.map(({ key }) => key)).toEqual(asked);
    expect(new Set(loaded).size).toBe(keys.length);

    sizes.length = 0;
    const split = await new DataLoader(answer, { maxBatchSize: 2 }).loadMany(["a", "b", "a", "fails", "c", "d", "b"]);
    expect(sizes).toEqual([2, 2, 1]);
    expect(split.map((value) => (value instanceof Error ? value.message : value.key))).toEqual([
      "a",
      "b",
      "a",
      "store down",
      "store down",
      "d",
      "b",
    ]);

    sizes.length = 0;
    await new DataLoader(answer, { maxBatchSize: Number.POSITIVE_INFINITY }).loadMany(keys);
    expect(sizes).toEqual([keys.length]);
  });

  test("DataLoader remembers nothing past its own batch unless a cache is declared", async () => {
    let calls = 0;
    const loader = new DataLoader<string, string>(async (keys) => {
      calls++;
      return keys.map((key) => `loaded:${key}`);
    });

    await Promise.all([loader.load("a"), loader.load("a")]);
    await loader.load("a");
    loader.prime("a", "primed:a");
    await expect(loader.load("a")).resolves.toBe("loaded:a");
    expect(calls).toBe(3);
  });

  test("DataLoader keeps a key for the declared milliseconds and never keeps a failure", async () => {
    let calls = 0;
    let fail = true;
    const loader = new DataLoader<string, string>(
      async (keys) => {
        calls++;
        if (fail) throw new Error("store down");
        return keys.map((key) => `loaded:${key}`);
      },
      { cache: 30 },
    );

    await expect(loader.load("a")).rejects.toThrow("store down");
    fail = false;
    await expect(loader.load("a")).resolves.toBe("loaded:a");
    await expect(loader.load("a")).resolves.toBe("loaded:a");
    expect(calls).toBe(2);

    await Bun.sleep(40);
    await expect(loader.load("a")).resolves.toBe("loaded:a");
    expect(calls).toBe(3);
  });

  test("DataLoader cache can be cleared and primed", async () => {
    let calls = 0;
    const loader = new DataLoader<string, string>(
      async (keys) => {
        calls++;
        return keys.map((key) => `loaded:${key}`);
      },
      { cache: true },
    );

    await expect(loader.load("a")).resolves.toBe("loaded:a");
    await expect(loader.load("a")).resolves.toBe("loaded:a");
    expect(calls).toBe(1);

    loader.clear("a").prime("a", "primed:a");
    await expect(loader.load("a")).resolves.toBe("primed:a");
    expect(calls).toBe(1);

    loader.clearAll();
    await expect(loader.load("a")).resolves.toBe("loaded:a");
    expect(calls).toBe(2);
  });

  test("DataLoader batches the loads of each scope apart, and runs each batch in the scope that asked", async () => {
    const scopes = new AsyncLocalStorage<object>();
    const batches: [object | undefined, string[]][] = [];
    const loader = new DataLoader<string, string>(
      async (keys) => {
        batches.push([scopes.getStore(), [...keys]]);
        return keys.map((key) => `${scopes.getStore() ? "scoped" : "shared"}:${key}`);
      },
      { scopeFn: () => scopes.getStore(), maxBatchSize: 2 },
    );
    const scope = { name: "transaction" };

    const outside = loader.load("a");
    const inside = scopes.run(scope, () => [loader.load("a"), loader.load("b"), loader.load("c")]);
    const outsideAgain = loader.load("d");

    expect(await Promise.all([outside, ...inside, outsideAgain])).toEqual([
      "shared:a",
      "scoped:a",
      "scoped:b",
      "scoped:c",
      "shared:d",
    ]);
    expect(batches).toEqual([
      [undefined, ["a", "d"]],
      [scope, ["a", "b"]],
      [scope, ["c"]],
    ]);
  });

  test("DataLoader on a macrotask schedule batches what each scope loads across the turns of that task, each apart", async () => {
    const scopes = new AsyncLocalStorage<{ name: string }>();
    const batches: [string, string[]][] = [];
    const loader = new DataLoader<string, string>(
      async (keys) => {
        const name = scopes.getStore()?.name ?? "shared";
        batches.push([name, [...keys]]);
        return keys.map((key) => `${name}:${key}`);
      },
      { scopeFn: () => scopes.getStore(), batchScheduleFn: (callback) => setImmediate(callback) },
    );
    const request = async (keys: string[]) => {
      const loads: Promise<string>[] = [];
      for (const key of keys) {
        await null;
        loads.push(loader.load(key));
      }
      return await Promise.all(loads);
    };

    const answers = await Promise.all([
      scopes.run({ name: "first" }, () => request(["a", "b", "a"])),
      scopes.run({ name: "second" }, () => request(["a", "c"])),
      request(["a", "d"]),
    ]);

    expect(answers).toEqual([
      ["first:a", "first:b", "first:a"],
      ["second:a", "second:c"],
      ["shared:a", "shared:d"],
    ]);
    expect(batches).toEqual([
      ["first", ["a", "b"]],
      ["second", ["a", "c"]],
      ["shared", ["a", "d"]],
    ]);
  });

  test("DataLoader neither answers a scoped load from its cache nor keeps what that load read", async () => {
    const scopes = new AsyncLocalStorage<object>();
    let version = "committed";
    const loader = new DataLoader<string, string>(async (keys) => keys.map((key) => `${version}:${key}`), {
      cache: true,
      scopeFn: () => scopes.getStore(),
    });

    await expect(loader.load("a")).resolves.toBe("committed:a");
    version = "uncommitted";
    await scopes.run({}, async () => {
      await expect(loader.load("a")).resolves.toBe("uncommitted:a");
      await expect(loader.load("b")).resolves.toBe("uncommitted:b");
      loader.prime("c", "uncommitted:c");
    });
    version = "committed";
    expect(await loader.loadMany(["a", "b", "c"])).toEqual(["committed:a", "committed:b", "committed:c"]);
  });

  test("DataLoader with cache: true keeps its most recently used keys, and a timed cache every key of its window", async () => {
    const loaded: string[] = [];
    const batch = async (keys: readonly string[]) => {
      loaded.push(...keys);
      return keys.map((key) => `loaded:${key}`);
    };
    const kept = new DataLoader<string, string>(batch, { cache: true, maxCacheSize: 2 });
    for (const key of ["a", "b", "a", "c", "a", "b"]) await kept.load(key);
    expect(loaded).toEqual(["a", "b", "c", "b"]);

    loaded.length = 0;
    const timed = new DataLoader<string, string>(batch, { cache: 60_000, maxCacheSize: 2 });
    for (const key of ["a", "b", "c", "a", "b", "c"]) await timed.load(key);
    expect(loaded).toEqual(["a", "b", "c"]);
  });

  test("DataLoader loadMany resolves per-key errors", async () => {
    const loader = new DataLoader<string, string>(async (keys) =>
      keys.map((key) => (key === "bad" ? new Error("bad key") : `value:${key}`)),
    );

    const result = await loader.loadMany(["ok", "bad"]);

    expect(result[0]).toBe("value:ok");
    expect(result[1]).toBeInstanceOf(Error);
  });

  test("DataLoader with copy gives every caller after the first its own value, in a batch and from its cache", async () => {
    const shared = { key: "a" };
    const copy = (value: { key: string } | null) => (value ? { ...value } : value);
    const batched = new DataLoader<string, { key: string } | null>(
      async (keys) => keys.map((key) => (key === "missing" ? null : shared)),
      { copy },
    );
    const [first, second, missing, missingAgain] = await batched.loadMany(["a", "a", "missing", "missing"]);
    expect(first).toBe(shared);
    expect(second).toEqual(shared);
    expect(second).not.toBe(shared);
    expect([missing, missingAgain]).toEqual([null, null]);

    let calls = 0;
    const cached = new DataLoader<string, { key: string } | null>(
      async (keys) => {
        calls++;
        return keys.map(() => ({ key: "a" }));
      },
      { cache: true, copy },
    );
    const [loaded, again] = await Promise.all([cached.load("a"), cached.load("a")]);
    const later = await cached.load("a");
    expect(calls).toBe(1);
    expect(new Set([loaded, again, later]).size).toBe(3);
  });
});

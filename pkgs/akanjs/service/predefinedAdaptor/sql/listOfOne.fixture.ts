import { ID, Int } from "akanjs/base";
import { ConstantRegistry, via } from "akanjs/constant";
import { by, type DatabaseCls, DatabaseRegistry, DocumentSchema, from, into } from "akanjs/document";

class GearPart extends via((f) => ({ file: f(String), size: f(Int).optional() })) {}
ConstantRegistry.buildScalar("gearPart", GearPart, { GearPart });
class GearBox extends via((f) => ({ marks: f([String]).optional(), parts: f([GearPart]).optional() })) {}
ConstantRegistry.buildScalar("gearBox", GearBox, { GearBox });
class GearInput extends via((f) => ({
  name: f(String).optional(),
  tags: f([String]).optional(),
  words: f([String]).optional(),
  riding: f([String]).optional(),
  owners: f([ID]).optional(),
  nums: f([Int]).optional(),
  flags: f([Boolean]).optional(),
  days: f([Date]).optional(),
  parts: f([GearPart]).optional(),
  box: f(GearBox).optional(),
  byKey: f(Map, { of: [String] }).optional(),
  title: f(String).optional(),
  rank: f(Int).optional(),
  on: f(Boolean).optional(),
  day: f(Date).optional(),
  part: f(GearPart).optional(),
})) {}
class GearObject extends via(GearInput, () => ({})) {}
class GearLight extends via(GearObject, ["name", "tags", "parts"] as const, () => ({})) {}
class GearFull extends via(GearObject, GearLight, () => ({})) {}
class GearInsight extends via(GearFull, (f) => ({
  count: f(Int, { default: 0, accumulate: {} }),
  tagged: f(Int, { default: 0, accumulate: { tags: "a" } }),
  worded: f(Int, { default: 0, accumulate: { words: "a" } }),
})) {}

export const gearConstant = ConstantRegistry.buildModel(
  "listOfOne",
  GearInput,
  GearObject,
  GearFull,
  GearLight,
  GearInsight,
  { GearInput, GearObject, GearFull, GearLight, GearInsight },
);
export const gearFields = GearFull;
class GearFilter extends from(GearFull, () => ({ query: {}, sort: {} })) {}
class GearDoc extends by(GearFull) {}
class GearModel extends into(GearDoc, GearFilter, gearConstant, () => ({})) {}
export const gearDatabase = DatabaseRegistry.buildModel(
  "listOfOne",
  GearInput as unknown as DatabaseCls<InstanceType<typeof GearInput>>,
  GearDoc,
  GearModel,
  GearObject,
  GearInsight as unknown as Parameters<typeof DatabaseRegistry.buildModel>[5],
  GearFilter,
);

/** `tags`, `owners` and `nums` have a side table, `riding` is held whole in an index, the others have none. */
export const gearSchema = () =>
  new DocumentSchema()
    .index({ removedAt: 1, createdAt: -1 })
    .index({ removedAt: 1, tags: 1, createdAt: -1 })
    .index({ removedAt: 1, owners: 1 })
    .index({ removedAt: 1, nums: 1 })
    .index({ parts: 1 })
    .index({ removedAt: 1, name: 1, createdAt: -1, id: -1, riding: 1 }, { name: "riding" });

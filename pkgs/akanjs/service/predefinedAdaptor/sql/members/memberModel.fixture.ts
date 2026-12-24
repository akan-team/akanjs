import { ID, Int } from "akanjs/base";
import { ConstantRegistry, via } from "akanjs/constant";
import { by, type DatabaseCls, DatabaseRegistry, DocumentSchema, from, into } from "akanjs/document";

class HeldPart extends via((f) => ({ file: f(String) })) {}
ConstantRegistry.buildScalar("heldPart", HeldPart, { HeldPart });
class HeldInput extends via((f) => ({
  org: f(ID),
  owner: f(ID),
  members: f([ID]),
  tags: f([String]),
  nums: f([Int]),
  parts: f([HeldPart]),
  status: f(String),
  title: f(String).optional(),
  rank: f(Int).optional(),
})) {}
class HeldObject extends via(HeldInput, () => ({})) {}
class HeldLight extends via(HeldObject, ["org"] as const, () => ({})) {}
class HeldFull extends via(HeldObject, HeldLight, () => ({})) {}
class HeldInsight extends via(HeldFull, (f) => ({
  count: f(Int, { default: 0, accumulate: {} }),
  open: f(Int, { default: 0, accumulate: { status: "open" } }),
  ranks: f(Int, { default: 0, accumulate: { $sum: "rank" } }),
})) {}

export const heldConstant = ConstantRegistry.buildModel(
  "heldRow",
  HeldInput,
  HeldObject,
  HeldFull,
  HeldLight,
  HeldInsight,
  { HeldInput, HeldObject, HeldFull, HeldLight, HeldInsight },
);
class HeldFilter extends from(HeldFull, () => ({ query: {}, sort: {} })) {}
class HeldDoc extends by(HeldFull) {}
class HeldModel extends into(HeldDoc, HeldFilter, heldConstant, () => ({})) {}

export const heldDatabase = DatabaseRegistry.buildModel(
  "heldRow",
  HeldInput as unknown as DatabaseCls<InstanceType<typeof HeldInput>>,
  HeldDoc,
  HeldModel,
  HeldObject,
  HeldInsight as unknown as Parameters<typeof DatabaseRegistry.buildModel>[5],
  HeldFilter,
);

export const heldSchema = () =>
  new DocumentSchema()
    .index({ removedAt: 1, createdAt: -1 })
    .index({ removedAt: 1, status: 1 })
    .index({ removedAt: 1, owner: 1, createdAt: -1 })
    .index({ removedAt: 1, members: 1, createdAt: -1 })
    .index({ removedAt: 1, org: 1, members: 1, status: 1, createdAt: -1 })
    .index({ members: 1 })
    .index({ removedAt: 1, tags: 1 })
    .index({ removedAt: 1, tags: 1, rank: 1 })
    .index({ removedAt: 1, nums: 1, title: 1 })
    .index({ removedAt: 1, nums: 1, updatedAt: -1 }, { where: { status: "open" } });

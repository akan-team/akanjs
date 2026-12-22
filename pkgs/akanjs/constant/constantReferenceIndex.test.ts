import { describe, expect, test } from "bun:test";
import { FIELD_META, ID } from "akanjs/base";
import { ConstantRegistry, field, via } from ".";

const TargetInput = via((f) => ({ name: f(String) }));
const TargetObject = via(TargetInput, () => ({}));
const TargetLight = via(TargetObject, ["name"] as const, () => ({}));
const TargetFull = via(TargetObject, TargetLight, () => ({}));
const TargetInsight = via(TargetFull, () => ({}));
ConstantRegistry.buildModel("referenceTestTarget", TargetInput, TargetObject, TargetFull, TargetLight, TargetInsight, {
  TargetInput,
  TargetObject,
  TargetFull,
  TargetLight,
  TargetInsight,
});

const AddressInput = via((f) => ({ owner: f(TargetLight), label: f(String) }));
ConstantRegistry.buildScalar("referenceTestAddress", AddressInput, { AddressInput });

const NodeInput = via((f) => ({ owner: f(TargetLight).optional() }));
Object.assign(NodeInput[FIELD_META], { child: field(NodeInput).optional().toField() });
ConstantRegistry.buildScalar("referenceTestNode", NodeInput, { NodeInput });

const HolderInput = via((f) => ({
  single: f(TargetLight),
  maybe: f(TargetFull).optional(),
  nested: f([[TargetLight]]),
  address: f(AddressInput).optional(),
  addresses: f([AddressInput]),
  node: f(NodeInput),
  loose: f(ID, { ref: "referenceTestTarget" }),
}));
const HolderObject = via(HolderInput, () => ({}));
const HolderLight = via(HolderObject, ["single"] as const, () => ({}));
const HolderFull = via(HolderObject, HolderLight, (resolve) => ({ computed: resolve(TargetLight) }));
const HolderInsight = via(HolderFull, () => ({}));
ConstantRegistry.buildModel("referenceTestHolder", HolderInput, HolderObject, HolderFull, HolderLight, HolderInsight, {
  HolderInput,
  HolderObject,
  HolderFull,
  HolderLight,
  HolderInsight,
});

const holderReferences = () =>
  ConstantRegistry.referencedBy("referenceTestTarget").filter(({ model }) => model === "referenceTestHolder");

describe("ConstantRegistry.referencedBy", () => {
  test("lists direct references with their array depth and nullability", () => {
    expect(holderReferences().filter(({ field }) => !field.includes("."))).toEqual([
      { model: "referenceTestHolder", field: "single", arrDepth: 0, nullable: false },
      { model: "referenceTestHolder", field: "maybe", arrDepth: 0, nullable: true },
      { model: "referenceTestHolder", field: "nested", arrDepth: 2, nullable: false },
    ]);
  });

  test("reports a reference inside a scalar by its path, and stops where a scalar contains itself", () => {
    expect(holderReferences().filter(({ field }) => field.includes("."))).toEqual([
      { model: "referenceTestHolder", field: "address.owner", arrDepth: 0, nullable: true },
      { model: "referenceTestHolder", field: "addresses.owner", arrDepth: 1, nullable: false },
      { model: "referenceTestHolder", field: "node.owner", arrDepth: 0, nullable: true },
    ]);
  });

  test("includes a model that references itself, and models registered after an earlier call", () => {
    expect(ConstantRegistry.referencedBy("referenceTestTarget").map(({ model }) => model)).not.toContain(
      "referenceTestTarget",
    );

    Object.assign(TargetFull[FIELD_META], { parent: field(TargetLight).optional().toField() });
    const LateInput = via((f) => ({ target: f(TargetLight) }));
    const LateObject = via(LateInput, () => ({}));
    const LateLight = via(LateObject, ["target"] as const, () => ({}));
    const LateFull = via(LateObject, LateLight, () => ({}));
    const LateInsight = via(LateFull, () => ({}));
    ConstantRegistry.buildModel("referenceTestLate", LateInput, LateObject, LateFull, LateLight, LateInsight, {
      LateInput,
      LateObject,
      LateFull,
      LateLight,
      LateInsight,
    });

    const references = ConstantRegistry.referencedBy("referenceTestTarget");
    expect(references).toContainEqual({ model: "referenceTestTarget", field: "parent", arrDepth: 0, nullable: true });
    expect(references).toContainEqual({ model: "referenceTestLate", field: "target", arrDepth: 0, nullable: false });
  });

  test("throws for a refName that names no database model", () => {
    expect(() => ConstantRegistry.referencedBy("referenceTestMissing")).toThrow("referenceTestMissing");
    expect(() => ConstantRegistry.referencedBy("referenceTestAddress")).toThrow("referenceTestAddress");
  });
});

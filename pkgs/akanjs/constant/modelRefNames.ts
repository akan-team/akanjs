import { type Cls, PrimitiveRegistry, type PrimitiveScalar } from "akanjs/base";
import { capitalize } from "akanjs/common";
import { ConstantDeclarationError } from "./constantDeclarationError";
import type { ConstantCls } from "./via";

export class ModelRefNames {
  static readonly map = new Map<Cls, string>();
  static has(modelRef: Cls): boolean {
    return ModelRefNames.map.has(modelRef);
  }
  static getRefName<AllowEmpty extends boolean = false>(
    modelRef: Cls,
    { allowEmpty }: { allowEmpty?: AllowEmpty } = {},
  ): AllowEmpty extends true ? string | undefined : string {
    const refName = ModelRefNames.map.get(modelRef);
    if (!refName && !allowEmpty)
      throw new ConstantDeclarationError("notRegistered", `No ref name for modelRef: ${modelRef.name}`);
    return refName as AllowEmpty extends true ? string | undefined : string;
  }
  static getModelName(modelRef: Cls): string {
    if (PrimitiveRegistry.has(modelRef)) return PrimitiveRegistry.getName(modelRef as typeof PrimitiveScalar);
    const refName = ModelRefNames.getRefName(modelRef);
    const capRefName = capitalize(refName);
    const modelType = (modelRef as ConstantCls).modelType;
    switch (modelType) {
      case "input":
        return `${capRefName}Input`;
      case "object":
        return `${capRefName}Object`;
      case "full":
        return capRefName;
      case "light":
        return `Light${capRefName}`;
      case "insight":
        return `${capRefName}Insight`;
      case "scalar":
        return capRefName;
      default:
        throw new ConstantDeclarationError("invalidModelType", `Invalid model type: ${modelType}`);
    }
  }
}

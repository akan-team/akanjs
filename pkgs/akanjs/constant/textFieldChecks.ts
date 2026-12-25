import { type Cls, PrimitiveRegistry, type PrimitiveScalar } from "akanjs/base";
import { ConstantDeclarationError } from "./constantDeclarationError";
import type { ConstantField } from "./fieldInfo";
import type { TextFieldRole } from "./textFieldPaths";

// `thumb` and `filter` carry identifiers rather than prose, so they also accept `ID` and model references.
const refRoles = new Set<TextFieldRole>(["thumb", "filter"]);

export class TextFieldChecks {
  // `_doc` stores a secret in plaintext, so a text field under a masked parent would publish it through search.
  static assertReachable(path: string, parent: ConstantField) {
    const fix = `Drop the text role on "${path}", or leave the parent unmasked.`;
    if (parent.fieldType === "secret")
      throw new ConstantDeclarationError("invalidTextField", `Text field "${path}" is under a secret field. ${fix}`);
    if (parent.fieldType === "hidden")
      throw new ConstantDeclarationError("invalidTextField", `Text field "${path}" is under a hidden field. ${fix}`);
    if (parent.fieldType === "resolve")
      throw new ConstantDeclarationError("invalidTextField", `Text field "${path}" is under a resolved field. ${fix}`);
    if (parent.arrDepth > 1)
      throw new ConstantDeclarationError(
        "invalidTextField",
        `Text field "${path}" is under a nested array and cannot be indexed`,
      );
  }

  static assertIndexable(key: string, role: TextFieldRole, field: ConstantField) {
    // Backstop for the option type's refusal, for an option object the excess-property check cannot see through.
    const masked = `The search mirror stores plaintext. Drop the text role on "${key}", or make the field plain.`;
    if (field.fieldType === "secret")
      throw new ConstantDeclarationError(
        "invalidTextField",
        `Text field "${key}" is secret and must not be indexed. ${masked}`,
      );
    if (field.fieldType === "hidden")
      throw new ConstantDeclarationError(
        "invalidTextField",
        `Text field "${key}" is hidden and must not be indexed. ${masked}`,
      );
    if (field.fieldType === "resolve")
      throw new ConstantDeclarationError(
        "invalidTextField",
        `Text field "${key}" is resolved and is absent from _doc. Drop the text role on "${key}".`,
      );
    if (field.isMap)
      throw new ConstantDeclarationError("invalidTextField", `Text field "${key}" is a Map and cannot be indexed`);
    if (field.arrDepth > 1)
      throw new ConstantDeclarationError(
        "invalidTextField",
        `Text field "${key}" is a nested array and cannot be indexed`,
      );
    const modelRef = field.modelRef as unknown as Cls;
    const refName = PrimitiveRegistry.has(modelRef)
      ? PrimitiveRegistry.getName(modelRef as unknown as typeof PrimitiveScalar)
      : null;
    if (refName === "String") return;
    if (refRoles.has(role) && (refName === "ID" || (field.isClass && !field.isScalar))) return;
    const accepted = refRoles.has(role) ? "String, ID, or a model reference" : "String";
    throw new ConstantDeclarationError(
      "invalidTextField",
      `Text field "${key}" declares text: "${role}", which accepts ${accepted}`,
    );
  }
}

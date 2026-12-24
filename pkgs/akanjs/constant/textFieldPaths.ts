import type { ConstantField, FieldObject } from "./fieldInfo";
import { TextFieldChecks } from "./textFieldChecks";
import { TextFieldPathSet } from "./textFieldPathSet";

/** Column a `text` field feeds in the `search_doc` mirror. */
export const textFieldRoles = ["title", "desc", "tag", "thumb", "filter"] as const;
export type TextFieldRole = (typeof textFieldRoles)[number];

//? The checks are a server's: a page's bundle and the page worker's, which have `AKAN_BUNDLE_COMMAND` set, leave them out.
export class TextFieldPaths extends TextFieldPathSet {
  readonly children = new TextFieldPathSet();

  collect(fieldMap: FieldObject) {
    for (const [key, field] of Object.entries(fieldMap)) {
      if (field.text) {
        if (!process.env.AKAN_BUNDLE_COMMAND) TextFieldChecks.assertIndexable(key, field.text, field);
        this[field.text].add(key);
      }
      // A scalar child is embedded in `_doc`, so its paths stay addressable; a relation stores only an id.
      if (field.isClass && field.isScalar) this.#mergeChild(key, field);
    }
    return this;
  }

  #mergeChild(key: string, parent: ConstantField) {
    const child = parent.modelRef.text as TextFieldPaths;
    for (const role of textFieldRoles) {
      for (const path of [...child[role], ...child.children[role]]) {
        if (!process.env.AKAN_BUNDLE_COMMAND) TextFieldChecks.assertReachable(`${key}.${path}`, parent);
        this.children[role].add(`${key}.${path}`);
      }
    }
  }
}

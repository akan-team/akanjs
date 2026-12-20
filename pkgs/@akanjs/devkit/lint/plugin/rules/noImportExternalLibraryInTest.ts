import { defineRule } from "../ruleKit";
import { externalImportVisitor, internalImport } from "./noImportExternalLibrary";

export const noImportExternalLibraryInTest = defineRule(
  "error",
  {
    external:
      "External libraries should not be imported in a module test. Only internal packages and the runtime's node: and bun: modules are permitted.",
  },
  externalImportVisitor((source) => internalImport.test(source) || /^(?:bun|node):/.test(source)),
);

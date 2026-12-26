import { defineRule, isTestFile, sourceOf } from "../ruleKit";

const moduleFile = /(?:apps|libs)[/\\][^/\\]+[/\\]lib[/\\][^/\\]+[/\\][^/\\]+\.tsx?$/;
const moduleUiFile = /[/\\]lib[/\\].+\.tsx$/;
const deepAlias = /^@(?:apps|libs)\/[^/]+\/[^/]+\/.+$/;
const libModel = /^@libs\/([^/]+)\/lib\/(?:__scalar\/)?([^/]+)\/\2\.constant$/;
const capitalize = (name: string) => `${name.charAt(0).toUpperCase()}${name.slice(1)}`;
const envEntry = /^@apps\/[^/]+\/env\/env\.(?:client|server)$/;

export const noDeepInternalImport = defineRule(
  "error",
  {
    alias:
      "@apps and @libs imports should only reference the first two path segments after the alias: a layer such as @libs/<lib>/ui, or @libs/<lib>/client and @libs/<lib>/server for what is under lib/.",
    libModel:
      'A model of {{lib}} comes from the library itself: `import { cnst as {{lib}} } from "@libs/{{lib}}"`, then `{{lib}}.{{model}}`, as in `field({{lib}}.{{model}})`.',
    parents:
      "Module files should not import from two or more parent directories. Import from the layer barrel instead: @apps/<app>/<layer> or @libs/<lib>/<layer>.",
    relative:
      "Module UI (.tsx) files under lib must not use internal relative imports like ../cnst. Import from the package client/server entrypoint instead.",
  },
  (context) => {
    const { filename } = context;
    if (isTestFile(filename)) return {};
    const messageIdOf = (source: string) => {
      if (deepAlias.test(source) && !envEntry.test(source)) return "alias";
      if (moduleFile.test(filename) && source.startsWith("../../")) return "parents";
      if (moduleUiFile.test(filename) && source.startsWith("../")) return "relative";
      return null;
    };
    return {
      ImportDeclaration: (node) => {
        const source = sourceOf(node);
        const [, lib, model] = source.match(libModel) ?? [];
        if (lib && model && !filename.replaceAll("\\", "/").includes(`/libs/${lib}/`)) {
          context.report({ node: node.source, messageId: "libModel", data: { lib, model: capitalize(model) } });
          return;
        }
        const messageId = messageIdOf(source);
        if (messageId) context.report({ node: node.source, messageId });
      },
    };
  },
);

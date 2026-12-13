import type { App } from "../commandDecorators";

export const bundleDefine = (app: App, production: boolean, renderEnv: "ssr" | "csr"): Record<string, string> => {
  const nodeEnv = production ? "production" : (process.env.NODE_ENV ?? "development");
  return {
    "process.env.NODE_ENV": JSON.stringify(nodeEnv),
    "process.env.AKAN_PUBLIC_RENDER_ENV": JSON.stringify(renderEnv),
    //? NODE_ENV is production under `NODE_ENV=production akan start` too; this says the page's vendors were narrowed.
    "process.env.AKAN_BUNDLE_COMMAND": JSON.stringify(production ? "build" : "start"),
    //? "files" in a split CSR build alone, which writes a dictionary file per locale (`CsrDictionaryFiles`); a bundle
    //? under "inline" carries every locale's texts, as a dev artifact and an MCP App view, each one file, must.
    "process.env.AKAN_CSR_DICTIONARY": JSON.stringify("inline"),
    //? Sorted: Windows hands a child its environment sorted, while keys the config sets at runtime trail the parent's,
    //? and the dev registries hash this object to tell a worker's build from the builder's.
    ...Object.fromEntries(
      Object.entries(app.getPublicEnv())
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([key, value]) => [`process.env.${key}`, JSON.stringify(value)]),
    ),
  };
};

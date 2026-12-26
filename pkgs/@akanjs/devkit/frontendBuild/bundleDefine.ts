//? Bun 1.5 fails a build that asks for the Fast Refresh transform once NODE_ENV is production (`NODE_ENV=production akan start`).
export const allowsFastRefresh = (define: Readonly<Record<string, string>>): boolean =>
  define["process.env.NODE_ENV"] !== JSON.stringify("production");

export const bundleDefine = (
  publicEnv: Readonly<Record<string, string>>,
  production: boolean,
  renderEnv: "ssr" | "csr",
): Record<string, string> => {
  const nodeEnv = production ? "production" : (process.env.NODE_ENV ?? "development");
  return {
    "process.env.NODE_ENV": JSON.stringify(nodeEnv),
    "process.env.AKAN_PUBLIC_RENDER_ENV": JSON.stringify(renderEnv),
    //? NODE_ENV is production under `NODE_ENV=production akan start` too; this says the page's vendors were narrowed.
    "process.env.AKAN_BUNDLE_COMMAND": JSON.stringify(production ? "build" : "start"),
    //? "files" in a split CSR build alone, which writes a dictionary file per locale (`CsrDictionaryFiles`); a bundle
    //? under "inline" carries every locale's texts, as a dev artifact and an MCP App view, each one file, must.
    "process.env.AKAN_CSR_DICTIONARY": JSON.stringify("inline"),
    //? Empty rather than absent: a page of an app that names no zone then drops the lines that read it.
    "process.env.AKAN_PUBLIC_TIME_ZONE": JSON.stringify(""),
    //? Sorted: Windows hands a child its environment sorted, while keys the config sets at runtime trail the parent's,
    //? and the dev registries hash this object to tell a worker's build from the builder's.
    ...Object.fromEntries(
      Object.entries(publicEnv)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([key, value]) => [`process.env.${key}`, JSON.stringify(value)]),
    ),
  };
};

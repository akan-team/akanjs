import path from "node:path";

const ALONE = "akan-alone:";

/** Gives the variables of each file short names, one file apart from the next. */
export class ChunkMinifier {
  static async minify(sources: readonly string[]): Promise<string[]> {
    const written = [...sources.entries()].filter(([, source]) => source.trim() !== "");
    if (written.length === 0) return [...sources];
    const result = await Bun.build({
      entrypoints: written.map(([index]) => `${ALONE}${index}`),
      target: "browser",
      format: "esm",
      splitting: false,
      minify: true,
      naming: "[name].[ext]",
      plugins: [
        {
          name: "akan-minify-chunks",
          setup: (build) => {
            build.onResolve({ filter: /.*/ }, ({ path: specifier }) =>
              specifier.startsWith(ALONE)
                ? { path: specifier.slice(ALONE.length), namespace: "akan-alone" }
                : { path: specifier, external: true },
            );
            build.onLoad({ filter: /.*/, namespace: "akan-alone" }, ({ path: index }) => ({
              contents: sources[Number(index)] ?? "",
              loader: "js",
            }));
          },
        },
      ],
    });
    if (!result.success)
      throw new AggregateError(result.logs, "[ClientChunkLinker] could not minify the client chunks");
    const texts = new Map(
      await Promise.all(
        result.outputs.map(async (output) => [path.basename(output.path, ".js"), await output.text()] as const),
      ),
    );
    return sources.map((source, index) => {
      if (source.trim() === "") return source;
      const text = texts.get(String(index)) ?? texts.get(`${ALONE}${index}`);
      if (text === undefined) throw new Error(`[ClientChunkLinker] the minified chunk ${index} was not written`);
      return text;
    });
  }
}

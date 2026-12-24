import path from "node:path";
import { BundledChunk } from "./bundledChunk";

export interface ChunkJoinerInput {
  sourceOf: (chunk: string) => string;
  /** The names a chunk exports. */
  exportsOf: (chunk: string) => readonly string[];
  /** The chunk a specifier in another loads, or null for one the bundle left as it was. */
  chunkOf: (from: string, specifier: string) => string | null;
  minify: boolean;
}

export interface JoinedChunk {
  key: string;
  members: readonly string[];
  read: BundledChunk;
}

const PIECE = "akan-piece:";
const JOINED = "akan-joined:";
const OTHER = "akan-chunk:";

/** Bundles each group of chunks into one file that runs its members in the order given and exports what they did. */
export class ChunkJoiner {
  /** Stands before a chunk outside the group in what is left of the code. */
  static readonly outside = OTHER;

  static nameOf(member: number, exported: number): string {
    return `p${member}_${exported}`;
  }

  static async join(
    groups: readonly (readonly string[])[],
    { sourceOf, exportsOf, chunkOf, minify }: ChunkJoinerInput,
  ): Promise<JoinedChunk[]> {
    const groupOf = new Map(groups.flatMap((members, index) => members.map((file) => [file, index] as const)));
    const result = await Bun.build({
      entrypoints: groups.map((_, index) => `${JOINED}${index}`),
      target: "browser",
      format: "esm",
      splitting: false,
      minify,
      naming: "[name].[ext]",
      plugins: [
        {
          name: "akan-join-chunks",
          setup: (build) => {
            build.onResolve({ filter: /.*/ }, ({ path: specifier, importer }) => {
              if (specifier.startsWith(JOINED))
                return { path: specifier.slice(JOINED.length), namespace: "akan-joined" };
              if (specifier.startsWith(PIECE)) return { path: specifier.slice(PIECE.length), namespace: "akan-piece" };
              const chunk = chunkOf(importer, specifier);
              if (!chunk) return { path: specifier, external: true };
              const group = groupOf.get(importer);
              return group !== undefined && groupOf.get(chunk) === group
                ? { path: chunk, namespace: "akan-piece" }
                : { path: `${OTHER}${chunk}`, external: true };
            });
            build.onLoad({ filter: /.*/, namespace: "akan-joined" }, ({ path: index }) => ({
              contents: (groups[Number(index)] ?? [])
                .map((file, member) => {
                  const held = exportsOf(file).map(
                    (name, exported) => `${name} as ${ChunkJoiner.nameOf(member, exported)}`,
                  );
                  return `export{${held.join(",")}}from${JSON.stringify(`${PIECE}${file}`)};`;
                })
                .join("\n"),
              loader: "js",
            }));
            build.onLoad({ filter: /.*/, namespace: "akan-piece" }, ({ path: file }) => ({
              contents: sourceOf(file),
              loader: "js",
            }));
          },
        },
      ],
    });
    if (!result.success) throw new AggregateError(result.logs, "[ClientChunkLinker] could not join the client chunks");
    const texts = new Map<string, string>(
      await Promise.all(
        result.outputs.map(async (output) => [path.basename(output.path, ".js"), await output.text()] as const),
      ),
    );
    return groups.map((members, index) => {
      const key = `${JOINED}${index}`;
      const text = texts.get(String(index)) ?? texts.get(key);
      if (text === undefined || members.length === 0)
        throw new Error(`[ClientChunkLinker] the joined chunk ${index} was not written`);
      const read = BundledChunk.read(text, (specifier) =>
        specifier.startsWith(OTHER) ? specifier.slice(OTHER.length) : null,
      );
      return { key, members, read };
    });
  }
}

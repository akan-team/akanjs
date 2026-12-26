import { readdir, stat } from "node:fs/promises";
import path from "node:path";
import type { Gate, GateRow, Measurements } from "./gate";

/**
 * The bytes a built app ships, per entry and per group of files whose names carry a hash, and what one page loads
 * first. An entry counts with the chunks it imports at its start: its own size falls as soon as any code it shares is
 * imported on demand somewhere, and the process loads as much as before. A rise past the larger of 1% and 4KB fails,
 * of an entry past 8KB at most, or past one file more a page; the slack absorbs a version string or a renamed chunk,
 * not a dependency pulled into the image.
 */
export class BundleSizeGate implements Gate {
  readonly name = "bundle-size";
  readonly recordsBaseline = true;
  static readonly #relativeSlack = 0.01;
  static readonly #absoluteSlack = 4096;
  static readonly #entrySlack = 8192;
  static readonly #entries = [
    "main.js",
    "main.bundle.js",
    "ops.bundle.js",
    "server.js",
    "rscWorker.js",
    "console-runtime.js",
  ];
  static readonly #chunkPattern = /^chunk-.+\.js$/;
  static readonly #imports = new Bun.Transpiler({ loader: "js" });
  static readonly #fileCounts = { median: "page files (median)", most: "page files (most)" };
  readonly #distDir: string;
  readonly #metaDir: string;
  readonly #routeFiles: string;
  readonly #startFiles = new Map<string, Map<string, number>>();

  constructor(root: string, app = "minimal") {
    this.#distDir = path.join(root, "dist", "apps", app);
    this.#metaDir = path.join(root, "local", "build-meta", app);
    this.#routeFiles = path.join(root, "apps", app, ".akan", "cache", "route-files.json");
  }

  /** The inputs that put the most bytes into an entry, read off the metafile `AKAN_BUILD_METAFILE=1` builds write. */
  async contributors(entry: string, limit = 10): Promise<{ input: string; bytes: number }[]> {
    const names = await readdir(this.#metaDir).catch(() => []);
    const bytesByInput = new Map<string, number>();
    const startFiles = this.#startFiles.get(entry);
    if (!startFiles && entry !== "chunk-*.js") return [];
    for (const name of names.filter((file) => file.endsWith(".json"))) {
      const { outputs } = (await Bun.file(path.join(this.#metaDir, name)).json()) as {
        outputs: Record<string, { inputs: Record<string, { bytesInOutput: number }> }>;
      };
      for (const [output, { inputs }] of Object.entries(outputs)) {
        const file = path.basename(output);
        if (startFiles ? !startFiles.has(file) : !BundleSizeGate.#chunkPattern.test(file)) continue;
        for (const [input, { bytesInOutput }] of Object.entries(inputs))
          bytesByInput.set(input, (bytesByInput.get(input) ?? 0) + bytesInOutput);
      }
    }
    return [...bytesByInput]
      .map(([input, bytes]) => ({ input, bytes }))
      .sort((a, b) => b.bytes - a.bytes)
      .slice(0, limit);
  }

  static async #sizeOf(file: string) {
    return (await stat(file).catch(() => null))?.size ?? 0;
  }

  static async #treeSize(dir: string): Promise<number> {
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    let total = 0;
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      total += entry.isDirectory() ? await BundleSizeGate.#treeSize(full) : await BundleSizeGate.#sizeOf(full);
    }
    return total;
  }

  async measure(): Promise<Measurements> {
    if (!(await Bun.file(path.join(this.#distDir, "main.js")).exists()))
      throw new Error(`${this.#distDir} has no main.js: run \`bun run akan build minimal\` first, or pass --build`);
    const build = (await Bun.file(path.join(this.#distDir, "akan.build.json"))
      .json()
      .catch(() => null)) as { profile?: string } | null;
    if (build?.profile === "verify")
      throw new Error(
        `${this.#distDir} is akan verify's partial output: run \`bun run akan build minimal\` first, or pass --build`,
      );
    const measured: Measurements = {};
    for (const entry of BundleSizeGate.#entries) {
      const startFiles = await this.#loadedAtStart(entry);
      this.#startFiles.set(entry, startFiles);
      measured[entry] = [...startFiles.values()].reduce((sum, size) => sum + size, 0);
    }
    const files = await readdir(this.#distDir);
    const chunks = files.filter((file) => BundleSizeGate.#chunkPattern.test(file));
    measured["chunk-*.js"] = (
      await Promise.all(chunks.map((file) => BundleSizeGate.#sizeOf(path.join(this.#distDir, file))))
    ).reduce((sum, size) => sum + size, 0);
    measured["public/"] = await BundleSizeGate.#treeSize(path.join(this.#distDir, "public"));
    measured["csr/"] = await BundleSizeGate.#treeSize(path.join(this.#distDir, "csr"));
    return { ...measured, ...(await this.#pageLoads()) };
  }

  async #loadedAtStart(entry: string): Promise<Map<string, number>> {
    const sizes = new Map<string, number>([[entry, 0]]);
    for (const file of sizes.keys()) {
      const source = await Bun.file(path.join(this.#distDir, file)).bytes();
      sizes.set(file, source.byteLength);
      for (const { path: imported, kind } of BundleSizeGate.#imports.scanImports(source)) {
        const chunk = path.basename(imported);
        if (kind === "import-statement" && BundleSizeGate.#chunkPattern.test(chunk) && !sizes.has(chunk))
          sizes.set(chunk, 0);
      }
    }
    return sizes;
  }

  async #pageLoads(): Promise<Measurements> {
    const { files, routes, opened } = (await Bun.file(this.#routeFiles).json()) as {
      files: { servedBytes: number }[];
      routes: Record<string, number[]>;
      opened: Record<string, number[]>;
    };
    const pages = Object.values(routes);
    const inOrder = (values: number[]) => values.toSorted((a, b) => a - b);
    const bytesOf = (held: number[]) => held.reduce((sum, file) => sum + (files[file]?.servedBytes ?? 0), 0);
    const counts = inOrder(pages.map((held) => held.length));
    const bytes = inOrder(pages.map(bytesOf));
    const openedBytes = inOrder(Object.keys(routes).map((route) => bytesOf(opened[route] ?? [])));
    const middle = Math.floor(pages.length / 2);
    const { median, most } = BundleSizeGate.#fileCounts;
    return {
      [median]: counts[middle] ?? 0,
      [most]: counts.at(-1) ?? 0,
      "page JS (median)": bytes[middle] ?? 0,
      "page JS (most)": bytes.at(-1) ?? 0,
      "page opens (median)": openedBytes[middle] ?? 0,
      "page opens (most)": openedBytes.at(-1) ?? 0,
    };
  }

  check(measured: Measurements, baseline: Measurements | undefined): GateRow[] {
    return Object.entries(measured).map(([metric, value]) => {
      const recorded = baseline?.[metric] ?? null;
      const isCount = Object.values(BundleSizeGate.#fileCounts).includes(metric);
      const startFiles = this.#startFiles.get(metric);
      const byShare = Math.max(
        Math.ceil((recorded ?? 0) * BundleSizeGate.#relativeSlack),
        BundleSizeGate.#absoluteSlack,
      );
      const slack = startFiles ? Math.min(byShare, BundleSizeGate.#entrySlack) : byShare;
      const limit = recorded === null ? null : recorded + (isCount ? 1 : slack);
      const row: GateRow = { metric, value, baseline: recorded, limit, unit: isCount ? "count" : "bytes" };
      if (!startFiles || startFiles.size < 2) return row;
      const own = ((startFiles.get(metric) ?? 0) / 1024).toFixed(1);
      return { ...row, note: `${own}KB in the file, the rest in ${startFiles.size - 1} chunks it loads at its start` };
    });
  }
}

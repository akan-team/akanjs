import { existsSync } from "node:fs";
import { mkdir, rm } from "node:fs/promises";
import path from "node:path";
import type { App } from "../command";
import { BackgroundSource } from "./backgroundSource";
import type { BuildTarget } from "./buildTarget";
import { CsrBundle } from "./csrBundle";
import { HtmlInliner } from "./htmlInliner";

type MetafileInputs = NonNullable<Bun.BuildOutput["metafile"]>["inputs"];

//* The page a native shell opens without a window: `background.ts` in one HTML file, with the names of its handlers
//* beside it. Built beside `csr/`, never inside it: a web server serves `csr/`, and no browser opens this page.
export class BackgroundPageBuilder {
  static readonly dirName = "background";
  static readonly page = "background.html";
  static readonly handlers = "background.json";
  /** What a page without a window has no use for, and what makes it slow to start. */
  static readonly #refused = /(?:^|\/)(?:apps|libs)\/.*(?:\.store\.ts|\.tsx)$|(?:^|\/)node_modules\/react-dom\//;

  readonly #app: App;
  readonly #target: BuildTarget;

  constructor(app: App, target: BuildTarget) {
    this.#app = app;
    this.#target = target;
  }

  static outputDirOf(outDir: string) {
    return path.join(outDir, BackgroundPageBuilder.dirName);
  }

  get outputDir(): string {
    return BackgroundPageBuilder.outputDirOf(this.#target.outDir);
  }

  async build(options: ReturnType<typeof CsrBundle.options>): Promise<BackgroundSource | null> {
    await rm(this.outputDir, { recursive: true, force: true });
    const source = await BackgroundSource.of(this.#app);
    if (!source) return null;
    const generatedDir = path.join(this.#app.cwdPath, ".akan", "generated", BackgroundPageBuilder.dirName);
    await mkdir(generatedDir, { recursive: true });
    const entry = path.join(generatedDir, "background.entry.ts");
    const result = await Bun.build({
      ...options,
      plugins: [...options.plugins, await CsrBundle.barrelImportsPlugin(this.#app, this.#target, { stores: false })],
      entrypoints: [entry],
      files: { [entry]: this.#entryOf(source) },
      root: generatedDir,
      metafile: true,
    });
    const [output] = result.outputs;
    if (!result.success || !output) {
      const logs = result.logs.map((log) => log.message).join("\n");
      throw new Error(`[background-build] failed${logs ? `\n${logs}` : ""}`);
    }
    if (result.metafile) BackgroundPageBuilder.assertWindowless(result.metafile.inputs);
    const script = await output.text();
    await Bun.write(path.join(this.outputDir, BackgroundPageBuilder.page), this.#htmlOf(script));
    await Bun.write(
      path.join(this.outputDir, BackgroundPageBuilder.handlers),
      `${JSON.stringify({ handlers: source.handlers })}\n`,
    );
    const kb = Math.round(Buffer.byteLength(script) / 1024);
    this.#app.log(`${BackgroundSource.fileName}: ${source.handlers.join(", ")} in a page of ${kb} KB`);
    return source;
  }

  /** Refuses a component or a store, and names the imports that lead to it. */
  static assertWindowless(inputs: MetafileInputs) {
    const names = Object.keys(inputs);
    const refused = names.find((name) => BackgroundPageBuilder.#refused.test(name.split(path.sep).join("/")));
    if (!refused) return;
    const chain = [refused];
    for (;;) {
      const importer = names.find(
        (name) => !chain.includes(name) && inputs[name]?.imports.some((imported) => imported.path === chain[0]),
      );
      if (!importer) break;
      chain.unshift(importer);
    }
    const said = chain.filter((name) => !/background\.entry\.ts$|\/node_modules\//.test(name)).join("\n  → ");
    throw new Error(
      `${BackgroundSource.fileName} runs in a page without a window, which has no component and no store:\n  ${said}`,
    );
  }

  //? By path: through its barrel, `akanjs/webkit` brings what draws a page.
  #entryOf(source: BackgroundSource) {
    const boot = path.join(path.dirname(Bun.resolveSync("akanjs/webkit", this.#app.cwdPath)), "bootBackground.ts");
    if (!existsSync(boot)) throw new Error(`${BackgroundSource.fileName} needs a newer akanjs than this app has.`);
    return `import { bootBackground } from ${JSON.stringify(boot)};
import handlers from ${JSON.stringify(source.filePath)};
void bootBackground(handlers);
`;
  }

  #htmlOf(script: string) {
    return `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>${this.#app.name}</title>
  </head>
  <body>
    <script type="module">
${HtmlInliner.escapeInlineScript(script)}
</script>
  </body>
</html>
`;
  }
}

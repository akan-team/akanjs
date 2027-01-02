import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import path from "node:path";

const vendor = (name: string) => path.join(import.meta.dir, "../vendor", `${name}.ts`);
const shellEntries = [
  path.join(import.meta.dir, "rscClient.tsx"),
  path.join(import.meta.dir, "rscSegmentOutlet.tsx"),
  ...["akanjs-base", "akanjs-common", "akanjs-client", "akanjs-fetch", "akanjs-constant"].map(vendor),
];
const storeEntries = ["akanjs-store", "akanjs-store-agent"].map(vendor);
const isImmer = (input: string) => input.includes("/immer/");

//? Bun chunks a module by the set of entries reaching it, so every vendor is built at once, as in production.
const eagerInputsByEntry = async () => {
  const result = await Bun.build({
    entrypoints: [...shellEntries, ...storeEntries],
    target: "browser",
    format: "esm",
    splitting: true,
    metafile: true,
    throw: true,
    conditions: ["production"],
    external: ["react", "react-dom", "react-dom/client", "react/jsx-runtime", "scheduler"],
  });
  const outputs = result.metafile?.outputs ?? {};
  const eagerFrom = (entry: string) => {
    const seen = new Set<string>();
    const load = (outputPath: string) => {
      if (seen.has(outputPath) || !outputs[outputPath]) return;
      seen.add(outputPath);
      for (const imp of outputs[outputPath].imports) if (imp.kind === "import-statement") load(imp.path);
    };
    for (const [outputPath, output] of Object.entries(outputs))
      if (output.entryPoint && path.resolve(output.entryPoint) === entry) load(outputPath);
    return [...seen].flatMap((outputPath) => Object.keys(outputs[outputPath]?.inputs ?? {}));
  };
  return new Map([...shellEntries, ...storeEntries].map((entry) => [entry, eagerFrom(entry)]));
};

describe("the vendors a store-less page loads", () => {
  test("leave immer to akanjs/store", async () => {
    const eager = await eagerInputsByEntry();
    expect(
      shellEntries.flatMap((entry) =>
        (eager.get(entry) ?? []).filter(isImmer).map((input) => `${path.basename(entry)} loads ${input}`),
      ),
    ).toEqual([]);
    expect(storeEntries.map((entry) => (eager.get(entry) ?? []).some(isImmer))).toEqual([true, true]);
  }, 60_000);
});

const akanjsRoot = path.join(import.meta.dir, "../..");
const bundled = async (entries: string[], target: "browser" | "bun", external: string[] = []) => {
  const result = await Bun.build({
    entrypoints: entries.map((entry) => path.join(akanjsRoot, entry)),
    target,
    format: "esm",
    splitting: true,
    metafile: true,
    minify: { syntax: true },
    throw: true,
    conditions: ["production"],
    external: ["react", "react-dom", "react-dom/client", "react/jsx-runtime", "scheduler", ...external],
  });
  return Object.values(result.metafile?.outputs ?? {});
};
const heldIn = (outputs: Awaited<ReturnType<typeof bundled>>) =>
  outputs.flatMap(({ inputs }) =>
    Object.entries(inputs).flatMap(([input, { bytesInOutput }]) =>
      bytesInOutput > 0 ? [path.relative(akanjsRoot, path.resolve(input)).replaceAll(path.sep, "/")] : [],
    ),
  );

describe("the akanjs/client vendor", () => {
  test("has every name of the barrel and of each file it adds: `export *` drops one that two files give", async () => {
    const exportsOf = async (entry: string) =>
      (await bundled([entry], "browser")).find(({ entryPoint }) => entryPoint)?.exports ?? [];
    const { imports } = new Bun.Transpiler({ loader: "ts" }).scan(await Bun.file(vendor("akanjs-client")).text());
    const added = imports.map(({ path: from }) => from).filter((from) => from.startsWith("."));
    expect(added).toContain("../../client/cookie");
    const files = added.map((from) => {
      const file = path.join("server/vendor", from);
      return existsSync(path.join(akanjsRoot, `${file}.ts`)) ? `${file}.ts` : `${file}.tsx`;
    });
    const names = (await Promise.all(["client/index.ts", ...files].map(exportsOf))).flat();
    const held = new Set(await exportsOf("server/vendor/akanjs-client.ts"));
    expect(names.length).toBeGreaterThan(100);
    expect(names.filter((name) => !held.has(name))).toEqual([]);
  }, 60_000);
});

describe("a browser's bundle", () => {
  const serverOnly = [
    "base/databaseModes.ts",
    "common/homeRedirects.ts",
    "common/requestOrigin.ts",
    "common/TraceContext.ts",
  ];
  const entries = ["base/baseEnv.ts", "client/requestRoute.ts", "fetch/client/fetchCaller.ts"];

  test("carries none of what only a server runs, and a server's carries it", async () => {
    const [browser, server] = await Promise.all(
      (["browser", "bun"] as const).map((target) => bundled(entries, target)),
    );
    expect(heldIn(browser ?? []).filter((file) => serverOnly.includes(file))).toEqual([]);
    expect(new Set(heldIn(server ?? []).filter((file) => serverOnly.includes(file)))).toEqual(new Set(serverOnly));
  }, 60_000);

  test("joins the heads a server made without the class that makes them", async () => {
    const held = heldIn(await bundled(["server/browser/rscSegmentOutlet.tsx"], "browser"));
    expect(held).toContain("client/route/headSnapshots.ts");
    expect(held).not.toContain("client/route/RouteHead.ts");
  }, 60_000);

  test("of a page a server draws does not listen to the keyboard of an app shell", async () => {
    const deviceIn = async (renderEnv: "ssr" | "csr") => {
      const { outputs } = await Bun.build({
        entrypoints: [path.join(akanjsRoot, "client/device.ts")],
        target: "browser",
        splitting: true,
        minify: { syntax: true },
        define: { "process.env.AKAN_PUBLIC_RENDER_ENV": JSON.stringify(renderEnv) },
        external: ["akanjs/*", "@akanjs/*"],
      });
      const texts = await Promise.all(outputs.map((output) => output.text()));
      return texts.find((text) => text.includes("listenKeyboardChanged")) ?? "";
    };
    expect(await deviceIn("csr")).toContain("willShow");
    const drawn = await deviceIn("ssr");
    expect(drawn).toContain("listenKeyboardChanged");
    expect(drawn).not.toContain("willShow");
  }, 60_000);

  test("of a page a server draws does without the slide of the app shell's pages", async () => {
    const held = heldIn(await bundled(["ui/System/Client.tsx"], "browser", ["akanjs/*", "@akanjs/*"]));
    expect(held).toContain("webkit/FrameRootVars.ts");
    expect(held).not.toContain("webkit/csrSlide.ts");
  }, 60_000);
});

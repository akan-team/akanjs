import { describe, expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { writeJson } from "../test/testHelpers";
import { stagedBuilds } from "./applicationBuild.fixture";

const stage = stagedBuilds();
const nameOf = (file: string) => file.replaceAll("\\", "/").split("/").slice(-2).join("/");
const asked = (config: Bun.BuildConfig, dist: string) => {
  const naming = config.naming as { entry?: string; chunk?: string };
  const define = config.define ?? {};
  return {
    entry: config.entrypoints.map(nameOf).join(" "),
    into: path.relative(dist, config.outdir ?? "").replaceAll("\\", "/"),
    as: naming.entry,
    chunks: naming.chunk,
    plugins: (config.plugins ?? []).map(({ name }) => name),
    ...(config.splitting ? { splitting: true } : {}),
    ...(config.conditions ? { conditions: config.conditions } : {}),
    ...(config.metafile ? { metafile: true } : {}),
    ...(config.banner ? { banner: true } : {}),
    ...(define["process.env.AKAN_BUNDLE_COMMAND"] ? { command: define["process.env.AKAN_BUNDLE_COMMAND"] } : {}),
  };
};
const workers = '{ workers: { resize: "./srvkit/resize.ts", mail: "./srvkit/mail.ts" } }';
const workerFiles = { "srvkit/resize.ts": "", "srvkit/mail.ts": "" };

describe("the backend of a build", () => {
  test("is asked of the bundler one bundle after another, each with its own entry, name and conditions", async () => {
    const { app, runner, bundles } = await stage({ config: workers, files: workerFiles });
    const { phases } = await runner.build();
    const chunks = "chunk-[hash].[ext]";
    const own = ["akan-date-locales", "akan-runtime-imports"];
    const backend = [...own, "akan-backend-externalize-specifiers", "akan-server-env", "akan-server-dirname"];
    const plugins = bundles.map((config) => (config.plugins ?? []).map(({ name }) => name));
    expect(plugins[0]).toHaveLength(own.length);
    expect(plugins[3]).toHaveLength(backend.length);
    const [shared = [], , , server = []] = plugins;
    expect(bundles.map((config) => asked(config, app.dist.cwdPath))).toEqual([
      { entry: "lifecycle/loadBuildEnv.ts", into: "", as: "akan.env.js", chunks: undefined, plugins: shared },
      {
        entry: "portal/main.ts",
        into: "",
        as: "main.bundle.js",
        chunks: undefined,
        plugins: ["akan-ops-apart", ...server],
        metafile: true,
      },
      { entry: "ops/opsCommand.ts", into: "", as: "ops.bundle.js", chunks: undefined, plugins: server, metafile: true },
      {
        entry: "portal/server.ts",
        into: "",
        as: "[name].[ext]",
        chunks,
        plugins: server,
        splitting: true,
        metafile: true,
      },
      {
        entry: "worker/rscWorker.tsx",
        into: "",
        as: "[name].[ext]",
        chunks,
        plugins: server,
        conditions: ["react-server"],
        metafile: true,
        command: '"build"',
      },
      { entry: "server/console.ts", into: "", as: "console-runtime.[ext]", chunks, plugins: shared },
      { entry: "srvkit/resize.ts", into: "workers", as: "resize.[ext]", chunks, plugins: server, metafile: true },
      { entry: "srvkit/mail.ts", into: "workers", as: "mail.[ext]", chunks, plugins: server, metafile: true },
    ]);
    for (const { define, minify, target } of bundles) {
      expect(define?.["process.env.NODE_ENV"]).toBe('"production"');
      expect(minify).toEqual({ whitespace: true, syntax: true, identifiers: false });
      expect(target).toBe("bun");
    }
    expect(phases.find(({ id }) => id === "backend")?.summary).toBe("7 entrypoints, 2 outputs");
    expect(await readFile(path.join(app.dist.cwdPath, "main.js"), "utf8")).toBe(
      'import "./akan.env.js";\nawait import("./main.bundle.js");\n',
    );
  });

  test("holds no render worker where no page is drawn on the server, and counts what the bundler wrote", async () => {
    const outputs = [{}, {}] as Bun.BuildArtifact[];
    const { runner, bundles } = await stage({ config: "{ web: false }", bundle: () => ({ outputs }) });
    const { phases } = await runner.build();
    expect(bundles.map(({ entrypoints }) => nameOf(entrypoints[0] ?? ""))).toEqual([
      "lifecycle/loadBuildEnv.ts",
      "portal/main.ts",
      "ops/opsCommand.ts",
      "portal/server.ts",
      "server/console.ts",
    ]);
    expect(phases.find(({ id }) => id === "backend")?.summary).toBe("4 entrypoints, 12 outputs");
  });

  test("leaves outside what the image installs, and nothing that only begins the same", async () => {
    const { runner, bundles } = await stage({
      config: '{ externalLibs: ["@scope/native.lib"] }',
      prepare: (root) => writeJson(path.join(root, "package.json"), { dependencies: { "@scope/native.lib": "1.0.0" } }),
    });
    await runner.build();
    const isOutside = (specifier: string, of = 3) => {
      let answer: unknown;
      for (const plugin of bundles[of]?.plugins ?? []) {
        if (!plugin.name.includes("external")) continue;
        void plugin.setup({
          onResolve: ({ filter }: { filter: RegExp }, take: (args: { path: string }) => unknown) => {
            if (filter.test(specifier)) answer = take({ path: specifier });
          },
        } as unknown as Bun.PluginBuilder);
      }
      return answer !== undefined && (answer as { external?: boolean }).external === true;
    };
    for (const specifier of [
      "@scope/native.lib",
      "@scope/native.lib/deep/file",
      "react",
      "react/jsx-runtime",
      "react-dom/server.browser",
      "react-server-dom-webpack/client.node",
      "bullmq",
      "ioredis",
      "postgres",
      "protobufjs/minimal",
    ])
      expect([specifier, isOutside(specifier)]).toEqual([specifier, true]);
    for (const specifier of ["react-icons", "@scope/nativeXlib", "@scope/native.libs", "postgres-array", "dayjs"])
      expect([specifier, isOutside(specifier)]).toEqual([specifier, false]);
    expect(isOutside("react", 0)).toBe(false);
  });

  test("stops at the first bundle that fails, named with what the bundler said", async () => {
    const said = new Error("no such export") as unknown as Bun.BuildOutput["logs"][number];
    const { runner, bundles, heard } = await stage({
      bundle: ({ entrypoints }) =>
        entrypoints[0]?.endsWith("opsCommand.ts") ? { success: false, logs: [said] } : { success: true },
    });
    const failure = await runner.build().catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(AggregateError);
    expect(failure).toMatchObject({ message: "[ops] Bun.build failed", errors: [said] });
    expect(bundles).toHaveLength(3);
    expect(heard.slice(-2)).toEqual(["start backend", "fail backend"]);
  });

  test("names the entry a build has not got: the app's before any bundle, a worker's with who declares it", async () => {
    const worker = await stage({ config: workers, files: { "srvkit/resize.ts": "" } });
    await expect(worker.runner.build()).rejects.toThrow(
      `apps/portal/akan.config.ts: workers.mail names ${path.join("apps", "portal", "srvkit", "mail.ts")}, which does not exist.`,
    );
    expect(worker.bundles.map(({ entrypoints }) => nameOf(entrypoints[0] ?? "")).at(-1)).toBe("srvkit/resize.ts");

    const { app, runner, bundles } = await stage();
    await Bun.file(path.join(app.cwdPath, "server.ts")).delete();
    await expect(runner.build()).rejects.toThrow(`Backend entrypoint not found: ${app.cwdPath}/server.ts`);
    expect(bundles).toEqual([]);
  });

  test("keeps the metafile of each bundle under its entry's name when it is asked for them", async () => {
    process.env.AKAN_BUILD_METAFILE = "1";
    const { root, runner, bundles } = await stage({
      config: workers,
      files: workerFiles,
      bundle: ({ entrypoints }) => ({
        metafile: { inputs: {}, outputs: {}, of: nameOf(entrypoints[0] ?? "") } as unknown as Bun.BuildMetafile,
      }),
    });
    await runner.build();
    expect(bundles.every(({ metafile }) => metafile === true)).toBe(true);
    const dir = path.join(root, "local/build-meta/portal");
    const kept = await Array.fromAsync(new Bun.Glob("*.json").scan({ cwd: dir }));
    expect(kept.toSorted()).toEqual(
      ["console", "loadBuildEnv", "mail", "main", "opsCommand", "resize", "rscWorker", "server"].map(
        (name) => `${name}.json`,
      ),
    );
    expect(await Bun.file(path.join(dir, "main.json")).json()).toMatchObject({ of: "portal/main.ts" });
  });
});

import { describe, expect, test } from "bun:test";
import { cp, mkdir, realpath, symlink } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createTempApp, tempRoots, writeJson, writeText } from "../test/testHelpers";

const trackRoot = tempRoots();
const akanjsRoot = path.resolve(import.meta.dir, "../../../akanjs");
const appName = "atlas";
const appFiles: Record<string, string> = {
  "main.ts": 'console.info("main");\n',
  "lib/option.ts": `import { AkanOption } from "akanjs/server";
import { data } from "beside";
import type { LibOptions } from "./srv";

export const option = new AkanOption<LibOptions>();
export const beside = { data, late: async () => (await import("../common/late")).late };
`,
  "common/late.ts": 'import { data } from "beside";\n\nexport const late = data.length;\n',
  "env/env.client.ts": "export const env = {};\n",
  "env/env.server.ts": "export const env = {};\n",
  "page/styles.css": '@import "tailwindcss";\n',
  "page/_layout.tsx": `import "./styles.css";
import { rootLayout } from "akanjs/client";

export default rootLayout().render(({ children }) => <>{children}</>);
`,
  "page/_index.tsx": `import { Card } from "@apps/${appName}/ui/Card";
import { page } from "akanjs/client";
import { data } from "beside";

export default page().render(() => <Card title={data} />);
`,
  "page/more.tsx": `import { Card } from "@apps/${appName}/ui/Card";
import { Panel } from "@apps/${appName}/ui/Panel";
import { page } from "akanjs/client";

export default page().render(() => (
  <Panel>
    <Card title="more" />
  </Panel>
));
`,
  "ui/Card.tsx": `"use client";
import { useState } from "react";
import { FaBeer } from "react-icons/fa";

export const Card = ({ title }: { title: string }) => {
  const [count, setCount] = useState(0);
  return (
    <button className="text-lg" onClick={() => setCount(count + 1)}>
      <FaBeer /> {title} {count}
    </button>
  );
};
`,
  "ui/Panel.tsx": `"use client";
import { lazy } from "akanjs/webkit";
import type { ReactNode } from "react";
import { FaCoffee } from "react-icons/fa";

const Details = lazy(() => import("./Details"));

export const Panel = ({ children }: { children: ReactNode }) => (
  <section className="p-4">
    <FaCoffee />
    <Details />
    {children}
  </section>
);
`,
  "ui/Details.tsx": `import { useState } from "react";

export default function Details() {
  const [isOpen, setIsOpen] = useState(false);
  return <p onClick={() => setIsOpen(!isOpen)}>{isOpen ? "open" : "closed"}</p>;
}
`,
};
const besidePackage: Record<string, string> = {
  "package.json": '{ "name": "beside", "version": "1.0.0", "main": "lib/index.js" }\n',
  "lib/index.js":
    'const { readFileSync } = require("node:fs");\nconst { join } = require("node:path");\nexports.data = readFileSync(join(__dirname, "data.txt"), "utf8");\n',
  "lib/data.txt": "what lies beside the module",
};

const writeWorkspaceIn = async (parentDir: string) => {
  const { root } = trackRoot(await createTempApp(appName, parentDir));
  await mkdir(path.join(root, "node_modules"), { recursive: true });
  await symlink(akanjsRoot, path.join(root, "node_modules/akanjs"));
  for (const name of ["react", "react-dom", "react-server-dom-webpack", "react-icons", "tailwindcss"])
    await symlink(
      path.dirname(Bun.resolveSync(`${name}/package.json`, akanjsRoot)),
      path.join(root, "node_modules", name),
    );
  await writeJson(path.join(root, "tsconfig.json"), {
    compilerOptions: {
      target: "ESNext",
      jsx: "react-jsx",
      paths: { "@apps/*": ["./apps/*"], "@libs/*": ["./libs/*"] },
    },
    references: [],
  });
  await writeJson(path.join(root, "apps", appName, "tsconfig.json"), { extends: "../../tsconfig.json" });
  for (const [file, content] of Object.entries(besidePackage))
    await writeText(path.join(root, "node_modules/beside", file), content);
  for (const [file, content] of Object.entries(appFiles))
    await writeText(path.join(root, "apps", appName, file), content);
  return root;
};

const devkitFile = (file: string) => JSON.stringify(path.resolve(import.meta.dir, "..", file));
const buildScript = `
const { AppExecutor } = await import(${devkitFile("executors/appExecutor.ts")});
const { WorkspaceExecutor } = await import(${devkitFile("executors/workspaceExecutor.ts")});
const { ApplicationBuildRunner } = await import(${devkitFile("app/applicationBuildRunner.ts")});
const app = AppExecutor.from(new WorkspaceExecutor({ workspaceRoot: process.cwd(), repoName: "repo" }), "${appName}");
await app.scan();
await new ApplicationBuildRunner(app, { fast: true }).build();
`;

//? In a process of its own, as `akan build` is: Bun names a file it splits off by its path from the working folder.
const buildIn = async (root: string) => {
  const build = Bun.spawn([process.execPath, "-e", buildScript], {
    cwd: root,
    env: {
      ...process.env,
      AKAN_PUBLIC_APP_NAME: appName,
      AKAN_PUBLIC_REPO_NAME: "repo",
      AKAN_PUBLIC_SERVE_DOMAIN: "localhost",
      AKAN_PUBLIC_ENV: "local",
    },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [code, stdout, stderr] = await Promise.all([
    build.exited,
    new Response(build.stdout).text(),
    new Response(build.stderr).text(),
  ]);
  if (code !== 0) throw new Error(`the build in ${root} failed:\n${stdout}\n${stderr}`);
  const dist = path.join(root, "dist/apps", appName);
  const files = await Array.fromAsync(new Bun.Glob("**/*").scan({ cwd: dist, dot: true }));
  return new Map(
    await Promise.all(
      files.map(async (file) => {
        const bytes = await Bun.file(path.join(dist, file)).bytes();
        return [file.replaceAll("\\", "/"), Buffer.from(bytes)] as const;
      }),
    ),
  );
};

const baseArtifactOf = (files: Map<string, Buffer>): { pagesBundleBuildId: number; pagesBundlePath: string } =>
  JSON.parse(files.get(".akan/artifact/base-artifact.json")?.toString() ?? "null");

describe("akan build", () => {
  test("writes the same files, byte for byte, in two folders of different names, and names an edited client file's build anew", async () => {
    //? At one depth: the framework is linked here from outside both workspaces, and its path from each has to agree.
    const parent = path.join(await realpath(os.tmpdir()), `akan-any-folder-${Bun.randomUUIDv7()}`);
    trackRoot({ root: parent });
    const [first, second] = [
      await writeWorkspaceIn(path.join(parent, "one")),
      await writeWorkspaceIn(path.join(parent, "another-with-a-longer-name")),
    ];

    const [one, other] = [await buildIn(first), await buildIn(second)];

    const written = [...one.keys()].map((file) => file.replace(/[^/]+$/, ""));
    for (const dir of [
      "",
      "csr/_akan/csr/",
      ".akan/artifact/client/",
      ".akan/artifact/client-ssr/",
      ".akan/artifact/server/",
    ])
      expect(written).toContain(dir);
    expect([...other.keys()].sort()).toEqual([...one.keys()].sort());
    //? The one file that says when and where it was made.
    one.delete("akan.build.json");
    expect([...one].filter(([file, bytes]) => !other.get(file)?.equals(bytes)).map(([file]) => file)).toEqual([]);
    expect([...one].filter(([, bytes]) => bytes.includes(path.basename(first))).map(([file]) => file)).toEqual([]);

    const dist = path.join(first, "dist/apps", appName);
    const copy = path.join(parent, "releases/one");
    await cp(dist, copy, { recursive: true });
    for (const cwd of [dist, copy]) {
      const answered = Bun.spawnSync(
        [
          process.execPath,
          "-e",
          'const { option } = await import("./server.js"); console.log(option.beside.data, await option.beside.late());',
        ],
        { cwd, stdout: "pipe", stderr: "pipe" },
      );
      expect(answered.stdout.toString()).toContain(
        `${besidePackage["lib/data.txt"]} ${besidePackage["lib/data.txt"]?.length}\n`,
      );
    }

    const details = path.join(second, "apps", appName, "ui/Details.tsx");
    await writeText(details, (await Bun.file(details).text()).replace('"open"', '"unfolded"'));
    const [before, after] = [baseArtifactOf(other), baseArtifactOf(await buildIn(second))];
    expect(after.pagesBundlePath).toBe(before.pagesBundlePath);
    expect(after.pagesBundleBuildId).not.toBe(before.pagesBundleBuildId);
  }, 240_000);
});

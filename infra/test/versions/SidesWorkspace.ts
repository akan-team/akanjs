import { cp, mkdir, rename } from "node:fs/promises";
import path from "node:path";
import { nextCode } from "./nextCode";
import type { SideName } from "./Side";

export type BuildName = SideName | "next";

type Versions = Record<string, string>;

interface Manifest {
  dependencies: Versions;
  devDependencies: Versions;
  overrides?: Versions;
}

interface WorkspaceSource {
  /** Which commit the libraries and the versions beside the framework come from. */
  ref: string;
  /** The framework itself: a published version, or files packed from this tree. */
  packages: Versions;
}

/** A workspace with the app of `sides/`, installed and built with the CLI of the version it stands for. */
export class SidesWorkspace {
  static readonly #root = path.resolve(import.meta.dir, "../../..");
  static readonly #published = ["akanjs", "@akanjs/language", "@akanjs/devkit", "@akanjs/cli"] as const;
  //? What a created workspace installs next to the libraries' own dependencies.
  static readonly #beside = [
    ...["react", "react-dom", "react-icons", "react-server-dom-webpack", "typescript"],
    ...["@types/bun", "@types/react", "@types/react-dom"],
    ...["bullmq", "ioredis", "postgres", "protobufjs", "chance", "zxing-wasm"],
  ];
  static readonly #env = {
    AKAN_PUBLIC_REPO_NAME: "sides",
    AKAN_PUBLIC_SERVE_DOMAIN: "example.com",
    AKAN_PUBLIC_ENV: "debug",
    AKAN_PUBLIC_OPERATION_MODE: "local",
    AKAN_PUBLIC_LOG_LEVEL: "info",
  };
  readonly #folder: string;

  private constructor(folder: string) {
    this.#folder = folder;
  }

  /** The last release as npm has it, and this tree as `release:build-packages` left it in `dist`: once more as `next`. */
  static async makeAll(at: string, release: string) {
    const packages = await SidesWorkspace.#pack(path.join(at, "packed"));
    const old = await SidesWorkspace.#make(at, "old", { ref: `v${release}`, packages: { akanjs: release } });
    await old.#cli("create-application", "sides");
    const made = await SidesWorkspace.#make(at, "new", { ref: "HEAD", packages });
    await cp(old.#app, made.#app, { recursive: true });
    await old.#build();
    await made.#build(nextCode);
    await rename(made.#built, SidesWorkspace.buildOf(at, "next"));
    await made.#build();
  }

  /** `next` stays beside `new`: a build elsewhere would not find the one React of its `node_modules`. */
  static buildOf(at: string, name: BuildName) {
    return name === "next" ? path.join(at, "new/dist/apps/next") : path.join(at, name, "dist/apps/sides");
  }

  static async #pack(folder: string) {
    const packed: Versions = {};
    await mkdir(folder, { recursive: true });
    for (const name of SidesWorkspace.#published) {
      const dist = path.join(SidesWorkspace.#root, "dist/pkgs", name);
      const file = path.join(folder, `${name.replace("@", "").replace("/", "-")}.tgz`);
      if (!(await Bun.file(path.join(dist, "package.json")).exists()))
        throw new Error(`${dist} is not built: run \`bun run release:build-packages\` first.`);
      await Bun.$`bun pm pack --quiet --filename ${file}`.cwd(dist).quiet();
      packed[name] = `file:${file}`;
    }
    return packed;
  }

  static async #make(at: string, name: SideName, { ref, packages }: WorkspaceSource) {
    const workspace = new SidesWorkspace(path.join(at, name));
    const folder = workspace.#folder;
    await mkdir(folder, { recursive: true });
    const libs = await SidesWorkspace.#git("archive", ref, "libs");
    await Bun.$`tar -x -f - -C ${folder} < ${libs}`.quiet();
    const show = async (file: string) => (await SidesWorkspace.#git("show", `${ref}:${file}`)).toString();
    const template = async (file: string) => await show(`pkgs/@akanjs/devkit/templates/workspaceRoot/${file}.template`);
    const root = JSON.parse(await show("package.json")) as Manifest;
    const known = { ...root.dependencies, ...root.devDependencies };
    const libraries = await Promise.all(
      ["shared", "util"].map(async (lib) => JSON.parse(await show(`libs/${lib}/package.json`)) as Partial<Manifest>),
    );
    const { akanjs = "", ...tools } = packages;
    const version = (tool: string) => tools[tool] ?? akanjs;
    const manifest = {
      name: "sides",
      private: true,
      type: "module",
      dependencies: {
        ...Object.assign({}, ...libraries.map(({ dependencies }) => dependencies)),
        ...Object.fromEntries(SidesWorkspace.#beside.map((one) => [one, known[one]])),
        akanjs,
      },
      devDependencies: { "@akanjs/cli": version("@akanjs/cli"), "@akanjs/devkit": version("@akanjs/devkit") },
      overrides: { ...root.overrides, ...(akanjs.startsWith("file:") ? packages : {}) },
    };
    await Bun.write(path.join(folder, "package.json"), JSON.stringify(manifest, null, 2));
    await Bun.write(path.join(folder, "tsconfig.json"), await template("tsconfig.json"));
    await Bun.write(path.join(folder, "bunfig.toml"), await template("bunfig.toml"));
    //? The CLI takes its root's ignore file for what git leaves out, and refuses a root without one.
    await Bun.write(path.join(folder, ".gitignore"), await show(".gitignore"));
    const env = Object.entries(SidesWorkspace.#env).map(([key, value]) => `${key}=${value}\n`);
    await Bun.write(path.join(folder, ".env"), env.join(""));
    await workspace.#run("git", "init", "--quiet");
    await workspace.#run("bun", "install");
    return workspace;
  }

  static async #git(...args: string[]) {
    return (await Bun.$`git ${args}`.cwd(SidesWorkspace.#root).quiet()).stdout;
  }

  get #app() {
    return path.join(this.#folder, "apps/sides");
  }

  get #built() {
    return path.join(this.#folder, "dist/apps/sides");
  }

  async #build(changes: typeof nextCode = []) {
    await cp(path.join(import.meta.dir, "sides"), this.#app, { recursive: true });
    for (const [file, from, to] of changes) {
      const source = Bun.file(path.join(this.#app, file));
      const text = await source.text();
      if (!text.includes(from)) throw new Error(`${file} of the app no longer has ${from}`);
      await source.write(text.replace(from, to));
    }
    await this.#cli("build", "sides", "--fast", "--env", "debug");
  }

  async #cli(...args: string[]) {
    await this.#run("bun", "node_modules/@akanjs/cli/index.js", ...args);
  }

  async #run(...command: string[]) {
    const { PATH = "", HOME = "", TMPDIR = "/tmp" } = process.env;
    const proc = Bun.spawn(command, {
      cwd: this.#folder,
      //? This repository's own `AKAN_*` would win over the workspace's.
      env: { PATH, HOME, TMPDIR, CI: "1" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    const [stdout, stderr] = await Promise.all([proc.stdout.text(), proc.stderr.text()]);
    if (await proc.exited)
      throw new Error(`${command.join(" ")} in ${this.#folder} ended with ${proc.exitCode}:\n${stdout}${stderr}`);
  }
}

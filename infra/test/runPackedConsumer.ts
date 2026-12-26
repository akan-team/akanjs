import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

/**
 * Typechecks a workspace that installed the packed akanjs and @akanjs/devkit, as a published consumer sees them: outside
 * this monorepo, where no workspace link or tsconfig `paths` entry stands in for a package no registry carries. Then
 * checks every declaration the packages carry, which `skipLibCheck: true` hides from that consumer and from this one.
 *
 *   bun run release:build-packages && bun run release:typecheck-consumer
 */
class PackedConsumer {
  static readonly #root = path.resolve(import.meta.dir, "../..");
  static readonly #packages = ["akanjs", "@akanjs/devkit", "@akanjs/language", "@akanjs/code"] as const;
  //? devkit and @akanjs/code ship their source, so the consumer's tsc checks every file these entries reach.
  static readonly #imports = [
    "@akanjs/devkit/akanConfig",
    "@akanjs/devkit/mobile",
    "@akanjs/devkit/pipeline",
    "@akanjs/code",
    "@akanjs/code/host",
  ] as const;
  //* What the declarations name and akanjs leaves to the app to install.
  static readonly #optionalPackages = ["ioredis", "postgres", "@types/chance"] as const;
  //? Neither ships types, and akanjs hands both on whole to the browser bundles, where nothing reads their types.
  static readonly #untypedModules = ["scheduler", "react-refresh/runtime"] as const;

  async run() {
    const dir = await mkdtemp(path.join(tmpdir(), "akan-packed-consumer-"));
    try {
      const tarballs = await this.#pack(path.join(dir, "tgz"));
      await this.#writeConsumer(dir, tarballs);
      if (!(await PackedConsumer.#spawn("install", ["bun", "install"], dir))) return 1;
      const tsc = path.join(dir, "node_modules", ".bin", "tsc");
      const checked = await PackedConsumer.#spawn("tsc", [tsc, "--noEmit", "-p", dir], dir);
      const valid = await this.#checkDeclarations(dir, tsc);
      return checked && valid ? 0 : 1;
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  async #pack(destination: string) {
    const tarballs: Record<string, string> = {};
    await mkdir(destination, { recursive: true });
    for (const name of PackedConsumer.#packages) {
      const distDir = path.join(PackedConsumer.#root, "dist", "pkgs", name);
      if (!(await Bun.file(path.join(distDir, "package.json")).exists()))
        throw new Error(`${distDir} is not built; run \`bun run release:build-packages\` first.`);
      const tarball = path.join(destination, `${name.replace("@", "").replace("/", "-")}.tgz`);
      const packed = await PackedConsumer.#spawn(
        `pack ${name}`,
        ["bun", "pm", "pack", "--quiet", "--filename", tarball],
        distDir,
      );
      if (!packed) throw new Error(`bun pm pack failed for ${name}`);
      tarballs[name] = `file:${tarball}`;
    }
    return tarballs;
  }

  async #writeConsumer(dir: string, tarballs: Record<string, string>) {
    const rootPackageJson = (await Bun.file(path.join(PackedConsumer.#root, "package.json")).json()) as {
      dependencies: Record<string, string>;
      devDependencies: Record<string, string>;
    };
    const versions = { ...rootPackageJson.dependencies, ...rootPackageJson.devDependencies };
    //? A created workspace carries @types/react and @types/react-dom; @akanjs/code's terminal UI is written in .tsx.
    const devDependencies = Object.fromEntries(
      ["typescript", "@types/bun", "@types/react", "@types/react-dom", ...PackedConsumer.#optionalPackages].map(
        (name) => [name, versions[name]],
      ),
    );
    await Bun.write(
      path.join(dir, "package.json"),
      JSON.stringify({
        name: "packed-consumer",
        private: true,
        type: "module",
        dependencies: tarballs,
        overrides: tarballs,
        devDependencies,
      }),
    );
    const template = path.join(
      PackedConsumer.#root,
      "pkgs/@akanjs/devkit/templates/workspaceRoot/tsconfig.json.template",
    );
    const tsconfig = (await Bun.file(template).json()) as { compilerOptions: Record<string, unknown> };
    delete tsconfig.compilerOptions.paths;
    await Bun.write(path.join(dir, "tsconfig.json"), JSON.stringify({ ...tsconfig, include: ["index.ts"] }));
    const source = PackedConsumer.#imports.map((specifier, idx) => `import type * as m${idx} from "${specifier}";\n`);
    await Bun.write(path.join(dir, "index.ts"), source.join(""));
  }

  async #checkDeclarations(dir: string, tsc: string) {
    const files: string[] = [];
    for (const name of PackedConsumer.#packages) {
      //? akanjs carries its handwritten declarations twice, beside the source and in `types`, which its exports name.
      const cwd = path.join(dir, "node_modules", name, name === "akanjs" ? "types" : "");
      for await (const file of new Bun.Glob("**/*.d.ts").scan({ cwd }))
        if (!file.split(path.sep).includes("node_modules")) files.push(path.join(cwd, file));
    }
    const untyped = path.join(dir, "untyped.d.ts");
    await Bun.write(untyped, PackedConsumer.#untypedModules.map((name) => `declare module "${name}";\n`).join(""));
    const tsconfig = (await Bun.file(path.join(dir, "tsconfig.json")).json()) as { compilerOptions: object };
    const project = path.join(dir, "tsconfig.declarations.json");
    const compilerOptions = { ...tsconfig.compilerOptions, skipLibCheck: false };
    await Bun.write(project, JSON.stringify({ compilerOptions, files: [untyped, ...files] }));
    console.info(`[packed-consumer] tsc over ${files.length} declarations`);
    const proc = Bun.spawn([tsc, "--noEmit", "--pretty", "false", "-p", project], {
      cwd: dir,
      stdio: ["ignore", "pipe", "inherit"],
    });
    const [output, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
    if (exitCode === 0) return true;
    console.info(output);
    const errors = output.split("\n").filter((line) => /: error TS\d+: /.test(line));
    const own = errors.filter((line) => /(?:^|\/)node_modules\/(?:akanjs|@akanjs)\//.test(line));
    //? A syntax error anywhere (TS1xxx) ends the run before a type is checked, so it says nothing about akanjs.
    const isChecked = errors.length > 0 && !errors.some((line) => /: error TS1\d{3}: /.test(line));
    if (!own.length && isChecked) {
      console.info("[packed-consumer] only declarations of other packages have errors, which does not fail this check");
      return true;
    }
    const reason = own.length
      ? `errors in the declarations of akanjs: ${own.length}`
      : "the declarations of akanjs were not checked, see the errors above";
    console.info(`[packed-consumer] FAILED ${reason}`);
    return false;
  }

  static async #spawn(name: string, command: string[], cwd: string) {
    console.info(`[packed-consumer] ${name}`);
    const proc = Bun.spawn(command, { cwd, stdio: ["ignore", "inherit", "inherit"] });
    const passed = (await proc.exited) === 0;
    if (!passed) console.info(`[packed-consumer] FAILED ${name}`);
    return passed;
  }
}

process.exit(await new PackedConsumer().run());

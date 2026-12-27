import path from "node:path";
import { TestTempDir } from "@akanjs/cli/application/testTempDir";
import { SidesWorkspace } from "./versions/SidesWorkspace";

/**
 * Builds one app twice, with the last published release and with this tree, and runs both over one database, one queue
 * and one storage, as a rolling deploy does for some minutes: what one of them wrote has to be read by the other, a
 * page of one has to go on with the other's servers, and the release has to start again after this tree has written.
 * A second build of this tree, with a change in the app's own code, stands for the deploys after the next release.
 *
 *   bun run release:build-packages && bun infra/test/runVersions.ts           every case, against the last release
 *   bun infra/test/runVersions.ts --release=4.0.2 rollBack                    only the files of these names
 *   bun infra/test/runVersions.ts --at=local/versions                         keeps the builds there, and uses them again
 *
 * It needs Docker, a browser and npm, and removes the containers it started also when a case failed.
 */
class Versions {
  static readonly #root = path.resolve(import.meta.dir, "../..");
  static readonly #folder = path.join(import.meta.dir, "versions");
  static readonly #prefix = `${process.env.OUTAGE_PREFIX ?? "akan-versions"}-${process.pid}`;

  static async run(args: string[]) {
    const optionOf = (name: string) => args.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
    const names = args.filter((arg) => !arg.startsWith("--"));
    const all = [...new Bun.Glob("*.test.ts").scanSync(Versions.#folder)].sort();
    const files = names.length ? all.filter((file) => names.some((name) => file.startsWith(name))) : all;
    if (!files.length) throw new Error(`No file is named ${names.join(" or ")}. The files: ${all.join(", ")}`);
    const release = optionOf("release") ?? (await Versions.#lastRelease());
    const kept = optionOf("at");
    const failed: string[] = [];
    await TestTempDir.use(async (temp) => {
      const at = kept ? path.resolve(kept) : path.join(temp.TMPDIR ?? "", "versions");
      if (!(await Bun.file(path.join(at, "new/dist/apps/sides/main.js")).exists())) {
        console.info(`Building the app with ${release} and with this tree`);
        await SidesWorkspace.makeAll(at, release);
      }
      try {
        for (const file of files)
          if (!(await Versions.#passes(file, { ...temp, AKAN_TWO_VERSIONS: at }))) failed.push(file);
      } finally {
        await Versions.#removeContainers();
      }
    });
    for (const file of files) console.info(`${failed.includes(file) ? "FAIL" : "pass"}  ${file}`);
    return failed.length ? 1 : 0;
  }

  static async #lastRelease() {
    const tags = await Bun.$`git tag --list`.cwd(Versions.#root).text();
    const versions = tags.split("\n").flatMap((tag) => /^v(\d+\.\d+\.\d+)$/.exec(tag)?.[1] ?? []);
    const last = versions.sort(Bun.semver.order).at(-1);
    if (!last) throw new Error("No release is tagged here: fetch its tag, or name it with --release=");
    return last;
  }

  static async #passes(file: string, env: NodeJS.ProcessEnv) {
    const proc = Bun.spawn(["bun", "test", "--isolate", `./${file}`], {
      cwd: Versions.#folder,
      env: { ...process.env, ...env, OUTAGE_PREFIX: Versions.#prefix },
      stdio: ["ignore", "inherit", "inherit"],
    });
    return (await proc.exited) === 0;
  }

  static async #removeContainers() {
    const left = await Bun.$`docker ps --all --quiet --filter name=^${Versions.#prefix}`.quiet().nothrow().text();
    const ids = left.split("\n").filter(Boolean);
    if (ids.length) await Bun.$`docker rm --force --volumes ${ids}`.quiet().nothrow();
  }
}

process.exit(await Versions.run(process.argv.slice(2)));

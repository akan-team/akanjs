import path from "node:path";
import { Neighbour } from "./Neighbour";

/** A disk small enough to be filled, in a container an app runs in beside it. */
export class SmallDisk {
  static readonly dir = "/data";
  static readonly #repository = path.resolve(import.meta.dir, "../../..");
  static readonly #pidFile = "/tmp/app.pid";
  readonly #name = Neighbour.nameOf("disk");

  static async open(megabytes: number, port: number, folder: string) {
    const disk = new SmallDisk();
    const flags = [
      ...["--detach", "--init", "--name", disk.#name, "--publish", `127.0.0.1:${port}:${port}`],
      //? Only a container that may mount can make its own disk read-only.
      ...["--cap-add", "SYS_ADMIN", "--security-opt", "apparmor=unconfined"],
      ...["--tmpfs", `${SmallDisk.dir}:size=${megabytes}m`],
      ...["--volume", `${SmallDisk.#repository}:${SmallDisk.#repository}:ro`],
      ...["--volume", `${folder}:${folder}`],
    ];
    await Neighbour.docker("run", ...flags, `oven/bun:${Bun.version}`, "sleep", "infinity");
    return disk;
  }

  /** Run in the container, `args` of Bun there keep their folder in it, as no socket opens on a mounted one. */
  command(env: Record<string, string>, args: string[]) {
    const { PATH: _path, HOME: _home, TMPDIR: _tmpdir, ...rest } = env;
    const flags = Object.entries(rest).flatMap(([key, value]) => ["--env", `${key}=${value}`]);
    const script = `mkdir -p /tmp/app && cd /tmp/app && echo $$ > ${SmallDisk.#pidFile} && exec bun "$@"`;
    return ["docker", "exec", ...flags, this.#name, "sh", "-c", script, "sh", ...args];
  }

  async kill(signal: NodeJS.Signals) {
    await this.run(`kill -${signal.slice(3)} $(cat ${SmallDisk.#pidFile})`);
  }

  async fill() {
    await this.run(`dd if=/dev/zero of=${SmallDisk.dir}/filler bs=4k 2>/dev/null; true`);
  }

  async empty() {
    await this.run(`rm -f ${SmallDisk.dir}/filler`);
  }

  /** Refused while an app has a file open on it. */
  async makeReadOnly(isReadOnly: boolean) {
    await this.run(`mount -o remount,${isReadOnly ? "ro" : "rw"} ${SmallDisk.dir}`);
  }

  async run(script: string) {
    return await Neighbour.docker("exec", this.#name, "sh", "-c", script);
  }

  async close() {
    await Neighbour.docker("rm", "--force", "--volumes", this.#name);
  }
}

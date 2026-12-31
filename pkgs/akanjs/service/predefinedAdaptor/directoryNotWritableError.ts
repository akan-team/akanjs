import { accessSync, constants, existsSync, statSync } from "node:fs";
import path from "node:path";
import { AkanError } from "akanjs/base";
import { errorCodeOf } from "../../common/errorCodeOf";
import { shellWord } from "../../server/lifecycle/hostPlatform";

export class DirectoryNotWritableError extends AkanError<"directoryNotWritable"> {
  /** `stopped`: the nearest folder that is there. `isClosed`: the server may not pass through it. */
  constructor(dir: string, owner: number, uid: number, gid: number, stopped = dir, isClosed = false) {
    const isThere = stopped === dir;
    const target = shellWord(dir);
    const refused = isThere ? `write ${dir}` : `make ${dir} in ${stopped}`;
    const mend = owner === uid ? `chmod u+rwx ${target}` : `chown -R ${uid}:${gid} ${target}`;
    const fix = isThere ? mend : `install -d -o ${uid} -g ${gid} ${target}`;
    const isRoot = path.dirname(dir) === dir;
    const remedy =
      isRoot || isClosed
        ? `Choose a folder ${isRoot ? "inside of it" : `outside of ${stopped}`}.`
        : `Run \`${fix}\` once as root on the volume that holds it (Docker: \`docker run --rm -u 0 --volumes-from <container> <image> ${fix}\`; Compose: \`docker compose run --rm -u 0 <service> ${fix}\`), or keep \`volumePermissions.enabled\` on in the infra/app Helm chart.`;
    super(
      "directoryNotWritable",
      `The server runs as uid ${uid} and cannot ${refused}, which uid ${owner} owns. ${remedy}`,
    );
  }

  //? A volume an image running as root wrote keeps root as its owner, so a non-root server would fail on its first write.
  static assert(dir: string) {
    const uid = process.getuid?.();
    if (uid === undefined) return;
    const asked = path.resolve(dir);
    let target = asked;
    while (!existsSync(target) && path.dirname(target) !== target) target = path.dirname(target);
    if (!DirectoryNotWritableError.#isDenied(target, constants.W_OK | constants.X_OK)) return;
    const isClosed = target !== asked && DirectoryNotWritableError.#isDenied(target, constants.X_OK);
    const gid = process.getgid?.() ?? uid;
    throw new DirectoryNotWritableError(asked, statSync(target).uid, uid, gid, target, isClosed);
  }

  static #isDenied(dir: string, mode: number) {
    try {
      accessSync(dir, mode);
      return false;
    } catch (error) {
      return errorCodeOf(error) === "EACCES";
    }
  }

  static assertFileDir(filePath: string) {
    if (filePath && filePath !== ":memory:") DirectoryNotWritableError.assert(path.dirname(path.resolve(filePath)));
  }
}

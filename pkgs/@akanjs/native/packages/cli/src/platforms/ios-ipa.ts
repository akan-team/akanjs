import { cpSync, mkdirSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { execOrThrow } from "../lib/exec.ts";
import { dim, log } from "../lib/log.ts";
import type { BuildContext } from "../lib/prepare.ts";

export async function packIpa(
  ctx: BuildContext,
  appPath: string,
  obj: string,
  targetDir: string,
  module: string,
): Promise<void> {
  const payload = join(obj, "ipa", "Payload");
  rmSync(join(obj, "ipa"), { recursive: true, force: true });
  mkdirSync(payload, { recursive: true });
  cpSync(appPath, join(payload, `${module}.app`), { recursive: true, verbatimSymlinks: true });
  const ipa = join(targetDir, `${module}.ipa`);
  rmSync(ipa, { force: true });
  await execOrThrow(["ditto", "-c", "-k", "--sequesterRsrc", "--keepParent", payload, ipa], { echo: false });
  log.info(dim(`ipa ${(statSync(ipa).size / 1024).toFixed(0)} KiB: ${ipa}`));
  ctx.artifacts.push({ kind: "ipa", path: ipa });
}

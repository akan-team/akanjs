import path from "node:path";
import { type AllowlistEntry, DependencyAudit } from "./audit/DependencyAudit";
import { NativeLockAudit } from "./audit/NativeLockAudit";

/**
 * Asks osv.dev about the two locks `bun audit` does not read: the crates of the desktop shell (`Cargo.lock`) and the
 * Android libraries of the phone shell (`maven.lock.json`). Every app built with them carries them.
 *
 *   bun run audit:native   exit 1 on an advisory that is no mere notice
 *
 * One that cannot be fixed yet goes into infra/test/audit/nativeAllowlist.json with a reason and a revisit date.
 */
const native = path.resolve(import.meta.dir, "../../pkgs/@akanjs/native/native");
const audit = new NativeLockAudit(
  await Bun.file(path.join(native, "desktop/Cargo.lock")).text(),
  await Bun.file(path.join(native, "android/maven.lock.json")).text(),
);
const { advisories } = (await Bun.file(path.join(import.meta.dir, "audit/nativeAllowlist.json")).json()) as {
  advisories: AllowlistEntry[];
};
const verdict = DependencyAudit.judge(await audit.findings(), advisories, new Date().toISOString().slice(0, 10));
console.info(`[audit] ${audit.packages.length} crates and Android libraries`);
console.info(DependencyAudit.format(verdict).join("\n"));
process.exit(DependencyAudit.failed(verdict) ? 1 : 0);

// Who signed an XCFramework. The signature covers all its parts, so it is read where the whole file is at hand: when a
// binary is locked. The build signs what goes into the app with the app's own identity.

import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { exec, execOrThrow } from "./exec.ts";
import { CliError, printable } from "./log.ts";

const CODESIGN = "/usr/bin/codesign";

/** By the folder of each XCFramework in the ZIP; undefined for one whose signature is missing or names nobody. */
export async function signersOf(
  zip: string,
  folders: string[],
  label: string,
  cache: string,
): Promise<Map<string, string | undefined>> {
  mkdirSync(join(cache, "partial"), { recursive: true });
  const dir = mkdtempSync(join(cache, "partial", "signed-"));
  try {
    //? bsdtar keeps the links and modes a signature covers, and refuses an entry that would leave the folder.
    await execOrThrow(["/usr/bin/tar", "-xf", zip, "-C", dir], { echo: false });
    const signers = await Promise.all(
      folders.map(async (folder) => [folder, await signerOf(join(dir, folder), `${label}: ${folder}`, dir)] as const),
    );
    return new Map(signers);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export async function signerOf(path: string, label: string, scratch: string): Promise<string | undefined> {
  const { code, stderr } = await exec([CODESIGN, "-d", "-vv", path], { echo: false });
  if (code === 0 ? /^Signature=adhoc$/m.test(stderr) : /not signed at all/.test(stderr)) return undefined;
  const authority = printable(/^Authority=(.+)$/m.exec(stderr)?.[1] ?? "");
  if (code !== 0 || !authority) throw new CliError(`${label}: its signature could not be read: ${stderr.trim()}`);
  const verified = await exec([CODESIGN, "--verify", "--strict", path], { echo: false });
  if (verified.code !== 0)
    throw new CliError(`${label}: its files differ from what was signed: ${verified.stderr.trim()}`);
  const team = /^TeamIdentifier=([A-Z0-9]{10})$/m.exec(stderr)?.[1];
  if (team) {
    //? Anybody can write a team into a signature of their own; only Apple's certificate for that team proves it.
    const proof = `=anchor apple generic and certificate leaf[subject.OU] = "${team}"`;
    const issued = await exec([CODESIGN, "--verify", "-R", proof, path], { echo: false });
    if (issued.code === 0) return `${authority.replace(/^[^:]+: /, "").replace(/ \([A-Z0-9]{10}\)$/, "")} (${team})`;
  }
  const certificate = join(scratch, "certificate");
  await execOrThrow([CODESIGN, "-d", `--extract-certificates=${certificate}`, path], { echo: false });
  const hash = createHash("sha256")
    .update(readFileSync(`${certificate}0`))
    .digest("hex");
  return `${authority}, not issued by Apple (certificate ${hash})`;
}

/** The team or the certificate, which stay when a company renews what it signs with or changes its name. */
export const signerId = (signer: string | undefined) =>
  /\((?:certificate )?([A-Z0-9]{10}|[0-9a-f]{64})\)$/.exec(signer ?? "")?.[1];

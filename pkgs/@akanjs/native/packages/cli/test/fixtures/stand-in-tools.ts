import { spyOn } from "bun:test";
import { writeFileSync } from "node:fs";

export interface ToolAnswer {
  code?: number;
  stdout?: string;
  stderr?: string;
}
export type ToolEnv = Record<string, string | undefined>;

/** Commands that `answer` knows get its answer instead of running; the others run. */
export function standInTools(answer: (command: string[], env: ToolEnv) => ToolAnswer | undefined) {
  const { spawn } = Bun;
  return spyOn(Bun, "spawn").mockImplementation(((command: string[], options: { env?: ToolEnv }) => {
    const said = answer(command, options.env ?? {});
    if (!said) return spawn(command, options);
    const { code = 0, stdout = "", stderr = "" } = said;
    return { pid: 0, stdout, stderr, exited: Promise.resolve(code) };
  }) as unknown as typeof Bun.spawn);
}

export interface Signature {
  by: "nobody" | "ad hoc" | (string & {});
  team?: string;
  /** Apple's certificate for the team made it. */
  isProven?: boolean;
  isBroken?: boolean;
}

/** What codesign answered for real XCFrameworks, the names aside. */
export function codesign(command: string[], { by, team, isProven, isBroken }: Signature): ToolAnswer {
  const path = command.at(-1) ?? "";
  if (command.includes("-R"))
    return isProven
      ? {}
      : { code: 3, stderr: "test-requirement: code failed to satisfy specified code requirement(s)\n" };
  if (command.includes("--verify"))
    return isBroken ? { code: 1, stderr: `${path}: a sealed resource is missing or invalid\n` } : {};
  const certificates = command.find((one) => one.startsWith("--extract-certificates="))?.split("=")[1];
  if (certificates) {
    writeFileSync(`${certificates}0`, `the certificate of ${by}`);
    return {};
  }
  if (by === "nobody") return { code: 1, stderr: `${path}: code object is not signed at all\n` };
  const isAdHoc = by === "ad hoc";
  return {
    stderr: `Executable=${path}/Info.plist
Identifier=Sdk
Format=bundle
CodeDirectory v=20200 size=198 flags=${isAdHoc ? "0x2(adhoc)" : "0x10000(runtime)"} hashes=1+3 location=embedded
${
  isAdHoc
    ? "Signature=adhoc"
    : `Signature size=9092
Authority=${by}
Authority=Apple Worldwide Developer Relations Certification Authority
Authority=Apple Root CA`
}
Info.plist entries=3
TeamIdentifier=${team ?? "not set"}
Sealed Resources version=2 rules=10 files=757
Internal requirements count=1 size=172
`,
  };
}

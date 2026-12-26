/** Something a hosted runner lacks and a check of the self-test asks for: one file in fixtures/, its default export. */
export interface Fixture {
  /** Where it applies; elsewhere the check does without. */
  platforms: readonly NodeJS.Platform[];
  /** Sets the machine up and answers what the app is started with. */
  prepare(): Promise<Record<string, string>>;
  /** After the self-test: what the page could not see itself. Answers a line for the log, throws a failure. */
  verify?(): Promise<string>;
}

export async function run(cmd: string[]): Promise<string> {
  const proc = Bun.spawn(cmd, { stdin: "ignore", stdout: "pipe", stderr: "inherit" });
  const [out, code] = await Promise.all([new Response(proc.stdout).text(), proc.exited]);
  if (code !== 0) throw new Error(`${cmd[0]} exited with ${code}\n${out}`);
  return out;
}

export const aptInstall = (...packages: string[]) =>
  run(["sudo", "apt-get", "install", "-y", "--no-install-recommends", ...packages]);

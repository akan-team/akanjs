// The sample app's self-test on a hosted CI runner (nightly-e2e.yml, native-selftest), which has nobody to look at a
// window: on Linux no session either. The fixtures give it what else the checks ask for.
//
//   bun scripts/hosted/selftest.ts

import { join, resolve } from "node:path";
import { LINUX_SESSION } from "../vm/linux-session.ts";
import type { Fixture } from "./fixture.ts";

const PACKAGE = resolve(import.meta.dir, "../..");
const TARGETS: Partial<Record<NodeJS.Platform, string>> = { linux: "linux", win32: "windows" };

if (process.env.GITHUB_ACTIONS !== "true")
  throw new Error("the fixtures change the machine they run on: here use scripts/vm/linux.ts or scripts/vm/windows.ts");
const target = TARGETS[process.platform];
if (!target) throw new Error(`no hosted self-test on ${process.platform}`);

const fixtures: { name: string; fixture: Fixture }[] = [];
const env: Record<string, string> = {};
let failed = false;
const report = async (name: string, step: () => Promise<string>) => {
  try {
    console.info(`PASS ${name} — ${await step()}`);
  } catch (error) {
    failed = true;
    console.error(`FAIL ${name} — ${error instanceof Error ? error.message : String(error)}`);
  }
};
for (const file of [...new Bun.Glob("fixtures/*.ts").scanSync(import.meta.dir)].sort()) {
  const { default: fixture } = (await import(join(import.meta.dir, file))) as { default: Fixture };
  if (!fixture.platforms.includes(process.platform)) continue;
  //? Without its fixture a check does less, so one broken fixture still leaves the others and the app to be seen.
  await report(file, async () => {
    Object.assign(env, await fixture.prepare());
    fixtures.push({ name: file, fixture });
    return "ready";
  });
}

const test = ["bun", "run", "akan-native", "test", target, "--app", "examples/sample", "--timeout", "420"];
const command = target === "linux" ? ["bash", "-c", `set -e${LINUX_SESSION}exec ${test.join(" ")}`] : test;
const app = Bun.spawn(command, {
  cwd: PACKAGE,
  env: { ...process.env, ...env },
  stdio: ["ignore", "inherit", "inherit"],
});
failed = (await app.exited) !== 0 || failed;
for (const { name, fixture } of fixtures) {
  const { verify } = fixture;
  if (verify) await report(name, verify);
}
process.exit(failed ? 1 : 0);

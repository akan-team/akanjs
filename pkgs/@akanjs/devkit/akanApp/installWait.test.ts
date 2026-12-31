import { afterEach, describe, expect, jest, test } from "bun:test";
import path from "node:path";
import type { Logger } from "akanjs/common";
import type { DevBuildStatus } from "akanjs/server/buildContract";
import { tempDirs, writeText } from "../test/testHelpers";
import { InstallWait } from "./installWait";

const makeRoot = tempDirs("akan-install-wait-");
const waits: InstallWait[] = [];
afterEach(() => {
  for (const wait of waits.splice(0)) wait.stop();
  jest.useRealTimers();
});

const failed = (message: string, phase: DevBuildStatus["phase"] = "pages"): DevBuildStatus => ({
  generation: 1,
  phase,
  ok: false,
  files: [],
  message,
});
const unresolved = (name: string) =>
  failed(`Boot build failed: Could not resolve: "${name}". Maybe you need to "bun install"?`);

const waiting = async () => {
  const root = await makeRoot();
  jest.useFakeTimers();
  const installed: string[][] = [];
  const lines: string[] = [];
  const logger = { warn: (line: string) => lines.push(line) } as unknown as Logger;
  const wait = new InstallWait(root, logger, (names) => installed.push(names));
  waits.push(wait);
  const install = async (name: string, dir = ".") =>
    await writeText(path.join(root, dir, "node_modules", name, "package.json"), "{}\n");
  const list = async (...names: string[]) =>
    await writeText(
      path.join(root, "package.json"),
      JSON.stringify({ name: "repo", dependencies: Object.fromEntries(names.map((name) => [name, "1.0.0"])) }),
    );
  return { wait, installed, lines, list, install };
};

const poll = () => jest.advanceTimersByTime(InstallWait.pollMs * 3);

describe("InstallWait", () => {
  test("tells once to install what a build could not find, and says so when it is there", async () => {
    const { wait, installed, lines, install } = await waiting();

    wait.note(unresolved("slugify"));
    wait.note(unresolved("slugify"));
    poll();
    expect(installed).toEqual([]);
    expect(lines).toEqual([expect.stringMatching(/^Not installed: slugify\. Run `bun install`/)]);

    await install("slugify");
    poll();
    expect(installed).toEqual([["slugify"]]);
  });

  test("waits for every package the page build and the backend lack, wherever the install puts them", async () => {
    const { wait, installed, install } = await waiting();
    wait.note(unresolved("slugify"));
    wait.note(failed("Cannot find package '@scope/kit' imported from /srv/app/libs/shared/srvkit/a.ts", "backend"));

    await install("slugify", "apps/demo");
    poll();
    expect(installed).toEqual([]);

    await install("@scope/kit", "libs/shared");
    poll();
    expect(installed).toEqual([["slugify", "@scope/kit"]]);
  });

  test("says nothing of a wrong path into a package that was there all along, and restarts nothing", async () => {
    const { wait, installed, lines, list, install } = await waiting();
    await list("akanjs", "react-icons");
    await install("akanjs");
    await install("react-icons");
    wait.begin();

    wait.note(failed('Could not resolve: "akanjs/uii"'));
    wait.note(failed("Cannot find module 'react-icons/zz' imported from /srv/a.ts", "backend"));
    poll();
    expect([installed, lines]).toEqual([[], []]);
  });

  test("takes in a package that came while the build that lacked it ran, once", async () => {
    const { wait, installed, lines, list, install } = await waiting();
    await list("slugify");
    wait.begin();
    await install("slugify");

    wait.note(unresolved("slugify"));
    poll();
    expect([installed, lines]).toEqual([[["slugify"]], []]);

    wait.begin();
    wait.note(unresolved("slugify"));
    poll();
    expect(installed).toHaveLength(1);
  });

  test("forgets a package whose import was taken out, and any other failure", async () => {
    const { wait, installed, lines, install } = await waiting();
    wait.note(failed("Unexpected token"));
    expect(lines).toEqual([]);

    wait.note(unresolved("slugify"));
    wait.note({ generation: 2, phase: "pages", ok: true, files: [] });
    await install("slugify");
    poll();
    expect(installed).toEqual([]);
  });
});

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
  const kept: boolean[] = [];
  const lines: string[] = [];
  const logger = { warn: (line: string) => lines.push(line) } as unknown as Logger;
  const wait = new InstallWait(root, logger, (names, { hasPages }) => {
    installed.push(names);
    kept.push(hasPages);
  });
  waits.push(wait);
  const install = async (name: string, dir = ".") =>
    await writeText(path.join(root, dir, "node_modules", name, "package.json"), "{}\n");
  const begin = () => {
    //? The file system's clock is the real one, whose steps are finer than a millisecond.
    jest.setSystemTime(performance.timeOrigin + performance.now() + 5);
    wait.begin();
  };
  return { wait, installed, kept, lines, install, begin };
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
    const { wait, installed, lines, install, begin } = await waiting();
    await install("akanjs");
    await install("react-icons");
    begin();

    wait.note(failed('Could not resolve: "akanjs/uii"'));
    wait.note(failed("Cannot find module 'react-icons/zz' imported from /srv/a.ts", "backend"));
    poll();
    expect([installed, lines]).toEqual([[], []]);
  });

  test("takes in a package that came before the build that lacked it had failed, once", async () => {
    const { wait, installed, kept, lines, install } = await waiting();
    await install("slugify");
    wait.note(unresolved("slugify"));
    poll();
    expect([installed, kept, lines]).toEqual([[["slugify"]], [false], []]);

    wait.note(unresolved("slugify"));
    poll();
    expect(installed).toHaveLength(1);
  });

  test("tells of a package that a later build or a saved config lacks, and restarts nothing that works", async () => {
    const { wait, installed, lines, install, begin } = await waiting();
    begin();
    wait.serves("pages");
    wait.serves("backend");

    wait.note(unresolved("slugify"));
    wait.note(failed("Config change failed to apply: Cannot find package 'pretty-ms' imported from /srv/a.ts", "scan"));
    expect(lines).toEqual([
      "Not installed: slugify. Run `bun install`, or `bun add` for one that no package.json lists, then save again.",
      expect.stringContaining("Not installed: pretty-ms."),
    ]);
    await install("slugify");
    await install("pretty-ms");
    poll();
    expect(installed).toEqual([]);
  });

  test("restarts nothing for a wrong path into a package that came under a running server", async () => {
    const { wait, installed, lines, install, begin } = await waiting();
    begin();
    wait.serves("backend");
    wait.note({ generation: 1, phase: "pages", ok: true, files: [] });
    await install("slugify");

    wait.note(unresolved("slugify/indx"));
    wait.note(
      failed("Config change failed to apply: Cannot find module 'slugify/indx' imported from /srv/a.ts", "scan"),
    );
    wait.note(failed("Cannot find module 'slugify/indx' imported from /srv/a.ts", "backend"));
    poll();
    expect([installed, lines]).toEqual([[], []]);
  });

  test("waits with a backend that a save took down, whose pages stay as they were built", async () => {
    const { wait, installed, kept, install, begin } = await waiting();
    begin();
    wait.serves("pages");
    wait.serves("backend");
    wait.note(failed("Cannot find package 'pretty-ms' imported from /srv/a.ts", "backend"));
    poll();
    expect(installed).toEqual([]);

    await install("pretty-ms");
    poll();
    expect([installed, kept]).toEqual([[["pretty-ms"]], [true]]);
  });

  test("says nothing and waits for nothing once it was stopped", async () => {
    const { wait, installed, lines, install } = await waiting();
    wait.note(unresolved("slugify"));
    wait.stop();
    await install("slugify");
    poll();
    wait.note(unresolved("pretty-ms"));
    await install("pretty-ms");
    poll();
    expect([installed, lines.length]).toEqual([[], 1]);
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

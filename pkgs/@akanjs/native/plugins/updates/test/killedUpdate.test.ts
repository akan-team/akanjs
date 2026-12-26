// An app killed at each of the changes an update makes to the disk, by a real SIGKILL of a real process.
import { afterEach, describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { MAX_TRIAL_STARTS } from "../../../packages/core/src/kernel.ts";
import type { State } from "../src/desktopState.ts";

const APP = "Demo App";
const standIn = join(import.meta.dir, "standInApp.ts");
const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const writeBuild = (dir: string, build: number, server = false) => {
  mkdirSync(join(dir, "resources"), { recursive: true });
  writeFileSync(join(dir, "resources", "boot.json"), JSON.stringify({ app: { id: "dev.test.updates" } }));
  const config = { app: "dev.test.updates", platform: "linux", nativeApi: null, url: "http://127.0.0.1:1" };
  writeFileSync(
    join(dir, "resources", "updates.json"),
    JSON.stringify({
      ...config,
      publicKey: "",
      channel: "main",
      readyTimeout: 60_000,
      automatic: false,
      embeddedSequence: build,
    }),
  );
  if (server) writeFileSync(join(dir, "resources", "server.json"), "{}");
  writeFileSync(join(dir, "demo"), `#!/bin/sh\nexec "${process.execPath}" "${standIn}" "$(dirname "$0")" "$@"\n`);
  chmodSync(join(dir, "demo"), 0o755);
};
const buildIn = (dir: string) => {
  const file = join(dir, "resources", "updates.json");
  return existsSync(file)
    ? (JSON.parse(readFileSync(file, "utf8")) as { embeddedSequence: number }).embeddedSequence
    : null;
};

const installed = (server = false) => {
  const root = mkdtempSync(join(tmpdir(), "akan-native-killed-"));
  roots.push(root);
  const app = join(root, "install", APP);
  writeBuild(app, 1000, server);
  const statePath = join(root, "local", "akan-native-updates", "state.json");
  const state = (): State =>
    existsSync(statePath) ? (JSON.parse(readFileSync(statePath, "utf8")) as State) : { failed: [] };
  /** What download() leaves: the release beside the app, and its record. */
  const downloaded = (build: number) => {
    const staged = join(`${app}.update-${build}-aaaaaaaa`, "Demo");
    writeBuild(staged, build, server);
    const entry = { bundle: `${build}-aaaaaaaa`, sequence: build, version: "2.0.0", tar: "0".repeat(64), build };
    mkdirSync(dirname(statePath), { recursive: true });
    writeFileSync(statePath, JSON.stringify({ ...state(), pending: { ...entry, staged } }));
  };
  /** Starts whatever app is at the path; null when it was killed. */
  const start = async (action = "", killAt = 0) => {
    const child = Bun.spawn([join(app, "demo"), ...(action ? [action] : [])], {
      env: { ...process.env, AKAN_TEST_KILL_AT: String(killAt) },
      stdout: "pipe",
      stderr: "ignore",
    });
    const output = await new Response(child.stdout).text();
    await child.exited;
    if (child.signalCode === "SIGKILL") return null;
    return JSON.parse(output) as { build: number; what: string; changes: number };
  };
  const folder = () => readdirSync(dirname(app)).sort();
  return { app, start, state, downloaded, folder };
};
type Installed = ReturnType<typeof installed>;

/** Runs `check` on one app per change `run` makes, killed right before it. */
const atEachChange = async (
  prepare: () => Promise<Installed>,
  run: (app: Installed, killAt?: number) => Promise<{ changes: number } | null>,
  check: (app: Installed) => Promise<void>,
) => {
  const whole = await run(await prepare());
  const points = Array.from({ length: whole?.changes ?? 0 }, (_, at) => at + 1);
  expect(points.length).toBeGreaterThan(5);
  await Promise.all(
    points.map(async (at) => {
      const app = await prepare();
      expect(await run(app, at), `killed at change ${at}`).toBeNull();
      expect(buildIn(app.app), `an app at its path after a kill at change ${at}`).not.toBeNull();
      await check(app);
    }),
  );
};

describe.skipIf(process.platform === "win32")("desktop updates: an app killed at any change to the disk", () => {
  const ready = async (server = false) => {
    const app = installed(server);
    await app.start();
    app.downloaded(2000);
    return app;
  };
  /** Its starts from `first` to the last one a trial has, each closed before it confirmed. */
  const closed = async (app: Installed, first: number) => {
    for (let start = first; start <= MAX_TRIAL_STARTS; start++)
      expect(await app.start()).toMatchObject({ build: 2000, what: "ran" });
  };
  const onTrial = async (server = false) => {
    const app = await ready(server);
    expect(await app.start("apply")).toMatchObject({ build: 1000 });
    expect(app.state().trial).toMatchObject({ build: 2000 });
    return app;
  };

  test("while it installs a release: an app starts, a release on trial still goes back, and the next one installs", async () => {
    await atEachChange(
      ready,
      (app, at) => app.start("apply", at),
      async (app) => {
        const found = await app.start();
        if (found?.build === 2000) {
          expect(buildIn(`${app.app}.previous`)).toBe(1000);
          await closed(app, 2);
          expect(await app.start()).toMatchObject({ build: 2000, what: "quit" });
        }
        expect(await app.start()).toMatchObject({ build: 1000, what: "ran" });
        app.downloaded(3000);
        await app.start("apply");
        expect(await app.start("notifyReady")).toMatchObject({ build: 3000 });
        await app.start();
        expect(app.folder()).toEqual([APP]);
      },
    );
  }, 120_000);

  test("while it puts a release back: the app before it starts, and the release stays refused", async () => {
    const again = async () => {
      const app = await onTrial();
      await closed(app, 1);
      return app;
    };
    await atEachChange(
      again,
      (app, at) => app.start("", at),
      async (app) => {
        if ((await app.start())?.build === 2000) expect(await app.start()).toMatchObject({ build: 1000 });
        expect(app.state().failed).toEqual(["2000-aaaaaaaa"]);
        app.downloaded(3000);
        await app.start("apply");
        expect(await app.start("notifyReady")).toMatchObject({ build: 3000 });
        await app.start();
        expect(app.folder()).toEqual([APP]);
      },
    );
  }, 120_000);

  test("while it puts back a release whose server gave up: what is kept for another try is that release", async () => {
    await atEachChange(
      () => onTrial(true),
      (app, at) => app.start("wait", at),
      async (app) => {
        for (let starts = 0; starts < 3 && buildIn(app.app) === 2000; starts++) await app.start("wait");
        expect(await app.start()).toMatchObject({ build: 1000 });
        const { pending, failed } = app.state();
        if (!pending) return expect(failed).toEqual(["2000-aaaaaaaa"]);
        expect(buildIn(pending.staged)).toBe(2000);
        expect(app.folder()).toEqual([APP, basename(dirname(pending.staged))]);
      },
    );
  }, 120_000);
});

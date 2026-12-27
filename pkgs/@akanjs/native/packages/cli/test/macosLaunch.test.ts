import { describe, expect, test } from "bun:test";
import { appendFileSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { finderEnv, pidsOf, processesOf, tailLines, untilGone } from "../src/platforms/macosLaunch.ts";

describe("macOS launch through LaunchServices", () => {
  test("the app sees what a Finder launch sees, its own switches, and the run's env, never the rest of the terminal's", () => {
    const env = finderEnv(
      { AKAN_NATIVE_DEV_WATCH: "1" },
      {
        HOME: "/Users/me",
        USER: "me",
        PATH: "/opt/homebrew/bin:/usr/bin",
        AWS_SECRET_ACCESS_KEY: "x",
        AKAN_NATIVE_PUBLIC_API: "http://localhost:1",
      },
    );
    expect(env).toEqual({
      PATH: "/usr/bin:/bin:/usr/sbin:/sbin",
      HOME: "/Users/me",
      USER: "me",
      AKAN_NATIVE_PUBLIC_API: "http://localhost:1",
      AKAN_NATIVE_DEV_WATCH: "1",
    });
  });

  test("a pid is the app's only when its command line is the executable, alone or with arguments", () => {
    const exe = "/private/tmp/x/My App.app/Contents/MacOS/My App";
    const ps = [
      `  101 ${exe}`,
      `  102 ${exe} --flag`,
      `  103 ${exe}-helper`,
      `  104 /usr/bin/open -n -W /private/tmp/x/My App.app`,
      "",
    ].join("\n");
    expect(pidsOf(ps, exe)).toEqual([101, 102]);
  });

  test("an app that starts itself again has not ended", async () => {
    const counts = [1, 1, 0, 1];
    await untilGone(() => counts.shift() ?? 0, 1);
    expect(counts).toEqual([1]);
  });

  test.skipIf(process.platform === "win32")(
    "a stop reaches the app that runs now, and none that ran before",
    async () => {
      const exe = realpathSync(process.execPath);
      const waiting = () => Bun.spawn([exe, "-e", "setTimeout(() => undefined, 30_000)"]);
      const earlier = waiting();
      const app = processesOf(exe);
      const again = waiting();
      try {
        expect(app.pids()).toContain(again.pid);
        expect(app.pids()).not.toContain(earlier.pid);
      } finally {
        earlier.kill();
        again.kill();
      }
    },
  );

  test("lines appended to a file reach the CLI as they come, and the unfinished last one when it stops", async () => {
    const file = join(mkdtempSync(join(tmpdir(), "akan-tail-")), "out.log");
    writeFileSync(file, "");
    const lines: string[] = [];
    const tail = tailLines(file, (line) => void lines.push(line), 10);
    appendFileSync(file, "one\r\ntw");
    await Bun.sleep(50);
    expect(lines).toEqual(["one"]);
    appendFileSync(file, "o\nthree");
    tail.stop();
    expect(lines).toEqual(["one", "two", "three"]);
  });
});

import { describe, expect, test } from "bun:test";
import { CodeProcessGroup } from "./CodeProcessGroup";
import { OsSandbox } from "./OsSandbox";

describe("CodeProcessGroup", () => {
  test.skipIf(process.platform === "win32")(
    "a command that exited is not reported as timed out while a leftover child still holds its pipes",
    async () => {
      const result = await CodeProcessGroup.run(["bash", "-c", "sleep 1 & exit 0"], {
        cwd: process.cwd(),
        env: process.env,
        onData: () => undefined,
        timeoutMs: 100,
      });
      expect(result).toEqual({ exitCode: 0, timedOut: false, aborted: false });
    },
  );
});

describe("OsSandbox.env", () => {
  test("passes the Windows system variables a child needs there, and nothing secret", () => {
    const env = OsSandbox.env({
      TMPDIR: "/var/folders/x/T/",
      TEMP: "C:\\Temp",
      SystemRoot: "C:\\Windows",
      PATHEXT: ".COM;.EXE",
      LOCALAPPDATA: "C:\\Users\\u\\AppData\\Local",
      ANTHROPIC_API_KEY: "placeholder",
      HTTPS_PROXY: "http://user:placeholder@proxy:8080",
    });
    expect(env).toEqual({
      TEMP: "C:\\Temp",
      SystemRoot: "C:\\Windows",
      PATHEXT: ".COM;.EXE",
      LOCALAPPDATA: "C:\\Users\\u\\AppData\\Local",
    });
  });
});

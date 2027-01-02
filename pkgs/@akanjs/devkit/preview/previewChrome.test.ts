import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { TestFolders } from "../test/testHelpers";
import { PreviewChrome } from "./PreviewChrome";

const saved = {
  backend: process.env[PreviewChrome.backendEnvKey],
  path: process.env[PreviewChrome.pathEnvKey],
};

afterEach(() => {
  if (saved.backend === undefined) delete process.env[PreviewChrome.backendEnvKey];
  else process.env[PreviewChrome.backendEnvKey] = saved.backend;
  if (saved.path === undefined) delete process.env[PreviewChrome.pathEnvKey];
  else process.env[PreviewChrome.pathEnvKey] = saved.path;
});

describe("PreviewChrome", () => {
  test("picks the system framework on macOS and Chrome everywhere else", () => {
    expect(PreviewChrome.backend).toBe(PreviewChrome.defaultEngineOf());
    expect(PreviewChrome.defaultEngineOf("darwin")).toBe("webkit");
    expect(PreviewChrome.defaultEngineOf("linux")).toBe("chrome");
    expect(PreviewChrome.defaultEngineOf("win32")).toBe("chrome");
  });

  test("an explicit backend wins over the platform default", () => {
    process.env[PreviewChrome.backendEnvKey] = "chrome";
    expect(PreviewChrome.backend).toBe("chrome");
    process.env[PreviewChrome.backendEnvKey] = "webkit";
    expect(PreviewChrome.backend).toBe("webkit");
  });

  test("an unknown backend name falls back rather than reaching the launcher", () => {
    process.env[PreviewChrome.backendEnvKey] = "firefox";
    expect(PreviewChrome.backend).toBe(process.platform === "darwin" ? "webkit" : "chrome");
  });

  test("the Chrome option carries the two flags a container needs and Bun does not add", () => {
    process.env[PreviewChrome.backendEnvKey] = "chrome";
    const option = PreviewChrome.backendOption();
    expect(typeof option).toBe("object");
    expect((option as { argv: string[] }).argv).toContain("--disable-dev-shm-usage");
  });

  test("the webkit option is the bare string the constructor validates", () => {
    process.env[PreviewChrome.backendEnvKey] = "webkit";
    expect(PreviewChrome.backendOption()).toBe("webkit");
  });

  test("BUN_CHROME_PATH is honoured, because Bun's own launcher reads it", () => {
    process.env[PreviewChrome.pathEnvKey] = "/opt/custom/chrome";
    expect(PreviewChrome.executable()).toBe("/opt/custom/chrome");
  });

  test.skipIf(process.platform === "win32")("finds the newest browser `playwright install` left, as Bun does", () => {
    const { dir } = TestFolders.make("akan-preview-chrome");
    expect(PreviewChrome.playwrightShell(dir)).toBeUndefined();
    const cache = path.join(dir, process.platform === "darwin" ? "Library/Caches" : ".cache", "ms-playwright");
    const install = (revision: string, program: string) => {
      const file = path.join(cache, revision, program);
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, "");
      return file;
    };
    install("chromium-1300", "chrome-mac/Chromium.app/Contents/MacOS/Chromium");
    expect(PreviewChrome.playwrightShell(dir)).toBeUndefined();
    const old = install("chromium_headless_shell-999", "chrome-linux/headless_shell");
    expect(PreviewChrome.playwrightShell(dir)).toBe(old);
    const newer = install("chromium_headless_shell-1200", "chrome-headless-shell-linux64/chrome-headless-shell");
    expect(PreviewChrome.playwrightShell(dir)).toBe(newer);
  });

  test("availability tracks the resolved backend", () => {
    process.env[PreviewChrome.backendEnvKey] = "chrome";
    process.env[PreviewChrome.pathEnvKey] = "/opt/custom/chrome";
    expect(PreviewChrome.available).toBe(true);
    expect(PreviewChrome.unavailableReason()).toBeUndefined();
  });

  test("the unavailable message names the install step rather than only the symptom", () => {
    process.env[PreviewChrome.backendEnvKey] = "chrome";
    delete process.env[PreviewChrome.pathEnvKey];
    if (PreviewChrome.available) return;
    const reason = PreviewChrome.unavailableReason() ?? "";
    expect(reason).toContain(process.platform === "linux" ? "apt-get install" : "Install Chrome");
    expect(reason).toContain(PreviewChrome.pathEnvKey);
  });

  test.skipIf(process.platform === "darwin")("webkit off macOS names what chose it, the option or the variable", () => {
    delete process.env[PreviewChrome.backendEnvKey];
    process.env[PreviewChrome.pathEnvKey] = "/opt/custom/chrome";
    expect(PreviewChrome.unavailableReason("webkit")).toBe(
      "The webkit engine exists only on macOS. Use `--engine chrome`.",
    );
    process.env[PreviewChrome.backendEnvKey] = "webkit";
    expect(PreviewChrome.unavailableReason()).toBe(
      `The webkit engine exists only on macOS. Unset ${PreviewChrome.backendEnvKey}, which names it.`,
    );
  });

  test("the image steps install fonts, or every rendered glyph is a box", () => {
    const step = PreviewChrome.dockerRuns.join(" ");
    expect(step).toContain("chromium");
    expect(step).toContain("fonts-noto-cjk");
    // Leftover apt lists bloat every image layer that takes this step.
    expect(step).toContain("rm -rf /var/lib/apt/lists/*");
  });
});

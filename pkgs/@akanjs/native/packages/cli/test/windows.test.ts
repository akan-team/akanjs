import { describe, expect, test } from "bun:test";
import { heldBuildFolder, webview2IdBudget, windowsVersionInfo } from "../src/platforms/windows.ts";

describe("windowsVersionInfo", () => {
  const app = { name: "Court Board", version: "1.4.2", build: 37 };

  test("names the app's publisher as the executable's company", () => {
    expect(windowsVersionInfo(app, "Leading Flight")).toEqual([
      "--windows-title=Court Board",
      "--windows-description=Court Board",
      "--windows-version=1.4.2.37",
      "--windows-publisher=Leading Flight",
    ]);
  });

  test("falls back to the app name, never leaving Bun's own company in place", () => {
    expect(windowsVersionInfo(app)).toContain("--windows-publisher=Court Board");
  });
});

describe("webview2IdBudget", () => {
  test("leaves the app id less room when external views keep their profiles 12 characters deeper", () => {
    expect(webview2IdBudget([])).toBe(40);
    expect(webview2IdBudget(["window", "external-view"])).toBe(28);
  });
});

describe("heldBuildFolder", () => {
  const outDir = "C:\\work\\dist\\native\\board\\desk\\build\\windows";
  const exe = `${outDir}\\Board\\board.exe`;
  const failed = (code: string) => Object.assign(new Error(`${code}: operation not permitted`), { code });

  test("names the running app when Windows refuses to empty the folder", () => {
    for (const code of ["EPERM", "EBUSY", "EACCES"]) {
      const error = heldBuildFolder(failed(code), outDir, exe);
      expect(error?.message).toContain(`Quit ${exe} and build again`);
      expect(error?.message).toContain(`(${code})`);
    }
  });

  test("leaves any other failure as it was", () => {
    expect(heldBuildFolder(failed("ENOSPC"), outDir, exe)).toBeNull();
    expect(heldBuildFolder(new Error("plain"), outDir, exe)).toBeNull();
    expect(heldBuildFolder(undefined, outDir, exe)).toBeNull();
  });
});

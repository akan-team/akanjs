import { describe, expect, test } from "bun:test";
import path from "node:path";

const enabled = process.env.AKAN_BROWSER_E2E === "1";

describe.skipIf(!enabled)("a page of a browser that people sign in to", () => {
  test("is drawn once more for somebody else than it came for, and for nobody who is signed in all along", async () => {
    const proc = Bun.spawn([process.execPath, path.join(import.meta.dir, "accountPages.browser.fixture.ts")], {
      env: { ...process.env, ACCOUNT_PAGES_TIMES: "12" },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);

    expect(stderr).toBe("");
    expect(JSON.parse(stdout.trim().split("\n").at(-1) || "{}")).toEqual({
      samePersonUnread: 0,
      anotherPersonUnread: 0,
      backAfterSignOutByRedirect: 12,
      signedInElsewhereWhileLoading: 12,
      backToFormerPage: 12,
      signInThenLoad: 0,
      signOutThenLoad: 0,
      backToPushedPage: 0,
      clientRenderedSignIn: 0,
      signedInAndOutByRedirect: 0,
      operatorRenewed: 0,
    });
  }, 180_000);
});

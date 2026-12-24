import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { CsrE2eHarness } from "./csrE2eHarness.fixture";

interface VisitorPage {
  __e2eSignedIn?: boolean;
  __e2eReads?: string[];
  __errorFrames?: number;
}

const signinId = '[data-e2e-probe="signin"] [data-e2e="item-id"]';

describe.skipIf(!CsrE2eHarness.enabled)("CSR pages that send a signed-out visitor on (minimal, /e2e)", () => {
  let csr: CsrE2eHarness;

  beforeAll(async () => {
    csr = await CsrE2eHarness.start({ app: "minimal" });
  }, 240_000);

  afterAll(async () => {
    // eslint-disable-next-line typescript/no-unnecessary-condition -- unassigned when beforeAll threw before the harness started
    await csr?.close();
  }, 60_000);

  const failures = () => csr.consoleMessages().filter((line) => /render of \w+ \d+ of/.test(line));
  const reads = async () => await csr.evaluate(() => (globalThis as VisitorPage).__e2eReads ?? []);

  test("a first screen its layout's guard refuses lands on the sign-in page, its reads never sent", async () => {
    await csr.open("/e2e/door/home");
    await csr.waitForText(signinId, [""], { timeout: 10_000 });
    expect(await reads()).toEqual([]);
    expect(failures()).toEqual([]);
  }, 60_000);

  test("a first screen its layout or its own render sends on lands on the sign-in page and logs no failure", async () => {
    for (const path of ["/e2e/hall/home", "/e2e/desk"]) {
      await csr.open(path);
      await csr.waitForText(signinId, [""], { timeout: 10_000 });
      expect(failures()).toEqual([]);
    }
  }, 60_000);

  test("a session that ends under an open page leaves it for the sign-in page with no error screen between", async () => {
    await csr.open("/e2e/stack/tab-a");
    for (const where of ["door", "hall"]) {
      await csr.evaluate(() => void ((globalThis as VisitorPage).__e2eSignedIn = true));
      await csr.navigate(`/e2e/${where}/home`, "push", { settleMs: 700 });
      await csr.waitForText(`[data-e2e-probe="${where}-home"] [data-e2e="item-id"]`, ["member"]);
      await csr.evaluate(() => {
        const host = globalThis as VisitorPage;
        host.__e2eSignedIn = false;
        host.__errorFrames = 0;
        const sample = () => {
          const alerts = [...document.querySelectorAll('[role="alert"]')];
          if (alerts.some((alert) => alert.checkVisibility())) host.__errorFrames = (host.__errorFrames ?? 0) + 1;
          requestAnimationFrame(sample);
        };
        requestAnimationFrame(sample);
        (globalThis as unknown as { __AKAN_ROUTER__: { refresh: () => void } }).__AKAN_ROUTER__.refresh();
      });
      await csr.waitForText(signinId, [""]);
      expect(await csr.evaluate(() => (globalThis as VisitorPage).__errorFrames)).toBe(0);
    }
    expect(failures()).toEqual([]);
  }, 60_000);
});

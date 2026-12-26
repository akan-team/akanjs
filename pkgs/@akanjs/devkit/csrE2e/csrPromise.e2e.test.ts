import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { CsrE2eHarness } from "./csrE2eHarness.fixture";

interface AppPage {
  __e2eSignedIn?: boolean;
  __e2eGuardRuns?: number;
  __AKAN_ROUTER__: { push: (href: string) => void; redirect: (href: string) => void };
}

const idOf = (name: string) =>
  `[id^="pageContainer-"]:not([aria-hidden="true"]) [data-e2e-probe="${name}"] [data-e2e="item-id"]`;

describe.skipIf(!CsrE2eHarness.enabled)("a CSR visitor sent about while a guard runs (minimal, /e2e)", () => {
  let csr: CsrE2eHarness;

  beforeAll(async () => {
    csr = await CsrE2eHarness.start({ app: "minimal", port: Number(process.env.AKAN_CSR_E2E_PROMISE_PORT ?? 8497) });
  }, 240_000);

  afterAll(async () => {
    // eslint-disable-next-line typescript/no-unnecessary-condition -- unassigned when beforeAll threw before the harness started
    await csr?.close();
  }, 60_000);

  //? What a lost session does: each request that fails sends the visitor on, whatever is on its way by then.
  const pushThenRedirect = async (to: string, redirectsTo: string, times = 1) => {
    await csr.evaluate(
      async (first: string, second: string, count: number) => {
        const { __AKAN_ROUTER__: router } = globalThis as unknown as AppPage;
        router.push(first);
        for (let sent = 0; sent < count; sent++) {
          await new Promise((resolve) => setTimeout(resolve, 100));
          router.redirect(second);
        }
      },
      to,
      redirectsTo,
      times,
    );
    await Bun.sleep(1_500);
  };

  test("a redirect to the page already on its way leaves that page to draw", async () => {
    await csr.open("/e2e/stack/tab-a");
    await pushThenRedirect("/e2e/slow", "/e2e/slow", 3);
    expect(await csr.currentPath()).toStartWith("/en/e2e/slow");
    await csr.waitForText(idOf("slow"), ["slow"]);
  }, 60_000);

  test("a redirect back to the page on screen keeps it, and the one that was on its way never lands", async () => {
    await csr.open("/e2e/stack/tab-a");
    await pushThenRedirect("/e2e/slow", "/e2e/stack/tab-a");
    expect(await csr.currentPath()).toStartWith("/en/e2e/stack/tab-a");
    expect((await csr.containers()).filter(({ hidden }) => !hidden)).toHaveLength(1);
    await csr.waitForText(idOf("tab-a"), [""]);
  }, 60_000);

  test("a page that refused and is drawn afresh as the visitor leaves still lets the next page draw", async () => {
    await csr.open("/e2e/stack/tab-a");
    for (const _ of [1, 2]) {
      await csr.evaluate(() => {
        const { __AKAN_ROUTER__: router } = globalThis as unknown as AppPage;
        router.push("/e2e/door/home");
        router.push("/e2e/door/detail");
      });
      await csr.waitForText(idOf("signin"), [""], { timeout: 5_000 });
      await pushThenRedirect("/e2e/slow", "/e2e/slow");
      await csr.waitForText(idOf("slow"), ["slow"]);
    }
  }, 60_000);
});

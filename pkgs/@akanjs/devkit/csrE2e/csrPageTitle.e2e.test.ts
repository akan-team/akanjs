import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { CsrE2eHarness } from "./csrE2eHarness.fixture";

const item = (id: string) => `/e2e/stack/item/${id}`;

describe.skipIf(!CsrE2eHarness.enabled)("The title of a CSR page (minimal, /e2e)", () => {
  let csr: CsrE2eHarness;
  let stop = async () => {};

  beforeAll(async () => {
    csr = await CsrE2eHarness.start({ app: "minimal" });
    stop = async () => await csr.close();
  }, 240_000);

  afterAll(async () => await stop(), 60_000);

  const title = async () => await csr.evaluate(() => document.title);
  const titled = async (name: string) =>
    await csr.waitFor((expected: string) => document.title === expected, { args: [name] });

  test("follows the page in front through a tab turn, a push, a back and a jump over entries", async () => {
    await csr.open("/e2e/stack/tab-a");
    await titled("Tab A");
    await csr.navigate("/e2e/stack/tab-b", "replace");
    expect(await title()).toBe("Tab B");
    for (const id of ["1", "2", "3"]) {
      await csr.navigate(item(id));
      expect(await title()).toBe(`Item ${id}`);
    }
    await csr.back();
    expect(await title()).toBe("Item 2");
    await csr.go(-2);
    expect(await title()).toBe("Tab B");
    await csr.navigate("/e2e/line/home");
    expect(await title()).toBe("minimal");
    expect(await csr.reloaded()).toBe(false);
  }, 60_000);

  test("stays the last page's until a head that waits has answered", async () => {
    await csr.open("/e2e/stack/tab-a");
    await csr.navigate("/e2e/slow", "push", { settleMs: 0 });
    expect(await title()).toBe("Tab A");
    await titled("Slow");
    await csr.back();
    expect(await title()).toBe("Tab A");
  }, 60_000);
});

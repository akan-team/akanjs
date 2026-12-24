import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { BadLine, type LineState } from "./badLine.fixture";
import { CsrE2eHarness } from "./csrE2eHarness.fixture";

const PORT = Number(process.env.AKAN_CSR_E2E_BAD_LINE_PORT ?? 8497);

describe.skipIf(!CsrE2eHarness.enabled)("a page on a bad line (minimal)", () => {
  let server: CsrE2eHarness;
  let line: BadLine;
  let page: CsrE2eHarness;

  beforeAll(async () => {
    server = await CsrE2eHarness.start({ app: "minimal", port: PORT });
    line = await BadLine.to(`http://127.0.0.1:${PORT}`);
    page = await CsrE2eHarness.start({ app: "minimal", url: line.origin });
  }, 240_000);

  afterAll(async () => {
    /* eslint-disable typescript/no-unnecessary-condition -- unassigned when beforeAll threw on its way */
    await page?.close();
    await line?.close();
    await server?.close();
    /* eslint-enable typescript/no-unnecessary-condition */
  }, 60_000);

  const openHome = async (csr: boolean) => {
    line.turn("up");
    await page.open("/e2e/line/home", { csr });
    await page.waitFor(() => !!document.querySelector('[data-e2e="late"]'), { timeout: 20_000 });
    //? A cold dev server's page is on screen seconds before its buttons answer a press.
    await page.waitFor(
      () =>
        ["refresh", "typed"].every((name) =>
          Object.keys(document.querySelector(`[data-e2e="${name}"]`) ?? {}).some((key) =>
            key.startsWith("__reactProps"),
          ),
        ),
      { timeout: 20_000 },
    );
    await page.type('[data-e2e="typed"]', "half a sentence");
    return await readOf();
  };
  const readOf = async () =>
    await page.evaluate(() => document.querySelector('[data-e2e-probe="line-home"] [data-e2e="read"]')?.textContent);
  const press = async (name: "refresh" | "next") =>
    await page.evaluate((what: string) => document.querySelector<HTMLElement>(`[data-e2e="${what}"]`)?.click(), name);
  const mend = async () => {
    line.turn("up");
    await page.evaluate(() => void window.dispatchEvent(new Event("online")));
  };
  const typed = async () =>
    await page.evaluate(() => document.querySelector<HTMLInputElement>('[data-e2e="typed"]')?.value);

  test.each([
    ["SSR", "gone"],
    ["SSR", "badGateway"],
    ["SSR", "cut"],
    ["CSR", "gone"],
    ["CSR", "badGateway"],
    ["CSR", "cut"],
  ] as [string, LineState][])(
    "%s: a refresh on a line that is %s leaves the page, and runs as the line returns",
    async (kind, state) => {
      const read = await openHome(kind === "CSR");
      line.turn(state);
      await press("refresh");
      await Bun.sleep(1_500);
      expect(await readOf()).toBe(read);
      expect(await typed()).toBe("half a sentence");
      await mend();
      await page.waitFor(
        (before: string) =>
          (document.querySelector('[data-e2e="read"]')?.textContent ?? before) !== before &&
          !!document.querySelector('[data-e2e="late"]'),
        { args: [read ?? ""], timeout: 15_000 },
      );
      expect(await typed()).toBe("half a sentence");
    },
    60_000,
  );

  test.each(["gone", "badGateway", "cut"] as LineState[])(
    "SSR: a press on a line that is %s keeps the page, says so, and goes when pressed again",
    async (state) => {
      const read = await openHome(false);
      line.turn(state);
      await press("next");
      await page.waitFor(() => document.body.innerText.includes("Cannot reach the server"), { timeout: 10_000 });
      expect(await readOf()).toBe(read);
      expect(await typed()).toBe("half a sentence");
      expect(await page.evaluate(() => location.pathname)).toBe("/en/e2e/line/home");
      await mend();
      await press("next");
      await page.waitFor(() => !!document.querySelector('[data-e2e-probe="line-next"]'), { timeout: 15_000 });
    },
    60_000,
  );
});

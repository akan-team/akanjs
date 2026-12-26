import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { CsrE2eHarness } from "./csrE2eHarness.fixture";

const isWebkit = process.platform === "darwin" && !process.env.AKAN_CSR_E2E_BACKEND;

//? `Bun.WebView` over WebKit has no print-to-PDF.
describe.skipIf(!CsrE2eHarness.enabled || isWebkit)("A printed CSR page (minimal, /e2e)", () => {
  let csr: CsrE2eHarness;
  let stop = async () => {};

  beforeAll(async () => {
    csr = await CsrE2eHarness.start({ app: "minimal" });
    stop = async () => await csr.close();
  }, 240_000);

  afterAll(async () => await stop(), 60_000);

  const sheets = async () => {
    const { data } = await csr.cdp<{ data: string }>("Page.printToPDF");
    return Buffer.from(data, "base64")
      .toString("latin1")
      .match(/\/Type\s*\/Page\b(?!s)/g)?.length;
  };
  const scrolled = async () =>
    await csr.evaluate(() => document.querySelector("[data-page-type=current] .akan-page-content")?.scrollTop);

  test("is as long as the page on screen, from its top, and leaves the page where it was", async () => {
    await csr.open("/e2e/sections");
    await csr.waitFor(() => document.querySelector("[data-e2e-probe=sections][data-step='2']") !== null);
    await csr.evaluate(() => document.querySelector("[data-page-type=current] .akan-page-content")?.scrollTo(0, 700));
    expect(await sheets()).toBeGreaterThanOrEqual(4);
    expect(await scrolled()).toBe(700);
  }, 60_000);

  //? Firefox has no command that shows a page as print has it.
  test.skipIf(process.env.AKAN_CSR_E2E_BACKEND === "firefox")(
    "holds nothing of the pages under it, unless one element is printed alone",
    async () => {
      const drawn = async () =>
        await csr.evaluate(() =>
          [...document.querySelectorAll<HTMLElement>("[data-e2e-probe]")].flatMap((probe) =>
            probe.getClientRects().length > 0 ? [probe.dataset.e2eProbe] : [],
          ),
        );
      await csr.open("/e2e/sections");
      await csr.navigate("/e2e/stack/item/1");
      expect(await drawn()).toEqual(["sections", "item"]);
      await csr.cdp("Emulation.setEmulatedMedia", { media: "print" });
      expect(await drawn()).toEqual(["item"]);
      //? The mark of @akanjs/native/print on what is around the one element it prints, which it lays out by itself.
      const markFrame = async (isMarked: boolean) =>
        await csr.evaluate(
          (on: boolean) => document.querySelector("#frameRoot")?.toggleAttribute("data-akan-native-print", on),
          isMarked,
        );
      await markFrame(true);
      expect(await drawn()).toEqual(["sections", "item"]);
      await markFrame(false);
      await csr.cdp("Emulation.setEmulatedMedia", { media: "" });
    },
    60_000,
  );
});

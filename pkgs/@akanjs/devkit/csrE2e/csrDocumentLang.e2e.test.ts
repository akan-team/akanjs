import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { CsrE2eHarness } from "./csrE2eHarness.fixture";

interface RegistryWindow {
  __akan?: { inspect(): { executed: string[] }; require(id: string): unknown };
}

describe.skipIf(!CsrE2eHarness.enabled)("CSR document language (minimal)", () => {
  let csr: CsrE2eHarness;

  beforeAll(async () => {
    csr = await CsrE2eHarness.start({
      app: "minimal",
      port: Number(process.env.AKAN_CSR_E2E_DOCUMENT_LANG_PORT ?? 8496),
    });
  }, 240_000);

  afterAll(async () => {
    // eslint-disable-next-line typescript/no-unnecessary-condition -- unassigned when beforeAll threw before the harness started
    await csr?.close();
  }, 60_000);

  test("<html lang> turns with the page's locale", async () => {
    await csr.open("/explore");
    expect(await csr.evaluate(() => document.documentElement.lang)).toBe("en");

    await csr.evaluate(() => {
      const akan = (window as unknown as RegistryWindow).__akan;
      const id = akan?.inspect().executed.find((executed) => executed.endsWith("client/router.ts")) ?? "";
      const client = akan?.require(id) as { router: { setLang(lang: string): void } } | undefined;
      client?.router.setLang("ko");
    });

    await csr.waitFor(() => location.pathname.startsWith("/ko/") && document.documentElement.lang === "ko", {
      timeout: 10_000,
    });
  }, 60_000);

  test("dayjs turns to the new locale before the page in it draws", async () => {
    await csr.open("/explore");

    await csr.evaluate(() => {
      const akan = (window as unknown as RegistryWindow).__akan;
      const moduleOf = (suffix: string) =>
        akan?.require(akan.inspect().executed.find((executed) => executed.endsWith(suffix)) ?? "");
      const { dayjs } = moduleOf("base/primitiveRegistry.ts") as { dayjs: { locale(preset?: string): string } };
      const locale = dayjs.locale;
      const turns: { preset: string; drawn: boolean }[] = [];
      (window as unknown as { __dayjsTurns: typeof turns }).__dayjsTurns = turns;
      dayjs.locale = (preset?: string) => {
        if (preset) turns.push({ preset, drawn: document.querySelector('[data-lang="ko"]') !== null });
        return locale(preset);
      };
      (moduleOf("client/router.ts") as { router: { setLang(lang: string): void } }).router.setLang("ko");
    });

    await csr.waitFor(() => document.querySelector('[data-lang="ko"]') !== null, { timeout: 10_000 });
    const turns = await csr.evaluate(
      () => (window as unknown as { __dayjsTurns: { preset: string; drawn: boolean }[] }).__dayjsTurns,
    );
    expect(turns.find(({ preset }) => preset === "ko")).toEqual({ preset: "ko", drawn: false });
  }, 60_000);
});

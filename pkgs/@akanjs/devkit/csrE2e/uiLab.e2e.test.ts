import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { CsrE2eHarness } from "./csrE2eHarness.fixture";
import { UiLabAudit } from "./uiLabAudit.fixture";

//? Drives Chrome over the component samples of apps/minimal: AKAN_BROWSER_E2E=1 turns it on.
const enabled = process.env.AKAN_BROWSER_E2E === "1";

/** Each page of samples, and what opens over it by the text of its trigger. */
const samples: Record<string, string[]> = {
  "/lab/buttons": [],
  "/lab/data": [],
  "/lab/essentials": [],
  "/lab/forms": ["ready"],
  "/lab/overlays": ["Modal 열기", "Dialog 열기", "Actions ▾", "삭제", "BottomSheet 열기"],
  "/lab/status": [],
  "/lab/surfaces": [],
  "/lab/tokens": [],
};

// What was wrong when this test was written. An entry leaves with the fault it names; none is added.
const knownUnnamed = [
  "button in the page's bar",
  "switch in the page's bar",
  "button in ObjectId / RecentTime",
  // The samples give these no name.
  "textbox in Input",
  "radiogroup in Radio / Switch",
  "switch in Radio / Switch",
  "switch in Badge · Switch · Tooltip",
  'dialog in /lab/overlays "BottomSheet 열기"',
  'switch in /lab/overlays "Actions ▾"',
];
const knownFaint = [
  // The default tokens: --input as an edge, --accent as a fill, and the text over --destructive, --info, --success
  // and --warning.
  "dark input #262626 on #0a0a0a",
  "dark combobox #262626 on #0a0a0a",
  "dark radio that is off #262626 on #0a0a0a",
  "dark switch #262626 on #0a0a0a",
  "dark switch #0a0a0a on #262626",
  "dark text #fafafa on #ef4444",
  "dark text #ffffff on #3b82f6",
  "light input #e5e5e5 on #ffffff",
  "light combobox #e5e5e5 on #ffffff",
  "light radio that is off #e5e5e5 on #ffffff",
  "light switch #f5f5f5 on #ffffff",
  "light switch #ffffff on #f5f5f5",
  "light text #ffffff on #16a34a",
  "light text #ffffff on #d97706",
  // --foreground at 45 to 55 %, mostly the captions of the samples.
  "dark text #777777 on #0a0a0a",
  "light text #787878 on #ffffff",
  "light text #848484 on #ffffff",
  "light text #919191 on #ffffff",
  "light text #737373 on #f5f5f5",
  "light text #757575 on #f8f8f8",
  "light text #7f7f7f on #f5f5f5",
  "light text #787878 on #e7e7e7",
  "light text #78807b on #e7f6ed",
  "light text #827d78 on #fbf1e6",
  "light text #797c83 on #e9effd",
];

describe.skipIf(!enabled)("the component samples in a browser", () => {
  let lab: CsrE2eHarness;

  beforeAll(async () => {
    lab = await CsrE2eHarness.start({
      app: "minimal",
      port: Number(process.env.AKAN_UI_LAB_PORT ?? 8497),
      backend: "chrome",
      viewport: { width: 1100, height: 900 },
    });
  }, 240_000);

  afterAll(async () => {
    // eslint-disable-next-line typescript/no-unnecessary-condition -- unassigned when beforeAll threw before the harness started
    await lab?.close();
  }, 60_000);

  /** One key as the browser's own input makes it; `composing` is how it arrives while an input method takes it. */
  const press = async (key: string, { composing = false } = {}) => {
    const code = { Escape: 27, Enter: 13, ArrowDown: 40 }[key];
    const event = { key, code: key, windowsVirtualKeyCode: composing ? 229 : code };
    await lab.cdp("Input.dispatchKeyEvent", { type: composing ? "rawKeyDown" : "keyDown", ...event });
    await lab.cdp("Input.dispatchKeyEvent", { type: "keyUp", ...event });
  };
  const compose = (text: string) =>
    lab.cdp("Input.imeSetComposition", { text, selectionStart: text.length, selectionEnd: text.length });

  const isAnythingOpen = (expected: boolean) =>
    lab.waitFor(
      (wanted: boolean) =>
        [...document.querySelectorAll("[role='dialog'], [data-akan-overlay]")].some(
          (el) =>
            el.getBoundingClientRect().height > 1 &&
            el.checkVisibility({ opacityProperty: true, visibilityProperty: true }),
        ) === wanted,
      { args: [expected] },
    );
  const open = async (trigger: string) => {
    await lab.evaluate((text: string) => {
      const controls = document.querySelectorAll<HTMLElement>("section button, section [role]");
      const found = [...controls].find((el) => el.textContent?.trim() === text);
      found?.focus();
      found?.click();
    }, trigger);
    await isAnythingOpen(true);
    // Its opening motion.
    await Bun.sleep(500);
  };

  test("have a name, a role and colours that can be read, in both themes and with their overlays open", async () => {
    const audit = new UiLabAudit(lab);
    for (const theme of ["dark", "light"] as const)
      for (const [route, triggers] of Object.entries(samples)) {
        await audit.open(route, theme);
        await audit.look(route, theme);
        for (const trigger of triggers) {
          await open(trigger);
          await audit.look(`${route} "${trigger}"`, theme);
          await press("Escape");
          await isAnythingOpen(false);
        }
      }
    // A page that drew nothing has no faults either.
    expect(audit.measured).toBeGreaterThan(800);
    expect([...audit.unnamed].filter((control) => !knownUnnamed.includes(control))).toEqual([]);
    expect(
      [...audit.faint].filter(([pair]) => !knownFaint.some((known) => UiLabAudit.isSamePair(known, pair))),
    ).toEqual([]);
    // Mended: take these out of the lists above.
    expect(knownUnnamed.filter((known) => !audit.unnamed.has(known))).toEqual([]);
    expect(
      knownFaint.filter((known) => ![...audit.faint.keys()].some((pair) => UiLabAudit.isSamePair(known, pair))),
    ).toEqual([]);
  }, 240_000);

  test("leave the keys of an input method to it", async () => {
    await lab.open("/lab/overlays", { csr: false });
    await open("Modal 열기");
    await lab.evaluate(() => {
      const field = document.createElement("input");
      document.querySelector("[role='dialog']")?.append(field);
      field.focus();
    });
    const typed = () => lab.evaluate(() => document.querySelector<HTMLInputElement>("[role='dialog'] input")?.value);
    await compose("にほ");
    await press("Escape", { composing: true });
    await Bun.sleep(500);
    expect(await typed()).toBe("にほ");
    await lab.cdp("Input.insertText", { text: "日本" });
    expect(await typed()).toBe("日本");
    await press("Escape");
    await isAnythingOpen(false);
  }, 60_000);
});

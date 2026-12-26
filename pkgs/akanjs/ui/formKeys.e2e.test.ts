import { describe, expect, test } from "bun:test";
import path from "node:path";
import { browserName } from "../test/browserView.fixture";

//? Drives a headless browser (`test/browserView.fixture.ts`): AKAN_BROWSER_E2E=1 turns it on.
const enabled = process.env.AKAN_BROWSER_E2E === "1";

describe.skipIf(!enabled)("a form in a browser, with the keyboard alone", () => {
  test("is filled in, cleared and read out by the names the browser gives a screen reader", async () => {
    const proc = Bun.spawn([process.execPath, path.join(import.meta.dir, "formKeys.browser.fixture.ts")], {
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    const run = JSON.parse(stdout.trim().split("\n").at(-1) || "{}");

    expect(stderr).toBe("");
    expect(run.errors).toEqual([]);
    expect(run.select).toBe("combobox Flavor");
    expect(run.option).toBe("option mint");
    expect(run.picked).toMatchObject({ flavor: "mint", at: "combobox Flavor" });
    expect(run.clear).toBe("button base.clear");
    expect(run.cleared).toMatchObject({ flavor: null, at: "combobox Flavor" });
    expect(run.chip).toBe("button base.removeItem nuts");
    // Chrome's versions differ in the role they give an `<input role="combobox">`.
    const toppings = expect.stringMatching(/^(textbox|combobox) Toppings$/);
    expect(run.unchipped).toMatchObject({ toppings: [], at: toppings });
    expect(run.searched).toMatchObject({ toppings: ["mango"], at: toppings });
    // Chrome has a role of its own for a date field; the page's own reading, which Firefox is asked with, has none.
    const role = browserName === "firefox" ? "textbox" : "Date";
    expect([run.day, run.from, run.to]).toEqual([
      `${role} Day`,
      `${role} Period base.dateFrom`,
      `${role} Period base.dateTo`,
    ]);
    // An arrow steps the part the browser's language writes first: the month in English, the year in Korean.
    expect(["2026-02-02", "2027-01-02"]).toContain(run.dated.day);
    expect(["2026-02-02,2026-02-03", "2027-01-02,2027-01-03"]).toContain(run.dated.period.join());
    // Chrome reports each digit of a year as a date, and Firefox the date once the year is whole.
    const typedYears = ["0002", "0020", "0203"].map(
      (year) => `${browserName === "firefox" ? "2026" : year}-03-15 2026-03-15`,
    );
    expect(run.year).toEqual([...typedYears, "2031-03-15 2031-03-15"]);
    expect(run.number.at(1)).toBe("-1 -1");
    expect(run.number.slice(-2)).toEqual(["-1,000 -1000", "-1000 -1000"]);
    expect(run.bound.slice(-2)).toEqual(["9000 9000", "5000 5000"]);
  }, 60_000);
});

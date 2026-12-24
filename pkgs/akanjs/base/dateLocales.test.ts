import { describe, expect, test } from "bun:test";
import path from "node:path";

const printed = (locales: string, script: string) => {
  const { stdout, stderr, exitCode } = Bun.spawnSync(
    [
      process.execPath,
      "-e",
      `import { dayjs } from ${JSON.stringify(path.join(import.meta.dir, "index.ts"))}; ${script}`,
    ],
    { env: { ...process.env, AKAN_PUBLIC_LOCALES: locales } },
  );
  if (exitCode !== 0) throw new Error(stderr.toString());
  return stdout.toString().trim().split("\n");
};

const daysIn = (langs: string[]) =>
  `for (const lang of ${JSON.stringify(langs)}) { dayjs.locale(lang); console.info(dayjs("2026-12-25").format("dddd")); }`;

describe("the languages a date is written in", () => {
  test("are every locale the app names, under the app's own spelling of it", () => {
    expect(printed("en,ko,ja,zhChs,pt-BR", daysIn(["ko", "ja", "zhChs", "pt-BR", "en"]))).toEqual([
      "금요일",
      "金曜日",
      "星期五",
      "sexta-feira",
      "Friday",
    ]);
  });

  test("fall back to English, never to the language used last, for one dayjs does not have", () => {
    expect(printed("en,ko,xx", daysIn(["ko", "xx"]))).toEqual(["금요일", "Friday"]);
    expect(
      printed("en,ko,xx", `dayjs.locale("ko"); console.info(dayjs("2026-12-25").locale("xx").format("dddd"));`),
    ).toEqual(["Friday"]);
  });
});

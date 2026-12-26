import { describe, expect, test } from "bun:test";
import { mkdir, symlink } from "node:fs/promises";
import path from "node:path";
import { tempDirs, writeText as write } from "../test/testHelpers";
import { DateLocales } from "./dateLocales";

const makeTempRoot = tempDirs("akan-date-locales-");
const akanjsRoot = path.resolve(import.meta.dir, "../../../akanjs");

const installedAkanjs = async () => {
  const root = await makeTempRoot();
  await mkdir(path.join(root, "node_modules"), { recursive: true });
  await symlink(akanjsRoot, path.join(root, "node_modules", "akanjs"));
  return root;
};

const built = async (
  locales: string,
  { target = "browser", script }: { target?: "browser" | "bun"; script: string },
) => {
  const root = await installedAkanjs();
  await write(path.join(root, "entry.ts"), `import { dayjs } from "akanjs/base";\n${script}\n`);
  const result = await Bun.build({
    entrypoints: [path.join(root, "entry.ts")],
    outdir: path.join(root, "out"),
    target,
    define: { "process.env.AKAN_PUBLIC_LOCALES": JSON.stringify(locales) },
    metafile: true,
    plugins: [DateLocales.plugin()],
  });
  const file = path.join(root, "out/entry.js");
  return {
    files: Object.keys(result.metafile?.inputs ?? {}),
    locales: Object.keys(result.metafile?.inputs ?? {})
      .filter((input) => input.includes("dayjs/locale/"))
      .map((input) => path.basename(input)),
    run: (bunArgs: string[] = []) => {
      const { stdout, stderr } = Bun.spawnSync([process.execPath, ...bunArgs, file], { cwd: root });
      return stdout.toString().trim().split("\n").concat(stderr.toString().trim()).filter(Boolean);
    },
  };
};

const dayIn = (...langs: string[]) =>
  `for (const lang of ${JSON.stringify(langs)}) { dayjs.locale(lang); console.info(dayjs("2026-12-25").format("dddd")); }`;

describe("DateLocales", () => {
  test("a browser bundle holds the locales of the app's languages, each under the app's own name, and no other", async () => {
    const { files, locales, run } = await built("en,ja,zhChs,xx", { script: dayIn("ja", "zhChs", "xx", "ja", "en") });

    expect(locales.toSorted()).toEqual(["ja.js", "zh-cn.js"]);
    expect(files.some((file) => file.endsWith("base/requestDateLocale.ts"))).toBe(false);
    expect(run()).toEqual(["金曜日", "星期五", "Friday", "金曜日", "Friday"]);
  });

  test("an app in English alone ships no locale", async () => {
    expect((await built("en", { script: dayIn("en") })).locales).toEqual([]);
  });

  test("a server bundle writes each request's dates in that request's language", async () => {
    const script = `
      import { requestStorage } from "akanjs/fetch";
      const day = (lang) => requestStorage.run(new Request("http://localhost/" + lang), async () => {
        const before = dayjs("2026-12-25").format("dddd");
        await Bun.sleep(5);
        return [before, dayjs("2026-12-25").format("dddd")].join(" ");
      });
      const days = await Promise.all(["ja", "en", "zhChs"].map(day));
      console.info([...days, dayjs("2026-12-25").format("dddd")].join("\\n"));`;
    const { run } = await built("en,ja,zhChs", { target: "bun", script });

    expect(run()).toEqual(["金曜日 金曜日", "Friday Friday", "星期五 星期五", "Friday"]);
  });

  test("names the languages dayjs cannot write, and no regional one it can", () => {
    expect(DateLocales.notice(["en", "ko", "fr-BE", "zhCht", "en-US"])).toBeNull();
    expect(DateLocales.notice(["en", "xx", "ko", "tlx"])).toContain("no locale for xx, tlx of i18n.locales");
  });
});

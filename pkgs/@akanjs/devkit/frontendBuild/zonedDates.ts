import type { BunPlugin } from "bun";
import { akanjsFileOf } from "../workspace/akanjsFile";

/** Gives every dayjs of a browser bundle the clocks of `i18n.timeZone`; an app that names no zone is built as it was. */
export class ZonedDates {
  static readonly #module = /[\\/]dayjs[\\/](?:dayjs\.min|(esm[\\/])?(?:index|plugin[\\/][\w\\/-]+))\.js$/;

  /** Goes before any plugin that loads every `.js`, since Bun runs one onLoad per module. */
  static plugin(workspaceRoot: string): BunPlugin {
    return {
      name: "akan-zoned-dates",
      setup(build) {
        const { define, target = "browser" } = build.config;
        const timeZone = JSON.parse(define?.["process.env.AKAN_PUBLIC_TIME_ZONE"] ?? '""');
        //? A server has the zone as its `TZ`, which its own `Date` reads.
        if (!timeZone || target !== "browser") return;
        const file = akanjsFileOf(workspaceRoot, "akanjs/base/dateLocaleName", "zonedDate.ts");
        if (!file) throw new Error(`i18n.timeZone is "${timeZone}", and the akanjs installed here cannot keep it`);
        const from = JSON.stringify(file);
        build.onLoad({ filter: ZonedDates.#module }, async ({ path }) => {
          const source = await Bun.file(path).text();
          const names = ["Date", "Intl"].filter((name) => new RegExp(`\\b${name}\\b`).test(source));
          if (!names.length) return undefined;
          const isEsm = !!ZonedDates.#module.exec(path)?.[1];
          const given = isEsm
            ? `import { ${names.map((name) => `App${name} as ${name}`).join(", ")} } from ${from};`
            : `var { ${names.map((name) => `App${name}: ${name}`).join(", ")} } = require(${from});`;
          //? One line with the file's first, so that a source map keeps its lines.
          return { contents: given + source, loader: "js" };
        });
      },
    };
  }
}

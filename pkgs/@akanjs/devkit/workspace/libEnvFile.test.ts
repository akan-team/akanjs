import { describe, expect, test } from "bun:test";
import path from "node:path";
import { createTempApp, createTempLib, tempRoots, writeText } from "../test/testHelpers";
import { LibEnvFile } from "./libEnvFile";

const { default: contentOf } = (await import("../templates/env/_env.server.type")) as {
  default: (scanInfo: unknown) => { content: string };
};

const track = tempRoots();

describe("LibEnvFile", () => {
  test("takes what sync writes, whatever its version and whichever formatter went over it, for its own", () => {
    for (const type of ["app", "lib"])
      for (const libs of [[], ["util"], ["util", "shared"]]) {
        const { content } = contentOf({ type, getLibs: () => libs });
        expect(content).toStartWith("// akan sync writes this file over on every run, and git ignores it");
        expect(LibEnvFile.isGenerated(content)).toBe(true);
        expect(LibEnvFile.isGenerated(content.replaceAll('"', "'").replaceAll(";", "").replaceAll("\n", "\r\n"))).toBe(
          true,
        );
      }
    for (const older of [
      '\nimport { baseEnv } from "@akanjs/base";\n\nexport const libEnv = {\n  ...baseEnv,\n};\n',
      '\nimport { getEnv } from "akanjs/base";\n\nexport const libEnv = {\n  ...getEnv(),\n};\n',
      '\nimport { env as utilOption } from "@util/server";\n\nexport const libEnv = {\n  ...utilOption,\n};\n',
      "\nexport const libEnv = {};",
    ])
      expect(LibEnvFile.isGenerated(older)).toBe(true);
  });

  test("tells anything a person added from it", () => {
    const { content } = contentOf({ type: "app", getLibs: () => ["util"] });
    for (const edited of [
      content.replace("...utilOption,", "...utilOption,\n  signup: { activateVerifies: [] },"),
      content.replace("...utilOption,", "...utilOption, // the mail server comes later"),
      `${content}\nexport const other = 1;\n`,
      'import { mail } from "./mail";\n\nexport const libEnv = { ...mail };\n',
      "export const libEnv = { ...JSON.parse(text) };\n",
    ])
      expect(LibEnvFile.isGenerated(edited)).toBe(false);
  });

  test("a sync keeps an edited file, says where its options go, and quotes no line of it", async () => {
    const edited = 'export const libEnv = { signup: { apiKey: "SENTINEL_5f1c" } };\n';
    const { app } = track(await createTempApp("demo"));
    const { lib } = track(await createTempLib("kit"));
    await writeText(path.join(lib.cwdPath, "akan.config.ts"), "export default {};\n");
    await writeText(path.join(lib.cwdPath, "tsconfig.json"), "{}\n");
    for (const [sys, name, place] of [
      [app, "apps/demo", "env.server.ts beside it"],
      [lib, "libs/kit", "env.server.example.ts for other clones"],
    ] as const) {
      const file = path.join(sys.cwdPath, "env/env.server.type.ts");
      await writeText(file, edited);

      const refusal = await sys.scan().then(
        () => "",
        (error: Error) => error.message,
      );

      expect(refusal).toStartWith(`${name}/env/env.server.type.ts holds lines akan sync did not write`);
      expect(refusal).toContain(place);
      expect(refusal).not.toContain("SENTINEL");
      expect(await Bun.file(file).text()).toBe(edited);
      expect(await sys.exists(`akan.${sys.type}.json`)).toBe(false);
    }
  });

  test("writes the file where there is none, and over an older version of it", async () => {
    const { app } = track(await createTempApp("demo"));
    const file = path.join(app.cwdPath, "env/env.server.type.ts");
    await app.scan();
    const written = await Bun.file(file).text();
    await writeText(file, "\nexport const libEnv = {};");

    await app.scan({ refresh: true });

    expect(written).toEndWith("export const libEnv = {};\n");
    expect(await Bun.file(file).text()).toBe(written);
  }, 240_000);
});

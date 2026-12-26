import { afterEach, describe, expect, test } from "bun:test";
import { rm } from "node:fs/promises";
import path from "node:path";
import { createTempApp, writeText } from "@akanjs/devkit/test/testHelpers";
import { VerifyServerStart } from "./verifyServerStart";

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

const appServing = async (server: string | null) => {
  const { root, app } = await createTempApp();
  roots.push(root);
  if (server !== null) await writeText(path.join(app.cwdPath, "server.ts"), server);
  return { root, app };
};

const serverAnswering = (problems: unknown) =>
  `export const server = { startProblems: async () => (${JSON.stringify(problems)}) };\n`;

describe("VerifyServerStart", () => {
  test("says nothing of a server that starts, whatever it prints as it loads, or of an app without one", async () => {
    const quiet = await appServing(`console.log("loaded");\n${serverAnswering([])}`);
    expect(await VerifyServerStart.check(quiet.app)).toEqual([]);
    const none = await appServing(null);
    expect(await VerifyServerStart.check(none.app)).toEqual([]);
  });

  test("points at the file of the module and layer that declare what is refused, the app's before a lib's", async () => {
    const { root, app } = await appServing(
      serverAnswering([
        { message: "clash", source: { refName: "user", layer: "document" } },
        { message: "lone", source: { refName: "mailer", layer: "service" } },
        { message: "round" },
        { message: "long", source: { refName: "user", layer: "document" }, isWarning: true },
      ]),
    );
    await writeText(path.join(root, "libs/shared/lib/user/user.document.ts"), "export {};\n");
    await writeText(path.join(root, "libs/shared/akan.config.ts"), "export default {};\n");
    await writeText(path.join(root, "apps/demo/lib/user/user.document.ts"), "export {};\n");
    await writeText(path.join(root, "libs/shared/lib/_mailer/mailer.service.ts"), "export {};\n");

    const diagnostics = await VerifyServerStart.check(app);

    expect(diagnostics.map(({ file, message, severity }) => [file, message, severity])).toEqual([
      ["apps/demo/lib/user/user.document.ts", "The server of demo would not start: clash", "error"],
      ["libs/shared/lib/_mailer/mailer.service.ts", "The server of demo would not start: lone", "error"],
      ["apps/demo/server.ts", "The server of demo would not start: round", "error"],
      ["apps/demo/lib/user/user.document.ts", "long", "warning"],
    ]);
  });

  test("reports a server that throws, ends the process or never finishes as it loads", async () => {
    const messagesOf = async (server: string, timeoutMs?: number) => {
      const { app } = await appServing(server);
      return (await VerifyServerStart.check(app, { timeoutMs })).map(({ message }) => message);
    };
    const [thrown, ended, left, hung] = await Promise.all([
      messagesOf('throw new Error("no such module");\nexport {};\n'),
      messagesOf("process.exit(3);\nexport {};\n"),
      messagesOf("process.exit(0);\nexport {};\n"),
      messagesOf("await new Promise((resolve) => setTimeout(resolve, 60_000));\nexport {};\n", 1500),
    ]);
    expect(thrown).toEqual(["The server of demo would not start: no such module"]);
    expect(ended).toEqual(["The server of demo would not start: loading server.ts failed: exit code 3"]);
    expect(left).toEqual([
      "The server of demo would not start: loading server.ts ended the process before it could be read",
    ]);
    expect(hung).toEqual(["The server of demo would not start: loading server.ts took over 1.5 seconds"]);
  });
});

import { describe, expect, test } from "bun:test";
import path from "node:path";
import { holdsSentinel } from "../test/secretEnvFixture";
import { writeText } from "../test/testHelpers";
import { realBundler, stagedBuilds } from "./applicationBuild.fixture";
import { BuildServerEnv } from "./buildServerEnv";

const stage = stagedBuilds();
const environment = "main";
const mailer = (pass: string) => `mailer: { auth: { pass: "${pass}" } }`;
const envs = {
  "server.ts": 'import { env } from "./env/env.server";\nconsole.info(env);\n',
  "env/env.server.ts": 'export { env } from "./env.server.main";\n',
  "env/env.server.main.ts": `export const env = { hostname: "app-host", ${mailer("sentinel-app-pass")} };\n`,
  "env/env.server.main.edge.ts": 'export const env = { hostname: "edge-host" };\n',
};
const serverOf = async (staging: Parameters<typeof stage>[0]) => {
  process.env.AKAN_PUBLIC_SERVE_DOMAIN = "akanjs.com";
  let server = "";
  const build = await stage({
    ...staging,
    files: { ...envs, ...staging?.files },
    bundle: async (asked) => {
      if (!asked.splitting) return {};
      const written = await realBundler({ ...asked, metafile: false });
      server = (await Promise.all(written.outputs.map((output) => output.text()))).join("\n");
      return written;
    },
  });
  await build.runner.build();
  return { server, lines: build.lines };
};

describe("the server env a build carries", () => {
  test("is the env file with its secrets read from the process env, beside each profile of an image", async () => {
    const { server } = await serverOf({
      config: '{ docker: { variants: { edge: { profile: "edge" } } } }',
      options: { secretEnv: "read", environment },
    });
    expect(server).toContain("app-host");
    expect(server).toContain("edge-host");
    expect(server).toContain("MAILER__AUTH__PASS");
    expect(holdsSentinel(server)).toBe(false);
  });

  test("is the env file as written where the build is not an image's", async () => {
    const { server } = await serverOf({ options: { environment } });
    expect(server).toContain("sentinel-app-pass");
    expect(server).not.toContain("edge-host");
  });

  test("is the profile alone under one, and names each lib env file it left the secrets out of", async () => {
    const libEnv = "../../libs/shared/env/env.server.main";
    const { server, lines } = await serverOf({
      options: { profile: "edge", environment },
      files: {
        "env/env.server.main.edge.ts": `import { env as lib } from "../${libEnv}";\nexport const env = { ...lib, hostname: "edge-host" };\n`,
      },
      prepare: (root) =>
        writeText(
          path.join(root, "apps/portal", `${libEnv}.ts`),
          `export const env = { hostname: "lib-host", port: 7071, ${mailer("sentinel-lib-pass")} };\n`,
        ),
    });
    expect(server).toContain("edge-host");
    expect(server).toContain("7071");
    expect(server).not.toContain("app-host");
    expect(holdsSentinel(server)).toBe(false);
    expect(lines.filter((line) => line.includes("leaves out the secret-named defaults"))).toEqual([
      'debug: The "edge" build leaves out the secret-named defaults of 1 lib env file: libs/shared/env/env.server.main.ts (mailer.auth.pass). A lib\'s env.server.main.edge.ts says what this profile runs with.',
    ]);
  });

  test("hands one plugin to every server-side bundle, which evaluates a lib env file once", async () => {
    const { app } = await stage();
    const serverEnv = new BuildServerEnv(app, {});
    expect(serverEnv.plugin(environment, [environment])).toBe(serverEnv.plugin(environment, [environment]));
  });
});

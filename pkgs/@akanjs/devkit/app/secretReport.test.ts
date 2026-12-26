import { describe, expect, test } from "bun:test";
import path from "node:path";
import { holdsSentinel, secretEnvSentinels, writeSecretEnvFixture } from "../test/secretEnvFixture";
import { writeText } from "../test/testHelpers";
import { stagedBuilds } from "./applicationBuild.fixture";

const stage = stagedBuilds();
const environment = "main";
const secret = secretEnvSentinels.jwt;
const names =
  "JWT_SECRET, SECURITY__SSO__GOOGLE__CLIENT_SECRET, MAILER__AUTH__PASS, OBJECT_STORAGE__ENDPOINT, DISCORD__TOKENS, DISCORD__WEBHOOK, PUSH_NOTI__FIREBASE__PRIVATE_KEY, MESSAGE__API_SECRET, MESSAGE__SENDER_PASSWORD, POSTGRES_URL";
const withFixture = (root: string) => writeSecretEnvFixture(root, { app: "portal" });
const envOf = (root: string, file: string, content: string) =>
  writeText(path.join(root, "apps/portal/env", file), content);
const variantsOf = (...profiles: string[]) =>
  `{ docker: { variants: { ${profiles.map((profile) => `${profile}: { profile: "${profile}" }`).join(", ")} } } }`;
const said = (lines: string[]) => lines.filter((line) => /The server (reads|also carries)/.test(line));

describe("what a build says of the secrets it leaves out", () => {
  test("names each variable the server reads and how to set them, once the build is whole, and no value", async () => {
    process.env.AKAN_PUBLIC_SERVE_DOMAIN = "akanjs.com";
    const { runner, lines, heard } = await stage({
      options: { secretEnv: "read", environment },
      prepare: withFixture,
    });
    await runner.build();
    expect(heard.at(-1)).toBe("done metadata");
    expect(said(lines)).toEqual([
      `info: The server reads 10 secret values from its process env when it starts, not from this build, and does not start while one is unset: ${names}. Set them where it is deployed; \`akan secret-env portal --env main\` lists them and writes them from the env file.`,
    ]);
    expect(lines.at(-1)).toBe(said(lines)[0]);
    expect(holdsSentinel(lines.join("\n"))).toBe(false);
  });

  test("says one value of one, and which profiles the server carries besides", async () => {
    process.env.AKAN_PUBLIC_SERVE_DOMAIN = "akanjs.com";
    const one =
      'export const env = { hostname: "app.example.test", mailer: { auth: { pass: "sentinel-one-pass" } } };\n';
    const plain = 'export const env = { hostname: "edge-host" };\n';
    const prepare = async (root: string) => {
      await envOf(root, "env.server.ts", 'export { env } from "./env.server.main";\n');
      await envOf(root, "env.server.main.ts", one);
      for (const profile of ["edge", "booth"]) await envOf(root, `env.server.main.${profile}.ts`, plain);
    };
    const built = async (config: string, options: { secretEnv?: "read"; profile?: string }) => {
      const { runner, lines, bundles } = await stage({ config, options: { ...options, environment }, prepare });
      await runner.build();
      return { lines: said(lines), carried: bundles[3]?.define?.["process.env.AKAN_ENV_PROFILES"] };
    };
    const reads =
      "info: The server reads 1 secret value from its process env when it starts, not from this build, and does not start while one is unset: MAILER__AUTH__PASS. Set them where it is deployed; `akan secret-env portal --env main` lists them and writes them from the env file.";
    const carries = (profiles: string) =>
      `info: The server also carries the env ${profiles}: AKAN_ENV_PROFILE=<name> starts it on env/env.server.main.<name>.ts, which reads no secret value.`;

    expect(await built(variantsOf("edge"), { secretEnv: "read" })).toMatchObject({
      lines: [carries("profile edge"), reads],
    });
    expect(await built(variantsOf("edge", "booth"), { secretEnv: "read" })).toMatchObject({
      lines: [carries("profiles edge, booth"), reads],
    });
    expect((await built(variantsOf("edge", "booth"), { secretEnv: "read", profile: "edge" })).lines).toEqual([
      carries("profile booth"),
    ]);
    expect((await built(variantsOf("edge"), {})).lines).toEqual([]);
  });

  test("stops at a file that still holds one, before the build gets a Dockerfile", async () => {
    process.env.AKAN_PUBLIC_SERVE_DOMAIN = "akanjs.com";
    const { app, runner, heard } = await stage({
      options: { secretEnv: "read", environment },
      prepare: withFixture,
      bundle: async ({ outdir = "", splitting }) => {
        if (splitting) await writeText(path.join(outdir, "server.js"), `const pass = ${JSON.stringify(secret)};\n`);
        return {};
      },
    });
    const stop = await runner.build().catch((error: unknown) => String(error));
    expect(stop).toContain("server.js holds the value of ");
    expect(holdsSentinel(String(stop))).toBe(false);
    expect(heard.at(-1)).toBe("done budget");
    expect(await Bun.file(path.join(app.dist.cwdPath, "Dockerfile")).exists()).toBe(false);
  });

  test("looks at the profiles and the secrets before it touches the output folder", async () => {
    process.env.AKAN_PUBLIC_SERVE_DOMAIN = "akanjs.com";
    const { runner, heard } = await stage({
      config: variantsOf("edge"),
      options: { secretEnv: "read", environment },
      prepare: async (root) => {
        await withFixture(root);
        await envOf(root, "env.server.main.edge.ts", 'export const env = { mailer: { auth: { pass: "x-edge" } } };\n');
      },
    });
    await expect(runner.build()).rejects.toThrow("env/env.server.main.edge.ts holds secret-named values");
    expect(heard).toEqual([]);
  });
});

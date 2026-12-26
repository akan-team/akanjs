import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { CommandRisk } from "./CodeAgentCommandLine";
import { CodeCommandJudge } from "./CodeCommandJudge";

const tools =
  "akan babel-node biome changeset drizzle-kit eslint lerna oxfmt oxlint playwright pm2 prettier prisma tsc tsgo tsup vercel vitest wrangler";
const scripts: Record<string, string> = {
  build: "bun build.ts && tsc --noEmit",
  dev: "akan start",
  test: "akan test",
  lint: "bun lint",
  fmt: "wrangler deploy",
  changeset: "changeset",
  "api:report": "bun infra/report.ts",
  akan: "bun cli/build.ts && bun cli/index.ts",
  deploy: "wrangler deploy",
  ship: "bun run deploy",
  far: "tsc --noEmit && npm run ship",
  release: "echo done",
  prerelease: "git push",
  clean: "echo clean",
  postclean: "rm -rf dist",
  py: "python3",
  inline: "node -e 'x'",
  each: "for p in a b; do tsc -p $p; done",
  preset: "NODE_OPTIONS=--require=./x.js tsc",
  loop: "bun run loop",
  dangling: "python3 \\",
  start: "mkdir -p seen && npm start -- --share; akan start",
  check: "akan sync && bun check --no-script && bun check -p tsconfig.json",
  "unit/all": "wrangler deploy",
};
for (let at = 0; at < 30; at += 1) scripts[`wide${at}`] = `bun run wide${at + 1} && bun run wide${at + 1}`;

let root = "";
beforeAll(() => {
  root = mkdtempSync(path.join(tmpdir(), "akan-judge-tools-"));
  mkdirSync(path.join(root, "node_modules", ".bin"), { recursive: true });
  mkdirSync(path.join(root, "apps", "shop"), { recursive: true });
  for (const tool of tools.split(" ")) writeFileSync(path.join(root, "node_modules", ".bin", tool), "");
  writeFileSync(path.join(root, "package.json"), JSON.stringify({ scripts }));
  writeFileSync(
    path.join(root, "apps", "shop", "package.json"),
    JSON.stringify({ scripts: { build: "wrangler deploy", up: "cd ../.. && bun run build" } }),
  );
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

const judge = (line: string) => new CodeCommandJudge(root).judge(line);
const names = (line: string) => judge(line).remember;
const all = (lines: string[], risk: CommandRisk | undefined) =>
  expect(lines.map((line) => ({ line, risk: judge(line).risk }))).toEqual(lines.map((line) => ({ line, risk })));

describe("CodeCommandJudge installed tools", () => {
  test("a type checker, a linter, a formatter and a test runner with their usual options carry no risk", () => {
    all(
      [
        "bunx tsc --noEmit -p tsconfig.json",
        "npx tsc -b --force",
        "tsc --noEmit",
        "bun run tsc --noEmit --pretty false",
        "./node_modules/.bin/tsc --watch",
        "bunx tsgo --noEmit",
        "bunx eslint --ext .ts,.tsx apps --fix --max-warnings 0",
        "npx eslint . --quiet --format json",
        "bunx prettier --check .",
        `prettier --write "apps/**/*.ts"`,
        "bunx oxlint --fix apps",
        "bunx oxfmt --check apps",
        "bunx biome check --write apps",
        "bunx vitest run apps/shop -t 'adds a line'",
        "bunx vitest --run --coverage",
        "bunx playwright test e2e/order.spec.ts --project=chromium --reporter list -g 'opens an order'",
        "bunx changeset",
        "bunx changeset status --since=main",
        "bunx changeset add --empty",
        "bunx wrangler --version",
        "bunx wrangler --help",
        "akan --help",
      ],
      undefined,
    );
  });

  test("an installed tool that is not known is asked about, whatever its arguments look like", () => {
    const lines = [
      "bunx babel-node -e 'x'",
      "bunx tsup --onSuccess 'x'",
      "bunx lerna exec -- ls",
      "bunx lerna publish",
      "bunx pm2 start x.js",
      "bunx wrangler deploy",
      "npx wrangler deploy",
      "bun x wrangler deploy",
      "bun run wrangler deploy",
      "bun wrangler deploy",
      "wrangler deploy",
      "./node_modules/.bin/wrangler deploy",
      "cd apps/shop && bunx wrangler deploy",
      "bunx vercel deploy --prod",
      "bunx prisma migrate reset --force",
      "bunx drizzle-kit push",
      "bunx wrangler deploy --help",
      "bunx pm2 -v",
      "bunx pm2",
    ];
    all(lines, "unknown");
    expect(names("bunx wrangler deploy")).toEqual(["bunx wrangler deploy"]);
  });

  test("a known tool is asked about when an option or a sub-command is not one of its usual ones", () => {
    all(
      [
        "bunx eslint --init",
        "bunx eslint --inspect-config",
        "bunx eslint --plugin x apps",
        "bunx eslint -vc x.js apps",
        "bunx prettier --plugin x --write .",
        "bunx oxlint --fix-dangerously apps",
        "bunx biome migrate --write",
        "bunx playwright install",
        "bunx playwright codegen",
        "bunx playwright test --output=apps",
        "bunx vitest init browser",
        "bunx vitest --run init",
        "bunx vitest --outputFile=x.json",
        "bunx changeset version",
        "bunx changeset tag",
      ],
      "unknown",
    );
    all(["bunx changeset --since=main publish", "bunx biome --write check"], "unread");
  });

  test("a known tool that is led outside the project is asked about", () => {
    all(
      [
        "bunx tsc --outDir /tmp/x",
        "bunx eslint -c /tmp/x.js apps",
        "bunx prettier --config=../x.js .",
        "bunx vitest --config /tmp/x.ts",
        "bunx playwright test -c ~/x.ts",
        'bunx tsc -p "$FILE"',
      ],
      "code",
    );
    all(["cd /tmp && tsc"], "unknown");
  });

  test("changeset publish is asked about every time, like the other publish commands", () => {
    const lines = [
      "bunx changeset publish",
      "npx changeset publish --otp 1",
      "bun run changeset publish",
      "changeset publish",
      "./node_modules/.bin/changeset publish",
    ];
    all(lines, "network");
    for (const line of lines) expect(names(line)).toBeUndefined();
  });
});

describe("CodeCommandJudge package scripts", () => {
  test("a script whose text is ordinary work carries no risk, however it is started", () => {
    all(
      [
        "bun run build",
        "bun run --silent build",
        "npm run build",
        "npm run build --if-present",
        "pnpm build",
        "yarn build",
        "bun run dev",
        "bun dev",
        "npm test",
        "npm test -- lib/a.test.ts",
        "bun run test lib/a.test.ts",
        "bun run changeset status",
        "bun run api:report --check",
        "bun run akan verify shop",
        "bun run lint",
        "bun run check",
        "bun lint apps/shop",
        "bun fmt --no-script apps/shop",
        "cd apps/shop && bun run up",
      ],
      undefined,
    );
    expect(names("bun run build --watch")).toEqual(["bun run build"]);
    expect(names("npm test")).toEqual(["npm test"]);
  });

  test("a script is asked about for what its text does, also through another script", () => {
    all(
      [
        "bun run deploy",
        "bun deploy",
        "npm run deploy",
        "yarn deploy",
        "pnpm run deploy",
        "bun run ship",
        "npm run far",
        "bun run unit/all",
        "bun fmt",
        "bun fmt -- --no-script",
        "cd apps/shop && bun run build",
        "bun run loop",
      ],
      "unknown",
    );
    all(["bun run inline"], "code");
    all(["bun run each", "bun run preset"], "unread");
  });

  test("the scripts that run before and after it count too", () => {
    all(["bun run release", "npm run release"], "network");
    all(["bun run clean", "npm run clean"], "loss");
  });

  test("what the line hands to a script is judged where the script puts it", () => {
    all(["bun run py -c 'x'", "bun run py -- -c 'x'", "npm run py -- -c 'x'"], "code");
    all(["bun run py x.py", "bun run build --strict"], undefined);
    all(["bun run dev --share", "npm run dev -- --share", "npm start"], "network");
    all(["bun run build --outDir /tmp/x", "bun run build $OPTION"], "code");
    all(
      ["bun run dangling -c 'x'", "npm run build --prefix=x", "npm run build -w shop", "npm test --script-shell=x"],
      "unread",
    );
    all(["bun run akan code --no-ask 'do it'"], "code");
  });

  test("an answer never outlives the text it was given for", () => {
    for (const line of ["bun run deploy", "bun run inline", "npm run ship"]) expect(names(line)).toBeUndefined();
    const file = path.join(root, "apps", "shop", "package.json");
    const kept = new CodeCommandJudge(root);
    writeFileSync(file, JSON.stringify({ scripts: { check: "tsc" } }));
    expect(kept.judge("cd apps/shop && bun run check").remember).toEqual(["cd", "bun run check"]);
    writeFileSync(file, JSON.stringify({ scripts: { check: "wrangler deploy" } }));
    expect(kept.judge("cd apps/shop && bun run check")).toEqual({ risk: "unknown" });
  });

  test("scripts that start each other over and over are given up on at once", () => {
    const started = performance.now();
    expect(judge("bun run wide0")).toEqual({ risk: "unread" });
    expect(performance.now() - started).toBeLessThan(1_000);
  });
});

import { describe, expect, test } from "bun:test";
import {
  type CommandContext,
  getArgMetas,
  getOptionValue,
  getTargetCommandNames,
  getTargetMetas,
  handleOption,
} from "@akanjs/devkit/command";
import { spellFlagValues } from "@akanjs/devkit/command/flagWords";
import { Command } from "commander";
import { commandModules } from "./commandModules";

const metas = new Map(
  (await Promise.all(Object.values(commandModules).map(async (load) => await load()))).flatMap((command) =>
    getTargetMetas(command).flatMap((target) =>
      getTargetCommandNames(target).map((name) => [name, getArgMetas(command, target.key)[1]] as const),
    ),
  ),
);

const read = async (line: string) => {
  const [name = "", ...words] = line.split(" ");
  const optionMetas = metas.get(name) ?? [];
  const command = new Command(name).argument("[words...]").exitOverride();
  for (const argMeta of optionMetas) handleOption(command, argMeta);
  command.option("-v, --verbose [boolean]");
  command.parse(spellFlagValues(command, words), { from: "user" });
  const given: { [name: string]: unknown } = command.opts();
  const context: CommandContext = { values: {} };
  const options = await Promise.all(
    optionMetas
      .filter((argMeta) => given[argMeta.name] !== undefined && argMeta.argsOption.type !== "string")
      .map(async (argMeta) => [argMeta.name, await getOptionValue(argMeta, given, context)] as const),
  );
  return { args: command.args, ...Object.fromEntries(options) };
};

//* Every form of a boolean or number option the docs, READMEs, guidelines, skills, templates, package.json scripts and
//* CI files write.
const documented: { [line: string]: { args: string[]; [option: string]: unknown } } = {
  "agent install --check": { args: ["install"], check: true },
  "agent install all --force": { args: ["install", "all"], force: true },
  "build myapp --check-budget": { args: ["myapp"], checkBudget: true },
  "build myapp --write true --fast false --quiet false": { args: ["myapp"], write: true, fast: false, quiet: false },
  "build-desktop myapp --installer true --env main --sign true --notarize true": {
    args: ["myapp"],
    installer: true,
    sign: true,
    notarize: true,
  },
  "code --compact-at 60": { args: [], compactAt: 60 },
  "code --json true": { args: [], json: true },
  "code --profile office --rpc true": { args: [], rpc: true },
  "code --thinking true": { args: [], thinking: true },
  "code -i": { args: [], interactive: true },
  "create-application blog --start true": { args: ["blog"], start: true },
  "create-crud-page shop shop:product --single": { args: ["shop", "shop:product"], single: true },
  "create-module UserProfile --page true": { args: ["UserProfile"], page: true },
  "create-module story shop --page": { args: ["story", "shop"], page: true },
  "create-service cleanup --endpoint false": { args: ["cleanup"], endpoint: false },
  "create-workspace . --app shop --dir app --sample false": { args: ["."], sample: false },
  "create-workspace acme --app shop --dir projects --init false": { args: ["acme"], init: false },
  "create-workspace acme --app shop --libs true": { args: ["acme"], libs: true },
  "create-workspace acme --app shop --agent-install=false": { args: ["acme"], agentInstall: false },
  "deploy-akan --registry npm --test false --prerelease rc": { args: [], test: false },
  "doctor --format json --strict true": { args: [], strict: true },
  "doctor --strict --format json": { args: [], strict: true },
  "doctor --ios": { args: [], ios: true },
  "lint myapp --fix false": { args: ["myapp"], fix: false },
  "lint myapp --max-diagnostics 0": { args: ["myapp"], maxDiagnostics: 0 },
  "lint-all --fix=false": { args: [], fix: false },
  "logs myapp --endpoint mutation:* --replay 200": { args: ["myapp"], replay: 200 },
  "logs myapp --since 5m --follow false --json": { args: ["myapp"], follow: false, json: true },
  "mcp-install all --mode apply --force": { args: ["all"], force: true },
  "pack-update myapp --platform desktop --env main --sign true": { args: ["myapp"], sign: true },
  "preview myapp --changed --csr": { args: ["myapp"], changed: true, csr: true },
  "preview myapp /admin --desktop --format json": { args: ["myapp", "/admin"], desktop: true },
  "publish-update myapp --env main --sign true --notarize true --upload s3://releases/myapp": {
    args: ["myapp"],
    sign: true,
    notarize: true,
  },
  "release-ios myapp --target default --ad-hoc true": { args: ["myapp"], adHoc: true },
  "repair lint --reformat": { args: ["lint"], reformat: true },
  "smoke-registry --test=true --tag=rc --registry=http://127.0.0.1:4873": { args: [], test: true },
  "start a b --plain --dbup false --write true": { args: ["a", "b"], plain: true, dbup: false, write: true },
  "start all --kill true --plain true": { args: ["all"], kill: true, plain: true },
  "start myapp --open": { args: ["myapp"], open: true },
  "start myapp --share true": { args: ["myapp"], share: true },
  "start myapp,admin --concurrency 2": { args: ["myapp,admin"], concurrency: 2 },
  "start-desktop myapp --target kiosk --release true --env debug": { args: ["myapp"], release: true },
  "studio myapp --open": { args: ["myapp"], open: true },
  "test myapp --parallel 4 --junit local/junit.xml": { args: ["myapp"], parallel: 4 },
  "test myapp --write false": { args: ["myapp"], write: false },
  "test util --coverage": { args: ["util"], coverage: true },
  "tunnel --list": { args: [], list: true },
  "tunnel myapp --port 8080": { args: ["myapp"], port: 8080 },
  "typecheck myapp --clean true --incremental false": { args: ["myapp"], clean: true, incremental: false },
  "typecheck myapp --tests false": { args: ["myapp"], tests: false },
  "verify --lint-only": { args: [], lintOnly: true },
  "verify --max 0": { args: [], max: 0 },
  "workflow apply .akan/workflows/plans/topping.json --dry-run true": {
    args: ["apply", ".akan/workflows/plans/topping.json"],
    dryRun: true,
  },
};

describe("a documented command line", () => {
  test.each(Object.entries(documented))("akan %s", async (line, expected) => {
    expect(await read(line)).toEqual(expected);
  });
});

describe("a flag before the target", () => {
  test.each([
    ["lint --fix shop", { args: ["shop"], fix: true }],
    ["start --open shop blog", { args: ["shop", "blog"], open: true }],
    ["verify --lint-only shop", { args: ["shop"], lintOnly: true }],
    ["agent install --force claude", { args: ["install", "claude"], force: true }],
    ["build -v shop", { args: ["shop"] }],
  ])("akan %s", async (line, expected) => {
    expect(await read(line)).toEqual(expected);
  });
});

import { asked, bySub, type CommandRule, each, ofProject, type SubRule } from "./CodeCommandRules";

/** An option that is not listed can load code, write or send, so a known tool with one is asked about too. */
const withOptions = (options: string): SubRule => {
  const usual = new Set(["--", ...options.split(" ")]);
  return (call, name) => {
    const judged = ofProject(name, call);
    if (judged.risk) return judged;
    const known = ({ text }: { text: string }) => !text.startsWith("-") || usual.has(text.split("=", 1)[0] ?? "");
    return call.args.every(known) ? judged : asked("unknown");
  };
};

const tool =
  (options: string): CommandRule =>
  (call) =>
    withOptions(options)(call, call.program);

const askedSub: SubRule = () => asked("unknown");

/** tsc has no option that runs code or sends anything, and `--clean` deletes only what it built. */
const typeChecker: CommandRule = (call) => ofProject(call.program, call);

const vitestOptions = tool(
  "--run --watch -w --config -c --root -r --dir --reporter --coverage --no-coverage --testNamePattern -t --update -u --bail --retry --testTimeout --hookTimeout --passWithNoTests --silent --project --shard --changed --environment --globals --maxWorkers --no-file-parallelism --typecheck",
);
const vitest: CommandRule = (call) => {
  const [first] = call.args;
  const plain = !first || /^-|[./]|^(?:run|watch|related)$/.test(first.text);
  // `init` installs packages, and vitest finds it behind options as well.
  return plain && !call.args.some(({ text }) => text === "init") ? vitestOptions(call) : asked("unknown");
};

const playwright = bySub(
  {
    //? `--output` is not listed: Playwright empties that folder before a run.
    test: withOptions(
      "--config -c --project --grep -g --grep-invert -G --reporter --workers -j --retries --max-failures -x --list --trace --timeout --global-timeout --shard --update-snapshots -u --repeat-each --forbid-only --fully-parallel --last-failed --only-changed --pass-with-no-tests --quiet --no-deps --headed",
    ),
  },
  askedSub,
);

const changesetSubs = bySub(
  { status: withOptions("--since --verbose"), add: withOptions("--empty --since --message -m") },
  askedSub,
);

/** What an installed tool may do unasked. One that is not here is asked about: nothing in its name says what it does. */
export const codeToolRules = new Map<string, CommandRule>(
  Object.entries({
    ...each("tsc tsgo", typeChecker),
    eslint: tool(
      "--fix --fix-dry-run --quiet --max-warnings --ext --config -c --format -f --cache --ignore-pattern --no-ignore --no-error-on-unmatched-pattern --no-warn-ignored --report-unused-disable-directives --color --no-color",
    ),
    prettier: tool(
      "--check -c --write -w --list-different -l --config --no-config --ignore-path --ignore-unknown -u --log-level --cache --no-error-on-unmatched-pattern --no-color",
    ),
    oxlint: tool(
      "--fix --quiet --deny-warnings --max-warnings --config -c --format -f --type-aware --tsconfig --allow -A --warn -W --deny -D --ignore-pattern --no-error-on-unmatched-pattern --threads",
    ),
    oxfmt: tool("--check --write --list-different --config -c --ignore-path --no-error-on-unmatched-pattern --threads"),
    biome: bySub(
      each(
        "check lint format ci",
        withOptions(
          "--write --fix --changed --staged --since --reporter --max-diagnostics --diagnostic-level --error-on-warnings --no-errors-on-unmatched --files-ignore-unknown --config-path --colors",
        ),
      ),
      askedSub,
    ),
    vitest,
    playwright,
    changeset: (call) => (call.args.length ? changesetSubs(call) : { name: call.program }),
  } satisfies Record<string, CommandRule>),
);

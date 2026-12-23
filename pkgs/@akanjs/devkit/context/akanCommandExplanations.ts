const explanations: Record<string, string> = {
  context: "`akan context` prints agent-readable workspace, app, module, and abstract metadata.",
  "create-module": "`akan create-module <name> --app <app>` scaffolds a database-backed domain module.",
  "create-scalar": "`akan create-scalar <name> --app <app>` scaffolds a reusable scalar value module.",
  "create-service":
    "`akan create-service <name> --app <app>` scaffolds a non-database service module; `--endpoint false` writes only its service and abstract.",
  "create-view": "`akan create-view --app <app> --module <module>` creates a module View component.",
  "create-unit": "`akan create-unit --app <app> --module <module>` creates a module Unit component.",
  "create-template": "`akan create-template --app <app> --module <module>` creates a module Template component.",
  "create-ui":
    "`akan create-ui --app <app-or-lib> --module <module> --surface <view|unit|template> --format json` creates one UI surface and returns a primitive write report.",
  "add-field":
    "`akan add-field --app <app-or-lib> --module <module> --field <field> --type <String|Boolean|Date|Int|Float|scalar> --format json` updates source constant/dictionary files. Use Int or Float for numeric fields, not Number.",
  "add-enum-field":
    "`akan add-enum-field --app <app-or-lib> --module <module> --field <field> --values a,b --format json` adds an enum field to source constant/dictionary files without editing generated files.",
  verify:
    "`akan verify [<app-or-lib-or-pkg>]` syncs, lints, typechecks and fast-builds what git reports as changed and checks that each app's server can start, in one run, printing one line per problem; run it instead of lint, typecheck and build in turn.",
  sync: "`akan sync <app-or-lib>` refreshes generated Akan files from source conventions.",
  lint: "`akan lint <app-or-lib-or-pkg>` formats with `bun fmt` and lints with `bun lint` after preparing generated files.",
  typecheck:
    "`akan typecheck <app-or-lib>` typechecks an app or a library after preparing generated files, its tests and specs included (`--tests false` to leave them out; a build does).",
  test: "`akan test <app-or-lib-or-pkg>` prepares the target and runs its tests.",
  build: "`akan build <app-name>` creates a production build after preparing generated files.",
  doctor:
    "`akan doctor --strict --format json` reports agent-readable workspace convention diagnostics and validation hints.",
  "guideline show": "`akan guideline show <name>` prints an Akan guideline instruction.",
  workflow:
    "`akan workflow list|explain|plan|apply|validate|report` lists, plans, applies, validates, and reports agent-readable Akan workflows.",
  "workflow list": "`akan workflow list` lists parseable read-only workflow specs.",
  "workflow explain": "`akan workflow explain <workflow>` explains inputs, optional surfaces, steps, and validation.",
  "workflow plan":
    "`akan workflow plan <workflow> ... --out .akan/workflows/plans/<name>.json --format json` returns a read-only plan and can store a local plan artifact.",
  "workflow apply":
    "`akan workflow apply [--dry-run] <plan-path> --format json` reads an approved plan artifact and returns a workflow apply report.",
  "workflow validate":
    "`akan workflow validate <run-id-or-plan> --format json` runs validation commands from a plan or apply report and stores a structured run report.",
  "workflow report":
    "`akan workflow report <run-id> --format json` reads .akan/workflows/runs/<run-id>.json and prints the stored report.",
  repair:
    "`akan repair generated|format|imports|dictionary|module-shape --format json` runs narrow safe repairs or returns repair-oriented next actions.",
  "repair generated": "`akan repair generated --app <app-or-lib> --format json` refreshes generated Akan files.",
  "repair format": "`akan repair format --target <app-or-lib-or-pkg> --format json` runs the lint/format repair path.",
  "repair imports":
    "`akan repair imports --target <app-or-lib-or-pkg> --format json` runs the import organization repair path.",
  "repair dictionary":
    "`akan repair dictionary --app <app-or-lib> --module <module> --format json` reports dictionary label repair candidates.",
  "repair module-shape":
    "`akan repair module-shape --app <app-or-lib> --module <module> --format json` reports missing module source files and source-safe next actions.",
  agent: "`akan agent install <target>` writes editor-specific agent rules with overwrite protection.",
  mcp: "`akan mcp --mode readonly|plan|apply` starts the Akan MCP server over stdio with an explicit permission mode.",
  "mcp-call":
    '`akan mcp-call <tool> --mode plan --args \'{"workflow":"add-field","inputs":{"app":"demo"}}\'` calls one MCP tool through the same runner path for debugging.',
  "mcp-install":
    "`akan mcp-install [cursor|claude|codex|all] --mode readonly|plan|apply` installs the Akan MCP server config for Cursor (.cursor/mcp.json), Claude Code (.mcp.json), and Codex (.codex/config.toml). Defaults to all targets.",
};

export const explainAkanCommand = (command: string) =>
  explanations[command] ?? `No detailed explanation is available for ${command}. Run \`akan --help\` for command help.`;

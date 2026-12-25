# Workflow

- Source: /references/cli/workflow
- Mirror: /llms/pages/references/cli/workflow.md
- Section: references
- Category: CLI Reference
- Priority: P0

## Headings

- Workflow CLI (#workflow-cli)
- Plan, Apply, Validate (#plan-apply-loop)
- Workflow Catalogue (#workflow-catalogue)

## Content

Workflow

plan and apply mode

apply mode

CLI only

Needs:

Workflow CLI

Adding one field to a module touches five files, and most of that work is mechanical. By hand, the decisions that matter — the name, the type, the default — get lost among dictionary labels and generated barrel files, and no two modules end up quite alike.

A workflow gives that change a name: you plan it, read the plan, apply it, and validate the result. When validation fails, `akan repair` runs the one command that clears that failure.

Words Used on This Page

Term

- workflow: A named recipe for a change that always touches the same files in the same order.

- plan file: The JSON `plan --out` writes: the steps, the files it expects to change, and the checks to run.

- run artifact: What an apply, a validate or a repair leaves in `.akan/workflows/runs/<runId>.json`.

- runId: The run artifact's file name, such as `apply-20260921103000-a1b2c3`.

- akan repair: A narrow fix for one known kind of failure, picked by `<kind>`.

**Reach for a workflow before a direct edit.** When a workflow or a repair can make the change, use it instead of editing source by hand.

Plan, Apply, Validate

The steps form one chain, and each hands the next a file path rather than a name. That makes the plan a document you review before anything is written, and the run artifact a record of what happened.

Workflow chain

Plan

Apply

Validate

Repair

plan JSON

on failure

1. Plan

Checks your inputs against the target's source and writes the plan JSON: the steps, the files it expects to change, and the checks to run. It reads source but never writes it, and exits 1 when the plan has an error.

2. Apply

Takes the plan file, not a workflow name, and writes the source changes. A plan with an error, such as a missing input, applies nothing, and its dry run lists no changes. A failed apply or dry run exits 1.

3. Validate

Runs the checks the plan asked for — `sync`, `lint`, `typecheck` or `build` — and sorts each failure by cause. It exits 1 when the status is `failed`, but 0 when every failure left is a known baseline blocker (`passed-with-baseline-blockers`).

4. Repair

The remedy for that cause. `generated` re-syncs, `format` and `imports` re-lint, and the two report-only kinds name the command that fixes the module.

How Validate Sorts a Failure

Cause

- source-change: `sync`, `lint` or `typecheck` failed on the source; fix it or run a repair.

- workspace-config: A workspace configuration, such as the lint or format config, failed to load.

- environment: The command could not run at all, such as `command not found` (exit code 127).

- unknown: Anything else, including a failed `build`; read the command output in the report.

**Known failures are marked.** A config or environment failure seen on an earlier run is flagged as a known baseline blocker, unrelated to your change.

**Doctor findings ride along.** The report adds `akan doctor --strict` findings, split into what your change touched and what was already there. The CLI shows the second group only as counts per code.

Over MCP

`akan mcp` serves the same steps as tools. Plan mode reads and plans; apply mode can also write.

Command

MCP tool · mode

- akan workflow list: `list_workflows` · plan and apply mode

- akan workflow explain: `explain_workflow` · plan and apply mode

- akan workflow plan: `plan_workflow` · plan and apply mode

- akan workflow apply: `apply_workflow` · apply mode

- akan workflow validate: `run_validation` · apply mode

- akan repair generated: `repair_generated` · apply mode

- akan repair imports: `repair_imports` · apply mode

- akan repair module-shape: `repair_module_shape` · apply mode

- akan workflow report, akan repair format, akan repair lint, akan repair dictionary: CLI only

**plan_workflow always stores its plan.** Without `out` it writes to `.akan/workflows/plans/` under a name built from the workflow and its inputs, such as `add-field-koyo-icecreamorder-topping.json`. It returns that `planPath` for `apply_workflow`.

Workflow Catalogue

Eight workflows ship with the CLI. `akan workflow list` prints each with when to use it, and `akan workflow explain <name>` adds its inputs, steps and validation commands.

With `--format json`, explain also carries the predicted changes and the completion criteria.

- create-module: A new database-backed domain module, from the constant through the store and UI. Needs: `--app` `--module`

- create-scalar: A reusable value module with no database ownership, such as a value object or shared scalar. Needs: `--app` `--scalar`

- create-ui: One conventional UI file for an existing module. Needs: `--app` `--module` `--surface`

- add-field: A field on the constant and the dictionary, with the Template form flagged for review. Needs: `--app` `--module` `--field` `--type`

- add-enum-field: A closed-value field: the enum class, its labels and options, and the field itself. Needs: `--app` `--module` `--field` `--values`

- add-mutation: The whole write path: chain method, service, guarded mutation, one-line store action, dictionary, test stubs. Needs: `--app` `--module` `--mutation` `--guard`

- create-interaction: A `webkit/use<X>.tsx` hook over a pure `common/<x>.ts` class, with the class's test. Needs: `--app` `--interaction`

- add-slice: A service query and an `init` slice guarded by `None`; it only recommends the page load and Zone. Needs: `--app` `--module` `--slice`

- rename-key: Renames a slice or Filter query key with every name derived from it and its dictionary entry, in the app and every lib. Needs: `--app` `--module` `--slice` | `--query` `--to`

**create-ui plans five surfaces and applies three.** `--surface` accepts `view`, `unit`, `template`, `zone` and `util`; apply builds only the first three.

**Numbers are Int or Float.** A plan with `--type Number` carries an error, and a plan with an error applies nothing.

**A scalar or model type is imported.** `--type Address` names a scalar or model of the target by its class name, and apply imports it into the constant, as it imports `Int` or `ID` from `akanjs/base`. A plan with a type it cannot find, and the constant does not import, carries an error.

**Defaults follow the type.** `--default` is converted to match `--type`, and an enum default must be one of `--values`.

**add-field can also reach the form and the Light model.** `--surfaces template` writes the field into a simple Template form and `--include-in-light` adds it to the Light model. Through `plan_workflow` they are `surfaces: ["template"]` and `includeInLight: true`.

What Validate Runs

Each workflow fixes the commands `validate` runs against its `--app`.

- Create

  - create-module

  - create-scalar

  - create-ui

  - create-interaction

- Add to a module

  - add-field

  - add-enum-field

  - add-mutation

  - add-slice

- Rename

  - rename-key

Run by validate

Not run

Related Pages

Primitive Commands

The commands a workflow applies through. You can also run them directly.

Serves workflows and repairs to an agent as MCP tools.

`akan workflow <action> [workflow] [--format <markdown|json>] [--out <path>] [--dry-run <boolean>] [--app <name>] [--module <name>] [--field <name>] [--type <type>] [--values <a,b,c>] [--default <value>] [--scalar <name>] [--surface <name>] [--mutation <name>] [--slice <name>] [--query <name>] [--to <name>]`

List, explain, plan, apply, or validate a workflow, or print an earlier run's report. `plan` and `explain` never write source. Only `apply` does, and only from a plan file.

- action (String, list | explain | plan | apply | validate | report, required): What to do. Left out, it is asked for at a prompt.

- workflow (String): Needed by every action but `list`. What it names depends on the action; see Notes.

- --format (String, default markdown, markdown | json · -o): `markdown` is for a person; `json` is the report an MCP client receives, alone on stdout, logs on stderr.

- --out (String, -w): `plan` only. Writes the plan JSON here; without it the plan is only printed and cannot be applied.

- --dry-run (Boolean, default false, -r): `apply` only. Reports the predicted apply without writing source; the run is still recorded.

- --app (String, -a): Plan input: the target app or library. Every workflow requires it.

- --module (String, -m): Plan input: a new module for `create-module`, else an existing database module, never a service or scalar one.

- --field (String, -f): Plan input for `add-field` and `add-enum-field`: the field name.

- --type (String, -t): Plan input for `add-field`: a field type or scalar name. Use `Int` or `Float`, never `Number`.

- --values (String, -l): Plan input for `add-enum-field`, or `add-field` with `--type enum`: comma-separated enum values.

- --default (String, -d): Plan input: the field default, converted by type. An enum default must be one of the values.

- --surfaces (String, template | unit | view · -s): Plan input for `add-field`: comma-separated UI surfaces. `template` is applied, the others reviewed.

- --include-in-light (Boolean, -p): Plan input for `add-field`: also add the field to the Light model lists and cards read.

- --optional (Boolean, -O): Plan input for `add-field` and `add-enum-field`: write `.optional()` on the field, so a document may leave it unset.

- --scalar (String, -c): Plan input for `create-scalar`: the scalar name.

- --surface (String, view | unit | template | zone | util · -u): Plan input for `create-ui`: the UI file to create. `zone` and `util` plan but do not apply.

- --mutation (String, -n): Plan input for `add-mutation`: the mutation or action name.

- --guard (String, -g): Required by `add-mutation`: comma-separated guard classes the target can reach. `None` is refused.

- --with (String, -b): `add-mutation`: `<serviceRef>.<method>` writes run inside the mutation's `this.transaction()`.

- --after (String, -e): `add-mutation`: `<serviceRef>.<method>` side effects run in `this.afterCommit()`.

- --interaction (String, -k): Plan input for `create-interaction`: a camelCase name, such as `boardKeys`.

- --slice (String, -i): Plan input for `add-slice`: the slice or query name. For `rename-key`, the slice key to rename.

- --query (String, -q): Plan input for `rename-key`: the Filter query key to rename, instead of `--slice`.

- --to (String, -x): Plan input for `rename-key`: the new camelCase key.

- explain · plan: `workflow` is a name from `akan workflow list`.

- apply: `workflow` is the `--out` path, not a name; the run lands in `.akan/workflows/runs/<runId>.json`.

- validate: `workflow` is a plan path, a run artifact path, or a runId, and validation is recorded as a run too.

- report: `workflow` is a runId whose report is printed again, whether apply, dry run, validate or repair.

`akan repair <kind> [--format <markdown|json>] [--app <name>] [--module <name>] [--target <name>] [--reformat]`

Run one narrow repair and print a structured report. Each kind is a known remedy for a known problem. `dictionary` and `module-shape` change nothing: they read `akan doctor --strict`, keep your module's findings, and name the command that fixes them.

- kind (String, generated | format | imports | lint | dictionary | module-shape, required): Which repair to run. What each one does is in Notes.

- --format (String, default markdown, markdown | json · -o): Output format. `json` is what an MCP client receives.

- --app (String, -a): Target app or library. Required by `generated`, `dictionary` and `module-shape`.

- --module (String, -m): Target module. Required by `dictionary` and `module-shape`.

- --target (String, -t): Target app, library or package. Required by `format` and `imports`.

- --reformat (Boolean, default false, -r): With `lint`: also format the whole workspace once with `bun fmt`.

- generated: Runs `akan sync <app>`.

- format · imports: Both run `akan lint <target>`; the kind only labels what the report is about.

- lint: Moves a workspace that ran Biome onto `bun lint` and `bun fmt`, and lists what it left for you. It formats nothing unless `--reformat` is given.

- lint, on any workspace: Also mends the commit hook, and a devcontainer whose extensions and settings no editor reads.

- dictionary: Report only: finds missing dictionary labels and points at `akan add-field`.

- module-shape: Report only: names the files a module lacks and points at `akan guideline show moduleOverview`.

- afterwards: Every repair is recorded as a run and names the command to run next.

- over MCP: Apply mode serves `repair_generated`, `repair_imports`, `repair_module_shape`; others are CLI-only.

## Code Examples

### workflow

```bash
akan workflow list
akan workflow explain add-field
akan workflow plan add-field --app koyo --module icecreamOrder --field topping --type String --out .akan/workflows/plans/topping.json
akan workflow apply .akan/workflows/plans/topping.json --dry-run true
akan workflow apply .akan/workflows/plans/topping.json
akan workflow validate .akan/workflows/runs/apply-20260921103000-a1b2c3.json
akan workflow report apply-20260921103000-a1b2c3
```

### repair

```bash
akan repair generated --app koyo
akan repair format --target koyo
akan repair imports --target koyo
akan repair lint
akan repair module-shape --app koyo --module icecreamOrder
akan repair dictionary --app koyo --module icecreamOrder --format json
```

## Agent Notes

- Prefer the linked source docs for human-facing UI details and this Markdown mirror for agent context.
- Use commands from the workspace root unless a page explicitly says otherwise.


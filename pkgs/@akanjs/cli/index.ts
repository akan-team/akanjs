#!/usr/bin/env bun

import path from "node:path";
import { CliHandOver } from "./cliHandOver";

// The commands are imported behind the question, so a CLI that hands over never loads its own.
const call = { cliDir: path.dirname(Bun.main), argv: process.argv, workspaceRoot: process.cwd(), env: process.env };
// Awaited, not voided: on Windows Bun exits during a missing file's `Bun.file` read unless an entry await is pending.
if (!(await CliHandOver.run(call))) await (await import("./runCli")).runCli();

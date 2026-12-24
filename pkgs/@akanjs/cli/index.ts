#!/usr/bin/env bun

import { runCommands } from "@akanjs/devkit/command";
import { BunVersionGuard } from "./bunVersionGuard";
import { CommandManifest } from "./commandManifest";
import { type CommandModuleId, commandModuleIds, commandModules } from "./commandModules";
import { engines } from "./package.json";

const bunRefusal = BunVersionGuard.refusal(Bun.version, engines.bun);
if (bunRefusal) {
  console.error(bunRefusal);
  process.exit(1);
}
const bunUntested = BunVersionGuard.untested(Bun.version);
if (bunUntested) console.warn(bunUntested);

//? Only `build.ts` reads it; a nested `bun run akan` that inherited it would rebuild the `dist/` this process runs from.
delete process.env.AKAN_CLI_FORCE_BUILD;

// Only the module that owns `argv[2]` is imported: every command module carries its own heavy stack.
const ids: CommandModuleId[] = CommandManifest.resolve(await CommandManifest.read(), process.argv) ?? commandModuleIds;
const commands = await Promise.all(ids.map(async (id) => await commandModules[id]()));

// Awaited, not voided: on Windows Bun exits during a missing file's `Bun.file` read unless an entry await is pending.
await runCommands(...commands);

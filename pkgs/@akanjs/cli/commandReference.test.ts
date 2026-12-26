import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { type ArgMeta, getTargetCommandNames, getTargetMetas, type InternalArgMeta } from "@akanjs/devkit/command";
import { commandModuleIds, commandModules } from "./commandModules";
import gaps from "./commandReferenceGaps.json";

const pagesDir = path.resolve(import.meta.dir, "../../../apps/akan/page/(docs)/references/cli");
const itemStart = /^\s*name: "([a-z][\w-]*)",\n\s*signature:/gm;
const listEnd = "\n    ];";

const readReference = () => {
  const items = new Map<string, string>();
  for (const page of readdirSync(pagesDir)) {
    const text = readFileSync(path.join(pagesDir, page), "utf8");
    const starts = [...text.matchAll(itemStart)];
    for (const [idx, start] of starts.entries())
      items.set(start[1] ?? "", text.slice(start.index, starts[idx + 1]?.index ?? text.indexOf(listEnd, start.index)));
  }
  return items;
};

const flagsOf = (args: (ArgMeta | InternalArgMeta)[]) =>
  args.flatMap((arg) =>
    arg.type === "Option" ? [arg.name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)] : [],
  );

const readCommands = async () => {
  const targets = await Promise.all(
    commandModuleIds.map(async (id) =>
      getTargetMetas(await commandModules[id]()).filter((t) => !t.targetOption.devOnly),
    ),
  );
  return targets.flat().map((target) => ({ names: getTargetCommandNames(target), flags: flagsOf(target.args) }));
};

//? `missing` only shrinks: document an option instead of adding it here. `pending` holds what a change that is not
//? merged yet documents, so either state of the page passes until that change is in and its entries are deleted.
describe("the command reference of the docs", () => {
  test("names every command and every option, but for the ones listed as missing", async () => {
    const reference = readReference();
    const missing: string[] = [];
    for (const { names, flags } of await readCommands()) {
      const text = names.map((name) => reference.get(name)).find((item) => item !== undefined);
      if (text === undefined) missing.push(`akan ${names[0]}`);
      else
        for (const flag of flags)
          if (!new RegExp(`--(?:no-)?${flag}(?![\\w-])`).test(text)) missing.push(`akan ${names[0]} --${flag}`);
    }
    const pending = new Set(gaps.pending);
    expect(missing.filter((entry) => !pending.has(entry)).toSorted()).toEqual(gaps.missing.toSorted());
  });

  test("has no entry for a command that is gone, and the list none for an option that is", async () => {
    const commands = await readCommands();
    const names = new Set(commands.flatMap((command) => command.names));
    expect([...readReference().keys()].filter((name) => !names.has(name))).toEqual([]);
    const known = new Set(
      commands.flatMap(({ names: [name], flags }) => [
        `akan ${name}`,
        ...flags.map((flag) => `akan ${name} --${flag}`),
      ]),
    );
    expect([...gaps.missing, ...gaps.pending].filter((entry) => !known.has(entry))).toEqual([]);
  });
});

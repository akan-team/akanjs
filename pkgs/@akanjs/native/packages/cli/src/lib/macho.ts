// Mach-O files, which the build reads and changes in place (mach-o/loader.h).

import { closeSync, openSync, readSync, writeSync } from "node:fs";
import { CliError } from "./log.ts";

const MAGIC_64 = 0xfeedfacf;
const HEADER = 32;
const LOAD_DYLIB = 0xc;
const SEGMENT_64 = 0x19;
const SEGMENT_SIZE = 72;
const SECTION_SIZE = 80;

interface Command {
  kind: number;
  at: number;
  size: number;
}

/** A load command for a library, as the linker writes it for `-l`. */
function loadDylib(library: string): Buffer {
  const name = Buffer.from(`${library}\0`);
  const command = Buffer.alloc(Math.ceil((24 + name.length) / 8) * 8);
  for (const [i, value] of [LOAD_DYLIB, command.length, 24, 2, 0x10000, 0x10000].entries())
    command.writeUInt32LE(value, i * 4);
  name.copy(command, 24);
  return command;
}

/** Where the first section's bytes start: the load commands can grow up to there. */
function firstSection(head: Buffer, commands: Command[]): number {
  let first = Number.POSITIVE_INFINITY;
  for (const { kind, at } of commands) {
    if (kind !== SEGMENT_64) continue;
    for (let i = 0; i < head.readUInt32LE(at + 64); i++) {
      const offset = head.readUInt32LE(at + SEGMENT_SIZE + i * SECTION_SIZE + 48);
      if (offset) first = Math.min(first, offset);
    }
  }
  return first;
}

/**
 * Makes a program for one CPU load `library` as it starts. It is to be signed again after this.
 *
 * The App Sandbox needs it: macOS allows a sandboxed app the services of the frameworks its program loads as it starts
 * (/System/Library/Sandbox/Profiles/frameworks.sb). Bun's program loads no AppKit, and the native library, which does,
 * is opened later, so the app had no window server and ended at its first call.
 */
export function linkLibrary(file: string, library: string): void {
  const fd = openSync(file, "r+");
  try {
    const head = Buffer.alloc(64 * 1024);
    readSync(fd, head, 0, head.length, 0);
    if (head.readUInt32LE(0) !== MAGIC_64) throw new CliError(`${file} is not a Mach-O file for one 64-bit CPU`);
    const [count, size] = [head.readUInt32LE(16), head.readUInt32LE(20)];
    const commands: Command[] = [];
    for (let at = HEADER; commands.length < count;) {
      const command = { kind: head.readUInt32LE(at), at, size: head.readUInt32LE(at + 4) };
      commands.push(command);
      at += command.size;
    }
    const added = loadDylib(library);
    const end = HEADER + size;
    if (end + added.length > firstSection(head, commands))
      throw new CliError(`${file} has no room to load ${library} as it starts`);
    const last = commands.findLast(({ kind }) => kind === LOAD_DYLIB);
    const at = last ? last.at + last.size : end;
    const grown = Buffer.concat([head.subarray(0, at), added, head.subarray(at, end)]);
    grown.writeUInt32LE(count + 1, 16);
    grown.writeUInt32LE(size + added.length, 20);
    writeSync(fd, grown, 0, grown.length, 0);
  } finally {
    closeSync(fd);
  }
}

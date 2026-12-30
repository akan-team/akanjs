import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { exec, execOrThrow } from "../src/lib/exec.ts";
import { linkLibrary } from "../src/lib/macho.ts";

const root = mkdtempSync(join(tmpdir(), "akan-native-macho-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const [SEGMENT, LOAD_DYLIB, MAIN] = [0x19, 0xc, 0x80000028];
const words = (...values: number[]) => Buffer.from(new Uint32Array(values).buffer);
const command = (kind: number, body: Buffer) => Buffer.concat([words(kind, 8 + body.length), body]);

function segment(...sectionsStartAt: number[]) {
  const sections = sectionsStartAt.map((offset) => {
    const section = Buffer.alloc(80);
    section.writeUInt32LE(offset, 48);
    return section;
  });
  return command(SEGMENT, Buffer.concat([Buffer.alloc(56), words(sections.length, 0), ...sections]));
}

const CODE = Buffer.from("the program's code");
const system = command(
  LOAD_DYLIB,
  Buffer.concat([words(24, 2, 0, 0), Buffer.from("/usr/lib/libSystem.dylib".padEnd(32, "\0"))]),
);
const main = command(MAIN, Buffer.alloc(16, 7));

function program(name: string, codeAt: number, commands: Buffer[], magic = 0xfeedfacf) {
  const file = join(root, name);
  const body = Buffer.concat(commands);
  const head = Buffer.concat([words(magic, 0x0100000c, 0, 2, commands.length, body.length, 0, 0), body]);
  writeFileSync(file, Buffer.concat([head, Buffer.alloc(codeAt - head.length), CODE]));
  return file;
}

function commandsOf(file: string) {
  const bytes = readFileSync(file);
  const commands: Buffer[] = [];
  let at = 32;
  while (commands.length < bytes.readUInt32LE(16)) {
    const size = bytes.readUInt32LE(at + 4);
    commands.push(bytes.subarray(at, at + size));
    at += size;
  }
  expect(bytes.readUInt32LE(20)).toBe(at - 32);
  return commands;
}

describe("the command that loads a library", () => {
  const library = "@executable_path/../Frameworks/lib.dylib";
  const added = command(
    LOAD_DYLIB,
    Buffer.concat([words(24, 2, 0x10000, 0x10000), Buffer.from(library.padEnd(48, "\0"))]),
  );

  test("comes after the libraries the program has, and the code stays where it was", () => {
    const [zero, text] = [segment(), segment(0, 0x400)];
    const file = program("linked", 0x400, [zero, text, system, main]);
    const before = readFileSync(file);
    linkLibrary(file, library);
    expect(commandsOf(file)).toEqual([zero, text, system, added, main]);
    const after = readFileSync(file);
    expect(after.length).toBe(before.length);
    expect(after.subarray(0, 16)).toEqual(before.subarray(0, 16));
    expect(after.subarray(0x400)).toEqual(CODE);
  });

  test("comes last in a program that has no library", () => {
    const file = program("alone", 0x400, [segment(0x400), main]);
    linkLibrary(file, library);
    expect(commandsOf(file)).toEqual([segment(0x400), main, added]);
  });

  test("fills the room before the code to its last byte, and never writes over the code", () => {
    const end = 32 + segment(0).length + system.length;
    const exact = end + added.length;
    const full = program("full", exact, [segment(exact), system]);
    linkLibrary(full, library);
    expect(commandsOf(full)).toEqual([segment(exact), system, added]);
    expect(readFileSync(full).subarray(exact)).toEqual(CODE);

    const short = program("short", exact - 8, [segment(exact - 8), system]);
    const before = readFileSync(short);
    expect(() => linkLibrary(short, library)).toThrow("no room");
    expect(readFileSync(short)).toEqual(before);
  });

  test("is refused for a program of several CPUs, of 32 bits, and for a file that is no program", () => {
    for (const [name, magic] of [
      ["universal", 0xbebafeca],
      ["old", 0xfeedface],
      ["text", 0x20746e69],
    ] as const) {
      const file = program(name, 0x400, [segment(0x400)], magic);
      expect(() => linkLibrary(file, library)).toThrow("not a Mach-O file for one 64-bit CPU");
    }
  });
});

describe.if(process.platform === "darwin")("a library a program loads as it starts", () => {
  test("is loaded from beside the program, wherever the app is moved", async () => {
    const [built, moved] = [join(root, "Built.app"), join(root, "Moved.app")];
    for (const dir of ["MacOS", "Frameworks"]) mkdirSync(join(built, dir), { recursive: true });
    writeFileSync(
      join(root, "lib.c"),
      '#include <stdio.h>\n__attribute__((constructor)) static void loaded(void) { puts("library"); }\n',
    );
    writeFileSync(join(root, "app.c"), '#include <stdio.h>\nint main(void) { puts("program"); return 0; }\n');
    const [library, program] = [join(built, "Frameworks/lib.dylib"), join(built, "MacOS/app")];
    await execOrThrow(["/usr/bin/cc", "-dynamiclib", join(root, "lib.c"), "-o", library]);
    await execOrThrow(["/usr/bin/cc", join(root, "app.c"), "-o", program, "-Wl,-headerpad,0x400"]);

    linkLibrary(program, "@executable_path/../Frameworks/lib.dylib");
    await execOrThrow(["/usr/bin/codesign", "--force", "--sign", "-", program]);
    renameSync(built, moved);

    const { code, stdout } = await exec([join(moved, "MacOS/app")]);
    expect({ code, said: stdout.trim().split("\n") }).toEqual({ code: 0, said: ["library", "program"] });
  }, 120_000);

  test("is refused for a linked program without room for it", async () => {
    writeFileSync(join(root, "small.c"), "int main(void) { return 0; }\n");
    const small = join(root, "small");
    await execOrThrow(["/usr/bin/cc", join(root, "small.c"), "-o", small, "-Wl,-headerpad,0x0"]);
    expect(() => linkLibrary(small, `/${"x".repeat(32 * 1024)}`)).toThrow("no room");
  }, 120_000);
});

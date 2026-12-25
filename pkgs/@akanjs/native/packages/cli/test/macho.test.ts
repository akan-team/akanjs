import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { exec, execOrThrow } from "../src/lib/exec.ts";
import { linkLibrary } from "../src/lib/macho.ts";

const root = mkdtempSync(join(tmpdir(), "akan-native-macho-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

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
  });

  test("is refused for a program without room for it, and for a file that is no program", async () => {
    writeFileSync(join(root, "small.c"), "int main(void) { return 0; }\n");
    const small = join(root, "small");
    await execOrThrow(["/usr/bin/cc", join(root, "small.c"), "-o", small, "-Wl,-headerpad,0x0"]);
    expect(() => linkLibrary(small, `/${"x".repeat(32 * 1024)}`)).toThrow("no room");
    expect(() => linkLibrary(join(root, "small.c"), "/x")).toThrow("not a Mach-O file");
  });
});

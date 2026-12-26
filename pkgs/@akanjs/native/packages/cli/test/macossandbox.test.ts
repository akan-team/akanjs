import { afterAll, describe, expect, test } from "bun:test";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execOrThrow } from "../src/lib/exec.ts";
import { INHERITED_SANDBOX, isProgram, sandboxEntitlements } from "../src/lib/macossandbox.ts";
import { toPlist } from "../src/lib/plist.ts";
import { signCarriedCode } from "../src/platforms/macos.ts";

const roots: string[] = [];
const folder = () => {
  const root = mkdtempSync(join(tmpdir(), "akan-native-sandbox-"));
  roots.push(root);
  return root;
};
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

const machO = (kind: number) => {
  const head = Buffer.alloc(32);
  head.writeUInt32LE(0xfeedfacf, 0);
  head.writeUInt32LE(kind, 12);
  return head;
};

describe("a macOS app in the App Sandbox", () => {
  test("asks for the sandbox, what every app needs in it, what its usage texts name, and its own last", () => {
    const rights = sandboxEntitlements(
      { NSMicrophoneUsageDescription: "Talk.", CFBundleName: "x" },
      { "com.apple.security.network.server": false, "com.apple.security.files.downloads.read-write": true },
    );
    expect(rights).toMatchObject({
      "com.apple.security.app-sandbox": true,
      "com.apple.security.cs.allow-jit": true,
      "com.apple.security.network.client": true,
      "com.apple.security.network.server": false,
      "com.apple.security.device.microphone": true,
      "com.apple.security.files.downloads.read-write": true,
    });
    expect(rights).not.toHaveProperty("com.apple.security.device.camera");
    expect(rights).not.toHaveProperty("com.apple.security.cs.allow-unsigned-executable-memory");
  });

  test("knows a program from a library, in a file for one CPU and for several", () => {
    const root = folder();
    const [program, library, both] = [join(root, "tool"), join(root, "addon.node"), join(root, "universal")];
    writeFileSync(program, machO(2));
    writeFileSync(library, machO(8));
    const fat = Buffer.alloc(4096);
    fat.writeUInt32BE(0xcafebabe, 0);
    fat.writeUInt32BE(1, 4);
    fat.writeUInt32BE(4096, 16);
    writeFileSync(both, Buffer.concat([fat, machO(2)]));
    expect([program, library, both].map(isProgram)).toEqual([true, false, true]);
  });

  test.if(process.platform === "darwin")(
    "signs a carried program with the two rights that let it start in there, and a library with none",
    async () => {
      const resources = folder();
      const [bin, server] = [join(resources, "bin"), join(resources, "server")];
      for (const dir of [bin, server]) mkdirSync(dir);
      const [tool, addon, source] = [join(bin, "tool"), join(server, "addon.node"), join(server, "addon.c")];
      copyFileSync("/usr/bin/true", tool);
      writeFileSync(source, "int answer(void) { return 42; }\n");
      await execOrThrow(["/usr/bin/clang", "-dynamiclib", "-o", addon, source], { echo: false });
      const identity = { sign: "-", name: "ad-hoc", kind: "adhoc" as const };
      const rightsOf = async (file: string) =>
        await Bun.$`/usr/bin/codesign --display --entitlements - --xml ${file}`.quiet().nothrow().text();

      await signCarriedCode(identity, resources, { hardened: false, inherited: join(resources, "gen") });

      expect(await Bun.$`plutil -convert xml1 -o - - < ${new Response(await rightsOf(tool))}`.quiet().text()).toBe(
        await Bun.$`plutil -convert xml1 -o - - < ${new Response(toPlist(INHERITED_SANDBOX))}`.quiet().text(),
      );
      expect(await rightsOf(addon)).toBe("");
    },
  );
});

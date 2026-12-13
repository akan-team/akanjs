import { beforeAll, describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { tempDirs } from "@akanjs/devkit/test/testHelpers";
import { PhotonWasm } from "./PhotonWasm";

const makeTempRoot = tempDirs("akan-code-photon-");
const wasmMagic = [0x00, 0x61, 0x73, 0x6d];
// photon-node reads through `require("fs")` at call time, so the test reads the same way.
const fs = createRequire(import.meta.url)("node:fs") as { readFileSync: (file: string) => Buffer };

beforeAll(() => PhotonWasm.install());

describe("PhotonWasm", () => {
  test("embeds the wasm of the photon-node the engine loads, so the two never drift apart", () => {
    const engine = Bun.resolveSync("@earendil-works/pi-coding-agent", import.meta.dir);
    const photon = Bun.resolveSync("@silvia-odwyer/photon-node", path.dirname(engine));
    expect(PhotonWasm.embedded).toBe(path.join(path.dirname(photon), PhotonWasm.fileName));
  });

  test("a build machine's path that is missing here reads the embedded copy", () => {
    const bytes = fs.readFileSync(path.join("/nonexistent/build-machine/node_modules", PhotonWasm.fileName));
    expect([...bytes.subarray(0, 4)]).toEqual(wasmMagic);
  });

  test("so does one under a folder this account cannot enter", async () => {
    const locked = path.join(await makeTempRoot(), "locked");
    mkdirSync(locked);
    chmodSync(locked, 0o000);
    try {
      const bytes = fs.readFileSync(path.join(locked, "photon-node", PhotonWasm.fileName));
      expect([...bytes.subarray(0, 4)]).toEqual(wasmMagic);
    } finally {
      chmodSync(locked, 0o700);
    }
  });

  test("leaves every other failed read failing", () => {
    expect(() => fs.readFileSync("/nonexistent/build-machine/other.wasm")).toThrow("ENOENT");
  });
});

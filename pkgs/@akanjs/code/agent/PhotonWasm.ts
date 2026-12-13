/// <reference path="./photonWasmFile.d.ts" />
import { createRequire } from "node:module";
import embeddedWasm from "@silvia-odwyer/photon-node/photon_rs_bg.wasm" with { type: "file" };

type ReadFileSync = (...args: unknown[]) => unknown;

//? `bun build --compile` bakes in the build machine's path to photon-node's wasm, and the engine retries elsewhere only
//? on ENOENT; without the codec every image is dropped, so a failed read falls back to this copy the compiler embeds.
export class PhotonWasm {
  static readonly fileName = "photon_rs_bg.wasm";
  static readonly embedded = embeddedWasm;
  static #installed: boolean = false;

  static install() {
    if (PhotonWasm.#installed) return;
    PhotonWasm.#installed = true;
    const fs = createRequire(import.meta.url)("node:fs") as { readFileSync: ReadFileSync };
    const read = fs.readFileSync.bind(fs) as ReadFileSync;
    fs.readFileSync = (file, ...rest) => {
      try {
        return read(file, ...rest);
      } catch (error) {
        if (typeof file !== "string" || !file.endsWith(PhotonWasm.fileName) || file === PhotonWasm.embedded)
          throw error;
        return read(PhotonWasm.embedded, ...rest);
      }
    };
  }
}

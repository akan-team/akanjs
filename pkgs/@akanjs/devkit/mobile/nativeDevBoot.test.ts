import { afterEach, describe, expect, test } from "bun:test";
import { until } from "akanjs/test/until";
import { NativeDevBoot } from "./nativeDevBoot";

const { quietMs } = NativeDevBoot;
afterEach(() => {
  NativeDevBoot.quietMs = quietMs;
});

describe("NativeDevBoot", () => {
  test("a boot that is soon up says nothing on the way, and keeps its steps for one that fails", async () => {
    NativeDevBoot.quietMs = 30;
    const said: string[] = [];
    const boot = new NativeDevBoot((message) => said.push(message));
    boot.add({ level: "step", message: "native: cargo build" });
    boot.add({ level: "tool", message: "warning: unused" });
    boot.end();
    await Bun.sleep(60);
    expect(said).toEqual([]);
    expect(boot.steps).toEqual(["native: cargo build", "warning: unused"]);
  });

  test("one that takes long says the step it is in and each later one, not the tools' own lines", async () => {
    NativeDevBoot.quietMs = 10;
    const said: string[] = [];
    const boot = new NativeDevBoot((message) => said.push(message));
    boot.add({ level: "step", message: "env: 0 keys" });
    boot.add({ level: "step", message: "native: cargo build" });
    await until(() => said.length > 0);
    boot.add({ level: "tool", message: "Compiling serde" });
    boot.add({ level: "step", message: "bundle: bun build" });
    boot.end();
    expect(said).toEqual(["native: cargo build", "bundle: bun build"]);
  });
});

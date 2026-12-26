import { afterEach, describe, expect, test } from "bun:test";
import { pluginDecls } from "../../../packages/cli/src/lib/native-plugins.ts";
import { type AkanNativeError, isAkanNativeError } from "../../../packages/core/src/index.ts";
import { installMockHost, type MockHost } from "../../../packages/core/src/testing.ts";
import { createShellCalls } from "../../../packages/desktop/src/host.ts";
import type { DesktopContext } from "../../../packages/desktop/src/plugin.ts";
import camera from "../../camera/native-plugin.json";
import manifest from "../native-plugin.json";
import desktop from "../src/desktop.ts";
import { barcode, type BarcodeReadOptions, type BarcodeReadResult } from "../src/index.ts";

let host: MockHost | null = null;
afterEach(() => {
  host?.uninstall();
  host = null;
});

const failed = async (answer: Promise<unknown>) =>
  await answer.then(
    () => null,
    (error: AkanNativeError) => error.code,
  );

const onMac = (codes: { symbology: string; value: string }[]) => {
  const calls: unknown[][] = [];
  const read = desktop.methods.read as (options: unknown, ctx: DesktopContext) => Promise<BarcodeReadResult>;
  const shell = async (...call: unknown[]) => {
    calls.push(call);
    return { codes };
  };
  return { calls, read: async (options: unknown) => await read(options, { shell } as unknown as DesktopContext) };
};

describe("barcode", () => {
  test("a phone gets the picture and the formats, and answers with the codes", async () => {
    const asked: unknown[] = [];
    const codes = [{ value: "https://example.com/t/8K2P", format: "qr_code" as const }];
    const read = (args: unknown) => {
      asked.push(args);
      return { codes };
    };
    host = installMockHost({ platform: "ios", plugins: { barcode: { methods: { read } } } });
    const options: BarcodeReadOptions = { picture: "aGk=", formats: ["qr_code", "ean_13"] };
    expect(await barcode.read(options)).toEqual({ codes });
    expect(asked).toEqual([options]);
  });

  test("a Mac asks Vision by its own names, once each, and gives the formats' names back", async () => {
    const mac = onMac([
      { symbology: "VNBarcodeSymbologyEAN13", value: "0036000291452" },
      { symbology: "VNBarcodeSymbologyI2of5", value: "14006381333938" },
      { symbology: "VNBarcodeSymbologyQR", value: "hi" },
    ]);
    expect(await mac.read({ picture: "aGk=", formats: ["upc_a", "ean_13", "itf", "qr_code"] })).toEqual({
      codes: [
        { value: "0036000291452", format: "ean_13" },
        { value: "14006381333938", format: "itf" },
        { value: "hi", format: "qr_code" },
      ],
    });
    const symbologies = ["EAN13", "I2of5", "ITF14", "QR"].map((name) => `VNBarcodeSymbology${name}`);
    expect(mac.calls).toEqual([["barcode.read", { picture: "aGk=", symbologies }]]);
  });

  test("the call ends with its name, which is all the shell's main thread reads of it", () => {
    const sent: string[] = [];
    void createShellCalls((_, json) => sent.push(json)).call("barcode.read", { picture: "aGk=", symbologies: [] });
    expect(sent[0]).toEndWith('"op":"barcode.read"}');
  });

  test("a Mac refuses what is no picture or no format before the shell hears of it", async () => {
    const mac = onMac([]);
    for (const options of [
      undefined,
      { picture: "", formats: ["qr_code"] },
      { picture: "not base64", formats: ["qr_code"] },
      { picture: "aGk=", formats: [] },
      { picture: "aGk=", formats: ["toString"] },
    ])
      expect(await failed(mac.read(options))).toBe("INVALID_ARGS");
    expect(mac.calls).toEqual([]);
  });

  test("the scan screen gets the formats and answers with a code, or with none", async () => {
    const answers = [{ value: "4006381333931", format: "ean_13" as const }, null];
    const scan = () => ({ code: answers.shift() ?? null });
    host = installMockHost({ platform: "ios", plugins: { barcode: { methods: { scan } } } });
    expect(await barcode.scan({ formats: ["ean_13"] })).toEqual({ code: { value: "4006381333931", format: "ean_13" } });
    expect(await barcode.scan({ formats: ["ean_13"] })).toEqual({ code: null });
  });

  test("read on iOS and macOS, scan on iOS, UNSUPPORTED on the web", async () => {
    const plugin = { spec: "barcode", dir: `${import.meta.dir}/..`, manifest: manifest as never };
    expect(pluginDecls([plugin], "ios")).toEqual({ barcode: { methods: ["read", "scan"], events: [] } });
    expect(pluginDecls([plugin], "macos")).toEqual({ barcode: { methods: ["read"], events: [] } });
    for (const platform of ["android", "windows", "linux"] as const)
      expect(pluginDecls([plugin], platform)).toEqual({});
    host = installMockHost({ platform: "web", plugins: {} });
    expect(barcode.isSupported("read")).toBe(false);
    const answer = barcode.read({ picture: "aGk=", formats: ["qr_code"] });
    expect(await answer.catch((error: unknown) => isAkanNativeError(error, "UNSUPPORTED"))).toBe(true);
  });

  test("an app from before the plugin says no to both, and is asked nothing", () => {
    for (const platform of ["ios", "macos"] as const) {
      const acl = { grants: [{ plugin: "app", windows: "*" as const, items: ["getInfo"] }] };
      host = installMockHost({ platform, plugins: { app: { methods: { getInfo: () => ({}) } } }, acl });
      expect([barcode.isSupported("read"), barcode.isSupported("scan")]).toEqual([false, false]);
      expect(host.requests).toEqual([]);
      host.uninstall();
    }
  });

  //? The App Store's upload check asks for a camera text once the code is there, and two plugins with two texts end a build.
  test("carries the camera text of the camera plugin", () => {
    const { NSCameraUsageDescription } = camera.ios.infoPlist;
    expect(manifest.ios.infoPlist).toEqual({ NSCameraUsageDescription });
  });
});

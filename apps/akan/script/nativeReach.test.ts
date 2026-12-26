import { beforeAll, describe, expect, test } from "bun:test";
import { resolvePlugins } from "../../../pkgs/@akanjs/native/packages/cli/src/lib/project";
import { NativeManifests, nativeRoot } from "./nativeManifests";
import { NativePages } from "./nativePages";
import { NativeReach, type NativeReachInput } from "./nativeReach";

let docs: Pick<NativeReachInput, "support" | "manifests" | "slides">;

beforeAll(async () => {
  const [support, { slides }] = await Promise.all([NativeManifests.read(), NativePages.read()]);
  const plugins = resolvePlugins(nativeRoot, Object.keys(support));
  docs = { support, slides, manifests: Object.fromEntries(plugins.map(({ manifest }) => [manifest.id, manifest])) };
});

const only = (id: string) => ({ ...docs, support: { [id]: docs.support[id] } }) as typeof docs;

describe("an app that did as a native plugin's docs page says", () => {
  test("may make every call and hear every event, or its page names the setting that opens it", () => {
    const { faults, tried } = new NativeReach(docs).run();
    const all = Object.entries(docs.support).flatMap(([id, { methods, events }]) =>
      Object.entries({ ...methods, ...events })
        .filter(([, platforms]) => platforms.some((platform) => platform !== "web"))
        .map(([name]) => `${id}.${name}`),
    );
    expect(faults).toEqual([]);
    expect([...tried]).toEqual(all);
  });

  test("a call no setting opens is named, with the platforms that refuse it", () => {
    const url = "http://192.168.0.20:8080/status";
    expect(
      new NativeReach({ ...only("http"), asks: { http: [{ touches: { url } }] }, openings: {} }).run().faults,
    ).toEqual([
      `http.request for ${url}  is refused, and nativeReach.ts knows no setting that opens it on ios, android, macos, windows, linux`,
    ]);
    const view = { ...only("external-view"), asks: { "external-view": [] }, openings: {} };
    expect(new NativeReach(view).run().faults).toEqual([
      expect.stringMatching(/^external-view\.evaluate {2}is refused, .* on macos, windows, linux$/),
      expect.stringMatching(/^external-view\.sendKey {2}is refused, .* on windows, linux$/),
    ]);
  });

  test("a new plugin set up by a setting says a value for it", () => {
    const support = {
      places: { ...docs.support.places, setup: { by: "setting", name: "spots" } },
    } as typeof docs.support;
    expect(new NativeReach({ ...docs, support, asks: {}, openings: {} }).run().faults).toEqual([
      "places  is set up by native.spots; give it a value in nativeReach.ts",
    ]);
  });

  test("a new plugin with a scope says what it is asked for, and its page names the setting", () => {
    expect(new NativeReach({ ...only("http"), asks: {}, openings: {} }).run().faults).toEqual([
      "http  has a scope; say in nativeReach.ts what its calls are asked for",
    ]);
    const slides = docs.slides.map((slide) => ({ ...slide, text: slide.text.replaceAll("documentPaths", "folders") }));
    const { faults } = new NativeReach({ ...docs, slides }).run();
    expect(faults).toContain(
      "filesystem.readFile for documents:My App/notes.txt  opens with native.documentPaths, which its page does not name",
    );
    expect(faults.every((fault) => fault.startsWith("filesystem."))).toBe(true);
  });
});

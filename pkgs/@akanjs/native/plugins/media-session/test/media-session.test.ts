import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pluginDecls } from "../../../packages/cli/src/lib/native-plugins.ts";
import { writePageScripts } from "../../../packages/cli/src/lib/page-scripts.ts";
import manifest from "../native-plugin.json";
import type { MediaSessionAction, MediaSessionState } from "../src/index.ts";
import { pickArtwork } from "../src/pageMetadata.ts";
import { PageSession } from "../src/pageSession.ts";

const plugin = { spec: "media-session", dir: join(import.meta.dir, ".."), manifest: manifest as never };
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

class FakeMedia extends EventTarget {
  paused = true;
  ended = false;
  muted = false;
  volume = 1;
  duration = 180;
  currentTime = 0;
  playbackRate = 1;
  readyState = 4;
  play() {
    this.paused = false;
    this.dispatchEvent(new Event("playing"));
    return Promise.resolve();
  }
  pause() {
    this.paused = true;
    this.dispatchEvent(new Event("pause"));
  }
}

const page = () => {
  class Media extends FakeMedia {
    //? The page script wraps play() on this prototype, so each page has one of its own.
    override play() {
      return super.play();
    }
  }
  const w = { HTMLMediaElement: Media, document, navigator: {} as Navigator };
  const updates: MediaSessionState[] = [];
  const calls: string[] = [];
  let press: (action: MediaSessionAction) => void = () => {};
  PageSession.install(w as unknown as Window & typeof globalThis, {
    update: (state) => {
      updates.push(state);
      calls.push(state.playing ? "playing" : "paused");
      return Promise.resolve();
    },
    stop: () => {
      calls.push("stop");
      return Promise.resolve();
    },
    listen: (_event, listener) => {
      press = listener;
      return () => {};
    },
  });
  const { MediaMetadata: Metadata } = w as unknown as { MediaMetadata: typeof MediaMetadata };
  return {
    Media,
    Metadata,
    session: w.navigator.mediaSession,
    updates,
    calls,
    press: (action: MediaSessionAction) => press(action),
  };
};

const g = globalThis as Record<string, unknown>;
const before = { document: g.document, location: g.location };

beforeEach(() => {
  g.document = Object.assign(new EventTarget(), { title: "Radio", baseURI: "https://app.localhost/ko/play" });
  g.location = { origin: "https://app.localhost" };
});
afterEach(() => {
  g.document = before.document;
  g.location = before.location;
});

describe("media-session plugin", () => {
  test("Android alone: the other web views have a media session of their own", () => {
    expect(pluginDecls([plugin], "ios")).toEqual({});
    expect(pluginDecls([plugin], "macos")).toEqual({});
    expect(pluginDecls([plugin], "android")).toEqual({
      "media-session": { methods: ["update", "stop"], events: ["action"] },
    });
  });

  test("the build bundles the page script; an app with no such plugin gets no file", async () => {
    const dir = mkdtempSync(join(tmpdir(), "akan-page-scripts-"));
    await writePageScripts([], dir);
    expect(() => readFileSync(join(dir, "page.js"))).toThrow();
    await writePageScripts([{ plugin, native: manifest.android, sources: [] }], dir);
    const script = readFileSync(join(dir, "page.js"), "utf8");
    expect(script).toContain("mediaSession");
    expect(script).not.toMatch(/^\s*(import|export)\b/m);
    expect(script.length).toBeLessThan(40_000);
  });

  test("nothing reaches the shell before a sound does", async () => {
    const { session, Metadata, Media, updates } = page();
    session.metadata = new Metadata({ title: "One" });
    const muted = new Media();
    muted.muted = true;
    await muted.play();
    const effect = new Media();
    effect.duration = 1.2;
    await effect.play();
    await settle();
    expect(updates).toEqual([]);
    muted.muted = false;
    muted.dispatchEvent(new Event("volumechange"));
    await settle();
    expect(updates).toHaveLength(1);
  });

  test("an element outside the document tells its state, with the page's title where it gave no metadata", async () => {
    const { Media, session, Metadata, updates } = page();
    const audio = new Media();
    audio.currentTime = 12;
    await audio.play();
    await settle();
    expect(updates.at(-1)).toEqual({
      playing: true,
      title: "Radio",
      artist: "",
      album: "",
      actions: ["play", "pause", "seekto"],
      duration: 180,
      position: 12,
      rate: 1,
    });
    session.metadata = new Metadata({ title: "One", artist: "Two", artwork: [{ src: "https://cdn.example/a.png" }] });
    session.setActionHandler("nexttrack", () => {});
    await settle();
    await settle();
    expect(updates.at(-1)).toMatchObject({
      title: "One",
      artist: "Two",
      artwork: "https://cdn.example/a.png",
      actions: ["play", "pause", "nexttrack", "seekto"],
    });
    audio.pause();
    await settle();
    expect(updates.at(-1)).toMatchObject({ playing: false, rate: 0 });
  });

  test("a live stream has no length and no seeking, and a stalled one stands still", async () => {
    const { Media, updates } = page();
    const live = new Media();
    live.duration = Number.POSITIVE_INFINITY;
    await live.play();
    live.readyState = 2;
    live.dispatchEvent(new Event("waiting"));
    await settle();
    expect(updates.at(-1)).toMatchObject({ playing: true, actions: ["play", "pause"], rate: 0 });
    expect(updates.at(-1)?.duration).toBeUndefined();
  });

  test("from the end of a song to the sound of the next one the controls stay, and stand still", async () => {
    const { Media, updates, calls } = page();
    const audio = new Media();
    await audio.play();
    await settle();
    Object.assign(audio, { ended: true, paused: true });
    audio.dispatchEvent(new Event("ended"));
    await settle();
    expect(updates.at(-1)).toMatchObject({ playing: false, rate: 0 });
    Object.assign(audio, { ended: false, paused: false, readyState: 0 });
    audio.dispatchEvent(new Event("waiting"));
    await settle();
    expect(updates.at(-1)).toMatchObject({ playing: true, rate: 0 });
    audio.readyState = 4;
    audio.dispatchEvent(new Event("playing"));
    await settle();
    expect(updates.at(-1)).toMatchObject({ playing: true, rate: 1 });
    expect(calls).toEqual(["playing", "paused", "playing", "playing"]);
  });

  test("a button calls the page's handler, else does what a browser does", async () => {
    const { Media, session, press } = page();
    const audio = new Media();
    await audio.play();
    await settle();
    press({ action: "pause" });
    expect(audio.paused).toBe(true);
    press({ action: "play" });
    expect(audio.paused).toBe(false);
    press({ action: "seekto", seekTime: 42 });
    expect(audio.currentTime).toBe(42);
    const seen: unknown[] = [];
    session.setActionHandler("seekto", (details) => seen.push(details));
    press({ action: "seekto", seekTime: 50 });
    expect(seen).toEqual([{ action: "seekto", seekTime: 50 }]);
    expect(audio.currentTime).toBe(42);
  });

  test("the position the page tells runs on while it plays and stands while it does not", async () => {
    const { Media, session, updates } = page();
    const audio = new Media();
    await audio.play();
    session.setPositionState({ duration: 60, position: 10, playbackRate: 2 });
    await settle();
    expect(updates.at(-1)).toMatchObject({ duration: 60, rate: 2 });
    await new Promise((resolve) => setTimeout(resolve, 30));
    audio.pause();
    await settle();
    const stood = updates.at(-1)?.position ?? 0;
    expect(stood).toBeGreaterThan(10.03);
    expect(stood).toBeLessThan(12);
    await settle();
    session.setActionHandler("stop", () => {});
    await settle();
    expect(updates.at(-1)?.position).toBe(stood);
    expect(() => session.setPositionState({ duration: 5, position: 6 })).toThrow(TypeError);
  });

  test('playbackState "none" takes the controls away once nothing sounds, and "playing" counts without an element', async () => {
    const { Media, session, calls } = page();
    session.playbackState = "playing";
    await settle();
    expect(calls).toEqual(["playing"]);
    session.playbackState = "none";
    await settle();
    expect(calls).toEqual(["playing", "stop"]);
    const audio = new Media();
    await audio.play();
    session.playbackState = "none";
    await settle();
    audio.pause();
    await settle();
    expect(calls.slice(2)).toEqual(["playing", "paused"]);
    session.playbackState = "none";
    await settle();
    expect(calls.at(-1)).toBe("stop");
  });

  test("a page that asks for what is no action or no metadata hears a TypeError", () => {
    const { session } = page();
    expect(() => session.setActionHandler("rewind" as MediaSessionAction["action"], () => {})).toThrow(TypeError);
    session.setActionHandler("hangup" as MediaSessionAction["action"], () => {});
    expect(() => {
      session.metadata = { title: "One" } as MediaMetadata;
    }).toThrow(TypeError);
  });

  test("the cover closest above what the controls draw", () => {
    const art = (...sizes: string[]) => sizes.map((size) => ({ src: size || "plain", sizes: size }));
    expect(pickArtwork(art("96x96", "1024x1024", "512x512"))).toBe("512x512");
    expect(pickArtwork(art("96x96", "256x256"))).toBe("256x256");
    expect(pickArtwork(art("96x96", ""))).toBe("plain");
    expect(pickArtwork([])).toBeUndefined();
  });
});

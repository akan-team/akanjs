import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writePageScripts } from "../../../packages/cli/src/lib/page-scripts.ts";
import { isAkanNativeError } from "../../../packages/core/src/index.ts";
import { installMockHost, type MockHost } from "../../../packages/core/src/testing.ts";
import manifest from "../native-plugin.json";
import { HeldMicrophone } from "../src/heldMicrophone.ts";
import { recording } from "../src/index.ts";

const plugin = { spec: "recording", dir: join(import.meta.dir, ".."), manifest: manifest as never };

let host: MockHost | null = null;
afterEach(() => {
  host?.uninstall();
  host = null;
});

/** A page of its own, since the script wraps what the prototypes hold. */
const page = ({ refuses = false } = {}) => {
  class Track extends EventTarget {
    readyState = "live";
    kind: string;
    constructor(kind: string) {
      super();
      this.kind = kind;
    }
    stop() {
      this.readyState = "ended";
    }
    clone() {
      return new Track(this.kind);
    }
    /** The microphone went away by itself. */
    lose() {
      this.readyState = "ended";
      this.dispatchEvent(new Event("ended"));
    }
  }
  class Stream {
    tracks: Track[];
    constructor(tracks: Track[]) {
      this.tracks = tracks;
    }
    getAudioTracks() {
      return this.tracks.filter(({ kind }) => kind === "audio");
    }
    //? As the browser's own, which calls no clone() a page could see.
    clone() {
      return new Stream(this.tracks.map(({ kind }) => new Track(kind)));
    }
  }
  class Devices {
    async getUserMedia({ audio, video }: { audio?: boolean; video?: boolean }) {
      return new Stream([...(audio ? [new Track("audio")] : []), ...(video ? [new Track("video")] : [])]);
    }
  }
  const calls: string[] = [];
  const w = { MediaDevices: Devices, MediaStreamTrack: Track, MediaStream: Stream, document: { title: "Interview" } };
  HeldMicrophone.install(w as unknown as Window & typeof globalThis, {
    begin: async ({ title }) => {
      calls.push(`begin ${title}`);
      if (refuses) throw new Error("refused");
    },
    end: async () => {
      calls.push("end");
    },
  });
  return { calls, devices: new Devices() };
};

describe("the microphone a page holds", () => {
  test("one recording is one service, from its first track to the end of its last", async () => {
    const { calls, devices } = page();
    const stream = await devices.getUserMedia({ audio: true, video: true });
    const [track] = stream.getAudioTracks();
    const second = track?.clone();
    track?.stop();
    expect(calls).toEqual(["begin Interview"]);
    second?.stop();
    second?.stop();
    expect(calls).toEqual(["begin Interview", "end"]);
  });

  test("a cloned stream holds it too, and a microphone that went away lets go", async () => {
    const { calls, devices } = page();
    const stream = await devices.getUserMedia({ audio: true });
    const copy = stream.clone();
    stream.getAudioTracks()[0]?.stop();
    expect(calls).toEqual(["begin Interview"]);
    copy.getAudioTracks()[0]?.lose();
    expect(calls).toEqual(["begin Interview", "end"]);
  });

  test("the camera alone holds no microphone", async () => {
    const { calls, devices } = page();
    const stream = await devices.getUserMedia({ video: true });
    for (const track of stream.clone().tracks) track.stop();
    expect(calls).toEqual([]);
  });

  test("a refused service leaves the page its recording, and a warning", async () => {
    const warned = spyOn(console, "warn").mockImplementation(() => {});
    try {
      const { devices } = page({ refuses: true });
      expect((await devices.getUserMedia({ audio: true })).getAudioTracks()).toHaveLength(1);
      expect(warned.mock.calls.flat().join(" ")).toContain("may go silent when the app leaves the screen");
    } finally {
      warned.mockRestore();
    }
  });
});

describe("recording", () => {
  test("only Android has a service to begin", async () => {
    host = installMockHost({ platform: "ios" });
    expect(isAkanNativeError(await recording.begin({ title: "x" }).catch((e) => e), "UNSUPPORTED")).toBe(true);
    expect(manifest.ios).toBeNull();
    expect(manifest.android.applicationXml).toContain('android:foregroundServiceType="microphone"');
  });

  test("its script goes into the page of the app that has it", async () => {
    const dir = mkdtempSync(join(tmpdir(), "akan-recording-"));
    await writePageScripts([{ plugin, native: manifest.android } as never], dir);
    expect(readFileSync(join(dir, "page.js"), "utf8")).toContain("getUserMedia");
  });
});

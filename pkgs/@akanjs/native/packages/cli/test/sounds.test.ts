import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { copyDesktopSounds, copyIosSounds, soundProblems, writeAndroidSounds } from "../src/lib/sounds.ts";

const RATE = 8_000;

function wav(seconds: number, { format = 1, before = [] as [string, number][] } = {}): Buffer {
  const chunk = (name: string, body: Buffer) => {
    const head = Buffer.alloc(8);
    head.write(name, "latin1");
    head.writeUInt32LE(body.length, 4);
    return Buffer.concat([head, body, Buffer.alloc(body.length % 2)]);
  };
  const facts = Buffer.alloc(16);
  facts.writeUInt16LE(format, 0);
  facts.writeUInt16LE(1, 2);
  facts.writeUInt32LE(RATE, 4);
  facts.writeUInt32LE(RATE, 8);
  const chunks = Buffer.concat([
    Buffer.from("WAVE"),
    ...before.map(([name, size]) => chunk(name, Buffer.alloc(size))),
    chunk("fmt ", facts),
    chunk("data", Buffer.alloc(Math.round(seconds * RATE))),
  ]);
  return chunk("RIFF", chunks);
}

describe("sounds", () => {
  let app = "";
  beforeAll(() => {
    app = mkdtempSync(join(tmpdir(), "akan-sounds-"));
    mkdirSync(join(app, "sounds"));
    mkdirSync(join(app, "more"));
    const files: Record<string, string | Buffer> = {
      "sounds/ding.wav": wav(1),
      "sounds/new_order2.wav": wav(29.5, { format: 0xfffe, before: [["LIST", 27]] }),
      "more/ding.wav": wav(1),
      "sounds/long.wav": wav(31),
      "sounds/adpcm.wav": wav(1, { format: 2 }),
      "sounds/song.wav": "ID3 not a wav",
      "sounds/empty.wav": wav(1).subarray(0, 40),
      "sounds/Ding.wav": wav(1),
    };
    for (const [name, content] of Object.entries(files)) writeFileSync(join(app, name), content);
  });
  afterAll(() => rmSync(app, { recursive: true, force: true }));

  test("takes the files both phones play", () => {
    expect(soundProblems(undefined, app)).toEqual([]);
    expect(soundProblems(["sounds/ding.wav", "sounds/new_order2.wav"], app)).toEqual([]);
  });

  test("names what a phone would play its own sound for, or refuse to build", () => {
    const problemOf = (...sounds: unknown[]) => soundProblems(sounds, app).join();
    expect(soundProblems("sounds/ding.wav", app)).toEqual(["sounds must be a list of .wav files"]);
    for (const name of ["sounds/Ding.wav", "sounds/ding.mp3", "sounds/2nd.wav", "sounds/new-order.wav", 3])
      expect(problemOf(name)).toContain('must be a .wav file named in small letters, digits and "_"');
    expect(problemOf("sounds/gone.wav")).toContain(`${join(app, "sounds/gone.wav")} not found`);
    expect(problemOf("sounds/ding.wav", "more/ding.wav")).toBe('sounds[1]: another sound is called "ding.wav" already');
    expect(problemOf("sounds/long.wav")).toContain("lasts 31 seconds");
    expect(problemOf("sounds/adpcm.wav")).toContain("format 2");
    expect(problemOf("sounds/song.wav")).toContain("is no WAV file");
    expect(problemOf("sounds/empty.wav")).toContain("without a sound in it");
  });

  test("each system gets them where it looks: the top of an iOS app, Android's resources and their names", () => {
    const config = { sounds: ["sounds/ding.wav", "sounds/new_order2.wav"] };
    const [ios, res] = [join(app, "W.app"), join(app, "res")];
    mkdirSync(ios);
    copyIosSounds(config, app, ios);
    expect(readdirSync(ios).sort()).toEqual(["ding.wav", "new_order2.wav"]);
    const meta = writeAndroidSounds(config, app, res);
    expect(readdirSync(join(res, "raw")).sort()).toEqual(["akan_sound_ding.wav", "akan_sound_new_order2.wav"]);
    expect(meta).toEqual(['<meta-data android:name="com.akanjs.sounds" android:value="ding,new_order2" />']);
    expect(writeAndroidSounds({}, app, join(app, "none"))).toEqual([]);
  });

  test("a Mac app has them at the top of its Resources, one for Linux beside its app folder, and one for Windows nowhere", () => {
    const config = { sounds: ["sounds/ding.wav", "sounds/new_order2.wav"] };
    const placed = (os: "macos" | "linux" | "windows", sounds: { sounds?: string[] } = config) => {
      const resources = mkdtempSync(join(app, `${os}-`));
      copyDesktopSounds(sounds, app, resources, os);
      return readdirSync(resources, { recursive: true })
        .map((file) => String(file).replaceAll("\\", "/"))
        .sort();
    };
    expect(placed("macos")).toEqual(["ding.wav", "new_order2.wav"]);
    expect(placed("linux")).toEqual(["sounds", "sounds/ding.wav", "sounds/new_order2.wav"]);
    expect([placed("windows"), placed("linux", {})]).toEqual([[], []]);
  });

  test("the shell reads the names and the resources as the build writes them, and the server names the same channel", () => {
    const root = join(import.meta.dir, "../../..");
    const kotlin = readFileSync(join(root, "native/android/src/com/akanjs/runtime/AkanNativeNotices.kt"), "utf8");
    expect(kotlin).toContain('SOUNDS = "com.akanjs.sounds"');
    expect(kotlin).toContain("/raw/akan_sound_$sound");
    const server = readFileSync(join(root, "../../../libs/util/srvkit/pushNotificationServer.ts"), "utf8");
    expect(kotlin).toContain('SOUND_CHANNEL = "akan.sound."');
    expect(server).toMatch(/`akan\.sound\.\$\{sound\}`/);
    const draws = readFileSync(join(root, "plugins/push/android/PushButtonSets.kt"), "utf8");
    expect(draws).toContain('listOf("group", "sounds")');
    for (const mark of ["group", "sounds"]) expect(server).toContain(`draws?.includes("${mark}")`);
  });
});

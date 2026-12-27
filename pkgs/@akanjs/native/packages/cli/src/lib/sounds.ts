import { cpSync, existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import type { DesktopOs } from "../../../core/src/boot.ts";
import type { AkanNativeConfig } from "../config.ts";

//? Android names a resource by these letters alone, and one name has to do on every platform.
const NAME = /^[a-z][a-z0-9_]{0,39}\.wav$/;
//? iOS plays its own sound in place of a longer one.
const LONGEST_SECONDS = 30;
//? What both iOS and Android play out of a WAV: PCM, A-law, µ-law, and the long form that names one of them.
const FORMATS = new Set([1, 6, 7, 0xfffe]);
const SOUNDS_META = "com.akanjs.sounds";

type Sounding = Pick<AkanNativeConfig, "sounds">;

function wavProblem(file: string): string | null {
  const bytes = readFileSync(file);
  if (bytes.toString("latin1", 0, 4) !== "RIFF" || bytes.toString("latin1", 8, 12) !== "WAVE") return "is no WAV file";
  let bytesPerSecond = 0;
  for (let at = 12; at + 8 <= bytes.length;) {
    const chunk = bytes.toString("latin1", at, at + 4);
    const size = bytes.readUInt32LE(at + 4);
    if (chunk === "fmt " && at + 20 <= bytes.length) {
      const format = bytes.readUInt16LE(at + 8);
      if (!FORMATS.has(format)) return `is a WAV of format ${format}; phones play PCM, A-law and µ-law`;
      bytesPerSecond = bytes.readUInt32LE(at + 16);
    }
    if (chunk === "data") {
      if (!bytesPerSecond) break;
      const seconds = Math.min(size, bytes.length - at - 8) / bytesPerSecond;
      return seconds < LONGEST_SECONDS
        ? null
        : `lasts ${Math.round(seconds)} seconds; a notification's sound ends before ${LONGEST_SECONDS}`;
    }
    at += 8 + size + (size % 2);
  }
  return "is a WAV file without a sound in it";
}

export function soundProblems(sounds: unknown, appDir: string): string[] {
  if (sounds === undefined) return [];
  if (!Array.isArray(sounds)) return ["sounds must be a list of .wav files"];
  const names = new Set<string>();
  return sounds.flatMap((sound: unknown, i) => {
    const at = `sounds[${i}]`;
    if (typeof sound !== "string" || !NAME.test(basename(sound)))
      return [`${at}: ${JSON.stringify(sound)} must be a .wav file named in small letters, digits and "_"`];
    const name = basename(sound);
    if (names.has(name)) return [`${at}: another sound is called ${JSON.stringify(name)} already`];
    names.add(name);
    const file = resolve(appDir, sound);
    if (!existsSync(file) || !statSync(file).isFile()) return [`${at}: ${file} not found`];
    const problem = wavProblem(file);
    return problem ? [`${at}: ${JSON.stringify(sound)} ${problem}`] : [];
  });
}

/** iOS looks for a notification's sound at the top of the app. */
export function copyIosSounds({ sounds = [] }: Sounding, appDir: string, appPath: string): void {
  for (const sound of sounds) cpSync(resolve(appDir, sound), join(appPath, basename(sound)));
}

/**
 * macOS looks for a notification's sound at the top of the Resources, and the Linux shell in a folder of ours. Windows takes
 * a sound from a package alone.
 */
export function copyDesktopSounds({ sounds = [] }: Sounding, appDir: string, resources: string, os: DesktopOs): void {
  if (os === "windows") return;
  const to = os === "macos" ? resources : join(resources, "sounds");
  for (const sound of sounds) cpSync(resolve(appDir, sound), join(to, basename(sound)));
}

/** The files as resources, and their names for the shell, which makes a channel for each. */
export function writeAndroidSounds({ sounds = [] }: Sounding, appDir: string, res: string): string[] {
  if (!sounds.length) return [];
  mkdirSync(join(res, "raw"), { recursive: true });
  for (const sound of sounds) cpSync(resolve(appDir, sound), join(res, "raw", `akan_sound_${basename(sound)}`));
  const names = sounds.map((sound) => basename(sound, ".wav"));
  return [`<meta-data android:name="${SOUNDS_META}" android:value="${names.join(",")}" />`];
}

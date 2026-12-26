import { describe, expect, test } from "bun:test";
import { ChimeGap } from "./chimeGap";
import { ChimeTone } from "./chimeTone";

describe("ChimeTone", () => {
  test("falls back to the default tone for a missing or unknown saved tone", () => {
    expect(ChimeTone.toneOf(null)).toBe(ChimeTone.defaultTone);
    expect(ChimeTone.toneOf(undefined)).toBe(ChimeTone.defaultTone);
    expect(ChimeTone.toneOf("")).toBe(ChimeTone.defaultTone);
    expect(ChimeTone.toneOf("siren")).toBe(ChimeTone.defaultTone);
    expect(ChimeTone.toneOf("constructor")).toBe(ChimeTone.defaultTone);
    expect(ChimeTone.toneOf("bell")).toBe("bell");
    expect(ChimeTone.toneOf("office")).toBe("office");
  });

  test("keeps every sound short, moderate and audible", () => {
    const tones = Object.keys(ChimeTone.sounds) as (keyof typeof ChimeTone.sounds)[];
    expect(tones.length).toBeGreaterThanOrEqual(5);
    expect(ChimeTone.toneOf(ChimeTone.defaultTone)).toBe(ChimeTone.defaultTone);
    for (const tone of tones) {
      const { attack, notes } = ChimeTone.sounds[tone];
      expect(notes.length).toBeGreaterThan(0);
      expect(ChimeTone.lengthOf(tone)).toBeLessThanOrEqual(0.5);
      for (const note of notes) {
        expect(note.at).toBeGreaterThanOrEqual(0);
        expect(note.duration).toBeGreaterThan(attack);
        expect(attack).toBeGreaterThan(0);
        expect(note.gain).toBeGreaterThan(0);
        expect(note.gain).toBeLessThanOrEqual(0.16);
        for (const frequency of [note.frequency, note.glideTo ?? note.frequency]) {
          expect(frequency).toBeGreaterThanOrEqual(100);
          expect(frequency).toBeLessThanOrEqual(4000);
        }
      }
      const overlapPeak = Math.max(
        ...notes.map((note) =>
          notes
            .filter((other) => other.at <= note.at && note.at < other.at + other.duration)
            .reduce((sum, other) => sum + other.gain, 0),
        ),
      );
      expect(overlapPeak).toBeLessThanOrEqual(0.3);
    }
  });

  test("keeps every rendered tone within a few seconds and inside the speech band", () => {
    const tones = Object.keys(ChimeTone.synths) as (keyof typeof ChimeTone.synths)[];
    for (const tone of tones) {
      const synth = ChimeTone.synths[tone];
      expect(synth.notes.length).toBeGreaterThan(0);
      expect(ChimeTone.lengthOf(tone)).toBeLessThanOrEqual(3.5);
      expect(Number.isFinite(ChimeTone.levelOf(tone))).toBe(true);
      expect(ChimeTone.levelOf(tone)).toBeGreaterThan(0);
      for (const note of ChimeTone.timelineOf(tone)) {
        expect(note.at).toBeGreaterThanOrEqual(0);
        expect(note.decay).toBeGreaterThan(0);
        // Four time constants is about -35 dB, where a note stops being heard, so the next ring never overlaps it.
        expect(note.at + note.decay * 4).toBeLessThanOrEqual(ChimeGap.ms / 1000);
      }
      expect(synth.attackSec).toBeGreaterThan(0);
      expect(synth.shortDecaySec).toBeGreaterThan(0);
      expect(synth.ringSec).toBeGreaterThan(0);
      expect(synth.bend).toBeGreaterThanOrEqual(0);
      expect(synth.bend).toBeLessThan(0.5);
      expect(synth.reverb).toBeLessThanOrEqual(0.5);
      expect(synth.peak).toBeGreaterThan(0);
      expect(synth.peak).toBeLessThanOrEqual(0.6);
      for (const note of synth.notes) {
        expect(note.frequency).toBeGreaterThanOrEqual(100);
        expect(note.frequency).toBeLessThanOrEqual(4000);
        expect(note.gain).toBeGreaterThan(0);
        expect(note.gain).toBeLessThanOrEqual(1);
      }
    }
    expect(ChimeTone.isSynth("office")).toBe(true);
    expect(ChimeTone.isSynth("ding")).toBe(false);
  });

  test("rings out every note struck at the final onset and keeps an explicit decay", () => {
    const timeline = ChimeTone.timelineOf("hum");
    const finalAt = Math.max(...timeline.map((note) => note.at));
    for (const note of timeline.filter((note) => note.at === finalAt))
      expect(note.decay).toBe(ChimeTone.synths.hum.ringSec);
    expect(timeline[3].decay).toBe(0.07);
    expect(ChimeTone.timelineOf("office").map((note) => note.at)).toEqual([0, ChimeTone.synths.office.stepSec]);
  });
});

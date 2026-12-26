type SynthToneId =
  | "office"
  | "calm"
  | "steps"
  | "settle"
  | "mellow"
  | "tap"
  | "hello"
  | "done"
  | "hum"
  | "knock"
  | "sparkle"
  | "call";
type NoteToneId = "ding" | "pop" | "chord" | "bubble" | "bell" | "marimba";
export type ChimeToneId = SynthToneId | NoteToneId;

interface ChimeSynthNote {
  frequency: number;
  gain: number;
  at?: number; // seconds from the start; defaults to the note's index times stepSec
  decaySec?: number; // defaults to ringSec for the final onset and shortDecaySec for the rest
}

interface ChimeSynth {
  notes: readonly ChimeSynthNote[];
  stepSec: number;
  attackSec: number;
  bend: number; // how far below its pitch a note starts, as a fraction of it
  bendSec: number;
  brightness: number; // FM depth as a multiple of the note's own frequency
  overtone: number;
  shortDecaySec: number; // decay time constant of every note before the final onset
  ringSec: number; // decay time constant of the notes struck at the final onset
  reverb: number;
  peak: number;
}

interface ChimeNote {
  frequency: number;
  glideTo?: number;
  at: number;
  duration: number;
  wave: "sine" | "triangle";
  gain: number;
}

interface ChimeSound {
  attack: number;
  notes: readonly ChimeNote[];
}

export class ChimeTone {
  static readonly defaultTone: ChimeToneId = "office";
  static readonly tailSec = 0.02;
  static readonly roomSec = 0.45;
  static readonly #office: ChimeSynth = {
    notes: [
      { frequency: 739.99, gain: 0.81 },
      { frequency: 932.33, gain: 1 },
    ],
    stepSec: 0.082,
    attackSec: 0.003,
    bend: 0,
    bendSec: 0.055,
    brightness: 0.55,
    overtone: 0.4,
    shortDecaySec: 0.041,
    ringSec: 0.091,
    reverb: 0.35,
    peak: 0.5,
  };
  static readonly synths: { [key in SynthToneId]: ChimeSynth } = {
    office: ChimeTone.#office,
    calm: {
      ...ChimeTone.#office,
      notes: [
        { frequency: 554.37, gain: 0.81 },
        { frequency: 698.46, gain: 1 },
      ],
      ringSec: 0.1,
    },
    steps: {
      ...ChimeTone.#office,
      notes: [
        { frequency: 739.99, gain: 0.78 },
        { frequency: 932.33, gain: 0.86 },
        { frequency: 1108.73, gain: 1 },
      ],
      stepSec: 0.075,
      ringSec: 0.1,
    },
    settle: {
      ...ChimeTone.#office,
      notes: [
        { frequency: 932.33, gain: 0.85 },
        { frequency: 739.99, gain: 1 },
      ],
      stepSec: 0.09,
      ringSec: 0.11,
    },
    mellow: {
      ...ChimeTone.#office,
      attackSec: 0.006,
      brightness: 0.3,
      overtone: 0.2,
      ringSec: 0.13,
      reverb: 0.42,
      peak: 0.45,
    },
    tap: {
      ...ChimeTone.#office,
      stepSec: 0.055,
      attackSec: 0.002,
      shortDecaySec: 0.03,
      ringSec: 0.07,
      reverb: 0.25,
    },
    hello: {
      ...ChimeTone.#office,
      notes: [
        { frequency: 739.99, gain: 0.75, at: 0 },
        { frequency: 932.33, gain: 0.8, at: 0.11 },
        { frequency: 1108.73, gain: 0.85, at: 0.22 },
        { frequency: 1479.98, gain: 1, at: 0.36 },
        { frequency: 739.99, gain: 0.35, at: 0.36 },
        { frequency: 932.33, gain: 0.3, at: 0.36 },
      ],
      shortDecaySec: 0.05,
      ringSec: 0.2,
    },
    done: {
      ...ChimeTone.#office,
      notes: [
        { frequency: 1108.73, gain: 0.8, at: 0 },
        { frequency: 932.33, gain: 0.8, at: 0.1 },
        { frequency: 987.77, gain: 0.8, at: 0.2 },
        { frequency: 739.99, gain: 0.6, at: 0.36 },
        { frequency: 932.33, gain: 0.6, at: 0.36 },
        { frequency: 1108.73, gain: 0.6, at: 0.36 },
        { frequency: 369.99, gain: 0.5, at: 0.36 },
      ],
      shortDecaySec: 0.05,
      ringSec: 0.22,
    },
    hum: {
      ...ChimeTone.#office,
      notes: [
        { frequency: 739.99, gain: 0.8, at: 0 },
        { frequency: 830.61, gain: 0.75, at: 0.09 },
        { frequency: 932.33, gain: 0.8, at: 0.18 },
        { frequency: 1108.73, gain: 0.85, at: 0.27, decaySec: 0.07 },
        { frequency: 932.33, gain: 0.75, at: 0.455 },
        { frequency: 1108.73, gain: 0.8, at: 0.545 },
        { frequency: 1244.51, gain: 0.8, at: 0.64 },
        { frequency: 1479.98, gain: 1, at: 0.78 },
        { frequency: 739.99, gain: 0.35, at: 0.78 },
      ],
      shortDecaySec: 0.045,
      ringSec: 0.17,
    },
    knock: {
      ...ChimeTone.#office,
      notes: [
        { frequency: 932.33, gain: 0.7, at: 0, decaySec: 0.035 },
        { frequency: 932.33, gain: 0.75, at: 0.11, decaySec: 0.035 },
        { frequency: 739.99, gain: 0.8, at: 0.38 },
        { frequency: 1108.73, gain: 1, at: 0.5 },
        { frequency: 739.99, gain: 0.3, at: 0.5 },
      ],
      ringSec: 0.18,
    },
    sparkle: {
      ...ChimeTone.#office,
      notes: [
        { frequency: 739.99, gain: 0.6, at: 0 },
        { frequency: 830.61, gain: 0.66, at: 0.055 },
        { frequency: 932.33, gain: 0.72, at: 0.11 },
        { frequency: 1108.73, gain: 0.8, at: 0.165 },
        { frequency: 1244.51, gain: 0.88, at: 0.22 },
        { frequency: 1479.98, gain: 1, at: 0.3, decaySec: 0.22 },
        { frequency: 932.33, gain: 0.3, at: 0.3, decaySec: 0.22 },
        { frequency: 1108.73, gain: 0.3, at: 0.3, decaySec: 0.22 },
        { frequency: 1864.66, gain: 0.35, at: 0.42 },
      ],
      shortDecaySec: 0.04,
      ringSec: 0.18,
    },
    call: {
      ...ChimeTone.#office,
      notes: [
        { frequency: 1108.73, gain: 0.8, at: 0 },
        { frequency: 932.33, gain: 0.78, at: 0.085 },
        { frequency: 739.99, gain: 0.8, at: 0.17, decaySec: 0.07 },
        { frequency: 739.99, gain: 0.8, at: 0.4 },
        { frequency: 932.33, gain: 0.85, at: 0.485 },
        { frequency: 1108.73, gain: 0.9, at: 0.57 },
        { frequency: 1479.98, gain: 1, at: 0.66 },
      ],
      shortDecaySec: 0.045,
      ringSec: 0.18,
    },
  };
  static readonly sounds: { [key in NoteToneId]: ChimeSound } = {
    ding: {
      attack: 0.008,
      notes: [
        { frequency: 880, at: 0, duration: 0.16, wave: "sine", gain: 0.12 },
        { frequency: 1318.51, at: 0.09, duration: 0.16, wave: "sine", gain: 0.12 },
      ],
    },
    pop: {
      attack: 0.004,
      notes: [{ frequency: 620, glideTo: 310, at: 0, duration: 0.09, wave: "sine", gain: 0.16 }],
    },
    chord: {
      attack: 0.01,
      notes: [
        { frequency: 1046.5, at: 0, duration: 0.22, wave: "sine", gain: 0.08 },
        { frequency: 1318.51, at: 0.07, duration: 0.22, wave: "sine", gain: 0.08 },
        { frequency: 1567.98, at: 0.14, duration: 0.26, wave: "sine", gain: 0.08 },
      ],
    },
    bubble: {
      attack: 0.006,
      notes: [
        { frequency: 360, glideTo: 180, at: 0, duration: 0.1, wave: "sine", gain: 0.16 },
        { frequency: 480, glideTo: 240, at: 0.1, duration: 0.14, wave: "sine", gain: 0.16 },
      ],
    },
    bell: {
      attack: 0.005,
      notes: [
        { frequency: 1046.5, at: 0, duration: 0.45, wave: "sine", gain: 0.1 },
        { frequency: 1046.5 * 2.76, at: 0, duration: 0.22, wave: "sine", gain: 0.03 },
      ],
    },
    marimba: {
      attack: 0.002,
      notes: [
        { frequency: 783.99, at: 0, duration: 0.12, wave: "triangle", gain: 0.14 },
        { frequency: 1046.5, at: 0.1, duration: 0.14, wave: "triangle", gain: 0.14 },
      ],
    },
  };
  static readonly #levels = new Map<SynthToneId, number>();

  static toneOf(saved: string | null | undefined): ChimeToneId {
    return saved && (Object.hasOwn(ChimeTone.sounds, saved) || Object.hasOwn(ChimeTone.synths, saved))
      ? (saved as ChimeToneId)
      : ChimeTone.defaultTone;
  }

  static isSynth(tone: ChimeToneId): tone is SynthToneId {
    return Object.hasOwn(ChimeTone.synths, tone);
  }

  static timelineOf(tone: SynthToneId) {
    const synth = ChimeTone.synths[tone];
    const onsets = synth.notes.map((note, idx) => note.at ?? idx * synth.stepSec);
    const finalAt = Math.max(...onsets);
    return synth.notes.map((note, idx) => ({
      frequency: note.frequency,
      gain: note.gain,
      at: onsets[idx],
      decay: note.decaySec ?? (onsets[idx] === finalAt ? synth.ringSec : synth.shortDecaySec),
    }));
  }

  // The gain that brings the dry mix's peak to `peak`, so a chord-heavy tone plays as loud as a two-note one; the
  // room tail adds little on top of the onsets where the peak sits.
  static levelOf(tone: SynthToneId) {
    const cached = ChimeTone.#levels.get(tone);
    if (cached) return cached;
    const synth = ChimeTone.synths[tone];
    const timeline = ChimeTone.timelineOf(tone);
    const rate = 24_000;
    const length = Math.ceil((Math.max(...timeline.map((note) => note.at)) + 0.15) * rate);
    const phases = timeline.map(() => ({ carrier: 0, modulator: 0, overtone: 0 }));
    let peak = 0;
    for (let idx = 0; idx < length; idx += 1) {
      let sample = 0;
      timeline.forEach((note, noteIdx) => {
        const t = idx / rate - note.at;
        if (t < 0) return;
        const bend = synth.bend > 0 && t < synth.bendSec ? (1 - synth.bend) ** (1 - t / synth.bendSec) : 1;
        const frequency = note.frequency * bend;
        const phase = phases[noteIdx];
        const depth = synth.brightness * note.frequency * Math.exp(-t / 0.06);
        phase.modulator += frequency / rate;
        phase.carrier += (frequency + depth * Math.sin(2 * Math.PI * phase.modulator)) / rate;
        phase.overtone += (2 * frequency) / rate;
        const amp =
          t < synth.attackSec
            ? (note.gain * t) / synth.attackSec
            : note.gain * Math.exp(-(t - synth.attackSec) / note.decay);
        const overtone = synth.overtone * Math.exp(-t / 0.05) * Math.sin(2 * Math.PI * phase.overtone);
        sample += (Math.sin(2 * Math.PI * phase.carrier) + overtone) * amp;
      });
      peak = Math.max(peak, Math.abs(sample));
    }
    const level = peak > 0 ? synth.peak / peak : 1;
    ChimeTone.#levels.set(tone, level);
    return level;
  }

  static lengthOf(tone: ChimeToneId) {
    if (ChimeTone.isSynth(tone))
      return Math.max(...ChimeTone.timelineOf(tone).map((note) => note.at + note.decay * 6)) + ChimeTone.roomSec;
    return Math.max(...ChimeTone.sounds[tone].notes.map((note) => note.at + note.duration)) + ChimeTone.tailSec;
  }
}

import { ChimeTone, type ChimeToneId } from "./chimeTone";

const roomCache = new WeakMap<BaseAudioContext, AudioBuffer>();

const roomOf = (audio: BaseAudioContext) => {
  const cached = roomCache.get(audio);
  if (cached) return cached;
  const { sampleRate } = audio;
  const length = Math.floor(ChimeTone.roomSec * sampleRate);
  const predelay = Math.floor(0.008 * sampleRate);
  const smoothing = 1 - Math.exp((-2 * Math.PI * 4500) / sampleRate);
  const room = audio.createBuffer(2, length, sampleRate);
  for (let channel = 0; channel < 2; channel += 1) {
    const data = room.getChannelData(channel);
    let noise = 0;
    for (let idx = predelay; idx < length; idx += 1) {
      noise += smoothing * (Math.random() * 2 - 1 - noise);
      data[idx] = noise * Math.exp(-(idx - predelay) / sampleRate / 0.085);
    }
  }
  roomCache.set(audio, room);
  return room;
};

// Played live rather than pre-rendered: an OfflineAudioContext render stalls in a background tab, which is where a
// chime usually rings, and the longer the tone the less of it ever came out.
const playSynth = (audio: AudioContext, tone: keyof typeof ChimeTone.synths) => {
  const synth = ChimeTone.synths[tone];
  const start = audio.currentTime + 0.02;
  const master = audio.createGain();
  master.gain.value = ChimeTone.levelOf(tone);
  master.connect(audio.destination);
  const lowpass = audio.createBiquadFilter();
  lowpass.type = "lowpass";
  lowpass.frequency.value = 5000;
  lowpass.Q.value = 0.5;
  const dry = audio.createGain();
  dry.gain.value = 0.92;
  const wet = audio.createGain();
  wet.gain.value = synth.reverb;
  const room = audio.createConvolver();
  room.buffer = roomOf(audio);
  lowpass.connect(dry).connect(master);
  lowpass.connect(room).connect(wet).connect(master);
  for (const note of ChimeTone.timelineOf(tone)) {
    const begin = start + note.at;
    const peakAt = begin + synth.attackSec;
    const carrier = audio.createOscillator();
    const modulator = audio.createOscillator();
    const overtone = audio.createOscillator();
    const depth = audio.createGain();
    const overtoneGain = audio.createGain();
    const amp = audio.createGain();
    for (const [oscillator, multiple] of [
      [carrier, 1],
      [modulator, 1],
      [overtone, 2],
    ] as const) {
      oscillator.frequency.setValueAtTime(note.frequency * (1 - synth.bend) * multiple, begin);
      if (synth.bend > 0)
        oscillator.frequency.exponentialRampToValueAtTime(note.frequency * multiple, begin + synth.bendSec);
    }
    depth.gain.setValueAtTime(synth.brightness * note.frequency, begin);
    depth.gain.setTargetAtTime(0, begin, 0.06);
    overtoneGain.gain.setValueAtTime(synth.overtone, begin);
    overtoneGain.gain.setTargetAtTime(0, begin, 0.05);
    amp.gain.setValueAtTime(0, begin);
    amp.gain.linearRampToValueAtTime(note.gain, peakAt);
    amp.gain.setTargetAtTime(0, peakAt, note.decay);
    modulator.connect(depth).connect(carrier.frequency);
    carrier.connect(amp);
    overtone.connect(overtoneGain).connect(amp);
    amp.connect(lowpass);
    for (const oscillator of [carrier, modulator, overtone]) {
      oscillator.start(begin);
      oscillator.stop(begin + note.decay * 6);
    }
  }
  setTimeout(() => master.disconnect(), ChimeTone.lengthOf(tone) * 1000);
};

export const playChime = (audio: AudioContext, tone: ChimeToneId) => {
  if (ChimeTone.isSynth(tone)) {
    playSynth(audio, tone);
    return;
  }
  const start = audio.currentTime;
  const { attack, notes } = ChimeTone.sounds[tone];
  for (const note of notes) {
    const begin = start + note.at;
    const end = begin + note.duration;
    const oscillator = audio.createOscillator();
    const gain = audio.createGain();
    oscillator.type = note.wave;
    oscillator.frequency.setValueAtTime(note.frequency, begin);
    if (note.glideTo) oscillator.frequency.exponentialRampToValueAtTime(note.glideTo, end);
    gain.gain.setValueAtTime(0.0001, begin);
    gain.gain.exponentialRampToValueAtTime(note.gain, begin + attack);
    gain.gain.exponentialRampToValueAtTime(0.0001, end);
    oscillator.connect(gain).connect(audio.destination);
    oscillator.start(begin);
    oscillator.stop(end + ChimeTone.tailSec);
  }
};

export const previewChime = async (tone: ChimeToneId) => {
  try {
    const audio = new AudioContext();
    await audio.resume();
    if (audio.state === "running") playChime(audio, tone);
    setTimeout(() => void audio.close(), (ChimeTone.lengthOf(tone) + 0.2) * 1000);
  } catch {
    // Autoplay policy: without a user gesture the context stays suspended; a missing preview is fine.
  }
};

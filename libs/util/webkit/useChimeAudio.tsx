"use client";
import { useEffect } from "react";
import { ChimeTone, type ChimeToneId } from "./chimeTone";
import { playChime } from "./playChime";

//? A context left running keeps the device's audio hardware awake, so it is suspended between rings.
const idleSuspendMs = 2000;
let sharedAudio: AudioContext | null = null;
let sharedConsumers = 0;
let suspendTimer: ReturnType<typeof setTimeout> | null = null;
let isListeningUnlock = false;

const scheduleSuspend = (delayMs = idleSuspendMs) => {
  if (suspendTimer) clearTimeout(suspendTimer);
  suspendTimer = setTimeout(() => {
    suspendTimer = null;
    if (sharedAudio?.state === "running") void sharedAudio.suspend().catch(() => undefined);
  }, delayMs);
};

const removeUnlockListeners = () => {
  if (!isListeningUnlock) return;
  isListeningUnlock = false;
  window.removeEventListener("pointerdown", unlockSharedAudio, true);
  window.removeEventListener("keydown", unlockSharedAudio, true);
};

const unlockSharedAudio = () => {
  sharedAudio ??= new AudioContext();
  if (sharedAudio.state === "running") {
    removeUnlockListeners();
    scheduleSuspend();
    return;
  }
  void sharedAudio
    .resume()
    .then(() => {
      if (sharedAudio?.state === "running") {
        removeUnlockListeners();
        scheduleSuspend();
      }
    })
    .catch(() => undefined);
};

const addUnlockListeners = () => {
  if (isListeningUnlock) return;
  isListeningUnlock = true;
  window.addEventListener("pointerdown", unlockSharedAudio, true);
  window.addEventListener("keydown", unlockSharedAudio, true);
};

const acquireAudio = async (): Promise<AudioContext | null> => {
  const audio = sharedAudio;
  if (!audio) return null;
  if (audio.state === "suspended") {
    try {
      await audio.resume();
    } catch {
      return null;
    }
  }
  return audio.state === "running" ? audio : null;
};

const playTone = (audio: AudioContext, tone: ChimeToneId) => {
  playChime(audio, tone);
  scheduleSuspend(Math.max(idleSuspendMs, Math.ceil((ChimeTone.lengthOf(tone) + 0.5) * 1000)));
};

export const useChimeAudio = () => {
  useEffect(() => {
    sharedConsumers += 1;
    if (!sharedAudio) addUnlockListeners();
    return () => {
      sharedConsumers = Math.max(0, sharedConsumers - 1);
      if (sharedConsumers === 0) {
        removeUnlockListeners();
        if (suspendTimer) clearTimeout(suspendTimer);
        suspendTimer = null;
        void sharedAudio?.close().catch(() => undefined);
        sharedAudio = null;
      }
    };
  }, []);
  return { acquireAudio, playTone, scheduleSuspend };
};

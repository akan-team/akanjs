import type { NativePlatform } from "./nativeSupport";

export type NativeState = "full" | "partly" | "none";

export interface NativeLimit {
  platforms: NativePlatform[];
  state: NativeState;
  en: string;
  ko: string;
}

/** What a manifest cannot say: how far a feature goes on a platform once the app runs there. */
export const nativeLimits: Record<string, NativeLimit[]> = {
  accessibility: [
    {
      platforms: ["macos", "windows", "linux", "web"],
      state: "partly",
      en: "`screenReader` is always `null`",
      ko: "`screenReader`는 늘 `null`",
    },
  ],
  badge: [
    { platforms: ["linux"], state: "partly", en: "once the app's package is installed", ko: "패키지로 설치한 뒤부터" },
    {
      platforms: ["web"],
      state: "partly",
      en: "an installed web app of Chrome, Edge or Safari",
      ko: "Chrome, Edge, Safari에 설치한 웹 앱에서만",
    },
  ],
  biometric: [
    {
      platforms: ["windows"],
      state: "partly",
      en: "Windows Hello, with `allowDeviceCredential: true`",
      ko: "Windows Hello, `allowDeviceCredential: true`와 함께",
    },
  ],
  bluetooth: [
    {
      platforms: ["windows"],
      state: "partly",
      en: "a preview; it asks in English before it pairs",
      ko: "미리 보기. 페어링할지는 영어로 묻습니다",
    },
    { platforms: ["linux"], state: "partly", en: "a preview, with BlueZ", ko: "미리 보기. BlueZ가 필요합니다" },
    {
      platforms: ["web"],
      state: "partly",
      en: "Chrome and Edge, with a device the person picks",
      ko: "Chrome과 Edge에서, 사용자가 고른 기기만",
    },
  ],
  "contact-picker": [{ platforms: ["web"], state: "partly", en: "Chrome on Android", ko: "Android의 Chrome에서만" }],
  device: [
    {
      platforms: ["web"],
      state: "partly",
      en: "no `getBattery` in Safari and Firefox",
      ko: "Safari와 Firefox에는 `getBattery`가 없습니다",
    },
  ],
  documents: [
    {
      platforms: ["web"],
      state: "partly",
      en: "Chrome and Edge on a computer",
      ko: "컴퓨터의 Chrome과 Edge에서만",
    },
  ],
  dock: [
    {
      platforms: ["linux"],
      state: "partly",
      en: "whole numbers, once the app's package is installed",
      ko: "패키지로 설치한 뒤부터, 숫자만",
    },
  ],
  "external-view": [
    {
      platforms: ["macos"],
      state: "partly",
      en: "from macOS 14; without `sendKey`, `setMuted`, `loadFailed` and `consoleMessage`",
      ko: "macOS 14부터. `sendKey`, `setMuted`, `loadFailed`, `consoleMessage`가 없습니다",
    },
  ],
  "global-shortcut": [
    { platforms: ["linux"], state: "partly", en: "X11, not Wayland", ko: "X11에서만, Wayland에서는 안 됩니다" },
  ],
  haptics: [
    {
      platforms: ["macos"],
      state: "partly",
      en: "a finger on a Force Touch trackpad; without `vibrate`",
      ko: "Force Touch 트랙패드에 손가락이 닿아 있을 때만. `vibrate`는 없습니다",
    },
    { platforms: ["web"], state: "partly", en: "Chrome on Android", ko: "Android의 Chrome에서만" },
  ],
  http: [
    {
      platforms: ["web"],
      state: "partly",
      en: "the page's `fetch`, with its CORS",
      ko: "CORS를 따르는 페이지의 `fetch`",
    },
  ],
  incoming: [
    {
      platforms: ["macos"],
      state: "partly",
      en: "opened files; shares need a build signed with `--sign`",
      ko: "연 파일은 됩니다. 공유는 `--sign`으로 서명한 빌드에서만 받습니다",
    },
    {
      platforms: ["windows", "linux"],
      state: "partly",
      en: "opened files, no shares",
      ko: "연 파일만 받고 공유는 받지 않습니다",
    },
    {
      platforms: ["web"],
      state: "partly",
      en: "an installed web app of Chrome or Edge",
      ko: "Chrome이나 Edge에 설치한 웹 앱에서만",
    },
  ],
  health: [{ platforms: ["android"], state: "partly", en: "Android 14 and newer", ko: "Android 14부터" }],
  "local-network": [
    {
      platforms: ["windows", "linux", "web"],
      state: "none",
      en: "only the two permission calls answer",
      ko: "권한 호출 둘만 답합니다",
    },
  ],
  "local-notifications": [
    { platforms: ["windows"], state: "partly", en: "without `group` and `sound`", ko: "`group`과 `sound`가 없습니다" },
    {
      platforms: ["linux"],
      state: "partly",
      en: "while the app runs, without `group` and typed answers",
      ko: "앱이 켜져 있는 동안만. `group`과 글 입력이 없습니다",
    },
    {
      platforms: ["web"],
      state: "partly",
      en: "while the page is open, its picture in Chrome and Edge alone, without `buttons`, `group` and `sound`",
      ko: "페이지가 열려 있는 동안만. 사진은 Chrome과 Edge만 보여 주고, `buttons`, `group`, `sound`는 없습니다",
    },
  ],
  "media-session": [
    {
      platforms: ["ios", "macos", "windows", "linux", "web"],
      state: "full",
      en: "`navigator.mediaSession` itself",
      ko: "`navigator.mediaSession` 그대로",
    },
  ],
  nfc: [{ platforms: ["web"], state: "partly", en: "Chrome on Android", ko: "Android의 Chrome에서만" }],
  push: [
    {
      platforms: ["web"],
      state: "partly",
      en: "Web Push, through `usePushNotification`",
      ko: "`usePushNotification`이 쓰는 Web Push",
    },
  ],
  recording: [
    {
      platforms: ["ios", "macos", "windows", "linux"],
      state: "full",
      en: "`getUserMedia` itself",
      ko: "`getUserMedia` 그대로",
    },
    {
      platforms: ["web"],
      state: "partly",
      en: "while the browser keeps the page",
      ko: "브라우저가 페이지를 살려 둘 때만",
    },
  ],
  schedule: [
    {
      platforms: ["macos", "windows", "linux"],
      state: "partly",
      en: "while the app runs",
      ko: "앱이 켜져 있는 동안만",
    },
  ],
  screen: [
    {
      platforms: ["linux"],
      state: "partly",
      en: "no `getCursorPoint` on Wayland",
      ko: "Wayland에는 `getCursorPoint`가 없습니다",
    },
  ],
  "screen-orientation": [
    {
      platforms: ["web"],
      state: "partly",
      en: "`lock` only in full screen or an installed web app",
      ko: "`lock`은 전체 화면이나 설치한 웹 앱에서만",
    },
  ],
  "secure-storage": [
    {
      platforms: ["linux"],
      state: "partly",
      en: "with a keyring, without `setLocked` and `getLocked`",
      ko: "키링이 있어야 하고 `setLocked`와 `getLocked`가 없습니다",
    },
  ],
  share: [
    { platforms: ["windows"], state: "partly", en: "from Windows 11 22H2", ko: "Windows 11 22H2부터" },
    { platforms: ["linux"], state: "none", en: "`canShare` answers false", ko: "`canShare`가 false로 답합니다" },
    { platforms: ["web"], state: "partly", en: "not in Firefox on a computer", ko: "컴퓨터의 Firefox에서는 안 됩니다" },
  ],
  "splash-screen": [
    {
      platforms: ["macos", "windows", "linux", "web"],
      state: "none",
      en: "no splash, and the call ends at once",
      ko: "스플래시가 없고 호출은 바로 끝납니다",
    },
  ],
  "store-review": [
    {
      platforms: ["android"],
      state: "partly",
      en: "the store page; the sheet needs `ask`",
      ko: "스토어 페이지만 엽니다. 창은 `ask`가 있어야 합니다",
    },
    {
      platforms: ["macos", "windows"],
      state: "partly",
      en: "an app that came from the store",
      ko: "스토어에서 받은 앱에서만",
    },
  ],
  transfers: [
    {
      platforms: ["macos", "windows", "linux"],
      state: "partly",
      en: "while the app runs",
      ko: "앱이 켜져 있는 동안만",
    },
  ],
  tray: [
    {
      platforms: ["linux"],
      state: "partly",
      en: "a desktop that shows tray icons; plain GNOME does not",
      ko: "트레이 아이콘을 보여 주는 데스크톱에서만. 기본 GNOME은 보여 주지 않습니다",
    },
  ],
  volume: [{ platforms: ["linux"], state: "partly", en: "with `pactl` installed", ko: "`pactl`이 있어야 합니다" }],
  widget: [
    {
      platforms: ["android"],
      state: "partly",
      en: "without symbols, pictures and controls",
      ko: "심볼, 그림, 컨트롤이 없습니다",
    },
  ],
};

/** Calls a manifest lists where they do nothing, never come, or answer `UNSUPPORTED`. */
export const nativeIdleCalls: Record<string, Record<string, NativePlatform[]>> = {
  app: {
    setBackEnabled: ["macos", "windows", "linux"],
    backButton: ["ios", "macos", "windows", "linux"],
    backProgress: ["macos", "windows", "linux"],
  },
  autostart: { openSettings: ["linux"] },
  browser: { finished: ["macos", "windows", "linux"] },
  "external-view": { loadFailed: ["macos"], consoleMessage: ["macos", "linux"] },
  "local-notifications": { createChannel: ["ios", "macos", "windows", "linux", "web"] },
  opener: { openSettings: ["linux"] },
};

/** Calls that belong to some platforms alone, so a feature without them is still whole on the others. */
export const nativeOwnCalls: Record<string, string[]> = {
  app: ["answerBeforeQuit", "setBackEnabled", "backButton", "backProgress", "beforeQuit", "serverState"],
  "app-state": ["memoryWarning"],
  appearance: ["setThemeColor"],
  bluetooth: ["pickDevice"],
  camera: ["takeRestored"],
  "file-picker": ["takeRestored"],
  incoming: ["setTargets"],
  "local-network": ["pickService"],
  "local-notifications": ["createChannel"],
  push: ["connect", "revoked"],
  "store-review": ["openPage"],
  updates: ["setChannel"],
  widget: ["requestPin", "setControl"],
};

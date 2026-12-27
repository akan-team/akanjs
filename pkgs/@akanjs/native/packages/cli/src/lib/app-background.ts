/** @internal What an app does while nobody looks at it: each name brings its own plugins and iOS background modes, and nothing else. */
export interface AppBackground {
  plugins: readonly string[];
  backgroundModes: readonly string[];
  /** What the stores ask of an app that ships it. */
  duties: Readonly<Partial<Record<"ios" | "android", string>>>;
}

/** @internal */
export type AppBackgroundName = "audio" | "bluetooth" | "location" | "places" | "recording" | "schedule" | "transfers";

/** @internal */
export const APP_BACKGROUND: Readonly<Record<AppBackgroundName, AppBackground>> = {
  // The web views play on by themselves where they may; Android's has no media session, and no service to play in.
  audio: {
    plugins: ["media-session"],
    backgroundModes: ["audio"],
    duties: {
      ios: "App Review (2.5.4) lets an app keep the audio background mode only for sound its user hears: show in the review notes where it plays on with the app closed.",
      android:
        "Play Console > App content > Foreground service permissions asks for the media playback service: what it plays, and a video of a user who starts it.",
    },
  },
  bluetooth: {
    plugins: ["account", "bluetooth", "bluetooth-background"],
    backgroundModes: [],
    duties: {
      ios: "App Review (2.5.4) asks why the app needs the bluetooth-central background mode: say in the review notes which device its user connects and what comes from it, and send a video if the reviewer cannot have one.",
      android:
        "Play Console > App content > Foreground service permissions asks for the connected device service: which device the user connects, and a video of it.",
    },
  },
  location: {
    plugins: ["account", "geolocation", "track"],
    backgroundModes: [],
    duties: {
      ios: "App Review (2.5.4) asks why the app needs the location background mode: say in the review notes what its user starts, and where.",
      android:
        "Play Console > App content > Foreground service permissions asks for the location service: what the user starts, and a video of it.",
    },
  },
  places: {
    plugins: ["account", "background", "places"],
    backgroundModes: [],
    duties: {
      ios: "App Review asks why the app needs the location at all times: say in the review notes what happens at a place, and show it.",
      android:
        "Play Console > App content > Location permissions asks for the background location: a form, a video, a notice in the app before the question, and a privacy policy that names it. Google refuses it where the app works without.",
    },
  },
  // The page's own getUserMedia records. WebKit keeps a page with a live track running, if the app has the audio mode.
  recording: {
    plugins: ["recording"],
    backgroundModes: ["audio"],
    duties: {
      ios: "App Review (2.5.4) asks why the app needs the audio background mode: say in the review notes what its user records, and where.",
      android:
        "Play Console > App content > Foreground service permissions asks for the microphone service: what the user records, and a video of it.",
    },
  },
  schedule: { plugins: ["account", "background", "schedule"], backgroundModes: [], duties: {} },
  // http: the URL and header rules its native code shares with transfers. filesystem: the page's way to the files.
  transfers: {
    plugins: ["http", "filesystem", "account", "transfers"],
    backgroundModes: [],
    duties: {
      android:
        "Google Play lets an app give a transfer a title (a user-initiated job) only when its user asked for that transfer.",
    },
  },
};

/** @internal */
export interface AppBackgroundSettings {
  plugins: string[];
  backgroundModes: string[];
}

/** @internal */
export function appBackgroundSettings(names: readonly AppBackgroundName[]): AppBackgroundSettings {
  const parts = names.map((name) => APP_BACKGROUND[name]);
  return {
    plugins: [...new Set(parts.flatMap((part) => part.plugins))],
    backgroundModes: [...new Set(parts.flatMap((part) => part.backgroundModes))],
  };
}

/** @internal What an app does while nobody looks at it: each name brings its own plugins and iOS background modes, and nothing else. */
export interface AppBackground {
  plugins: readonly string[];
  backgroundModes: readonly string[];
  /** What the stores ask of an app that ships it. */
  duties: Readonly<Record<"ios" | "android", string>>;
}

/** @internal */
export type AppBackgroundName = "audio";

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

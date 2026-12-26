import { definePlugin } from "../../../packages/core/src/index.ts";

export type MediaSessionActionName =
  | "play"
  | "pause"
  | "stop"
  | "previoustrack"
  | "nexttrack"
  | "seekbackward"
  | "seekforward"
  | "seekto";

/** What the media controls show; every update replaces the one before. */
export interface MediaSessionState {
  playing: boolean;
  title: string;
  artist: string;
  album: string;
  /** An https: address, or a data: URL. */
  artwork?: string;
  /** The buttons the controls offer. */
  actions: MediaSessionActionName[];
  /** Seconds; left out for a live stream. */
  duration?: number;
  /** Seconds, at the time of the call. */
  position: number;
  /** How fast `position` moves on; 0 while the sound waits for data. */
  rate: number;
}

export interface MediaSessionAction {
  action: MediaSessionActionName;
  /** Seconds, for `seekto`. */
  seekTime?: number;
}

export interface MediaSessionApi {
  /**
   * The first update with `playing: true` starts the foreground service that keeps the sound going, so the app has to
   * be in front then. Ten minutes after the last sound the controls and the service go by themselves.
   */
  update(state: MediaSessionState): Promise<void>;
  /** Takes the controls away and ends the service. */
  stop(): Promise<void>;
}

export interface MediaSessionEvents {
  /** A button of the lock screen, the notification, a headset or a car; `pause` too when the headphones are pulled out. */
  action: MediaSessionAction;
}

/**
 * Android's half of `navigator.mediaSession`, which its WebView leaves out. A page calls neither method: it plays an
 * `<audio>` and fills in `navigator.mediaSession` as in a browser, and the script the shell puts before the page
 * (src/page.ts) does the rest. iOS and the desktops have a media session of their own in the web view.
 */
export const mediaSession = definePlugin<MediaSessionApi, MediaSessionEvents>("media-session", {
  methods: ["update", "stop"],
  events: ["action"],
});

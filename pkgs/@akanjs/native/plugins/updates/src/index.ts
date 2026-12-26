import { createLiveValue, definePlugin, isAkanNativeError } from "../../../packages/core/src/index.ts";
import { useLiveValue } from "../../../packages/react/src/index.ts";

/**
 * Over-the-air updates. On iOS and Android they replace the web bundle (UP-2); the native code
 * stays, so a bundle only runs in a binary with the same native API (UP-3, `nativeApi`). On macOS,
 * Windows and Linux they replace the whole app (UP-1): the app looks for a release and downloads it by itself, and
 * installs it as it quits, unless `updates.automatic` is false. Releases are made with
 * `akan-native update publish <platform>` and signed with the key of `akan-native update keygen`.
 *
 * A new bundle first runs on trial: the app calls notifyReady() once it works. A trial that does
 * not confirm within `updates.readyTimeout` (akan-native.config.ts, default 10 s; on a phone only the time in
 * front counts) is rolled back to the previous bundle. So is one that ended before that, closed or crashed, in
 * three starts. On a desktop app that carries a server, the trial also waits for that server to answer and stay up.
 */
export interface UpdateState {
  /** The downloaded bundle running now; null = the one inside the app. */
  bundle: string | null;
  /** Its sequence (publish time, seconds); for the app's own bundle, the app's build time (`embeddedSequence`). */
  sequence: number;
  /**
   * Downloaded and verified, runs at the next launch or after apply(). Desktop: the app installs it as it quits, unless
   * `updates.automatic` is false.
   */
  pending: string | null;
  /**
   * Running for the first time: call notifyReady() once the app works, or it is rolled back. Desktop: also while it is
   * being rolled back, until the app restarts into the previous release.
   */
  trial: boolean;
  /** The last bundle that was rolled back, if any. */
  rolledBack: string | null;
  /** The manifest channel (akan-native.config.ts `updates.channel`). */
  channel: string;
  /** What this binary provides natively (UP-3); bundles for another value are ignored. */
  nativeApi: string | null;
}

export interface UpdateCheck {
  /**
   * A newer bundle for this binary exists (not rolled back before). Desktop: never the release on trial or this
   * binary's own, nothing while a rollback is under way, nor one whose server presence differs from this app's.
   */
  available: boolean;
  bundle: string | null;
  /** The app version it was published with. */
  version: string | null;
  sequence: number | null;
  /** Bytes still to download; files the running bundle already has are copied. */
  downloadSize: number | null;
}

export interface UpdateProgress {
  received: number;
  total: number;
}

export interface UpdatesApi {
  getState(): Promise<UpdateState>;
  /**
   * Fetches and verifies the signed manifest. Rejects NOT_FOUND when nothing is published and INTERNAL for a bad
   * signature or, on a phone with `retryable`, for a line that was lost.
   */
  check(): Promise<UpdateCheck>;
  /**
   * Downloads and verifies the latest bundle; it runs at the next launch (or apply()). Desktop: rejects NOT_ALLOWED
   * while a rollback is under way, and a call while a download runs, the app's own included, is answered with it. A
   * phone's rejection is `retryable` when the line was lost, and the next call goes on with the files it has.
   */
  download(): Promise<{ bundle: string }>;
  /**
   * Phones: reloads the page into the downloaded bundle now (on trial). Desktop: replaces the app with the download and
   * relaunches it (on trial); rejects NOT_ALLOWED while the running release is on trial or being rolled back. Rejects
   * NOT_FOUND without a download.
   */
  apply(): Promise<void>;
  /** The running bundle works: keep it. Call it once the app has started; harmless otherwise. */
  notifyReady(): Promise<void>;
  /**
   * Phones: back to the app's own bundle from the next launch on. Desktop: drops the download and forgets the refused
   * releases; the running app stays, a trial keeps its record, and setChannel()'s channel stays set.
   */
  reset(): Promise<void>;
  /**
   * Desktop: the manifest this app reads from now on, over the built `updates.channel` until set back with `null` —
   * a server that moves this device between a pilot and a stable channel. The name follows `updates.channel`'s rule,
   * and a download of the channel left is dropped. A release older than the running one is never taken, so a device
   * leaving a pilot channel stays on its pilot build until the other channel passes it.
   */
  setChannel(args: { channel: string | null }): Promise<void>;
}

export interface UpdatesEvents {
  progress: UpdateProgress;
}

export const updates = definePlugin<UpdatesApi, UpdatesEvents>("updates", {
  methods: ["getState", "check", "download", "apply", "notifyReady", "reset", "setChannel"],
  events: ["progress"],
});

/**
 * notifyReady() where updates exist, nothing elsewhere (web, apps without updates configured).
 * Call it once the app has rendered.
 */
export async function markReady(): Promise<void> {
  if (!updates.isSupported("notifyReady")) return;
  try {
    await updates.notifyReady();
  } catch (error) {
    if (!isAkanNativeError(error, "UNSUPPORTED")) throw error;
  }
}

const state = createLiveValue<UpdateState | null>(null, (set) => {
  if (updates.isSupported("getState")) updates.getState().then(set, () => set(null));
});

/** The update state, refreshed after download/apply through `refresh()`. null where updates do not exist. */
export function useUpdateState(): { state: UpdateState | null; refresh: () => Promise<void> } {
  const value = useLiveValue(state);
  return {
    state: value,
    refresh: async () => {
      if (updates.isSupported("getState")) state.set(await updates.getState());
    },
  };
}

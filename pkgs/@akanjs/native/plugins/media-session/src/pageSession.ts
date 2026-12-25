import type { MediaSessionAction, MediaSessionActionName, MediaSessionState } from "./index.ts";
import { artworkForShell, PageMetadata, pickArtwork } from "./pageMetadata.ts";
import { SoundingMedia } from "./soundingMedia.ts";

const ACTIONS: readonly MediaSessionActionName[] = [
  "play",
  "pause",
  "stop",
  "previoustrack",
  "nexttrack",
  "seekbackward",
  "seekforward",
  "seekto",
];
/** The rest of the standard's actions: a page may set them, and Android's media controls have no button for them. */
const OTHER_ACTIONS: readonly string[] = [
  "skipad",
  "togglemicrophone",
  "togglecamera",
  "togglescreenshare",
  "hangup",
  "previousslide",
  "nextslide",
  "enterpictureinpicture",
  "voiceactivity",
];
/** HTMLMediaElement.HAVE_FUTURE_DATA */
const HAVE_FUTURE_DATA = 3;

/** The part of the plugin a page needs; tests give their own. */
export interface MediaSessionHost {
  update(state: MediaSessionState): Promise<void>;
  stop(): Promise<void>;
  listen(event: "action", listener: (action: MediaSessionAction) => void): () => void;
}

interface Position {
  duration: number;
  position: number;
  rate: number;
  /** performance.now() when `position` was true. */
  at: number;
}

const warn = (error: unknown) => console.warn("[akan-native] media-session:", error);

/** `navigator.mediaSession` for a web view that has none: what the page says and plays goes to the shell's controls. */
export class PageSession {
  readonly #host: MediaSessionHost;
  readonly #media: SoundingMedia;
  readonly #handlers = new Map<string, MediaSessionActionHandler>();
  #metadata: PageMetadata | null = null;
  #declared: MediaSessionPlaybackState = "none";
  #position: Position | null = null;
  #artwork: { src: string; sent?: string } | null = null;
  #playing = false;
  #live = false;
  #ending = false;
  #scheduled = false;

  static install(w: Window & typeof globalThis, host: MediaSessionHost): PageSession {
    const session = new PageSession(w, host);
    Object.defineProperty(w, "MediaMetadata", { value: PageMetadata, writable: true, configurable: true });
    Object.defineProperty(w.navigator, "mediaSession", { value: session, configurable: true, enumerable: true });
    return session;
  }

  private constructor(w: Window & typeof globalThis, host: MediaSessionHost) {
    this.#host = host;
    this.#media = new SoundingMedia(w, () => this.#schedule());
  }

  get metadata(): MediaMetadata | null {
    return this.#metadata;
  }
  set metadata(metadata: MediaMetadata | null) {
    if (metadata !== null && !(metadata instanceof PageMetadata))
      throw new TypeError("Failed to set the 'metadata' property on 'MediaSession': not of type 'MediaMetadata'.");
    if (this.#metadata) this.#metadata.onChange = null;
    this.#metadata = metadata;
    if (metadata) metadata.onChange = () => this.#schedule();
    this.#schedule();
  }

  get playbackState(): MediaSessionPlaybackState {
    return this.#declared;
  }
  set playbackState(state: MediaSessionPlaybackState) {
    if (!["none", "paused", "playing"].includes(state)) return;
    this.#declared = state;
    this.#ending = state === "none";
    this.#schedule();
  }

  setActionHandler(action: string, handler: MediaSessionActionHandler | null): void {
    if (!(ACTIONS as readonly string[]).includes(action) && !OTHER_ACTIONS.includes(action))
      throw new TypeError(
        `Failed to execute 'setActionHandler' on 'MediaSession': The provided value '${action}' is not a valid enum value of type MediaSessionAction.`,
      );
    if (handler) this.#handlers.set(action, handler);
    else this.#handlers.delete(action);
    this.#schedule();
  }

  setPositionState(state: MediaPositionState = {}): void {
    const { duration, position = 0, playbackRate: rate = 1 } = state;
    if (duration === undefined && state.position === undefined && state.playbackRate === undefined)
      this.#position = null;
    else if (duration === undefined || !(duration >= 0) || !(position >= 0 && position <= duration) || !rate)
      throw new TypeError(
        "Failed to execute 'setPositionState' on 'MediaSession': it takes a duration, a position within it and a playbackRate other than 0.",
      );
    else this.#position = { duration, position, rate, at: performance.now() };
    this.#schedule();
  }

  #schedule(): void {
    if (this.#scheduled) return;
    this.#scheduled = true;
    setTimeout(() => {
      this.#scheduled = false;
      this.#tell();
    }, 0);
  }

  #tell(): void {
    const playing = this.#media.heard || this.#declared === "playing";
    if (playing) this.#ending = false;
    this.#keepPosition(playing);
    if (!this.#live) {
      if (!playing) return;
      this.#live = true;
      this.#host.listen("action", (action) => this.#act(action));
    }
    if (this.#ending) {
      this.#ending = false;
      this.#host.stop().catch(warn);
      return;
    }
    this.#host
      .update(this.#state(playing))
      .catch((error: unknown) => warn(`the sound may stop when the app leaves the screen: ${String(error)}`));
  }

  /** A position the page told runs on while it plays, and stands from the moment it stops. */
  #keepPosition(playing: boolean): void {
    const told = this.#position;
    if (told) {
      const now = performance.now();
      const since = this.#playing ? ((now - told.at) / 1000) * told.rate : 0;
      this.#position = { ...told, position: Math.min(Math.max(told.position + since, 0), told.duration), at: now };
    }
    this.#playing = playing;
  }

  #state(playing: boolean): MediaSessionState {
    const { current } = this.#media;
    const { title, artist = "", album = "" } = this.#metadata ?? {};
    const artwork = this.#cover();
    const duration = this.#position ? this.#position.duration : current?.duration;
    const moving = playing && !(current && !current.paused && current.readyState < HAVE_FUTURE_DATA);
    return {
      playing,
      title: title || document.title,
      artist,
      album,
      ...(artwork ? { artwork } : {}),
      actions: ACTIONS.filter((action) => this.#handlers.has(action) || this.#answersItself(action)),
      ...(Number.isFinite(duration) ? { duration } : {}),
      position: this.#position ? this.#position.position : (current?.currentTime ?? 0),
      rate: moving ? (this.#position?.rate ?? current?.playbackRate ?? 1) : 0,
    };
  }

  /** What a browser does for a page that set no handler. */
  #answersItself(action: MediaSessionActionName): boolean {
    const { current } = this.#media;
    if (!current) return false;
    return action === "play" || action === "pause" || (action === "seekto" && Number.isFinite(current.duration));
  }

  #cover(): string | undefined {
    const src = this.#metadata ? pickArtwork(this.#metadata.artwork) : undefined;
    if (src === undefined) {
      this.#artwork = null;
      return undefined;
    }
    if (this.#artwork?.src !== src) {
      const artwork: { src: string; sent?: string } = { src };
      this.#artwork = artwork;
      artworkForShell(src).then(
        (sent) => {
          artwork.sent = sent;
          if (this.#artwork === artwork) this.#schedule();
        },
        () => warn(`the artwork ${src.slice(0, 200)} did not load`),
      );
    }
    return this.#artwork?.sent;
  }

  #act({ action, seekTime }: MediaSessionAction): void {
    const handler = this.#handlers.get(action);
    const { current } = this.#media;
    if (handler) handler({ action, ...(seekTime === undefined ? {} : { seekTime }) });
    else if (action === "play") current?.play().catch(warn);
    else if (action === "pause" || action === "stop") this.#media.pause();
    else if (action === "seekto" && current && seekTime !== undefined) current.currentTime = seekTime;
  }
}

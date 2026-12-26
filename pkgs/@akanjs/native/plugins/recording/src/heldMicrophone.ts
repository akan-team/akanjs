import type { RecordingOptions } from "./index.ts";

/** The part of the plugin a page needs; tests give their own. */
export interface RecordingHost {
  begin(options: RecordingOptions): Promise<void>;
  end(): Promise<void>;
}

const warn = (error: unknown) =>
  console.warn(`[akan-native] recording: it may go silent when the app leaves the screen: ${String(error)}`);

/** The page's live microphone tracks, clones included: the shell is told of the first one and of the end of the last. */
export class HeldMicrophone {
  readonly #host: RecordingHost;
  readonly #document: Document;
  readonly #live = new Set<MediaStreamTrack>();

  static install(w: Window & typeof globalThis, host: RecordingHost): void {
    const held = new HeldMicrophone(w.document, host);
    held.#watchDevices(w.MediaDevices.prototype);
    held.#watchTracks(w.MediaStreamTrack.prototype);
    held.#watchStreams(w.MediaStream.prototype);
  }

  private constructor(document: Document, host: RecordingHost) {
    this.#document = document;
    this.#host = host;
  }

  #watchDevices(devices: MediaDevices): void {
    const hold = (stream: MediaStream) => this.#holdAll(stream);
    const { getUserMedia } = devices;
    devices.getUserMedia = async function (this: MediaDevices, constraints) {
      const stream = await getUserMedia.call(this, constraints);
      hold(stream);
      return stream;
    };
  }

  #watchTracks(tracks: MediaStreamTrack): void {
    const isHeld = (track: MediaStreamTrack) => this.#live.has(track);
    const hold = (track: MediaStreamTrack) => this.#hold(track);
    const letGo = (track: MediaStreamTrack) => this.#letGo(track);
    const { stop, clone } = tracks;
    // stop() sends no "ended": that one is for a microphone that went away by itself.
    tracks.stop = function (this: MediaStreamTrack) {
      stop.call(this);
      letGo(this);
    };
    tracks.clone = function (this: MediaStreamTrack) {
      const copy = clone.call(this);
      if (isHeld(this)) hold(copy);
      return copy;
    };
  }

  #watchStreams(streams: MediaStream): void {
    const isHeld = (stream: MediaStream) => stream.getAudioTracks().some((track) => this.#live.has(track));
    const hold = (stream: MediaStream) => this.#holdAll(stream);
    const { clone } = streams;
    streams.clone = function (this: MediaStream) {
      const copy = clone.call(this);
      if (isHeld(this)) hold(copy);
      return copy;
    };
  }

  #holdAll(stream: MediaStream): void {
    for (const track of stream.getAudioTracks()) this.#hold(track);
  }

  #hold(track: MediaStreamTrack): void {
    if (track.readyState === "ended" || this.#live.has(track)) return;
    this.#live.add(track);
    track.addEventListener("ended", () => this.#letGo(track));
    if (this.#live.size === 1) this.#host.begin({ title: this.#document.title }).catch(warn);
  }

  #letGo(track: MediaStreamTrack): void {
    if (this.#live.delete(track) && !this.#live.size) this.#host.end().catch(warn);
  }
}

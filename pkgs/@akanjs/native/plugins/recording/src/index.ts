import { definePlugin } from "../../../packages/core/src/index.ts";

export interface RecordingOptions {
  /** What the notification says. */
  title: string;
}

export interface RecordingApi {
  /** Starts the foreground service without which Android gives an app behind others silence. The app has to be in front. */
  begin(options: RecordingOptions): Promise<void>;
  end(): Promise<void>;
}

/**
 * Lets a recording go on behind other apps on Android. A page calls neither method: it asks for the microphone with
 * `getUserMedia` as in a browser, and the script the shell puts before the page (src/page.ts) holds the service for as
 * long as a track of it is live. On iOS the `audio` background mode does the same for the web view.
 */
export const recording = definePlugin<RecordingApi>("recording", { methods: ["begin", "end"] });

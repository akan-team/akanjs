import { definePlugin } from "../../../packages/core/src/index.ts";

/** A place on the way, as the geolocation plugin tells it: meters, degrees, m/s. `null` where the phone does not know. */
export interface TrackPoint {
  latitude: number;
  longitude: number;
  /** Radius of 68% confidence around latitude/longitude. */
  accuracy: number;
  altitude: number | null;
  altitudeAccuracy: number | null;
  /** Clockwise from true north. */
  heading: number | null;
  speed: number | null;
  /** When it was taken, ms since the Unix epoch. */
  timestamp: number;
}

export interface TrackOptions {
  /** What the user started, in their words. Android shows it in a notification for as long as it records. */
  title: string;
  /** Meters between two points, at least. Default 10. */
  distance?: number;
  /** Goes on with the points of the last track, one the system ended for example. Default false: they are deleted, sent or not. */
  append?: boolean;
}

export interface TrackState {
  recording: boolean;
  /** When the track began, ms since the Unix epoch. Absent when there is none. */
  since?: number;
  /** How many points it has so far. */
  count: number;
}

export interface TrackPointsOptions {
  /** Only points taken after this time, ms since the Unix epoch. */
  after?: number;
  /** Default and most 5000: ask again with `after` when that many came. */
  limit?: number;
}

/**
 * Records where the phone goes, also while the app is not on the screen. The user starts it on the screen and sees that
 * it runs: the location mark of iOS, a notification on Android. "While in use" is permission enough. The points are in
 * a file of the app until the next track or a sign-out, which ends the track as well, and go to the `positions` handler
 * of the app's background.ts about once a minute.
 *
 * iOS ends it when the user swipes the app away, Android goes on until `stop()`.
 */
export interface TrackApi {
  /** Asks for the location permission when it was never asked. Rejects with PERMISSION_DENIED without it. */
  start(options: TrackOptions): Promise<void>;
  /** The points stay until the next track begins or the user signs out. What `positions` then fails to take goes when the app is opened next. */
  stop(): Promise<void>;
  getState(): Promise<TrackState>;
  points(options?: TrackPointsOptions): Promise<{ points: TrackPoint[] }>;
}

export interface TrackEvents {
  /** Each new point, for a page that draws it. What came while no page was on the screen is in `points()`. */
  point: TrackPoint;
}

export const track = definePlugin<TrackApi, TrackEvents>("track", {
  methods: ["start", "stop", "getState", "points"],
  events: ["point"],
});

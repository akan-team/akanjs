// macOS: CLLocationManager in the shell (native/desktop/src/location.rs), with iOS's answers. The manifest leaves Windows
// and Linux to the page's own navigator.geolocation, which WKWebView refuses.
import { AkanNativeError } from "../../../packages/core/src/index.ts";
import { defineDesktopPlugin, type DesktopContext, type NativeEvent } from "../../../packages/desktop/src/plugin.ts";
import { positionOptions } from "./common.ts";
import type { GeolocationApi, GeolocationError, GeolocationEvents, LocationPermission, Position } from "./index.ts";

/** CLError: 0 no position yet, and Core Location keeps trying; 1 refused. */
const NOT_YET = 0;
const REFUSED = 1;
const LONGEST_TIMEOUT = 86_400_000;

interface ShellStatus {
  status: number;
  precise: boolean;
  enabled: boolean;
}

interface LocationEvent extends NativeEvent {
  event: "position" | "error" | "permission";
  watch?: boolean;
  position?: Position;
  code?: number;
  message?: string;
}

/** CLAuthorizationStatus: 0 notDetermined, 1 restricted, 2 denied, 3 and 4 authorized. */
export function locationPermission({ status, precise, enabled }: ShellStatus): LocationPermission {
  if (!enabled || status === 1 || status === 2) return { location: "denied", precise: null };
  return status === 0 ? { location: "prompt", precise: null } : { location: "granted", precise };
}

const refused = () => new AkanNativeError("PERMISSION_DENIED", "location access was denied");

const ask = async (op: "location.status" | "location.request", ctx: DesktopContext) =>
  locationPermission((await ctx.shell(op)) as ShellStatus);

/** The state after the prompt, or the current one when there is nothing to ask. */
const permission = async (ctx: DesktopContext) => {
  const now = await ask("location.status", ctx);
  return now.location === "prompt" ? ask("location.request", ctx) : now;
};

const allowed = async (ctx: DesktopContext) => {
  if ((await permission(ctx)).location !== "granted") throw refused();
};

interface Waiting {
  high: boolean;
  settle(answer: Position | AkanNativeError): void;
}

type Watched = "position" | "highAccuracyPosition";

export function createDesktopGeolocation() {
  /** The getCurrentPosition calls that share one request to Core Location; `asked` is its accuracy. */
  const waiting = new Set<Waiting>();
  let asked: { high: boolean } | null = null;
  const listeners = new Map<Watched, (position: Position) => void>();
  let report: ((error: GeolocationError) => void) | null = null;
  let toldRefused = false;

  const settleAll = (answer: Position | AkanNativeError) => {
    asked = null;
    for (const call of [...waiting]) call.settle(answer);
  };

  const tell = (error: AkanNativeError) => {
    if (error.code === "PERMISSION_DENIED") {
      if (toldRefused) return;
      toldRefused = true;
    }
    report?.({ code: error.code, message: error.message });
  };

  const onePosition = (high: boolean, timeout: number, ctx: DesktopContext) =>
    new Promise<Position>((resolve, reject) => {
      const leave = (error: AkanNativeError) => {
        call.settle(error);
        if (waiting.size || !asked) return;
        asked = null;
        void ctx.shell("location.stop", { watch: false }).catch(() => {});
      };
      const timer = setTimeout(
        () => leave(new AkanNativeError("NOT_FOUND", `no position within ${timeout} ms`)),
        Math.min(timeout, LONGEST_TIMEOUT),
      );
      const call: Waiting = {
        high,
        settle: (answer) => {
          clearTimeout(timer);
          waiting.delete(call);
          if (answer instanceof AkanNativeError) reject(answer);
          else resolve(answer);
        },
      };
      waiting.add(call);
      ctx.signal?.addEventListener("abort", () => leave(new AkanNativeError("CANCELLED", "the page gave up")));
      if (asked && (asked.high || !high)) return;
      asked = { high };
      ctx.shell("location.start", { watch: false, high }).catch((error) => settleAll(AkanNativeError.from(error)));
    });

  /** Starts, retunes or stops the one watch behind both events. */
  const updateWatch = async (ctx: DesktopContext) => {
    try {
      if (listeners.size) await allowed(ctx);
      toldRefused = false;
      if (!listeners.size) await ctx.shell("location.stop", { watch: true });
      else await ctx.shell("location.start", { watch: true, high: listeners.has("highAccuracyPosition") });
    } catch (error) {
      tell(AkanNativeError.from(error));
    }
  };

  const heard = ({ event, watch, position, code, message }: LocationEvent, ctx: DesktopContext) => {
    if (event === "permission") {
      if (listeners.size) void updateWatch(ctx);
      return;
    }
    if (position) {
      if (!watch) return settleAll(position);
      for (const emit of listeners.values()) emit(position);
      return;
    }
    const error = code === REFUSED ? refused() : new AkanNativeError("NOT_FOUND", `no position: ${message}`);
    if (!watch) settleAll(error);
    else if (code !== NOT_YET) tell(error);
  };

  const watched = (event: Watched) => (emit: (position: Position) => void, ctx: DesktopContext) => {
    listeners.set(event, emit);
    void updateWatch(ctx);
    return () => {
      listeners.delete(event);
      void updateWatch(ctx);
    };
  };

  return defineDesktopPlugin<GeolocationApi, GeolocationEvents>({
    id: "geolocation",
    setup(ctx) {
      ctx.onNativeEvent("location", (event) => heard(event as LocationEvent, ctx));
    },
    methods: {
      checkPermission: (_args, ctx) => ask("location.status", ctx),
      requestPermission: (_args, ctx) => permission(ctx),
      async getCurrentPosition(options, ctx) {
        const { enableHighAccuracy, timeout, maximumAge } = positionOptions(options);
        await allowed(ctx);
        if (maximumAge > 0) {
          const last = (await ctx.shell("location.last")) as Position | null;
          if (last && Date.now() - last.timestamp <= maximumAge) return last;
        }
        ctx.signal?.throwIfAborted();
        return onePosition(enableHighAccuracy, timeout, ctx);
      },
    },
    events: {
      position: watched("position"),
      highAccuracyPosition: watched("highAccuracyPosition"),
      error(emit) {
        report = emit;
        return () => {
          if (report === emit) report = null;
        };
      },
    },
  });
}

export default createDesktopGeolocation();

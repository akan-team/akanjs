import type { RefObject } from "react";
import { askerOfNow } from "./askerOfNow";
import type { RenderedRoute } from "./RenderLayer";

type Layer = RefObject<RenderedRoute | null>;

/** The layers that run a page ahead for its instance on screen (`remount: false`), by the entry they run for. */
export class AheadRuns {
  static readonly #layers = new Map<string, Map<number, Layer>>();

  /** Kept until the call it returns, which comes once the instance has drawn the entry, or another took its place. */
  static keep(entryId: string, index: number, layer: Layer): () => void {
    const layers = AheadRuns.#layers.get(entryId) ?? new Map<number, Layer>();
    AheadRuns.#layers.set(entryId, layers.set(index, layer));
    return () => {
      if (layers.get(index) === layer) layers.delete(index);
      if (!layers.size && AheadRuns.#layers.get(entryId) === layers) AheadRuns.#layers.delete(entryId);
    };
  }

  static at(entryId: string | undefined, index: number): RenderedRoute | null {
    return (entryId && AheadRuns.#layers.get(entryId)?.get(index)?.current) || null;
  }

  /** The run of the layer at `index`, unless it asked as another account or another server than those of now. */
  static of(entryId: string | undefined, index: number): RenderedRoute | null {
    const run = AheadRuns.at(entryId, index);
    return run?.asker === askerOfNow() ? run : null;
  }

  static handOver(run: RenderedRoute, { isShown, isOnScreen, above }: RenderedRoute["seat"]): RenderedRoute {
    Object.assign(run.seat, { isShown, isOnScreen, above });
    run.isHanded = true;
    return run;
  }
}

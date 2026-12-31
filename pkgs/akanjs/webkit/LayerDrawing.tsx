"use client";
import { type Location, router } from "akanjs/client";
import { isThenable } from "akanjs/common";
import type { ReactNode } from "react";
import { hasPassedOn } from "../client/pagePeople";
import { askingPeople } from "../client/sessionIdentity";
import { CsrRefresh } from "./csrRefresh";
import { layerDrawingContext, type LayerDrawn } from "./layerDrawingContext";

type Drawn = ReactNode | Promise<ReactNode>;

/** `return router.redirect()` answers `undefined` on the client. */
export const isDrawing = (node: ReactNode) => node !== null && node !== undefined;

export class LayerDrawing implements LayerDrawn {
  readonly people = askingPeople();
  readonly #refreshEpoch = CsrRefresh.current().epoch;
  readonly #location: Location | null | undefined;

  constructor(location: Location | null | undefined) {
    this.#location = location;
  }

  get isFormers(): boolean {
    return hasPassedOn(this.people, askingPeople());
  }

  /** What `drawn` ends in, with this drawing for its parts to read; `askAgain` where it was asked for somebody gone. */
  of(drawn: Drawn, askAgain: () => Drawn): Drawn {
    const nodeOf = (node: ReactNode) =>
      isDrawing(node) ? <layerDrawingContext.Provider value={this}>{node}</layerDrawingContext.Provider> : node;
    if (!isThenable(drawn)) return nodeOf(drawn);
    return (drawn as Promise<ReactNode>).then(
      (node) => (this.isFormers ? askAgain() : nodeOf(node)),
      (error: unknown) => {
        if (this.isFormers) return askAgain();
        throw error;
      },
    );
  }

  renew() {
    if (!CsrRefresh.isUnderWay(this.#refreshEpoch, this.#location)) router.refresh();
  }
}

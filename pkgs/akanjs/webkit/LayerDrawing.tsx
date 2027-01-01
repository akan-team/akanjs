"use client";
import { type Location, router } from "akanjs/client";
import { isThenable, Logger } from "akanjs/common";
import type { ReactNode } from "react";
import { followNoted, hasPassedOn } from "../client/pagePeople";
import { RedirectCircle } from "../client/redirectCircle";
import { askingPeople } from "../client/sessionIdentity";
import { endOfTask, PageWrite } from "../fetch/client/pageWrite";
import { askerOfNow } from "./askerOfNow";
import { CsrRefresh } from "./csrRefresh";
import { layerDrawingContext, type LayerDrawn } from "./layerDrawingContext";

type Drawn = ReactNode | Promise<ReactNode>;

/** `return router.redirect()` answers `undefined` on the client. */
export const isDrawing = (node: ReactNode) => node !== null && node !== undefined;

export class LayerDrawing implements LayerDrawn {
  //? One that signs somebody in each time it runs would run for ever.
  static readonly #asks = 2;
  /** How often another person, or nobody, took the place of the one before. */
  static #turnsTaken = 0;
  /** As it was before the account moved in this very task. */
  static #movedFrom: { people: string | null; turns: number } | null = null;

  //? By the task: a page may sign the one out before it signs the other, or the same one, in.
  static readonly #noted = (before: string | null) => {
    if (!LayerDrawing.#movedFrom) void endOfTask().then(() => (LayerDrawing.#movedFrom = null));
    const from = (LayerDrawing.#movedFrom ??= { people: before, turns: LayerDrawing.#turnsTaken });
    const people = askingPeople();
    const isAnother = hasPassedOn(from.people, people);
    LayerDrawing.#turnsTaken = from.turns + Number(isAnother);
    if (isAnother) PageWrite.moved(() => askingPeople() === people);
  };

  /** Of the first of `runs` that was asked for somebody gone. */
  static formersOf(...runs: ({ drawing: LayerDrawing } | null | undefined)[]): LayerDrawing | undefined {
    return runs.find((run) => run?.drawing.isFormers)?.drawing;
  }

  people = askingPeople();
  asker = askerOfNow();
  #turns = LayerDrawing.#turnsTaken;
  #asked = 0;
  readonly #acts = RedirectCircle.acts;
  readonly #refreshEpoch = CsrRefresh.current().epoch;
  readonly #location: Location | null | undefined;

  /** In place of `before`, which was asked for somebody gone. */
  constructor(location: Location | null | undefined, before?: LayerDrawing) {
    this.#location = location;
    if (before && before.#acts === this.#acts) this.#asked = before.#asked;
    followNoted(LayerDrawing.#noted);
    PageWrite.begin(!!before);
  }

  get isFormers(): boolean {
    return LayerDrawing.#turnsTaken !== this.#turns || hasPassedOn(this.people, askingPeople());
  }

  end() {
    PageWrite.end(!this.isFormers);
  }

  run(render: () => Drawn): Drawn {
    const drawn = render();
    const end = () => this.#keepOwnMove();
    if (isThenable(drawn)) (drawn as Promise<ReactNode>).then(end, end);
    return drawn;
  }

  //? No tap, answer or other tab shares a task with the end of a render or a guard, so the one that ends in the very task
  //? of the move has made it. A render is asked as it ends and not as it is to be drawn: what holds it back until the
  //? visitor is on it again may let go of it in the press that signs them out. A guard has read nothing that is drawn.
  #keepOwnMove() {
    if (LayerDrawing.#movedFrom?.turns === this.#turns) this.#isOfNow();
  }

  #isOfNow() {
    this.people = askingPeople();
    this.asker = askerOfNow();
    this.#turns = LayerDrawing.#turnsTaken;
  }

  /** Whether it was asked for somebody gone, and is to be asked for again. */
  isPassedOnBy(what: "guard" | "render"): boolean {
    if (what === "guard") this.#keepOwnMove();
    if (this.isFormers) {
      this.#asked += 1;
      if (this.#asked <= LayerDrawing.#asks) return true;
      const path = this.#location?.pathRoute.path ?? "the root";
      Logger.warn(
        `[csr] ${path} is drawn as it is: the account moved each of the ${this.#asked} times its ${what} ran. Have it signed in by a mutation of the app's signals, whose answer the next run is handed, or by an action`,
      );
      this.#isOfNow();
      this.#asked = 0;
    } else if (what === "render") this.#asked = 0;
    return false;
  }

  /** What `drawn` ends in, with this drawing for its parts to read; `askAgain` where it was asked for somebody gone. */
  of(drawn: Drawn, askAgain: () => Drawn): Drawn {
    const nodeOf = (node: ReactNode) =>
      isDrawing(node) ? <layerDrawingContext.Provider value={this}>{node}</layerDrawingContext.Provider> : node;
    if (!isThenable(drawn)) return nodeOf(drawn);
    return (drawn as Promise<ReactNode>).then(
      (node) => (this.isPassedOnBy("render") ? askAgain() : nodeOf(node)),
      (error: unknown) => {
        if (this.isPassedOnBy("render")) return askAgain();
        throw error;
      },
    );
  }

  renew() {
    if (!CsrRefresh.isUnderWay(this.#refreshEpoch, this.#location)) router.refresh();
  }
}

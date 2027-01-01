import { askingToken, isOfFormerPerson } from "../../client/sessionIdentity";

interface SeenRecord<Full> {
  model: Full;
  viewAt: Date;
  asker: string | undefined;
}
/** What the store has open of the model, and after how many openings. */
interface OpenRecord {
  open: number;
  model: object | null;
}

/** The record of a page that an app keeps under others, which may open their own in the store's one place for it. */
export class KeptRecord<Full extends { id: string }> {
  #seen: SeenRecord<Full> | null = null;
  #left: OpenRecord | null | undefined = null;

  note(model: Full, viewAt: Date) {
    const seen = this.#seen;
    //? A payload replayed from the navigation cache may be older than what the page has shown since.
    if (seen?.model === model || (seen?.model.id === model.id && seen.viewAt > viewAt)) return;
    this.#seen = { model, viewAt, asker: askingToken() };
  }

  /** Security: nobody gets back what a person before them had open. */
  of(id: string) {
    const seen = this.#seen;
    return seen?.model.id === id && !isOfFormerPerson(seen.asker) ? seen : null;
  }

  /** `null` where what is open is not of its own doing: the next page may open its own on its way in. */
  leave(opened: OpenRecord | null) {
    this.#left = opened;
  }

  comeBack() {
    this.#left = undefined;
  }

  /** Whether the page itself has opened what is open, as a dialog that it was left with. */
  isOwnDoing(now: OpenRecord, isAhead: boolean) {
    if (this.#left === undefined) return !isAhead;
    return this.#left?.open === now.open && this.#left.model === now.model;
  }
}

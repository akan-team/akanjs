"use client";
import { useState } from "react";
import { hasPassedOn, shownFor } from "../../client/pagePeople";
import { askingPeople } from "../../client/sessionIdentity";
import { accountOfNow } from "../../webkit/askerOfNow";
import type { LayerDrawn } from "../../webkit/layerDrawingContext";

/** Whom a page asked for its rows for. */
export interface Reader {
  /** Known in an app alone. */
  asker?: string;
  /** `signedInPeople` of them: empty where nobody was signed in, `null` where no usual claim names them. */
  people: string | null;
}

const listReads = new WeakSet<object>();
/** Whether `Load.Units` waits for it, which reads the rows of somebody else anew by itself. */
export const isListRead = (read: object) => listReads.has(read);

export const readerOf = (init: object, drawing: LayerDrawn | null): Reader => {
  if (process.env.AKAN_PUBLIC_RENDER_ENV !== "csr")
    return { people: globalThis.__AKAN_DRAWN_FOR__ ?? shownFor() ?? askingPeople() };
  listReads.add(init);
  //? A part of the page that opens late has rows of whom the page was drawn for.
  if (drawing?.isFormers) return { asker: "", people: drawing.people };
  return { asker: accountOfNow(), people: askingPeople() };
};

/**
 * Counts how often a list passed to another person: from the page before, whose rows were read for `former`, and with a
 * page that was read again; `readAt` tells its reads apart.
 */
export const useTurn = (readAt: number, people: string | null, former: string | null) => {
  const [shown, setShown] = useState(() => ({ readAt, people, turn: Number(hasPassedOn(former, people)) }));
  //? State, as React may draw a page and throw it away. The same read may come in a new object, for whoever is signed in
  //? by then, and two reads compare by their people alone, as the server's clock says nothing of the device's.
  if (shown.readAt !== readAt) {
    const isAnother = hasPassedOn(shown.people, people);
    setShown({ readAt, people: people || isAnother ? people : shown.people, turn: shown.turn + Number(isAnother) });
  }
  return shown.turn;
};

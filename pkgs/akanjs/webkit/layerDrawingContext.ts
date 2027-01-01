"use client";
import { createContext } from "react";

/** One drawing of a layer in an app. */
export interface LayerDrawn {
  /** `signedInPeople` of whom it was asked for. */
  readonly people: string | null;
  readonly isFormers: boolean;
  /** Has the page drawn for whoever is signed in by now, unless a refresh for them is on its way there. */
  renew: () => void;
}

/** The drawing a part of a page came with; `null` outside an app. */
export const layerDrawingContext = /* @__PURE__ */ createContext<LayerDrawn | null>(null);

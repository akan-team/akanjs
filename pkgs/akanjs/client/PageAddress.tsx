"use client";
import type { ReactNode } from "react";
import { sharedContext } from "./sharedContext";

/** @internal */
export const pageAddressContext = /* @__PURE__ */ sharedContext<string | undefined>("pageAddress", undefined);

/**
 * Tells the reads inside a page that stays mounted (`remount: false`) which address it is at. What is around that page,
 * such as a layout or the app's shell, stays as it is while the page turns, and is under none.
 * @internal
 */
export const PageAddress = ({ address, children }: { address: string; children: ReactNode }) => (
  <pageAddressContext.Provider value={address}>{children}</pageAddressContext.Provider>
);

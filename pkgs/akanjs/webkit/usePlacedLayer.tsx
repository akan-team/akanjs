import { type Location, PageAddress } from "akanjs/client";
import { type ReactNode, useRef } from "react";
import { CsrInstances } from "./CsrInstances";

/**
 * Tells what a layer of a page that stays mounted (`remount: false`) draws which address it is of: where the args the
 * layer reads last changed, a layout's query aside. A layout that does not read which room is open goes on through all
 * of them, and so does what it read. One that keeps is drawn around its pages and is given no `location`, as it is of
 * none of theirs.
 */
export const usePlacedLayer = (location: Location | undefined, placeKeyOf: () => string) => {
  const drawnFor = useRef<{ placeKey: string; address: string } | null>(null);
  if (!location || !CsrInstances.stays(location)) return (node: ReactNode) => node;
  const placeKey = placeKeyOf();
  if (drawnFor.current?.placeKey !== placeKey)
    drawnFor.current = { placeKey, address: `${location.entryId} ${location.pathname}` };
  const { address } = drawnFor.current;
  return (node: ReactNode) => <PageAddress address={address}>{node}</PageAddress>;
};

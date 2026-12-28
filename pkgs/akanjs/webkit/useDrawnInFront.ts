import type { Location } from "akanjs/client";
import { useEffect } from "react";
import { RedirectCircle } from "../client/redirectCircle";
import { CsrGuards } from "./CsrGuards";
import { CsrHead } from "./CsrHead";

interface PageInFront {
  location: Location | undefined;
  locationId: string | null;
  guardKey: string | null;
  renderPath: string | undefined;
  headEpoch: number;
}

export const useDrawnInFront = (
  isDrawnInFront: boolean,
  { location, locationId, guardKey, renderPath, headEpoch }: PageInFront,
) => {
  useEffect(() => (isDrawnInFront ? RedirectCircle.drawn() : undefined), [isDrawnInFront, locationId]);
  useEffect(() => (isDrawnInFront && guardKey ? CsrGuards.stand(guardKey) : undefined), [isDrawnInFront, guardKey]);
  useEffect(
    () => (isDrawnInFront && location ? CsrHead.follow(location, renderPath) : undefined),
    [isDrawnInFront, locationId, headEpoch, location?.pathRoute.renderPage],
  );
};

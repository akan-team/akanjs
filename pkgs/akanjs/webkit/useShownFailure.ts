import type { PageActivity } from "akanjs/client";
import { useEffect, useState } from "react";
import { CsrGoneScript } from "./CsrGoneScript";
import { CsrPageErrors } from "./CsrPageErrors";

const keptPageMs = 10_000;

interface LayerFailure {
  error: unknown;
}
/**
 * The failure a layer shows: none while its page is in front and a deploy may have taken its script, which the server
 * is asked about, nor while the document that names the new one is on its way.
 */
export const useShownFailure = (failure: LayerFailure | null | undefined, activity: PageActivity) => {
  const [told, setTold] = useState<LayerFailure | null>(null);
  const isInFront = activity === "current";
  const isHeld = !!failure && failure !== told && isInFront && CsrGoneScript.mayBe(failure.error);
  useEffect(() => {
    if (!isHeld) return;
    let isOn = true;
    const tell = () => {
      if (isOn) setTold(failure);
    };
    void CsrGoneScript.reload(failure.error, () => isOn).then((isLoading) => {
      //? The visitor may keep a page that asks before it is left, and it then says what failed.
      if (isLoading) setTimeout(tell, keptPageMs);
      else tell();
    });
    return () => {
      isOn = false;
    };
  }, [isHeld, failure]);
  const shown = isHeld ? null : failure;
  useEffect(() => {
    if (shown && isInFront) CsrPageErrors.shown(shown.error);
  }, [shown, isInFront]);
  return shown;
};

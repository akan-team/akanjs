import type { Location, PageActivity } from "akanjs/client";
import { isUnreachable } from "akanjs/common";
import { useEffect, useState } from "react";
import { AppRestart } from "./AppRestart";
import { CsrGoneScript } from "./CsrGoneScript";
import { CsrGuards } from "./CsrGuards";
import { CsrPageErrors } from "./CsrPageErrors";

const keptPageMs = 10_000;

interface LayerFailure {
  error: unknown;
}
interface ToldFailure {
  failure: LayerFailure;
  needsRestart?: boolean;
}
const mayBeGone = (error: unknown) => CsrGoneScript.mayBe(error) || AppRestart.mayNeed(error);

/**
 * The failure a layer shows: none while its page is in front and a deploy may have taken its script, which the server
 * is asked about, nor while the document that names the new one is on its way. An app is asked whether its package's
 * upgrade took it, and the notice then restarts the app.
 */
export const useShownFailure = (
  failure: LayerFailure | null | undefined,
  activity: PageActivity,
  guarded: Location | null,
) => {
  const [told, setTold] = useState<ToldFailure | null>(null);
  const isTold = !!failure && failure === told?.failure;
  const isInFront = activity === "current";
  const isHeld = !!failure && !isTold && isInFront && mayBeGone(failure.error);
  useEffect(() => {
    if (!isHeld) return;
    let isOn = true;
    const tell = (needsRestart = false) => {
      if (isOn) setTold({ failure, needsRestart });
    };
    const settle = async () => {
      if (await AppRestart.isNeeded(failure.error)) {
        if (isOn && AppRestart.isUnattended) AppRestart.now();
        tell(true);
        return;
      }
      //? The visitor may keep a page that asks before it is left, and it then says what failed.
      if (await CsrGoneScript.reload(failure.error, () => isOn)) setTimeout(tell, keptPageMs);
      else tell();
    };
    void settle();
    return () => {
      isOn = false;
    };
  }, [isHeld, failure]);
  const shown = isHeld ? null : failure;
  useEffect(() => {
    if (!shown || !isInFront) return;
    CsrPageErrors.shown(shown.error);
    //? The layer reads again by itself as the line returns, and a guard may take a request that failed for signed out.
    return guarded && !isUnreachable(shown.error) ? CsrGuards.askBehind(guarded) : undefined;
  }, [shown, isInFront]);
  return shown ? { error: shown.error, onRestart: isTold && told?.needsRestart ? AppRestart.now : undefined } : null;
};

import { isNativeShell, msg, ShellState } from "akanjs/client";
import type { AwaitedPart } from "../../client/pageNotices";

const lookEveryMs = 500;
//? Looks are counted, not time: a hidden tab or a sleeping device would come back to a notice of its own absence.
const looksUntilTold = 10;
/** The text and the toast's key, by which an app's own `Toast` tells it from the rest. */
const lineLost = "base.lineLost";

const watched = new Set<AwaitedPart>();
let overdue = 0;

/** Waits for a late part the page draws; a wait that grows long is told of, once for all parts, until the last is in. */
export const watchPart = async (part: AwaitedPart) => {
  //? A shell's scripts lie beside its page, so no line keeps one from it.
  if (watched.has(part) || isNativeShell()) return;
  watched.add(part);
  let looks = 0;
  for (; part.isAwaited; looks++) {
    if (looks === looksUntilTold && ++overdue === 1) msg.loading(lineLost, { key: lineLost, duration: 0 });
    await new Promise((resolve) => setTimeout(resolve, lookEveryMs));
  }
  watched.delete(part);
  if (looks > looksUntilTold && !--overdue) ShellState.hideMessage(lineLost);
};

"use client";
import { msg, ShellState, type usePage } from "akanjs/client";
import { csrLocation } from "../../client/csrLocation";
import { waitOrLineBack } from "../../client/goneChunk";
import type { AwaitedPart, GonePartError, PageNotices, ReloadWords } from "../../client/pageNotices";
import { Button } from "../Button";
import { LoadFailed } from "../Load/LoadFailed";
import type { ToastMessage } from "../Toast";
import { tellLineLost, watchPart } from "./overdueParts";
import { carriedBy, type Field, textOf } from "./sentFields";
import type { UnattendedPage } from "./UnattendedPage";

let typed = new WeakSet<EventTarget>();
//? A sent message leaves its field empty. A picked file is sent as it is picked, and its field goes on naming it.
const isFilled = (field: Field) => typed.has(field) && field.type !== "file" && !!textOf(field);
const filled = () => [...document.querySelectorAll<Field>("*")].filter(isFilled);
const wouldLose = () => !!filled().length || !!globalThis.__AKAN_SHELL_MIRROR__?.hasChangedForm();
let writes = 0;
let unattended: UnattendedPage | undefined;
let unattendedTurn = 0;
const takeNewBuilds = async (isWanted = false) => {
  const turn = ++unattendedTurn;
  unattended?.leave();
  unattended = undefined;
  if (!isWanted) return;
  for (let tries = 0; ; tries++) {
    const part = await import("./UnattendedPage").catch(() => null);
    if (turn !== unattendedTurn) return;
    if (part) {
      unattended = new part.UnattendedPage(() => !!writes || wouldLose(), tries > 0);
      return;
    }
    await waitOrLineBack(Math.min(1000 * 1.5 ** tries, 60_000));
    if (turn !== unattendedTurn) return;
  }
};

let asked: { reload: () => void; words: ReloadWords } | undefined;
//? A page that loads itself anew for a part that is gone has left by then.
const stayedMs = 1_000;

const askBeforeReload = (asks: PageNotices["newVersion"]) => {
  if (asks === "never") return;
  globalThis.__AKAN_ASK_RELOAD__ = (reload, isUnsure, words) => {
    if (asked && (!reload || asked.words !== words)) ShellState.hideMessage(asked.words);
    if (!reload || (asks !== "always" && !isUnsure && !wouldLose())) return false;
    asked = { reload, words };
    msg[words === "base.newVersion" ? "info" : "error"](words, { key: words, duration: 0 });
    return true;
  };
};

const lineDeadlineMs = 5_000;
//? Without a line a reload ends on the browser's own error page. Any answer but a server's failure will do, a proxy's
//? redirect to its sign-in page too.
const reloadOnLine = async (reload: () => void) => {
  const isAnswered = await Promise.race([
    fetch(import.meta.url, { method: "HEAD", cache: "no-store", redirect: "manual" }).then(
      ({ status }) => status < 500,
      () => false,
    ),
    new Promise<boolean>((resolve) => setTimeout(resolve, lineDeadlineMs, false)),
  ]);
  if (isAnswered) reload();
  else tellLineLost();
};

const serveParts = ({ newVersion: asks, lineLost = true }: PageNotices) => {
  const early = globalThis.__AKAN_PART_NOTICES__;
  const add = lineLost ? watchPart : () => undefined;
  const gone = (part: AwaitedPart, error: GonePartError) => {
    if (asks === "never" && wouldLose()) error.isGone = false;
    setTimeout(() => {
      part.missing = () => (
        <LoadFailed
          error={error}
          onRetry={() => void reloadOnLine(() => csrLocation.reload())}
          retryText="base.refresh"
        />
      );
      part.redraw();
    }, stayedMs);
  };
  globalThis.__AKAN_PART_NOTICES__ = { add, gone };
  if (!(early instanceof Set)) return;
  for (const part of early as Set<AwaitedPart>) {
    add(part);
    if (part.goneWith) gone(part, part.goneWith);
  }
};

/** Has the page tell from now on of a newer version and of a lost line. */
export const giveNotices = (typedSoFar: WeakSet<EventTarget>, notices: PageNotices = {}) => {
  typed = typedSoFar;
  globalThis.__AKAN_WRITE_SENT__ = (sent) => {
    const taken = carriedBy(filled(), [...sent.values()]);
    writes++;
    return (isTaken) => {
      writes--;
      if (isTaken) for (const field of taken()) typed.delete(field);
    };
  };
  serveParts(notices);
  askBeforeReload(notices.newVersion);
  void takeNewBuilds(notices.unattended);
};

/** What a toast shows: its text, and where the person is asked what a reload costs and the button for it. */
export const contentOf = (
  { key, content }: Pick<ToastMessage, "key" | "content">,
  l: ReturnType<typeof usePage>["l"],
) =>
  asked && key === asked.words ? (
    <>
      {content} {l("base.refreshClears")}
      <Button size="sm" className="mt-2 flex" onClick={() => asked && void reloadOnLine(asked.reload)}>
        {l("base.refresh")}
      </Button>
    </>
  ) : (
    content
  );

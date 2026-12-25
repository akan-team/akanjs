"use client";
import { msg, ShellState, type usePage } from "akanjs/client";
import { csrLocation } from "../../client/csrLocation";
import type { PageNotices } from "../../client/pageNotices";
import { Button } from "../Button";
import { LoadFailed } from "../Load/LoadFailed";
import type { ToastMessage } from "../Toast";
import { watchPart } from "./overdueParts";

type Field = Element & { value?: string };

/** The text and the toast's key, by which an app's own `Toast` tells it from the rest. */
const newVersion = "base.newVersion";

//? Whoever typed before this file was in is most likely still at it.
const typed = new WeakSet<Element>(document.querySelectorAll(":focus:read-write"));
const note = ({ target }: Event) => void typed.add(target as Element);
//? A sent message leaves its field empty.
const isFilled = (field: Field) => typed.has(field) && !!(field.value ?? field.textContent);
const wouldLose = () =>
  [...document.querySelectorAll("*")].some(isFilled) || !!globalThis.__AKAN_SHELL_MIRROR__?.hasChangedForm();

let reloadAsked: (() => void) | undefined;
//? A page that loads itself anew for a part that is gone has left by then.
const stayedMs = 1_000;

const askBeforeReload = (asks: PageNotices["newVersion"]) => {
  window.addEventListener("input", note, true);
  if (asks === "never") return;
  globalThis.__AKAN_ASK_RELOAD__ = (reload, isUnsure) => {
    if (!reload) ShellState.hideMessage(newVersion);
    if (!reload || (asks !== "always" && !isUnsure && !wouldLose())) return false;
    reloadAsked = reload;
    msg.info(newVersion, { key: newVersion, duration: 0 });
    return true;
  };
};

const serveParts = ({ newVersion: asks, lineLost = true }: PageNotices) => {
  const early = globalThis.__AKAN_PART_NOTICES__;
  const add = lineLost ? watchPart : () => undefined;
  globalThis.__AKAN_PART_NOTICES__ = {
    add,
    gone: (part, error) => {
      if (asks === "never" && wouldLose()) error.isGone = false;
      setTimeout(() => {
        part.missing = () => <LoadFailed error={error} onRetry={() => csrLocation.reload()} retryText="base.refresh" />;
        part.redraw();
      }, stayedMs);
    },
  };
  if (early instanceof Set) early.forEach(add);
};

/** Has the page tell from now on of a newer version and of a lost line. */
export const giveNotices = (notices: PageNotices = {}) => {
  serveParts(notices);
  askBeforeReload(notices.newVersion);
};

/** What a toast shows: its text, and for a newer version the button that loads it. */
export const contentOf = (
  { key, content }: Pick<ToastMessage, "key" | "content">,
  l: ReturnType<typeof usePage>["l"],
) =>
  key === newVersion ? (
    <>
      {content}
      <Button size="sm" className="mt-2 flex" onClick={() => reloadAsked?.()}>
        {l("base.refresh")}
      </Button>
    </>
  ) : (
    content
  );

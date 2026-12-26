import { debugFrame } from "akanjs/client";
import { VisitorMove } from "../client/visitorMove";
import { CsrMoves } from "./CsrMoves";
import { type CsrRefs, currentRouter, type WaitingNavigation } from "./useCsrRefs";

/** Keeps a move until the page sliding in has settled, or the one being left is gone. */
export const queueMove = ({ waitingNavigation }: CsrRefs, move: WaitingNavigation, from: string) => {
  const waiting = waitingNavigation.current;
  const queued = { ...move, kind: waiting?.kind === "push" ? ("push" as const) : move.kind };
  waitingNavigation.current = queued;
  debugFrame("navigation.wait", { kind: move.kind, from, to: move.href });
  const made = CsrMoves.open(queued);
  CsrMoves.follow(waiting, made);
  return made;
};

//? A page that leaves by itself as it slides in is no newer wish than the press made over it: in front again, it may
//? leave then.
export const pressedBefore = ({ waitingNavigation }: CsrRefs) =>
  waitingNavigation.current?.isPressed && !VisitorMove.isPressed ? waitingNavigation.current : null;

export const dropWaiting = ({ waitingNavigation }: CsrRefs) => {
  CsrMoves.settle(waitingNavigation.current);
  waitingNavigation.current = null;
};

export const makeWaiting = ({ waitingNavigation, latestRouter }: CsrRefs) => {
  const waiting = waitingNavigation.current;
  waitingNavigation.current = null;
  if (!waiting) return;
  const { kind, href, options, isPressed } = waiting;
  const router = currentRouter(latestRouter);
  const make = () => (kind === "back" ? router.back(options) : router[kind](href, options));
  CsrMoves.follow(waiting, VisitorMove.as(isPressed, make));
};

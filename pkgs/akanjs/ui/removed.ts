import type { usePage } from "akanjs/client";
import { announce } from "./announce";
import { dictLabel } from "./Data/dataText";

/** Tells a screen reader that a record is gone, where the page only takes its row away. */
export const announceRemoved = (l: ReturnType<typeof usePage>["l"], refName: string) =>
  announce(l("base.removeSuccess", { model: dictLabel(l._, `${refName}.modelName`, refName) }));

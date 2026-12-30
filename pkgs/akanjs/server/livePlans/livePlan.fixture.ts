export type PlanModel = "planTask" | "planNote";
export type PlanSlice = "inSpace" | "onShelf" | "scoring" | "ofMine" | "found" | "typed";
export type PlanArg = string | number | null;

export interface PlanRow {
  shelf: string;
  title: string;
  score: number;
  owner: string;
}

/** What a page asks a list for; `arg` is the slice's own argument past the space. */
export interface PlanList {
  slice: PlanSlice;
  arg?: PlanArg;
  sort: "latest" | "oldest" | "byScore" | "byTitle";
  limit: number;
  page?: number;
  /** Rows a server rendered, which the page puts on screen as `Load.Units` does; else the store loads them. */
  isServed?: true;
}

export type PlanAct =
  | { do: "open"; list: PlanList }
  | { do: "hide" | "show" | "more" | "refresh"; slice: PlanSlice }
  | { do: "arg"; slice: PlanSlice; arg: PlanArg }
  | { do: "sort"; slice: PlanSlice; sort: PlanList["sort"] }
  | { do: "turn"; slice: PlanSlice; to: number }
  | { do: "limit"; slice: PlanSlice; limit: number }
  | { do: "create"; row: string; data: PlanRow; slice?: PlanSlice }
  /** `ahead` shows the change before it is sent, as an app does that will not wait. */
  | { do: "update" | "merge" | "ahead"; row: string; data: PlanRow }
  | { do: "remove" | "view"; row: string }
  | { do: "sign"; as: string | null }
  | { do: "cut" | "strand" | "refuse" | "accept" }
  | { do: "lag"; ms: number };

/** What befalls every page at once. */
export interface PlanWeather {
  do: "sleep" | "wake" | "restart" | "crash";
  /** Which of two servers, absent for the first. */
  on?: 0 | 1;
}

export interface PlanStep {
  /** The page that does it, absent for a weather. */
  page?: number;
  act: PlanAct | PlanWeather;
  /** Whether the next step waits for its answer. */
  waits?: true;
  /** Milliseconds before the next step. */
  after?: number;
}

export interface PlanTab {
  as: string | null;
  lag: number;
  /** Milliseconds an answer takes longer than an event that came with it, as from a server short of time. */
  tardy?: number;
  /** Milliseconds from new rows in the store to the effects of the components that show them. */
  commit?: number;
  lists: PlanList[];
}

export interface LivePlan {
  model: PlanModel;
  rows: Record<string, PlanRow>;
  pages: PlanTab[];
  /** The first step waits until each list is in its room, so no read of a start is left to come. */
  isSettled?: true;
  steps: PlanStep[];
}

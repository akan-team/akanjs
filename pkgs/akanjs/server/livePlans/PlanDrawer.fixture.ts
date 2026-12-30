import { Dice } from "../../service/predefinedAdaptor/sql/drawn/Dice.fixture";
import type {
  LivePlan,
  PlanAct,
  PlanArg,
  PlanList,
  PlanRow,
  PlanSlice,
  PlanStep,
  PlanTab,
  PlanWeather,
} from "./livePlan.fixture";

const shelves = ["todo", "todo", "done", "later"];
const words = ["milk", "mint", "bread", "tea"];
const texts = ["mi", "milk", "bread", "te"];
const people = ["ann", "bob"];
const slices: PlanSlice[] = ["inSpace", "onShelf", "scoring", "ofMine", "found", "typed"];

type Maker<Made> = readonly [weight: number, make: () => Made];

/** Draws a page or a few, their lists and what happens to them, from one number. */
export class PlanDrawer {
  readonly #dice: Dice;
  readonly #rows: string[] = [];
  readonly #lists: Map<PlanSlice, PlanArg | undefined>[] = [];

  constructor(seed: number) {
    this.#dice = new Dice(seed);
  }

  plan(): LivePlan {
    const model = this.#dice.of(["planTask", "planNote"] as const);
    const kind = this.#dice.weighed([
      [6, "any"],
      [2, "placed"],
      [1, "watched"],
    ] as const);
    if (kind === "any") return { model, ...this.#any() };
    return { model, ...(kind === "placed" ? this.#placed() : this.#watched()) };
  }

  /** People write, and each list can place what it is told of. */
  #placed(): Omit<LivePlan, "model"> {
    const dice = this.#dice;
    const rows = this.#stored([3, 5, 8]);
    const pages = Array.from({ length: dice.of([1, 2, 3]) }, (_, page) => {
      const shown = dice.pick(["inSpace", "onShelf", "ofMine"] as const, 1, 2);
      const lists = shown.map((slice) => ({
        ...this.#list(page, slice),
        sort: slice === "ofMine" ? ("latest" as const) : dice.of(["latest", "byScore", "byScore"] as const),
      }));
      return this.#tab(lists);
    });
    const steps = Array.from({ length: 2 + dice.upTo(10) }, () => {
      const page = dice.upTo(pages.length);
      return this.#timed({ page, act: this.#write(page, dice.of([...this.#lists[page].keys()])) });
    });
    return { rows, pages, isSettled: true, steps };
  }

  /** One page is only looked at, while another writes row after row. */
  #watched(): Omit<LivePlan, "model"> {
    const dice = this.#dice;
    const rows = this.#stored([3, 5]);
    const pages = [0, 1].map((page) => this.#tab(dice.pick(slices, 1, 2).map((slice) => this.#list(page, slice))));
    const steps = Array.from({ length: 8 + dice.upTo(8) }, () => ({
      page: 1,
      act: this.#write(1, dice.of([...this.#lists[1].keys()])),
      after: dice.of([1, 2, 3]),
    }));
    return { rows, pages, isSettled: true, steps };
  }

  #any(): Omit<LivePlan, "model"> {
    const dice = this.#dice;
    const rows = this.#stored([0, 1, 2, 3, 5, 8]);
    const pages = Array.from({ length: dice.of([1, 2, 2, 3]) }, (_, page) =>
      this.#tab(dice.pick(slices, 1, 3).map((slice) => this.#list(page, slice))),
    );
    const steps = Array.from({ length: 1 + dice.upTo(14) }, () => this.#step());
    return { rows, pages, steps };
  }

  #stored(sizes: number[]) {
    return Object.fromEntries(Array.from({ length: this.#dice.of(sizes) }, () => [this.#named(), this.#row()]));
  }

  #tab(lists: PlanList[]): PlanTab {
    const dice = this.#dice;
    return {
      as: dice.of([null, ...people]),
      lag: dice.of([0, 0, 5, 20, 40]),
      ...(dice.isIn(1, 3) ? { tardy: dice.of([10, 40, 80]) } : {}),
      ...(dice.isIn(1, 3) ? { commit: dice.of([5, 20, 40]) } : {}),
      lists,
    };
  }

  #named() {
    const name = `r${this.#rows.length}`;
    this.#rows.push(name);
    return name;
  }

  #row(): PlanRow {
    const dice = this.#dice;
    return {
      shelf: dice.of(shelves),
      title: `${dice.of(words)} ${dice.of(words)}`,
      score: dice.upTo(6),
      owner: dice.of([...people, "nobody"]),
    };
  }

  #arg(slice: PlanSlice): PlanArg | undefined {
    const dice = this.#dice;
    if (slice === "onShelf") return dice.of([...shelves, null]);
    if (slice === "scoring") return dice.upTo(5);
    if (slice === "found" || slice === "typed") return dice.of([null, null, ...texts]);
    return undefined;
  }

  #sort() {
    return this.#dice.weighed([
      [4, "latest"],
      [2, "byScore"],
      [1, "byTitle"],
      [1, "oldest"],
    ] as const);
  }

  #list(page: number, slice: PlanSlice): PlanList {
    const dice = this.#dice;
    const arg = this.#arg(slice);
    this.#lists[page] ??= new Map();
    this.#lists[page].set(slice, arg);
    return {
      slice,
      ...(arg === undefined ? {} : { arg }),
      sort: this.#sort(),
      limit: dice.of([2, 3, 3, 5, 20]),
      ...(dice.isIn(1, 8) ? { page: 2 } : {}),
      ...(dice.isIn(1, 2) ? { isServed: true as const } : {}),
    };
  }

  #step(): PlanStep {
    const dice = this.#dice;
    if (dice.isIn(1, 14)) return this.#timed({ act: this.#weather() });
    const page = dice.upTo(this.#lists.length);
    return this.#timed({ page, act: this.#act(page) });
  }

  #timed(step: PlanStep): PlanStep {
    const after = this.#dice.of([0, 0, 0, 1, 5, 20, 60]);
    const waits = step.page !== undefined && this.#dice.isIn(1, 2);
    return { ...step, ...(waits ? { waits: true as const } : {}), ...(after ? { after } : {}) };
  }

  #weather(): PlanWeather {
    const dice = this.#dice;
    const weather = dice.weighed([
      [4, "sleep"],
      [4, "wake"],
      [3, "crash"],
      [1, "restart"],
    ] as const);
    return { do: weather, ...(dice.isIn(1, 2) ? { on: 1 as const } : {}) };
  }

  #act(page: number): PlanAct {
    const dice = this.#dice;
    const open = [...this.#lists[page].keys()];
    const slice = dice.of(open);
    const makers: Maker<PlanAct>[] = [
      [28, () => this.#write(page, slice)],
      [2, () => ({ do: "view", row: this.#known() })],
      [3, () => ({ do: "more", slice })],
      [2, () => ({ do: "refresh", slice })],
      [3, () => this.#ask(page, slice)],
      [2, () => ({ do: "sort", slice, sort: this.#sort() })],
      [2, () => ({ do: "turn", slice, to: 1 + dice.upTo(3) })],
      [1, () => ({ do: "limit", slice, limit: dice.of([2, 3, 5, 0]) })],
      [1, () => ({ do: "hide", slice })],
      [2, () => ({ do: "show", slice })],
      [1, () => ({ do: "open", list: this.#list(page, dice.of(slices)) })],
      [1, () => ({ do: "sign", as: dice.of([null, ...people]) })],
      [2, () => ({ do: dice.of(["cut", "strand", "refuse", "accept"] as const) })],
      [1, () => ({ do: "lag", ms: dice.of([0, 5, 30]) })],
    ];
    return dice.weighed(makers)();
  }

  #known() {
    return this.#dice.of(this.#rows.length ? this.#rows : ["r0"]);
  }

  #write(page: number, slice: PlanSlice): PlanAct {
    const makers: Maker<PlanAct>[] = [
      [8, () => this.#create(page, slice)],
      [10, () => ({ do: "update", row: this.#known(), data: this.#row() })],
      [2, () => ({ do: "merge", row: this.#known(), data: this.#row() })],
      [2, () => ({ do: "ahead", row: this.#known(), data: this.#row() })],
      [6, () => ({ do: "remove", row: this.#known() })],
    ];
    return this.#dice.weighed(makers)();
  }

  #ask(page: number, slice: PlanSlice): PlanAct {
    const arg = this.#arg(slice);
    if (arg === undefined) return { do: "refresh", slice };
    this.#lists[page].set(slice, arg);
    return { do: "arg", slice, arg };
  }

  /** From the button beside a list, whose form is filled so that the new row is in it. */
  #create(page: number, slice: PlanSlice): PlanAct {
    const row = this.#row();
    const arg = this.#lists[page].get(slice);
    const isOf = slice !== "ofMine" && this.#dice.isIn(1, 2);
    if (isOf && slice === "onShelf" && arg) row.shelf = String(arg);
    if (isOf && slice === "scoring") row.score = Math.max(row.score, Number(arg));
    if (isOf && (slice === "found" || slice === "typed") && arg)
      row.title = `${words.find((word) => word.startsWith(String(arg)))} tea`;
    return { do: "create", row: this.#named(), data: row, ...(isOf ? { slice } : {}) };
  }
}

import { isPagesOwn, pathOf, type Walk, type WalkAct, type WalkAsk, type WalkPage } from "./csrWalkPlan.fixture";

/**
 * Whether a move a page makes by itself may take the place of a press, or be made in the moment of one, as it may today.
 * An address it writes may not. With `false` the walks show each way it does.
 */
const mayOvertake: boolean = true;

/** `under` names the pages of a link whose place the act has taken; `isOwn` tells a move the page on screen made. */
type OpenAct = Exclude<WalkAct, { does: "switch" }> & { under?: string[]; isOwn?: true };

/** One way the stack may stand: what was opened, whether each was reached or has sent on, and the act still on its way. */
interface World {
  entries: string[];
  at: number;
  open: OpenAct | null;
}

const topOf = ({ entries, at }: World) => entries[at] as string;
const withTop = (world: World, address: string): World => ({
  ...world,
  entries: world.entries.with(world.at, address),
});
const over = ({ entries, at, open }: World, ...opened: string[]): World => ({
  entries: [...entries.slice(0, at + 1), ...opened],
  at: at + opened.length,
  open,
});

/**
 * What a visitor may expect of the stack, with nothing of how the router gets there. At rest every act has one
 * outcome. An act that meets another still on its way finds that one either made or given up, so the model keeps each
 * way it may have gone; whatever happens, the page on screen at the end is the one the last wish leads to.
 */
export class WalkModel {
  readonly #pages: Map<string, WalkPage>;
  readonly #indexPath: string;
  #worlds: World[];
  #isAtRest = false;
  /** Pages the visitor has left or given up on the way, whose own `replace` moves them all the same. */
  readonly #left = new Set<string>();
  #hasSwitched = false;
  /** A page not yet asked again of the server now called is left for the same address too: it may be opened over it. */
  #mayStack = false;
  /** The browser's own back is taking a page away, and what that one writes on its address goes with it. */
  #isTakenAway = false;
  /** Pages an act met as they left, or wrote their address, by their own `replace`: given up, it is not asked again. */
  readonly #held = new Set<string>();

  /** A navigation guard of the app thinks about each move, and a newer one takes the place of the one it thinks about. */
  readonly #isGuarded: boolean;

  constructor({ pages, opensOn, asksMs }: Walk, indexPath: string) {
    this.#isGuarded = asksMs !== undefined;
    this.#pages = new Map(pages.map((page) => [`/${page.name}`, page]));
    this.#indexPath = indexPath;
    this.#worlds = [{ entries: [opensOn], at: 0, open: null }];
  }

  /** The addresses a visitor of `address` is led through, the one they stay on last. */
  chainOf(address: string): string[] {
    const page = this.#pages.get(pathOf(address));
    if (page?.sends) return [address, ...this.chainOf(page.sends.to)];
    return page?.cleansMs !== undefined && address !== pathOf(address) ? [address, pathOf(address)] : [address];
  }

  /** Where a visitor of `address` may come to rest. */
  #endsOf(address: string): string[] {
    const chain = this.chainOf(address);
    return chain.filter((each, idx) => idx === chain.length - 1 || this.#held.has(pathOf(each)));
  }

  #hold() {
    const met = this.#worlds
      .flatMap((world) => [world, ...this.#made(world)])
      .flatMap((world) => this.chainOf(topOf(world)));
    for (const path of met.map(pathOf)) if (this.#leavesByItself(path)) this.#held.add(path);
    this.#leave(met);
  }

  #leavesByItself(path: string): boolean {
    const { sends, cleansMs } = this.#pages.get(path) ?? {};
    return sends?.how === "replace" || cleansMs !== undefined;
  }

  #leave(addresses: string[]) {
    const left = addresses.flatMap((address) => this.chainOf(address)).map(pathOf);
    for (const path of left) if (this.#pages.get(path)?.sends?.how === "replace") this.#left.add(path);
  }

  /** A press on the page already on its way asks for nothing new. */
  #isAsked({ open }: World, act: OpenAct): boolean {
    return "to" in act && !!open && "to" in open && this.chainOf(open.to).includes(act.to);
  }

  #underOf(path: string): string[] {
    const under = this.#pages.get(path)?.stackOn;
    return under ? [...this.#underOf(under), under] : [];
  }

  /** The world with its top page at each step of the way it leads on. */
  #stagesOf(world: World): World[] {
    return this.chainOf(topOf(world)).map((address) => withTop(world, address));
  }

  /** Sent back to the page it was opened over before it was ever shown, a page leaves the stack as it was. */
  #turnedBack(world: World, to: string): World[] {
    return this.chainOf(to)
      .filter((address) => pathOf(address) === pathOf(topOf(world)))
      .map((address) => withTop(world, address));
  }

  #opened(world: World, to: string, under: string[] = []): World[] {
    const opened = over(world, ...under, to);
    if (pathOf(topOf(world)) !== pathOf(to)) return [opened, ...this.#turnedBack(world, to)];
    return this.#mayStack ? [withTop(world, to), opened] : [withTop(world, to)];
  }

  #makes(world: World, act: OpenAct): World[] {
    const { at, entries } = world;
    if (act.does === "back" || act.does === "browserBack") {
      const back = { ...world, at: Math.max(at - 1, 0) };
      return [back, ...this.#leavesInstead(world).map((to) => withTop(back, to))];
    }
    if (act.does === "browserForward") return [{ ...world, at: Math.min(at + 1, entries.length - 1) }];
    if (!("to" in act)) return [world];
    return this.#stagesOf(world).flatMap((stage) => [
      ...this.#opens(stage, act),
      ...this.#leavesInstead(stage).flatMap((to) => [
        ...this.#opens(stage, { ...act, to }),
        ...this.#opens(stage, act).map((opened) => withTop(opened, to)),
        ...this.#opens(withTop(stage, to), act),
      ]),
    ]);
  }

  /** What a page sends the visitor to by its own `replace`, before what was pressed or in its place: a page under too. */
  #leavesInstead(world: World): string[] {
    if (!mayOvertake) return [];
    const inStack = world.entries.slice(0, world.at + 1).map(pathOf);
    const leaving = [...inStack.filter((path) => this.#held.has(path)), ...this.#left];
    return leaving.flatMap((each) => this.#pages.get(each)?.sends?.to ?? []);
  }

  /** The pages `act` lays under the one it opens, bottom first. */
  #laidBy(act: OpenAct): string[] {
    if (act.under) return act.under;
    if (act.does !== "link" && act.does !== "launch") return [];
    const under = this.#underOf(pathOf(act.to));
    const isBare = act.does === "launch" && !under.length && pathOf(act.to) !== this.#indexPath;
    return isBare ? [this.#indexPath] : under;
  }

  #opens(stage: World, act: Extract<OpenAct, { to: string }>): World[] {
    const { entries, at } = stage;
    const path = pathOf(topOf(stage));
    if (act.does === "replace") return [withTop(stage, act.to)];
    if (act.does === "push") return this.#opened(stage, act.to);
    const laid = this.#laidBy(act);
    if (act.does === "link") return this.#opened(stage, act.to, laid.slice(laid.indexOf(path) + 1));
    const opened = { ...stage, entries: [...entries.slice(0, at), ...laid, act.to], at: at + laid.length };
    const isOnIt = laid[0] === path ? [{ ...opened, entries: opened.entries.with(at, topOf(stage)) }] : [];
    return [opened, ...isOnIt, ...this.#turnedBack(stage, act.to)];
  }

  #made(world: World): World[] {
    return world.open ? this.#makes({ ...world, open: null }, world.open) : [world];
  }

  /** What becomes of `act` where the one on its way before it is given up for it. */
  #insteadOf(world: World, act: OpenAct): World[] {
    if (this.#isGuarded) return [...this.#inItsPlace(world, act), { ...world, open: act }];
    return this.#inItsPlace(world, act);
  }

  #inItsPlace(world: World, act: OpenAct): World[] {
    const { open } = world;
    if (act.does === "replace" && open && "to" in open && open.does !== "replace") {
      const under = this.#laidBy(open);
      const opens: World[] = [{ ...world, open: { does: "push", to: act.to } }];
      if (under.length) opens.push({ ...world, open: { ...open, to: act.to, under } });
      return open.does === "launch" ? [...opens, { ...world, open: act }] : opens;
    }
    //? Given up as it is being drawn, a page has taken the back; one that waits for a slide to end has not.
    if (act.does === "back" && open && "to" in open)
      return [
        { ...world, open: null },
        { ...world, open: act },
      ];
    return [{ ...world, open: act }];
  }

  /** The visitor, or the page at `shown` that is on screen, asks for a move. */
  ask(move: WalkAsk, shown: string) {
    if (!isPagesOwn(move)) this.#press(move, shown);
    else if (move.does === "shallow") this.#write(move.query, shown);
    else this.#moveOn(move, shown);
  }

  /** The same press asks for a second move: of its handler, or of an effect of the page at `shown`. */
  goOn(and: NonNullable<WalkAsk["and"]>, shown: string) {
    if (and.does === "shallow") this.#write(and.query, shown, true);
    else if (and.by === "handler") this.#press(and, shown);
    else this.#moveOn(and, shown, true);
  }

  #meet(): boolean {
    const isAtRest = this.#isAtRest;
    if (!isAtRest) this.#hold();
    this.#mayStack ||= this.#hasSwitched && !isAtRest;
    this.#isAtRest = false;
    return isAtRest;
  }

  /** What the page at `shown` writes on its address: everything on its way goes on over it. */
  #write(query: string, shown: string, inPress = false) {
    this.#meet();
    this.#become(
      this.#worlds.flatMap((world) => {
        const written = this.#writtenOn([world, ...this.#made(world)], query, shown);
        //? A page on its way that sends on may have led to one that is drawn already: what the page writes may be lost.
        const { open } = world;
        const isLed = !!open && "to" in open && this.chainOf(open.to).length > 1;
        const isKept = pathOf(topOf(world)) === pathOf(shown) && !this.#isTakenAway && !isLed;
        //? A page the press has opened at once has taken this one off the screen, and its address with it.
        return isKept && written.length && !this.#isGuarded && !inPress ? written : [world, ...written];
      }),
    );
  }

  #writtenOn(worlds: World[], query: string, shown: string): World[] {
    const path = pathOf(shown);
    return worlds
      .flatMap((each) => this.#stagesOf(each))
      .filter((each) => pathOf(topOf(each)) === path)
      .map((each) => withTop(each, query ? `${path}?${query}` : path));
  }

  /** A move the page at `shown` makes by itself, which takes the place of no press but `inPress`, whose own it may be. */
  #moveOn(act: WalkAct, shown: string, inPress = false) {
    if (act.does === "switch") return;
    this.#meet();
    const own: OpenAct = { ...act, isOwn: true };
    this.#become(
      this.#worlds.flatMap((world) => {
        const { open } = world;
        const isOver = !open || open.isOwn || inPress || mayOvertake;
        const over = this.#made(world).map((made) => ({ ...made, open: own }));
        if (!open) return over;
        const under = [world, ...this.#makes({ ...world, open: null }, own).map((made) => ({ ...made, open }))];
        if (isOver) return [...over, ...under, ...this.#insteadOf(world, own)];
        return [...under, ...over.filter((each) => pathOf(topOf(each)) === pathOf(shown))];
      }),
    );
  }

  /** The visitor asks for `act`, on a page at `shown`. */
  #press(asked: WalkAct, shown: string) {
    if (asked.does === "refresh" || asked.does === "hide" || asked.does === "show") return;
    if (asked.does === "switch") return this.#switch(asked.to, shown);
    const act = asked;
    const isAtRest = this.#meet();
    if (act.does === "back" || act.does === "browserBack") this.#leave(this.#worlds.map(topOf));
    this.#isTakenAway ||= act.does === "browserBack";
    if (act.does === "browserBack" || act.does === "browserForward") {
      this.#become(this.#worlds.flatMap((world) => this.#traversed(world, act, isAtRest)));
      return;
    }
    if (act.does === "shallow") {
      this.#become(
        this.#worlds.flatMap((world) => {
          const written = this.#writtenOn([{ ...world, open: null }, ...this.#made(world)], act.query, shown);
          const isBack = world.open?.does === "back" || this.#isTakenAway;
          return written.length && !isBack && !this.#isGuarded ? written : [world, ...written];
        }),
      );
      return;
    }
    this.#become(
      this.#worlds.flatMap((world) => [
        ...this.#made(world).flatMap((made) => [
          { ...made, open: act },
          ...(act.does === "back" && this.#endsOf(topOf(made)).length > 1 ? [made] : []),
        ]),
        ...(world.open ? this.#insteadOf(world, act) : []),
        ...(this.#isAsked(world, act) ? [world] : []),
      ]),
    );
  }

  /**
   * The app asks for it once the other server has let it in, so it is no newer wish than a press: it opens its page as a
   * `replace` does, or under the page pressed before, or is refused.
   */
  #switch(to: string | undefined, shown: string) {
    this.#hasSwitched = true;
    this.#mayStack = true;
    if (!to) return;
    const before = this.#isAtRest ? [] : this.#worlds;
    this.#press({ does: "replace", to }, shown);
    this.#become([...before, ...before.map((world) => withTop(world, to)), ...this.#worlds]);
  }

  //? A browser at the end of its history sends no pop, so what is on its way goes on.
  #traversed(world: World, act: OpenAct, isAtRest: boolean): World[] {
    const steps = act.does === "browserBack" ? -1 : 1;
    const asked = (each: World) => (each.entries[each.at + steps] ? { ...each, open: act } : each);
    const ways = [...this.#made(world).map(asked), asked(world)];
    //? Nor has it anything ahead before a back on its way has landed.
    return isAtRest || act.does === "browserBack" ? ways : [...ways, world];
  }

  #become(worlds: World[]) {
    this.#worlds = [...new Map(worlds.map((world) => [JSON.stringify(world), world])).values()];
  }

  /** Everything has come to rest on `stack`, bottom first: keeps the ways that lead there, and says when none does. */
  rest(stack: string[]): string | null {
    const ends = this.#worlds
      .flatMap((world) => this.#made(world))
      .flatMap((world) => this.#endsOf(topOf(world)).map((address) => withTop(world, address)));
    const fits = ends.filter(
      ({ entries, at }) =>
        at === stack.length - 1 &&
        stack.every((address, idx) =>
          idx === at ? entries[idx] === address : this.chainOf(entries[idx]).includes(address),
        ),
    );
    this.#isAtRest = true;
    this.#mayStack = false;
    this.#isTakenAway = false;
    this.#left.clear();
    if (fits.length) {
      this.#become(fits.map((world) => ({ ...world, entries: [...stack, ...world.entries.slice(world.at + 1)] })));
      return null;
    }
    const waysOf = new Set(ends.map(({ entries, at }) => entries.slice(0, at + 1).join(" ")));
    const isRightPage = ends.some((world) => topOf(world) === stack.at(-1));
    return `${isRightPage ? "the way back" : "the page"} is ${stack.join(" ")}, not ${[...waysOf].join(" or ")}`;
  }
}

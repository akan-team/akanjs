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

/** A page left is off the screen after so long, and moves the visitor no more. */
const leavesMs = 32;
/** An address a page writes is drawn after so long. */
const drawsMs = 16;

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
  /** The server was changed since the app last rested, and then the page on screen asked anew of it. */
  #isSwitching = false;
  #isAskedAnew = false;
  /** A change of server asked for during another waits for that one, and is asked about after what was pressed since. */
  #switchesNext: string[] = [];
  /** Behind a guard a page's own move may take the place of a press, and the one before that is made after all. */
  #beforePress: World[] = [];
  /** A page not yet asked again of the server now called is left for the same address too: it may be opened over it. */
  #mayStack = false;
  /** The browser's own back is taking a page away, and what that one writes on its address goes with it. */
  #isTakenAway = false;
  /** Pages an act met as they left, or wrote their address, by their own `replace`: given up, it is not asked again. */
  readonly #held = new Set<string>();

  /** Where a page a link is opened over asked to be left for: it leaves once the visitor is back on it. */
  readonly #owed = new Map<string, string[]>();

  /** A navigation guard of the app thinks about each move, and a newer one takes the place of the one it thinks about. */
  readonly #isGuarded: boolean;
  /** How long after a press the guard may still think about it: it thinks about the move before that one first. */
  readonly #thinksMs: number;
  #pressedAt = Number.NEGATIVE_INFINITY;
  #backPressedAt = Number.NEGATIVE_INFINITY;
  /** When the visitor last asked for a page over the one on screen. */
  #leftAt = Number.NEGATIVE_INFINITY;
  /** When the first act since the last rest was asked for: a page on its way is shown no earlier. */
  #restlessSince = Number.NEGATIVE_INFINITY;
  /** A page that goes back by itself has met an act, or has gone back before: it may stay, or have called the act off. */
  #mayStay = false;
  /** Behind a guard: such a page was on top since the last rest, and its back may be made after it was left. */
  #isBackLate = false;
  /** Such a page has written its address, and waits anew once that is drawn: by then it may have gone back already. */
  #mayGoTwice = false;
  #restedOn = "";

  constructor({ pages, opensOn, asksMs }: Walk, indexPath: string) {
    this.#isGuarded = asksMs !== undefined;
    //? A timer of no time at all still ends a millisecond later.
    this.#thinksMs = asksMs === undefined ? 0 : 2 * Math.max(asksMs, 1);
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
    const owed = chain.flatMap((each) => this.#owed.get(pathOf(each)) ?? []);
    //? Made only once a guard has thought, the `replace` of a page a link opened is taken for that of the page under it.
    const mayEnd = (path: string) => this.#held.has(path) || (this.#isGuarded && this.#leavesByItself(path));
    const ends = chain.filter((each, idx) => idx === chain.length - 1 || mayEnd(pathOf(each)));
    return [...ends, ...owed.flatMap((to) => this.chainOf(to))];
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

  /** A press on the page already on its way asks for nothing new, nor does a back the guard still thinks about. */
  #isAsked({ open }: World, act: OpenAct): boolean {
    if (act.does === "back") return !open && Date.now() - this.#backPressedAt < this.#thinksMs;
    return "to" in act && !!open && "to" in open && this.chainOf(open.to).includes(act.to);
  }

  #underOf(path: string): string[] {
    const under = this.#pages.get(path)?.stackOn;
    return under ? [...this.#underOf(under), under] : [];
  }

  /** The world with its top page at each step of the way it leads on, or where it asked to be left for before. */
  #stagesOf(world: World): World[] {
    const top = topOf(world);
    const steps = [top, ...(this.#owed.get(pathOf(top)) ?? [])].flatMap((address) => this.chainOf(address));
    return steps.map((address) => withTop(world, address));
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
    if (act.does === "browserForward") {
      const ahead = [topOf(world), ...this.#endsOf(topOf(world))].map((left) => ({
        ...withTop(world, left),
        at: Math.min(at + 1, entries.length - 1),
      }));
      return [...ahead, ...this.#leavesInstead(world).map((to) => withTop(ahead[0], to))];
    }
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
    return [...new Set(leaving.flatMap((each) => this.#pages.get(each)?.sends?.to ?? []))];
  }

  #isBackPage(world: World): boolean {
    return this.chainOf(topOf(world)).some((address) => this.#pages.get(pathOf(address))?.goesBackMs !== undefined);
  }

  /** The other ways it may stand where a page has gone back by itself, before what is on its way or in its place. */
  #goneBack(world: World, isLate: boolean, met: Set<string>): World[] {
    const isNew = (each: World) => {
      const way = JSON.stringify(each);
      return !met.has(way) && !!met.add(way);
    };
    //? Asked for as the page is being left already, that back takes the next one off again: the router cannot tell.
    const backed = [world, ...this.#made(world)]
      .filter((each) => each.at > 0 && (isLate || this.#isBackPage(each)))
      .flatMap((each) => this.#backFrom(each))
      .filter(isNew)
      .flatMap((each) => {
        const isLateAgain = this.#mayGoTwice || this.#isBackPage(each);
        return [each, { ...each, open: null }, ...this.#goneBack(each, isLateAgain, met)];
      });
    return isLate ? [{ ...world, open: null }, ...backed] : backed;
  }

  /** One page back, where the page left may have sent the visitor on by its own `replace` meanwhile. */
  #backFrom(world: World): World[] {
    const back = { ...world, at: world.at - 1 };
    const { sends } = this.#pages.get(pathOf(topOf(world))) ?? {};
    const mayHaveSent = mayOvertake && sends?.how === "replace" && sends.by === "effect";
    return mayHaveSent ? [back, withTop(back, sends.to)] : [back];
  }

  /** Where the world comes to rest: a page that goes back by itself does so whenever it is shown over another. */
  #restsOf(world: World, shown = this.#restedOn): World[] {
    return this.#endsOf(topOf(world)).flatMap((address) => {
      const end = withTop(world, address);
      const path = pathOf(address);
      if (!end.at || !this.#isBackPage(end)) return [end];
      //? A page that only sends on to one that goes back is no end, as that one is: but a guard may leave it in front.
      if (this.#pages.get(path)?.goesBackMs === undefined) return this.#isGuarded || this.#mayStay ? [end] : [];
      const further = this.#restsOf({ ...end, at: end.at - 1 }, path);
      //? Mounted once for all its entries, a kept page is not shown anew as one of them gives way to another.
      const isStillShown = !!this.#pages.get(path)?.cache && path === shown;
      //? Its own back gives up the move it still owed from under a link, as a back does any page on its way.
      const isGivenUp = this.#owed.has(path);
      return this.#mayStay || isStillShown || isGivenUp ? [end, ...further] : further;
    });
  }

  /** Whether the page on top, or one left just now, may leave by itself in the place of a back. */
  #mayLeave(world: World): boolean {
    const mayHaveLeft = this.#isGuarded || Date.now() - this.#leftAt <= leavesMs;
    return this.#endsOf(topOf(world)).length > 1 || (mayHaveLeft && this.#leavesInstead(world).length > 0);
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
    if (act.does === "link") {
      const opened = this.#opened(stage, act.to, laid.slice(laid.indexOf(path) + 1));
      //? Pressed during a back, it asks for the pages the one under lacks, and a guard may think until that back is lost.
      return this.#isGuarded ? [...opened, ...this.#opened(stage, act.to)] : opened;
    }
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
    if (isAtRest) this.#restlessSince = Date.now();
    //? A page that goes back by itself may have led to one that leaves by itself as well.
    if (!isAtRest) this.#meetBacks();
    if (!isAtRest) this.#hold();
    this.#mayStack ||= this.#hasSwitched && !isAtRest;
    this.#isAtRest = false;
    return isAtRest;
  }

  #meetBacks() {
    this.#mayStay = true;
    this.#isBackLate ||= this.#isGuarded && this.#worlds.some((world) => this.#isBackPage(world));
    const met = new Set<string>();
    const isLate = (world: World) => this.#isBackLate || this.#isBackPage(world);
    this.#become(this.#worlds.flatMap((world) => [world, ...this.#goneBack(world, isLate(world), met)]));
  }

  /** What the page at `shown` writes on its address: everything on its way goes on over it. */
  #write(query: string, shown: string, inPress = false) {
    const { goesBackMs = Number.POSITIVE_INFINITY } = this.#pages.get(pathOf(shown)) ?? {};
    this.#mayGoTwice ||= !this.#isAtRest && goesBackMs - (Date.now() - this.#restlessSince) <= drawsMs;
    this.#meet();
    this.#become(
      this.#worlds.flatMap((world) => {
        const written = [
          ...this.#writtenOn([world, ...this.#made(world)], query, shown),
          ...this.#writtenLate(world, query, shown),
          ...this.#writtenGone(world, query, shown),
        ];
        //? A page on its way that sends on may have led to one that is drawn already: what the page writes may be lost.
        const { open } = world;
        const isLed = !!open && "to" in open && this.chainOf(open.to).length > 1;
        const isKept = pathOf(topOf(world)) === pathOf(shown) && !this.#isTakenAway && !isLed;
        //? A page of the server the app has left writes on its own entry, which this page asked of the next one replaces.
        //? A page the press has opened at once has taken this one off the screen, and its address with it.
        const isAlone = isKept && !this.#isAskedAnew && !this.#isGuarded && !inPress;
        return isAlone && written.length ? written : [world, ...written];
      }),
    );
    this.#isAskedAnew ||= this.#isSwitching;
  }

  /** Whether the page on its way leads on before anything of it is drawn. */
  #isLedAtOnce({ open }: World): boolean {
    const sends = open && "to" in open ? this.#pages.get(pathOf(open.to))?.sends : undefined;
    return sends?.by === "guard" && !sends.ms;
  }

  #writtenOn(worlds: World[], query: string, shown: string): World[] {
    const path = pathOf(shown);
    return worlds
      .flatMap((each) => this.#stagesOf(each))
      .filter((each) => pathOf(topOf(each)) === path)
      .map((each) => withTop(each, query ? `${path}?${query}` : path));
  }

  #owe(shown: string, to: string) {
    this.#owed.set(pathOf(shown), [...(this.#owed.get(pathOf(shown)) ?? []), to]);
  }

  /** A page the visitor has gone back from, or that was left at once, writes on its own entry or on none. */
  #writtenGone(world: World, query: string, shown: string): World[] {
    const address = query ? `${pathOf(shown)}?${query}` : pathOf(shown);
    const isKept = !!world.open && "to" in world.open && !!this.#pages.get(pathOf(world.open.to))?.cache;
    const ways = [world, ...this.#made(world)];
    const ahead = ways.filter(({ entries, at }) =>
      this.chainOf(entries[at + 1] ?? "")
        .map(pathOf)
        .includes(pathOf(shown)),
    );
    const written = ahead.map((each) => ({ ...each, entries: each.entries.with(each.at + 1, address) }));
    return isKept ? [...written, ...this.#made(world)] : written;
  }

  /** What a page writes just after it has gone may bring it back over the page there: whether it should is open. */
  #writtenLate(world: World, query: string, shown: string): World[] {
    const isLate = this.#isTakenAway && (this.#isGuarded || this.#hasSwitched);
    if (!isLate && this.chainOf(pathOf(shown)).length === 1) return [];
    const address = query ? `${pathOf(shown)}?${query}` : pathOf(shown);
    return this.#made(world).map((made) => withTop(made, address));
  }

  /** A move the page at `shown` makes by itself, which takes the place of no press but `inPress`, whose own it may be. */
  #moveOn(act: WalkAct, shown: string, inPress = false) {
    if (act.does === "switch") return;
    this.#meet();
    const own: OpenAct = { ...act, isOwn: true };
    const isUnderLink = this.#worlds.some(({ open }) => open?.does === "link" || open?.does === "launch");
    if (act.does === "replace" && isUnderLink) this.#owe(shown, act.to);
    this.#become(
      this.#worlds.flatMap((world) => {
        const { open } = world;
        const isOver = !open || open.isOwn || inPress || mayOvertake;
        const made = this.#made(world);
        const over: World[] = made.map((each) => ({ ...each, open: own }));
        //? A page being left asks for nothing with its own address.
        const isOnIt = "to" in act && pathOf(act.to) === pathOf(shown);
        const isGone = (each: World) =>
          pathOf(topOf(each)) !== pathOf(shown) || pathOf(each.entries[each.at + 1] ?? "") === pathOf(shown);
        if (isOnIt) over.push(...[{ ...world, open: null }, ...made].filter(isGone));
        if (!open) return over;
        const under = [world, ...this.#makes({ ...world, open: null }, own).map((each) => ({ ...each, open }))];
        if (isOver) return [...over, ...under, ...this.#insteadOf(world, own)];
        return [...under, ...over.filter((each) => pathOf(topOf(each)) === pathOf(shown))];
      }),
    );
    if (this.#isGuarded && mayOvertake) this.#become([...this.#worlds, ...this.#beforePress]);
  }

  /** The visitor asks for `act`, on a page at `shown`. */
  #press(asked: WalkAct, shown: string) {
    if (asked.does === "refresh" || asked.does === "hide" || asked.does === "show") return;
    if (asked.does === "switch") return this.#switch(asked.to, shown);
    const act = asked;
    const isAtRest = this.#meet();
    const isInMoment = Date.now() - this.#pressedAt <= 1;
    this.#pressedAt = Date.now();
    this.#beforePress = isAtRest ? [] : this.#worlds;
    if (this.#isGuarded && (act.does === "link" || act.does === "launch"))
      for (const each of this.chainOf(act.to)) {
        const { sends } = this.#pages.get(pathOf(each)) ?? {};
        if (sends?.how === "replace") this.#owe(shown, sends.to);
      }
    if (act.does === "back" || act.does === "browserBack") this.#leave(this.#worlds.map(topOf));
    this.#isTakenAway ||= act.does === "browserBack";
    if (act.does === "browserBack" || act.does === "browserForward") {
      this.#become(this.#worlds.flatMap((world) => this.#traversed(world, act, isAtRest)));
      return;
    }
    if (act.does === "shallow") {
      this.#isAskedAnew ||= this.#isSwitching;
      this.#become(
        this.#worlds.flatMap((world) => {
          const written = this.#writtenOn([{ ...world, open: null }, ...this.#made(world)], act.query, shown);
          //? A press on the page a back takes away is the last one, and what it writes goes with that page.
          const isOnTop = pathOf(topOf(world)) === pathOf(shown);
          const gone = this.#writtenGone(world, act.query, shown);
          const givenUp = { ...world, open: null };
          const goneAlone = this.#writtenGone(givenUp, act.query, shown);
          const late = [...this.#writtenLate(world, act.query, shown), ...gone, ...goneAlone];
          if (world.open?.does === "back" || this.#isTakenAway || !isOnTop)
            return [world, givenUp, ...this.#made(world), ...written, ...late];
          //? Pressed in the very moment of a link, it is written a turn later, and that page may have led on by then.
          const isLate = isInMoment && this.#isLedAtOnce(world);
          const isMade = written.length && !this.#hasSwitched && !this.#isGuarded && !isLate;
          return [...(isMade ? [] : [world]), ...written, ...gone];
        }),
      );
      return;
    }
    this.#become(
      this.#worlds.flatMap((world) => [
        ...this.#made(world).flatMap((made) => [
          { ...made, open: act },
          ...(act.does === "back" && this.#mayLeave(made) ? [made] : []),
        ]),
        ...(world.open ? this.#insteadOf(world, act) : []),
        ...(this.#isAsked(world, act) ? [world] : []),
        ...(this.#mayBeLost(world, act) ? this.#made(world) : []),
      ]),
    );
    if (act.does === "back") this.#backPressedAt = Date.now();
    else this.#leftAt = Date.now();
  }

  /** Behind a guard that thinks, a `replace` to the page a back takes away is taken for that page's own, asked in vain. */
  #mayBeLost(world: World, act: OpenAct): boolean {
    const isLeaving = world.open?.does === "back" || world.open?.does === "browserBack";
    if (!this.#isGuarded || !isLeaving || !("to" in act)) return false;
    return this.chainOf(act.to)
      .slice(1)
      .map(pathOf)
      .includes(pathOf(topOf(world)));
  }

  /**
   * The app asks for it once the other server has let it in, so it is no newer wish than a press: it opens its page as a
   * `replace` does, or under the page pressed before, or is refused.
   */
  #switch(to: string | undefined, shown: string) {
    if (to && this.#isGuarded && this.#hasSwitched && !this.#isAtRest) this.#switchesNext.push(to);
    this.#hasSwitched = true;
    this.#isSwitching = true;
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
    //? Behind a guard, a page that leaves by itself while it thinks takes the place of the back.
    const mayStay = this.#isGuarded && mayOvertake;
    const stays = [world, ...this.#made(world)].filter((each) => mayStay && this.#endsOf(topOf(each)).length > 1);
    const ways = [...this.#made(world).map(asked), asked(world), ...stays];
    //? Nor has it anything ahead before a back on its way has landed, or behind while a guard thinks about the first page.
    const mayBeAtEnd = act.does === "browserForward" || (this.#isGuarded && this.#worlds.some(({ at }) => !at));
    return !isAtRest && mayBeAtEnd ? [...ways, world] : ways;
  }

  #become(worlds: World[]) {
    this.#worlds = [...new Map(worlds.map((world) => [JSON.stringify(world), world])).values()];
  }

  /** Everything has come to rest on `stack`, bottom first: keeps the ways that lead there, and says when none does. */
  rest(stack: string[]): string | null {
    if (this.#mayStay) this.#meetBacks();
    const switched = (world: World) => this.#switchesNext.map((to) => withTop(world, to));
    const ends = this.#worlds
      .flatMap((world) => {
        const made = [world, ...switched(world)].flatMap((each) => this.#made(each));
        return [...made, ...[...made, { ...world, open: null }].flatMap(switched)];
      })
      .flatMap((world) => this.#restsOf(world));
    const fits = ends.filter(
      ({ entries, at }) =>
        at === stack.length - 1 &&
        stack.every((address, idx) =>
          idx === at ? entries[idx] === address : this.chainOf(entries[idx]).includes(address),
        ),
    );
    this.#isAtRest = true;
    this.#isSwitching = false;
    this.#isAskedAnew = false;
    this.#mayStack = false;
    this.#isTakenAway = false;
    this.#switchesNext = [];
    this.#left.clear();
    this.#isBackLate = false;
    this.#mayGoTwice = false;
    this.#restedOn = pathOf(stack.at(-1) ?? "");
    this.#mayStay = fits.some((world) => world.at > 0 && this.#isBackPage(world));
    if (fits.length) {
      this.#become(fits.map((world) => ({ ...world, entries: [...stack, ...world.entries.slice(world.at + 1)] })));
      return null;
    }
    const waysOf = new Set(ends.map(({ entries, at }) => entries.slice(0, at + 1).join(" ")));
    const isRightPage = ends.some((world) => topOf(world) === stack.at(-1));
    return `${isRightPage ? "the way back" : "the page"} is ${stack.join(" ")}, not ${[...waysOf].join(" or ")}`;
  }
}

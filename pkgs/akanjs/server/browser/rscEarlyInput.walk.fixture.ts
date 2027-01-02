/** What a person does to one control, or `come`: the page's own code arrives, or that of its part `b` or `c`. */
export type WalkStep = { part: string; id: string; text: string } | { come: "page" | "b" | "c" };
export type WalkAct = Exclude<WalkStep, { come: string }>;

const isPress = ({ id }: WalkAct) => /^(?:turn|keep|send)$/.test(id);
const isColor = ({ id }: WalkAct) => /^(?:red|green|blue)$/.test(id);

export const walkOf = (seed: number): WalkStep[] => {
  let state = seed * 7919;
  const random = () => {
    state = (state * 1664525 + 1013904223) % 2 ** 32;
    return state / 2 ** 32;
  };
  for (let warmUp = 0; warmUp < 5; warmUp += 1) random();
  const pick = <Item>(items: readonly Item[]): Item => items[Math.floor(random() * items.length)] as Item;
  const steps: WalkStep[] = [];
  const pressed = new Set<string>();
  for (let left = 4 + Math.floor(random() * 6); left > 0; left -= 1) {
    const part = pick(["a", "b", "c"]);
    const id = pick("text text note note flip tick red green blue size turn keep send".split(" "));
    const text = id === "size" ? pick(["s", "m", "l"]) : /^(?:text|note)$/.test(id) ? pick(["x", "yz"]) : "";
    const act = { part, id, text };
    //? One control pressed again counts once or twice, by how soon after its part came alive.
    if (isPress(act) && pressed.size === pressed.add(`${part} ${id}`).size) continue;
    steps.push(act);
  }
  let at = Math.floor(random() * (steps.length + 1));
  for (const come of ["page", ...pick([["b", "c"] as const, ["c", "b"] as const])] as const) {
    steps.splice(at, 0, { come });
    at += 1 + Math.floor(random() * (steps.length - at));
  }
  return steps;
};

/** The acts the page answers, in the order it does: what the same person would have had to do on a page that is alive. */
export const answeredOf = (steps: WalkStep[]): WalkAct[] => {
  const live = new Set<string>();
  const order = new Map<WalkAct, number>();
  const answered: WalkAct[] = [];
  let held: WalkAct[] = [];
  const isLive = (part: string) => live.has("page") && (part === "a" || live.has(part));
  const handOver = () => {
    for (const act of [...held]) {
      if (!held.includes(act) || !isLive(act.part)) continue;
      answered.push(act);
      held = held.filter((other) => other !== act && !(isPress(act) && isPress(other) && isBefore(other, act)));
    }
  };
  const isBefore = (one: WalkAct, other: WalkAct) => (order.get(one) ?? 0) < (order.get(other) ?? 0);
  const keep = (act: WalkAct) => {
    const isSame = (other: WalkAct) =>
      other.part === act.part && (other.id === act.id || (isColor(act) && isColor(other)));
    const earlier = held.find(isSame);
    if (act.id === "text" || act.id === "note" || act.id === "size") {
      if (!earlier) held.push(act);
      else earlier.text = act.id === "size" ? act.text : earlier.text + act.text;
      return;
    }
    if (isColor(act) && earlier?.id === act.id) return;
    held = held.filter((other) => !isSame(other));
    const isAsDrawn = act.id === "red" || (!isPress(act) && !isColor(act) && !!earlier);
    if (!isAsDrawn) held.push(act);
  };
  for (const [index, step] of steps.entries()) {
    if ("come" in step) live.add(step.come);
    else {
      const act = { ...step };
      order.set(act, index);
      if (isLive(act.part)) {
        answered.push(act);
        if (act.id !== "size") held = held.filter((other) => !isPress(other));
      } else keep(act);
    }
    handOver();
  }
  return answered;
};

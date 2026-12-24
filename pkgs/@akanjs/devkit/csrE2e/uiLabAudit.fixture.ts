import path from "node:path";
import type { CsrE2eHarness } from "./csrE2eHarness.fixture";

export type LabTheme = "dark" | "light";

interface AxNode {
  ignored: boolean;
  role?: { value: string };
  name?: { value: string };
  properties?: { name: string; value: { value: unknown } }[];
  backendDOMNodeId?: number;
}

const namedRoles = new Set(
  "alertdialog button checkbox combobox dialog link listbox menu menuitem option radio radiogroup searchbox slider spinbutton switch tab textbox".split(
    " ",
  ),
);

/** Colours too close to each other, as `<what> <ink> on <ground>`, with their contrast and the first text in them. */
const faintOnPage = () => {
  type Rgba = readonly [number, number, number, number];
  const pen = new OffscreenCanvas(1, 1).getContext("2d", { willReadFrequently: true });
  if (!pen) return null;
  //? A computed colour may be written in oklab; painted, any of them reads back as RGB.
  const rgbaOf = (color: string): Rgba => {
    pen.clearRect(0, 0, 1, 1);
    pen.fillStyle = color;
    pen.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = pen.getImageData(0, 0, 1, 1).data;
    return [r, g, b, a / 255];
  };
  const over = ([r, g, b, a]: Rgba, [ur, ug, ub]: Rgba): Rgba => [
    Math.round(r * a + ur * (1 - a)),
    Math.round(g * a + ug * (1 - a)),
    Math.round(b * a + ub * (1 - a)),
    1,
  ];
  const hexOf = (color: Rgba) =>
    `#${color
      .slice(0, 3)
      .map((part) => part.toString(16).padStart(2, "0"))
      .join("")}`;
  //? Relative luminance and contrast ratio as WCAG 2 defines them.
  const luminanceOf = (color: Rgba) => {
    const [r, g, b] = color.slice(0, 3).map((part) => {
      const share = part / 255;
      return share <= 0.04045 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const ratioOf = (one: Rgba, other: Rgba) => {
    const [high, low] = [luminanceOf(one), luminanceOf(other)].sort((a, b) => b - a);
    return (high + 0.05) / (low + 0.05);
  };
  /** What is painted under `el`'s content, and how much of that content shows; null over a picture or a gradient. */
  const groundOf = (el: Element | null): { color: Rgba; opacity: number } | null => {
    if (!el) return { color: [255, 255, 255, 1], opacity: 1 };
    const { backgroundColor, backgroundImage, opacity } = getComputedStyle(el);
    if (backgroundImage !== "none") return null;
    const own = rgbaOf(backgroundColor);
    if (own[3] === 1) return { color: own, opacity: 1 };
    const under = groundOf(el.parentElement);
    return under && { color: over(own, under.color), opacity: under.opacity * Number(opacity) };
  };
  const isShown = (el: Element) => {
    const { width, height } = el.getBoundingClientRect();
    return width > 1 && height > 1 && el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  };

  const faint = new Map<string, string>();
  let measured = 0;
  const measure = (what: string, inks: string[], needed: number, on: Element | null, kind = "text") => {
    const ground = groundOf(on);
    if (!ground || on?.closest(":disabled, [aria-disabled='true']")) return;
    measured += 1;
    const pairs = inks.map((ink) => {
      const [r, g, b, a] = rgbaOf(ink);
      const drawn = over([r, g, b, a * ground.opacity], ground.color);
      return { drawn, ratio: ratioOf(drawn, ground.color) };
    });
    const best = pairs.reduce((one, other) => (other.ratio > one.ratio ? other : one));
    if (best.ratio >= needed) return;
    const pair = `${kind} ${hexOf(best.drawn)} on ${hexOf(ground.color)}`;
    if (!faint.has(pair)) faint.set(pair, `${best.ratio.toFixed(2)} of ${needed}, ${what}`);
  };

  const texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (texts.nextNode()) {
    const text = texts.currentNode.nodeValue?.trim();
    const el = texts.currentNode.parentElement;
    if (!text || !el || el.closest("script, style, svg") || !isShown(el)) continue;
    const { color, fontSize, fontWeight } = getComputedStyle(el);
    const size = Number.parseFloat(fontSize);
    const isLarge = size >= 24 || (size >= 18.66 && Number(fontWeight) >= 700);
    measure(text, [color], isLarge ? 3 : 4.5, el);
  }
  for (const field of document.querySelectorAll<HTMLInputElement>("input[placeholder], textarea[placeholder]"))
    if (!field.value && isShown(field))
      measure(field.placeholder, [getComputedStyle(field, "::placeholder").color], 4.5, field);
  //? A shape is seen by its fill or its edge, whichever stands out more. The browser draws a checkbox itself.
  const shapes =
    "[role='switch'], [role='switch'] > *, [role='radio'] > :first-child, [role='combobox'], input:not([type='checkbox']), textarea";
  for (const shape of document.querySelectorAll(shapes)) {
    if (!isShown(shape) || shape.parentElement?.closest("[role='combobox']")) continue;
    const { backgroundColor, borderBottomColor, borderBottomWidth } = getComputedStyle(shape);
    const edge = Number.parseFloat(borderBottomWidth) ? [borderBottomColor] : [];
    const control = shape.closest("[role='switch'], [role='radio'], [role='combobox'], input, textarea");
    const isOff = control?.getAttribute("aria-checked") === "false";
    const kind = `${control?.role ?? control?.localName}${isOff ? " that is off" : ""}`;
    measure("its shape", [backgroundColor, ...edge], 3, shape.parentElement, kind);
  }
  return { measured, faint: Object.fromEntries(faint) };
};

/** Looks at a page of the running app as a screen reader and a pair of tired eyes would. */
export class UiLabAudit {
  readonly #lab: CsrE2eHarness;
  #tokens: Record<LabTheme, Record<string, string>> | null = null;
  /** Controls without a name, and Tab stops without a role, by the section of the page that holds them. */
  readonly unnamed = new Set<string>();
  /** Each faint pair of colours, with its contrast and where it was first met. */
  readonly faint = new Map<string, string>();
  measured = 0;

  //? Blending rounds a channel differently from one machine to the next.
  static isSamePair(one: string, other: string) {
    const wordsOf = (pair: string) => pair.replace(/#\w{6}/g, "#");
    const channelsOf = (pair: string) =>
      [...pair.matchAll(/#(\w\w)(\w\w)(\w\w)/g)].flatMap(([, ...hex]) => hex.map((part) => Number.parseInt(part, 16)));
    const others = channelsOf(other);
    return (
      wordsOf(one) === wordsOf(other) && channelsOf(one).every((channel, at) => Math.abs(channel - others[at]) <= 2)
    );
  }

  constructor(lab: CsrE2eHarness) {
    this.#lab = lab;
  }

  /** Opens `route` in the framework's own colours, which the app replaces with a palette of its own. */
  async open(route: string, theme: LabTheme) {
    this.#tokens ??= await UiLabAudit.#frameworkTokens();
    await this.#lab.open(route, { csr: false });
    await this.#lab.evaluate(
      (name: string, tokens: Record<string, string>) => {
        const root = document.documentElement;
        root.dataset.theme = name;
        for (const [token, value] of Object.entries(tokens)) root.style.setProperty(token, value);
        const still = document.createElement("style");
        still.textContent = "*, ::before, ::after { transition: none !important; animation: none !important }";
        document.head.append(still);
      },
      theme,
      this.#tokens[theme],
    );
  }

  async look(where: string, theme: LabTheme) {
    for (const control of await this.#unnamedControls(where)) this.unnamed.add(control);
    const drawn = await this.#lab.evaluate(faintOnPage);
    this.measured += drawn?.measured ?? 0;
    for (const [pair, text] of Object.entries(drawn?.faint ?? {}))
      if (!this.faint.has(`${theme} ${pair}`)) this.faint.set(`${theme} ${pair}`, `${where}: ${text}`);
  }

  async #unnamedControls(where: string) {
    const { nodes } = await this.#lab.cdp<{ nodes: AxNode[] }>("Accessibility.getFullAXTree");
    const found: string[] = [];
    for (const { ignored, role, name, properties, backendDOMNodeId } of nodes) {
      if (ignored || !backendDOMNodeId || name?.value.trim()) continue;
      const isStop = properties?.some((property) => property.name === "focusable" && property.value.value === true);
      const kind = namedRoles.has(role?.value ?? "")
        ? role?.value
        : isStop
          ? `a Tab stop of role ${role?.value}`
          : null;
      if (kind) found.push(`${kind} in ${(await this.#sectionOf(backendDOMNodeId)) ?? where}`);
    }
    return found;
  }

  /** The heading over the sample; `the page's bar` outside of all, null in an overlay. */
  async #sectionOf(backendNodeId: number) {
    const { object } = await this.#lab.cdp<{ object: { objectId: string } }>("DOM.resolveNode", { backendNodeId });
    const { result } = await this.#lab.cdp<{ result: { value: string | null } }>("Runtime.callFunctionOn", {
      objectId: object.objectId,
      functionDeclaration: `function () {
        if (this.closest("[role=dialog], [data-akan-overlay]")) return null;
        return this.closest("section")?.querySelector("h2")?.textContent ?? "the page's bar";
      }`,
    });
    return result.value;
  }

  static async #frameworkTokens(): Promise<Record<LabTheme, Record<string, string>>> {
    const css = await Bun.file(path.join(import.meta.dir, "../../../akanjs/ui/styles.css")).text();
    const tokensOf = (theme: LabTheme) => {
      const [, block = ""] = css.split(`[data-theme="${theme}"] {\n`);
      return Object.fromEntries(
        [...block.slice(0, block.indexOf("}")).matchAll(/(--[\w-]+):\s*([^;]+);/g)].map(([, token, value]) => [
          token,
          value,
        ]),
      );
    };
    return { dark: tokensOf("dark"), light: tokensOf("light") };
  }
}

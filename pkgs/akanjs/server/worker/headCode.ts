import type { AkanHeadSnapshotV1, ResolveHeadResult } from "akanjs/client";
import { createElement, Fragment, isValidElement, type ReactElement, type ReactNode } from "react";
import { RouteHead } from "../../client/route/RouteHead";

interface CodeProps extends Record<string, unknown> {
  type?: unknown;
  src?: unknown;
  async?: unknown;
  nonce?: unknown;
  rel?: unknown;
}
type CodeTag = ReactElement<CodeProps, "script" | "style" | "link">;

/**
 * The scripts and styles of a head: no snapshot carries them, so they are drawn beside the one the other tags make. The
 * stylesheets linked between them come along, as the later of two rules wins.
 */
export class HeadCode {
  static readonly #scriptType = /^(?:module|(?:text|application)\/(?:x-)?(?:java|ecma)script)?$/i;
  readonly node: ReactNode;
  /** What of them a page moved to would have to write alike for the ones on screen to stay. */
  readonly compared: string[];

  private constructor(tags: CodeTag[]) {
    this.node = createElement(Fragment, null, ...tags);
    this.compared = tags.filter((tag) => !HeadCode.#runsNoMore(tag)).map((tag) => HeadCode.#textOf(tag));
  }

  static split(head: ResolveHeadResult): { snapshot: AkanHeadSnapshotV1; code?: HeadCode } | undefined {
    const whole = RouteHead.snapshotOf(head);
    if (whole) return { snapshot: whole };
    const children = RouteHead.childrenOf(head);
    const others = children.filter((child) => !HeadCode.#isCode(child));
    const snapshot = RouteHead.snapshotOf(createElement(Fragment, null, ...others));
    return snapshot ? { snapshot, code: new HeadCode(children.filter(HeadCode.#isCode)) } : undefined;
  }

  static #isCode(this: void, child: ReactNode): child is CodeTag {
    if (!isValidElement<CodeProps>(child)) return false;
    const isStylesheet = child.type === "link" && /(?:^|\s)stylesheet(?:\s|$)/i.test(String(child.props.rel));
    if (child.type !== "script" && child.type !== "style" && !isStylesheet) return false;
    const { dangerouslySetInnerHTML: _html, ...props } = child.props;
    return Object.values(props).every((value) => value == null || !["object", "function"].includes(typeof value));
  }

  //? React loads a script that a move brings only when it has a `src` and `async`. Any other has run with its document
  //? or never does, whether the next page is drawn whole or alone.
  static #runsNoMore({ type: tag, props: { type = "", src, async } }: CodeTag): boolean {
    if (tag !== "script" || (src && async)) return false;
    return typeof type === "string" && HeadCode.#scriptType.test(type);
  }

  //? A nonce is one document's, and a render for a move has none.
  static #textOf({ type: tag, props: { nonce: _nonce, ...props } }: CodeTag): string {
    return JSON.stringify([tag, props]);
  }
}

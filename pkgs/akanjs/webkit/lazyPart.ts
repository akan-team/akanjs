import { type ComponentType, createElement, lazy, type LazyExoticComponent, type ReactElement } from "react";
import type { LazyCode } from "./lazyCode";

type Props = Record<string, unknown>;
type PartComponent = ComponentType<Props>;
type PartReading = Promise<{ default: PartComponent }>;

//? React draws a failed part a second time before it hands the failure to a boundary, which must not fetch it again.
const shownMs = 1_000;

/** What draws one lazy piece: `React.lazy` keeps a rejection for good, so a failure already shown gets a new one. */
export class LazyPart {
  readonly #code: LazyCode<{ default: PartComponent }>;
  #component: LazyExoticComponent<PartComponent>;
  #failedAt: number | null = null;

  constructor(code: LazyCode<{ default: PartComponent }>) {
    this.#code = code;
    this.#component = lazy(this.#read);
  }

  draw(props: Props, ref: unknown): ReactElement {
    if (this.#failedAt !== null && Date.now() - this.#failedAt > shownMs) {
      this.#failedAt = null;
      this.#component = lazy(this.#read);
    }
    return createElement(this.#component, { ...props, ref } as Props);
  }

  #read = (): PartReading => {
    const reading = this.#code.read();
    if (!this.#code.module)
      void reading.catch(() => {
        this.#failedAt = Date.now();
      });
    return reading;
  };
}

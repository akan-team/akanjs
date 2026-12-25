"use client";
import { type ComponentType, createElement, lazy, Suspense } from "react";

export class LazyEditorPlugin<Props extends object> {
  readonly #load: () => Promise<ComponentType<Props>>;
  #loading: Promise<{ default: ComponentType<Props> }> | null = null;
  readonly #Component = lazy(() => this.preload());

  constructor(load: () => Promise<ComponentType<Props>>) {
    this.#load = load;
  }

  //? Called when a host builds its descriptor, so the chunk loads beside the editor's own instead of after it mounts.
  preload() {
    this.#loading ??= this.#load().then((component) => ({ default: component }));
    return this.#loading;
  }

  render(props: Props) {
    return createElement(Suspense, { fallback: null }, createElement(this.#Component, props));
  }
}

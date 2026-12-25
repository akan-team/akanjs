import type { MetafileInput, MetafileOutput } from "./clientBuildTypes";

/** What the bundler linked, by its own input keys: which chunk each module's code is in and what each module imports. */
export class ModuleGraph {
  readonly #imports = new Map<string, string[]>();
  readonly #chunks = new Map<string, string[]>();
  readonly #codeByChunk = new Map<string, string[]>();
  readonly #inputsByPath = new Map<string, string[]>();
  readonly #absOf: (input: string) => string;

  constructor(
    inputs: Record<string, MetafileInput>,
    absOf: (input: string) => string,
    outputs: ReadonlyMap<string, MetafileOutput>,
  ) {
    this.#absOf = absOf;
    for (const input of Object.keys(inputs)) this.#inputsByPath.getOrInsert(absOf(input), []).push(input);
    for (const [input, { imports = [] }] of Object.entries(inputs))
      this.#imports.set(
        input,
        imports
          .filter(({ external, kind }) => !external && kind !== "dynamic-import")
          .flatMap(({ path: imported }) => (imported in inputs ? [imported] : this.inputsOf(imported))),
      );
    for (const [chunk, info] of outputs) {
      const held = Object.entries(info.inputs ?? {}).filter(([, { bytesInOutput }]) => bytesInOutput !== 0);
      this.#codeByChunk.set(
        chunk,
        held.map(([input]) => input),
      );
      for (const [input] of held) this.#chunks.getOrInsert(input, []).push(chunk);
    }
  }

  inputsOf(file: string): string[] {
    return this.#inputsByPath.get(this.#absOf(file)) ?? [];
  }

  /** The inputs one imports, but for those it asks for with `import()`. */
  importsOf(input: string): string[] {
    return this.#imports.get(input) ?? [];
  }

  /** The modules with code in the chunk, in the order it runs: Bun also lists ones it left nothing of. */
  codeIn(chunk: string): string[] {
    return this.#codeByChunk.get(chunk) ?? [];
  }

  /** The first by name of the modules with code in the chunk: no other chunk of the bundle has it. */
  firstIn(chunk: string): string | undefined {
    return this.codeIn(chunk).toSorted()[0];
  }

  /** The chunks holding what the inputs import, in the order they run: a module left without code leads to its own. */
  neededBy(inputs: readonly string[], own: string): string[] {
    const seen = new Set(inputs);
    const needed = new Set<string>();
    //? Its own stack: a real import chain is deeper than the call stack allows. A module is settled after its imports.
    const stack = [...inputs].reverse().map((input) => ({ input, isSettled: false }));
    for (let at = stack.pop(); at; at = stack.pop()) {
      const { input, isSettled } = at;
      const chunks = (this.#chunks.get(input) ?? []).filter((chunk) => chunk !== own);
      if (isSettled) {
        for (const chunk of chunks) needed.add(chunk);
        continue;
      }
      if (!inputs.includes(input)) stack.push({ input, isSettled: true });
      if (chunks.length > 0 && !inputs.includes(input)) continue;
      for (const next of (this.#imports.get(input) ?? []).toReversed())
        if (!seen.has(next)) {
          seen.add(next);
          stack.push({ input: next, isSettled: false });
        }
    }
    return [...needed];
  }
}

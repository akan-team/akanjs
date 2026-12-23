export interface MergeCandidate {
  chunk: string;
  bytes: number;
  /** The route entries loading it, as one key; empty where only lazy code does. */
  routes: string;
  /** False for a file that has to stay one of its own, such as an entry. */
  joins: boolean;
}

//? A module both routes and lazy code load gets a chunk per set of lazy entries, mostly tiny. Joining those the same
//? routes load costs those routes nothing; the limits bound what lazy code opened elsewhere takes along.
export class ChunkMergePlan {
  static readonly pieceBytes = 16 * 1024;
  static readonly joinedBytes = 32 * 1024;

  /** `importsOf` must name every chunk that has to run before the one given. Members come smallest first. */
  static of(candidates: readonly MergeCandidate[], importsOf: (chunk: string) => Iterable<string>): string[][] {
    const groups: string[][] = [];
    for (const held of Map.groupBy(
      candidates.filter(({ routes }) => routes !== ""),
      ({ routes }) => routes,
    ).values()) {
      const members = new Set<string>();
      let total = 0;
      for (const { chunk, bytes, joins } of held.toSorted(
        (a, b) => a.bytes - b.bytes || (a.chunk < b.chunk ? -1 : 1),
      )) {
        if (!joins || bytes > ChunkMergePlan.pieceBytes || total + bytes > ChunkMergePlan.joinedBytes) continue;
        members.add(chunk);
        total += bytes;
      }
      ChunkMergePlan.#dropLoops(members, new Set(held.map(({ chunk }) => chunk)), importsOf);
      if (members.size > 1) groups.push([...members]);
    }
    return groups;
  }

  //? A file left out that a member loads and that loads another member would import the joined file it is imported by.
  //? It can only be among the chunks of the same routes: what more routes load never imports what fewer do.
  static #dropLoops(
    members: Set<string>,
    sameRoutes: ReadonlySet<string>,
    importsOf: (chunk: string) => Iterable<string>,
  ): void {
    const reachedFrom = (roots: Iterable<string>) => {
      const reached = new Set<string>();
      const queue = [...roots];
      for (const chunk of queue)
        for (const imported of importsOf(chunk))
          if (sameRoutes.has(imported) && !reached.has(imported)) {
            reached.add(imported);
            queue.push(imported);
          }
      return reached;
    };
    for (;;) {
      const between = [...reachedFrom(members)].filter((chunk) => !members.has(chunk));
      const looping = [...reachedFrom(between)].filter((chunk) => members.has(chunk));
      if (looping.length === 0) return;
      for (const chunk of looping) members.delete(chunk);
    }
  }
}

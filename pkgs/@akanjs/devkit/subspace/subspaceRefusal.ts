import type { SubspaceKnownState } from "./subspaceHistory";

export interface UndoingPush {
  name: string;
  known: SubspaceKnownState;
  undone: string[];
  /** Those of `undone` that `akan subspace pull` leaves alone. */
  byHand: string[];
  tip: string;
  overwrite?: string | null;
}

export class SubspaceRefusal {
  static readonly #listedMost = 20;
  static readonly movedOn = "the subspace gained commits while this push ran, and nothing was pushed: push again";

  static isTip(commit: string | null | undefined, tip: string) {
    return !!commit && commit.length >= 7 && tip.startsWith(commit);
  }

  static untold({ tip, overwrite }: Pick<UndoingPush, "tip" | "overwrite">) {
    return [
      "this checkout is shallow, and lacks the history that would tell whether the push undoes a customer's change:",
      "  `git fetch --unshallow` brings it, or `fetch-depth: 0` where actions/checkout made the checkout. Then push again.",
      ...SubspaceRefusal.#notTip(tip, overwrite),
    ].join("\n");
  }

  static undoing({ name, known, undone, byHand, tip, overwrite }: UndoingPush) {
    const isFirst = !known.commit && !known.isRewritten;
    const pulled = undone.filter((file) => !byHand.includes(file));
    const adopt = pulled.some((file) => file.startsWith("libs/")) ? " --adopt-libs" : "";
    return [
      ...(isFirst
        ? ["the subspace never received a push, and this one would replace or delete files it already holds:"]
        : [
            "this push would undo changes the subspace holds, and this checkout does not have them that way:",
            ...SubspaceRefusal.#list(known.incoming.map(({ sha, author, subject }) => `${sha}  ${author}  ${subject}`)),
            `in ${undone.length} file(s):`,
          ]),
      ...SubspaceRefusal.#list(undone),
      ...(known.isRewritten ? ["The branch was rewritten: it no longer holds the last push as it was sent."] : []),
      ...(known.missingHubSha
        ? [
            `The last push came from workspace commit ${known.missingHubSha}, which is not in this checkout: bring the checkout up to date (git pull), and push again.`,
          ]
        : []),
      ...(known.isRewritten && !known.commit
        ? [`Compare with \`akan subspace diff ${name}\`, and carry their changes over by hand.`]
        : pulled.length && !isFirst
          ? [`Run \`akan subspace pull ${name}${adopt}\`, commit what it brings, and push again.`]
          : []),
      ...(byHand.length && !isFirst && known.commit
        ? ["`pull` leaves these alone, so carry them over by hand:", ...SubspaceRefusal.#list(byHand)]
        : []),
      ...SubspaceRefusal.#notTip(tip, overwrite),
      `Settled another way, or not wanted: \`akan subspace push ${name} --overwrite ${tip.slice(0, 12)}\``,
    ].join("\n");
  }

  static #notTip(tip: string, overwrite?: string | null) {
    return overwrite
      ? [`--overwrite ${overwrite} is not the subspace's newest commit, which is ${tip.slice(0, 12)}.`]
      : [];
  }

  static #list(lines: string[]) {
    const more = lines.length - SubspaceRefusal.#listedMost;
    return [
      ...lines.slice(0, SubspaceRefusal.#listedMost).map((line) => `  ${line}`),
      ...(more > 0 ? [`  and ${more} more`] : []),
    ];
  }
}

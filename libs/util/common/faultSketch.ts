import type { FaultRow } from "./faultBuffer";

type SketchKind = Extract<FaultRow["kind"], "error" | "rejection" | "caught">;

//* What a page may send of an error: the server keeps far less (`FaultText`), but what a person wrote should not leave their page at all.
export class FaultSketch {
  static readonly maxMessage = 300;
  static readonly maxFrames = 5;
  static readonly #network =
    /^(?:Failed to fetch|Load failed|NetworkError|Importing a module script failed|error loading dynamically|The network connection|The Internet connection|The request timed out|Could not connect|A server with|cancelled$)/i;
  static readonly #quietNames: readonly string[] = ["AbortError", "TimeoutError", "NotAllowedError"];
  static readonly #noise = /^(?:ResizeObserver loop|Script error\.?$)/;
  static readonly #extension = /(?:chrome|moz|safari-web)-extension:\/\//;
  static readonly #frameEnd = /:\d+:\d+\)?$/;
  static readonly #lostFile = /dynamically imported module: (\S+)$/;
  static readonly #linkFailure = /does(?: not|n't) provide an export named|Importing binding name|import not found/;

  static of(kind: SketchKind, error: unknown, place: string): FaultRow | null {
    if (typeof (error as { digest?: unknown } | null)?.digest === "string") return null;
    const { name, message, stack } = error instanceof Error ? error : { name: "Error", message: error, stack: "" };
    const said = typeof message === "string" ? message : "";
    if (FaultSketch.#quietNames.includes(name)) return null;
    if (FaultSketch.#network.test(said) || FaultSketch.#noise.test(said)) return null;
    if (FaultSketch.#extension.test(stack ?? "")) return null;
    return {
      kind: FaultSketch.#linkFailure.test(said) ? "chunk" : kind,
      name: name.slice(0, 40),
      message: FaultSketch.#withoutWords(said),
      place,
      code: FaultSketch.#framesOf(stack ?? ""),
      num: 1,
    };
  }

  //? Safari does not name the file it could not import.
  static lostFileOf(said: unknown) {
    const text = said instanceof Error ? said.message : typeof said === "string" ? said : "";
    return FaultSketch.#lostFile.exec(text)?.[1] ?? null;
  }

  //? A name in quotes stays only as an engine writes it, after `(reading`, `(setting` or `(evaluating`.
  static #withoutWords(message: string) {
    return message
      .slice(0, FaultSketch.maxMessage)
      .replace(/(\((?:reading|setting|evaluating) )?(['"`“])(.*?)['"`”]/g, (whole, head?: string) =>
        head ? whole : "…",
      )
      .replace(/\S*[^\x20-\x7e…]\S*/g, "…")
      .replace(/\S*(?:@|:\/\/)\S*/g, "…");
  }

  static #framesOf(stack: string) {
    return stack
      .split("\n")
      .filter((line) => FaultSketch.#frameEnd.test(line.trim()))
      .slice(0, FaultSketch.maxFrames)
      .map((line) => line.trim().slice(0, 200))
      .join("\n");
  }
}

import path from "node:path";
import type { BunPlugin } from "bun";
import { readModuleSource } from "../util/moduleSource";
import { hasMacroImport, loaderFor } from "../util/moduleSyntax";
import { createScanner, ts } from "../util/typescript";
import { MacroStandIn } from "./macroStandIn";
import { SignalDescriptors } from "./signalDescriptors";

interface Token {
  text: string;
  start: number;
  end: number;
}

interface Edit {
  start: number;
  end: number;
  text: string;
}

export class ServerFetchRewrites {
  static readonly #files = /[/\\]lib[/\\](?:useClient|usePage|__client[/\\][^/\\]+\.fetch)\.(ts|tsx|js|jsx)$/;
  static readonly #serverImport = 'import { fetch as serverFetch } from "./sig";';
  static readonly #wholeImport = ServerFetchRewrites.#textsOf(SignalDescriptors.wholeMacroImport);
  static readonly #wholeCall = ServerFetchRewrites.#textsOf(SignalDescriptors.wholeMacroCall);
  static readonly #pieceImport = ServerFetchRewrites.#textsOf(SignalDescriptors.pieceMacroImport);
  static readonly #fetchProto = ServerFetchRewrites.#textsOf("const fetchProto = FetchClient.build<");
  static readonly #pageFetchProto = ServerFetchRewrites.#textsOf(
    "const fetchProto = FetchClient.build<typeof signal>({}, {});",
  );
  static readonly #macroAttribute = ServerFetchRewrites.#textsOf('with { type: "macro" }');
  static readonly #signalModules = new Set(['"./sig"', '"../sig"']);

  static plugin(): BunPlugin {
    return {
      name: "akan-server-use-client-fetch",
      setup(build) {
        build.onLoad({ filter: ServerFetchRewrites.#files }, async (args) => {
          const source = readModuleSource(args.path);
          const transformed = ServerFetchRewrites.transform(source, args.path);
          return transformed === source ? undefined : { contents: transformed, loader: loaderFor(args.path) };
        });
      },
    };
  }

  static transform(source: string, file: string): string {
    const isPiece = path.basename(path.dirname(file)) === "__client";
    if (!isPiece && path.basename(file).startsWith("usePage.")) return ServerFetchRewrites.usePage(source, file);
    const undone = MacroStandIn.undone(source, file);
    const rewritten = isPiece
      ? ServerFetchRewrites.clientPiece(undone, file)
      : ServerFetchRewrites.useClient(undone, file);
    return rewritten === undone ? source : rewritten;
  }

  static useClient(source: string, file = "lib/useClient.ts"): string {
    if (!hasMacroImport(source)) return source;
    const tokens = ServerFetchRewrites.#tokenize(source);
    if (!ServerFetchRewrites.#importsSignalMacro(tokens)) return source;
    const importAt = ServerFetchRewrites.#indexOf(tokens, ServerFetchRewrites.#wholeImport);
    if (importAt === -1) throw ServerFetchRewrites.#unknownShape(file);
    const edits: Edit[] = [
      ServerFetchRewrites.#editOf(
        tokens,
        importAt,
        ServerFetchRewrites.#wholeImport,
        ServerFetchRewrites.#serverImport,
      ),
    ];
    const fetchProtoAt = ServerFetchRewrites.#indexOf(tokens, ServerFetchRewrites.#fetchProto);
    if (fetchProtoAt !== -1) {
      const last = tokens.slice(fetchProtoAt).find(({ text }) => text === ";");
      if (!last) throw ServerFetchRewrites.#unknownShape(file);
      edits.push({
        start: tokens[fetchProtoAt].start,
        end: last.end,
        text: "const fetchProto = FetchClient.build<typeof signal>(cnst, serverFetch.serializedSignal, { base: serverFetch });",
      });
    } else {
      const callAt = ServerFetchRewrites.#indexOf(tokens, ServerFetchRewrites.#wholeCall);
      if (callAt === -1) throw ServerFetchRewrites.#unknownShape(file);
      edits.push(
        ServerFetchRewrites.#editOf(tokens, callAt, ServerFetchRewrites.#wholeCall, "serverFetch.serializedSignal"),
      );
    }
    return ServerFetchRewrites.#apply(source, edits);
  }

  static clientPiece(source: string, file = "lib/__client/<module>.fetch.ts"): string {
    if (!hasMacroImport(source)) return source;
    const tokens = ServerFetchRewrites.#tokenize(source);
    if (!ServerFetchRewrites.#importsSignalMacro(tokens)) return source;
    const at = ServerFetchRewrites.#indexOf(tokens, ServerFetchRewrites.#pieceImport);
    if (at === -1) throw ServerFetchRewrites.#unknownShape(file);
    return ServerFetchRewrites.#apply(source, [
      ServerFetchRewrites.#editOf(
        tokens,
        at,
        ServerFetchRewrites.#pieceImport,
        'import { getSerializedSignalOf } from "../sig";',
      ),
    ]);
  }

  static usePage(source: string, file = "lib/usePage.ts"): string {
    if (!source.includes("FetchClient.build")) return source;
    const tokens = ServerFetchRewrites.#tokenize(source);
    if (ServerFetchRewrites.#importsSignalMacro(tokens)) throw ServerFetchRewrites.#unknownShape(file);
    const at = ServerFetchRewrites.#indexOf(tokens, ServerFetchRewrites.#pageFetchProto);
    if (at === -1) return source;
    const { start, end } = ServerFetchRewrites.#editOf(tokens, at, ServerFetchRewrites.#pageFetchProto, "");
    return [
      `${ServerFetchRewrites.#serverImport}\n`,
      source.slice(0, start),
      "const fetchProto = FetchClient.build<typeof signal>({}, {}, { base: serverFetch });",
      source.slice(end),
    ].join("");
  }

  static #unknownShape(file: string): Error {
    return new Error(
      `${file} imports the signal macro in a shape the server build cannot rewrite, so the server would render with ` +
        "the descriptors of build time. Regenerate it with `akan sync`; if it is as generated, the template and " +
        "`ServerFetchRewrites` have drifted apart.",
    );
  }

  static #importsSignalMacro(tokens: Token[]): boolean {
    const attribute = ServerFetchRewrites.#macroAttribute;
    for (let idx = 1; idx + attribute.length <= tokens.length; idx += 1) {
      if (!ServerFetchRewrites.#signalModules.has(tokens[idx - 1].text)) continue;
      if (attribute.every((text, offset) => tokens[idx + offset].text === text)) return true;
    }
    return false;
  }

  static #editOf(tokens: Token[], at: number, pattern: readonly string[], text: string): Edit {
    return { start: tokens[at].start, end: tokens[at + pattern.length - 1].end, text };
  }

  static #apply(source: string, edits: Edit[]): string {
    let transformed = source;
    for (const { start, end, text } of edits.sort((a, b) => b.start - a.start))
      transformed = transformed.slice(0, start) + text + transformed.slice(end);
    return transformed;
  }

  static #textsOf(statement: string): readonly string[] {
    return ServerFetchRewrites.#tokenize(statement).map(({ text }) => text);
  }

  //? The scanner, not the parser: parsing recurses per nesting level and overflows the stack on a deep `{` run.
  static #tokenize(source: string): Token[] {
    const scanner = createScanner(true, source);
    const tokens: Token[] = [];
    for (let kind = scanner.scan(); kind !== ts.SyntaxKind.EndOfFileToken; kind = scanner.scan()) {
      const text =
        kind === ts.SyntaxKind.StringLiteral ? JSON.stringify(scanner.getTokenValue()) : scanner.getTokenText();
      tokens.push({ text, start: scanner.getTokenStart(), end: scanner.getTokenEnd() });
    }
    return tokens;
  }

  static #indexOf(tokens: Token[], pattern: readonly string[]): number {
    for (let idx = 0; idx + pattern.length <= tokens.length; idx += 1) {
      if (pattern.every((text, offset) => tokens[idx + offset].text === text)) return idx;
    }
    return -1;
  }
}

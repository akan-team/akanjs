import { readFileSync } from "node:fs";
import path from "node:path";
import type { Readable, Writable } from "node:stream";
import { fileURLToPath, pathToFileURL } from "node:url";
import { AkanIndex } from "./akanIndex";
import { LspConnection, lspErrors, type LspId, type LspMessage } from "./lspConnection";
import type { AkanSpan } from "./moduleFacts";
import type { AkanTarget } from "./nameTable";
import type { Ts } from "./typescript";
import { WorkspaceIndexHost } from "./workspaceIndexHost";

export interface AkanLanguageServerOptions {
  ts: Ts;
  input: Readable;
  output: Writable;
  exit: (code: number) => void;
}

interface Position {
  line: number;
  character: number;
}

interface PositionParams {
  textDocument: { uri: string };
  position: Position;
  context?: { includeDeclaration?: boolean };
}

interface InitializeParams {
  rootUri?: string | null;
  rootPath?: string | null;
  workspaceFolders?: { uri: string }[] | null;
  capabilities?: {
    workspace?: { didChangeWatchedFiles?: { dynamicRegistration?: boolean; relativePatternSupport?: boolean } };
    textDocument?: { hover?: { contentFormat?: string[] } };
  };
}

interface WorkspaceRoot {
  root: string;
  index: AkanIndex;
}

const infoMessage = 3;
const createdOrDeleted = 5;
const unknownMethod = Symbol("unknownMethod");

const fileOf = (uri: string) => {
  try {
    return fileURLToPath(uri);
  } catch {
    return null;
  }
};

const offsetAt = (text: string, { line, character }: Position) => {
  const breaks = [...text.matchAll(/\r\n|\r|\n/g)];
  if (line > breaks.length) return text.length;
  const start = line === 0 ? 0 : breaks[line - 1].index + breaks[line - 1][0].length;
  const end = line < breaks.length ? breaks[line].index : text.length;
  return Math.min(start + character, end);
};

//? TypeScript also breaks lines at U+2028 and U+2029 and LSP does not, so ranges are counted here, not taken from spans.
const positionAt = (text: string, offset: number): Position => {
  const breaks = [...text.slice(0, offset).matchAll(/\r\n|\r|\n/g)];
  const last = breaks.at(-1);
  return { line: breaks.length, character: last ? offset - last.index - last[0].length : offset };
};

const escapeMarkdown = (text: string) => text.replace(/[\\`*_{}[\]()#+\-.!|<>]/g, "\\$&");

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

const yieldToLoop = () => new Promise<void>((resolve) => setImmediate(resolve));

export class AkanLanguageServer {
  readonly #ts: Ts;
  readonly #connection: LspConnection;
  readonly #exit: (code: number) => void;
  readonly #open = new Map<string, string>();
  readonly #host: WorkspaceIndexHost<WorkspaceRoot>;
  #ready: Promise<void> = Promise.resolve();
  #queue: Promise<void> = Promise.resolve();
  #watchesFiles: boolean = false;
  #watchesRelative: boolean = false;
  #hoversMarkdown: boolean = true;
  #isInitialized: boolean = false;
  #isShutdown: boolean = false;

  constructor({ ts, input, output, exit }: AkanLanguageServerOptions) {
    this.#ts = ts;
    this.#exit = exit;
    this.#connection = new LspConnection(input, output, (message) => this.#handle(message));
    this.#host = new WorkspaceIndexHost({
      readText: this.#readText,
      list: WorkspaceIndexHost.listSources,
      onError: (fileName, error) => this.#log(`akan: ${fileName}: ${messageOf(error)}`),
    });
    input.on("end", () => this.#stop());
  }

  //? One message at a time: a request waiting on the first index must not see a didChange that was sent after it.
  #handle(message: LspMessage) {
    this.#queue = this.#queue.then(() => this.#process(message)).catch((error: unknown) => this.#log(messageOf(error)));
  }

  async #process({ id, method, params }: LspMessage) {
    if (method === undefined) return;
    if (id !== undefined && id !== null) return await this.#answer(id, method, params);
    if (this.#isInitialized || method === "exit") this.#notified(method, params);
  }

  async #answer(id: LspId, method: string, params: unknown) {
    if (!this.#isInitialized && method !== "initialize")
      return this.#connection.fail(id, lspErrors.serverNotInitialized, "The server is not initialized yet.");
    if (this.#isShutdown) return this.#connection.fail(id, lspErrors.invalidRequest, "The server is shutting down.");
    try {
      const result = await this.#result(method, params);
      if (result === unknownMethod) this.#connection.fail(id, lspErrors.methodNotFound, `${method} is not supported.`);
      else this.#connection.respond(id, result);
    } catch (error) {
      this.#connection.fail(id, lspErrors.internalError, messageOf(error));
    }
  }

  async #result(method: string, params: unknown) {
    switch (method) {
      case "initialize":
        return this.#initialize(params as InitializeParams);
      case "shutdown":
        this.#isShutdown = true;
        return null;
      case "textDocument/definition":
        return await this.#definition(params as PositionParams);
      case "textDocument/references":
        return await this.#references(params as PositionParams);
      case "textDocument/hover":
        return await this.#hover(params as PositionParams);
      default:
        return unknownMethod;
    }
  }

  #notified(method: string, params: unknown) {
    switch (method) {
      case "initialized":
        return this.#watch();
      case "exit":
        return this.#stop();
      case "textDocument/didOpen": {
        const { textDocument } = params as { textDocument: { uri: string; text: string } };
        return this.#opened(textDocument.uri, textDocument.text);
      }
      case "textDocument/didChange": {
        const { textDocument, contentChanges } = params as {
          textDocument: { uri: string };
          contentChanges: { text: string }[];
        };
        const text = contentChanges.at(-1)?.text;
        return text === undefined ? undefined : this.#changed(textDocument.uri, text);
      }
      case "textDocument/didClose":
        return this.#closed((params as { textDocument: { uri: string } }).textDocument.uri);
      case "workspace/didChangeWatchedFiles":
        for (const { uri } of (params as { changes: { uri: string }[] }).changes) this.#changedOnDisk(uri);
        return;
      default:
        return;
    }
  }

  #initialize(params: InitializeParams) {
    this.#isInitialized = true;
    const watched = params.capabilities?.workspace?.didChangeWatchedFiles;
    this.#watchesFiles = watched?.dynamicRegistration === true;
    this.#watchesRelative = watched?.relativePatternSupport === true;
    this.#hoversMarkdown = params.capabilities?.textDocument?.hover?.contentFormat?.includes("markdown") ?? true;
    const given = params.workspaceFolders?.length
      ? params.workspaceFolders.map((folder) => fileOf(folder.uri))
      : [params.rootUri ? fileOf(params.rootUri) : (params.rootPath ?? null)];
    const roots = new Set(given.flatMap((dir) => (dir ? [WorkspaceIndexHost.workspaceRootOf(path.resolve(dir))] : [])));
    this.#host.use(
      [...roots].flatMap((root) => (root ? [{ root, index: new AkanIndex({ ts: this.#ts, root }) }] : [])),
    );
    this.#ready = yieldToLoop().then(() => this.#fill());
    return {
      capabilities: {
        positionEncoding: "utf-16",
        textDocumentSync: { openClose: true, change: 1 },
        definitionProvider: true,
        referencesProvider: true,
        hoverProvider: true,
      },
      serverInfo: { name: "akan-language-server" },
    };
  }

  async #fill() {
    for (const entry of this.#host.entries) {
      const started = Date.now();
      const failures = (await this.#host.fill(entry.index, await this.#host.sourcesOf(entry.root)))?.failures ?? [];
      const skipped = failures.length ? `; skipped ${failures.length}: ${messageOf(failures[0])}` : "";
      this.#log(`akan: indexed ${entry.index.fileCount} files in ${Date.now() - started}ms at ${entry.root}${skipped}`);
    }
  }

  #watch() {
    if (!this.#watchesFiles || !this.#host.entries.length) return;
    //? A plain pattern is matched only inside the editor's own folders, which may sit below the indexed root.
    const globsOf = (pattern: string) =>
      this.#watchesRelative
        ? this.#host.entries.map(({ root }) => ({ globPattern: { baseUri: pathToFileURL(root).href, pattern } }))
        : [{ globPattern: `**/${pattern}` }];
    const watchers = [
      ...globsOf(WorkspaceIndexHost.sourceGlob),
      ...globsOf(WorkspaceIndexHost.folderGlob).map((watcher) => ({ ...watcher, kind: createdOrDeleted })),
    ];
    this.#connection.request("client/registerCapability", {
      registrations: [
        { id: "akan-source-files", method: "workspace/didChangeWatchedFiles", registerOptions: { watchers } },
      ],
    });
  }

  #stop() {
    this.#host.clear();
    this.#exit(this.#isShutdown ? 0 : 1);
  }

  #log(message: string) {
    this.#connection.notify("window/logMessage", { type: infoMessage, message });
  }

  #readText = (fileName: string) => {
    const open = this.#open.get(path.resolve(fileName));
    if (open !== undefined) return open;
    try {
      return readFileSync(fileName, "utf8");
    } catch {
      return undefined;
    }
  };

  #locationsOf(spans: AkanSpan[]) {
    const texts = new Map<string, string | undefined>();
    return spans.map(({ fileName, start, end, line, character, endLine, endCharacter }) => {
      if (!texts.has(fileName)) texts.set(fileName, this.#readText(fileName));
      const text = texts.get(fileName);
      return {
        uri: pathToFileURL(fileName).href,
        range:
          text === undefined
            ? { start: { line, character }, end: { line: endLine, character: endCharacter } }
            : { start: positionAt(text, start), end: positionAt(text, end) },
      };
    });
  }

  #opened(uri: string, text: string) {
    const fileName = fileOf(uri);
    if (!fileName) return;
    this.#open.set(path.resolve(fileName), text);
    this.#host.refresh(path.resolve(fileName));
  }

  #changed(uri: string, text: string) {
    const fileName = fileOf(uri);
    if (!fileName) return;
    const key = path.resolve(fileName);
    this.#open.set(key, text);
    this.#host.schedule(key);
  }

  #closed(uri: string) {
    const fileName = fileOf(uri);
    if (!fileName) return;
    const key = path.resolve(fileName);
    this.#host.cancel(key);
    this.#open.delete(key);
    this.#host.refresh(key);
  }

  #changedOnDisk(uri: string) {
    const target = fileOf(uri);
    if (!target) return;
    for (const fileName of this.#host.sourcesAt(path.resolve(target)))
      if (!this.#open.has(fileName)) this.#host.refresh(fileName);
  }

  async #locate({ textDocument, position }: PositionParams) {
    await this.#ready;
    this.#host.flush();
    const given = fileOf(textDocument.uri);
    const fileName = given ? path.resolve(given) : null;
    const entry = fileName ? this.#host.entryOf(fileName) : null;
    const text = fileName ? this.#readText(fileName) : undefined;
    if (!fileName || !entry || text === undefined) return null;
    return { entry, fileName, text, offset: offsetAt(text, position) };
  }

  async #definition(params: PositionParams) {
    const at = await this.#locate(params);
    return (
      at && this.#locationsOf(at.entry.index.definitionAt(at.fileName, at.text, at.offset).map(({ span }) => span))
    );
  }

  async #references(params: PositionParams) {
    const at = await this.#locate(params);
    if (!at) return null;
    const uses = at.entry.index.referencesAt(at.fileName, at.offset, this.#readText);
    const key =
      params.context?.includeDeclaration && uses.length ? at.entry.index.sourceKeyAt(at.fileName, at.offset) : null;
    return this.#locationsOf(key ? [key.span, ...uses] : uses);
  }

  async #hover(params: PositionParams) {
    const at = await this.#locate(params);
    const hover = at?.entry.index.hoverAt(at.fileName, at.text, at.offset);
    if (!at || !hover) return null;
    const lines = this.#locationsOf(hover.targets.map(({ span }) => span)).map(({ range }) => range.start.line + 1);
    const lineOf = (target: AkanTarget, idx: number) => {
      const summary = [target.label, ...target.detail].join(" · ");
      const where = `${path.relative(at.entry.root, target.span.fileName).split(path.sep).join("/")}:${lines[idx]}`;
      return this.#hoversMarkdown
        ? `**akan** · ${escapeMarkdown(summary)} — \`${where}\``
        : `akan · ${summary} — ${where}`;
    };
    return {
      contents: {
        kind: this.#hoversMarkdown ? "markdown" : "plaintext",
        value: hover.targets.map(lineOf).join("\n\n"),
      },
    };
  }
}

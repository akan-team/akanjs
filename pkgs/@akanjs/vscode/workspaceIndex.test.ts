import { afterEach, describe, expect, it, mock } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { WorkspaceIndexHost } from "@akanjs/language";

interface FakeUri {
  scheme: string;
  fsPath: string;
  path: string;
  toString: () => string;
}

const uriOf = (fsPath: string): FakeUri => ({
  scheme: "file",
  fsPath,
  path: fsPath,
  toString: () => `file://${fsPath}`,
});

class FakeEmitter<T> {
  readonly #listeners = new Set<(event: T) => void>();
  event = (listener: (event: T) => void) => {
    this.#listeners.add(listener);
    return { dispose: () => this.#listeners.delete(listener) };
  };
  fire(event: T) {
    for (const listener of this.#listeners) listener(event);
  }
  dispose() {
    this.#listeners.clear();
  }
}

class FakeWatcher {
  readonly pattern: string;
  readonly ignoresChanges: boolean;
  readonly created = new FakeEmitter<FakeUri>();
  readonly changed = new FakeEmitter<FakeUri>();
  readonly deleted = new FakeEmitter<FakeUri>();
  readonly onDidCreate = this.created.event;
  readonly onDidChange = this.changed.event;
  readonly onDidDelete = this.deleted.event;
  isDisposed = false;

  constructor(pattern: string, ignoresChanges: boolean) {
    this.pattern = pattern;
    this.ignoresChanges = ignoresChanges;
  }

  dispose() {
    this.isDisposed = true;
  }
}

const deletedFiles = new FakeEmitter<{ files: FakeUri[] }>();
const renamedFiles = new FakeEmitter<{ files: { oldUri: FakeUri; newUri: FakeUri }[] }>();
const never = new FakeEmitter<never>();
let watchers: FakeWatcher[] = [];
let folders: { uri: FakeUri; name: string }[] = [];

void mock.module("vscode", () => ({
  Uri: { file: uriOf },
  EventEmitter: FakeEmitter,
  Disposable: {
    from: (...all: { dispose: () => void }[]) => ({
      dispose: () => {
        for (const each of all) each.dispose();
      },
    }),
  },
  RelativePattern: class {
    readonly pattern: string;
    constructor(_base: unknown, pattern: string) {
      this.pattern = pattern;
    }
  },
  workspace: {
    get workspaceFolders() {
      return folders;
    },
    textDocuments: [],
    isTrusted: false,
    findFiles: async () => WorkspaceIndexHost.listSources(folders[0]?.uri.fsPath ?? "").map(uriOf),
    createFileSystemWatcher: ({ pattern }: { pattern: string }, _creates?: boolean, ignoresChanges = false) => {
      const watcher = new FakeWatcher(pattern, ignoresChanges);
      watchers.push(watcher);
      return watcher;
    },
    onDidChangeTextDocument: never.event,
    onDidCloseTextDocument: never.event,
    onDidChangeWorkspaceFolders: never.event,
    onDidGrantWorkspaceTrust: never.event,
    onDidDeleteFiles: deletedFiles.event,
    onDidRenameFiles: renamedFiles.event,
  },
}));

const { WorkspaceIndex } = await import("./workspaceIndex");

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const opened = async () => {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "akan-vscode-index-")));
  roots.push(root);
  const at = (file: string) => path.join(root, file);
  for (const file of ["lib/memo/memo.signal.ts", "lib/memo/Memo.View.tsx", "lib/task/task.signal.ts"]) {
    mkdirSync(path.dirname(at(`apps/demo/${file}`)), { recursive: true });
    writeFileSync(at(`apps/demo/${file}`), "export const a = 1;\n");
  }
  watchers = [];
  folders = [{ uri: uriOf(root), name: "demo" }];
  const workspace = new WorkspaceIndex({ appendLine: () => undefined } as never);
  await workspace.rebuild();
  const count = () => workspace.folderOf(uriOf(at("apps/demo/lib/x.ts")) as never)?.index.fileCount;
  let changes = 0;
  workspace.onDidChange(() => (changes += 1));
  return { workspace, at, count, changes: () => changes };
};

/** What the editor reports of a folder: one event, on the watchers whose pattern matches a path with no extension. */
const folderEvent = (kind: "created" | "deleted", folder: string) => {
  for (const watcher of watchers) if (!watcher.pattern.includes(".")) watcher[kind].fire(uriOf(folder));
};

describe("the editor's index", () => {
  it("drops the files of a deleted folder and takes those of a new one, from one event each", async () => {
    const { workspace, at, count, changes } = await opened();
    expect(count()).toBe(3);
    renameSync(at("apps/demo/lib/memo"), at("apps/demo/lib/note"));
    folderEvent("deleted", at("apps/demo/lib/memo"));
    expect(count()).toBe(1);
    folderEvent("created", at("apps/demo/lib/note"));
    expect(count()).toBe(3);
    expect(changes()).toBe(2);
    workspace.dispose();
    expect(watchers.every((watcher) => watcher.isDisposed)).toBe(true);
  });

  it("follows a folder renamed or deleted in the editor itself", async () => {
    const { workspace, at, count } = await opened();
    renameSync(at("apps/demo/lib/memo"), at("apps/demo/lib/note"));
    renamedFiles.fire({
      files: [{ oldUri: uriOf(at("apps/demo/lib/memo")), newUri: uriOf(at("apps/demo/lib/note")) }],
    });
    expect(count()).toBe(3);
    rmSync(at("apps/demo/lib/note"), { recursive: true });
    deletedFiles.fire({ files: [uriOf(at("apps/demo/lib/note"))] });
    expect(count()).toBe(1);
    expect(existsSync(at("apps/demo/lib/task"))).toBe(true);
    workspace.dispose();
  });
});

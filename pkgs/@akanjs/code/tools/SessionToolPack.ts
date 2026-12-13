import { Database } from "bun:sqlite";
import { akanCodePaths } from "@akanjs/devkit/codeAgent";
import type { ExtensionAPI, InlineExtension, SessionInfo } from "@earendil-works/pi-coding-agent";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import { type CodeAgentProfile, codeAgentClip } from "akanjs/common";
import { Type } from "typebox";

export interface SessionToolPackOptions {
  workspaceRoot: string;
  cwd: string;
  sessionDir?: string;
  profile: CodeAgentProfile;
  /** Excluded from results: reading your own transcript back is a way to spend a context window twice. */
  currentSessionId: () => string;
}

export interface SessionSearchDoc {
  id: string;
  name: string;
  modified: string;
  text: string;
}

export interface SessionSearchHit {
  id: string;
  name: string;
  modified: string;
  snippet: string;
}

const snippetChars = 240;

export class CodeSessionSearch {
  static search(docs: SessionSearchDoc[], query: string, limit = 5): SessionSearchHit[] {
    const trimmed = query.trim();
    if (!trimmed || !docs.length) return [];
    try {
      const db = new Database(":memory:");
      try {
        db.exec("CREATE VIRTUAL TABLE sessions USING fts5(id UNINDEXED, name, modified UNINDEXED, body);");
        const insert = db.prepare("INSERT INTO sessions (id, name, modified, body) VALUES (?, ?, ?, ?);");
        for (const doc of docs) insert.run(doc.id, doc.name, doc.modified, doc.text);
        const terms = trimmed
          .split(/\s+/)
          .filter(Boolean)
          .map((t) => `"${t.replaceAll('"', '""')}"*`)
          .join(" ");
        if (!terms) return [];
        const rows = db
          .prepare(
            "SELECT id, name, modified, snippet(sessions, 3, '', '', '…', 24) AS snippet FROM sessions WHERE sessions MATCH ? ORDER BY bm25(sessions) LIMIT ?;",
          )
          .all(terms, limit) as Array<{ id: string; name: string; modified: string; snippet: string }>;
        if (rows.length) {
          return rows.map((row) => ({
            id: row.id,
            name: row.name,
            modified: row.modified,
            snippet: row.snippet.replace(/\s+/g, " "),
          }));
        }
      } finally {
        db.close();
      }
    } catch {
      return CodeSessionSearch.#fallback(docs, trimmed, limit);
    }
    return CodeSessionSearch.#fallback(docs, trimmed, limit);
  }

  static #fallback(docs: SessionSearchDoc[], query: string, limit: number): SessionSearchHit[] {
    const needle = query.toLowerCase();
    return docs
      .filter((doc) => doc.text.toLowerCase().includes(needle) || doc.name.toLowerCase().includes(needle))
      .slice(0, limit)
      .map((doc) => {
        const at = Math.max(0, doc.text.toLowerCase().indexOf(needle));
        const snippet = doc.text.slice(Math.max(0, at - 80), at + snippetChars).replace(/\s+/g, " ");
        return { id: doc.id, name: doc.name, modified: doc.modified, snippet };
      });
  }
}

export class SessionToolPack {
  readonly #options: SessionToolPackOptions;

  constructor(options: SessionToolPackOptions) {
    this.#options = options;
  }

  static readonly toolNames = ["session_search", "session_read"];

  names() {
    return this.#options.profile.session.crossSession ? SessionToolPack.toolNames : [];
  }

  extension(): InlineExtension | undefined {
    if (!this.names().length) return undefined;
    return { name: "akan-sessions", factory: (pi: ExtensionAPI) => this.#register(pi) };
  }

  #register(pi: ExtensionAPI) {
    pi.registerTool({
      name: "session_search",
      label: "Search sessions",
      description:
        "Full-text FTS5 search over earlier coding-agent conversations in this workspace. Returns ranked matching sessions with snippets.",
      promptSnippet: "session_search: ranked full-text search across earlier workspace sessions",
      parameters: Type.Object({
        query: Type.String({ description: "Keywords or phrase to search for." }),
        limit: Type.Optional(Type.Number({ description: "How many sessions to return, default 5." })),
      }),
      execute: async (_id, params) => {
        const matches = await this.#search(params.query, params.limit ?? 5);
        return { content: [{ type: "text", text: matches }], details: undefined };
      },
    });
    pi.registerTool({
      name: "session_read",
      label: "Read session",
      description: "Read one earlier conversation, found with session_search, with optional offset/limit pagination.",
      promptSnippet: "session_read: read an earlier conversation by id with optional pagination",
      parameters: Type.Object({
        sessionId: Type.String(),
        offset: Type.Optional(Type.Number({ description: "Character offset to start reading from (default 0)." })),
        limit: Type.Optional(Type.Number({ description: "Max characters to read (default 16000)." })),
      }),
      execute: async (_id, params) => {
        const text = await this.#read(params.sessionId, params.offset, params.limit);
        return { content: [{ type: "text", text }], details: undefined, isError: text.startsWith("No session") };
      },
    });
  }

  async #search(query: string, limit: number) {
    const docs: SessionSearchDoc[] = (await this.#list())
      .filter((session) => session.id !== this.#options.currentSessionId())
      .map((session) => ({
        id: session.id,
        name: session.name ?? "",
        modified: session.modified.toISOString().slice(0, 10),
        text: session.allMessagesText,
      }));
    const hits = CodeSessionSearch.search(docs, query, limit);
    if (!hits.length) return `No earlier session mentions "${query}".`;
    return hits
      .map((hit) => `- ${hit.id} (${hit.modified}${hit.name ? `, "${hit.name}"` : ""})\n  …${hit.snippet}…`)
      .join("\n");
  }

  async #read(sessionId: string, offset = 0, limit = 16_000) {
    const session = (await this.#list()).find((entry) => entry.id === sessionId);
    if (!session) return `No session with id ${sessionId} in this workspace.`;
    const start = Math.max(0, Math.trunc(offset));
    const max = Math.max(256, Math.min(Math.trunc(limit), 32_000));
    const total = session.allMessagesText.length;
    if (start === 0 && total <= max) return codeAgentClip(session.allMessagesText, max);
    const slice = session.allMessagesText.slice(start, start + max);
    const tail = start + slice.length < total ? `\n[chars ${start}-${start + slice.length} of ${total}]` : "";
    return `${slice}${tail}`;
  }

  // This workspace's directory only: a global list would reach another checkout's conversations.
  async #list(): Promise<SessionInfo[]> {
    return await SessionManager.list(
      this.#options.cwd,
      this.#options.sessionDir ?? akanCodePaths.sessionsDir(this.#options.workspaceRoot),
    );
  }
}

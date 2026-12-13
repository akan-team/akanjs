import { randomUUID } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { akanCodePaths } from "@akanjs/devkit/codeAgent";
import type { ExtensionAPI, InlineExtension } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

export type AkanMemoryScope = "user" | "project" | "local";

export interface MemoryPatchProposal {
  id: string;
  scope: AkanMemoryScope;
  topic: string;
  content: string;
  createdAt: string;
}

const secretPatterns: RegExp[] = [
  /\b(?:sk-[A-Za-z0-9_-]{16,}|ghp_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16})\b/g,
  /-----BEGIN [A-Z ]+PRIVATE KEY-----[\s\S]*?-----END [A-Z ]+PRIVATE KEY-----/g,
  /\bBearer\s+[A-Za-z0-9._-]{16,}\b/gi,
];

const redactSecrets = (text: string): string => {
  let out = text;
  for (const pattern of secretPatterns) out = out.replace(pattern, "[REDACTED]");
  return out;
};

const safeTopic = (topic: string): string =>
  topic
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "") || "notes";
const safeProposalId = (id: string): boolean => /^[a-z0-9-]+$/i.test(id);

const isContainedIn = (root: string, target: string): boolean => {
  const realRoot = existsSync(root) ? realpathSync(root) : path.resolve(root);
  try {
    if (lstatSync(target).isSymbolicLink()) return false;
  } catch {}
  const parent = path.dirname(target);
  const realParent = existsSync(parent) ? realpathSync(parent) : path.resolve(parent);
  const candidate = existsSync(target) ? realpathSync(target) : path.join(realParent, path.basename(target));
  const rel = path.relative(realRoot, candidate);
  return !rel.startsWith("..") && !path.isAbsolute(rel);
};

export class AkanMemory {
  static readonly toolNames = ["memory_read", "memory_propose", "memory_inbox"];

  readonly #workspaceRoot: string;
  readonly #userDir: string;
  readonly #projectDir: string;
  readonly #localDir: string;
  readonly #inboxDir: string;
  #snapshotText: string | null = null;

  constructor(workspaceRoot: string, options: { userDir?: string } = {}) {
    this.#workspaceRoot = path.resolve(workspaceRoot);
    this.#userDir = options.userDir ?? path.join(akanCodePaths.globalDir(), "memory");
    this.#projectDir = path.join(this.#workspaceRoot, ".akan", "code", "memory");
    this.#localDir = path.join(this.#workspaceRoot, ".akan", "code", "memory.local");
    this.#inboxDir = path.join(this.#workspaceRoot, ".akan", "code", "memory-inbox");
  }

  dirOf(scope: AkanMemoryScope): string {
    if (scope === "user") return this.#userDir;
    if (scope === "project") return this.#projectDir;
    return this.#localDir;
  }

  snapshot(): string {
    if (this.#snapshotText !== null) return this.#snapshotText;
    const sections: string[] = [];
    for (const scope of ["user", "project", "local"] as const) {
      const dir = this.dirOf(scope);
      if (!existsSync(dir)) continue;
      const files = readdirSync(dir)
        .filter((f) => f.endsWith(".md"))
        .sort();
      for (const file of files) {
        const full = path.join(dir, file);
        if (!isContainedIn(dir, full)) continue;
        const body = readFileSync(full, "utf8").trim();
        if (body) sections.push(`### [${scope}] ${file}\n${body}`);
      }
    }
    this.#snapshotText = sections.join("\n\n");
    return this.#snapshotText;
  }

  proposePatch(scope: AkanMemoryScope, topic: string, content: string): MemoryPatchProposal {
    mkdirSync(this.#inboxDir, { recursive: true });
    const proposal: MemoryPatchProposal = {
      id: randomUUID().slice(0, 8),
      scope,
      topic: safeTopic(topic),
      content: redactSecrets(content.trim()),
      createdAt: new Date().toISOString(),
    };
    writeFileSync(
      path.join(this.#inboxDir, `${proposal.id}.patch.json`),
      `${JSON.stringify(proposal, null, 2)}\n`,
      "utf8",
    );
    return proposal;
  }

  listInbox(): MemoryPatchProposal[] {
    if (!existsSync(this.#inboxDir)) return [];
    const items: MemoryPatchProposal[] = [];
    for (const file of readdirSync(this.#inboxDir)
      .filter((f) => f.endsWith(".patch.json"))
      .sort()) {
      const full = path.join(this.#inboxDir, file);
      if (!isContainedIn(this.#inboxDir, full)) continue;
      try {
        items.push(JSON.parse(readFileSync(full, "utf8")) as MemoryPatchProposal);
      } catch {}
    }
    return items;
  }

  applyInbox(id: string): string {
    if (!safeProposalId(id)) return `Invalid memory proposal id "${id}".`;
    const filePath = path.join(this.#inboxDir, `${id}.patch.json`);
    if (!existsSync(filePath) || !isContainedIn(this.#inboxDir, filePath)) return `No memory proposal "${id}".`;
    const proposal = JSON.parse(readFileSync(filePath, "utf8")) as MemoryPatchProposal;
    const targetDir = this.dirOf(proposal.scope);
    mkdirSync(targetDir, { recursive: true });
    const targetFile = path.join(targetDir, `${safeTopic(proposal.topic)}.md`);
    if (!isContainedIn(targetDir, targetFile)) return `Blocked symlink target for proposal "${id}".`;
    const prev = existsSync(targetFile) ? `${readFileSync(targetFile, "utf8").trim()}\n\n` : "";
    writeFileSync(targetFile, `${prev}${proposal.content}\n`, "utf8");
    rmSync(filePath, { force: true });
    return `Applied memory proposal "${id}" to [${proposal.scope}] ${safeTopic(proposal.topic)}.md (effective next session).`;
  }

  rejectInbox(id: string): string {
    if (!safeProposalId(id)) return `Invalid memory proposal id "${id}".`;
    const filePath = path.join(this.#inboxDir, `${id}.patch.json`);
    if (!existsSync(filePath) || !isContainedIn(this.#inboxDir, filePath)) return `No memory proposal "${id}".`;
    rmSync(filePath, { force: true });
    return `Discarded memory proposal "${id}".`;
  }

  names(enabled: boolean): string[] {
    return enabled ? [...AkanMemory.toolNames] : [];
  }

  extension(enabled: boolean): InlineExtension | undefined {
    if (!enabled) return undefined;
    const snap = this.snapshot();
    return {
      name: "akan-memory",
      factory: (pi: ExtensionAPI) => {
        if (snap) {
          pi.on("before_agent_start", (event) => ({
            systemPrompt: `${event.systemPrompt}\n\n## Persistent Memory Snapshot\n${snap}`,
          }));
        }
        pi.registerTool({
          name: "memory_read",
          label: "Read persistent memory",
          description: "Read the current session's snapshotted 3-scope (user/project/local) memory.",
          promptSnippet: "memory_read: read snapshotted user/project/local memory",
          parameters: Type.Object({}),
          execute: async () => ({
            content: [{ type: "text", text: this.snapshot() || "No persistent memory stored yet." }],
            details: undefined,
          }),
        });
        pi.registerTool({
          name: "memory_propose",
          label: "Propose memory entry",
          description:
            "Stage a persistent memory note in the review inbox (secrets are redacted automatically; does not alter the current session prompt cache).",
          promptSnippet: "memory_propose: stage a note into the persistent memory review inbox",
          parameters: Type.Object({
            scope: Type.Union([Type.Literal("user"), Type.Literal("project"), Type.Literal("local")]),
            topic: Type.String(),
            content: Type.String(),
          }),
          execute: async (_id, params) => {
            const p = this.proposePatch(params.scope, params.topic, params.content);
            return {
              content: [{ type: "text", text: `Staged memory proposal ${p.id} for [${p.scope}] ${p.topic}.md.` }],
              details: undefined,
            };
          },
        });
        pi.registerTool({
          name: "memory_inbox",
          label: "Inspect memory inbox",
          description:
            "List or discard staged memory proposals. Applying proposals to persistent memory requires user approval via /memory apply <id>.",
          promptSnippet: "memory_inbox: list or discard staged memory proposals",
          parameters: Type.Object({
            action: Type.Union([Type.Literal("list"), Type.Literal("reject")]),
            id: Type.Optional(Type.String()),
          }),
          execute: async (_id, params) => {
            if (params.action === "list") {
              const list = this.listInbox();
              const text = list.length
                ? list.map((p) => `- ${p.id} [${p.scope}] ${p.topic}: ${p.content.slice(0, 100)}`).join("\n")
                : "Memory inbox is empty.";
              return { content: [{ type: "text", text }], details: undefined };
            }
            if (!params.id) return { content: [{ type: "text", text: "Provide a proposal id." }], details: undefined };
            return { content: [{ type: "text", text: this.rejectInbox(params.id) }], details: undefined };
          },
        });
      },
    };
  }
}

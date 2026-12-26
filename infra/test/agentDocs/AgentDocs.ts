import path from "node:path";
import { AGENT_BLOCK_END, AGENT_BLOCK_START } from "@akanjs/devkit/guideline/agentsIndex";
import { GitRevision } from "@akanjs/devkit/workspace/gitRevision";
import { GrowthNotes } from "../growth/GrowthNotes";

export type DocSizes = Record<string, number>;

interface DocKind {
  name: string;
  files: Bun.Glob;
  /** What all documents of the kind may hold together, in bytes. Raise it with room for a few months of growth. */
  ceiling: number;
}

/**
 * The size of everything Akan writes for an agent to read. A branch is held to what it adds itself: each document
 * against the commit the branch left its base at, so no recorded size is there for two branches to move at once.
 */
export class AgentDocs {
  static readonly block = "AGENTS.md#akan:agent";
  static readonly kinds: DocKind[] = [
    { name: "managed block", files: new Bun.Glob(AgentDocs.block), ceiling: 12_288 },
    { name: "path rules", files: new Bun.Glob(".claude/rules/akan/*.md"), ceiling: 60_000 },
    { name: "skills", files: new Bun.Glob(".agents/skills/*/SKILL.md"), ceiling: 78_000 },
    { name: "references", files: new Bun.Glob(".agents/skills/*/references/*.md"), ceiling: 530_000 },
    { name: "readmes", files: new Bun.Glob("pkgs/akanjs/README*.md"), ceiling: 17_000 },
  ];
  static readonly #folders = [".claude/rules/akan", ".agents/skills", "pkgs/akanjs"];

  /** What one branch may add to a document without a word: 2%, or a sentence or two where that is less. */
  static slackOf(size: number) {
    return Math.max(256, Math.floor(size / 50));
  }

  static async measure(root: string): Promise<DocSizes> {
    const files = AgentDocs.kinds.flatMap(({ files }) => [
      ...files.scanSync({ cwd: root, dot: true, onlyFiles: true }),
    ]);
    const agents = await Bun.file(path.join(root, "AGENTS.md")).text();
    return AgentDocs.#sizesOf(
      files.map((file) => [file.split(path.sep).join("/"), Bun.file(path.join(root, file)).size]),
      agents,
    );
  }

  static async measureAt(root: string, sha: string): Promise<DocSizes> {
    const git = new GitRevision(root);
    const [listed, agents] = await Promise.all([
      git.run(["ls-tree", "-r", "-l", "-z", sha, "--", ...AgentDocs.#folders]),
      git.run(["show", `${sha}:AGENTS.md`]),
    ]);
    if (listed === null || agents === null) throw new Error(`git could not read the agent documents of ${sha}`);
    const files = listed.split("\0").flatMap((entry) => {
      const [, size, file = ""] = /^\d+ blob \S+ +(\d+)\t(.+)$/.exec(entry) ?? [];
      return AgentDocs.kindOf(file) ? [[file, Number(size)] as [string, number]] : [];
    });
    return AgentDocs.#sizesOf(files, agents);
  }

  static kindOf(doc: string) {
    return AgentDocs.kinds.find(({ files }) => files.match(doc));
  }

  static totalOf(kind: DocKind, sizes: DocSizes) {
    return Object.entries(sizes).reduce((sum, [doc, size]) => (kind.files.match(doc) ? sum + size : sum), 0);
  }

  static problems(base: DocSizes, sizes: DocSizes, notes = new GrowthNotes()): string[] {
    const grown = Object.entries(sizes).flatMap(([doc, size]) => {
      const before = base[doc] ?? 0;
      const growth = size - before;
      if (growth <= AgentDocs.slackOf(before) + notes.allowed(doc)) return [];
      return [
        `${doc} grew by ${growth} bytes to ${size}: trim it, or say why on a line of a commit message: \`${GrowthNotes.example(doc, growth, "bytes")}\``,
      ];
    });
    const full = AgentDocs.kinds.flatMap((kind) => {
      const total = AgentDocs.totalOf(kind, sizes);
      if (total <= kind.ceiling || total <= AgentDocs.totalOf(kind, base)) return [];
      return [
        `${kind.name}: ${total} bytes in all, past the ceiling of ${kind.ceiling}: trim one, or raise the ceiling in infra/test/agentDocs/AgentDocs.ts`,
      ];
    });
    return [...grown, ...full];
  }

  //? A guideline too long for one read is packed into `<name>-<n>.md`, and a sentence can move a section from one part
  //? to the next: only their sum says what was written.
  static #sizesOf(files: [string, number][], agents: string): DocSizes {
    const sizes: DocSizes = { [AgentDocs.block]: AgentDocs.#blockSize(agents) };
    for (const [file, size] of files) {
      const doc = file.replace(/-\d+\.md$/, ".md");
      sizes[doc] = (sizes[doc] ?? 0) + size;
    }
    return sizes;
  }

  static #blockSize(agents: string) {
    const start = agents.indexOf(AGENT_BLOCK_START);
    const end = agents.indexOf(AGENT_BLOCK_END);
    if (start === -1 || end === -1) throw new Error("AGENTS.md has no akan:agent block");
    const block = agents.slice(start, end + AGENT_BLOCK_END.length);
    return Buffer.byteLength(block.replace(/<!-- akan:agent:version \S+ -->\n/, ""));
  }
}

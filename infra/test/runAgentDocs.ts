import path from "node:path";
import { GitRevision } from "@akanjs/devkit/workspace/gitRevision";
import { AgentDocs } from "./agentDocs/AgentDocs";
import { GrowthNotes } from "./growth/GrowthNotes";

/**
 * What this branch adds to the documents Akan writes for an agent, against the commit it left its base at.
 *
 *   bun run agent:budget                    write the agent documents, then compare them with main
 *   bun infra/test/runAgentDocs.ts          compare them as they are
 *   bun infra/test/runAgentDocs.ts --base <ref>
 *
 * Exits non-zero when a document grows by more than 2% and 256 bytes and no commit of the branch says why on a `Grows:`
 * line, or when the branch takes a kind of document past its ceiling.
 */
class AgentDocsRun {
  static readonly #root = path.resolve(import.meta.dir, "../..");

  async run(args: string[]) {
    const [flag, ref, ...rest] = args;
    if ((flag !== undefined && flag !== "--base") || (flag && !ref) || rest.length) {
      console.info("[agent:budget] It takes --base <ref>, such as origin/main, or nothing.");
      return 1;
    }
    const { sha, error } = await new GitRevision(AgentDocsRun.#root).forkPointOf(ref ?? null, { strict: true });
    if (!sha) {
      console.info(`[agent:budget] ${error}`);
      return 1;
    }
    const [base, sizes, notes] = await Promise.all([
      AgentDocs.measureAt(AgentDocsRun.#root, sha),
      AgentDocs.measure(AgentDocsRun.#root),
      GrowthNotes.since(AgentDocsRun.#root, sha),
    ]);
    for (const kind of AgentDocs.kinds) {
      const total = AgentDocs.totalOf(kind, sizes);
      const by = total - AgentDocs.totalOf(kind, base);
      const change = by ? ` (${by > 0 ? "+" : ""}${by})` : "";
      console.info(`${kind.name.padEnd(14)} ${String(total).padStart(7)} of ${kind.ceiling} bytes${change}`);
    }
    const problems = AgentDocs.problems(base, sizes, notes);
    for (const problem of problems) console.info(`[agent:budget] ${problem}`);
    console.info(`[agent:budget] ${problems.length ? "failed" : "ok"}, against ${sha.slice(0, 10)}`);
    return problems.length ? 1 : 0;
  }
}

process.exit(await new AgentDocsRun().run(process.argv.slice(2)));

import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { akanCodePaths } from "@akanjs/devkit/codeAgent";

export interface CodeAgentStatsReport {
  sessions: number;
  turns: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  costUsd: number;
  toolCalls: number;
  toolFailures: number;
  models: Record<string, number>;
}

interface SessionRecord {
  type?: string;
  message?: {
    role?: string;
    model?: string;
    provider?: string;
    isError?: boolean;
    usage?: {
      input?: number;
      output?: number;
      cacheRead?: number;
      cacheWrite?: number;
      cost?: { total?: number };
    };
  };
}

export class CodeAgentStats {
  static collect(workspaceRoot: string, sessionsDir = akanCodePaths.sessionsDir(workspaceRoot)): CodeAgentStatsReport {
    const report: CodeAgentStatsReport = {
      sessions: 0,
      turns: 0,
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      costUsd: 0,
      toolCalls: 0,
      toolFailures: 0,
      models: {},
    };
    if (!existsSync(sessionsDir)) return report;
    const files = readdirSync(sessionsDir).filter((f) => f.endsWith(".jsonl"));
    report.sessions = files.length;
    for (const file of files) {
      let raw = "";
      try {
        raw = readFileSync(path.join(sessionsDir, file), "utf8");
      } catch {
        continue;
      }
      for (const line of raw.split("\n")) {
        if (!line.trim()) continue;
        let rec: SessionRecord;
        try {
          rec = JSON.parse(line) as SessionRecord;
        } catch {
          continue;
        }
        const msg = rec.message;
        if (!msg) continue;
        if (msg.role === "assistant") {
          report.turns += 1;
          const key = msg.provider && msg.model ? `${msg.provider}/${msg.model}` : (msg.model ?? "unknown");
          report.models[key] = (report.models[key] ?? 0) + 1;
          if (msg.usage) {
            report.inputTokens += msg.usage.input ?? 0;
            report.outputTokens += msg.usage.output ?? 0;
            report.cacheReadTokens += msg.usage.cacheRead ?? 0;
            report.cacheWriteTokens += msg.usage.cacheWrite ?? 0;
            report.costUsd += msg.usage.cost?.total ?? 0;
          }
        } else if (msg.role === "toolResult") {
          report.toolCalls += 1;
          if (msg.isError) report.toolFailures += 1;
        }
      }
    }
    return report;
  }

  static format(report: CodeAgentStatsReport): string {
    const totalInput = report.inputTokens + report.cacheReadTokens;
    const cacheRate = totalInput > 0 ? Math.round((report.cacheReadTokens / totalInput) * 100) : 0;
    const failRate = report.toolCalls > 0 ? Math.round((report.toolFailures / report.toolCalls) * 100) : 0;
    const modelLines = Object.entries(report.models)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([name, count]) => `  - ${name}: ${count} turns`);
    return [
      `sessions:    ${report.sessions}`,
      `turns:       ${report.turns}`,
      `tokens:      in ${report.inputTokens.toLocaleString()} · out ${report.outputTokens.toLocaleString()} · cache read ${report.cacheReadTokens.toLocaleString()} (${cacheRate}%)`,
      `cost:        $${report.costUsd.toFixed(4)}`,
      `tools:       ${report.toolCalls} calls (${report.toolFailures} failed · ${failRate}%)`,
      ...(modelLines.length ? ["models:", ...modelLines] : []),
    ].join("\n");
  }
}

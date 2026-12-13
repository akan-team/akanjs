import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { akanCodePaths } from "@akanjs/devkit/codeAgent";
import { WorkspaceTrust } from "../agent/WorkspaceTrust";

export interface CustomSlashCommand {
  name: string;
  description: string;
  body: string;
  model?: string;
  source: "project" | "user" | "skill";
  filePath: string;
  allowShellExpand: boolean;
}

const frontmatterPattern = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/;
const shellEmbedPattern = /!`([^`\n]+)`/g;

const parseFrontmatter = (raw: string): { description?: string; model?: string; body: string } => {
  const match = frontmatterPattern.exec(raw);
  if (!match) return { body: raw.trim() };
  const meta = match[1] ?? "";
  const body = (match[2] ?? "").trim();
  const description = /^description:\s*(.+)$/m
    .exec(meta)?.[1]
    ?.trim()
    .replace(/^['"]|['"]$/g, "");
  const model = /^model:\s*(.+)$/m
    .exec(meta)?.[1]
    ?.trim()
    .replace(/^['"]|['"]$/g, "");
  return { ...(description ? { description } : {}), ...(model ? { model } : {}), body };
};

const readCommandsInDir = (
  dir: string,
  source: "project" | "user",
  allowShellExpand: boolean,
): CustomSlashCommand[] => {
  if (!existsSync(dir)) return [];
  const results: CustomSlashCommand[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith(".md")) continue;
    const name = entry.name.slice(0, -3);
    const filePath = path.join(dir, entry.name);
    try {
      const parsed = parseFrontmatter(readFileSync(filePath, "utf8"));
      results.push({
        name,
        description: parsed.description ?? `Custom command (${source})`,
        body: parsed.body,
        ...(parsed.model ? { model: parsed.model } : {}),
        source,
        filePath,
        allowShellExpand,
      });
    } catch {}
  }
  return results;
};

const readSkillsInDir = (dir: string): CustomSlashCommand[] => {
  if (!existsSync(dir)) return [];
  const results: CustomSlashCommand[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const skillFile = path.join(dir, entry.name, "SKILL.md");
    if (!existsSync(skillFile)) continue;
    try {
      const parsed = parseFrontmatter(readFileSync(skillFile, "utf8"));
      results.push({
        name: entry.name,
        description: parsed.description ?? `Skill: ${entry.name}`,
        body: parsed.body,
        ...(parsed.model ? { model: parsed.model } : {}),
        source: "skill",
        filePath: skillFile,
        allowShellExpand: false,
      });
    } catch {}
  }
  return results;
};

export class CodeTuiCustomCommands {
  static discover(
    workspaceRoot: string,
    options: { homeDir?: string; trustWorkspace?: boolean } = {},
  ): CustomSlashCommand[] {
    const home = options.homeDir ?? homedir();
    const trusted = options.trustWorkspace ?? WorkspaceTrust.isTrusted(workspaceRoot, "extensions");
    const byName = new Map<string, CustomSlashCommand>();

    const skillDirs = [
      path.join(home, ".claude", "skills"),
      akanCodePaths.globalSkillsDir(),
      path.join(workspaceRoot, ".claude", "skills"),
      path.join(workspaceRoot, ".agents", "skills"),
      akanCodePaths.skillsDir(workspaceRoot),
    ];
    for (const dir of skillDirs) {
      for (const cmd of readSkillsInDir(dir)) byName.set(cmd.name, cmd);
    }

    const userDirs = [path.join(home, ".claude", "commands"), path.join(akanCodePaths.globalDir(), "commands")];
    for (const dir of userDirs) {
      for (const cmd of readCommandsInDir(dir, "user", true)) byName.set(cmd.name, cmd);
    }

    const projectDirs = [
      path.join(workspaceRoot, ".claude", "commands"),
      path.join(workspaceRoot, ".akan", "code", "commands"),
    ];
    for (const dir of projectDirs) {
      for (const cmd of readCommandsInDir(dir, "project", trusted)) byName.set(cmd.name, cmd);
    }

    return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
  }

  static expand(command: CustomSlashCommand, argsText: string, cwd: string): string {
    const tokens = argsText.trim() ? argsText.trim().split(/\s+/) : [];
    let out = command.body.replace(/\$ARGUMENTS\b/g, argsText.trim());
    out = out.replace(/\$(\d+)\b/g, (_match, idx) => tokens[Number(idx) - 1] ?? "");
    if (command.allowShellExpand) {
      out = out.replace(shellEmbedPattern, (_match, shellCmd: string) => {
        try {
          const proc = Bun.spawnSync(["bash", "-lc", shellCmd], {
            cwd,
            stdout: "pipe",
            stderr: "pipe",
            timeout: 5_000,
          });
          return proc.stdout.toString("utf8").trim() || proc.stderr.toString("utf8").trim();
        } catch {
          return "";
        }
      });
    }
    if (!command.body.includes("$ARGUMENTS") && !/\$\d+\b/.test(command.body) && argsText.trim()) {
      out = `${out}\n\nUser request: ${argsText.trim()}`;
    }
    return out;
  }
}

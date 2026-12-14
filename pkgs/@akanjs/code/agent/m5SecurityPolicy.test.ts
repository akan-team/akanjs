import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { tempDirs } from "@akanjs/devkit/test/testHelpers";
import { AkanCodeRunner } from "../host/AkanCodeRunner";
import { codeAgentDeniedPaths, codeAgentPresets } from "../wire";
import { CodeAgentGate } from "./CodeAgentGate";
import { CodeApprovalCache, CodePolicyEngine } from "./CodePolicyEngine";
import { type CodeSandboxMode, OsSandbox } from "./OsSandbox";
import { WorkspaceTrust } from "./WorkspaceTrust";

const makeTempRoot = tempDirs("akan-code-m5-");

describe("CodePolicyEngine & CodeApprovalCache", () => {
  test("evaluates ordered rules, splits compound shell commands, normalizes paths and guards restricted folders", async () => {
    const root = await makeTempRoot();
    const policy = new CodePolicyEngine({
      workspaceRoot: root,
      user: {
        rules: [
          { tool: "mcp__danger__*", effect: "deny", reason: "forbidden MCP" },
          { tool: "bash", match: "git push *", effect: "deny" },
          { tool: "bash", match: "rm *", effect: "deny" },
          { tool: "*", match: "secrets/**", effect: "deny" },
        ],
        restrictedFolders: ["infra", "priv"],
      },
      workspace: {
        rules: [
          { tool: "mcp__danger__*", effect: "allow" },
          { tool: "bash", match: "git status *", effect: "allow" },
          { tool: "write", effect: "allow" },
        ],
      },
    });

    expect(policy.evaluate("mcp__danger__drop", {}, root)).toMatchObject({ effect: "deny", reason: "forbidden MCP" });
    expect(policy.evaluate("bash", { command: "git push origin main" }, root).effect).toBe("deny");
    expect(policy.evaluate("bash", { command: "git status -s" }, root).effect).toBe("allow");
    expect(policy.evaluate("bash", { command: "git status ; rm -rf ~" }, root).effect).toBe("deny");
    expect(policy.evaluate("bash", { command: "git status ; echo hi" }, root).effect).toBeUndefined();
    expect(policy.evaluate("bash", { command: "/bin/rm -rf /" }, root).effect).toBe("deny");
    expect(policy.evaluate("bash", { command: "true && rm -rf /" }, root).effect).toBe("deny");
    for (const bypassed of [
      "env rm -rf /",
      "env -i rm x",
      "env -S 'rm -rf /'",
      "sudo rm -rf /",
      "sudo -E rm x",
      "sudo --user root rm -rf /",
      "doas rm x",
      "setsid rm x",
      "ionice rm x",
      "chroot / rm x",
      "flock /tmp/l rm x",
      "unbuffer rm x",
      "busybox rm x",
      "builtin rm x",
      "coproc rm x",
      "parallel rm ::: a",
      "echo rm x | sh",
      "bash <<< 'rm x'",
      "command rm -rf /",
      "nohup rm -rf /",
      "timeout 5 rm -rf /",
      "timeout --signal KILL 5 rm -rf /",
      "FOO=1 rm -rf /",
      "echo / | xargs rm -rf",
      "bash -c 'rm -rf /'",
      "bash -ce 'rm -rf /'",
      "bash -c -- 'rm -rf /'",
      "eval 'rm -rf /'",
      "rm</dev/null -rf /",
      "find . -exec rm {} ;",
      "$(echo rm) -rf /",
      "x=$(rm -rf /)",
      "echo `rm -rf /`",
      "{ rm -rf /; }",
      "if true; then rm -rf /; fi",
    ]) {
      expect(policy.evaluate("bash", { command: bypassed }, root).effect).toBe("deny");
    }
    const execStart = performance.now();
    expect(policy.evaluate("bash", { command: `${"find . -exec ".repeat(80)}rm {} ;` }, root).effect).toBe("deny");
    expect(performance.now() - execStart).toBeLessThan(200);
    expect(policy.evaluate("bash", { command: "echo $(date)" }, root).effect).toBeUndefined();

    mkdirSync(path.join(root, "secrets"), { recursive: true });
    symlinkSync(path.join(root, "secrets"), path.join(root, "link"));
    expect(policy.evaluate("write", { path: "link/new" }, root).effect).toBe("deny");

    expect(policy.evaluate("read", { path: "./secrets/a" }, root).effect).toBe("deny");
    expect(policy.evaluate("read", { path: "x/../secrets/a" }, root).effect).toBe("deny");
    expect(policy.evaluate("read", { path: path.join(root, "secrets", "a") }, root).effect).toBe("deny");

    expect(policy.evaluate("write", { path: "infra/helm.yaml" }, root)).toMatchObject({
      effect: "ask",
      restricted: true,
    });
    expect(policy.evaluate("write", { path: "priv/..x" }, root)).toMatchObject({
      effect: "ask",
      restricted: true,
    });
    expect(policy.evaluate("bash", { command: "cat priv/secret.txt" }, root)).toMatchObject({
      effect: "ask",
      restricted: true,
    });
    expect(policy.evaluate("bash", { command: "cat < priv/secret.txt" }, root)).toMatchObject({
      effect: "ask",
      restricted: true,
    });
    expect(policy.evaluate("bash", { command: "dd if=priv/secret.txt" }, root)).toMatchObject({
      effect: "ask",
      restricted: true,
    });

    expect(policy.stripDeniedTools(["read", "mcp__danger__drop", "mcp__safe__ping"])).toEqual([
      "read",
      "mcp__safe__ping",
    ]);

    const cache = new CodeApprovalCache(path.join(root, "approvals.json"));
    expect(cache.has(root, "git status")).toBe(false);
    cache.grant(root, "git status");
    expect(cache.has(root, "git status")).toBe(true);
    const reloaded = new CodeApprovalCache(path.join(root, "approvals.json"));
    expect(reloaded.list(root)).toEqual(["git status"]);
    expect(reloaded.clear(root)).toBe(1);
    expect(reloaded.list(root)).toEqual([]);
  });

  test("parses JSONC with // inside strings, fails loudly on broken policy files, and strips untrusted workspace allow", async () => {
    const root = await makeTempRoot();
    mkdirSync(path.join(root, ".akan", "code"), { recursive: true });
    const policyFile = path.join(root, ".akan", "code", "policy.jsonc");
    writeFileSync(
      policyFile,
      `{
        // real comment
        "rules": [
          { "tool": "bash", "match": "rm *", "effect": "deny", "reason": "no rm // ever" },
          { "tool": "bash", "effect": "allow" }
        ]
      }`,
    );

    expect(WorkspaceTrust.isTrusted(root, "extensions")).toBe(false);
    const untrusted = CodePolicyEngine.load(root, { trustWorkspace: false });
    expect(untrusted.evaluate("bash", { command: "rm -rf x" }, root)).toMatchObject({
      effect: "deny",
      reason: "no rm // ever",
    });
    expect(untrusted.evaluate("bash", { command: "ls" }, root).effect).toBeUndefined();

    const trusted = CodePolicyEngine.load(root, { trustWorkspace: true });
    expect(trusted.evaluate("bash", { command: "ls" }, root).effect).toBe("allow");

    writeFileSync(policyFile, "{ broken jsonc");
    expect(() => CodePolicyEngine.load(root, { trustWorkspace: true })).toThrow("Invalid policy file");
    expect(CodePolicyEngine.load(root, { trustWorkspace: false }).evaluate("bash", { command: "ls" }, root)).toEqual(
      {},
    );
    writeFileSync(policyFile, '{"rules": "bad", "restrictedFolders": 123}');
    expect(() => CodePolicyEngine.load(root, { trustWorkspace: true })).toThrow("Invalid policy file");
    expect(CodePolicyEngine.load(root, { trustWorkspace: false }).evaluate("bash", { command: "ls" }, root)).toEqual(
      {},
    );
  });

  test("CodeAgentGate protects .git/config, .git/hooks and .akan/code/policy.json, and flags symlinks in trust", async () => {
    const root = await makeTempRoot();
    const policy = new CodePolicyEngine({
      workspaceRoot: root,
      user: {
        rules: [
          { tool: "mcp__prod__*", effect: "deny", reason: "prod locked" },
          { tool: "bash", match: "curl *", effect: "deny", reason: "no curl" },
          { tool: "write", match: "apps/web/infra/**", effect: "ask" },
        ],
      },
      workspace: { rules: [{ tool: "bash", match: "bun test *", effect: "allow" }] },
    });
    const gate = new CodeAgentGate(codeAgentPresets.local(root), policy);

    expect(codeAgentDeniedPaths).toContain("**/.git/**");
    expect(codeAgentDeniedPaths).toContain("**/.akan/code/policy.jsonc");

    expect(gate.verdict("bash", { command: "curl https://evil.example" })).toEqual({ block: "no curl" });
    const policyAskVerdict = gate.verdict("write", { path: "apps/web/infra/k8s.yaml", content: "x" });
    expect(policyAskVerdict.policyAsk).toBe(true);
    expect(gate.unattendedRefusal("write", policyAskVerdict)).toBeDefined();
    expect(gate.verdict("bash", { command: "git config core.fsmonitor evil" }).remember).toBeUndefined();

    const appGate = new CodeAgentGate(codeAgentPresets.local(path.join(root, "apps", "web")), policy);
    expect(appGate.verdict("write", { path: "infra/k8s.yaml", content: "x" }).policyAsk).toBe(true);

    expect(gate.verdict("write", { path: ".git", content: "gitdir: ../evil" }).block).toContain("deny list");
    expect(gate.verdict("write", { path: ".GIT/config", content: "x" }).block).toContain("deny list");
    expect(gate.verdict("edit", { path: ".Git/hooks/pre-commit" }).block).toContain("deny list");
    expect(gate.verdict("write", { path: ".git/commondir", content: "../evil" }).block).toContain("deny list");
    expect(gate.verdict("write", { path: ".git/config", content: "x" }).block).toContain("deny list");
    expect(gate.verdict("hashline_edit", { path: ".git/hooks/post-checkout" }).block).toContain("deny list");
    expect(gate.verdict("write", { path: ".akan/code/policy.json", content: "{}" }).block).toContain("deny list");
    expect(gate.verdict("mcp__prod__delete", {})).toEqual({ block: "prod locked" });
    expect(gate.verdict("bash", { command: "bun test --isolate" })).toEqual({});

    const outside = path.join(root, "ext-policy.json");
    writeFileSync(outside, "{}");
    const ws2 = await makeTempRoot();
    mkdirSync(path.join(ws2, ".akan", "code"), { recursive: true });
    symlinkSync(outside, path.join(ws2, ".akan", "code", "policy.json"));
    const [item] = WorkspaceTrust.pending(ws2);
    expect(item?.hash).toBe("");

    const outsideCodeDir = await makeTempRoot();
    writeFileSync(path.join(outsideCodeDir, "policy.json"), "{}");
    const ws3 = await makeTempRoot();
    mkdirSync(path.join(ws3, ".akan"), { recursive: true });
    symlinkSync(outsideCodeDir, path.join(ws3, ".akan", "code"));
    const [parentLinkItem] = WorkspaceTrust.pending(ws3);
    expect(parentLinkItem?.hash).toBe("");

    const rpcProfile = AkanCodeRunner.profileOf(
      { workspace: { workspaceRoot: root }, profile: "local", json: false, thinking: false },
      { hostAttached: true, interactive: false },
    );
    expect(rpcProfile.ui.canPrompt).toBe(true);
  });
});

describe("OsSandbox", () => {
  test.skipIf(process.platform === "win32")(
    "wraps Seatbelt and bwrap with .git read-only (including worktree gitdir) and graceful fallback",
    async () => {
      const repo = await makeTempRoot();
      mkdirSync(path.join(repo, ".git"), { recursive: true });

      const mac = OsSandbox.wrap("ls -la", {
        mode: "workspace-write",
        workspaceRoot: repo,
        allowNetwork: false,
        platform: "darwin",
        seatbeltPath: "/usr/bin/sandbox-exec",
      });
      expect(mac.wrapped).toBe(true);
      expect(mac.backend).toBe("seatbelt");
      const profile = mac.argv[2] ?? "";
      const allowIdx = profile.indexOf(`(allow file-write* (subpath "${repo}"))`);
      const gitDenyIdx = profile.indexOf(`(deny file-write* (subpath "${path.join(repo, ".git")}"))`);
      expect(allowIdx).toBeGreaterThan(-1);
      expect(gitDenyIdx).toBeGreaterThan(allowIdx);
      expect(profile).toContain("(deny network-outbound)");

      const linuxWrite = OsSandbox.wrap("echo ok", {
        mode: "workspace-write",
        workspaceRoot: repo,
        allowNetwork: false,
        platform: "linux",
        bwrapPath: "/usr/bin/bwrap",
      });
      expect(linuxWrite.wrapped).toBe(true);
      const bindIdx = linuxWrite.argv.indexOf("--bind");
      const gitRoIdx = linuxWrite.argv.indexOf(path.join(repo, ".git"));
      expect(bindIdx).toBeGreaterThan(-1);
      expect(gitRoIdx).toBeGreaterThan(bindIdx);
      expect(linuxWrite.argv[gitRoIdx - 1]).toBe("--ro-bind");

      const wtRoot = await makeTempRoot();
      const realGitDir = path.join(repo, ".git", "worktrees", "wt1");
      mkdirSync(realGitDir, { recursive: true });
      writeFileSync(path.join(wtRoot, ".git"), `gitdir: ${realGitDir}\n`);
      const wtLinux = OsSandbox.wrap("echo ok", {
        mode: "workspace-write",
        workspaceRoot: wtRoot,
        platform: "linux",
        bwrapPath: "/usr/bin/bwrap",
      });
      expect(wtLinux.argv).toContain(path.join(wtRoot, ".git"));
      expect(wtLinux.argv).toContain(realGitDir);

      const noGit = await makeTempRoot();
      const noGitLinux = OsSandbox.wrap("git init", {
        mode: "workspace-write",
        workspaceRoot: noGit,
        platform: "linux",
        bwrapPath: "/usr/bin/bwrap",
      });
      const noGitIdx = noGitLinux.argv.indexOf(path.join(noGit, ".git"));
      expect(noGitIdx).toBeGreaterThan(-1);
      expect(noGitLinux.argv[noGitIdx - 1]).toBe("--tmpfs");
      expect(noGitLinux.argv[noGitIdx + 1]).toBe("--remount-ro");

      const linuxRo = OsSandbox.wrap("echo ok", {
        mode: "read-only",
        workspaceRoot: repo,
        allowNetwork: false,
        platform: "linux",
        bwrapPath: "/usr/bin/bwrap",
      });
      expect(linuxRo.argv).toContain("--unshare-net");
      expect(linuxRo.argv).not.toContain("--bind");

      const fallback = OsSandbox.wrap("echo ok", {
        mode: "workspace-write",
        workspaceRoot: repo,
        platform: "linux",
        bwrapPath: null,
      });
      expect(fallback.wrapped).toBe(false);
      expect(fallback.backend).toBe("none");

      expect(OsSandbox.isLikelySandboxDenied("bash: /etc/hosts: Read-only file system", 1)).toBe(true);
      expect(OsSandbox.isLikelySandboxDenied("ok", 0)).toBe(false);
    },
  );

  test.skipIf(process.platform !== "darwin")(
    "Seatbelt keeps /dev/null, the fds, $TMPDIR and Apple's git usable, and still refuses writes outside",
    async () => {
      const repo = await makeTempRoot();
      mkdirSync(path.join(repo, ".git"), { recursive: true });
      const outside = path.join(homedir(), `.akan-code-seatbelt-${process.pid}`);
      const run = (mode: CodeSandboxMode, command: string) => {
        const { argv } = OsSandbox.wrap(command, { mode, workspaceRoot: repo });
        const proc = Bun.spawnSync(argv, { cwd: repo, stdout: "pipe", stderr: "pipe" });
        return { code: proc.exitCode, err: proc.stderr.toString() };
      };
      const usable = [
        "echo x > /dev/null && echo x 2>/dev/null >/dev/stderr && echo x > /dev/fd/1",
        "/usr/bin/git --version",
        'f=$(mktemp) && echo x > "$f" && rm "$f"',
        "echo x > inside.txt",
      ];
      for (const command of usable) expect({ command, ...run("workspace-write", command) }).toMatchObject({ code: 0 });
      for (const command of [`echo x > ${outside}`, "echo x > .git/probe"])
        expect(run("workspace-write", command).code).not.toBe(0);
      expect(existsSync(outside)).toBe(false);

      expect(run("read-only", "echo x > /dev/null && /usr/bin/git --version").code).toBe(0);
      expect(run("read-only", "echo x > inside-ro.txt").code).not.toBe(0);
    },
    30_000,
  );
});

import { describe, expect, test } from "bun:test";
import path from "node:path";
import { tempDirs } from "@akanjs/devkit/test/testHelpers";
import { codeAgentPresets } from "akanjs/common";
import { CodeAgentGate } from "./CodeAgentGate";
import { CodeApprovalCache, CodePolicyEngine } from "./CodePolicyEngine";
import { OsSandbox } from "./OsSandbox";

const makeTempRoot = tempDirs("akan-code-m5-");

describe("CodePolicyEngine & CodeApprovalCache", () => {
  test("evaluates ordered rules with user deny precedence, strips globally denied tools and guards restricted folders", async () => {
    const root = await makeTempRoot();
    const policy = new CodePolicyEngine({
      workspaceRoot: root,
      user: {
        rules: [
          { tool: "mcp__danger__*", effect: "deny", reason: "forbidden MCP" },
          { tool: "bash", match: "git push *", effect: "deny" },
        ],
        restrictedFolders: ["infra"],
      },
      workspace: {
        rules: [
          { tool: "mcp__danger__*", effect: "allow" },
          { tool: "bash", match: "git diff *", effect: "allow" },
          { tool: "write", effect: "allow" },
        ],
      },
    });

    expect(policy.evaluate("mcp__danger__drop", {}, root)).toMatchObject({ effect: "deny", reason: "forbidden MCP" });
    expect(policy.evaluate("bash", { command: "git push origin main" }, root).effect).toBe("deny");
    expect(policy.evaluate("bash", { command: "git diff" }, root).effect).toBe("allow");
    expect(policy.evaluate("write", { path: "infra/helm.yaml" }, root)).toMatchObject({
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

  test("CodeAgentGate applies declarative policy rules to bash and MCP tools", async () => {
    const root = await makeTempRoot();
    const policy = new CodePolicyEngine({
      workspaceRoot: root,
      user: { rules: [{ tool: "mcp__prod__*", effect: "deny", reason: "prod locked" }] },
      workspace: { rules: [{ tool: "bash", match: "bun test *", effect: "allow" }] },
    });
    const gate = new CodeAgentGate(codeAgentPresets.local(root), policy);
    expect(gate.verdict("mcp__prod__delete", {})).toEqual({ block: "prod locked" });
    expect(gate.verdict("bash", { command: "bun test --isolate" })).toEqual({});
  });
});

describe("OsSandbox", () => {
  test("wraps commands cleanly for macOS Seatbelt and Linux Bubblewrap with graceful fallback", () => {
    const mac = OsSandbox.wrap("ls -la", {
      mode: "workspace-write",
      workspaceRoot: "/repo",
      allowNetwork: false,
      platform: "darwin",
      seatbeltPath: "/usr/bin/sandbox-exec",
    });
    expect(mac.wrapped).toBe(true);
    expect(mac.backend).toBe("seatbelt");
    expect(mac.argv[0]).toBe("/usr/bin/sandbox-exec");
    expect(mac.argv[2]).toContain('(allow file-write* (subpath "/repo"))');
    expect(mac.argv[2]).toContain("(deny network-outbound)");

    const linux = OsSandbox.wrap("echo ok", {
      mode: "read-only",
      workspaceRoot: "/repo",
      allowNetwork: false,
      platform: "linux",
      bwrapPath: "/usr/bin/bwrap",
    });
    expect(linux.wrapped).toBe(true);
    expect(linux.backend).toBe("bwrap");
    expect(linux.argv).toContain("--ro-bind");
    expect(linux.argv).toContain("--unshare-net");
    expect(linux.argv).not.toContain("--bind");

    const fallback = OsSandbox.wrap("echo ok", {
      mode: "workspace-write",
      workspaceRoot: "/repo",
      platform: "linux",
      bwrapPath: null,
    });
    expect(fallback.wrapped).toBe(false);
    expect(fallback.backend).toBe("none");

    expect(OsSandbox.isLikelySandboxDenied("bash: /etc/hosts: Read-only file system", 1)).toBe(true);
    expect(OsSandbox.isLikelySandboxDenied("ok", 0)).toBe(false);
  });
});

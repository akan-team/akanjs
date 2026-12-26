import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { tempDirs } from "@akanjs/devkit/test/testHelpers";
import { AkanCodeRunner } from "../host/AkanCodeRunner";
import { AkanCli } from "../tools/AkanCli";
import { AkanVerifier } from "../tools/AkanVerifier";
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
    expect(performance.now() - execStart).toBeLessThan(2_000);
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

  test("a rule covers exactly the line it names, so another option takes a rule of its own", async () => {
    const root = await makeTempRoot();
    const refused = (matches: string[], command: string) => {
      const rules = matches.map((match) => ({ tool: "bash", match, effect: "allow" as const }));
      const gate = new CodeAgentGate(
        codeAgentPresets.local(root),
        new CodePolicyEngine({ workspaceRoot: root, user: { rules } }),
      );
      return !!gate.unattendedRefusal("bash", gate.verdict("bash", { command }));
    };
    expect(refused(["bun install"], "bun install")).toBe(false);
    for (const command of ["bun install --frozen-lockfile", "bun install zod", "bun install && git push"])
      expect(refused(["bun install"], command)).toBe(true);
    const both = ["bun install", "bun install --frozen-lockfile"];
    expect(both.map((command) => refused(both, command))).toEqual([false, false]);
    expect(refused(both, "bun install zod")).toBe(true);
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

  const homeStores = [".npmrc", ".netrc", ".git-credentials", ".docker/config.json"];
  const homeDirs = [".ssh", ".gnupg", ".config/gh", ".config/gcloud", ".akan", ".tool"];
  const fakeHome = async () => {
    const home = await makeTempRoot();
    for (const dir of [...homeDirs, ".docker"]) mkdirSync(path.join(home, dir), { recursive: true });
    for (const file of homeStores) writeFileSync(path.join(home, file), "token=placeholder\n");
    return home;
  };

  test.skipIf(process.platform === "win32")(
    "bwrap hides the deny list's home credential stores, a single file under /dev/null, and gets its own PID namespace",
    async () => {
      const home = await fakeHome();
      const repo = await makeTempRoot();
      const { argv } = OsSandbox.wrap("echo ok", {
        mode: "workspace-write",
        workspaceRoot: repo,
        deny: [...codeAgentDeniedPaths, "~/.tool/**"],
        home,
        platform: "linux",
        bwrapPath: "/usr/bin/bwrap",
      });
      const joined = argv.join("\n");
      expect(argv).toContain("--die-with-parent");
      expect(argv).toContain("--unshare-pid");
      expect(joined).toContain("--proc\n/proc");
      for (const dir of homeDirs) expect(joined).toContain(`--tmpfs\n${path.join(home, dir)}\n`);
      for (const file of homeStores) expect(joined).toContain(`--ro-bind\n/dev/null\n${path.join(home, file)}\n`);
      expect(joined).not.toContain(path.join(home, ".kube"));
      expect(argv.indexOf(path.join(home, ".npmrc"))).toBeGreaterThan(argv.indexOf("--bind"));
      expect(argv.slice(-4)).toEqual(["--", "bash", "-c", "echo ok"]);

      const cli = OsSandbox.wrapArgv([process.execPath, "cli.ts", "verify"], {
        mode: "workspace-write",
        workspaceRoot: repo,
        platform: "linux",
        bwrapPath: "/usr/bin/bwrap",
      });
      expect(cli.argv.slice(-4)).toEqual(["--", process.execPath, "cli.ts", "verify"]);
      expect(cli.argv).toContain("--unshare-net");
    },
  );

  test.skipIf(process.platform === "win32")("Seatbelt refuses reading the same home credential stores", async () => {
    const home = await fakeHome();
    const profile = OsSandbox.buildSeatbeltProfile({
      mode: "workspace-write",
      workspaceRoot: await makeTempRoot(),
      deny: ["~/.tool/**"],
      home,
      platform: "darwin",
    });
    for (const entry of [...homeStores, ...homeDirs, ".kube"])
      expect(profile).toContain(`(deny file-read* (subpath "${path.join(home, entry)}"))`);
  });

  test("the sandbox gets an allowlisted environment, so provider keys, tokens and agent sockets stay out", () => {
    const env = OsSandbox.env({
      PATH: "/usr/bin",
      HOME: "/home/a",
      LANG: "en_US.UTF-8",
      LC_ALL: "C",
      TERM: "xterm-256color",
      PI_SESSION_ID: "s1",
      TMPDIR: "/var/folders/x/T/",
      ANTHROPIC_API_KEY: "placeholder",
      OPENAI_API_KEY: "placeholder",
      GH_TOKEN: "placeholder",
      NPM_TOKEN: "placeholder",
      AWS_SECRET_ACCESS_KEY: "placeholder",
      AKAN_CODE_PROXY_TOKEN: "placeholder",
      SSH_AUTH_SOCK: "/tmp/agent.sock",
      BASH_ENV: "/tmp/env.sh",
    });
    expect(env).toEqual({
      PATH: "/usr/bin",
      HOME: "/home/a",
      LANG: "en_US.UTF-8",
      LC_ALL: "C",
      TERM: "xterm-256color",
      PI_SESSION_ID: "s1",
    });
  });

  test("a profile's sandbox mode is what bash and akan verify run under, and full access runs neither", () => {
    const local = codeAgentPresets.local("/w");
    expect(OsSandbox.forProfile({ ...local, sandbox: "workspace-write" }, "/w")).toEqual({
      mode: "workspace-write",
      workspaceRoot: "/w",
      deny: codeAgentDeniedPaths,
    });
    expect(OsSandbox.forProfile({ ...local, sandbox: "danger-full-access" }, "/w")).toBeUndefined();
  });
});

const withEnv = async (env: Record<string, string | undefined>, run: () => Promise<void>) => {
  const had = Object.fromEntries(Object.keys(env).map((key) => [key, process.env[key]]));
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try {
    await run();
  } finally {
    for (const [key, value] of Object.entries(had)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
};

const unwrapped = (workspaceRoot: string) =>
  ({ mode: "workspace-write", workspaceRoot, platform: "linux", bwrapPath: null }) as const;

describe("sandboxed processes", () => {
  test.skipIf(process.platform === "win32")(
    "bash returns on a timeout, an abort or its own exit while a process it left behind holds the output open",
    async () => {
      const repo = await makeTempRoot();
      const ops = OsSandbox.createBashOperations(unwrapped(repo));
      const pids = path.join(repo, "pids");
      //? A process of its own session, as `setsid` or a daemon makes, which a group kill does not reach.
      const escaped = `${process.execPath} -e 'const c = Bun.spawn(["sleep", "20"], { stdout: "inherit", stderr: "inherit", detached: true }); require("fs").appendFileSync("${pids}", c.pid + "\\n"); c.unref()'`;
      await withEnv({ AKAN_CODE_SANDBOX_ALLOW_FALLBACK: "1" }, async () => {
        let out = "";
        const onData = (chunk: Buffer) => {
          out += chunk.toString();
        };
        try {
          await ops.exec('echo "key=$ANTHROPIC_API_KEY tmp=$TMPDIR"', repo, {
            onData,
            env: { ...process.env, ANTHROPIC_API_KEY: "placeholder" },
          });
          expect(out.trim()).toBe("key= tmp=");

          const started = performance.now();
          await expect(ops.exec(`${escaped}; sleep 30`, repo, { onData, timeout: 0.5 })).rejects.toThrow("timeout:0.5");
          const controller = new AbortController();
          setTimeout(() => controller.abort(), 300);
          await expect(
            ops.exec(`nohup sleep 30 & ${escaped}; sleep 30`, repo, { onData, signal: controller.signal }),
          ).rejects.toThrow("aborted");
          out = "";
          expect(await ops.exec(`${escaped}; echo done`, repo, { onData })).toEqual({ exitCode: 0 });
          expect(out.trim()).toBe("done");
          expect(performance.now() - started).toBeLessThan(6_000);
        } finally {
          for (const pid of readFileSync(pids, "utf8").split("\n").filter(Boolean))
            try {
              process.kill(Number(pid), "SIGKILL");
            } catch {}
        }
      });
    },
  );

  const fakeCli = async () => {
    const root = await makeTempRoot();
    const pkg = path.join(root, "node_modules", "@akanjs", "cli");
    mkdirSync(pkg, { recursive: true });
    writeFileSync(path.join(pkg, "package.json"), JSON.stringify({ name: "@akanjs/cli", main: "index.ts" }));
    writeFileSync(
      path.join(pkg, "index.ts"),
      [
        "const [command, pidFile] = process.argv.slice(2);",
        "const { AKAN_TEST_SECRET = 'none', AKAN_LOG_STDOUT_LEVEL } = process.env;",
        "if (command === 'env') console.log('secret=' + AKAN_TEST_SECRET + ' level=' + AKAN_LOG_STDOUT_LEVEL);",
        "if (command === 'hang') {",
        "  const child = Bun.spawn(['sleep', '20'], { stdout: 'inherit', stderr: 'inherit', detached: true });",
        "  await Bun.write(pidFile, String(child.pid));",
        "  await Bun.sleep(30_000);",
        "}",
      ].join("\n"),
    );
    return root;
  };

  test.skipIf(process.platform === "win32")(
    "akan stops at its timeout or an abort although a process it started outside its group holds the output open",
    async () => {
      const root = await fakeCli();
      const pidFiles = [path.join(root, "a.pid"), path.join(root, "b.pid")];
      try {
        const started = performance.now();
        const timedOut = await new AkanCli(root).run(["hang", pidFiles[0] ?? ""], { timeoutMs: 500 });
        expect(timedOut.ok).toBe(false);
        expect(timedOut.output).toEndWith(`akan hang ${pidFiles[0]} was stopped after 0.5s.`);
        const controller = new AbortController();
        setTimeout(() => controller.abort(), 300);
        const aborted = await new AkanCli(root).run(["hang", pidFiles[1] ?? ""], { signal: controller.signal });
        expect(aborted.ok).toBe(false);
        expect(performance.now() - started).toBeLessThan(6_000);
      } finally {
        for (const file of pidFiles)
          try {
            process.kill(Number(readFileSync(file, "utf8")), "SIGKILL");
          } catch {}
      }
    },
  );

  test.skipIf(process.platform === "win32")(
    "a sandboxed session runs akan verify under the sandbox: refused with no backend, and without the shell's secrets",
    async () => {
      const root = await fakeCli();
      await withEnv({ AKAN_CODE_SANDBOX_ALLOW_FALLBACK: undefined, AKAN_TEST_SECRET: "placeholder" }, async () => {
        await expect(new AkanVerifier(root, unwrapped(root)).verify()).rejects.toThrow(
          "OS sandbox (workspace-write) unavailable",
        );
        expect((await new AkanCli(root).run(["env"])).output).toBe("secret=placeholder level=warn");
        process.env.AKAN_CODE_SANDBOX_ALLOW_FALLBACK = "1";
        expect((await new AkanCli(root, unwrapped(root)).run(["env"])).output).toBe("secret=none level=warn");
      });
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

  test.skipIf(process.platform !== "darwin")(
    "Seatbelt lets a command open no app, ask no other service and signal no process outside",
    async () => {
      const repo = await makeTempRoot();
      const script = path.join(repo, "policy.ts");
      //? `sandbox_check` asks the kernel what this process may do, so nothing is opened, sent or started to find out.
      writeFileSync(
        script,
        `import { dlopen, FFIType } from "bun:ffi";
        const { symbols } = dlopen("/usr/lib/libSystem.B.dylib", {
          sandbox_check: { args: [FFIType.i32, FFIType.cstring, FFIType.i32], returns: FFIType.i32 },
        });
        const may = (name) => symbols.sandbox_check(process.pid, Buffer.from(name + "\\0"), 0) === 0;
        console.log(JSON.stringify(Object.fromEntries(
          ["lsopen", "appleevent-send", "job-creation", "process-fork"].map((name) => [name, may(name)]),
        )));`,
      );
      const read = (command: string, mode?: CodeSandboxMode) => {
        const argv = mode ? OsSandbox.wrap(command, { mode, workspaceRoot: repo }).argv : ["bash", "-c", command];
        return Bun.spawnSync(argv, { cwd: repo, stdout: "pipe", stderr: "ignore" }).stdout.toString().trim();
      };
      const policy = `"${process.execPath}" "${script}"`;
      const outside = Bun.spawn(["sleep", "30"]);
      const signals = `kill -0 ${outside.pid} && echo outside; sleep 5 & kill $! && echo own`;
      const open = { lsopen: true, "appleevent-send": true, "job-creation": true, "process-fork": true };
      expect(JSON.parse(read(policy))).toEqual(open);
      expect(read(signals)).toBe("outside\nown");
      for (const mode of ["read-only", "workspace-write"] as const) {
        expect(JSON.parse(read(policy, mode))).toEqual({
          lsopen: false,
          "appleevent-send": false,
          "job-creation": false,
          "process-fork": true,
        });
        expect(read("security list-keychains", mode)).toBe("");
        expect(read(signals, mode)).toBe("own");
        expect(read("id -un && date +%Y", mode).split("\n")).toHaveLength(2);
      }
      outside.kill();
    },
    30_000,
  );
});

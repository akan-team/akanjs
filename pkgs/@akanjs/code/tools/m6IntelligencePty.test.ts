import { describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { AkanLanguageTools } from "./AkanLanguageTools";
import { AstToolPack } from "./AstToolPack";
import { LspManager } from "./LspToolPack";
import { PtySessionManager } from "./PtyToolPack";

const makeTempDir = (prefix: string) => mkdtempSync(path.join(tmpdir(), prefix));

describe("M6 AkanLanguageTools (@akanjs/language)", () => {
  test("resolves derived Akan symbol names, finds usages and previews/applies rename", async () => {
    const dir = makeTempDir("akan-m6-lang-");
    try {
      const modDir = path.join(dir, "apps", "demo", "lib", "memo");
      const pageDir = path.join(dir, "apps", "demo", "page");
      mkdirSync(modDir, { recursive: true });
      mkdirSync(pageDir, { recursive: true });
      writeFileSync(
        path.join(modDir, "memo.constant.ts"),
        `import { via } from "akanjs/constant";\nexport class MemoInput extends via((field) => ({ title: field(String) })) {}\nexport class Memo extends via(MemoInput, (field) => ({})) {}\nexport class MemoFilter extends via(Memo, (filter) => ({\n  query: { byTitle: filter.query((arg) => ({ title: arg(String) })) },\n})) {}\n`,
      );
      writeFileSync(
        path.join(modDir, "memo.signal.ts"),
        `import { endpoint, slice } from "akanjs/signal";\nexport class MemoSlice extends slice(srv.memo, { guards: { root: Public } }, (init) => ({\n  inPublic: init(),\n})) {}\nexport class MemoEndpoint extends endpoint(srv.memo, ({ query }) => ({\n  memoPing: query(String).exec(async () => "ok"),\n})) {}\n`,
      );
      writeFileSync(
        path.join(pageDir, "index.tsx"),
        `export const Page = () => {\n  st.do.initMemoInPublic();\n  const x = st.use.memoList();\n  return x;\n};\n`,
      );

      const tools = new AkanLanguageTools({ workspaceRoot: dir, cwd: dir, enabled: true });
      const resolved = await tools.resolveSymbol("apps/demo/page/index.tsx", 2, 12);
      expect(resolved).toContain("initMemoInPublic");
      expect(resolved).toContain("memo.signal.ts");

      const usages = await tools.findUsages("apps/demo/lib/memo/memo.signal.ts", 3, 4);
      expect(usages).toContain("index.tsx");

      const dry = await tools.renameSourceKey("apps/demo/lib/memo/memo.signal.ts", 3, 4, "inFeed", true);
      expect(dry).toContain("Preview (dryRun=true)");
      expect(readFileSync(path.join(pageDir, "index.tsx"), "utf8")).toContain("initMemoInPublic");

      const applied = await tools.renameSourceKey("apps/demo/lib/memo/memo.signal.ts", 3, 4, "inFeed", false);
      expect(applied).toContain("Applied");
      expect(readFileSync(path.join(pageDir, "index.tsx"), "utf8")).toContain("initMemoInFeed");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("M6 LspManager & LspClient", () => {
  test("speaks JSON-RPC over stdio to a language server, caches clients and evicts idle ones", async () => {
    const dir = makeTempDir("akan-m6-lsp-");
    const serverScript = path.join(dir, "mock-lsp.ts");
    const sampleFile = path.join(dir, "sample.ts");
    writeFileSync(sampleFile, "export const alpha = 1;\n");
    writeFileSync(
      serverScript,
      `let buf = Buffer.alloc(0);
const send = (obj) => {
  const body = Buffer.from(JSON.stringify(obj), "utf8");
  process.stdout.write(\`Content-Length: \${body.byteLength}\\r\\n\\r\\n\`);
  process.stdout.write(body);
};
process.stdin.on("data", (chunk) => {
  buf = Buffer.concat([buf, chunk]);
  while (true) {
    const idx = buf.indexOf("\\r\\n\\r\\n");
    if (idx < 0) return;
    const header = buf.subarray(0, idx).toString("utf8");
    const m = /Content-Length:\\s*(\\d+)/i.exec(header);
    const len = m ? Number(m[1]) : 0;
    const start = idx + 4;
    if (buf.byteLength < start + len) return;
    const msg = JSON.parse(buf.subarray(start, start + len).toString("utf8"));
    buf = buf.subarray(start + len);
    if (msg.method === "initialize") send({ jsonrpc: "2.0", id: msg.id, result: { capabilities: {} } });
    else if (msg.method === "textDocument/didOpen") send({ jsonrpc: "2.0", method: "textDocument/publishDiagnostics", params: { uri: msg.params.textDocument.uri, diagnostics: [{ range: { start: { line: 0, character: 0 }, end: { line: 0, character: 5 } }, message: "Mock warning" }] } });
    else if (msg.method === "textDocument/hover") send({ jsonrpc: "2.0", id: msg.id, result: { contents: { kind: "markdown", value: "const alpha: 1" } } });
    else if (msg.method === "textDocument/definition") send({ jsonrpc: "2.0", id: msg.id, result: [{ uri: msg.params.textDocument.uri, range: { start: { line: 0, character: 13 }, end: { line: 0, character: 18 } } }] });
    else if (msg.method === "textDocument/documentSymbol") send({ jsonrpc: "2.0", id: msg.id, result: [{ name: "alpha", range: { start: { line: 0, character: 0 }, end: { line: 0, character: 22 } } }] });
  }
});
`,
    );
    const manager = new LspManager(dir, {
      servers: [{ id: "mock-ts", command: ["bun", serverScript], extensions: [".ts"] }],
      idleMs: 1_000,
    });
    try {
      const client = manager.clientFor(sampleFile);
      expect(client).toBeDefined();
      const hover = await client?.hover(sampleFile, 1, 14);
      expect(hover).toContain("const alpha: 1");
      const defs = await client?.definition(sampleFile, 1, 14);
      expect(defs?.length).toBe(1);
      const diags = await client?.diagnostics(sampleFile, 80);
      expect(diags?.[0]?.message).toBe("Mock warning");
      const symbols = await client?.documentSymbols(sampleFile);
      expect(symbols?.[0]?.name).toBe("alpha");
      expect(manager.evictIdle(Date.now() + 5_000)).toBe(1);
    } finally {
      manager.dispose();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("M6 AstToolPack two-phase rewrite", () => {
  test("stages dry-run rewrite before apply or reject", () => {
    const dir = makeTempDir("akan-m6-ast-");
    const fakeSg = path.join(dir, "fake-sg.sh");
    const marker = path.join(dir, "applied.txt");
    writeFileSync(
      fakeSg,
      `#!/usr/bin/env bash
if [[ "$*" == *"--update-all"* ]]; then
  echo "APPLIED" > "${marker}"
  exit 0
fi
echo '[{"file":"a.ts","text":"console.log(x)","replacement":"logger.info(x)","range":{"start":{"line":2,"column":0}}}]'
`,
    );
    chmodSync(fakeSg, 0o755);
    try {
      const pack = new AstToolPack({ cwd: dir, enabled: true, binary: fakeSg });
      expect(pack.search("console.log($X)")).toContain("a.ts:3");

      const staged1 = pack.stageRewrite("console.log($X)", "logger.info($X)");
      expect(staged1.id).toBeDefined();
      expect(staged1.text).toContain("dry-run preview");
      expect(pack.rejectRewrite(staged1.id ?? "")).toContain("Discarded");

      const staged2 = pack.stageRewrite("console.log($X)", "logger.info($X)");
      expect(pack.applyRewrite(staged2.id ?? "")).toContain("Applied");
      expect(readFileSync(marker, "utf8").trim()).toBe("APPLIED");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("M6 PtySessionManager & event monitor", () => {
  test("runs interactive shell, writes stdin, wakes monitor on readyPattern and cleans up", async () => {
    const dir = makeTempDir("akan-m6-pty-");
    const manager = new PtySessionManager(dir);
    try {
      const shell = manager.start('echo "BOOTING"; read line; echo "READY:$line"');
      const notices: string[] = [];
      const wait = manager.monitor(shell.id, {
        readyPattern: "READY:hello",
        timeoutMs: 5_000,
        onMatch: (reason) => notices.push(reason),
      });
      await new Promise((r) => setTimeout(r, 80));
      expect(manager.write(shell.id, "hello")).toContain("Sent");
      const result = await wait;
      expect(result.matched).toBe(true);
      expect(result.snippet).toContain("READY:hello");
      expect(notices.length).toBe(1);
      expect(manager.list().length).toBe(1);
      expect(manager.stop(shell.id)).toContain("Stopped");
    } finally {
      manager.dispose();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

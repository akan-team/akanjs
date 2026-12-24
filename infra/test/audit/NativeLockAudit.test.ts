import { afterEach, describe, expect, it } from "bun:test";
import path from "node:path";
import { NativeLockAudit } from "./NativeLockAudit";

const cargoLock = `version = 4

[[package]]
name = "shell"
version = "0.1.0"
dependencies = ["url"]

[[package]]
name = "url"
version = "2.5.8"
source = "registry+https://github.com/rust-lang/crates.io-index"

[[package]]
name = "glib"
version = "0.18.5"
source = "registry+https://github.com/rust-lang/crates.io-index"
`;
const mavenLock = JSON.stringify({ artifacts: { "com.example:push:1.2.0": {}, "com.example:push:1.2.0:sources": {} } });

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

const osvWith = (vulns: Record<string, string[]>, advisories: Record<string, object>) => {
  globalThis.fetch = (async (url: string, init?: { body?: string }) => {
    const resource = new URL(url).pathname.replace("/v1/", "");
    if (resource !== "querybatch") return Response.json(advisories[resource.replace("vulns/", "")] ?? {});
    const { queries } = JSON.parse(init?.body ?? "{}") as { queries: { package: { name: string } }[] };
    return Response.json({
      results: queries.map(({ package: { name } }) =>
        vulns[name] ? { vulns: vulns[name].map((id) => ({ id })) } : {},
      ),
    });
  }) as never;
};

describe("NativeLockAudit", () => {
  it("reads the crates of the registry and the libraries, the shell itself left out", () => {
    expect(new NativeLockAudit(cargoLock, mavenLock).packages.map(({ name, version }) => `${name}@${version}`)).toEqual(
      ["url@2.5.8", "glib@0.18.5", "com.example:push@1.2.0", "com.example:push@1.2.0"],
    );
  });

  it("fails on a vulnerability, prints a notice once, and leaves out what was withdrawn", async () => {
    osvWith(
      { url: ["RUSTSEC-1", "RUSTSEC-3"], glib: ["RUSTSEC-2", "GHSA-2"] },
      {
        "RUSTSEC-1": { id: "RUSTSEC-1", summary: "Stack overflow", affected: [{ package: { name: "url" } }] },
        "RUSTSEC-2": {
          id: "RUSTSEC-2",
          summary: "Unsound iterator",
          affected: [{ package: { name: "glib" }, database_specific: { informational: "unsound" } }],
        },
        "GHSA-2": { id: "GHSA-2", aliases: ["RUSTSEC-2"], affected: [{ package: { name: "glib" } }] },
        "RUSTSEC-3": { id: "RUSTSEC-3", withdrawn: "2026-01-01T00:00:00Z", affected: [{ package: { name: "url" } }] },
      },
    );
    const findings = await new NativeLockAudit(cargoLock, mavenLock).findings();
    expect(findings.map(({ id, severity, title }) => [id, severity, title])).toEqual([
      ["RUSTSEC-1", "high", "Stack overflow"],
      ["RUSTSEC-2", "low", "(unsound) Unsound iterator"],
    ]);
  });

  it("reads this repository's own locks", async () => {
    const native = path.resolve(import.meta.dir, "../../../pkgs/@akanjs/native/native");
    const { packages } = new NativeLockAudit(
      await Bun.file(path.join(native, "desktop/Cargo.lock")).text(),
      await Bun.file(path.join(native, "android/maven.lock.json")).text(),
    );
    expect(packages.filter(({ ecosystem }) => ecosystem === "crates.io").length).toBeGreaterThan(100);
    expect(packages.filter(({ ecosystem }) => ecosystem === "Maven").length).toBeGreaterThan(50);
  });
});

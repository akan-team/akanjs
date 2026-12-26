// Records what Google's repository, Maven Central and two vendors' say about the libraries the resolver's tests use, so
// that the tests need no network. Run it after a change of native/android/maven.lock.json or of the tests' sets.
//
//   bun scripts/record-maven.ts

import { MavenMetadata } from "../packages/cli/src/lib/maven-metadata.ts";
import { resolveMaven } from "../packages/cli/src/lib/maven-resolve.ts";
import { loadMavenLock } from "../packages/cli/src/lib/maven.ts";
import { TOOLCHAIN } from "../packages/cli/src/lib/toolchains.ts";
import { RECORDING, VENDOR_REPOSITORIES, VENDOR_SETS } from "../packages/cli/test/fixtures/recorded-maven.ts";

const files = new Map<string, string | null>();
const recording = (async (url: string) => {
  const res = await fetch(url);
  files.set(url, res.ok ? await res.clone().text() : null);
  return res;
}) as unknown as typeof fetch;

const sets = [...loadMavenLock().closures.map((closure) => closure.roots), ...Object.values(VENDOR_SETS)];
const metadata = new MavenMetadata(VENDOR_REPOSITORIES, recording);
for (const [i, set] of sets.entries())
  for (const other of sets.slice(i))
    await resolveMaven([...set, ...other], metadata, { kotlin: TOOLCHAIN.kotlin.version });
const recorded = JSON.stringify(Object.fromEntries([...files].sort(([a], [b]) => (a < b ? -1 : 1))));
const bytes = Bun.zstdCompressSync(recorded, { level: 19 });
await Bun.write(RECORDING, bytes);
console.info(`${files.size} answers, ${recorded.length} bytes, ${bytes.length} compressed`);

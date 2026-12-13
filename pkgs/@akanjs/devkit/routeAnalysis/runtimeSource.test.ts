import { describe, expect, test } from "bun:test";
import { RuntimeSource } from "./runtimeSource";

describe("RuntimeSource", () => {
  test("counts a file a browser page may load, not a server, generated, test or module convention file", () => {
    const clientFile = '"use client";\nexport const A = () => null;\n';
    const serverPage = "export default function Page() { return null; }\n";
    expect(
      [
        ["apps/demo/ui/Card.tsx", serverPage],
        ["apps/demo/lib/memo/Memo.Zone.tsx", serverPage],
        ["apps/demo/page/_index.tsx", clientFile],
        ["apps/demo/page/_index.tsx", serverPage],
        ["apps/demo/lib/memo/memo.store.ts", clientFile],
        ["apps/demo/lib/memo/memo.signal.ts", clientFile],
        ["apps/demo/lib/st.ts", clientFile],
        ["apps/demo/lib/__client/memo.st.ts", clientFile],
        ["apps/demo/ui/index.ts", clientFile],
        ["apps/demo/srvkit/token.ts", clientFile],
        ["apps/demo/ui/Card.test.tsx", clientFile],
        ["apps/demo/akan.config.ts", clientFile],
        ["pkgs/akanjs/ui/Card.tsx", clientFile],
      ].map(([file = "", text = ""]) => RuntimeSource.isClientFile(file, text)),
    ).toEqual([true, true, true, false, true, false, false, false, false, false, false, false, false]);
  });

  test("names a model's own constant file, a scalar's and the lib constant file, no other", () => {
    expect(
      [
        "apps/demo/lib/memo/memo.constant.ts",
        "apps/demo/lib/__scalar/geo/geo.constant.ts",
        "apps/demo/lib/__lib/lib.constant.ts",
        "apps/demo/lib/memo/other.constant.ts",
        "apps/demo/lib/_auth/_auth.constant.ts",
      ].map((file) => RuntimeSource.isConstantFile(file)),
    ).toEqual([true, true, true, false, false]);
  });
});

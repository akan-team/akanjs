import { readFileSync } from "node:fs";
import { join } from "node:path";

export const RECORDING = join(import.meta.dir, "maven-metadata.json.zst");

export const VENDOR_REPOSITORIES = [
  { url: "https://devrepo.kakao.com/nexus/content/groups/public/", groups: ["com.kakao.sdk"] },
  { url: "https://repository.map.naver.com/archive/maven/", groups: ["com.naver.maps"] },
];

/** Three SDKs apps ask for: a login from its own repository, a map with native code, and Google's sign-in. */
export const VENDOR_SETS = {
  kakao: ["com.kakao.sdk:v2-user:2.26.0"],
  naverMap: ["com.naver.maps:map-sdk:3.24.3"],
  googleSignIn: [
    "androidx.credentials:credentials-play-services-auth:1.6.0",
    "androidx.credentials:credentials:1.6.0",
    "com.google.android.libraries.identity.googleid:googleid:1.2.1",
  ],
};

/** The POM and .module files as the repositories gave them (scripts/record-maven.ts); null: the file is not there. */
export function recordedMaven(): { fetcher: typeof fetch; asked: string[] } {
  const files = JSON.parse(new TextDecoder().decode(Bun.zstdDecompressSync(readFileSync(RECORDING)))) as Record<
    string,
    string | null
  >;
  const asked: string[] = [];
  const fetcher = (async (url: string) => {
    asked.push(url);
    const text = files[url];
    if (text === undefined) throw new Error("not recorded; run bun scripts/record-maven.ts");
    return new Response(text, { status: text === null ? 404 : 200 });
  }) as unknown as typeof fetch;
  return { fetcher, asked };
}

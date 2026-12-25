import { fileEntry, writeZip } from "../../src/lib/apk.ts";
import type { MavenLock } from "../../src/lib/maven.ts";

export interface MadeUpLibrary {
  dependencies?: string[];
  licenses?: string[];
  /** What its Gradle file says of the variant for an app; without it the library has only a POM. */
  gradle?: Record<string, unknown>;
  /** Entries of its AAR. */
  files?: Record<string, string | Uint8Array>;
}

export const REPOSITORY = "https://maven.example.com/";
export const NO_FRAMEWORK: MavenLock = { format: "akan-native-maven-lock/1", closures: [], artifacts: {} };

const zip = (files: NonNullable<MadeUpLibrary["files"]>) =>
  new Uint8Array(
    writeZip(
      Object.entries(files).map(([name, data]) =>
        fileEntry(name, typeof data === "string" ? new TextEncoder().encode(data) : data, true),
      ),
    ),
  );

const dependency = (coordinate: string) => {
  const [group, artifact, version] = coordinate.split(":");
  return `<dependency><groupId>${group}</groupId><artifactId>${artifact}</artifactId>${version ? `<version>${version}</version>` : ""}</dependency>`;
};

/** A repository of small AARs, by "group:artifact:version". Every address it does not have is a 404. */
export function madeUpMaven(libraries: Record<string, MadeUpLibrary>): { fetcher: typeof fetch; asked: string[] } {
  const answers = new Map<string, BodyInit>();
  for (const [coordinate, { dependencies = [], licenses = [], gradle, files = {} }] of Object.entries(libraries)) {
    const [group = "", artifact, version] = coordinate.split(":");
    const base = `${REPOSITORY}${group.replaceAll(".", "/")}/${artifact}/${version}/${artifact}-${version}`;
    answers.set(
      `${base}.pom`,
      `<project><groupId>${group}</groupId><artifactId>${artifact}</artifactId><version>${version}</version><packaging>aar</packaging>
${gradle ? "<!-- published-with-gradle-metadata -->" : ""}<licenses>${licenses.map((name) => `<license><name>${name}</name></license>`).join("")}</licenses>
<dependencies>${dependencies.map(dependency).join("")}</dependencies></project>`,
    );
    const variant = {
      attributes: { "org.gradle.usage": "java-runtime" },
      files: [{ url: `${artifact}-${version}.aar` }],
    };
    if (gradle) answers.set(`${base}.module`, JSON.stringify({ variants: [{ ...variant, ...gradle }] }));
    const manifest = `<manifest package="${group}.${artifact}" />`;
    answers.set(
      `${base}.aar`,
      zip({ "AndroidManifest.xml": manifest, "classes.jar": zip({ "a.class": coordinate }), ...files }),
    );
  }
  const asked: string[] = [];
  const fetcher = (async (url: string) => {
    asked.push(url);
    const body = answers.get(url);
    return new Response(body ?? null, { status: body === undefined ? 404 : 200 });
  }) as unknown as typeof fetch;
  return { fetcher, asked };
}

export class BunVersionGuard {
  /** The Bun release line the suites of this Akan release ran on. */
  static readonly tested = "1.5";

  static refusal(bunVersion: string, range: string, tool = "akan") {
    //? A range admits no prerelease of a later release (`1.5.1-canary.1`), so a canary build is judged by its release.
    if (Bun.semver.satisfies(bunVersion.replace(/-.*$/, ""), range)) return null;
    return `${tool} requires Bun ${range}, but this is Bun ${bunVersion}. Run \`bun upgrade\`, then try again.`;
  }

  //? The bundler, the linter, the type checker and SQLite are Bun's own, and a new minor of it changes them.
  static untested(bunVersion: string, tested = BunVersionGuard.tested) {
    const [major = 0, minor = 0] = bunVersion.split(".").map((part) => Number.parseInt(part, 10));
    const [testedMajor = 0, testedMinor = 0] = tested.split(".").map(Number);
    if (major < testedMajor || (major === testedMajor && minor <= testedMinor)) return null;
    return `This akan was tested on Bun ${tested}, and this is Bun ${bunVersion}. If a command misbehaves, try it on Bun ${tested} or a newer akan.`;
  }
}

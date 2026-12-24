export class SuiteFiles {
  /** What a test file of the framework has in its path when it runs against the database backends. */
  static readonly suites = ["conformance", "queryEvaluatorParity", "insightQuery", "server/di/predefinedAdaptor"];

  /** Refuses a suite that names no file: one that was renamed would leave the run, which stayed green without it. */
  static in(cwd: string, suites: readonly string[] = SuiteFiles.suites): string[] {
    const files = [...new Bun.Glob("**/*.test.{ts,tsx}").scanSync({ cwd })]
      .map((file) => file.replaceAll("\\", "/"))
      .filter((file) => !file.includes("node_modules/"));
    const empty = suites.filter((suite) => !files.some((file) => file.includes(suite)));
    if (empty.length || !suites.length)
      throw new Error(`No test file under ${cwd} has ${empty.join(" or ") || "a suite's name"} in its path`);
    return files.filter((file) => suites.some((suite) => file.includes(suite))).toSorted();
  }
}

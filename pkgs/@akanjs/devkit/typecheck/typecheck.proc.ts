import { TypeChecker } from "./typeChecker";
import { TypecheckFailure } from "./typecheckFailure";

try {
  const configPath = process.env.AKAN_TYPECHECK_TSCONFIG;
  if (!configPath) throw new Error("AKAN_TYPECHECK_TSCONFIG is required");
  const tsBuildInfoFile = process.env.AKAN_TYPECHECK_BUILDINFO;
  const result = TypeChecker.checkProject(
    configPath,
    tsBuildInfoFile ? { noEmit: true, incremental: true, tsBuildInfoFile } : {},
  );
  if (process.env.AKAN_TYPECHECK_FORMAT === "json") {
    //? Not process.cwd(): that is the realpath (/private/var on macOS) while TypeScript keeps the spelling it was given.
    const root = process.env.AKAN_TYPECHECK_ROOT ?? process.cwd();
    //? `process.exit` drops what a pipe has not taken yet of a `process.stdout.write`: a long report arrived cut short.
    await Bun.write(Bun.stdout, JSON.stringify(TypeChecker.toRecords(result.errors, root)));
    process.exit(result.errors.length > 0 ? TypecheckFailure.workerExitCode : 0);
  }
  if (result.errors.length > 0) {
    console.error(result.message);
    process.exit(TypecheckFailure.workerExitCode);
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}

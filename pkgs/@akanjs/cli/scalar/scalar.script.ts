import { script, type Sys } from "@akanjs/devkit/command";
import {
  assertPlainName,
  createPassedPrimitiveReport,
  generatedFilesForSync,
  LibraryModules,
  NewName,
  type PrimitiveWriteReport,
  ScaffoldTarget,
  scalarChangedFiles,
} from "@akanjs/devkit/workflow";
import { ScalarRunner } from "./scalar.runner";

export class ScalarScript extends script("scalar", [ScalarRunner]) {
  async createScalar(sys: Sys, scalarName: string): Promise<PrimitiveWriteReport> {
    const taken = await NewName.takenIn(sys, "scalar", scalarName, await LibraryModules.of(sys));
    NewName.assert(NewName.moduleProblem("scalar", scalarName, taken));
    NewName.assert(await ScaffoldTarget.moduleProblem(sys, "scalar", scalarName));
    const files = await this.scalarRunner.applyScalarTemplate(sys, scalarName);
    return createPassedPrimitiveReport({
      command: "create-scalar",
      changedFiles: scalarChangedFiles(sys, scalarName, files),
      generatedFiles: generatedFilesForSync(sys),
      target: sys.name,
    });
  }
  async removeScalar(sys: Sys, scalarName: string) {
    assertPlainName("scalar", scalarName);
    await sys.removeDir(`lib/__scalar/${scalarName}`);
  }
}

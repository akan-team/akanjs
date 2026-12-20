import { script, type Workspace } from "@akanjs/devkit/command";
import { PkgExecutor } from "@akanjs/devkit/executors";
import type { RemoteTestPlatform } from "@akanjs/devkit/platformTest/PlatformTestTarget";
import { Logger } from "akanjs/common";
import { ApplicationScript } from "../application/application.script";
import { PackageScript } from "../package/package.script";
import { AkanReleaseRunner } from "./akanRelease.runner";

export class AkanReleaseScript extends script("akanRelease", [AkanReleaseRunner, ApplicationScript, PackageScript]) {
  async deployAkan(
    workspace: Workspace,
    {
      test = true,
      registryUrl,
      platforms = [],
      prerelease = null,
      yes = false,
      packTo = null,
    }: {
      test?: boolean;
      registryUrl?: string;
      platforms?: RemoteTestPlatform[];
      prerelease?: string | null;
      yes?: boolean;
      packTo?: string | null;
    } = {},
  ) {
    const akanPkgs = await this.akanReleaseRunner.getAkanPkgs(workspace);
    //? Checked before anything is written: the tests leave run files, and the next line rewrites a tracked template.
    const stableRelease = await this.akanReleaseRunner.checkRelease(workspace, akanPkgs, {
      registryUrl,
      prerelease,
      packTo,
    });
    await this.packageScript.updateWorskpaceRootPackageJson(workspace);
    const pkgs = akanPkgs.map((pkgName) => PkgExecutor.from(workspace, pkgName));
    if (test) {
      const platformRun = platforms.length
        ? await this.akanReleaseRunner.startPlatformTests(workspace, platforms, akanPkgs)
        : null;
      let localFailure: unknown = null;
      try {
        for (const pkg of pkgs) await this.applicationScript.test(pkg);
      } catch (error) {
        localFailure = error;
      }
      //? Settled even after a local failure: the remote run owns a container and a VM directory to clean up.
      if (platformRun)
        await this.akanReleaseRunner.settlePlatformTests(platformRun, {
          interactive: !localFailure,
          recordStreaks: !localFailure,
          checkDrift: true,
        });
      if (localFailure) throw localFailure;
    }
    for (const pkg of pkgs) await this.packageScript.buildPackage(pkg);
    await this.packageScript.verifyAkanPublishPackages(workspace);
    await this.akanReleaseRunner.deployAkan(workspace, akanPkgs, {
      registryUrl,
      prerelease,
      packTo,
      confirmPublish: !yes,
      stableRelease,
    });
  }
  async checkRelease(workspace: Workspace) {
    const akanPkgs = await this.akanReleaseRunner.getAkanPkgs(workspace);
    const { version, sha } = await this.akanReleaseRunner.checkStableRelease(workspace, akanPkgs);
    Logger.info(
      `akanjs ${version} can be released from ${sha.slice(0, 9)}: no changeset is left, and npm has no ${version}`,
    );
  }
  async testPlatforms(workspace: Workspace, { platforms, pkgs }: { platforms: RemoteTestPlatform[]; pkgs?: string[] }) {
    if (!platforms.length) throw new Error("No platform to test on — pass --platforms linux,windows");
    const run = await this.akanReleaseRunner.startPlatformTests(
      workspace,
      platforms,
      pkgs ?? (await this.akanReleaseRunner.getAkanPkgs(workspace)),
    );
    await this.akanReleaseRunner.settlePlatformTests(run, {
      interactive: false,
      recordStreaks: false,
      checkDrift: false,
    });
  }
}

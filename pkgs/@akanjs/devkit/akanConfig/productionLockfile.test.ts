import { describe, expect, test } from "bun:test";
import { mkdtemp, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { TestFolders } from "../test/testHelpers";
import { BoundedChild } from "../util/boundedChild";
import { CliError } from "../util/cliError";
import { ProductionLockfile } from "./productionLockfile";

// js-tokens 3.0.2 is locked although 4.0.0 satisfies the range: a re-resolve would move it.
const workspaceLock = `{
  "lockfileVersion": 1,
  "configVersion": 1,
  "workspaces": {
    "": {
      "name": "repo",
      "dependencies": {
        "loose-envify": "^1.4.0",
        "ms": "^2.0.0",
      },
    },
  },
  "packages": {
    "js-tokens": ["js-tokens@3.0.2", "", {}, "sha512-RjTcuD4xjtthQkaWH7dFlH85L+QaVtSoOyGdZ3g6HFhS9dFNDfLyqgm2NFe2X6cQpeFmt0452FJjFG5UameExg=="],

    "loose-envify": ["loose-envify@1.4.0", "", { "dependencies": { "js-tokens": "^3.0.0 || ^4.0.0" }, "bin": { "loose-envify": "cli.js" } }, "sha512-lyuxPGr/Wfhrlem2CL/UcnUc1zcqKAImBDzukY7Y5F/yQiNdko6+fRLevlw1HgMySw7f611UIY408EtxRSoK3Q=="],

    "ms": ["ms@2.0.0", "", {}, "sha512-Tpp60P6IUJDTuOq/5Z8cdskzJujfwqfOTkrwIwj7IRISpnkJnT6SyJ4PCPnGMoFjC9ddhal5KVIYtAt97ix05A=="],
  }
}
`;

const productionPackageJson = {
  name: "portal",
  description: "portal",
  version: "1.0.0",
  dependencies: { "loose-envify": "^1.4.0" },
};

const withWorkspace = async (lock: string | null, run: (root: string) => Promise<void>) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "akan-production-lock-test-"));
  try {
    if (lock !== null) await writeFile(path.join(root, "bun.lock"), lock);
    await run(root);
  } finally {
    await TestFolders.remove(root);
  }
};

describe("ProductionLockfile", () => {
  test("keeps the workspace's locked versions and drops what the production package.json does not reach", async () => {
    await withWorkspace(workspaceLock, async (root) => {
      const lock = await ProductionLockfile.prune(root, productionPackageJson);
      expect(lock).toContain('"loose-envify": ["loose-envify@1.4.0"');
      expect(lock).toContain('"js-tokens": ["js-tokens@3.0.2"');
      expect(lock).not.toContain("ms@2.0.0");
      expect(lock).not.toContain('"ms": "^2.0.0"');
    });
  });

  test("stops an install whose registry takes the request and never answers", async () => {
    using registry = Bun.serve({ port: 0, idleTimeout: 0, fetch: () => new Promise<Response>(() => undefined) });
    const limit = process.env[BoundedChild.limitVariable];
    process.env[BoundedChild.limitVariable] = "0.03";
    try {
      await withWorkspace(workspaceLock, async (root) => {
        await writeFile(path.join(root, ".npmrc"), `registry=${registry.url}\n`);
        const unlocked = { ...productionPackageJson, dependencies: { "loose-envify": "^1.4.0", "left-pad": "^1.3.0" } };
        const error = await ProductionLockfile.prune(root, unlocked).catch((failure: unknown) => failure);
        expect(error).toBeInstanceOf(CliError);
        expect((error as CliError).message).toStartWith("bun install --lockfile-only was still running after");
      });
    } finally {
      if (limit === undefined) delete process.env[BoundedChild.limitVariable];
      else process.env[BoundedChild.limitVariable] = limit;
    }
  }, 20_000);

  test("a bun install --frozen-lockfile of the pruned lockfile changes nothing", async () => {
    await withWorkspace(workspaceLock, async (root) => {
      const lock = await ProductionLockfile.prune(root, productionPackageJson);
      await writeFile(path.join(root, "package.json"), JSON.stringify(productionPackageJson, null, 2));
      await writeFile(path.join(root, "bun.lock"), lock);
      const install = Bun.spawn([process.execPath, "install", "--lockfile-only", "--frozen-lockfile"], {
        cwd: root,
        stdout: "ignore",
        stderr: "pipe",
      });
      expect(await install.exited).toBe(0);
      expect(await Bun.file(path.join(root, "bun.lock")).text()).toBe(lock);
    });
  });

  test("keeps a version an override pinned outside its parent's range", async () => {
    const overriddenLock = `{
  "lockfileVersion": 1,
  "configVersion": 1,
  "workspaces": {
    "": {
      "name": "repo",
      "dependencies": {
        "loose-envify": "^1.4.0",
      },
    },
  },
  "overrides": {
    "js-tokens": "2.0.0",
  },
  "packages": {
    "js-tokens": ["js-tokens@2.0.0", "", {}, "sha512-kk4RjoztHFeAlCNPdTr/uF04oN5z53L18LJfADBQ7YHkO3iR2rP2ZwOH0n33r2FRw0psRmjTDEkOWPE//zmujg=="],

    "loose-envify": ["loose-envify@1.4.0", "", { "dependencies": { "js-tokens": "^3.0.0 || ^4.0.0" }, "bin": { "loose-envify": "cli.js" } }, "sha512-lyuxPGr/Wfhrlem2CL/UcnUc1zcqKAImBDzukY7Y5F/yQiNdko6+fRLevlw1HgMySw7f611UIY408EtxRSoK3Q=="],
  }
}
`;
    await withWorkspace(overriddenLock, async (root) => {
      const lock = await ProductionLockfile.prune(root, {
        ...productionPackageJson,
        overrides: { "js-tokens": "2.0.0" },
      });
      expect(lock).toContain('"js-tokens": ["js-tokens@2.0.0"');
    });
  });

  describe("webpack, a peer of the server renderer that no server loads", () => {
    const rendererLock = `{
  "lockfileVersion": 1,
  "configVersion": 1,
  "workspaces": {
    "": {
      "name": "repo",
      "dependencies": {
        "react-server-dom-webpack": "^19.3.1",
      },
    },
  },
  "packages": {
    "react-server-dom-webpack": ["react-server-dom-webpack@19.3.1", "", { "dependencies": { "neo-async": "^2.6.1" }, "peerDependencies": { "webpack": "^5.59.0" } }, "sha512-I1Smf6Yc+389rFWPwyYjvCQVK1XFWpb2M9gvgYgfpbZ+LPqkZtb0tT9Fwdk0K+wknK2E+ns82lC0DCYLnXCVGA=="],

    "neo-async": ["neo-async@2.6.2", "", {}, "sha512-Yd3UES5mWCSqR+qNT93S3UoYUkqAZ9lLg8a7g9rimsWmYGK8cVToA4/sF3RrshdyV3sAGMXVUmpMYOw+dLpOuw=="],

    "webpack": ["webpack@5.104.1", "", {}, "sha512-Qphch25abbMNtekmEGJmeRUhLDbe+QfiWTiqpKYkpCOWY64v9eyl+KRRLmqOFA2AvKPpc9DC6+u2n76tQLBoaA=="],
  }
}
`;
    const renderer = { ...productionPackageJson, dependencies: { "react-server-dom-webpack": "^19.3.1" } };

    test("is left out of the lockfile", async () => {
      await withWorkspace(rendererLock, async (root) => {
        const lock = await ProductionLockfile.prune(root, renderer);
        expect(lock).toContain("react-server-dom-webpack@19.3.1");
        expect(lock).toContain("neo-async@2.6.2");
        expect(lock).not.toContain("webpack@5.104.1");
      });
    });

    test("stays where the app itself depends on it", async () => {
      await withWorkspace(
        rendererLock.replace('^19.3.1",\n      }', '^19.3.1",\n        "webpack": "^5.0.0",\n      }'),
        async (root) => {
          const lock = await ProductionLockfile.prune(root, {
            ...renderer,
            dependencies: { ...renderer.dependencies, webpack: "^5.0.0" },
          });
          expect(lock).toContain("webpack@5.104.1");
        },
      );
    });
  });

  test("refuses a workspace without a bun.lock, so the build can fall back to an unlocked install", async () => {
    await withWorkspace(null, async (root) => {
      await expect(ProductionLockfile.prune(root, productionPackageJson)).rejects.toThrow(
        "the workspace root has no bun.lock",
      );
    });
  });
});

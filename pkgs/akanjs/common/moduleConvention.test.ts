import { describe, expect, test } from "bun:test";
import {
  generatedFileGlobs,
  isGeneratedFile,
  moduleFolderOf,
  moduleKindOfLibDir,
  moduleKinds,
  modulePathOf,
  moduleRoleOf,
  moduleRolesOf,
  moduleUiFileOf,
  moduleUiRoleOf,
  moduleUiRolesOf,
  ownerOf,
} from "./moduleConvention";

describe("module kinds", () => {
  test("reads the kind of a folder under lib/ from its prefix, and leaves the framework's __ folders out", () => {
    expect(moduleKindOfLibDir("user")).toBe("database");
    expect(moduleKindOfLibDir("_mail")).toBe("service");
    expect(moduleKindOfLibDir("__scalar")).toBeNull();
    expect(moduleKindOfLibDir("__lib")).toBeNull();
    expect(moduleKindOfLibDir("__foo")).toBeNull();
  });

  test("names the folder a module of each kind lives in", () => {
    expect(moduleKinds.map((kind) => moduleFolderOf(kind, "post"))).toEqual(["post", "_post", "__scalar/post"]);
  });

  test("gives a service no constant or document, and a scalar no service, signal or store", () => {
    expect(moduleRolesOf.service).toEqual(["dictionary", "service", "signal", "store"]);
    expect(moduleRolesOf.scalar).toEqual(["constant", "dictionary", "document"]);
    expect(moduleUiRolesOf.service).toEqual(["Util", "Zone"]);
    expect(moduleUiRolesOf.scalar).toEqual(["Template", "Unit"]);
    expect(moduleUiRolesOf.database).toEqual(["Template", "Unit", "Util", "View", "Zone"]);
  });
});

describe("module role files", () => {
  test("reads a role from a file name or a path, and none from a test or another file", () => {
    expect(moduleRoleOf("apps/demo/lib/user/user.signal.ts")).toBe("signal");
    expect(moduleRoleOf("user.constant.ts")).toBe("constant");
    expect(moduleRoleOf("user.signal.test.ts")).toBeNull();
    expect(moduleRoleOf("User.Zone.tsx")).toBeNull();
    expect(moduleUiRoleOf("libs/shared/lib/user/User.Zone.tsx")).toBe("Zone");
    expect(moduleUiRoleOf("User.zone.tsx")).toBeNull();
    expect(moduleUiFileOf("adminUser", "View")).toBe("AdminUser.View.tsx");
  });
});

describe("modulePathOf", () => {
  test("parses a file of each module kind", () => {
    expect(modulePathOf("apps/demo/lib/user/user.constant.ts")).toEqual({
      owner: "apps/demo",
      kind: "database",
      name: "user",
      folder: "user",
      dir: "apps/demo/lib/user",
      file: "user.constant.ts",
    });
    expect(modulePathOf("libs/shared/lib/_mail/mail.service.ts")).toMatchObject({
      owner: "libs/shared",
      kind: "service",
      name: "mail",
      folder: "_mail",
      dir: "libs/shared/lib/_mail",
    });
    expect(modulePathOf("libs/shared/lib/__scalar/address/sub/Address.Unit.tsx")).toMatchObject({
      kind: "scalar",
      name: "address",
      folder: "__scalar/address",
      file: "sub/Address.Unit.tsx",
    });
  });

  test("parses a module folder itself, with no file", () => {
    expect(modulePathOf("apps/demo/lib/_mail")).toMatchObject({ kind: "service", name: "mail", file: null });
    expect(modulePathOf("apps/demo/lib/__scalar/address")).toMatchObject({ kind: "scalar", file: null });
  });

  test("is null for a lib root file, a framework folder and a path outside lib/", () => {
    expect(modulePathOf("apps/demo/lib/cnst.ts")).toBeNull();
    expect(modulePathOf("apps/demo/lib/__scalar")).toBeNull();
    expect(modulePathOf("apps/demo/lib/__lib/lib.constant.ts")).toBeNull();
    expect(modulePathOf("apps/demo/lib/__foo/foo.constant.ts")).toBeNull();
    expect(modulePathOf("apps/demo/ui/lib/Card.tsx")).toBeNull();
    expect(modulePathOf("pkgs/akanjs/lib/user/user.constant.ts")).toBeNull();
  });
});

describe("ownerOf", () => {
  test("names the app or lib a workspace path sits in", () => {
    expect(ownerOf("apps/demo/lib/user/user.constant.ts")).toBe("apps/demo");
    expect(ownerOf("libs/shared")).toBe("libs/shared");
    expect(ownerOf("pkgs/akanjs/index.ts")).toBeNull();
    expect(ownerOf("apps")).toBeNull();
  });
});

describe("isGeneratedFile", () => {
  test("holds for a path under each generated glob", () => {
    const sample = (glob: string) =>
      glob
        .replace(/^\*\//, "apps/demo/")
        .replace("libs/*/", "libs/shared/")
        .replaceAll("**", "user")
        .replaceAll("*", "user.cnst");
    expect(generatedFileGlobs.map(sample).filter((file) => !isGeneratedFile(file))).toEqual([]);
    expect(isGeneratedFile("libs/shared/lib/__scalar/address/index.ts")).toBe(true);
    expect(isGeneratedFile("libs/shared/server.ts")).toBe(true);
  });

  test("leaves hand-written files out", () => {
    for (const file of [
      "apps/demo/index.ts",
      "apps/demo/main.ts",
      "apps/demo/lib/option.ts",
      "apps/demo/lib/user/user.constant.ts",
      "apps/demo/ui/Card.tsx",
      "apps/demo/ui/Card/index.ts",
      "apps/demo/ui/index.tsx",
      "apps/demo/page/index.ts",
      "pkgs/akanjs/client.ts",
    ])
      expect(isGeneratedFile(file)).toBe(false);
  });
});

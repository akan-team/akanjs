import { describe, expect, it, spyOn } from "bun:test";
import { dayjs } from "akanjs/base";
import { createDocumentId } from "akanjs/document";
import { AkanServer } from "akanjs/server";

import "../cnst";
import type * as srv from "../srv";
import { PrivFileService } from "./privFile.service";

const joinPath = (...paths: string[]) => paths.join("/").replaceAll(/\/+/g, "/");

const makeTestServer = async () => {
  const tmp = joinPath(process.cwd(), ".tmp", `akan-priv-file-${Date.now()}-${Math.random().toString(36).slice(2)}`);
  const previousWorkspaceRoot = process.env.AKAN_WORKSPACE_ROOT;
  const previousCommandType = process.env.AKAN_COMMAND_TYPE;
  process.env.AKAN_WORKSPACE_ROOT = tmp;
  process.env.AKAN_PUBLIC_APP_NAME = "shared";
  process.env.AKAN_PUBLIC_REPO_NAME = "akan";
  process.env.AKAN_PUBLIC_SERVE_DOMAIN = "example.com";
  process.env.AKAN_PUBLIC_ENV = "testing";
  process.env.AKAN_PUBLIC_OPERATION_MODE = "local";
  process.env.SERVER_MODE = "all";
  process.env.NODE_ENV = "test";
  process.env.AKAN_COMMAND_TYPE = "script";
  const [{ lib: utilLib }, { lib }] = await Promise.all([import("@libs/util/server"), import("../../server")]);

  const env = {
    repoName: "akan",
    serveDomain: "example.com",
    appName: "shared",
    environment: "testing",
    operationMode: "local",
    tunnelUsername: "root",
    tunnelPassword: "akan",
    database: {
      sqlite: {
        filePath: joinPath(tmp, "shared.db"),
        journalMode: "WAL",
        synchronous: "NORMAL",
        foreignKeys: true,
      },
    },
    solid: {
      filePath: joinPath(tmp, "solid.db"),
      journalMode: "WAL",
      synchronous: "NORMAL",
      cleanupIntervalMs: 60_000,
      queuePollIntervalMs: 60_000,
      queueLeaseMs: 30_000,
    },
  };
  const server = new AkanServer("shared", env as ConstructorParameters<typeof AkanServer>[1], "all", utilLib, lib);
  await server.start({ listen: false, web: false });

  return {
    tmp,
    server,
    async cleanup() {
      await server.stop();
      if (previousWorkspaceRoot === undefined) delete process.env.AKAN_WORKSPACE_ROOT;
      else process.env.AKAN_WORKSPACE_ROOT = previousWorkspaceRoot;
      if (previousCommandType === undefined) delete process.env.AKAN_COMMAND_TYPE;
      else process.env.AKAN_COMMAND_TYPE = previousCommandType;
      Bun.spawnSync(["rm", "-rf", tmp]);
    },
  };
};

describe("PrivFile Service", () => {
  it("stores private files outside public url contract and reads them server-side", async () => {
    const { tmp, server, cleanup } = await makeTestServer();
    try {
      const sourcePath = joinPath(tmp, "secret.json");
      await Bun.write(sourcePath, JSON.stringify({ secret: "value" }));
      const privFileService = server.getService<srv.PrivFileService>("privFile");

      const privFile = await privFileService.addPrivFileFromLocal(
        {
          filename: "secret.json",
          mimetype: "application/json",
          encoding: "7bit",
          localPath: sourcePath,
        },
        "secret",
        "env",
        { alias: "production-env" },
      );

      expect("url" in privFile).toBe(false);
      expect(privFile.alias).toBe("production-env");
      expect(privFile.privatePath).toMatch(/^private\/secret\/env\//);
      expect(await privFileService.readJson<{ secret: string }>(privFile)).toEqual({ secret: "value" });

      const blobStorageApi = server.get((await import("@libs/util/srvkit")).BlobStorageApi);
      const publicProbe = Bun.file(joinPath(blobStorageApi.root, privFile.privatePath ?? ""));
      const privateProbe = Bun.file(joinPath(blobStorageApi.privateRoot, privFile.privatePath ?? ""));
      expect(await publicProbe.exists()).toBe(false);
      expect(await privateProbe.exists()).toBe(true);
    } finally {
      await cleanup();
    }
  });
});

describe("PrivFile Upload Failures", () => {
  const backup = { filename: "dump.db.gz", mimetype: "application/gzip", encoding: "7bit" };

  it("removes the row of an upload that fails instead of leaving it uploading", async () => {
    const { server, cleanup } = await makeTestServer();
    try {
      const privFileService = server.getService<srv.PrivFileService>("privFile");
      const before = await privFileService.privFileModel.countAny();
      const failing = new ReadableStream<Uint8Array>({
        pull(controller) {
          controller.error(new Error("connection reset"));
        },
      });

      await expect(privFileService.addPrivFileFromStream(failing, backup, "dbBackup", "x")).rejects.toThrow();
      expect(await privFileService.privFileModel.countAny()).toBe(before);
    } finally {
      await cleanup();
    }
  });

  it("creates no row when the storage cannot issue an upload URL", async () => {
    const { server, cleanup } = await makeTestServer();
    try {
      const privFileService = server.getService<srv.PrivFileService>("privFile");
      const before = await privFileService.privFileModel.countAny();

      await expect(privFileService.createUploadTarget(backup, "dbBackup", "x")).rejects.toThrow();
      expect(await privFileService.privFileModel.countAny()).toBe(before);
    } finally {
      await cleanup();
    }
  });

  it("sweeps an upload left unfinished for a day and keeps a fresh one", async () => {
    const { server, cleanup } = await makeTestServer();
    try {
      const privFileService = server.getService<srv.PrivFileService>("privFile");
      const stale = await privFileService.privFileModel.createPrivFile({
        alias: "stale",
        mimetype: "application/gzip",
        encoding: "7bit",
        status: "uploading",
        createdAt: dayjs().subtract(2, "day"),
      });
      const fresh = await privFileService.privFileModel.createPrivFile({
        alias: "fresh",
        mimetype: "application/gzip",
        encoding: "7bit",
        status: "uploading",
      });

      expect(await privFileService.removeStaleUploads()).toBe(1);
      expect(await privFileService.privFileModel.loadPrivFile(stale.id)).toBeNull();
      expect((await privFileService.privFileModel.loadPrivFile(fresh.id))?.alias).toBe("fresh");
    } finally {
      await cleanup();
    }
  });

  it("keeps the row of an object the storage failed to erase, and erases both once it can", async () => {
    const { server, cleanup } = await makeTestServer();
    try {
      const privFileService = server.getService<srv.PrivFileService>("privFile");
      const storage = privFileService.privStorageApi;
      const body = new Response("proof").body as ReadableStream<Uint8Array>;
      const privFile = await privFileService.addPrivFileFromStream(body, backup, "proof", "x");
      const privatePath = privFile.privatePath ?? "";
      const deletion = spyOn(storage, "deleteDataByPath").mockResolvedValueOnce(false);

      await expect(privFileService.erasePrivFile(privFile.id)).rejects.toThrow("privFile.error.eraseFailed");
      expect(await storage.getDataSize(privatePath)).toBe(5);
      expect(await privFileService.privFileModel.loadPrivFile(privFile.id)).not.toBeNull();

      await privFileService.erasePrivFile(privFile.id);
      expect(await storage.getDataSize(privatePath)).toBeNull();
      expect(await privFileService.privFileModel.loadPrivFile(privFile.id)).toBeNull();
      deletion.mockClear();
      await privFileService.erasePrivFile(privFile.id);
      expect(deletion).not.toHaveBeenCalled();
      deletion.mockRestore();
    } finally {
      await cleanup();
    }
  });

  it("leaves no row of an erased file, live or removed before, that says whose it was", async () => {
    const { server, cleanup } = await makeTestServer();
    try {
      const privFileService = server.getService<srv.PrivFileService>("privFile");
      const storage = privFileService.privStorageApi;
      const { PrivFile } = privFileService.privFileModel;
      const add = async () =>
        await privFileService.addPrivFileFromStream(
          new Response("proof").body as ReadableStream<Uint8Array>,
          backup,
          "proof",
          "x",
        );
      const [live, removed, other] = [await add(), await add(), await add()];
      const deletion = spyOn(storage, "deleteDataByPath").mockResolvedValueOnce(false);
      await privFileService.removePrivFile(removed.id);
      deletion.mockRestore();
      expect(await storage.getDataSize(removed.privatePath ?? "")).toBe(5);

      await privFileService.erasePrivFile(live.id);
      await privFileService.erasePrivFile(removed.id);
      expect((await PrivFile.find({}, null, { withRemoved: true })).map(({ id }) => id)).toEqual([other.id]);
      expect(await storage.getDataSize(live.privatePath ?? "")).toBeNull();
      expect(await storage.getDataSize(removed.privatePath ?? "")).toBeNull();
      expect(await storage.getDataSize(other.privatePath ?? "")).toBe(5);
    } finally {
      await cleanup();
    }
  });

  it("erases a whole group for good, removed rows included, and leaves the others alone", async () => {
    const { server, cleanup } = await makeTestServer();
    try {
      const privFileService = server.getService<srv.PrivFileService>("privFile");
      const storage = privFileService.privStorageApi;
      const { PrivFile } = privFileService.privFileModel;
      const add = async (group: string) =>
        await privFileService.addPrivFileFromStream(
          new Response("proof").body as ReadableStream<Uint8Array>,
          backup,
          "proof",
          group,
        );
      const [live, removed, stuck, other] = [await add("x"), await add("x"), await add("x"), await add("xy")];
      const deletion = spyOn(storage, "deleteDataByPath").mockResolvedValueOnce(false);
      await privFileService.removePrivFile(removed.id);
      expect(await storage.getDataSize(removed.privatePath ?? "")).toBe(5);
      deletion.mockRestore();
      const uploading = await privFileService.privFileModel.createPrivFile({
        alias: "uploading",
        mimetype: "image/png",
        encoding: "7bit",
        privatePath: "private/proof/x/uploading.png",
        purpose: "proof",
        group: "x",
        status: "uploading",
      });
      const original = storage.deleteDataByPath.bind(storage);
      const failing = spyOn(storage, "deleteDataByPath").mockImplementation(async (path) =>
        path === stuck.privatePath ? false : await original(path),
      );
      expect(await privFileService.eraseGroup("proof", "x")).toBe(2);
      failing.mockRestore();
      const idsLeft = async () => (await PrivFile.find({}, null, { withRemoved: true })).map(({ id }) => id).sort();
      expect(await idsLeft()).toEqual([stuck.id, other.id, uploading.id].sort());
      expect(await storage.getDataSize(live.privatePath ?? "")).toBeNull();
      expect(await storage.getDataSize(removed.privatePath ?? "")).toBeNull();

      await privFileService.privFileModel.finishUpload(uploading.id, "private/proof/x/uploading.png");
      expect(await privFileService.eraseGroup("proof", "x")).toBe(0);
      expect(await idsLeft()).toEqual([other.id]);
      expect(await storage.getDataSize(other.privatePath ?? "")).toBe(5);
    } finally {
      await cleanup();
    }
  });

  it("erases a group by its name, not by the folder its name shares with others", async () => {
    const { server, cleanup } = await makeTestServer();
    try {
      const privFileService = server.getService<srv.PrivFileService>("privFile");
      const { PrivFile } = privFileService.privFileModel;
      const add = async (purpose: string, group?: string) =>
        await privFileService.addPrivFileFromStream(
          new Response("proof").body as ReadableStream<Uint8Array>,
          backup,
          purpose,
          group,
        );
      const [contract, sales, ungrouped] = [
        await add("proof", "계약팀"),
        await add("proof", "영업팀"),
        await add("proof"),
      ];
      const [dotted, plain, otherPurpose] = [
        await add("proof", "a.b"),
        await add("proof", "ab"),
        await add("pro.of", "ab"),
      ];
      expect(dotted.privatePath?.split("/").slice(0, 3)).toEqual(plain.privatePath?.split("/").slice(0, 3));
      const idsLeft = async () => (await PrivFile.find({}, null, { withRemoved: true })).map(({ id }) => id).sort();

      for (const [purpose, group] of [
        ["proof", ""],
        ["", "ab"],
      ] as const)
        await expect(privFileService.eraseGroup(purpose, group)).rejects.toThrow("privFile.error.groupUnnamed");
      expect(await idsLeft()).toHaveLength(6);

      expect(await privFileService.eraseGroup("proof", "계약팀")).toBe(0);
      expect(await privFileService.eraseGroup("proof", "ab")).toBe(0);
      expect(await idsLeft()).toEqual([sales.id, ungrouped.id, dotted.id, otherPurpose.id].sort());
      for (const kept of [sales, ungrouped, dotted, otherPurpose])
        expect(await privFileService.readText(kept.id)).toBe("proof");
      expect(await privFileService.privStorageApi.getDataSize(contract.privatePath ?? "")).toBeNull();
      expect(await privFileService.eraseGroup("proof", "default")).toBe(0);
      expect(await idsLeft()).toEqual([sales.id, dotted.id, otherPurpose.id].sort());
    } finally {
      await cleanup();
    }
  });

  it("erases a file from before rows named their group only where no other name leaves its folder", async () => {
    const { server, cleanup } = await makeTestServer();
    try {
      const privFileService = server.getService<srv.PrivFileService>("privFile");
      const { PrivFile } = privFileService.privFileModel;
      const addOld = async (group: string) => {
        const body = new Response("proof").body as ReadableStream<Uint8Array>;
        const { id } = await privFileService.addPrivFileFromStream(body, backup, "proof", group);
        await PrivFile.updateOne({ id }, ({ unset }) => ({ purpose: unset(), group: unset() }));
        return id;
      };
      const userId = createDocumentId();
      const [ofUser, typed] = [await addOld(userId), await addOld("a.b")];
      const recent = await privFileService.addPrivFileFromStream(
        new Response("proof").body as ReadableStream<Uint8Array>,
        backup,
        "proof",
        "ab",
      );

      expect(await privFileService.eraseGroup("proof", userId)).toBe(0);
      expect(await PrivFile.find({ id: ofUser }, null, { withRemoved: true })).toHaveLength(0);
      const warned = spyOn(privFileService.logger, "warn").mockImplementation(() => undefined);
      expect(await privFileService.eraseGroup("proof", "ab")).toBe(1);
      expect(warned).toHaveBeenCalledTimes(1);
      warned.mockRestore();
      expect((await PrivFile.find({}, null, { withRemoved: true })).map(({ id }) => id)).toEqual([typed]);
      expect(await privFileService.readText(typed)).toBe("proof");
      expect(await privFileService.privFileModel.loadPrivFile(recent.id)).toBeNull();
    } finally {
      await cleanup();
    }
  });

  it("keeps a private path inside its purpose and group whatever the caller passes", () => {
    expect(PrivFileService.privatePathOf("abc", "../../etc/passwd", "../dbBackup", "a/b")).toBe(
      "private/dbBackup/ab/abc",
    );
    expect(PrivFileService.privatePathOf("abc", "backup.tar.gz", "", null)).toBe("private/default/default/abc.gz");
  });
});

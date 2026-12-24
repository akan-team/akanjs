import { afterEach, beforeEach, describe, expect, it, setDefaultTimeout } from "bun:test";
import { AppChart } from "./AppChart";
import { StandInCluster } from "./StandInCluster";

setDefaultTimeout(60_000);

const helm = Bun.which("helm");
const version = helm ? Bun.spawnSync([helm, "version", "--short"], { env: { KUBECONFIG: "/dev/null" } }).stdout : "";
//? helm 4 installs by server-side apply, and goes on client-side with a release helm 3 made.
const applies = /^v3\./.test(version.toString()) ? [undefined] : [true, false];
const chart = new AppChart(helm ?? "helm");
const keep = { "helm.sh/resource-policy": "keep" };
const cluster = { main: { database: { mode: "cluster", secretName: "db" } } };
const owned = { "meta.helm.sh/release-name": "app", "meta.helm.sh/release-namespace": "myapp-main" };

describe.skipIf(!helm && !process.env.CI).each(applies)(
  "a release of the infra/app chart, server-side %p",
  (serverSide) => {
    let standIn: StandInCluster;
    const claimIn = (namespace = "myapp-main") => standIn.find(namespace, "persistentvolumeclaims", "sqlite-data");
    const strategyOf = () => standIn.find("myapp-main", "deployments", "app-deployment")?.spec?.strategy;
    const forgetPolicy = () => {
      const claim = claimIn();
      if (!claim?.metadata.annotations) throw new Error("the release made no claim");
      const { "helm.sh/resource-policy": _, ...annotations } = claim.metadata.annotations;
      standIn.put("myapp-main", "persistentvolumeclaims", { ...claim, metadata: { ...claim.metadata, annotations } });
    };

    beforeEach(() => {
      standIn = new StandInCluster(helm ?? "helm", serverSide);
    });
    afterEach(() => standIn.stop());

    it("keeps the claim with the database and the uploads when its branch moves to cluster mode, and takes it back", async () => {
      await chart.release(standIn);
      expect(claimIn()?.metadata.annotations).toMatchObject({ ...owned, ...keep });
      const { spec } = claimIn() ?? {};

      await chart.release(standIn, { values: cluster });
      await chart.release(standIn, { values: cluster });
      expect(claimIn()?.spec).toEqual(spec);

      await chart.release(standIn);
      expect(claimIn()?.spec).toEqual(spec);
    });

    it("keeps the claim an earlier chart made without the annotation when the same upgrade moves to cluster mode", async () => {
      await chart.release(standIn);
      forgetPolicy();
      expect(claimIn()?.metadata.annotations).not.toHaveProperty("helm.sh/resource-policy");

      await chart.release(standIn, { values: { main: { ...cluster.main, app: { resources: { storage: "1Gi" } } } } });
      expect(claimIn()?.metadata.annotations).toMatchObject({ ...owned, ...keep });
      expect(claimIn()?.spec).toMatchObject({ resources: { requests: { storage: "5Gi" } } });
    });

    it("keeps the claim when the release is uninstalled, and a new release of the same name takes it back", async () => {
      await chart.release(standIn);
      await standIn.helm("uninstall", "app", "-n", "myapp-main");
      expect(standIn.find("myapp-main", "deployments", "app-deployment")).toBeUndefined();
      expect(claimIn()?.metadata.annotations).toMatchObject(keep);

      await chart.release(standIn);
      expect(claimIn()).toBeDefined();
    });

    it("does not make a claim again that the operator deleted after the move to cluster mode", async () => {
      await chart.release(standIn);
      await chart.release(standIn, { values: cluster });
      standIn.delete("myapp-main", "persistentvolumeclaims", "sqlite-data");

      await chart.release(standIn, { values: cluster });
      expect(claimIn()).toBeUndefined();
    });

    it("leaves a claim of the same name alone in cluster mode when another release or a person made it", async () => {
      standIn.put("myapp-main", "persistentvolumeclaims", {
        metadata: { name: "sqlite-data" },
        spec: { theirs: true },
      });
      await chart.release(standIn, { values: cluster });
      await chart.release(standIn, { values: cluster });
      expect(claimIn()?.metadata.annotations).toBeUndefined();
      expect(claimIn()?.spec).toEqual({ theirs: true });
    });

    it("replaces the rolling update the API server had filled in, both ways", async () => {
      const rolling = { type: "RollingUpdate", rollingUpdate: { maxSurge: "25%", maxUnavailable: "25%" } };
      await chart.release(standIn, { values: cluster });
      expect(strategyOf()).toEqual(rolling);
      await chart.release(standIn);
      //? The server-side apply leaves a field it did not set, so the first upgrade sets it and the second drops it.
      if (serverSide) {
        expect(strategyOf()).toEqual({ type: "RollingUpdate", rollingUpdate: { maxSurge: 0, maxUnavailable: "100%" } });
        await chart.release(standIn);
      }
      expect(strategyOf()).toEqual({ type: "Recreate" });
      await chart.release(standIn);
      expect(strategyOf()).toEqual({ type: "Recreate" });
      await chart.release(standIn, { values: cluster });
      expect(strategyOf()).toEqual(rolling);
    });

    it("refuses to move a release an earlier chart put under a wrong name, before anything is deleted", async () => {
      const values = { shop: { app: { resources: { requests: {}, limits: {}, storage: "1Gi" } } } };
      const release: Parameters<AppChart["release"]>[1] = { appName: "my-shop", values };
      await chart.release(standIn, release);
      const annotations = { "meta.helm.sh/release-name": "app", "meta.helm.sh/release-namespace": "my-shop-main" };
      standIn.put("my-shop-shop", "deployments", { metadata: { name: "app-deployment", annotations } });

      await expect(chart.release(standIn, release)).rejects.toThrow('runs in the namespace "my-shop-shop"');
      expect(standIn.find("my-shop-shop", "deployments", "app-deployment")).toBeDefined();
    });
  },
);

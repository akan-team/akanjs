import { describe, expect, it, setDefaultTimeout } from "bun:test";
import path from "node:path";
import { sessionTokenContract } from "akanjs/common";
import { ServerLimits } from "akanjs/server/routing/serverLimits";
import { AppChart, type RenderOptions } from "./AppChart";

//? One test renders the chart a dozen times, and a cold `helm` on a CI runner takes about half a second per render.
setDefaultTimeout(60_000);

const helm = Bun.which("helm");
const chart = new AppChart(helm ?? "helm");

const clusterValues = (storage?: { sharedClaim: string }) => ({
  main: { database: { mode: "cluster", secretName: "db" }, ...(storage ? { storage } : {}) },
});

const renderCases: { name: string; render: RenderOptions }[] = [
  ...[[], ...AppChart.valueFiles.map((file) => [file])].flatMap((valueFiles) =>
    AppChart.branches.map((branch) => ({
      name: `${valueFiles.map((file) => path.basename(file)).join(" ") || "_common-values.yaml"} ${branch}`,
      render: { branch, valueFiles },
    })),
  ),
  { name: "cluster main", render: { values: clusterValues() } },
];
const resources = { requests: { memory: "1G", cpu: "1" }, limits: { memory: "1G", cpu: "1" }, storage: "1Gi" };
const volumePermissions = (uid: number, gid: number) => ({
  name: "volume-permissions",
  command: ["sh", "-c", `find /data \\( ! -user ${uid} -o ! -group ${gid} \\) -exec chown -h ${uid}:${gid} {} +`],
  securityContext: {
    runAsUser: 0,
    runAsNonRoot: false,
    allowPrivilegeEscalation: false,
    capabilities: { drop: ["ALL"], add: ["CHOWN", "FOWNER", "DAC_READ_SEARCH"] },
  },
  volumeMounts: [{ name: "sqlite-data", mountPath: "/data" }],
});

describe.skipIf(!helm && !process.env.CI)("infra/app chart", () => {
  it("runs every branch as the bun user with no privilege escalation and no capabilities", () => {
    for (const { name, render } of renderCases) {
      const pod = AppChart.podSpec(chart.render(render));
      expect({ name, pod: pod.securityContext }).toEqual({
        name,
        pod: {
          runAsNonRoot: true,
          runAsUser: 1000,
          runAsGroup: 1000,
          fsGroup: 1000,
          fsGroupChangePolicy: "OnRootMismatch",
          seccompProfile: { type: "RuntimeDefault" },
        },
      });
      expect({ name, container: pod.containers[0]?.securityContext }).toEqual({
        name,
        container: { allowPrivilegeEscalation: false, capabilities: { drop: ["ALL"] } },
      });
    }
  });

  it("hands a single-mode claim to the pod's uid from a root init container with only the capabilities it needs", () => {
    for (const { name, render } of renderCases.filter(({ render }) => !render.values)) {
      const pod = AppChart.podSpec(chart.render(render));
      expect({ name, init: pod.initContainers }).toEqual({
        name,
        init: [{ ...volumePermissions(1000, 1000), image: pod.containers[0]?.image, imagePullPolicy: "Always" }],
      });
    }
    const pod = AppChart.podSpec(
      chart.render({ values: { podSecurityContext: { runAsUser: 1001, runAsGroup: 1002 } } }),
    );
    expect(pod.initContainers?.[0]?.command).toEqual(volumePermissions(1001, 1002).command);
  });

  it("runs no init container in cluster mode, on a shared claim, or with volumePermissions off", () => {
    for (const values of [
      clusterValues(),
      clusterValues({ sharedClaim: "uploads" }),
      { volumePermissions: { enabled: false } },
    ])
      expect(AppChart.podSpec(chart.render({ values }))).not.toHaveProperty("initContainers");
  });

  it("runs the pod as root again from a values file", () => {
    const pod = AppChart.podSpec(
      chart.render({
        values: {
          podSecurityContext: { runAsUser: 0, runAsGroup: 0, runAsNonRoot: false },
          securityContext: { capabilities: null },
          volumePermissions: { enabled: false },
        },
      }),
    );

    expect(pod.securityContext).toMatchObject({ runAsUser: 0, runAsGroup: 0, runAsNonRoot: false });
    expect(pod.containers[0]?.securityContext).toEqual({ allowPrivilegeEscalation: false });
    expect(pod).not.toHaveProperty("initContainers");
  });

  it("renders the hardened defaults when the values predate them, as `helm upgrade --reuse-values` does, or null them", () => {
    const copy = AppChart.copyWithoutDefaults();
    const fresh = chart.render();
    try {
      for (const chartRoot of [copy.root, AppChart.root])
        for (const values of [{}, { podSecurityContext: null, securityContext: null, ingress: null }]) {
          const rendered = chart.render({ chartRoot, values });
          expect(AppChart.podSpec(rendered)).toEqual(AppChart.podSpec(fresh));
          expect(AppChart.find(rendered, "Ingress").metadata).toEqual(AppChart.find(fresh, "Ingress").metadata);
        }
    } finally {
      copy.remove();
    }
  });

  it("caps an ingress body at the largest body the server accepts, and leaves CORS to the app", () => {
    const uploadMiB = ServerLimits.defaultUploadBodyBytes / 1024 / 1024;
    expect(Number.isInteger(uploadMiB)).toBe(true);
    expect(ServerLimits.defaultUploadBodyBytes).toBeGreaterThanOrEqual(ServerLimits.defaultRequestBodyBytes);

    for (const { name, render } of renderCases) {
      const annotations = AppChart.find(chart.render(render), "Ingress").metadata.annotations ?? {};
      expect({ name, bodySize: annotations["nginx.ingress.kubernetes.io/proxy-body-size"] }).toEqual({
        name,
        bodySize: `${uploadMiB}m`,
      });
      expect({ name, cors: Object.keys(annotations).filter((key) => key.includes("cors")) }).toEqual({
        name,
        cors: [],
      });
    }
  });

  it("brings back the unlimited body and the ingress CORS answer from a values file", () => {
    const { annotations = {} } = AppChart.find(
      chart.render({ values: { ingress: { proxyBodySize: "0", cors: { enabled: true } } } }),
      "Ingress",
    ).metadata;

    expect(annotations["nginx.ingress.kubernetes.io/proxy-body-size"]).toBe("0");
    expect(annotations["nginx.ingress.kubernetes.io/enable-cors"]).toBe("true");
    expect(annotations["nginx.ingress.kubernetes.io/cors-allow-headers"]).toContain("Authorization");
  });

  it("lets a native shell or another origin's page ask for body tokens and name a save through the ingress CORS answer", () => {
    const { annotations = {} } = AppChart.find(
      chart.render({ values: { ingress: { cors: { enabled: true } } } }),
      "Ingress",
    ).metadata;
    const allowed = (annotations["nginx.ingress.kubernetes.io/cors-allow-headers"] ?? "").toLowerCase().split(",");

    expect(allowed).toContain(sessionTokenContract.header);
    expect(allowed).toContain("idempotency-key");
  });

  it("marks the pod for scraping only with the Secret the scrape's token comes from", () => {
    const annotationsOf = (metrics?: Record<string, unknown>) =>
      AppChart.find(chart.render({ values: metrics ? { main: { metrics } } : undefined }), "Deployment").spec.template
        ?.metadata?.annotations;

    expect(annotationsOf()).toBeUndefined();
    expect(annotationsOf({ scrape: true, tokenSecret: "myapp-status" })).toEqual({
      "prometheus.io/scrape": "true",
      "prometheus.io/path": "/_akan/app/metrics",
      "prometheus.io/port": "8282",
    });
    for (const metrics of [{ scrape: true }, { scrape: true, tokenSecret: "" }, { scrape: true, tokenSecret: null }])
      expect(() => annotationsOf(metrics)).toThrow("metrics.scrape needs metrics.tokenSecret");
  });

  it("reads the server env's secrets from the Secret a branch names, ahead of the database's, and from none unnamed", () => {
    const envFromOf = (render: RenderOptions) => AppChart.podSpec(chart.render(render)).containers[0]?.envFrom;
    const app = { secretName: "app-env" };

    expect(envFromOf({})).toBeUndefined();
    expect(envFromOf({ values: { main: { app } } })).toEqual([{ secretRef: { name: "app-env" } }]);
    expect(envFromOf({ values: clusterValues() })).toEqual([{ secretRef: { name: "db" } }]);
    expect(envFromOf({ values: { main: { ...clusterValues().main, app } } })).toEqual([
      { secretRef: { name: "app-env" } },
      { secretRef: { name: "db" } },
    ]);
    expect(envFromOf({ branch: "develop", values: { main: { app } } })).toBeUndefined();

    const copy = AppChart.copyWithoutDefaults();
    try {
      expect(envFromOf({ chartRoot: copy.root })).toBeUndefined();
    } finally {
      copy.remove();
    }
  });

  it("puts the image cache on the uploads volume only when storage.imageCache asks for it", () => {
    const cacheDirOf = (values?: Record<string, unknown>) =>
      AppChart.podSpec(chart.render({ values })).containers[0]?.env?.find(({ name }) => name === "AKAN_IMAGE_CACHE_DIR")
        ?.value;
    const dir = "/workspace/local/image-cache";
    const cluster = clusterValues({ sharedClaim: "uploads" }).main;

    for (const { render } of renderCases)
      expect(AppChart.podSpec(chart.render(render)).containers[0]?.env?.map(({ name }) => name)).not.toContain(
        "AKAN_IMAGE_CACHE_DIR",
      );
    expect(cacheDirOf({ main: { storage: { imageCache: true } } })).toBe(dir);
    expect(cacheDirOf({ main: { ...cluster, storage: { sharedClaim: "uploads", imageCache: true } } })).toBe(dir);
    expect(() => cacheDirOf({ main: { ...clusterValues().main, storage: { imageCache: true } } })).toThrow(
      "storage.imageCache in cluster mode needs storage.sharedClaim",
    );
  });

  it("gives every branch of this repository's app the Secret its deploy writes before the release", () => {
    const akan = AppChart.valueFiles.filter((file) => path.basename(file) === "akan-values.yaml");
    expect(akan).toHaveLength(1);
    for (const branch of AppChart.branches)
      expect({
        branch,
        envFrom: AppChart.podSpec(chart.render({ branch, valueFiles: akan })).containers[0]?.envFrom,
      }).toEqual({
        branch,
        envFrom: [{ secretRef: { name: "app-env" } }],
      });
  });

  it("stops a single-mode pod before the next one starts, rolls a cluster, and takes another strategy from the values", () => {
    const strategyOf = (values?: Record<string, unknown>) =>
      AppChart.find(chart.render({ values }), "Deployment").spec.strategy;
    const strategy = { type: "RollingUpdate", rollingUpdate: { maxSurge: 1, maxUnavailable: 0 } };

    expect(strategyOf()).toEqual({ type: "Recreate" });
    expect(strategyOf(clusterValues())).toBeUndefined();
    expect(strategyOf({ main: { app: { strategy } } })).toEqual(strategy);
    expect(strategyOf({ main: { ...clusterValues().main, app: { strategy } } })).toEqual(strategy);
  });

  it("reads the branch behind an app name with hyphens in it", () => {
    for (const { appName, branch } of [
      { appName: "my-shop", branch: "main" },
      { appName: "shop-main", branch: "develop" },
      { appName: "myapp", branch: "feature-x" },
    ]) {
      const manifests = chart.render({ appName, branch, values: { "feature-x": { app: { resources } } } });
      const [container] = AppChart.podSpec(manifests).containers;
      expect(new Set(manifests.map(({ metadata }) => metadata.namespace))).toEqual(new Set([`${appName}-${branch}`]));
      expect(container.image).toBe(`registry.example/repo/${appName}:${branch}-live`);
      expect(container.env?.find(({ name }) => name === "AKAN_PUBLIC_ENV")?.value).toBe(branch);
    }
  });

  it("refuses a namespace whose branch has no block in the values", () => {
    expect(() => chart.render({ branch: "staging" })).toThrow('the values have no "staging" block');
    expect(() => chart.render({ appName: "my", namespace: "my-shop-main" })).toThrow('no "shop-main" block');
    expect(() => chart.render({ namespace: "default" })).toThrow('the namespace "default" names the branch ""');
  });

  it("still reads the second part of a namespace that is not named after the app", () => {
    const manifests = chart.render({ appName: "my-shop", namespace: "shop-main" });
    expect(new Set(manifests.map(({ metadata }) => metadata.namespace))).toEqual(new Set(["my-shop-main"]));
  });

  it("gives another ingress class the plain path, and ingress-nginx the one its releases have", () => {
    const values = { subRoutes: ["admin"], main: { domains: ["example.org"] } };
    const ingressOf = (ingress?: Record<string, unknown>) => {
      const { metadata, spec } = AppChart.find(chart.render({ values: { ...values, ingress } }), "Ingress");
      const paths = spec.rules?.flatMap(({ http }) => http.paths.map(({ path, pathType }) => `${pathType} ${path}`));
      return { className: spec.ingressClassName, paths, annotations: metadata.annotations ?? {} };
    };
    const rewrites = ["nginx.ingress.kubernetes.io/rewrite-target", "nginx.ingress.kubernetes.io/use-regex"];

    const nginx = ingressOf();
    expect(nginx.className).toBe("nginx");
    expect(nginx.paths).toEqual(Array(3).fill("ImplementationSpecific /()(.*)"));
    expect(nginx.annotations).toMatchObject({ [rewrites[0]]: "/$2$3", [rewrites[1]]: "true" });

    const traefik = ingressOf({ className: "traefik" });
    expect(traefik.className).toBe("traefik");
    expect(traefik.paths).toEqual(Array(3).fill("Prefix /"));
    expect(Object.keys(nginx.annotations).filter((name) => !(name in traefik.annotations))).toEqual(rewrites);
  });

  it("opens a host with its TLS name for the app, each basePath and each domain", () => {
    const { spec } = AppChart.find(
      chart.render({ values: { subRoutes: ["admin"], main: { domains: ["example.org"] } } }),
      "Ingress",
    );
    const hosts = ["myapp-main.example.com", "admin-main.example.com", "example.org"];
    expect(spec.rules?.map(({ host }) => host)).toEqual(hosts);
    expect(spec.tls?.flatMap((tls) => tls.hosts)).toEqual(hosts);
  });

  it("routes the Ingress's hosts through a Gateway the values name, beside the Ingress or in its place", () => {
    const hosts = { subRoutes: ["admin"], main: { domains: ["example.org"] } };
    const parentRefs = [{ name: "public", namespace: "gateway", sectionName: "https" }];
    const entriesOf = (values?: Record<string, unknown>) =>
      chart.render({ values: { ...hosts, ...values } }).filter(({ kind }) => /^(Ingress|HTTPRoute)$/.test(kind));

    expect(entriesOf().map(({ kind }) => kind)).toEqual(["Ingress"]);
    expect(entriesOf({ httpRoute: null }).map(({ kind }) => kind)).toEqual(["Ingress"]);
    const [ingress, route] = entriesOf({ httpRoute: { parentRefs } });
    expect(route?.spec as unknown).toEqual({
      parentRefs,
      hostnames: ingress?.spec.rules?.map(({ host }) => host),
      rules: [{ backendRefs: [{ name: "app-svc", port: 8282 }] }],
    });
    expect(route?.metadata.namespace).toBe("myapp-main");
    expect(entriesOf({ httpRoute: { parentRefs }, ingress: { enabled: false } }).map(({ kind }) => kind)).toEqual([
      "HTTPRoute",
    ]);
    expect(entriesOf({ ingress: { enabled: false } })).toEqual([]);
  });

  it("sends plain HTTP on to HTTPS where the values name the Gateway's listener for it", () => {
    const hosts = { subRoutes: ["admin"], main: { domains: ["example.org"] } };
    const listener = (sectionName: string) => [{ name: "public", namespace: "gateway", sectionName }];
    const httpRoute = { parentRefs: listener("https"), redirectRefs: listener("http") };
    const routes = chart.render({ values: { ...hosts, httpRoute } }).filter(({ kind }) => kind === "HTTPRoute");
    const [redirect, route] = ["app-redirect", "app-route"].map((name) =>
      routes.find(({ metadata }) => metadata.name === name),
    );

    expect(routes).toHaveLength(2);
    expect(route?.spec as unknown).toMatchObject({ parentRefs: httpRoute.parentRefs });
    expect(redirect?.spec as unknown).toEqual({
      parentRefs: httpRoute.redirectRefs,
      hostnames: (route?.spec as { hostnames?: string[] } | undefined)?.hostnames,
      rules: [{ filters: [{ type: "RequestRedirect", requestRedirect: { scheme: "https", statusCode: 301 } }] }],
    });
  });

  it("adds, replaces and drops ingress annotations from a values file", () => {
    const annotationsOf = (annotations?: Record<string, unknown>) =>
      AppChart.find(chart.render({ values: { ingress: { annotations } } }), "Ingress").metadata.annotations ?? {};
    const issuer = "cert-manager.io/cluster-issuer";
    const { [issuer]: _, ...others } = annotationsOf();

    expect(annotationsOf({ "example.com/a": 5, [issuer]: "letsencrypt-staging" })).toEqual({
      ...others,
      "example.com/a": "5",
      [issuer]: "letsencrypt-staging",
    });
    expect(annotationsOf({ [issuer]: "" })).toEqual(others);
  });

  it("asks for a node per pod in cluster mode without needing one, and for a disruption budget only when named", () => {
    const { main } = clusterValues();
    const budgets = (render: RenderOptions) =>
      chart.render(render).filter(({ kind }) => kind === "PodDisruptionBudget");
    const app = { disruptionBudget: { maxUnavailable: 1 } };

    const { podAntiAffinity } = AppChart.podSpec(chart.render({ values: { main } })).affinity ?? {};
    expect(Object.keys(podAntiAffinity ?? {})).toEqual(["preferredDuringSchedulingIgnoredDuringExecution"]);
    expect(AppChart.podSpec(chart.render())).not.toHaveProperty("affinity");
    expect(budgets({ values: { main } })).toEqual([]);
    expect(budgets({ values: { main: { app } } })).toEqual([]);
    expect(budgets({ values: { main: { ...main, app } } }).map(({ spec }) => spec as unknown)).toEqual([
      { maxUnavailable: 1, selector: { matchLabels: { app: "app" } } },
    ]);
  });

  it("gives the pod no service account token unless the values ask for it", () => {
    const tokenOf = (values?: Record<string, unknown>) =>
      AppChart.podSpec(chart.render({ values })).automountServiceAccountToken;

    expect(tokenOf()).toBe(false);
    expect(tokenOf({ automountServiceAccountToken: true })).toBe(true);
  });
});

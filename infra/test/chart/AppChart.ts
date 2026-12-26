import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { StandInCluster } from "./StandInCluster";

export interface Container {
  name: string;
  image: string;
  command?: string[];
  securityContext?: Record<string, unknown>;
  env?: { name: string; value?: string }[];
  envFrom?: { secretRef: { name: string } }[];
  volumeMounts?: { name: string; mountPath: string; subPath?: string }[];
}

export interface Manifest {
  kind: string;
  metadata: { name: string; namespace?: string; annotations?: Record<string, string> };
  spec: {
    strategy?: Record<string, unknown>;
    ingressClassName?: string;
    tls?: { hosts: string[]; secretName: string }[];
    rules?: { host: string; http: { paths: { path: string; pathType: string }[] } }[];
    parentRefs?: Record<string, unknown>[];
    hostnames?: string[];
    template?: {
      metadata?: { annotations?: Record<string, string> };
      spec: {
        automountServiceAccountToken?: boolean;
        affinity?: { podAntiAffinity: Record<string, unknown> };
        securityContext?: Record<string, unknown>;
        initContainers?: Container[];
        containers: Container[];
      };
    };
  };
}

export interface RenderOptions {
  appName?: string;
  branch?: string;
  namespace?: string;
  valueFiles?: string[];
  values?: Record<string, unknown>;
  chartRoot?: string;
}

export class AppChart {
  static readonly root = path.join(import.meta.dir, "../../app");
  static readonly valueFiles = fs
    .readdirSync(path.join(AppChart.root, "values"))
    .filter((file) => file.endsWith("-values.yaml") && !file.startsWith("_"))
    .map((file) => path.join(AppChart.root, "values", file));
  static readonly commonValues = path.join(AppChart.root, "values/_common-values.yaml");
  static readonly branches = ["debug", "develop", "main"] as const;

  readonly #helm: string;

  constructor(helm: string) {
    this.#helm = helm;
  }

  render(options: RenderOptions = {}): Manifest[] {
    const { args, remove } = AppChart.#releaseArgs(options);
    try {
      const result = Bun.spawnSync([this.#helm, "template", ...args], {
        env: { ...process.env, KUBECONFIG: "/dev/null" },
      });
      if (result.exitCode !== 0) throw new Error(`helm template failed: ${result.stderr.toString()}`);
      return [Bun.YAML.parse(result.stdout.toString()) as Manifest | null | (Manifest | null)[]]
        .flat()
        .filter((doc): doc is Manifest => doc !== null);
    } finally {
      remove();
    }
  }

  async release(cluster: StandInCluster, options: RenderOptions = {}): Promise<void> {
    const { args, remove } = AppChart.#releaseArgs(options);
    try {
      const apply = cluster.serverSide === undefined ? [] : [`--server-side=${cluster.serverSide}`];
      await cluster.helm("upgrade", "--install", "--disable-openapi-validation", ...apply, ...args);
    } finally {
      remove();
    }
  }

  static #releaseArgs({
    appName = "myapp",
    branch = "main",
    namespace = `${appName}-${branch}`,
    valueFiles = [],
    values,
    chartRoot = AppChart.root,
  }: RenderOptions): { args: string[]; remove: () => void } {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "akan-chart-"));
    const extra: string[] = [];
    if (values) {
      const file = path.join(dir, "values.yaml");
      fs.writeFileSync(file, JSON.stringify(values));
      extra.push(file);
    }
    return {
      args: [
        "app",
        chartRoot,
        "-n",
        namespace,
        ...[AppChart.commonValues, ...valueFiles, ...extra].flatMap((file) => ["-f", file]),
        "--set",
        `appName=${appName},image.registry=registry.example,repoName=repo,serveDomain=example.com`,
      ],
      remove: () => fs.rmSync(dir, { recursive: true, force: true }),
    };
  }

  //? `helm upgrade --reuse-values` renders with the last release's values in place of the chart's own values.yaml.
  static copyWithoutDefaults(): { root: string; remove: () => void } {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "akan-chart-copy-"));
    fs.cpSync(AppChart.root, root, { recursive: true });
    fs.rmSync(path.join(root, "values.yaml"));
    return { root, remove: () => fs.rmSync(root, { recursive: true, force: true }) };
  }

  static find(manifests: Manifest[], kind: string): Manifest {
    const manifest = manifests.find((doc) => doc.kind === kind);
    if (!manifest) throw new Error(`no ${kind} rendered`);
    return manifest;
  }

  static podSpec(manifests: Manifest[]) {
    const spec = AppChart.find(manifests, "Deployment").spec.template?.spec;
    if (!spec) throw new Error("the Deployment has no pod template");
    return spec;
  }
}

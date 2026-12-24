import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ProtobufSecret } from "./ProtobufSecret";
import { type OwnedFields, ServerSideApply } from "./ServerSideApply";

export interface LiveObject {
  apiVersion?: string;
  kind?: string;
  metadata: {
    name: string;
    namespace?: string;
    annotations?: Record<string, string>;
    labels?: Record<string, string>;
    resourceVersion?: string;
    managedFields?: { manager: string; operation: string; fieldsV1: OwnedFields }[];
  };
  spec?: Record<string, unknown>;
  data?: Record<string, string>;
  type?: string;
}

const apiGroups = {
  "": { secrets: "Secret", services: "Service", persistentvolumeclaims: "PersistentVolumeClaim" },
  apps: { deployments: "Deployment" },
  "networking.k8s.io": { ingresses: "Ingress" },
  policy: { poddisruptionbudgets: "PodDisruptionBudget" },
} as const;

//? helm's client takes `application/json` alone for a discovery answer, not the charset `Response.json` adds.
const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const typeOf = (resource: string): { apiVersion: string; kind: string } => {
  const [group, kinds] = Object.entries(apiGroups).find(([, kinds]) => resource in kinds) ?? [];
  if (group === undefined || !kinds) throw new Error(`the stand-in cluster knows no ${resource}`);
  return { apiVersion: group ? `${group}/v1` : "v1", kind: kinds[resource as keyof typeof kinds] };
};

const recreateRefusal =
  "spec.strategy.rollingUpdate: Forbidden: may not be specified when strategy `type` is 'Recreate'";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

//? A stand-in Kubernetes API server on loopback: enough of it for `helm upgrade` to install, change and remove a release.
export class StandInCluster {
  readonly #helm: string;
  readonly #home = fs.mkdtempSync(path.join(os.tmpdir(), "akan-stand-in-cluster-"));
  readonly #objects = new Map<string, LiveObject>();
  readonly #server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: (req) => this.#answer(req) });
  #version = 1;

  constructor(
    helm: string,
    readonly serverSide?: boolean,
  ) {
    this.#helm = helm;
  }

  find(namespace: string, resource: string, name: string): LiveObject | undefined {
    return this.#objects.get(`${namespace}/${resource}/${name}`);
  }

  put(namespace: string, resource: string, object: LiveObject): void {
    this.#objects.set(`${namespace}/${resource}/${object.metadata.name}`, {
      ...typeOf(resource),
      ...object,
      metadata: { ...object.metadata, resourceVersion: String(++this.#version) },
    });
  }

  delete(namespace: string, resource: string, name: string): void {
    this.#objects.delete(`${namespace}/${resource}/${name}`);
  }

  async helm(...args: string[]): Promise<void> {
    //? None of the machine's own settings reach helm: a KUBECONFIG or HELM_KUBE* variable there names a real cluster.
    const child = Bun.spawn(
      [this.#helm, ...args, "--kubeconfig", "/dev/null", "--kube-apiserver", this.#server.url.origin],
      { env: { PATH: process.env.PATH, HOME: this.#home, KUBECONFIG: "/dev/null" }, stdout: "ignore", stderr: "pipe" },
    );
    const [stderr, exitCode] = await Promise.all([new Response(child.stderr).text(), child.exited]);
    if (exitCode !== 0) throw new Error(`helm ${args[0]} failed: ${stderr}`);
  }

  async stop(): Promise<void> {
    await this.#server.stop(true);
    fs.rmSync(this.#home, { recursive: true, force: true });
  }

  async #answer(req: Request): Promise<Response> {
    const { pathname, searchParams } = new URL(req.url);
    const discovery = StandInCluster.#discover(pathname);
    if (discovery) return json(discovery);
    const [, namespace, resource, name] =
      /^\/(?:api|apis\/[^/]+)\/v1\/namespaces\/([^/]+)\/([^/]+)(?:\/([^/]+))?$/.exec(pathname) ?? [];
    if (!namespace || !resource) return StandInCluster.#status(404, "NotFound");
    if (req.method === "POST") {
      const created = await StandInCluster.#read(req);
      if (this.find(namespace, resource, created.metadata.name)) return StandInCluster.#status(409, "AlreadyExists");
      return this.#store(namespace, resource, created, 201);
    }
    if (!name) return json(this.#list(namespace, resource, searchParams.get("labelSelector")));
    const live = this.find(namespace, resource, name);
    if (req.headers.get("content-type") === ServerSideApply.contentType) {
      const manager = searchParams.get("fieldManager") ?? "";
      const applied = ServerSideApply.apply(live, await StandInCluster.#read(req), manager);
      return this.#store(namespace, resource, applied, live ? 200 : 201);
    }
    if (!live) return StandInCluster.#status(404, "NotFound");
    if (req.method === "DELETE") {
      this.delete(namespace, resource, name);
      return StandInCluster.#status(200, "");
    }
    if (req.method === "GET") return json(live);
    const change = await StandInCluster.#read(req);
    const next = req.method === "PUT" ? change : (StandInCluster.#merge(live, change) as LiveObject);
    return this.#store(namespace, resource, next, 200);
  }

  #store(namespace: string, resource: string, object: LiveObject, status: number): Response {
    const stored = StandInCluster.#defaulted(resource, object);
    const { type, rollingUpdate } = (stored.spec?.strategy ?? {}) as { type?: string; rollingUpdate?: unknown };
    if (type === "Recreate" && rollingUpdate) return StandInCluster.#status(422, "Invalid", recreateRefusal);
    this.put(namespace, resource, stored);
    return json(this.find(namespace, resource, stored.metadata.name), status);
  }

  #list(namespace: string, resource: string, labelSelector: string | null) {
    const labels = (labelSelector ?? "").split(",").filter(Boolean);
    return {
      apiVersion: "v1",
      kind: `${typeOf(resource).kind}List`,
      metadata: { resourceVersion: String(this.#version) },
      items: [...this.#objects.entries()]
        .filter(([key]) => key.startsWith(`${namespace}/${resource}/`))
        .map(([, object]) => object)
        .filter(({ metadata }) =>
          labels.every((label) => metadata.labels?.[label.split("=")[0]] === label.split("=")[1]),
        ),
    };
  }

  static #discover(pathname: string) {
    if (pathname === "/version") return { major: "1", minor: "30", gitVersion: "v1.30.0" };
    if (pathname === "/api") return { kind: "APIVersions", versions: ["v1"] };
    if (pathname === "/apis")
      return {
        kind: "APIGroupList",
        apiVersion: "v1",
        groups: Object.keys(apiGroups)
          .filter(Boolean)
          .map((name) => {
            const version = { groupVersion: `${name}/v1`, version: "v1" };
            return { name, versions: [version], preferredVersion: version };
          }),
      };
    const group = pathname === "/api/v1" ? "" : /^\/apis\/([^/]+)\/v1$/.exec(pathname)?.[1];
    if (group === undefined || !(group in apiGroups)) return null;
    return {
      kind: "APIResourceList",
      apiVersion: "v1",
      groupVersion: group ? `${group}/v1` : "v1",
      resources: Object.entries(apiGroups[group as keyof typeof apiGroups]).map(([name, kind]) => ({
        name,
        kind,
        singularName: "",
        namespaced: true,
        verbs: ["create", "delete", "get", "list", "patch", "update"],
      })),
    };
  }

  static async #read(req: Request): Promise<LiveObject> {
    if (req.headers.get("content-type") === ProtobufSecret.contentType) return ProtobufSecret.decode(await req.bytes());
    return (await req.json()) as LiveObject;
  }

  static #status(code: number, reason: string, message = reason): Response {
    const status = code < 300 ? "Success" : "Failure";
    return json({ kind: "Status", apiVersion: "v1", status, reason, message, code }, code);
  }

  static #defaulted(resource: string, object: LiveObject): LiveObject {
    if (resource !== "deployments") return object;
    const strategy = { type: "RollingUpdate", ...(object.spec?.strategy as Record<string, unknown> | undefined) };
    if (strategy.type !== "RollingUpdate") return object;
    const rollingUpdate = {
      maxSurge: "25%",
      maxUnavailable: "25%",
      ...(strategy as { rollingUpdate?: Record<string, unknown> }).rollingUpdate,
    };
    return { ...object, spec: { ...object.spec, strategy: { ...strategy, rollingUpdate } } };
  }

  //? A strategic merge patch: null removes a key, `$retainKeys` names the only ones left, a list merges by `name`.
  static #merge(live: unknown, patch: unknown): unknown {
    if (Array.isArray(live) && Array.isArray(patch) && patch.every((item) => isRecord(item) && "name" in item)) {
      const merged = [...(live as Record<string, unknown>[])];
      for (const item of patch as Record<string, unknown>[]) {
        const index = merged.findIndex(({ name }) => name === item.name);
        if (item.$patch === "delete") merged.splice(index, index < 0 ? 0 : 1);
        else if (index < 0) merged.push(item);
        else merged[index] = StandInCluster.#merge(merged[index], item) as Record<string, unknown>;
      }
      return merged;
    }
    if (!isRecord(patch)) return patch;
    const base = isRecord(live) ? live : {};
    const kept = patch.$retainKeys as string[] | undefined;
    const merged = kept ? Object.fromEntries(Object.entries(base).filter(([key]) => kept.includes(key))) : { ...base };
    for (const [key, value] of Object.entries(patch)) {
      if (key.startsWith("$")) continue;
      if (value === null) delete merged[key];
      else merged[key] = StandInCluster.#merge(merged[key], value);
    }
    return merged;
  }
}

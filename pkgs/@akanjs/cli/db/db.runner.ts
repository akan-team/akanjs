import path from "node:path";
import type { DatabaseMode } from "@akanjs/devkit/akanConfig";
import { type App, runner, type Workspace } from "@akanjs/devkit/commandDecorators";
import { ApplicationRunner } from "../application/application.runner";

export class DbRunner extends runner("db") {
  // Booted as a script (no listener, cron or init job), so nothing writes beside the import.
  async transferDatabase(app: App, direction: "export" | "import", dir: string) {
    const serverPath = `${app.cwdPath}/server.ts`;
    if (!(await app.exists("server.ts"))) throw new Error(`Server file not found: apps/${app.name}/server.ts`);
    const target = path.resolve(app.workspace.workspaceRoot, dir);
    const code = `
const { server } = await import(${JSON.stringify(serverPath)});
const { DatabaseAdaptorRole, DocumentTransfer } = await import("akanjs/service");
await server.start({ listen: false, web: false });
try {
  const transfer = new DocumentTransfer(server.get(DatabaseAdaptorRole));
  const reports = await transfer.${direction === "export" ? "exportTo" : "importFrom"}(${JSON.stringify(target)});
  for (const { table, rows } of reports) console.info(\`${direction === "export" ? "exported" : "imported"} \${table}: \${rows} rows\`);
} finally {
  await server.stop();
}
`;
    await ApplicationRunner.spawnFromRoot(app, "script", ["-e", code]);
  }
  // multiple keeps its data in the SQLite file single uses, so only Redis joins it; cluster adds Postgres.
  #getLocalDatabaseServices(mode: DatabaseMode): string[] {
    if (mode === "single") return [];
    if (mode === "multiple") return ["redis"];
    return ["redis", "postgres"];
  }
  // docker-compose.yaml is written once and left to the developer, so an older one may lack a service.
  async #assertComposeHas(workspace: Workspace, services: string[]) {
    const compose = Bun.YAML.parse(await Bun.file(`${workspace.workspaceRoot}/local/docker-compose.yaml`).text()) as {
      services?: Record<string, unknown>;
    } | null;
    const missing = services.filter((service) => !compose?.services?.[service]);
    if (missing.length)
      throw new Error(
        `local/docker-compose.yaml declares no ${missing.join(" or ")} service. Add it, or move the file aside so the next akan dbup writes the current template.`,
      );
  }
  async #isLocalDatabaseUp(workspace: Workspace, mode: DatabaseMode) {
    const requiredServices = this.#getLocalDatabaseServices(mode);
    if (!requiredServices.length) return true;
    const output = await workspace.spawn("docker", ["compose", "ps", "--services", "--status", "running"], {
      cwd: `${workspace.workspaceRoot}/local`,
    });
    const runningServices = new Set(output.split(/\s+/).filter(Boolean));
    return requiredServices.every((service) => runningServices.has(service));
  }
  async dbup(workspace: Workspace, mode: DatabaseMode = "multiple"): Promise<boolean> {
    if (mode === "single") return true;
    const services = this.#getLocalDatabaseServices(mode);
    await workspace.applyTemplate({
      basePath: "local",
      template: "localDev",
      dict: { repoName: workspace.repoName },
      overwrite: false,
    });
    await this.#assertComposeHas(workspace, services);
    try {
      const wasAlreadyUp = await this.#isLocalDatabaseUp(workspace, mode);
      if (!wasAlreadyUp)
        await workspace.spawn(`docker`, ["compose", "up", "-d", ...services], {
          cwd: `${workspace.workspaceRoot}/local`,
        });
      return wasAlreadyUp;
    } catch (error) {
      const detail =
        error instanceof Error
          ? error.message
          : typeof error === "string"
            ? error
            : JSON.stringify(error) || "Unknown error";
      throw new Error(
        [
          "Docker daemon may not be running. Please install Docker or start the Docker daemon and try again.",
          `Original error:\n${detail}`,
        ].join("\n\n"),
      );
    }
  }
  async dbdown(workspace: Workspace) {
    await workspace.spawn(`docker`, ["compose", "down"], { cwd: `${workspace.workspaceRoot}/local` });
  }
}

export interface WorkflowDagNode<T = unknown> {
  id: string;
  dependsOn?: string[];
  run: (results: ReadonlyMap<string, T>, signal: AbortSignal) => Promise<T>;
}

export interface WorkflowDagResult<T = unknown> {
  status: "completed" | "failed" | "aborted";
  results: Map<string, T>;
  errors: Map<string, string>;
  order: string[];
}

export interface WorkflowDagOptions {
  concurrency?: number;
  signal?: AbortSignal;
  onEvent?: (event: { type: "start" | "done" | "error"; nodeId: string; wave: number; error?: string }) => void;
}

export class WorkflowDag {
  static validate<T>(nodes: WorkflowDagNode<T>[]): void {
    const ids = new Set<string>();
    for (const node of nodes) {
      if (ids.has(node.id)) throw new Error(`Duplicate workflow node "${node.id}".`);
      ids.add(node.id);
    }
    const byId = new Map(nodes.map((n) => [n.id, n]));
    for (const node of nodes) {
      for (const dep of node.dependsOn ?? []) {
        if (!byId.has(dep)) throw new Error(`Node "${node.id}" depends on unknown node "${dep}".`);
      }
    }
    const visiting = new Set<string>();
    const visited = new Set<string>();
    const dfs = (id: string) => {
      if (visited.has(id)) return;
      if (visiting.has(id)) throw new Error(`Cycle detected in workflow DAG at "${id}".`);
      visiting.add(id);
      for (const dep of byId.get(id)?.dependsOn ?? []) dfs(dep);
      visiting.delete(id);
      visited.add(id);
    };
    for (const node of nodes) dfs(node.id);
  }

  static async run<T>(nodes: WorkflowDagNode<T>[], options: WorkflowDagOptions = {}): Promise<WorkflowDagResult<T>> {
    WorkflowDag.validate(nodes);
    const concurrency = Math.max(1, options.concurrency ?? 4);
    const controller = new AbortController();
    const signal = options.signal ? AbortSignal.any([options.signal, controller.signal]) : controller.signal;
    const results = new Map<string, T>();
    const errors = new Map<string, string>();
    const order: string[] = [];
    const remaining = new Map(nodes.map((n) => [n.id, n]));
    let wave = 0;

    while (remaining.size > 0) {
      if (signal.aborted) return { status: "aborted", results, errors, order };
      const ready = [...remaining.values()].filter((n) => (n.dependsOn ?? []).every((dep) => results.has(dep)));
      if (!ready.length) return { status: "failed", results, errors, order };
      wave += 1;
      for (let i = 0; i < ready.length; i += concurrency) {
        if (errors.size > 0) return { status: "failed", results, errors, order };
        const batch = ready.slice(i, i + concurrency);
        await Promise.all(
          batch.map(async (node) => {
            remaining.delete(node.id);
            options.onEvent?.({ type: "start", nodeId: node.id, wave });
            try {
              const value = await node.run(results, signal);
              results.set(node.id, value);
              order.push(node.id);
              options.onEvent?.({ type: "done", nodeId: node.id, wave });
            } catch (error) {
              const msg = error instanceof Error ? error.message : String(error);
              errors.set(node.id, msg);
              controller.abort();
              options.onEvent?.({ type: "error", nodeId: node.id, wave, error: msg });
            }
          }),
        );
      }
      if (errors.size > 0) return { status: "failed", results, errors, order };
    }
    return { status: "completed", results, errors, order };
  }
}

import { AsyncLocalStorage } from "node:async_hooks";
import { AkanError, LIBS_REMOVE_HOOK } from "akanjs/base";
import { Logger } from "akanjs/common";
import { type CascadeWithPath, type ConstantModel, ConstantRegistry } from "akanjs/constant";
import {
  type Doc,
  type DocumentQuery,
  documentQueryHelper,
  type DocumentSchema,
  type Mdl,
  NoDocumentError,
} from "akanjs/document";
import type { DatabaseAdaptor, DatabaseService, Service, ServiceCls } from "akanjs/service";
import { missedById } from "./modelFacade";
import { RemovalFailures } from "./removalFailures";

/** A relation the removed document owns: the ids it holds name documents to remove. */
interface RefEdge {
  readonly key: string;
  readonly refName: string;
}

/** A model that declared itself removable with this one: its rows name the removed document as their owner. */
interface WithEdge {
  readonly refName: string;
  readonly key: string;
  readonly typeKey: string | null;
}

interface CascadeModule {
  readonly constant: ConstantModel;
  readonly schema: DocumentSchema;
  readonly srvRef: ServiceCls;
}

interface CascadePlan {
  readonly refEdges: RefEdge[];
  readonly withEdges: WithEdge[];
}

interface CascadeContext {
  readonly seen: Set<string>;
  /** Removed rows below which a repeat has looked. */
  readonly walked: Set<string>;
  readonly depth: number;
}

interface CascadeStep {
  readonly seen: Set<string>;
  readonly failures: RemovalFailures;
}

const maxDepth = 16;
const drainSize = 200;
const keyOf = (refName: string, id: string) => `${refName}:${id}`;

export class CascadeRunner {
  readonly #modules = new Map<string, CascadeModule>();
  readonly #plans = new Map<string, CascadePlan>();
  readonly #anyEdges: WithEdge[] = [];
  readonly #bulk = new Set<string>();
  readonly #context = new AsyncLocalStorage<CascadeContext>();
  readonly #running = new Set<string>();
  readonly #logger = new Logger("Cascade");
  #getService: ((refName: string) => DatabaseService & Service) | null = null;

  register(constant: ConstantModel, schema: DocumentSchema, srvRef: ServiceCls) {
    this.#modules.set(constant.refName, { constant, schema, srvRef });
  }

  // Only once every service is live: a boot-time `_postRemove` or `listenPost("remove")` also rules out bulk removal.
  seal(getService: (refName: string) => DatabaseService & Service) {
    this.#getService = getService;
    for (const [refName, mod] of this.#modules) {
      this.#plans.set(refName, { refEdges: this.#collectRefEdges(refName, mod), withEdges: [] });
    }
    for (const [refName, mod] of this.#modules) this.#collectWithEdges(refName, mod);
    for (const [refName, mod] of this.#modules) {
      if (!this.#hasRemoveSideEffect(refName, mod)) this.#bulk.add(refName);
    }
    this.#report();
  }

  /** What `seal` would refuse, read before any service is live. */
  unmountedTargets(): { refName: string; reason: string }[] {
    return [...this.#modules].flatMap(([refName, { constant }]) => {
      const { removeRef, removeWith } = constant.full.cascade;
      const removed = [...removeRef].map(([key, modelRef]) => {
        const target = ConstantRegistry.getRefName(modelRef);
        return { refName, target, reason: CascadeRunner.#unmountedRef(refName, key, target) };
      });
      const owners = [...removeWith]
        .filter(([, path]) => !path.anyOwner && !path.typeValues.length)
        .map(([key, path]) => {
          const target = CascadeRunner.#ownerOf(path);
          return { refName, target, reason: CascadeRunner.#unmountedOwner(refName, key, target) };
        });
      return [...removed, ...owners].filter(({ target }) => !this.#modules.has(target));
    });
  }

  static #unmountedRef(refName: string, key: string, target: string) {
    return `Cascade field "${refName}.${key}" removes "${target}", which this app does not mount`;
  }

  static #unmountedOwner(refName: string, key: string, owner: string) {
    return `Cascade field "${refName}.${key}" is owned by "${owner}", which this app does not mount`;
  }

  static #ownerOf(path: CascadeWithPath) {
    return path.refName ?? ConstantRegistry.getRefName(path.modelRef as never);
  }

  /**
   * Removes a document and what it owns. Of one removed before, it removes what is left below it, runs none of its
   * hooks again and ends in the error any other repeat ends in: what a caller does after a removal is done once.
   */
  async remove(refName: string, service: DatabaseService, id: string): Promise<Doc> {
    const key = keyOf(refName, id);
    // What the running cascade is removing was listed as live a moment ago.
    if (this.#owns(refName) && !this.#context.getStore()?.seen.has(key)) {
      const removed = await CascadeRunner.#findRemoved(service, id);
      if (removed) {
        if (!this.#running.has(key))
          await this.#hold([key], async () => await this.#run(refName, [removed], { isRepeat: true }));
        throw missedById(refName, id);
      }
    }
    return await this.#hold([key], async () => {
      await service.__libsPreRemove(id);
      const doc = (await service.__databaseModel.__remove(id)) as Doc;
      const failures = new RemovalFailures(this.#logger, CascadeRunner.#isInTransaction(service));
      let removed = doc;
      await failures.attempt(key, async () => {
        removed = await service.__libsPostRemove(doc);
      });
      await failures.attempt(`what ${key} owns`, async () => await this.run(refName, removed));
      failures.throwFirst();
      return removed;
    });
  }

  /**
   * Removes each of `ids` and what it owns, or nothing: the rows go together, after `_preRemove` ran for all of them,
   * and `_postRemove` and the cascades run before the commit. One that is missing or already removed refuses them all.
   */
  async removeEach(refName: string, service: DatabaseService & Service, ids: string[]): Promise<Doc[]> {
    const distinct = [...new Set(ids)];
    if (!distinct.length) return [];
    const remove = async () => {
      for (const id of distinct) await service.__libsPreRemove(id);
      const removed: Doc[] = [];
      for (const doc of (await service.__databaseModel.__removeByIds(distinct)) as Doc[])
        removed.push(await service.__libsPostRemove(doc));
      for (let start = 0; start < removed.length; start += drainSize)
        await this.#run(refName, removed.slice(start, start + drainSize));
      return removed;
    };
    return await this.#hold(
      distinct.map((id) => keyOf(refName, id)),
      async () => await service.transaction(remove),
    );
  }

  // Another call of this process must not repeat a cascade that is still at work.
  async #hold<T>(keys: string[], work: () => Promise<T>): Promise<T> {
    const taken = keys.filter((key) => !this.#running.has(key));
    for (const key of taken) this.#running.add(key);
    try {
      return await work();
    } finally {
      for (const key of taken) this.#running.delete(key);
    }
  }

  static #modelOf(service: DatabaseService) {
    return (service.__databaseModel as { __model: Mdl<Doc, Doc> }).__model;
  }

  static async #findRemoved(service: DatabaseService, id: string) {
    const model = CascadeRunner.#modelOf(service);
    const removed = documentQueryHelper.all({ id }, documentQueryHelper.exists("removedAt"));
    return (await model.findOne(removed, undefined, { withRemoved: true })) as Record<string, unknown> | null;
  }

  static #isInTransaction(service: object) {
    return !!(service as { __database?: DatabaseAdaptor }).__database?.transactionKey?.();
  }

  #owns(refName: string) {
    const plan = this.#plans.get(refName);
    return !!plan && !!(plan.refEdges.length || plan.withEdges.length || this.#anyEdges.length);
  }

  async run(refName: string, doc: Record<string, unknown>) {
    await this.#run(refName, [doc]);
  }

  /** `docs` are documents just removed, or in a repeat a page of ones that are gone already. */
  async #run(refName: string, docs: Record<string, unknown>[], { isRepeat = false }: { isRepeat?: boolean } = {}) {
    const plan = this.#plans.get(refName);
    if (!plan || !this.#owns(refName)) return;
    const parent = this.#context.getStore();
    const seen = parent?.seen ?? new Set<string>();
    const walked = parent?.walked ?? new Set<string>();
    const depth = (parent?.depth ?? 0) + 1;
    const ids = docs.flatMap(({ id }) => (typeof id === "string" ? [id] : []));
    for (const id of ids) {
      seen.add(keyOf(refName, id));
      if (isRepeat) walked.add(keyOf(refName, id));
    }
    if (depth > maxDepth) {
      this.#logger.error(`Cascade from ${refName} exceeded depth ${maxDepth} and was abandoned`);
      return;
    }
    const failures = new RemovalFailures(this.#logger, CascadeRunner.#isInTransaction(this.#service(refName)));
    const owner = CascadeRunner.#named(refName, ids);
    await this.#context.run({ seen, walked, depth }, async () => {
      for (const edge of plan.refEdges)
        await failures.attempt(`"${edge.key}" of ${owner}`, async () => {
          const targets = CascadeRunner.#targetsOf(edge, docs);
          await this.#removeRef(edge, targets, { seen, failures });
          if (!isRepeat) return;
          for (let start = 0; start < targets.length; start += drainSize) {
            const query = { id: documentQueryHelper.oneOf(targets.slice(start, start + drainSize)) };
            await this.#finishRemoved(edge.refName, query, { walked, failures });
          }
        });
      if (!ids.length) return;
      for (const edge of [...plan.withEdges, ...this.#anyEdges])
        await failures.attempt(`"${edge.refName}" of ${owner}`, async () => {
          const key = ids.length > 1 ? documentQueryHelper.oneOf(ids) : ids[0];
          const query = edge.typeKey ? { [edge.key]: key, [edge.typeKey]: refName } : { [edge.key]: key };
          await this.#removeWith(edge, query, { seen, failures });
          if (isRepeat) await this.#finishRemoved(edge.refName, query, { walked, failures });
        });
    });
    failures.throwFirst();
  }

  static #named(refName: string, ids: string[]) {
    const [first = "", ...others] = ids;
    return `${keyOf(refName, first)}${others.length ? ` and ${others.length} more` : ""}`;
  }

  static #targetsOf(edge: RefEdge, docs: Record<string, unknown>[]) {
    return [...new Set(docs.flatMap((doc) => doc[edge.key]))].filter((item) => typeof item === "string");
  }

  async #removeRef(edge: RefEdge, targets: string[], { seen, failures }: CascadeStep) {
    const ids = targets.filter((id) => !seen.has(keyOf(edge.refName, id)));
    if (!ids.length) return;
    const service = this.#service(edge.refName);
    if (this.#bulk.has(edge.refName)) {
      const removeChunks = async () => {
        for (let start = 0; start < ids.length; start += drainSize)
          await service.__removeMany({ id: documentQueryHelper.oneOf(ids.slice(start, start + drainSize)) });
      };
      // One transaction keeps the chunks all-or-none; an open one is joined.
      if (ids.length > drainSize) await service.transaction(removeChunks);
      else await removeChunks();
      return;
    }
    // Two owners can hold one deduped File: a target an earlier, separate cascade removed has no live row to remove.
    // Chunked: on SQLite `oneOf` binds one parameter per id, and a build may refuse a statement past 32,766 of them.
    const live = new Set<string>();
    for (let start = 0; start < ids.length; start += drainSize) {
      const chunk = ids.slice(start, start + drainSize);
      for (const id of await service.__listIds({ id: documentQueryHelper.oneOf(chunk) })) live.add(id);
    }
    // Through the target's service, never its model: only that path runs the `_postRemove` side effects.
    for (const id of ids) {
      if (!live.has(id)) continue;
      const key = keyOf(edge.refName, id);
      // Mark on removal, not up front: a repeat finds no live row, and a nested drain passes over a marked one.
      if (seen.has(key)) continue;
      seen.add(key);
      await failures.attempt(key, () => CascadeRunner.#removeLive(service, edge.refName, id));
    }
  }

  // Another request can remove a target between the listing and here; the rest of the cascade still has to run.
  static async #removeLive(service: DatabaseService & Service, refName: string, id: string) {
    try {
      await service.__remove(id);
    } catch (error) {
      if (!(error instanceof NoDocumentError) || error.lookup?.refName !== refName || error.lookup.id !== id)
        throw error;
    }
  }

  async #removeWith(edge: WithEdge, query: DocumentQuery, { seen, failures }: CascadeStep) {
    const service = this.#service(edge.refName);
    if (this.#bulk.has(edge.refName)) {
      await service.__removeMany(query);
      return;
    }
    // Removed rows leave the query, and one that would not go is passed over; a page of visited rows alone, not a full
    // one, is the last.
    let passed = 0;
    for (;;) {
      const ids = await service.__listIds(query, { limit: drainSize, skip: passed });
      const fresh = ids.filter((id) => !seen.has(keyOf(edge.refName, id)));
      if (!fresh.length && ids.length < drainSize) return;
      passed += ids.length - fresh.length;
      for (const id of fresh) {
        const key = keyOf(edge.refName, id);
        if (seen.has(key)) continue;
        seen.add(key);
        await failures.attempt(key, () => CascadeRunner.#removeLive(service, edge.refName, id));
      }
    }
  }

  /** An earlier cascade may have stopped below a row it had already removed, so what those rows own is removed too. */
  async #finishRemoved(
    refName: string,
    query: DocumentQuery,
    { walked, failures }: Pick<CascadeContext, "walked"> & Pick<CascadeStep, "failures">,
  ) {
    if (!this.#owns(refName)) return;
    const model = CascadeRunner.#modelOf(this.#service(refName));
    const removed = documentQueryHelper.all(query, documentQueryHelper.exists("removedAt"));
    for (let after = ""; ;) {
      const docs = (await model
        .find(documentQueryHelper.all(removed, { id: documentQueryHelper.gt(after) }), undefined, { withRemoved: true })
        .sort({ id: 1 })
        .limit(drainSize)) as (Record<string, unknown> & { id: string })[];
      const isLeft = (key: string) => !walked.has(key) && !this.#running.has(key);
      const left = docs.filter(({ id }) => isLeft(keyOf(refName, id)));
      const ids = left.map(({ id }) => id);
      //? No index leads with the owner of a removed row, so each such look reads past the removed rows of all others: one
      //? for the page, never one for each owner in it.
      if (left.length)
        await failures.attempt(`what ${CascadeRunner.#named(refName, ids)} own`, () =>
          this.#hold(
            ids.map((id) => keyOf(refName, id)),
            async () => await this.#run(refName, left, { isRepeat: true }),
          ),
        );
      if (docs.length < drainSize) return;
      after = docs.at(-1)?.id ?? after;
    }
  }

  #collectRefEdges(refName: string, mod: CascadeModule) {
    return [...mod.constant.full.cascade.removeRef].map(([key, modelRef]) => {
      const target = ConstantRegistry.getRefName(modelRef);
      if (!this.#modules.has(target))
        throw new AkanError("invalidCascade", CascadeRunner.#unmountedRef(refName, key, target));
      return { key, refName: target };
    });
  }

  #collectWithEdges(childRef: string, mod: CascadeModule) {
    for (const [key, path] of mod.constant.full.cascade.removeWith) {
      if (path.anyOwner) {
        this.#anyEdges.push({ refName: childRef, key, typeKey: path.typeKey });
        continue;
      }
      for (const owner of this.#resolveOwners(childRef, key, path)) {
        this.#plans.get(owner)?.withEdges.push({ refName: childRef, key, typeKey: path.typeKey });
      }
    }
  }

  #resolveOwners(childRef: string, key: string, path: CascadeWithPath) {
    if (path.typeValues.length) {
      // A polymorphic owner list spans optional modules, so an unmounted owner is a mount choice (warn), not a typo.
      const mounted = path.typeValues.filter((owner) => this.#modules.has(owner));
      for (const owner of path.typeValues) {
        if (mounted.includes(owner)) continue;
        this.#logger.warn(`Cascade field "${childRef}.${key}" names owner "${owner}", which this app does not mount`);
      }
      return mounted;
    }
    const owner = CascadeRunner.#ownerOf(path);
    if (!this.#modules.has(owner))
      throw new AkanError("invalidCascade", CascadeRunner.#unmountedOwner(childRef, key, owner));
    return [owner];
  }

  // Must cover everything a bulk `removeMany` skips: with none of it present, both paths leave the same rows behind.
  #hasRemoveSideEffect(refName: string, mod: CascadeModule) {
    // A wildcard child may name any model as its owner, so any query-level removal would skip its children.
    if (this.#anyEdges.length) return true;
    if (mod.schema.preHooks.get("remove")?.length || mod.schema.postHooks.get("remove")?.length) return true;
    if ((mod.srvRef as { [LIBS_REMOVE_HOOK]?: boolean })[LIBS_REMOVE_HOOK]) return true;
    const proto = mod.srvRef.prototype as { _preRemove?: unknown; _postRemove?: unknown };
    if (typeof proto._preRemove === "function" || typeof proto._postRemove === "function") return true;
    const plan = this.#plans.get(refName);
    return !!plan?.refEdges.length || !!plan?.withEdges.length;
  }

  #report() {
    const lines: string[] = [];
    for (const [refName, plan] of this.#plans) {
      for (const edge of plan.refEdges) {
        lines.push(`${refName}.${edge.key} removeRef ${edge.refName} (${this.#strategy(edge.refName)})`);
      }
      for (const edge of plan.withEdges) {
        const path = edge.typeKey ? `${edge.key}+${edge.typeKey}` : edge.key;
        lines.push(`${refName} removeWith ${edge.refName}.${path} (${this.#strategy(edge.refName)})`);
      }
    }
    for (const edge of this.#anyEdges) {
      lines.push(`<any> removeWith ${edge.refName}.${edge.key}+${edge.typeKey} (${this.#strategy(edge.refName)})`);
    }
    if (!lines.length) return;
    const bulk = lines.filter((line) => line.endsWith("(bulk)")).length;
    this.#logger.verbose(`${lines.length} cascade edge(s), ${bulk} in one query`);
    for (const line of lines) this.#logger.verbose(line);
    if (!this.#anyEdges.length) return;
    const wildcards = this.#anyEdges.map((edge) => `${edge.refName}.${edge.key}`).join(", ");
    this.#logger.verbose(
      `${this.#anyEdges.length} wildcard removeWith edge(s) (${wildcards}): every removal probes them, ` +
        `and no cascade removes in one query`,
    );
  }

  #strategy(refName: string) {
    return this.#bulk.has(refName) ? "bulk" : "per document";
  }

  #service(refName: string) {
    if (!this.#getService) throw new AkanError("notInitialized", `Cascade ran before the plan was sealed: ${refName}`);
    return this.#getService(refName);
  }
}

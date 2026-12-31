import { capitalize, modelNames } from "akanjs/common";
import type { QueryOf } from "akanjs/constant";
import type {
  DatabaseModel,
  DataInputOf,
  Doc,
  DocumentBatchOptions,
  DocumentPurgeOptions,
  DocumentTouchOptions,
  DocumentUpdateInput,
} from "akanjs/document";
import {
  type DatabaseService,
  type Service,
  type ServiceCls,
  ServiceModel,
  type ServiceUpdateOption,
} from "akanjs/service";
import { UntouchedData } from "../../service/untouchedData";
import type { CascadeRunner } from "./CascadeRunner";
import { DatabaseResolver } from "./database.resolver";

export class ServiceResolver {
  static #getDefaultDbServiceMethods(refName: string, className: string, cascade: CascadeRunner) {
    //* the _pre*/_post* defaults stay out: assigning them onto the prototype would replace the service's own hooks
    const { _preCreate, _postCreate, _preUpdate, _postUpdate, _preRemove, _postRemove, ...methods } =
      ServiceModel.getDefaultDbServiceMethods(className);
    return {
      ...methods,
      async __create(this: DatabaseService, data: DataInputOf) {
        const input = await this.__libsPreCreate(data);
        const doc = await this.__databaseModel.__create(input);
        return await this.__libsPostCreate(doc);
      },
      async __createMany(this: DatabaseService, data: DataInputOf[]) {
        if (!data.length) return [];
        const inputs: DataInputOf[] = [];
        for (const row of data) inputs.push(await this.__libsPreCreate(row));
        const created: Doc[] = [];
        for (const doc of await this.__databaseModel.__createMany(inputs))
          created.push(await this.__libsPostCreate(doc));
        return created;
      },
      async __update(this: DatabaseService, id: string, data: DataInputOf, { untouched }: ServiceUpdateOption = {}) {
        const untouchedData = new UntouchedData(data, untouched);
        const input = await this.__libsPreUpdate(id, data);
        const doc = await this.__databaseModel.__update(id, untouchedData.leaveOutOf(input));
        return await this.__libsPostUpdate(doc);
      },
      async __remove(this: DatabaseService, id: string): Promise<Doc> {
        return await cascade.remove(refName, this, id);
      },
      async __removeByIds(this: DatabaseService & Service, ids: string[]): Promise<Doc[]> {
        return await cascade.removeEach(refName, this, ids);
      },
      async __removeMany(this: DatabaseService, query: QueryOf<any>, ...options: [DocumentBatchOptions?]) {
        return await this.__databaseModel.__removeMany(query, ...options);
      },
      async __removeOne(this: DatabaseService, query: QueryOf<any>) {
        return await this.__databaseModel.__removeOne(query);
      },
      async __purgeMany(this: DatabaseService, query: QueryOf<any>, options?: DocumentPurgeOptions) {
        return await this.__databaseModel.__purgeMany(query, options);
      },
      async __updateMany(
        this: DatabaseService,
        query: QueryOf<any>,
        ...set: [DocumentUpdateInput, (DocumentTouchOptions & DocumentBatchOptions)?]
      ) {
        return await this.__databaseModel.__updateMany(query, ...set);
      },
      async __updateOne(
        this: DatabaseService,
        query: QueryOf<any>,
        ...set: [DocumentUpdateInput, DocumentTouchOptions?]
      ) {
        return await this.__databaseModel.__updateOne(query, ...set);
      },
    };
  }
  static resolveDatabaseService(database: DatabaseModel, srvRef: ServiceCls, cascade: CascadeRunner): ServiceCls {
    const className = capitalize(database.refName);
    //? These came after services had written their own under the name; assigning would replace theirs.
    const { createModelMany, changeModel, removeModelMany } = modelNames(database.refName);
    const later = [createModelMany, changeModel, removeModelMany];
    const isKept = (key: string) => later.includes(key) && key in srvRef.prototype;
    const methods = Object.entries(ServiceResolver.#getDefaultDbServiceMethods(database.refName, className, cascade));
    Object.assign(srvRef.prototype, Object.fromEntries(methods.filter(([key]) => !isKept(key))));
    DatabaseResolver.applyFilterMethods(srvRef.prototype, database, className);
    return srvRef;
  }
}

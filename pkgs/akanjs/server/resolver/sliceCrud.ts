import { ID, PrimitiveRegistry } from "akanjs/base";
import { type CrudVerb, crudEndpointsOf, type McpShelf, modelNames, moduleNames, slicePageArgs } from "akanjs/common";
import { ByIdRead } from "../../signal/byIdRead";
import type { EndpointInfo } from "../../signal/endpointInfo";
import type { SliceCls } from "../../signal/slice";

export class SliceCrud {
  //? On the endpoint itself, as a slice list carries its own: AccountMiddleware reads it there to refuse an OAuth token.
  static #shelf(mcp: McpShelf) {
    return mcp === true ? {} : { mcp };
  }

  // `builder as any` on purpose: its type derives from per-slice literal type args held here only at runtime.
  static endpoints(
    builder: unknown,
    sliceCls: SliceCls,
    cnst: NonNullable<SliceCls["srv"]["cnst"]>,
  ): { [key: string]: EndpointInfo } {
    const refName = cnst.refName;
    const serviceName = moduleNames(refName).service;
    const names = modelNames(refName);
    const endpointObj: { [key: string]: EndpointInfo } = {};
    const execOf = (verb: CrudVerb) =>
      ({
        async get(this: any, id: string) {
          return await this[serviceName][names.getModel](id);
        },
        async create(this: any, data: any) {
          return await this[serviceName].__create(data);
        },
        async update(this: any, id: string, data: any) {
          return await this[serviceName].__update(id, data);
        },
        async remove(this: any, id: string) {
          return await this[serviceName].__remove(id);
        },
      })[verb];
    for (const { key, verb, type, returns, args } of crudEndpointsOf(refName)) {
      if (!sliceCls.crud[verb]) continue;
      const declared = args.reduce(
        (chain, arg) => chain[arg.type](arg.name, arg.of === "id" ? ID : cnst.input),
        (builder as any)[type](cnst[returns], {
          guards: sliceCls[`${verb}Guards`],
          ...SliceCrud.#shelf(sliceCls.mcp[verb]),
        }),
      );
      const endpointInfo: EndpointInfo = declared.exec(execOf(verb));
      endpointObj[key] = verb === "get" ? ByIdRead.mark(refName, endpointInfo) : endpointInfo;
    }
    return endpointObj;
  }

  static paged(listQuery: unknown): any {
    return slicePageArgs.reduce(
      (chain, arg) => chain.search(arg.name, PrimitiveRegistry.get(arg.refName)),
      listQuery as any,
    );
  }
}

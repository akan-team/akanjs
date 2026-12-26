import { Any, Binary, type Dayjs, dayjs, enumOf, ID, Int, Upload } from "akanjs/base";
import { ConstantRegistry, via } from "akanjs/constant";
import { by, type DatabaseCls, DatabaseRegistry, from, into } from "akanjs/document";
import { serve, ServiceModel } from "akanjs/service";
import { endpoint } from "../signal/endpoint";
import { Public } from "../signal/guards";
import { internal } from "../signal/internal";
import { serverSignal } from "../signal/serverSignal";
import { DatabaseSignal } from "../signal/signalRegistry";
import { slice } from "../signal/slice";
import { AkanLib } from "./akanLib";
import { AkanOption } from "./akanOption";

type InsightCls = Parameters<typeof DatabaseRegistry.buildModel>[5];

class ApiGrade extends enumOf("apiGrade", ["gold", "silver"] as const) {}

const ApiAddress = via((f) => ({
  city: f(String, { minlength: 2 }),
  doorCode: f.hidden(String).optional(),
}));
ConstantRegistry.buildScalar("apiAddress", ApiAddress, { ApiAddress });
const ApiFileNote = via((f) => ({ name: f(String), size: f(Int) }));
ConstantRegistry.buildScalar("apiFileNote", ApiFileNote, { ApiFileNote });

const ApiShopInput = via((f) => ({ name: f(String, { minlength: 2 }), open: f(Boolean, { default: true }) }));
const ApiShopObject = via(ApiShopInput, () => ({}));
const ApiShopLight = via(ApiShopObject, ["name"] as const, () => ({}));
const ApiShopFull = via(ApiShopObject, ApiShopLight, () => ({}));
const ApiShopInsight = via(ApiShopFull, (f) => ({ count: f(Int, { default: 0, accumulate: {} }) }));
const apiShopConstant = ConstantRegistry.buildModel(
  "apiShop",
  ApiShopInput,
  ApiShopObject,
  ApiShopFull,
  ApiShopLight,
  ApiShopInsight,
  { ApiShopInput, ApiShopObject, ApiShopFull, ApiShopLight, ApiShopInsight },
);
class ApiShopFilter extends from(ApiShopFull, () => ({ query: {}, sort: {} })) {}
class ApiShopDoc extends by(ApiShopFull) {}
class ApiShopModel extends into(ApiShopDoc, ApiShopFilter, apiShopConstant, () => ({})) {}
const apiShopDatabase = DatabaseRegistry.buildModel(
  "apiShop",
  ApiShopInput as unknown as DatabaseCls<InstanceType<typeof ApiShopInput>>,
  ApiShopDoc,
  ApiShopModel,
  ApiShopObject,
  ApiShopInsight as unknown as InsightCls,
  ApiShopFilter,
);
class ApiShopService extends serve(apiShopDatabase, () => ({})) {}
const apiShopServiceModel = ServiceModel.fromModel(ApiShopService, apiShopConstant, apiShopDatabase);
class ApiShopInternal extends internal(apiShopServiceModel, () => ({})) {}
class ApiShopEndpoint extends endpoint(apiShopServiceModel, () => ({})) {}
class ApiShopSlice extends slice(
  apiShopServiceModel,
  { guards: { root: Public, get: Public, cru: Public } },
  () => ({}),
) {}
class ApiShopServerSignal extends serverSignal(ApiShopEndpoint, ApiShopInternal) {}

const ApiMemberInput = via((f) => ({
  email: f(String, { type: "email" }),
  grade: f(ApiGrade, { default: "gold" }),
  nick: f(String).optional(),
  born: f(Date).optional(),
  shop: f(ApiShopLight),
  shops: f([ApiShopLight]),
  address: f(ApiAddress),
  extra: f(Any).optional(),
  score: f(Int, { default: 0, min: 0, max: 100 }),
  photo: f.visual(String).optional(),
  password: f.secret(String).optional(),
  phone: f.hidden(String).optional(),
}));
const ApiMemberObject = via(ApiMemberInput, (f) => ({ pinHash: f.secret(String).optional() }));
const ApiMemberLight = via(ApiMemberObject, ["email", "grade", "shop"] as const, (r) => ({ shopCount: r(Int) }));
const ApiMemberFull = via(ApiMemberObject, ApiMemberLight, (r) => ({ greeting: r(String) }));
const ApiMemberInsight = via(ApiMemberFull, (f) => ({ count: f(Int, { default: 0, accumulate: {} }) }));
const apiMemberConstant = ConstantRegistry.buildModel(
  "apiMember",
  ApiMemberInput,
  ApiMemberObject,
  ApiMemberFull,
  ApiMemberLight,
  ApiMemberInsight,
  { ApiMemberInput, ApiMemberObject, ApiMemberFull, ApiMemberLight, ApiMemberInsight },
);
class ApiMemberFilter extends from(ApiMemberFull, (filter) => ({
  query: {
    inGrade: filter()
      .arg("grade", ApiGrade)
      .query((grade) => ({ grade })),
  },
  sort: {},
})) {}
class ApiMemberDoc extends by(ApiMemberFull) {}
class ApiMemberModel extends into(ApiMemberDoc, ApiMemberFilter, apiMemberConstant, () => ({})) {}
const apiMemberDatabase = DatabaseRegistry.buildModel(
  "apiMember",
  ApiMemberInput as unknown as DatabaseCls<InstanceType<typeof ApiMemberInput>>,
  ApiMemberDoc,
  ApiMemberModel,
  ApiMemberObject,
  ApiMemberInsight as unknown as InsightCls,
  ApiMemberFilter,
);
class ApiMemberService extends serve(apiMemberDatabase, () => ({})) {}
const apiMemberServiceModel = ServiceModel.fromModel(ApiMemberService, apiMemberConstant, apiMemberDatabase);

class ApiMemberInternal extends internal(apiMemberServiceModel, (builder) => ({
  shopCount: builder.resolveField(Int).exec(() => 1),
  greeting: builder.resolveField(String).exec((parent) => `Hello ${(parent as unknown as { email: string }).email}`),
})) {}
class ApiMemberEndpoint extends endpoint(apiMemberServiceModel, (builder) => ({
  memberPicture: builder.query(Binary, { guards: [Public] }).exec(() => new Uint8Array([1, 2, 3])),
  drawMember: builder
    .mutation(Int, { guards: [Public] })
    .body("bytes", Binary)
    .exec((bytes) => (bytes as Uint8Array).length),
  noMember: builder.query(String, { guards: [Public], nullable: true }).exec(() => null),
  readMembers: builder
    .query(Any, { guards: [Public] })
    .search("since", Date)
    .search("grades", [ApiGrade])
    .search("open", Boolean)
    .search("where", Any)
    .exec((since, grades, open, where) => ({ since, grades, open, where })),
  dropMember: builder
    .mutation(ID, { guards: [Public], method: "DELETE" })
    .param("memberId", ID)
    .exec((memberId) => memberId),
  keepAny: builder
    .mutation(Any, { guards: [Public] })
    .body("value", Any)
    .exec((value) => value),
  moveMember: builder
    .mutation(ApiAddress, { guards: [Public] })
    .body("address", ApiAddress)
    .exec((address) => address),
  importMember: builder
    .mutation(String, { guards: [Public] })
    .body("member", ApiMemberFull)
    .exec((member) => Object.keys(member as object).join()),
  attachToMember: builder
    .mutation(Any, { guards: [Public] })
    .body("files", [Upload])
    .body("notes", [ApiFileNote])
    .body("title", String)
    .body("at", Date)
    .body("thumbnail", Binary)
    .body("extra", Any, { nullable: true })
    .exec(async (files, notes, title, at, thumbnail, extra) => ({
      files: await Promise.all((files as unknown as File[]).map((file) => file.text())),
      notes,
      title,
      at: (at as Dayjs).toISOString(),
      thumbnail: [...(thumbnail as Uint8Array)],
      extra,
    })),
  memberFeed: builder
    .query(String, { guards: [Public], path: "/feeds/members/:kind", prefix: false, globalPrefix: false })
    .param("kind", String)
    .exec((kind) => `feed of ${kind} at ${dayjs(0).toISOString()}`),
})) {}
class ApiMemberSlice extends slice(
  apiMemberServiceModel,
  { guards: { root: Public, get: Public, cru: Public } },
  () => ({}),
) {}
class ApiMemberServerSignal extends serverSignal(ApiMemberEndpoint, ApiMemberInternal) {}

export const createApiLib = () =>
  new AkanLib("apiTest", {
    databases: [
      {
        constant: apiShopConstant,
        database: apiShopDatabase,
        service: apiShopServiceModel,
        signal: new DatabaseSignal(ApiShopInternal, ApiShopEndpoint, ApiShopSlice, ApiShopServerSignal),
      },
      {
        constant: apiMemberConstant,
        database: apiMemberDatabase,
        service: apiMemberServiceModel,
        signal: new DatabaseSignal(ApiMemberInternal, ApiMemberEndpoint, ApiMemberSlice, ApiMemberServerSignal),
      },
    ],
    services: [],
    scalars: [],
    option: new AkanOption(),
  });

import { AkanError } from "akanjs/base";
import { LateCodeHoldReference } from "../../webkit/lateCodeHoldReference";
import type {
  AkanBreakpointWatch,
  AkanLateCodeHold,
  AkanPageAddress,
  AkanPressLoading,
  AkanRouteHead,
  AkanSegmentOutlet,
} from "../browser/rscSegmentOutlet";

//? The outlet module's id whatever workspace builds it: one that installed akanjs builds the module from
//? `node_modules`, and its build lists the rows under this id too (`SsrBaseArtifactBuilder.outletReferenceId`).
const AKAN_SEGMENT_OUTLET_REFERENCE_ID = "pkgs/akanjs/server/browser/rscSegmentOutlet.tsx";

function resolveAkanSegmentOutletReference<T>(exportName: string): T {
  //? registerClientReference defines a non-configurable $$id on the function it is given: registering a second export
  //? on one function throws, and the catch below would hand back that function, still the first export's reference.
  const serverReference = (): never => {
    throw new AkanError(
      "clientComponentOnServer",
      `[rscSegmentOutlet] ${exportName} is a client component and cannot run on the server`,
    );
  };
  try {
    const { registerClientReference } = require("react-server-dom-webpack/server.node") as {
      registerClientReference<T>(proxyImplementation: T, id: string, exportName: string): T;
    };
    return registerClientReference(serverReference as T, AKAN_SEGMENT_OUTLET_REFERENCE_ID, exportName);
  } catch {
    return serverReference as T;
  }
}

export const AkanSegmentOutletReference =
  resolveAkanSegmentOutletReference<typeof AkanSegmentOutlet>("AkanSegmentOutlet");
export const AkanRouteHeadReference = resolveAkanSegmentOutletReference<typeof AkanRouteHead>("AkanRouteHead");
export const AkanPressLoadingReference = resolveAkanSegmentOutletReference<typeof AkanPressLoading>("AkanPressLoading");
export const AkanBreakpointWatchReference =
  resolveAkanSegmentOutletReference<typeof AkanBreakpointWatch>("AkanBreakpointWatch");
export const AkanPageAddressReference = resolveAkanSegmentOutletReference<typeof AkanPageAddress>("AkanPageAddress");

//? Read off the global by `lazy()` in the pages bundle: a module every page has loaded, so nothing waits for its code.
LateCodeHoldReference.set(resolveAkanSegmentOutletReference<typeof AkanLateCodeHold>("AkanLateCodeHold"));

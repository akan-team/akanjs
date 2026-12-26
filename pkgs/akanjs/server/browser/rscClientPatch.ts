import { type ReactNode, startTransition } from "react";
import { hasRscRouteHead, writeRscRoutePatch } from "../../client/rscRoutePatch";
import { type FlightLineRowHandler, type FlightRowPass, flightRowPassOf } from "../shared/flightRowReader";
import {
  type AkanHeadSnapshotV1,
  type AkanRscPatchMetadata,
  readAkanRouterStateResponseHeader,
} from "../shared/routeState";
import { getRscPayloadStream } from "../shared/rscHttp";
import {
  type AkanSegmentCacheNode,
  type AkanSegmentPatchFailureReason,
  type AkanSegmentPatchResult,
  applyAkanSegmentCachePatch,
  type RscPatchNavigationCacheResult,
} from "./rscNavigationState";
import { hasAkanSegmentOutlet, layAkanSegmentOutletPatch, resetAkanSegmentOutletPatches } from "./rscSegmentOutlet";

const RSC_PATCH_REDIRECT_ROW_RE = /^[0-9a-z]+:E\{[^\n]*"digest":"AKAN_REDIRECT(?:;[^"]*)?"[^\n]*\}\n?$/;
//? An empty digest is React's dev-only debug row (a rejected promise a component caught), not a failed render.
const RSC_PATCH_ERROR_ROW_RE = /^[0-9a-z]+:E\{(?![^\n]*"digest":"")[^\n]*\}\n?$/;
const patchesWithControlRows = new WeakSet<PromiseLike<unknown>>();
const lateControlHandlers = new WeakMap<PromiseLike<unknown>, () => void>();

export interface RscPatchedResult<T> {
  type: "patched";
  tree: AkanSegmentCacheNode<T>;
  patchedNode: AkanSegmentCacheNode<T>;
  patch: AkanRscPatchMetadata;
  outletKey: string;
  headSnapshot: AkanHeadSnapshotV1;
}

interface ValidateRscSegmentPatchInput<T extends PromiseLike<unknown>> {
  href: string;
  response: Response;
  patch: AkanRscPatchMetadata;
  currentTree: AkanSegmentCacheNode<T> | null | undefined;
  createThenable: (rows: FlightRowPass) => T;
  navId?: number;
  getCurrentNavId?: () => number;
}

function patchControlRowGuard(
  onControl: (reason: Extract<AkanSegmentPatchFailureReason, "redirect-in-patch" | "error-in-patch">) => void,
): FlightLineRowHandler {
  const decoder = new TextDecoder("utf-8", { fatal: true });

  const inspectRow = (row: Uint8Array): void => {
    try {
      const text = decoder.decode(row);
      if (RSC_PATCH_REDIRECT_ROW_RE.test(text)) onControl("redirect-in-patch");
      else if (RSC_PATCH_ERROR_ROW_RE.test(text)) onControl("error-in-patch");
    } catch {
      // The Flight decoder reports malformed rows as decode failures.
    }
  };

  return (row, tag) => {
    if (tag === "E") inspectRow(row);
    return row;
  };
}

export async function validateRscSegmentPatch<T extends PromiseLike<unknown>>({
  href,
  response,
  patch,
  currentTree,
  createThenable,
  navId,
  getCurrentNavId,
}: ValidateRscSegmentPatchInput<T>): Promise<AkanSegmentPatchResult<T>> {
  const patchStream = getRscPayloadStream(response);
  let patchControlReason: Extract<AkanSegmentPatchFailureReason, "redirect-in-patch" | "error-in-patch"> | undefined;
  const patchThenable = patchStream
    ? createThenable(
        flightRowPassOf(
          patchStream,
          patchControlRowGuard((reason) => {
            patchControlReason ??= reason;
            if (!patchThenable) return;
            patchesWithControlRows.add(patchThenable);
            lateControlHandlers.get(patchThenable)?.();
          }),
        ),
      )
    : undefined;
  let decodeFailed = !patchThenable;

  if (patchThenable) {
    try {
      await patchThenable;
      //? RSDW resolves on the root row; the chunks after it that have already arrived are read before the next task.
      await new Promise((resolve) => setTimeout(resolve));
    } catch {
      decodeFailed = true;
    }
  }

  if (patchControlReason) return { status: "rejected", reason: patchControlReason };

  return applyAkanSegmentCachePatch({
    currentTree,
    targetRouterState: readAkanRouterStateResponseHeader(response.headers),
    patch,
    href,
    thenable: patchThenable,
    navId,
    getCurrentNavId,
    decodeFailed,
  });
}

export async function validateRscPatchForGuardedCommit<T extends PromiseLike<unknown>>(
  input: ValidateRscSegmentPatchInput<T>,
): Promise<RscPatchNavigationCacheResult<T>> {
  const patchResult = await validateRscSegmentPatch(input);
  if (patchResult.status === "rejected" && patchResult.reason !== "missing-current-tree") return patchResult;
  if (input.patch.headSafe !== true) return { status: "rejected", reason: "head-unsafe" };
  if (input.patch.headSnapshotFailure) return { status: "rejected", reason: input.patch.headSnapshotFailure };
  if (!input.patch.headSnapshot) return { status: "rejected", reason: "head-missing" };
  if (patchResult.status === "rejected") return patchResult;
  if (!patchResult.patchedNode.thenable) return { status: "rejected", reason: "decode-error" };
  return { ...patchResult, headSnapshot: input.patch.headSnapshot };
}

/** Lays a patch on the page on screen or, by `layBase`, with the kept page it went under, whose outlet and head mount with it. */
export function commitRscPatch<T extends PromiseLike<ReactNode>>(
  target: string,
  patch: RscPatchedResult<T>,
  { layBase, onCommitted, onLateControl }: { layBase?: () => void; onCommitted: () => void; onLateControl: () => void },
): boolean {
  const patchThenable = patch.patchedNode.thenable;
  if (!patchThenable || patchesWithControlRows.has(patchThenable)) return false;
  if (!layBase && !(hasRscRouteHead() && hasAkanSegmentOutlet(patch.outletKey))) return false;
  startTransition(() => {
    if (layBase) {
      resetAkanSegmentOutletPatches();
      layBase();
    }
    writeRscRoutePatch({ href: target, head: patch.headSnapshot });
    layAkanSegmentOutletPatch(patch.outletKey, patchThenable);
    onCommitted();
    lateControlHandlers.set(patchThenable, onLateControl);
  });
  return true;
}

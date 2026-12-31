import "../test/registerDom";
import { expect, test } from "bun:test";
import { dirname } from "node:path";
import { createContext, createElement, type ReactNode } from "react";
import { ScreenSettle } from "../store/agent/ScreenSettle";
import { until } from "../test/until";
import { lazy } from "./lazy";

interface Shape {
  type: string;
  children: Shape[];
}

//? React's own reconciler, as react-three-fiber uses it: a tree of shapes, where an element of the page is refused.
const canvas = async () => {
  const ink = dirname(Bun.resolveSync("ink", import.meta.dir));
  const { default: Reconciler } = await import(Bun.resolveSync("react-reconciler", ink));
  const nothing = () => undefined;
  const nil = () => null;
  const no = () => false;
  const put = (parent: Shape, child: Shape) => void parent.children.push(child);
  const take = (parent: Shape, child: Shape) => void parent.children.splice(parent.children.indexOf(child), 1);
  const scene: Shape = { type: "scene", children: [] };
  const failures: string[] = [];
  let priority = 0;
  const renderer = Reconciler({
    supportsMutation: true,
    createInstance: (type: string): Shape => {
      if (type !== "mesh") throw new Error(`${type} is not a shape`);
      return { type, children: [] };
    },
    createTextInstance: nothing,
    appendInitialChild: put,
    appendChild: put,
    appendChildToContainer: put,
    insertBefore: put,
    insertInContainerBefore: put,
    removeChild: take,
    removeChildFromContainer: take,
    clearContainer: nothing,
    finalizeInitialChildren: no,
    shouldSetTextContent: no,
    getRootHostContext: () => scene,
    getChildHostContext: () => scene,
    getPublicInstance: (shape: Shape) => shape,
    prepareForCommit: nil,
    resetAfterCommit: nothing,
    preparePortalMount: nothing,
    commitUpdate: nothing,
    hideInstance: nothing,
    unhideInstance: nothing,
    detachDeletedInstance: nothing,
    scheduleTimeout: setTimeout,
    cancelTimeout: clearTimeout,
    noTimeout: -1,
    isPrimaryRenderer: false,
    getInstanceFromNode: nil,
    beforeActiveInstanceBlur: nothing,
    afterActiveInstanceBlur: nothing,
    prepareScopeUpdate: nothing,
    getInstanceFromScope: nil,
    NotPendingTransition: null,
    HostTransitionContext: createContext(null),
    setCurrentUpdatePriority: (next: number) => void (priority = next),
    getCurrentUpdatePriority: () => priority,
    resolveUpdatePriority: () => priority || 32,
    resetFormInstance: nothing,
    requestPostPaintCallback: nothing,
    shouldAttemptEagerTransition: no,
    trackSchedulerEvent: nothing,
    resolveEventType: nil,
    resolveEventTimeStamp: () => -1.1,
    maySuspendCommit: no,
    preloadInstance: () => true,
    startSuspendingCommit: nothing,
    suspendInstance: nothing,
    waitForCommitToBeReady: nil,
  });
  const fail = (error: Error) => void failures.push(error.message);
  const root = renderer.createContainer(scene, 1, null, false, null, "", fail, fail, fail, null);
  return { scene, failures, draw: (tree: ReactNode) => renderer.updateContainer(tree, root, null, null) };
};

test("a piece drawn inside a canvas waits for its code there too", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: false });
  const { scene, failures, draw } = await canvas();
  const code = Promise.withResolvers<{ default: () => ReactNode }>();
  const Shape = lazy(() => code.promise, { ssr: false });
  draw(<Shape />);
  await until(() => failures.length > 0 || ScreenSettle.isLoading());
  code.resolve({ default: () => createElement("mesh") });
  await until(() => failures.length > 0 || scene.children.length > 0);
  expect({ failures, drawn: scene.children.map(({ type }) => type) }).toEqual({ failures: [], drawn: ["mesh"] });
  expect(ScreenSettle.isLoading()).toBe(false);
});

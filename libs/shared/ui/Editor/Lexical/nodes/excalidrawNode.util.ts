import { Err } from "@libs/shared/client";
import { getEnv } from "akanjs/base";
import { resolveServerUrl } from "akanjs/client";
import {
  $applyNodeReplacement,
  type LexicalNode,
  type NodeKey,
  type SerializedLexicalNode,
  type Spread,
} from "lexical";
import { ExcalidrawNode } from "./ExcalidrawNode";
import type { MediaAlign } from "./shared.type";

export type ExcalidrawModule = typeof import("@excalidraw/excalidraw");

export interface ExcalidrawFileReference {
  id?: string;
  url?: string;
  dataURL?: string;
  mimeType?: string;
  [key: string]: unknown;
}

export interface ExcalidrawScene {
  elements: readonly unknown[];
  appState?: Record<string, unknown>;
  files?: Record<string, ExcalidrawFileReference>;
}

export interface ExcalidrawPayload {
  scene?: ExcalidrawScene;
  preview?: string | null;
  width?: number;
  align?: MediaAlign;
  key?: NodeKey;
}

export type SerializedExcalidrawNode = Spread<
  { scene: ExcalidrawScene; preview: string | null; width: number; align: MediaAlign },
  SerializedLexicalNode
>;

export const createEmptyExcalidrawScene = (): ExcalidrawScene => ({
  elements: [],
  appState: { viewBackgroundColor: "#ffffff" },
  files: {},
});

export const normalizeScene = (scene: ExcalidrawScene | undefined): ExcalidrawScene => ({
  elements: Array.isArray(scene?.elements) ? scene.elements : [],
  appState: scene?.appState ?? { viewBackgroundColor: "#ffffff" },
  files: scene?.files ?? {},
});

// Persist only the display-relevant slice of appState (dropping transient UI state).
export const pickAppState = (appState: Record<string, unknown>) => ({
  viewBackgroundColor: appState.viewBackgroundColor,
  theme: appState.theme,
  gridSize: appState.gridSize,
  gridStep: appState.gridStep,
  name: appState.name,
});

const previewScale = 2;

//? Not exportToSvg: its font subsetting runs `new Function`, refused by the script policy, and whole fonts get inlined.
export const renderPreview = async (module: ExcalidrawModule, scene: ExcalidrawScene): Promise<string | null> => {
  if (scene.elements.length === 0) return null;
  const pngOf = async (files: ExcalidrawScene["files"] | null) => {
    const canvas = await module.exportToCanvas({
      elements: scene.elements as never[],
      appState: { ...scene.appState, exportWithDarkMode: false } as never,
      files: files as never,
      getDimensions: (width: number, height: number) => ({
        width: width * previewScale,
        height: height * previewScale,
        scale: previewScale,
      }),
    });
    return {
      url: canvas.toDataURL("image/png"),
      width: canvas.width / previewScale,
      height: canvas.height / previewScale,
    };
  };
  //? An image file from another origin taints the canvas and toDataURL throws; the drawing is then shown without it.
  const png = await pngOf(scene.files ?? null).catch(() => pngOf(null));
  //? A 2x bitmap in an SVG of the drawing's own size keeps the <img>'s intrinsic width, which onLoad sizes the node by.
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${png.width}" height="${png.height}" viewBox="0 0 ${png.width} ${png.height}" preserveAspectRatio="xMidYMid meet"><image href="${png.url}" width="${png.width}" height="${png.height}"/></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
};

// Uploads any inline (data URL) scene images, replacing them with hosted URLs so
// the serialized scene stays small and its files reconcile as attachments.
export const sanitizeSceneFiles = async (
  scene: ExcalidrawScene,
  uploadFile?: (file: File) => Promise<{ id: string; url: string; mimeType?: string }>,
): Promise<ExcalidrawScene> => {
  if (!scene.files) return scene;
  const nextFiles: Record<string, ExcalidrawFileReference> = {};
  for (const [id, file] of Object.entries(scene.files)) {
    if (typeof file.dataURL === "string" && file.dataURL.startsWith("data:")) {
      if (!uploadFile) throw new Err("shared.error.excalidrawUploadNotConfigured");
      const uploaded = await uploadFile(dataUrlToFile(file.dataURL, id));
      nextFiles[id] = {
        ...file,
        id: uploaded.id,
        url: uploaded.url,
        dataURL: uploaded.url,
        mimeType: uploaded.mimeType ?? file.mimeType,
      };
    } else {
      nextFiles[id] = file;
    }
  }
  return { ...scene, files: nextFiles };
};

const mapHostedFiles = (files: ExcalidrawScene["files"], map: (url: string) => string): ExcalidrawScene["files"] =>
  files &&
  Object.fromEntries(
    Object.entries(files).map(([id, file]) => [
      id,
      typeof file.dataURL === "string" && !file.dataURL.startsWith("data:")
        ? { ...file, dataURL: map(file.dataURL) }
        : file,
    ]),
  );

//? A hosted file is stored relative to the server that wrote it, and Excalidraw loads `dataURL` itself: a page served
//? from another origin (a native shell's) hands it the server's absolute URL and takes that back before storing.
export const toLoadableFiles = (files: ExcalidrawScene["files"]) => mapHostedFiles(files, resolveServerUrl);

export const toStorableFiles = (files: ExcalidrawScene["files"]) => {
  const { apiPrefix } = getEnv();
  const served = resolveServerUrl(apiPrefix);
  if (served === apiPrefix) return files;
  return mapHostedFiles(files, (url) =>
    url.startsWith(`${served}/`) ? url.slice(served.length - apiPrefix.length) : url,
  );
};

export const dataUrlToFile = (dataUrl: string, id: string): File => {
  const [meta, data] = dataUrl.split(",");
  const mimeType = /data:(.*?);base64/.exec(meta)?.[1] || "application/octet-stream";
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new File([bytes], `${id}.${mimeType.split("/").pop() ?? "bin"}`, { type: mimeType });
};

export const $createExcalidrawNode = (payload: ExcalidrawPayload = {}): ExcalidrawNode =>
  $applyNodeReplacement(new ExcalidrawNode(payload));

export const $isExcalidrawNode = (node: LexicalNode | null | undefined): node is ExcalidrawNode =>
  node instanceof ExcalidrawNode;

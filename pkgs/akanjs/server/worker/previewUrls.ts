import type { AkanHeadSnapshotNode } from "akanjs/client";
import { cloneElement, createElement, Fragment, isValidElement, type ReactElement, type ReactNode } from "react";
import { RouteHead } from "../../client/route/RouteHead";

interface HeadTagProps extends Record<string, unknown> {
  content?: unknown;
  children?: ReactNode;
}

const previewUrl =
  /^meta:(?:name|property):(?:og:(?:url|(?:image|video|audio)(?::(?:url|secure_url))?)|twitter:(?:image(?::src)?|player))$/;
const rootPath = /^\/(?!\/)/;

//* The addresses a head gives a link preview, made whole: chat apps and social networks read them without the page they
//* stand in, so most of them drop an `og:image` written as a path.
export class PreviewUrls {
  readonly #origin: string;

  constructor(origin: string) {
    this.#origin = origin;
  }

  inNode(node: ReactNode): ReactNode {
    if (Array.isArray(node)) return node.map((child: ReactNode) => this.inNode(child));
    if (!isValidElement(node)) return node;
    const { type, props } = node as ReactElement<HeadTagProps>;
    if (type === Fragment) return createElement(Fragment, { key: node.key }, this.inNode(props.children));
    const content = typeof type === "string" ? this.#wholeOf(type, props) : null;
    return content ? cloneElement(node as ReactElement<HeadTagProps>, { content }) : node;
  }

  inSnapshot(nodes: AkanHeadSnapshotNode[]): AkanHeadSnapshotNode[] {
    return nodes.map((node) => {
      const content = this.#wholeOf(node.tag, node.attrs ?? {});
      return content ? { ...node, attrs: { ...node.attrs, content } } : node;
    });
  }

  #wholeOf(tag: string, attrs: HeadTagProps): string | null {
    const { content } = attrs;
    if (typeof content !== "string" || !rootPath.test(content)) return null;
    return previewUrl.test(RouteHead.keyOf(tag, attrs) ?? "") ? `${this.#origin}${content}` : null;
  }
}

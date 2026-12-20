import type { AstNode, Literal, TemplateElement } from "../estree";
import {
  defineRule,
  isStringExpression,
  isTemplateChunk,
  memberKeyOf,
  type RuleContext,
  type RuleVisitor,
} from "../ruleKit";

// The hex arm skips `url(#id)`: a paint-server id such as `#fade` is spelled in hex digits.
const hexColor =
  /(?:(?:^|[^("'])#|(?:^|[^lL])\(["']?#|(?:^|[^rR])[lL]\(["']?#|(?:^|[^uU])[rR][lL]\(["']?#|(?:^|[^(])["']#)[0-9a-fA-F]{3,8}(?:$|[^0-9A-Za-z_-])/;
const colorFunction = /(?:rgb|rgba|hsl|hsla|oklch|oklab|lab|lch|hwb)\(/;
const colorAttribute =
  /^(?:fill|stroke|stopColor|floodColor|lightingColor|color|stop-color|flood-color|lighting-color)$/;

type ColorSite = "style" | "attribute";

const isStyleMember = (node: AstNode) =>
  node.type === "MemberExpression" && memberKeyOf(node) === "style" && !node.computed;

const isStyleWrite = (node: AstNode) => {
  if (node.type === "AssignmentExpression")
    return node.operator === "=" && node.left.type === "MemberExpression" && isStyleMember(node.left.object);
  if (node.type !== "CallExpression" || node.callee.type !== "MemberExpression") return false;
  return !node.callee.computed && memberKeyOf(node.callee) === "setProperty" && isStyleMember(node.callee.object);
};

const isStyleTagBody = (node: AstNode, child: AstNode) =>
  node.type === "JSXElement" &&
  node.openingElement.name.type === "JSXIdentifier" &&
  node.openingElement.name.name === "style" &&
  node.children.includes(child);

const attributeNameOf = (node: AstNode) =>
  node.type === "JSXAttribute" && node.name.type === "JSXIdentifier" ? node.name.name : null;

// A string in a style object and a chunk in a `<style>` body are the error tier, and win over an attribute around them.
const siteOf = (node: Literal | TemplateElement): ColorSite | null => {
  const isAttributeString = node.parent?.type === "JSXAttribute";
  let site: ColorSite | null = null;
  for (let child: AstNode = node, cursor = node.parent; cursor; child = cursor, cursor = cursor.parent) {
    const attribute = attributeNameOf(cursor);
    if (node.type === "Literal" && !isAttributeString && attribute === "style") return "style";
    if (node.type === "TemplateElement" && isStyleTagBody(cursor, child)) return "style";
    const isColorAttribute = attribute !== null && colorAttribute.test(attribute);
    if (isColorAttribute || (!isAttributeString && isStyleWrite(cursor))) site = "attribute";
  }
  return site;
};

export const inlineColorVisitor =
  (site: ColorSite) =>
  (context: RuleContext): RuleVisitor => {
    const check = (node: Literal | TemplateElement, text: string) => {
      if ((hexColor.test(text) || colorFunction.test(text)) && siteOf(node) === site)
        context.report({ node, messageId: "inlineColor" });
    };
    return {
      Literal: (node) => {
        if (isStringExpression(node)) check(node, node.raw);
      },
      TemplateElement: (node) => {
        if (isTemplateChunk(node)) check(node, node.value.raw);
      },
    };
  };

export const inlineColorMessage = (rule: string) =>
  `Inline color literal bypasses semantic tokens and theme switching. Use a token class, currentColor, or a token variable: style={{ color: 'var(--primary)' }}, fill='currentColor', el.style.color = 'var(--primary)'. A fixed brand or data-viz color takes // eslint-disable-next-line akan/${rule} -- <reason>.`;

export const noInlineColor = defineRule(
  "error",
  { inlineColor: inlineColorMessage("no-inline-color") },
  inlineColorVisitor("style"),
);

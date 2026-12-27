const mirrored = /^\/(?:docs|cheatsheet|references|conventions)\//;

/** A link of a page, written so that who reads the Markdown mirrors stays in them. */
export class LlmsLink {
  static target(href: string) {
    if (!mirrored.test(href)) return href;
    const [page, id] = href.split("#");
    return `/llms/pages${page}.md${id ? `#${id}` : ""}`;
  }

  static of(text: string, href: string | null) {
    const label = text.trim();
    return href && label ? `[${label}](${LlmsLink.target(href)})` : text;
  }
}

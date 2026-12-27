import { hydrateRoot } from "react-dom/client";
import { NowDocument } from "./useNow.document.fixture";

const errors: string[] = [];
const texts: string[] = [];
Object.assign(globalThis, { nowErrors: errors, nowTexts: texts });
new MutationObserver((records) => {
  for (const { target } of records) texts.push(target.textContent ?? "");
}).observe(document.body, { characterData: true, subtree: true });
for (const tag of document.head.querySelectorAll("script[data-akan-boot]")) tag.remove();
hydrateRoot(document, <NowDocument />, { onRecoverableError: (error) => errors.push(String(error)) });

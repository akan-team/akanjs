import { startTransition } from "react";
import { hydrateRoot } from "react-dom/client";
import { NowDocument } from "./useNow.document.fixture";

const errors: string[] = [];
const texts: string[] = [];
const fallbacks: string[] = [];
globalThis.nowPartsAreIn = new Promise((resolve) => setTimeout(resolve, 1_200));
const fields = [...document.querySelectorAll("input")];
for (const field of fields) field.value = "typed";
const seen = () => {
  const days = (selector: string) =>
    [...document.querySelectorAll<HTMLElement>(selector)].map(({ dataset }) => dataset.day);
  const kept = [...document.querySelectorAll("input")].filter((field) => fields.includes(field));
  return { errors, texts, fallbacks, days: days("p"), late: days("input"), typed: kept.map(({ value }) => value) };
};
Object.assign(globalThis, { nowSeen: seen });
new MutationObserver((records) => {
  for (const { type, target } of records) if (type === "characterData") texts.push(target.textContent ?? "");
  if (document.querySelector("i")) fallbacks.push(document.querySelector("i")?.textContent ?? "");
}).observe(document.body, { characterData: true, childList: true, subtree: true });
for (const tag of document.head.querySelectorAll("script[data-akan-boot]")) tag.remove();
hydrateRoot(document, <NowDocument />, { onRecoverableError: (error) => errors.push(String(error)) });
if (location.hash === "#upload") startTransition(async () => await new Promise<void>(() => undefined));

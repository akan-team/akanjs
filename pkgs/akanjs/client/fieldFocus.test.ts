import "../test/registerDom";
import { afterEach, describe, expect, test } from "bun:test";
import { FieldFocus, focusField } from "./fieldFocus";

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const standIns = () => document.querySelectorAll("[data-akan-focus-stand-in]");
const add = (html: string) => {
  const holder = document.createElement("div");
  holder.innerHTML = html;
  document.body.append(holder);
  return holder;
};

afterEach(() => {
  (document.activeElement as HTMLElement | null)?.blur();
  document.body.innerHTML = "";
});

describe("focusField", () => {
  test("focuses a marked field in the same call and puts the caret at its end", () => {
    add(`<textarea data-akan-focus="composer:a">draft</textarea>`);
    const field = document.querySelector("textarea") as HTMLTextAreaElement;

    expect(focusField("composer:a")).toBe(true);

    expect(document.activeElement).toBe(field);
    expect([field.selectionStart, field.selectionEnd]).toEqual([5, 5]);
    expect(standIns().length).toBe(0);
  });

  test("finds a form field by its setter name, through a wrapper or on the input itself", () => {
    add(`<div data-akan-action="setTitleOnPost"><label>Title</label><input value="hello" /></div>`);
    add(`<input data-akan-action="setBodyOnPost" value="body" />`);

    expect(focusField("setTitleOnPost", { caret: "all" })).toBe(true);
    const title = document.querySelector("div input") as HTMLInputElement;
    expect(document.activeElement).toBe(title);
    expect([title.selectionStart, title.selectionEnd]).toEqual([0, 5]);

    expect(focusField("setBodyOnPost", { caret: "start" })).toBe(true);
    expect((document.activeElement as HTMLInputElement).value).toBe("body");
    expect((document.activeElement as HTMLInputElement).selectionStart).toBe(0);
  });

  test("passes over a hidden, inert or disabled match for the next one", () => {
    add(`<div hidden><input data-akan-focus="name" id="hidden" /></div>
      <div inert><input data-akan-focus="name" id="inert" /></div>
      <input data-akan-focus="name" id="disabled" disabled />
      <input data-akan-focus="name" id="shown" />`);

    expect(focusField("name")).toBe(true);
    expect(document.activeElement?.id).toBe("shown");
  });

  test("holds the keys on a stand-in during the call and hands them to the field once it appears", async () => {
    expect(focusField("composer:late")).toBe(false);
    const [standIn] = standIns();
    expect(document.activeElement).toBe(standIn);

    add(`<textarea data-akan-focus="composer:late">x</textarea>`);
    await wait(0);

    expect(document.activeElement).toBe(document.querySelector("textarea"));
    expect(standIns().length).toBe(0);
  });

  test("waits for a field that turns usable, not only one that is added", async () => {
    const holder = add(`<div hidden><input data-akan-focus="search" /></div>`);
    expect(focusField("search")).toBe(false);

    holder.querySelector("div")?.removeAttribute("hidden");
    await wait(0);

    expect(document.activeElement).toBe(holder.querySelector("input"));
  });

  test("gives up after `within`, leaving nothing focused, and does not wait at all for 0", async () => {
    expect(focusField("never", { within: 20 })).toBe(false);
    expect(standIns().length).toBe(1);
    await wait(40);
    expect(standIns().length).toBe(0);
    expect(document.activeElement).toBe(document.body);

    expect(focusField("never", { within: 0 })).toBe(false);
    expect(standIns().length).toBe(0);
  });

  test("keeps one wait at a time: a later call replaces an earlier one", async () => {
    focusField("first");
    focusField("second");
    expect(standIns().length).toBe(1);

    add(`<input data-akan-focus="first" id="first" /><input data-akan-focus="second" id="second" />`);
    await wait(0);

    expect(document.activeElement?.id).toBe("second");
  });

  test("stops waiting once the user moves the focus elsewhere", async () => {
    add(`<input id="other" />`);
    focusField("composer:gone");
    (document.getElementById("other") as HTMLInputElement).focus();
    await wait(0);
    expect(standIns().length).toBe(0);

    add(`<textarea data-akan-focus="composer:gone"></textarea>`);
    await wait(0);
    expect(document.activeElement?.id).toBe("other");
  });

  test("finds by name with characters a selector would need escaped", () => {
    add(`<input data-akan-focus='reply "1" [a]' />`);
    expect(FieldFocus.find('reply "1" [a]')).toBe(document.querySelector("input"));
  });
});

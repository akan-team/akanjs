import type { Walk } from "./csrWalkPlan.fixture";

/** The smallest walk of each fault the random ones have found, by what the visitor does in it. */
export const foundWalks: { [visit: string]: Walk } = {
  "a link opens its page over one that leaves by itself, which leaves once the visitor is back": {
    opensOn: "/d",
    pages: [
      { name: "b", transition: "stack" },
      { name: "d", transition: "stack", sends: { by: "effect", how: "replace", to: "/e", ms: 43 } },
      { name: "e", transition: "stack" },
    ],
    moves: [{ after: 0, does: "link", to: "/b" }],
  },
  "a back from a page that fades, opened in place of a tab": {
    opensOn: "/d",
    pages: [
      { name: "a", transition: "none" },
      { name: "c", transition: "fade" },
      { name: "d", transition: "none" },
    ],
    moves: [
      { after: "rest", does: "push", to: "/a" },
      { after: "rest", does: "replace", to: "/c" },
      { after: "rest", does: "back" },
    ],
  },
  "a link pressed in the step a replace was asked in": {
    opensOn: "/d",
    pages: [
      { name: "a", transition: "none" },
      { name: "b", transition: "stack" },
      { name: "d", transition: "stack" },
    ],
    moves: [
      { after: "rest", does: "replace", to: "/b" },
      { after: 0, does: "link", to: "/a" },
    ],
  },
  "an address written in the step the page was replaced in": {
    opensOn: "/d",
    pages: [
      { name: "c", transition: "stack" },
      { name: "d", transition: "none", cache: true },
    ],
    moves: [
      { after: "rest", does: "replace", to: "/c" },
      { after: "rest", does: "replace", to: "/d" },
      { after: 0, does: "shallow", query: "" },
    ],
  },
  "a kept tab that is in the stack twice": {
    opensOn: "/a",
    pages: [
      { name: "a", transition: "none", cache: true },
      { name: "d", transition: "stack" },
    ],
    moves: [
      { after: "rest", does: "push", to: "/d" },
      { after: "rest", does: "replace", to: "/a" },
    ],
  },
  "a replace on a page the browser can go forward from": {
    opensOn: "/c",
    pages: [
      { name: "a", transition: "none" },
      { name: "c", transition: "stack", sends: { by: "layoutGuard", how: "redirect", to: "/e", ms: 0 } },
      { name: "e", transition: "stack" },
    ],
    moves: [
      { after: 30, does: "link", to: "/a" },
      { after: "rest", does: "back" },
      { after: "rest", does: "browserForward" },
    ],
  },
  "a tab in a layout that keeps, opened from outside it": {
    opensOn: "/b",
    pages: [
      { name: "b", transition: "none", isKept: true },
      { name: "d", transition: "none" },
      { name: "e", transition: "none", isKept: true },
    ],
    moves: [
      { after: "rest", does: "push", to: "/d" },
      { after: "rest", does: "replace", to: "/e" },
    ],
  },
  "a tab in a layout that keeps, which a guard of another opens": {
    opensOn: "/b",
    pages: [
      { name: "b", transition: "none", isKept: true, sends: { by: "guard", how: "replace", to: "/e", ms: 0 } },
      { name: "e", transition: "none", isKept: true },
    ],
    moves: [],
  },
  "a tab in a layout that keeps, opened on another server": {
    opensOn: "/c",
    pages: [
      { name: "b", transition: "none" },
      { name: "c", transition: "none", isKept: true },
      { name: "e", transition: "none", isKept: true },
    ],
    moves: [
      { after: "rest", does: "push", to: "/b" },
      { after: "rest", does: "switch", to: "/e" },
    ],
  },
  "an address written while the page on another server is on its way": {
    opensOn: "/c",
    pages: [
      { name: "c", transition: "stack" },
      { name: "d", transition: "stack" },
    ],
    moves: [
      { after: "rest", does: "switch", to: "/d" },
      { after: 60, does: "shallow", query: "q=1" },
    ],
  },
  "a kept tab a link was opened over, opened again": {
    opensOn: "/d",
    pages: [
      { name: "b", transition: "none" },
      { name: "d", transition: "none", cache: true, layoutMs: 0 },
    ],
    moves: [
      { after: 0, does: "link", to: "/b" },
      { after: "rest", does: "push", to: "/d?q=1" },
    ],
  },
  "a link given up in the step it was pressed in": {
    opensOn: "/e",
    pages: [
      { name: "c", transition: "none" },
      { name: "e", transition: "none", drawMs: 0 },
    ],
    moves: [
      { after: 0, does: "launch", to: "/c" },
      { after: 0, does: "back" },
    ],
  },
  "a link whose page sends the visitor back to the one on screen": {
    opensOn: "/c",
    pages: [
      { name: "a", transition: "stack" },
      { name: "b", transition: "none", stackOn: "/a", sends: { by: "guard", how: "replace", to: "/c", ms: 0 } },
      { name: "c", transition: "none" },
    ],
    moves: [
      { after: "rest", does: "shallow", query: "q=1" },
      { after: "rest", does: "link", to: "/b" },
    ],
  },
  "a link pressed during a back, whose pages under it begin with the page left": {
    opensOn: "/a",
    pages: [
      { name: "a", transition: "stack" },
      { name: "b", transition: "stack", stackOn: "/a" },
      { name: "c", transition: "none", stackOn: "/b" },
      { name: "d", transition: "stack" },
    ],
    moves: [
      { after: "rest", does: "replace", to: "/d" },
      { after: "rest", does: "push", to: "/a?q=1" },
      { after: "rest", does: "back" },
      { after: 10, does: "link", to: "/c" },
    ],
  },
  "a back from a page about to redirect": {
    opensOn: "/a",
    pages: [
      { name: "a", transition: "none" },
      { name: "d", transition: "stack", sends: { by: "render", how: "redirect", to: "/e", ms: 307 } },
      { name: "e", transition: "stack" },
    ],
    moves: [
      { after: "rest", does: "push", to: "/d" },
      { after: 100, does: "back" },
    ],
  },
  "a press on the page the browser's own back is leaving": {
    opensOn: "/a",
    pages: [
      { name: "a", transition: "stack" },
      { name: "d", transition: "stack" },
    ],
    moves: [
      { after: "rest", does: "link", to: "/d" },
      { after: "rest", does: "browserBack" },
      { after: 0, does: "push", to: "/d" },
    ],
  },
  "a press on the page under, during a back to it": {
    opensOn: "/d",
    pages: [
      { name: "b", transition: "stack" },
      { name: "d", transition: "stack" },
    ],
    moves: [
      { after: "rest", does: "link", to: "/b" },
      { after: 100, does: "back" },
      { after: 10, does: "push", to: "/d" },
    ],
  },
  "an address written by a page the visitor is leaving": {
    opensOn: "/e",
    pages: [
      { name: "b", transition: "stack" },
      { name: "e", transition: "stack" },
    ],
    moves: [
      { after: "rest", does: "push", to: "/b" },
      { after: "rest", does: "back" },
      { after: 0, does: "shallow", query: "q=1" },
    ],
  },
  "an address written late by a page that slides down": {
    opensOn: "/b",
    pages: [
      { name: "b", transition: "stack" },
      { name: "d", transition: "bottomUp" },
    ],
    moves: [
      { after: "rest", does: "link", to: "/d" },
      { after: "rest", does: "back" },
      { after: 200, does: "shallow", query: "q=2" },
    ],
  },
  "an address written by a page the browser's own back is leaving": {
    opensOn: "/b",
    pages: [
      { name: "b", transition: "none", sends: { by: "effect", how: "replace", to: "/c", ms: 0 } },
      { name: "c", transition: "stack" },
    ],
    moves: [
      { after: "rest", does: "link", to: "/b" },
      { after: "rest", does: "browserBack" },
      { after: 30, does: "shallow", query: "q=2" },
      { after: "rest", does: "browserForward" },
    ],
  },
  "a back to a page that leaves by itself as it is revealed": {
    opensOn: "/c",
    pages: [
      { name: "b", transition: "stack", sends: { by: "render", how: "replace", to: "/c", ms: 0 } },
      { name: "c", transition: "stack" },
      { name: "d", transition: "none", stackOn: "/b" },
    ],
    moves: [{ after: "rest", does: "launch", to: "/d" }],
  },
  "a press after the browser went back and forward": {
    opensOn: "/a",
    pages: [
      { name: "a", transition: "stack" },
      { name: "b", transition: "stack" },
      { name: "e", transition: "none" },
    ],
    moves: [
      { after: "rest", does: "push", to: "/b" },
      { after: "rest", does: "browserBack" },
      { after: 60, does: "browserForward" },
      { after: 60, does: "replace", to: "/e" },
    ],
  },
  "a back after the browser went back and forward": {
    opensOn: "/b",
    pages: [
      { name: "a", transition: "none", sends: { by: "effect", how: "replace", to: "/e", ms: 0 } },
      { name: "b", transition: "none", sends: { by: "guard", how: "redirect", to: "/e", ms: 0 } },
      { name: "e", transition: "stack" },
    ],
    moves: [
      { after: "rest", does: "push", to: "/a" },
      { after: "rest", does: "browserBack" },
      { after: 16, does: "browserForward" },
      { after: 1, does: "back" },
    ],
  },
  "a back from a page that redirected twice": {
    opensOn: "/d",
    pages: [
      { name: "b", transition: "stack" },
      { name: "c", transition: "stack", sends: { by: "guard", how: "redirect", to: "/d", ms: 153 } },
      { name: "d", transition: "stack", sends: { by: "render", how: "redirect", to: "/e", ms: 0 } },
      { name: "e", transition: "none", drawMs: 300 },
    ],
    moves: [
      { after: "rest", does: "push", to: "/b" },
      { after: 1, does: "link", to: "/c" },
      { after: 700, does: "back" },
    ],
  },
  "a tab pressed after a page that waits for a slide to end": {
    opensOn: "/c",
    pages: [
      { name: "a", transition: "none" },
      { name: "b", transition: "stack" },
      { name: "c", transition: "none" },
      { name: "d", transition: "stack" },
    ],
    moves: [
      { after: "rest", does: "push", to: "/b" },
      { after: 100, does: "push", to: "/d" },
      { after: 10, does: "push", to: "/a" },
    ],
  },
  "the page sliding in, pressed after one that waits for it": {
    opensOn: "/c",
    pages: [
      { name: "b", transition: "stack" },
      { name: "c", transition: "none" },
      { name: "d", transition: "stack" },
    ],
    moves: [
      { after: "rest", does: "push", to: "/b" },
      { after: 100, does: "push", to: "/d" },
      { after: 10, does: "push", to: "/b" },
    ],
  },
  "a press in the step a guard sends the visitor on in": {
    opensOn: "/b",
    pages: [
      { name: "a", transition: "none" },
      { name: "b", transition: "stack" },
      { name: "d", transition: "stack", sends: { by: "guard", how: "replace", to: "/e", ms: 0 } },
      { name: "e", transition: "stack" },
    ],
    moves: [
      { after: 0, does: "launch", to: "/d" },
      { after: 10, does: "push", to: "/e" },
    ],
  },
  "a back to the page a link was opened over, after a press in the step the link's page left in": {
    opensOn: "/b",
    pages: [
      { name: "b", transition: "none" },
      { name: "c", transition: "none", stackOn: "/b", sends: { by: "guard", how: "replace", to: "/d", ms: 0 } },
      { name: "d", transition: "stack" },
    ],
    moves: [
      { after: "rest", does: "launch", to: "/c" },
      { after: 10, does: "replace", to: "/d" },
    ],
  },
  "a kept tab opened on another server while the browser goes back to it": {
    opensOn: "/a",
    pages: [
      { name: "a", transition: "none", cache: true },
      { name: "c", transition: "stack" },
    ],
    moves: [
      { after: "rest", does: "push", to: "/c" },
      { after: "rest", does: "browserBack" },
      { after: 340, does: "switch", to: "/a" },
    ],
  },
  "a back right after the browser went forward to the same kept page": {
    opensOn: "/a",
    pages: [
      { name: "a", transition: "none" },
      { name: "b", transition: "none", sends: { by: "effect", how: "replace", to: "/e", ms: 0 } },
      { name: "e", transition: "none", cache: true, stackOn: "/b" },
    ],
    moves: [
      { after: "rest", does: "launch", to: "/e" },
      { after: 100, does: "back" },
      { after: 60, does: "browserForward" },
      { after: 10, does: "back" },
    ],
  },
  "a back to a page of the last server that leaves by itself": {
    opensOn: "/a",
    pages: [
      { name: "a", transition: "stack", sends: { by: "effect", how: "replace", to: "/c", ms: 0 } },
      { name: "c", transition: "none" },
      { name: "d", transition: "none", cache: true, layoutMs: 0 },
    ],
    moves: [
      { after: 10, does: "push", to: "/d" },
      { after: "rest", does: "switch" },
    ],
  },
  "a back from a page that writes its address as it leaves, and then redirects": {
    opensOn: "/a",
    pages: [
      { name: "a", transition: "none" },
      { name: "d", transition: "stack", sends: { by: "render", how: "redirect", to: "/e", ms: 307 } },
      { name: "e", transition: "stack" },
    ],
    moves: [
      { after: "rest", does: "push", to: "/d" },
      { after: 100, does: "back" },
      { after: 0, does: "shallow", query: "q=1" },
    ],
  },
  "a back to a page a link laid, which leaves by itself over a page its route keeps": {
    opensOn: "/c",
    pages: [
      { name: "a", transition: "stack", sends: { by: "effect", how: "replace", to: "/c", ms: 0 } },
      { name: "b", transition: "stack", sends: { by: "effect", how: "replace", to: "/c", ms: 0 } },
      { name: "c", transition: "none", cache: true },
      { name: "d", transition: "stack", stackOn: "/a" },
    ],
    moves: [
      { after: "rest", does: "replace", to: "/c?q=1" },
      { after: "rest", does: "push", to: "/b" },
      { after: "rest", does: "browserBack" },
      { after: "rest", does: "link", to: "/d" },
    ],
  },
  "a kept tab pressed after two backs, before the browser has made the first": {
    opensOn: "/c",
    pages: [
      { name: "a", transition: "stack" },
      { name: "b", transition: "none", cache: true },
      { name: "c", transition: "none" },
    ],
    moves: [
      { after: "rest", does: "link", to: "/a" },
      { after: "rest", does: "push", to: "/b" },
      { after: "rest", does: "back" },
      { after: 0, does: "back" },
      { after: 1, does: "push", to: "/b" },
    ],
  },
  "an address written while a page pressed over waits for the back to land": {
    opensOn: "/c",
    pages: [
      { name: "a", transition: "stack" },
      { name: "c", transition: "stack", sends: { by: "guard", how: "redirect", to: "/d", ms: 307 } },
      { name: "d", transition: "stack" },
      { name: "e", transition: "none" },
    ],
    moves: [
      { after: 340, does: "push", to: "/e" },
      { after: "rest", does: "back" },
      { after: 0, does: "link", to: "/e" },
      { after: 1, does: "shallow", query: "q=2" },
    ],
  },
  "a page pressed in place of one that redirects in the same moment": {
    opensOn: "/a",
    pages: [
      { name: "a", transition: "none", guardMs: 0, sends: { by: "render", how: "redirect", to: "/e", ms: 0 } },
      { name: "b", transition: "stack" },
      { name: "e", transition: "stack" },
    ],
    moves: [{ after: 0, does: "replace", to: "/b" }],
  },
  "a page pressed right after the one on screen has redirected": {
    opensOn: "/d",
    pages: [
      { name: "a", transition: "stack" },
      { name: "d", transition: "stack", sends: { by: "guard", how: "redirect", to: "/e", ms: 0 } },
      { name: "e", transition: "none", drawMs: 0 },
    ],
    moves: [
      { after: 16, does: "link", to: "/d" },
      { after: 16, does: "replace", to: "/a" },
    ],
  },
  "a page under a layout that keeps, left before it was drawn and opened again": {
    opensOn: "/d",
    pages: [
      { name: "a", transition: "none", sends: { by: "layoutGuard", how: "redirect", to: "/c", ms: 0 } },
      { name: "c", transition: "none", sends: { by: "effect", how: "replace", to: "/d", ms: 0 } },
      { name: "d", transition: "none", isKept: true, guardMs: 0, layoutMs: 90 },
    ],
    moves: [{ after: 0, does: "link", to: "/a" }],
  },
  "a kept tab opened on another server while a page slides down over it": {
    opensOn: "/e",
    pages: [
      { name: "a", transition: "bottomUp" },
      { name: "b", transition: "none" },
      { name: "e", transition: "none", cache: true },
    ],
    moves: [
      { after: "rest", does: "push", to: "/b" },
      { after: "rest", does: "push", to: "/a" },
      { after: "rest", does: "browserBack" },
      { after: 16, does: "switch", to: "/e" },
    ],
  },
  "a page that redirects while a page pressed over a back waits": {
    opensOn: "/e",
    pages: [
      { name: "a", transition: "none", sends: { by: "guard", how: "redirect", to: "/e", ms: 0 } },
      { name: "b", transition: "stack", stackOn: "/a" },
      { name: "c", transition: "stack" },
      { name: "e", transition: "stack" },
    ],
    moves: [
      { after: "rest", does: "link", to: "/c" },
      { after: "rest", does: "browserBack" },
      { after: 30, does: "link", to: "/b" },
      { after: 60, does: "switch", to: "/a" },
    ],
  },
  "a back right after a kept tab was opened anew on another server": {
    opensOn: "/b",
    pages: [
      { name: "a", transition: "none" },
      { name: "b", transition: "none", sends: { by: "render", how: "redirect", to: "/e", ms: 0 } },
      { name: "c", transition: "none" },
      { name: "e", transition: "none", cache: true },
    ],
    moves: [
      { after: "rest", does: "push", to: "/c" },
      { after: "rest", does: "replace", to: "/e" },
      { after: "rest", does: "switch", to: "/e" },
      { after: 10, does: "browserBack" },
    ],
  },
  "an address written as the browser's own back lands on another page": {
    opensOn: "/a",
    pages: [
      { name: "a", transition: "stack" },
      { name: "b", transition: "stack" },
      { name: "c", transition: "none", cache: true, stackOn: "/b", cleansMs: 0 },
    ],
    moves: [
      { after: "rest", does: "launch", to: "/c" },
      { after: "rest", does: "replace", to: "/c?q=1" },
      { after: 0, does: "browserBack" },
    ],
  },
  "a page that leaves by itself under the one a back leads to": {
    opensOn: "/a",
    pages: [
      { name: "a", transition: "stack", sends: { by: "render", how: "replace", to: "/b", ms: 0 } },
      { name: "b", transition: "stack", sends: { by: "effect", how: "replace", to: "/d", ms: 0 } },
      { name: "d", transition: "stack", sends: { by: "effect", how: "replace", to: "/e", ms: 0 } },
      { name: "e", transition: "none", cache: true },
    ],
    moves: [
      { after: 0, does: "launch", to: "/e" },
      { after: "rest", does: "push", to: "/d" },
      { after: "rest", does: "switch", to: "/b" },
      { after: "rest", does: "switch" },
    ],
  },
  "a link called off by a press on the page it was opened over, which leaves by itself": {
    opensOn: "/a",
    pages: [
      { name: "a", transition: "none", sends: { by: "layoutGuard", how: "replace", to: "/b", ms: 0 } },
      { name: "b", transition: "stack" },
      { name: "e", transition: "stack" },
    ],
    moves: [
      { after: 10, does: "link", to: "/e" },
      { after: 16, does: "replace", to: "/a" },
    ],
  },
  "two backs at once, over a page that redirects late": {
    opensOn: "/d",
    pages: [
      { name: "a", transition: "stack", sends: { by: "guard", how: "redirect", to: "/c", ms: 307 } },
      { name: "b", transition: "none", stackOn: "/a" },
      { name: "c", transition: "stack" },
      { name: "d", transition: "none" },
    ],
    moves: [
      { after: "rest", does: "link", to: "/b" },
      { after: "rest", does: "back" },
      { after: 1, does: "back" },
    ],
  },
  "two addresses written one after the other during a back": {
    opensOn: "/d",
    pages: [
      { name: "a", transition: "stack" },
      { name: "d", transition: "stack", sends: { by: "guard", how: "redirect", to: "/e", ms: 307 } },
      { name: "e", transition: "none", cache: true },
    ],
    moves: [
      { after: "rest", does: "link", to: "/d" },
      { after: "rest", does: "back" },
      { after: 1, does: "shallow", query: "q=1" },
      { after: 0, does: "shallow", query: "q=2" },
    ],
  },
  "a page pressed twice, with an address written in the second press": {
    opensOn: "/d",
    pages: [
      { name: "a", transition: "stack" },
      { name: "c", transition: "stack" },
      { name: "d", transition: "none" },
    ],
    moves: [
      { after: "rest", does: "replace", to: "/c" },
      { after: 1, does: "push", to: "/c", and: { does: "shallow", query: "q=2", by: "effect" } },
    ],
  },
  "an address written while a navigation guard thinks about the page pressed": {
    opensOn: "/c",
    pages: [
      { name: "a", transition: "stack" },
      { name: "c", transition: "stack" },
      { name: "e", transition: "none" },
    ],
    moves: [
      { after: "rest", does: "push", to: "/e" },
      { after: 10, does: "shallow", query: "q=1" },
    ],
    asksMs: 150,
  },
  "an address written in the press that opened a kept tab at once": {
    opensOn: "/d",
    pages: [
      { name: "a", transition: "none" },
      { name: "d", transition: "none" },
      { name: "e", transition: "none", cache: true },
    ],
    moves: [
      { after: "rest", does: "push", to: "/e" },
      { after: "rest", does: "push", to: "/d" },
      { after: "rest", does: "push", to: "/e", and: { does: "shallow", query: "q=1", by: "handler" } },
    ],
  },
  "a page opened as the one on screen is about to redirect": {
    opensOn: "/a",
    pages: [
      { name: "a", transition: "stack" },
      { name: "b", transition: "none" },
      { name: "c", transition: "stack", guardMs: 5, sends: { by: "render", how: "redirect", to: "/d", ms: 0 } },
      { name: "d", transition: "stack", sends: { by: "guard", how: "redirect", to: "/e", ms: 153 } },
      { name: "e", transition: "stack" },
    ],
    moves: [
      { after: "rest", does: "launch", to: "/c" },
      { after: 450, does: "push", to: "/b", by: "timer" },
    ],
  },
  "a link the page on screen asks for as well while a navigation guard thinks": {
    opensOn: "/e",
    pages: [
      { name: "a", transition: "stack" },
      { name: "b", transition: "stack" },
      { name: "c", transition: "stack" },
      { name: "d", transition: "stack" },
      { name: "e", transition: "stack" },
    ],
    moves: [
      { after: "rest", does: "push", to: "/b" },
      { after: 200, does: "push", to: "/c" },
      { after: 100, does: "link", to: "/d" },
      { after: 0, does: "push", to: "/d", by: "timer" },
    ],
    asksMs: 5,
  },
  "a link pressed while the browser's own back waits for a navigation guard": {
    opensOn: "/d",
    pages: [
      { name: "a", transition: "none" },
      { name: "c", transition: "none" },
      { name: "d", transition: "stack" },
      { name: "e", transition: "stack" },
    ],
    moves: [
      { after: "rest", does: "link", to: "/c" },
      { after: "rest", does: "browserBack" },
      { after: 0, does: "link", to: "/e" },
    ],
    asksMs: 0,
  },
  "a page pressed while the browser undoes a back a navigation guard thinks about": {
    opensOn: "/a",
    pages: [
      { name: "a", transition: "none" },
      { name: "b", transition: "none" },
      { name: "e", transition: "stack" },
    ],
    moves: [
      { after: "rest", does: "link", to: "/e" },
      { after: 380, does: "browserBack" },
      { after: 1, does: "push", to: "/b" },
    ],
    asksMs: 0,
  },
  "an address written in a press while the browser undoes its step forward": {
    opensOn: "/b",
    pages: [
      { name: "a", transition: "none" },
      { name: "b", transition: "none" },
      { name: "c", transition: "stack" },
      { name: "e", transition: "none" },
    ],
    moves: [
      { after: "rest", does: "push", to: "/c" },
      { after: "rest", does: "back" },
      { after: "rest", does: "browserForward" },
      { after: 1, does: "replace", to: "/e", and: { does: "shallow", query: "q=2", by: "effect" } },
    ],
    asksMs: 0,
  },
  "a link pressed to a page that redirects at once, with a page under it": {
    opensOn: "/b",
    pages: [
      { name: "a", transition: "stack" },
      { name: "b", transition: "stack" },
      { name: "c", transition: "stack", stackOn: "/a", sends: { by: "render", how: "redirect", to: "/d", ms: 0 } },
      { name: "d", transition: "stack" },
    ],
    moves: [{ after: "rest", does: "link", to: "/c", by: "button" }],
  },
  "a page opened while a back slides the one before it away": {
    opensOn: "/a",
    pages: [
      { name: "a", transition: "stack" },
      { name: "b", transition: "stack" },
      { name: "c", transition: "stack" },
    ],
    moves: [
      { after: "rest", does: "push", to: "/b" },
      { after: "rest", does: "back" },
      { after: 50, does: "push", to: "/c" },
    ],
  },
  "a page whose guard sends on within the press of a link keeps the pages the link lays": {
    opensOn: "/a",
    pages: [
      { name: "a", transition: "none", sends: { by: "guard", how: "replace", to: "/e", ms: 0 } },
      { name: "b", transition: "none" },
      { name: "c", transition: "stack", stackOn: "/b" },
      { name: "e", transition: "none", stackOn: "/b", guardMs: 0 },
    ],
    moves: [
      { after: 16, does: "replace", to: "/a?q=1" },
      { after: 0, does: "link", to: "/c" },
    ],
  },
  "an address written in a press on a page that a redirect takes off the screen in that moment": {
    opensOn: "/c",
    pages: [
      { name: "a", transition: "none" },
      { name: "b", transition: "none" },
      { name: "c", transition: "none", sends: { by: "layoutGuard", how: "redirect", to: "/e", ms: 0 } },
      { name: "d", transition: "none", sends: { by: "render", how: "redirect", to: "/e", ms: 0 } },
      { name: "e", transition: "none", cache: true },
    ],
    moves: [
      { after: "rest", does: "switch", to: "/b" },
      { after: "rest", does: "replace", to: "/d" },
      { after: 1, does: "push", to: "/a", and: { does: "shallow", query: "q=2", by: "handler" } },
    ],
  },
  "an address written in the press of a back from a page that a redirect takes off the screen in that moment": {
    opensOn: "/c",
    pages: [
      { name: "a", transition: "none" },
      { name: "b", transition: "none" },
      { name: "c", transition: "none" },
      { name: "d", transition: "none", sends: { by: "render", how: "redirect", to: "/e", ms: 0 } },
      { name: "e", transition: "none", cache: true },
    ],
    moves: [
      { after: "rest", does: "push", to: "/e" },
      { after: "rest", does: "push", to: "/b" },
      { after: "rest", does: "replace", to: "/d" },
      { after: 1, does: "back", and: { does: "shallow", query: "q=2", by: "handler" } },
    ],
  },
  "a back pressed twice over a page on its way, which a navigation guard is asked about once": {
    opensOn: "/e",
    pages: [
      { name: "a", transition: "stack" },
      { name: "c", transition: "stack" },
      { name: "d", transition: "stack" },
      { name: "e", transition: "stack" },
    ],
    moves: [
      { after: "rest", does: "launch", to: "/c" },
      { after: "rest", does: "replace", to: "/d" },
      { after: 30, does: "back" },
      { after: 0, does: "back" },
    ],
    asksMs: 0,
  },
  "a page that redirects as the browser goes back to it, which it goes forward from again before the back has landed": {
    opensOn: "/d",
    pages: [
      { name: "a", transition: "stack", sends: { by: "render", how: "redirect", to: "/b", ms: 0 } },
      { name: "b", transition: "none" },
      { name: "d", transition: "stack" },
      { name: "e", transition: "stack", stackOn: "/a" },
    ],
    moves: [
      { after: "rest", does: "link", to: "/e" },
      { after: "rest", does: "browserBack" },
      { after: 340, does: "browserForward" },
    ],
  },
  "an address written during a back by the page being left, after the app has changed its server": {
    opensOn: "/b",
    pages: [
      { name: "a", transition: "none" },
      { name: "b", transition: "none" },
      { name: "c", transition: "bottomUp" },
      { name: "d", transition: "stack" },
    ],
    moves: [
      { after: "rest", does: "push", to: "/d", and: { does: "replace", to: "/c", by: "effect" } },
      { after: "rest", does: "back" },
      { after: 200, does: "switch", to: "/d" },
      { after: 0, does: "shallow", query: "q=1", by: "button" },
    ],
  },
  "a page the browser goes forward to again in the moment its back has landed": {
    opensOn: "/d",
    pages: [
      { name: "a", transition: "none" },
      { name: "b", transition: "none", sends: { by: "effect", how: "replace", to: "/c", ms: 0 } },
      { name: "c", transition: "stack" },
      { name: "d", transition: "stack" },
    ],
    moves: [
      { after: "rest", does: "push", to: "/b" },
      { after: "rest", does: "back" },
      { after: 60, does: "back" },
      { after: 10, does: "browserBack" },
      { after: 380, does: "browserForward" },
    ],
    asksMs: 90,
  },
  "an address written while the browser undoes a step forward a navigation guard has let through": {
    opensOn: "/e",
    pages: [
      { name: "a", transition: "none" },
      { name: "e", transition: "stack" },
    ],
    moves: [
      { after: "rest", does: "launch", to: "/e" },
      { after: "rest", does: "back" },
      { after: "rest", does: "browserForward" },
      { after: 1, does: "shallow", query: "q=1" },
    ],
    asksMs: 0,
  },
  "an address written in the press of a back before the browser has made the last one": {
    opensOn: "/e",
    pages: [
      { name: "a", transition: "none" },
      { name: "c", transition: "none", stackOn: "/a" },
      { name: "e", transition: "none" },
    ],
    moves: [
      { after: "rest", does: "link", to: "/c" },
      { after: "rest", does: "back" },
      { after: 1, does: "back", and: { does: "shallow", query: "q=1", by: "effect" } },
    ],
  },
  "an address written in the press of a back that waits, as the browser has come back to the page": {
    opensOn: "/c",
    pages: [
      { name: "a", transition: "none" },
      { name: "c", transition: "stack" },
    ],
    moves: [
      { after: "rest", does: "launch", to: "/c" },
      { after: "rest", does: "browserBack" },
      { after: 30, does: "browserForward" },
      { after: 10, does: "back", and: { does: "shallow", query: "q=1", by: "handler" } },
    ],
  },
  "a page that leaves by itself during a back from it, over which a link was pressed that leads back to it": {
    opensOn: "/c",
    pages: [
      { name: "a", transition: "none" },
      { name: "b", transition: "stack", sends: { by: "guard", how: "redirect", to: "/c", ms: 43 } },
      { name: "c", transition: "fade" },
      { name: "d", transition: "stack" },
    ],
    moves: [
      { after: "rest", does: "launch", to: "/c" },
      { after: "rest", does: "back" },
      { after: 30, does: "link", to: "/b" },
      { after: 0, does: "replace", to: "/d", by: "timer" },
    ],
  },
  "an address written during a back over a page that waits for it, after the app has changed its server": {
    opensOn: "/d",
    pages: [
      { name: "a", transition: "none", sends: { by: "guard", how: "redirect", to: "/d", ms: 0 } },
      { name: "d", transition: "stack" },
      { name: "e", transition: "stack" },
    ],
    moves: [
      { after: "rest", does: "link", to: "/e" },
      { after: "rest", does: "back" },
      { after: 0, does: "push", to: "/a" },
      { after: 1, does: "switch" },
      { after: 340, does: "shallow", query: "q=1", by: "button" },
    ],
  },
  "an address written in the press of a page as the browser's own back slides away, behind a navigation guard": {
    opensOn: "/c",
    pages: [
      { name: "a", transition: "stack" },
      { name: "b", transition: "stack" },
      { name: "c", transition: "stack" },
      { name: "d", transition: "none" },
    ],
    moves: [
      { after: "rest", does: "link", to: "/b" },
      { after: "rest", does: "browserBack" },
      { after: 30, does: "push", to: "/d", and: { does: "shallow", query: "q=2", by: "handler" } },
    ],
    asksMs: 0,
  },
  "a link a navigation guard thinks about as the second of two changes of the server is asked for": {
    opensOn: "/e",
    pages: [
      { name: "a", transition: "stack" },
      { name: "b", transition: "stack" },
      { name: "e", transition: "none" },
    ],
    moves: [
      { after: "rest", does: "push", to: "/b" },
      { after: "rest", does: "switch", to: "/b" },
      { after: 30, does: "switch", to: "/b" },
      { after: 30, does: "back" },
      { after: 450, does: "link", to: "/b" },
    ],
    asksMs: 90,
  },
  "a link pressed to the page the one on screen leaves for by itself, once the visitor is back on it": {
    opensOn: "/d",
    pages: [
      { name: "a", transition: "none" },
      { name: "c", transition: "none" },
      { name: "d", transition: "none" },
      { name: "e", transition: "none", layoutMs: 40 },
    ],
    moves: [
      { after: "rest", does: "link", to: "/e" },
      { after: 30, does: "replace", to: "/c", by: "timer" },
      { after: "rest", does: "back" },
      { after: 10, does: "link", to: "/c" },
    ],
  },
  "a page that redirects, opened on another server while a page pressed waits for a slide to end": {
    opensOn: "/a",
    pages: [
      { name: "a", transition: "stack", sends: { by: "layoutGuard", how: "redirect", to: "/d", ms: 0 } },
      { name: "b", transition: "none" },
      { name: "d", transition: "stack" },
    ],
    moves: [
      { after: 100, does: "link", to: "/b" },
      { after: 30, does: "push", to: "/d" },
      { after: 60, does: "switch", to: "/a" },
    ],
  },
  "a browser's back in the frame an app's back has landed in, over a page that slides": {
    opensOn: "/b",
    pages: [
      { name: "a", transition: "stack" },
      { name: "b", transition: "stack" },
      { name: "d", transition: "stack", stackOn: "/b" },
    ],
    moves: [
      { after: "rest", does: "launch", to: "/a" },
      { after: "rest", does: "link", to: "/d" },
      { after: "rest", does: "back" },
      { after: 340, does: "refresh" },
      { after: 30, does: "browserBack" },
    ],
  },
  "an address a button writes on a page being left, which drops the page pressed there just before": {
    opensOn: "/d",
    pages: [
      { name: "a", transition: "stack" },
      { name: "b", transition: "stack" },
      { name: "d", transition: "stack" },
    ],
    moves: [
      { after: "rest", does: "launch", to: "/b" },
      { after: "rest", does: "back" },
      { after: 10, does: "replace", to: "/b" },
      { after: 1, does: "shallow", query: "q=2", by: "button" },
      { after: "rest", does: "browserForward" },
    ],
  },
  "a browser's back beside the app's own, which the browser goes forward from again before either has landed": {
    opensOn: "/a",
    pages: [
      { name: "a", transition: "none", cache: true, layoutMs: 40 },
      { name: "b", transition: "bottomUp" },
    ],
    moves: [
      { after: 16, does: "push", to: "/b" },
      { after: "rest", does: "back" },
      { after: 0, does: "browserBack" },
      { after: 30, does: "link", to: "/a" },
      { after: 0, does: "browserForward" },
    ],
  },
  "a link to another address of the page that the second of two changes of the server has just opened": {
    opensOn: "/e",
    pages: [
      { name: "a", transition: "stack" },
      { name: "b", transition: "fade" },
      { name: "e", transition: "none" },
    ],
    moves: [
      { after: "rest", does: "push", to: "/b" },
      { after: "rest", does: "switch", to: "/b" },
      { after: 30, does: "switch", to: "/b" },
      { after: 30, does: "back" },
      { after: 450, does: "link", to: "/b?q=1" },
    ],
    asksMs: 90,
  },
  "a browser's back with nothing behind it yet, as a navigation guard thinks about the first page opened": {
    opensOn: "/a",
    pages: [
      { name: "a", transition: "stack" },
      { name: "b", transition: "stack" },
      { name: "e", transition: "stack" },
    ],
    moves: [
      { after: "rest", does: "back" },
      { after: 1, does: "push", to: "/b" },
      { after: 200, does: "link", to: "/e" },
      { after: 30, does: "browserBack" },
    ],
    asksMs: 90,
  },
  "an address written in the press of a link by a page being left, which another page had led to": {
    opensOn: "/d",
    pages: [
      { name: "a", transition: "stack" },
      { name: "d", transition: "none", cache: true, sends: { by: "layoutGuard", how: "redirect", to: "/e", ms: 0 } },
      { name: "e", transition: "stack" },
    ],
    moves: [
      { after: "rest", does: "push", to: "/d" },
      { after: 340, does: "back" },
      { after: 10, does: "link", to: "/e", and: { does: "shallow", query: "q=2", by: "handler" } },
      { after: "rest", does: "browserForward" },
    ],
  },
  "a page's own push to its address during a back from it to the same page under another address": {
    opensOn: "/a",
    pages: [
      { name: "a", transition: "stack", sends: { by: "guard", how: "redirect", to: "/c", ms: 0 } },
      { name: "b", transition: "stack", sends: { by: "effect", how: "replace", to: "/c", ms: 0 } },
      { name: "c", transition: "stack" },
      { name: "e", transition: "stack" },
    ],
    moves: [
      { after: "rest", does: "push", to: "/b", and: { does: "shallow", query: "q=2", by: "handler" } },
      { after: "rest", does: "push", to: "/e" },
      { after: "rest", does: "back" },
      { after: "rest", does: "back" },
      { after: 10, does: "replace", to: "/a", and: { does: "shallow", query: "q=1", by: "handler" } },
      { after: 200, does: "push", to: "/c", by: "timer" },
    ],
  },
  "a page that goes back by itself as the app's back brings it to the front": {
    opensOn: "/b",
    pages: [
      { name: "a", transition: "none", goesBackMs: 0 },
      { name: "b", transition: "stack" },
      { name: "c", transition: "none", stackOn: "/a" },
    ],
    moves: [{ after: "rest", does: "link", to: "/c" }],
  },
  "a page that goes back by itself as the browser's back brings it to the front": {
    opensOn: "/d",
    pages: [
      { name: "a", transition: "stack" },
      { name: "c", transition: "none", goesBackMs: 0 },
      { name: "d", transition: "stack" },
      { name: "e", transition: "stack", stackOn: "/c" },
    ],
    moves: [
      { after: "rest", does: "link", to: "/e" },
      { after: "rest", does: "browserBack" },
    ],
  },
  "a page that goes back by itself as the browser's forward opens it again": {
    opensOn: "/b",
    pages: [
      { name: "a", transition: "stack" },
      { name: "b", transition: "none" },
      { name: "e", transition: "none", cache: true, goesBackMs: 0 },
    ],
    moves: [
      { after: "rest", does: "launch", to: "/e" },
      { after: "rest", does: "browserForward" },
    ],
  },
  "a page and one in its place asked for in one press, as a navigation guard thinks about an address written before": {
    opensOn: "/d",
    pages: [
      { name: "a", transition: "none" },
      { name: "c", transition: "stack" },
      { name: "d", transition: "none" },
    ],
    moves: [
      { after: "rest", does: "shallow", query: "q=2" },
      { after: 1, does: "push", to: "/c", and: { does: "replace", to: "/d", by: "handler" } },
    ],
    asksMs: 5,
  },
  "a page that goes back by itself, passed from one of its entries to the next with its route keeping it": {
    opensOn: "/d",
    pages: [
      { name: "a", transition: "stack" },
      { name: "c", transition: "none" },
      { name: "d", transition: "stack", sends: { by: "effect", how: "replace", to: "/e", ms: 0 } },
      { name: "e", transition: "none", cache: true, goesBackMs: 0 },
    ],
    moves: [
      { after: "rest", does: "link", to: "/c" },
      { after: "rest", does: "replace", to: "/e" },
      { after: "rest", does: "browserForward" },
      { after: "rest", does: "push", to: "/c" },
      { after: "rest", does: "switch", to: "/d" },
    ],
  },
  "a page that goes back by itself just as the page pressed on it slides in": {
    opensOn: "/b",
    pages: [
      { name: "a", transition: "none" },
      { name: "b", transition: "none", drawMs: 40, goesBackMs: 43 },
      { name: "c", transition: "stack" },
    ],
    moves: [
      { after: 0, does: "push", to: "/c" },
      { after: "rest", does: "browserForward" },
    ],
  },
  "a page that goes back by itself after it was left, as a navigation guard thinks about the page pressed next": {
    opensOn: "/e",
    pages: [
      { name: "a", transition: "stack" },
      { name: "b", transition: "stack", goesBackMs: 307 },
      { name: "c", transition: "stack" },
      { name: "e", transition: "stack" },
    ],
    moves: [
      { after: "rest", does: "shallow", query: "q=1" },
      { after: 100, does: "replace", to: "/b" },
      { after: 380, does: "replace", to: "/e" },
      { after: 200, does: "replace", to: "/c" },
    ],
    asksMs: 150,
  },
  "a page an app opens on that redirects, and two moves of its own code before that one has slid in": {
    opensOn: "/a",
    pages: [
      { name: "a", transition: "stack", sends: { by: "render", how: "redirect", to: "/b", ms: 0 } },
      { name: "b", transition: "stack" },
      { name: "c", transition: "none" },
      { name: "d", transition: "stack" },
    ],
    moves: [
      { after: 340, does: "push", to: "/d", by: "timer" },
      { after: 30, does: "replace", to: "/c", by: "timer" },
    ],
  },
  "a change of server given up for an address on the page, which that page writes anew as it is asked again": {
    opensOn: "/d",
    pages: [
      { name: "c", transition: "none", guardMs: 90 },
      { name: "d", transition: "stack" },
    ],
    moves: [
      { after: "rest", does: "switch", to: "/c" },
      { after: 30, does: "shallow", query: "q=1", by: "button" },
      { after: 30, does: "shallow", query: "" },
    ],
  },
  "an address the visitor writes in the moment of a link whose page leads back to a tab": {
    opensOn: "/d",
    pages: [
      { name: "a", transition: "stack" },
      { name: "c", transition: "none", sends: { by: "guard", how: "replace", to: "/d", ms: 0 } },
      { name: "d", transition: "none", cache: true },
      { name: "e", transition: "stack" },
    ],
    moves: [
      { after: "rest", does: "push", to: "/e" },
      { after: "rest", does: "push", to: "/c" },
      { after: 0, does: "shallow", query: "q=1", by: "button" },
    ],
  },
  "a link to the page on screen, pressed as the browser is about to make a back a navigation guard let through": {
    opensOn: "/a",
    pages: [
      { name: "a", transition: "none" },
      { name: "b", transition: "stack" },
    ],
    moves: [
      { after: "rest", does: "push", to: "/b" },
      { after: "rest", does: "browserBack" },
      { after: 1, does: "switch" },
      { after: 0, does: "push", to: "/b" },
    ],
    asksMs: 0,
  },
  "a link pressed as a page goes back by itself to one that leaves by itself": {
    opensOn: "/c",
    pages: [
      { name: "a", transition: "stack", sends: { by: "effect", how: "replace", to: "/c", ms: 0 } },
      { name: "b", transition: "stack", layoutMs: 150, goesBackMs: 0 },
      { name: "c", transition: "stack" },
      { name: "d", transition: "stack" },
    ],
    moves: [
      { after: "rest", does: "launch", to: "/b" },
      { after: 450, does: "link", to: "/d" },
    ],
  },
  "a back over the pages a page that goes back by itself has led to": {
    opensOn: "/c",
    pages: [
      { name: "a", transition: "stack", sends: { by: "effect", how: "replace", to: "/d", ms: 0 } },
      { name: "c", transition: "stack", goesBackMs: 43 },
      { name: "d", transition: "stack", sends: { by: "effect", how: "replace", to: "/e", ms: 0 } },
      { name: "e", transition: "stack" },
    ],
    moves: [
      { after: 20, does: "launch", to: "/c" },
      { after: 700, does: "back" },
    ],
  },
  "a page a launch opened that leaves by itself, taken off by the late back of the page before it": {
    opensOn: "/e",
    pages: [
      { name: "a", transition: "stack" },
      { name: "b", transition: "none", sends: { by: "effect", how: "replace", to: "/c", ms: 153 } },
      { name: "c", transition: "stack" },
      { name: "e", transition: "fade", drawMs: 90, goesBackMs: 43 },
    ],
    moves: [{ after: 100, does: "launch", to: "/b" }],
  },
  "behind a navigation guard, a link whose page would send on to one that goes back by itself": {
    opensOn: "/a",
    pages: [
      { name: "a", transition: "none" },
      {
        name: "c",
        transition: "none",
        cache: true,
        drawMs: 150,
        sends: { by: "guard", how: "replace", to: "/e", ms: 0 },
      },
      { name: "e", transition: "none", goesBackMs: 0 },
    ],
    moves: [{ after: "rest", does: "link", to: "/c" }],
    asksMs: 0,
  },
  "a kept page that goes back by itself in the moment it has written its address": {
    opensOn: "/b",
    pages: [
      { name: "b", transition: "stack" },
      { name: "c", transition: "none" },
      { name: "d", transition: "none" },
      { name: "e", transition: "none", cache: true, stackOn: "/d", goesBackMs: 7 },
    ],
    moves: [
      { after: "rest", does: "push", to: "/c" },
      { after: "rest", does: "replace", to: "/e" },
      { after: "rest", does: "link", to: "/e" },
      { after: 0, does: "shallow", query: "q=1" },
    ],
  },
  "a back in the moment a page just left for another sends on by itself": {
    opensOn: "/e",
    pages: [
      { name: "a", transition: "none", sends: { by: "effect", how: "replace", to: "/c", ms: 7 } },
      { name: "c", transition: "stack" },
      { name: "e", transition: "none", cache: true },
    ],
    moves: [
      { after: "rest", does: "push", to: "/a" },
      { after: 16, does: "replace", to: "/e" },
      { after: 16, does: "back" },
    ],
  },
  "a page pressed as the browser's step a guard has let through is made again": {
    opensOn: "/b",
    asksMs: 0,
    pages: [
      { name: "a", transition: "none" },
      { name: "b", transition: "stack" },
      { name: "d", transition: "none" },
    ],
    moves: [
      { after: "rest", does: "link", to: "/d" },
      { after: "rest", does: "back" },
      { after: "rest", does: "browserForward" },
      { after: 5, does: "push", to: "/a" },
    ],
  },
};

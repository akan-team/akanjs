/**
 * What a deploy of the app alone brings, as changes to the files of `sides/`: a field of the store, a text and an
 * endpoint a component reads, and the class of an element. The framework and the packages stay as they are.
 */
export const nextCode: readonly (readonly [file: string, from: string, to: string])[] = [
  ["lib/parcel/parcel.store.ts", "sent: 0,", 'sent: 0,\n  lastShelf: "none",'],
  ["lib/parcel/parcel.store.ts", "+ 1 });", "+ 1, lastShelf: shelf });"],
  [
    "lib/parcel/parcel.signal.ts",
    "  whichSide: ",
    '  whichNext: query(String, { guards: [Public] }).exec(() => "next"),\n  whichSide: ',
  ],
  [
    "lib/parcel/parcel.dictionary.ts",
    "    whichSide: ",
    '    whichNext: fn(["whichNext", "whichNext"]).desc(["whichNext", "whichNext"]),\n    whichSide: ',
  ],
  ["lib/parcel/parcel.dictionary.ts", ".translate({})", '.translate({ nextWord: ["the next word", "the next word"] })'],
  ["lib/parcel/Parcel.Zone.tsx", "Parcel, st }", "Parcel, st, usePage }"],
  [
    "lib/parcel/Parcel.Zone.tsx",
    '<p id="tally">{sent}</p>',
    '<p id="tally">{[sent, st.use.lastShelf(), usePage().l("parcel.nextWord")].join(" ")}</p>',
  ],
  ["lib/parcel/Parcel.Zone.tsx", "      sent {sent}", "      handed in {sent}"],
  ["page/_layout.tsx", '<nav id="nav"', '<nav id="nav" className="pt-7"'],
];

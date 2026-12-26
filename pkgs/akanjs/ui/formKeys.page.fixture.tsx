"use client";
import { type Dayjs, dayjs } from "akanjs/base";
import { registerClientRuntime } from "akanjs/client";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { nameOf, roleOf } from "../test/ui/accessible";
import { DatePicker } from "./DatePicker";
import { Field } from "./Field";
import { Select } from "./Select";

declare global {
  var formState: () => {
    flavor: string | null;
    toppings: string[];
    day: string | null;
    period: (string | null)[];
    due: string | null;
    amount: string;
  };
  var heard: (element: Element) => string;
}
globalThis.heard = (element) => `${roleOf(element)} ${nameOf(element)}`;

const l = Object.assign(
  (key: string, param: Record<string, unknown> = {}) => [key, ...Object.values(param)].join(" "),
  {
    _: (key: string) => key,
    trans: (translation: Record<string, string>) => translation.en,
  },
);
registerClientRuntime({ usePage: () => ({ path: "/", lang: "en", l }), msg: {}, fetch: {} } as never);

const textOf = (day: Dayjs | null) => day?.format("YYYY-MM-DD") ?? null;

const Page = () => {
  const [flavor, setFlavor] = useState<string | null>(null);
  const [toppings, setToppings] = useState<string[]>(["nuts"]);
  const [day, setDay] = useState<Dayjs | null>(dayjs("2026-01-02"));
  const [from, setFrom] = useState<Dayjs | null>(dayjs("2026-01-02"));
  const [to, setTo] = useState<Dayjs | null>(dayjs("2026-01-03"));
  const [due, setDue] = useState<Dayjs | null>(dayjs("2026-03-15"));
  const [amount, setAmount] = useState<number | null>(null);
  globalThis.formState = () => ({
    flavor,
    toppings,
    day: textOf(day),
    period: [textOf(from), textOf(to)],
    due: textOf(due),
    amount: String(amount),
  });
  return (
    <>
      <Field label="Flavor">
        <Select<string | null> nullable value={flavor} options={["vanilla", "mint", "melon"]} onChange={setFlavor} />
      </Field>
      <Select
        label="Toppings"
        multiple
        searchable
        value={toppings}
        options={["nuts", "honey", "mango"]}
        onChange={setToppings}
      />
      <Field.Date nullable label="Day" value={day} onChange={setDay} />
      <Field.DateRange nullable label="Period" from={from} to={to} onChangeFrom={setFrom} onChangeTo={setTo} />
      <DatePicker aria-label="Due" value={due} onChange={setDue} />
      <Field.Number nullable label="Amount" max={5000} value={amount} onChange={setAmount} />
    </>
  );
};

createRoot(document.body.appendChild(document.createElement("div"))).render(<Page />);

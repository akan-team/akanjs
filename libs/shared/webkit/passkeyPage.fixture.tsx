"use client";
import { usePasskey } from "akanjs/webkit";
import { createRoot } from "react-dom/client";

const page = globalThis as unknown as {
  passkey: ReturnType<typeof usePasskey>;
  answers: unknown[];
  answer: (act: Promise<unknown>) => void;
};

const Page = () => {
  page.passkey = usePasskey();
  return <input name="username" autoComplete="username webauthn" />;
};

page.answers = [];
page.answer = (act) =>
  void act.then(
    (value) => page.answers.push({ value }),
    ({ code }: { code?: string }) => page.answers.push({ code }),
  );
const root = document.getElementById("root");
if (root) createRoot(root).render(<Page />);

"use client";
import { st, usePage } from "@libs/shared/client";
import { Field, Layout } from "akanjs/ui";

interface GeneralProps {
  className?: string;
}
export const General = ({ className }: GeneralProps) => {
  const { l } = usePage();
  const passkeyForm = st.use.passkeyForm();
  return (
    <Layout.Template className={className}>
      <Field.Text label={l("passkey.name")} value={passkeyForm.name} onChange={st.do.setNameOnPasskey} maxlength={40} />
    </Layout.Template>
  );
};

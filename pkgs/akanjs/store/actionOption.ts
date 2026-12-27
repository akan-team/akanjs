export interface ErrorReportOption {
  /** Called with the failed request's dictionary key, as a `Button`'s `onError` takes it; the action still rejects. */
  onError?: (key: string) => void;
}
export interface CreateOption<Full extends { id: string }> extends ErrorReportOption {
  path?: string;
  modal?: string;
  sliceName?: string;
  /**
   * An update of a form is refused once, with `base.error.changedWhileEditing`, when someone else has changed a field that
   * it changes too. The form stays open, and saving it again replaces their value.
   */
  refuseOverwrite?: boolean;
  onSuccess?: (model: Full) => void | Promise<void>;
}
export interface NewOption {
  modal?: string;
  setDefault?: boolean;
  sliceName?: string;
  /** Built by the shell from the raw seed (merged date defaults would rotate the key). Absent means no draft. */
  draftScope?: string;
  /** Passed by the shell with a whole model as `partial`: the fields its seed named, the rest being the model's own. */
  seeded?: readonly string[];
}
export interface EditOption {
  modal?: string | null;
  /** Built by the shell from the record id. Absent means no draft. */
  draftScope?: string;
}

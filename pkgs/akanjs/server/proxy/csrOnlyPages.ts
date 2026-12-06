export class CsrOnlyPages {
  //? Set by a server that answers every page with the CSR document: its boot matches routes on the `/:lang` segment,
  //? so each page is a CSR request, and sending the default locale's prefixed URL back would loop with that boot.
  static on = false;
}

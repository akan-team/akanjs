let region: HTMLElement | undefined;

export const announce = (text: string) => {
  if (!region?.isConnected) {
    //? An `<output>` is a live region by itself.
    region = document.body.appendChild(document.createElement("output"));
    region.className = "sr-only";
  }
  const output = region;
  //? Readers speak what changes in a region they already know, and stay silent about one that arrives filled.
  setTimeout(() => {
    output.textContent = text;
  }, 50);
};

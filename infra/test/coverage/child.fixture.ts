const [mode] = process.argv.slice(2);

const onlyWaits = () => {
  setInterval(() => {}, 1000);
  console.info("waiting");
};

if (mode === "handles") {
  process.on("SIGTERM", () => process.exit(7));
  onlyWaits();
} else if (mode === "waits") onlyWaits();

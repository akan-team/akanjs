import { OpsCommand } from "./opsCommand";

process.exit(await OpsCommand.run(process.argv.slice(3)));

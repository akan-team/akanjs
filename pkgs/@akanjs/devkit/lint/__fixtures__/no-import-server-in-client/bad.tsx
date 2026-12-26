import { TaskService } from "./task.service"; // @flag
import { TaskModel } from "./task.document"; // @flag
import { Admin } from "@libs/shared/srvkit"; // @flag
import { AkanServer } from "akanjs/server"; // @flag
import * as db from "../db"; // @flag
import { Err } from "../dict"; // @flag
export { AkanServer, Admin, db, Err, TaskModel, TaskService };
export { signWithVault } from "../srvkit/vault"; // @flag
export { type VaultOption, VaultApi } from "../srvkit/vaultApi"; // @flag
export * from "./task.service"; // @flag
export * as taskDocument from "./task.document"; // @flag
export const signLater = async () => (await import("../srvkit/vault")).signWithVault; // @flag

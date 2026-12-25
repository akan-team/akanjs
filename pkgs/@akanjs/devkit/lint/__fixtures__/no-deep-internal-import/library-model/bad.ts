import type { Member } from "@libs/crew/lib/__scalar/member/member.constant"; // @flag
import { File } from "@libs/shared/lib/file/file.constant"; // @flag
import { via } from "akanjs/constant";

export class TaskInput extends via((field) => ({ photo: field(File).optional() })) {}
export type TaskMember = Member;

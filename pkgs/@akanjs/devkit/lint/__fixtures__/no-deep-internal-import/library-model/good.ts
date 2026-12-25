import { cnst as shared } from "@libs/shared"; // @ok
import { via } from "akanjs/constant";
import { Place } from "../place/place.constant"; // @ok

export class TaskInput extends via((field) => ({ photo: field(shared.File).optional(), place: field(Place) })) {}

"use client";
import { Field as AkanField } from "akanjs/ui";
import { lazy } from "akanjs/webkit";
import type { ComponentProps } from "react";

import { Coordinate, Postcode } from "./LocationField";
import { File, Files, Img, Imgs } from "./UploadField";

//? The editor is most of a page's code, so a page that draws no rich text loads none of it.
const Rich = lazy(() => import("./RichField").then(({ RichField }) => RichField));

const Section = (props: ComponentProps<typeof AkanField>) => <AkanField {...props} />;

export const Field = Object.assign(Section, AkanField, { Rich, Coordinate, Postcode, Img, Imgs, File, Files });

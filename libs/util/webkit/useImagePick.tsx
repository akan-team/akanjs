"use client";
import { createContext, useContext } from "react";

export type ImagePick = (anchor: HTMLElement) => Promise<File | null>;

export const ImagePickContext = createContext<ImagePick | null>(null);

export const useImagePick = () => ({ pickImage: useContext(ImagePickContext) });

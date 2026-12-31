"use client";
import { cn, resolveServerUrl } from "akanjs/client";
import type { ProtoLightFile } from "akanjs/constant";
import { type ImgHTMLAttributes, useEffect, useMemo, useRef, useState } from "react";
import { serverBase } from "../client/resolveServerUrl";
import { emptyImageOf, optimizedImageAttrs, optimizedImageUrl } from "./optimizedImage";
import { type PictureBox, PictureWidth } from "./pictureWidth";
import { ServerPicture, type SmallerPicture } from "./serverPicture";

type CsrImageProps = Omit<ImgHTMLAttributes<HTMLImageElement>, "alt" | "src"> & {
  src?: string;
  alt?: string;
  file?: ProtoLightFile | { url: string; imageSize: [number, number]; abstractData?: string | null } | null;
  abstractData?: string | null;
  priority?: boolean;
  preload?: boolean;
  quality?: number;
  unoptimized?: boolean;
  fill?: boolean;
  placeholder?: string;
  blurDataURL?: string;
};

const defaultAbstractData =
  "data:image/gif;base64,iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFklEQVR42mN8//HLfwYiAOOoQvoqBABbWyZJf74GZgAAAABJRU5ErkJggg==";

/** The server's smaller copy of a picture, and the picture itself once that copy did not come. */
const useServerPicture = (address: string | null, box: PictureBox, quality: number | undefined) => {
  const [failed, setFailed] = useState<{ address: string; picture: SmallerPicture } | null>(null);
  const [sharper, setSharper] = useState<{ picture: SmallerPicture; width: number } | null>(null);
  const ref = useRef<HTMLImageElement>(null);
  const server = serverBase();
  //? Kept: a picture on the screen is not loaded again in full because the server refused others since.
  const picture = useMemo(() => (address ? ServerPicture.of(address) : null), [address, server]);
  const guess = useMemo(() => (picture ? PictureWidth.guess(box) : 0), [picture]);
  const isFailed = !!failed && failed.address === address;
  const smaller = isFailed ? null : picture;
  useEffect(() => {
    if (!ref.current || !smaller) return;
    return PictureWidth.watch(ref.current, { ...smaller, quality }, (width) => setSharper({ picture: smaller, width }));
  }, [smaller, quality]);
  const needed = sharper?.picture === smaller ? sharper?.width : undefined;
  return {
    ref,
    smaller,
    guess,
    needed,
    onLoad: () => {
      if (isFailed) ServerPicture.refused(failed.picture);
      else if (picture) ServerPicture.took(picture);
    },
    /** Whether the picture itself is drawn next, so this failure is nobody else's. */
    onError: () => {
      if (!address || !picture || isFailed) return false;
      setFailed({ address, picture });
      return true;
    },
  };
};

export const CsrImage = ({ src, alt, file, className, abstractData, ...props }: CsrImageProps) => {
  const address = src || file?.url || null;
  const [width, height] = [props.width ?? file?.imageSize[0], props.height ?? file?.imageSize[1]];
  const blurDataURL = abstractData ?? file?.abstractData ?? defaultAbstractData;
  const { priority, preload, quality, unoptimized, fill, placeholder, blurDataURL: _blurDataURL, ...csrProps } = props;
  const isOwn = unoptimized || !!props.srcSet || !!props.crossOrigin;
  const { ref, smaller, guess, needed, onLoad, onError } = useServerPicture(
    isOwn ? null : address,
    { width, height, imageSize: file?.imageSize },
    quality,
  );
  const attrs = !smaller
    ? { src: address ? resolveServerUrl(address) : emptyImageOf(width, height) }
    : props.sizes && !needed
      ? optimizedImageAttrs({ ...smaller, sizes: props.sizes, quality })
      : { src: optimizedImageUrl({ ...smaller, width: needed ?? guess, quality }) };
  return (
    <img
      ref={ref}
      data-src={blurDataURL}
      width={width}
      height={height}
      className={cn("object-cover", !address && "bg-muted", className)}
      alt={alt ?? "image"}
      {...csrProps}
      {...attrs}
      onLoad={(event) => {
        onLoad();
        props.onLoad?.(event);
      }}
      onError={(event) => {
        if (!onError()) props.onError?.(event);
      }}
    />
  );
};

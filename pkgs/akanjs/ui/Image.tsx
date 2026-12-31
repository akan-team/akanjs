import { cn } from "akanjs/client";
import { StoredFileUrl } from "akanjs/common";
import type { ProtoLightFile } from "akanjs/constant";
import type { ImgHTMLAttributes } from "react";
import { preload as preloadResource } from "react-dom";

import { CsrImage } from "./CsrImage";
import { emptyImageOf, optimizedImageAttrs } from "./optimizedImage";

type ImageLikeFile = ProtoLightFile | { url: string; imageSize: [number, number]; abstractData?: string | null } | null;

type NativeImageProps = Omit<ImgHTMLAttributes<HTMLImageElement>, "alt" | "src" | "srcSet"> & {
  fill?: boolean;
  /** Accepted for next/image compatibility; an `<img>` has no such attribute, so it draws nothing. */
  placeholder?: string;
  /** Accepted for next/image compatibility; an `<img>` has no such attribute, so it draws nothing. */
  blurDataURL?: string;
};

type AkanImageProps = NativeImageProps & {
  /** Takes precedence over `file.url`. */
  src?: string;
  file?: ImageLikeFile;
  /** Overrides `file.abstractData`, which no render path draws as a placeholder. */
  abstractData?: string | null;
  /** Defaults to "image". */
  alt?: string;
  /** Optimizer quality, 75 by default. */
  quality?: number;
  /** Loads eagerly at high fetch priority, and preloads during SSR. */
  priority?: boolean;
  /** Preloads the resource during SSR. */
  preload?: boolean;
  /** Serves the original `src`, skipping the optimizer. */
  unoptimized?: boolean;
};

export const Image = (
  imageProps: AkanImageProps &
    (
      | {
          src?: string;
          file?: ProtoLightFile;
          abstractData?: string | null;
          alt?: string;
        }
      | {
          src?: undefined;
          abstractData?: string | null;
          file: { url: string; imageSize: [number, number]; abstractData?: string | null } | null;
          alt?: string;
        }
    ),
) => {
  //? Read as the build inlines it, not through `getEnv()`: a web page then leaves the phone app's picture out.
  if (process.env.AKAN_PUBLIC_RENDER_ENV !== "ssr") return <CsrImage {...imageProps} />;
  const { src, file, className, abstractData, alt, quality, priority, preload, unoptimized, ...props } = imageProps;
  const address = src || file?.url || null;
  const url = address && (StoredFileUrl.pathOf(address) ?? address);
  const [width, height] = [props.width ?? file?.imageSize[0], props.height ?? file?.imageSize[1]];

  const isPriority = Boolean(priority || preload);

  const optimized = url
    ? optimizedImageAttrs({ src: url, width, height, sizes: props.sizes, quality, unoptimized })
    : { src: emptyImageOf(width, height) };

  if (isPriority && url) {
    preloadResource(optimized.src, {
      as: "image",
      imageSrcSet: optimized.srcSet,
      imageSizes: optimized.sizes,
      fetchPriority: "high",
    });
  }

  const { fill, placeholder, blurDataURL, sizes, ...imgProps } = props;

  return (
    <img
      src={optimized.src}
      srcSet={optimized.srcSet}
      sizes={optimized.sizes}
      width={width}
      height={height}
      className={cn("object-cover", !url && "bg-muted", className)}
      alt={alt ?? "image"}
      loading={props.loading ?? (isPriority ? "eager" : "lazy")}
      decoding={props.decoding ?? "async"}
      fetchPriority={props.fetchPriority ?? (isPriority ? "high" : undefined)}
      {...imgProps}
    />
  );
};

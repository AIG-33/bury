"use client";

import { useEffect, useRef, useState, type ImgHTMLAttributes, type ReactNode } from "react";

type Props = Omit<ImgHTMLAttributes<HTMLImageElement>, "src" | "onError"> & {
  src: string;
  /** Rendered instead of the image when it fails to load. */
  fallback: ReactNode;
};

/** <img> that swaps to `fallback` when the image is broken (also before hydration). */
export function FallbackImg({ src, fallback, alt = "", ...rest }: Props) {
  const ref = useRef<HTMLImageElement>(null);
  const [failed, setFailed] = useState<string | null>(null);

  useEffect(() => {
    const img = ref.current;
    // A deferred lazy image has no currentSrc yet — only a fetched one can be broken.
    if (img && img.complete && img.currentSrc && img.naturalWidth === 0) setFailed(src);
  }, [src]);

  if (failed === src) return <>{fallback}</>;
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      ref={ref}
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      decoding="async"
      onError={() => setFailed(src)}
      {...rest}
    />
  );
}

"use client";

import React, { useEffect, useState } from "react";
import Image, { ImageProps } from "next/image";
import { ImageOff } from "lucide-react";

interface SafeImageProps extends Omit<ImageProps, "src" | "onError"> {
  src: string | null | undefined;
  fallbackSrc?: string;
}

/**
 * Reliable wrapper around next/image that handles empty URLs and network/404 failures
 * by falling back cleanly without causing layout shift or broken-image icons.
 */
export function SafeImage({
  src,
  alt,
  fallbackSrc = "/images/logo.png",
  className = "",
  ...props
}: SafeImageProps) {
  const initialSrc = typeof src === "string" && src.trim() ? src.trim() : fallbackSrc;
  const [currentSrc, setCurrentSrc] = useState<string>(initialSrc);
  const [fallbackExhausted, setFallbackExhausted] = useState<boolean>(false);

  useEffect(() => {
    const nextSrc = typeof src === "string" && src.trim() ? src.trim() : fallbackSrc;
    setCurrentSrc(nextSrc);
    setFallbackExhausted(false);
  }, [src, fallbackSrc]);

  if (fallbackExhausted) {
    return (
      <div
        role="img"
        aria-label={alt}
        className={`flex items-center justify-center bg-zinc-100 text-zinc-400 ${
          props.fill ? "absolute inset-0 w-full h-full" : "w-full h-full"
        }`}
      >
        <ImageOff className="w-5 h-5" />
      </div>
    );
  }

  return (
    <Image
      {...props}
      src={currentSrc}
      alt={alt}
      className={className}
      onError={() => {
        if (currentSrc !== fallbackSrc) {
          setCurrentSrc(fallbackSrc);
        } else {
          setFallbackExhausted(true);
        }
      }}
    />
  );
}

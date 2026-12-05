import React from "react";

export interface KiglyLogoProps {
  size?: number;
  logoSrc?: string;
}

/**
 * Renders the exact KIGLY logo image unchanged (no cropping, recoloring, or filters).
 */
export function KiglyLogo({
  size = 40,
  logoSrc = "/kigly-logo.png",
}: KiglyLogoProps): React.ReactElement {
  return (
    <img
      src={logoSrc}
      alt="KIGLY logo"
      width={size}
      height={size}
      style={{
        display: "block",
        maxWidth: "82vw",
        height: "auto",
        objectFit: "contain",
        userSelect: "none",
      }}
    />
  );
}

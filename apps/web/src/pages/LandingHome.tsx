import React from "react";
import { APP_NAME, APP_TAGLINE } from "../../../../packages/shared/src/index.ts";
import { KiglyLogo } from "../components/KiglyLogo.tsx";

export interface LandingHomeProps {
  onEnterAuth: () => void;
}

/**
 * Minimal pastel KIGLY Home page with static soft pastel background waves,
 * centered transparent heart logo, and tagline underneath.
 * Clicking on the heart or anywhere on the page opens Sign In.
 */
export function LandingHome({ onEnterAuth }: LandingHomeProps): React.ReactElement {
  function handleKeyDown(e: React.KeyboardEvent<HTMLElement>): void {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      onEnterAuth();
    }
  }

  return (
    <main
      role="button"
      tabIndex={0}
      aria-label="Open KIGLY sign in page"
      className="kigly-landing"
      onClick={onEnterAuth}
      onKeyDown={handleKeyDown}
    >
      {/* Static low-opacity pastel wave layers */}
      <svg
        className="kigly-wave-layer kigly-wave-back"
        viewBox="0 0 1440 320"
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <path
          fill="#DCCDFB"
          d="M0,160 C240,220 480,100 720,160 C960,220 1200,100 1440,160 L1440,320 L0,320 Z"
        />
      </svg>

      <svg
        className="kigly-wave-layer kigly-wave-mid"
        viewBox="0 0 1440 320"
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <path
          fill="#F9D5E3"
          d="M0,192 C280,128 520,256 760,192 C1000,128 1220,240 1440,180 L1440,320 L0,320 Z"
        />
      </svg>

      <svg
        className="kigly-wave-layer kigly-wave-front"
        viewBox="0 0 1440 320"
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <path
          fill="#EAE0FD"
          d="M0,224 C320,176 560,272 880,210 C1120,164 1300,240 1440,212 L1440,320 L0,320 Z"
        />
      </svg>

      <div className="kigly-heart-stage">
        <div className="kigly-heart-img">
          <KiglyLogo size={340} />
        </div>
        <h1 className="kigly-sr-only">{APP_NAME}</h1>
        <p className="kigly-landing-tagline">{APP_TAGLINE}</p>
      </div>
    </main>
  );
}

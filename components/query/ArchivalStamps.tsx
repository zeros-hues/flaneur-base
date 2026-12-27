"use client";

import { useId } from "react";

/**
 * Carved Vermilion (#D9381E) square FL / 01 hanko seal used on active slips, Atlas plinths, and dossiers.
 */
export function HankoSeal({
  pressed = false,
  size = 44,
  code = "01",
  className,
}: {
  pressed?: boolean;
  size?: number;
  code?: string;
  className?: string;
}) {
  const rawId = useId();
  const filterId = `hanko-ink-${rawId.replace(/[^a-zA-Z0-9_-]/g, "")}`;

  return (
    <span
      className={["hanko-seal", pressed ? "hanko-seal--pressed" : "", className].filter(Boolean).join(" ")}
      aria-hidden="true"
    >
      <svg viewBox="0 0 46 46" width={size} height={size} fill="none">
        <defs>
          <filter id={filterId} x="-5%" y="-5%" width="110%" height="110%">
            <feTurbulence type="fractalNoise" baseFrequency="0.95" numOctaves="2" seed="7" result="noise" />
            <feDisplacementMap in="SourceGraphic" in2="noise" scale="0.45" xChannelSelector="R" yChannelSelector="G" />
          </filter>
        </defs>
        <g filter={`url(#${filterId})`}>
          <rect x="2" y="2" width="42" height="42" rx="2.5" stroke="currentColor" strokeWidth="1.25" />
          <line x1="8" y1="38" x2="38" y2="8" stroke="currentColor" strokeWidth="1.05" strokeOpacity="0.72" />
        </g>
        <text
          x="7.8"
          y="18"
          fill="currentColor"
          fontSize="11.5"
          fontWeight="500"
          fontFamily="var(--mono)"
          letterSpacing="-0.02em"
        >
          FL
        </text>
        <text
          x="23.8"
          y="37.6"
          fill="currentColor"
          fontSize="11.5"
          fontWeight="500"
          fontFamily="var(--mono)"
          letterSpacing="-0.02em"
        >
          {code}
        </text>
      </svg>
    </span>
  );
}

/**
 * Clean horizontal rectangular Vermilion stamp `FL / 01` matching The Street reference desk.
 */
export function StreetFolioStamp({
  pressed = false,
  onClick,
}: {
  pressed?: boolean;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      className={`street-stamp-btn street-stamp-btn--rect${pressed ? " street-stamp-btn--pressed" : ""}`}
      onClick={onClick}
      aria-label="Folio FL / 01 stamp"
    >
      <svg viewBox="0 0 74 30" width="74" height="30" fill="none" aria-hidden="true">
        <rect
          x="1"
          y="1"
          width="72"
          height="28"
          rx="1.5"
          fill="rgba(252, 251, 248, 0.94)"
          stroke="currentColor"
          strokeWidth="1.15"
        />
        <text
          x="37"
          y="19"
          textAnchor="middle"
          fill="currentColor"
          fontSize="10.5"
          fontWeight="500"
          fontFamily="var(--mono)"
          letterSpacing="0.09em"
        >
          FL / 01
        </text>
      </svg>
    </button>
  );
}

/**
 * Horizontal chamfered octagonal Vermilion stamp `CITY // ARCHIVE` matching The Street reference desk.
 */
export function ArchiveStamp({
  pressed = false,
  className,
  onClick,
}: {
  pressed?: boolean;
  className?: string;
  onClick?: () => void;
}) {
  const inner = (
    <svg viewBox="0 0 132 30" width="132" height="30" fill="none" aria-hidden="true">
      <polygon
        points="8,1 124,1 131,8 131,22 124,29 8,29 1,22 1,8"
        fill="rgba(252, 251, 248, 0.94)"
        stroke="currentColor"
        strokeWidth="1.15"
      />
      <text
        x="66"
        y="19"
        textAnchor="middle"
        fill="currentColor"
        fontSize="10.2"
        fontWeight="500"
        fontFamily="var(--mono)"
        letterSpacing="0.08em"
      >
        CITY // ARCHIVE
      </text>
    </svg>
  );

  if (onClick) {
    return (
      <button
        type="button"
        className={["street-stamp-btn street-stamp-btn--oct", pressed ? "street-stamp-btn--pressed" : "", className]
          .filter(Boolean)
          .join(" ")}
        onClick={onClick}
        aria-label="Open City Archive in Atlas"
      >
        {inner}
      </button>
    );
  }

  return (
    <span className={["archive-stamp", className].filter(Boolean).join(" ")} aria-hidden="true">
      {inner}
    </span>
  );
}

/**
 * Subtle peripheral Parisian circular archival postmark seal for composition depth
 * (tucked cleanly in top-left map margin, well clear of all 4 active cobalt districts).
 */
export function ParisPostmarkStamp({ className }: { className?: string }) {
  return (
    <span className={["street-peri-stamp street-peri-stamp--postmark", className].filter(Boolean).join(" ")} aria-hidden="true">
      <svg viewBox="0 0 76 76" width="72" height="72" fill="none">
        <circle cx="38" cy="38" r="35" stroke="currentColor" strokeWidth="1" strokeDasharray="3 2" />
        <circle cx="38" cy="38" r="26" stroke="currentColor" strokeWidth="0.75" strokeOpacity="0.7" />
        <line x1="12" y1="38" x2="64" y2="38" stroke="currentColor" strokeWidth="0.7" strokeOpacity="0.55" />
        <text
          x="38"
          y="33"
          textAnchor="middle"
          fill="currentColor"
          fontSize="7.2"
          fontWeight="500"
          fontFamily="var(--mono)"
          letterSpacing="0.14em"
        >
          PARIS · IVe
        </text>
        <text
          x="38"
          y="46.5"
          textAnchor="middle"
          fill="currentColor"
          fontSize="7.5"
          fontWeight="500"
          fontFamily="var(--mono)"
          letterSpacing="0.12em"
        >
          2026
        </text>
      </svg>
    </span>
  );
}

/**
 * Quiet double-rule rectangular archival folio stamp tucked cleanly in lower-left map margin.
 */
export function CarteFolioStamp({ className }: { className?: string }) {
  return (
    <span className={["street-peri-stamp street-peri-stamp--carte", className].filter(Boolean).join(" ")} aria-hidden="true">
      <svg viewBox="0 0 112 34" width="108" height="33" fill="none">
        <rect x="1" y="1" width="110" height="32" rx="1" stroke="currentColor" strokeWidth="1.05" />
        <rect x="3.5" y="3.5" width="105" height="27" rx="0.5" stroke="currentColor" strokeWidth="0.6" strokeOpacity="0.6" />
        <text
          x="56"
          y="15.5"
          textAnchor="middle"
          fill="currentColor"
          fontSize="7.5"
          fontWeight="500"
          fontFamily="var(--mono)"
          letterSpacing="0.14em"
        >
          CARTE D&apos;ARCHIVE
        </text>
        <text
          x="56"
          y="25.5"
          textAnchor="middle"
          fill="currentColor"
          fontSize="7.2"
          fontWeight="400"
          fontFamily="var(--mono)"
          letterSpacing="0.12em"
          opacity="0.78"
        >
          FOLIO N° 01
        </text>
      </svg>
    </span>
  );
}

/**
 * Minimalist archival exemplar seal for the lower-right peripheral margin (well south-east of District 0).
 */
export function ExemplaireStamp({ className }: { className?: string }) {
  return (
    <span className={["street-peri-stamp street-peri-stamp--exemplaire", className].filter(Boolean).join(" ")} aria-hidden="true">
      <svg viewBox="0 0 92 24" width="88" height="23" fill="none">
        <rect x="1" y="1" width="90" height="22" rx="1" stroke="currentColor" strokeWidth="0.95" />
        <text
          x="46"
          y="15"
          textAnchor="middle"
          fill="currentColor"
          fontSize="7.4"
          fontWeight="500"
          fontFamily="var(--mono)"
          letterSpacing="0.13em"
        >
          ARCHIVÉ · FL
        </text>
      </svg>
    </span>
  );
}

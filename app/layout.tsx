import type { Metadata } from "next";
import { IBM_Plex_Mono, Inter, Lora } from "next/font/google";
import type { ReactNode } from "react";
import { EditorialWalkthrough } from "@/components/sandbox/EditorialWalkthrough";
import { GuestSandboxBar } from "@/components/sandbox/GuestSandboxBar";
import { getSessionContext } from "@/lib/auth";
import { sql } from "@/lib/db";
import { MOTION_BOOT_SCRIPT } from "@/lib/prefs-keys";
import { getGuestSandboxSummary } from "@/lib/session/guest-sandbox";
import { GUEST_MAX_CAPTURES } from "@/lib/session/tenancy";
import { Nav } from "./nav";
import "./globals.css";
import "./frame.css";
import "@/components/provenance/provenance.css";
import "@/components/sandbox/sandbox.css";

export const metadata: Metadata = { title: "Flaneur." };

const inter = Inter({ subsets: ["latin"], weight: ["400", "500", "600"], display: "swap", variable: "--font-inter" });
const lora = Lora({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  style: ["normal", "italic"],
  display: "swap",
  variable: "--font-lora",
});
const mono = IBM_Plex_Mono({
  subsets: ["latin"],
  weight: ["400", "500"],
  display: "swap",
  variable: "--font-mono",
});

export default async function RootLayout({ children }: { children: ReactNode }) {
  let session = null;
  let guestSummary = null;
  try {
    session = await getSessionContext();
    if (session?.role === "guest") {
      guestSummary = await getGuestSandboxSummary(sql, session.principalId);
    }
  } catch {
    session = null;
  }

  const isGuest = session?.role === "guest";

  return (
    // The boot script may set data-motion before hydration.
    <html
      lang="en"
      className={`${inter.variable} ${lora.variable} ${mono.variable}`}
      data-guest-bar={isGuest ? "true" : undefined}
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: MOTION_BOOT_SCRIPT }} />
      </head>
      <body suppressHydrationWarning>
        <div className="chrome-dock">
          <Nav isGuest={isGuest} />
          {isGuest && session && (
            <GuestSandboxBar
              displayName={session.displayName ?? "Guest"}
              initialSavesCount={guestSummary?.guestSavesTotal ?? 0}
              snapshotPosts={guestSummary?.snapshotArtifacts ?? 0}
              maxCaptures={guestSummary?.maxCaptures ?? GUEST_MAX_CAPTURES}
            />
          )}
        </div>
        {children}
        {isGuest && <EditorialWalkthrough />}
      </body>
    </html>
  );
}

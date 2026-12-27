"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ExtensionButton } from "@/components/nav/ExtensionButton";
import { useReducedMotion } from "@/lib/prefs";

const ITEMS = [
  { href: "/", label: "the street" },
  { href: "/walk", label: "the walk" },
  { href: "/atlas", label: "atlas" },
  { href: "/settings", label: "settings" },
] as const;

type NavHref = (typeof ITEMS)[number]["href"];

// Analytical damped spring parameters (stiffness 420, damping 34)
const SPRING_STIFFNESS = 420;
const SPRING_DAMPING = 34;

function resolveActiveHref(path: string): NavHref {
  if (path === "/walk" || path.startsWith("/walk/")) return "/walk";
  if (path === "/atlas" || path.startsWith("/atlas/") || path === "/city" || path.startsWith("/city/")) {
    return "/atlas";
  }
  if (path === "/settings" || path.startsWith("/settings/")) return "/settings";
  return "/";
}

export function Nav({ isGuest = false }: { isGuest?: boolean } = {}) {
  const path = usePathname();
  const reducedMotion = useReducedMotion();
  const navRef = useRef<HTMLElement>(null);
  const dotRef = useRef<HTMLSpanElement>(null);
  const linkRefs = useRef<Partial<Record<NavHref, HTMLAnchorElement | null>>>({});
  const [dotReady, setDotReady] = useState(false);

  const springRef = useRef({
    x: 0,
    v: 0,
    target: 0,
    initialized: false,
    rafId: null as number | null,
    lastMs: 0,
  });

  const activeHref = resolveActiveHref(path);

  const animateDotTo = (targetX: number, immediate: boolean) => {
    const s = springRef.current;
    s.target = targetX;

    if (!s.initialized || immediate || reducedMotion) {
      if (s.rafId !== null) {
        window.cancelAnimationFrame(s.rafId);
        s.rafId = null;
      }
      s.x = targetX;
      s.v = 0;
      s.initialized = true;
      if (dotRef.current) {
        dotRef.current.style.transform = `translate3d(${targetX.toFixed(2)}px, 0, 0)`;
      }
      setDotReady(true);
      return;
    }

    if (s.rafId !== null) return;
    s.lastMs = performance.now();

    const step = (nowMs: number) => {
      const dt = Math.min(0.032, Math.max(0.001, (nowMs - s.lastMs) / 1000));
      s.lastMs = nowMs;

      const displacement = s.x - s.target;
      const force = -SPRING_STIFFNESS * displacement - SPRING_DAMPING * s.v;
      s.v += force * dt;
      s.x += s.v * dt;

      if (dotRef.current) {
        dotRef.current.style.transform = `translate3d(${s.x.toFixed(2)}px, 0, 0)`;
      }

      if (Math.abs(s.x - s.target) < 0.08 && Math.abs(s.v) < 0.4) {
        s.x = s.target;
        s.v = 0;
        if (dotRef.current) {
          dotRef.current.style.transform = `translate3d(${s.target.toFixed(2)}px, 0, 0)`;
        }
        s.rafId = null;
        return;
      }
      s.rafId = window.requestAnimationFrame(step);
    };

    s.rafId = window.requestAnimationFrame(step);
  };

  const measureDot = (immediate = false) => {
    const linkEl = linkRefs.current[activeHref];
    if (!linkEl) return;
    const center = linkEl.offsetLeft + linkEl.offsetWidth / 2 - 2;
    animateDotTo(center, immediate);
  };

  useLayoutEffect(() => {
    if (path === "/login") return;
    measureDot(!springRef.current.initialized);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeHref, path, reducedMotion]);

  useEffect(() => {
    if (path === "/login") return;
    const navEl = navRef.current;
    if (!navEl || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => measureDot(true));
    ro.observe(navEl);
    return () => {
      ro.disconnect();
      if (springRef.current.rafId !== null) {
        window.cancelAnimationFrame(springRef.current.rafId);
        springRef.current.rafId = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeHref, path]);

  if (path === "/login") return null;

  return (
    <header className="topbar">
      <div className="topbar__inner">
        <div className="topbar__left">
          <Link href="/" className="topbar__name" aria-label="Flaneur home">
            Flaneur<span className="topbar__period" aria-hidden="true">.</span>
          </Link>
        </div>

        <nav ref={navRef} className="topbar__links" aria-label="Main">
          {ITEMS.map((item) => {
            const active = activeHref === item.href;
            return (
              <Link
                key={item.href}
                href={item.href}
                ref={(el) => {
                  linkRefs.current[item.href] = el;
                }}
                className="topbar__link"
                aria-current={active ? "page" : undefined}
              >
                <span>{item.label}</span>
              </Link>
            );
          })}

          <span
            ref={dotRef}
            className="topbar__glide-dot"
            aria-hidden="true"
            style={{ opacity: dotReady ? 1 : 0 }}
          />
        </nav>

        <div className="topbar__right">
          <ExtensionButton isGuest={isGuest} />
        </div>
      </div>
    </header>
  );
}

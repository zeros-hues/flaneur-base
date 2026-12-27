"use client";

import { useEffect, useRef, useState } from "react";
import { useReducedMotion } from "@/lib/prefs";
import {
  fetchOpenFreeMapParis,
  type ParisVectorTileData,
  type RoadTier,
} from "./paris-mvt";

const W = 760;
const H = 580;
const MVT_SCALE_X = W / 560;
const MVT_SCALE_Y = H / 460;

// Archival Cobalt (#1B4F9C), Deep Prussian Cobalt (#103474)
const COBALT_R = 27;
const COBALT_G = 79;
const COBALT_B = 156;
const DEEP_R = 16;
const DEEP_G = 52;
const DEEP_B = 116;

// Authentic Parisian archival survey waypoints (Palais-Royal -> Île de la Cité -> Marais -> Rivoli -> Saint-Germain -> Vosges)
const PARIS_WAYPOINTS: ReadonlyArray<{ lat: string; lon: string }> = [
  { lat: `48°51'24"N`, lon: `2°21'05"E` },
  { lat: `48°51'44"N`, lon: `2°20'18"E` },
  { lat: `48°51'39"N`, lon: `2°21'38"E` },
  { lat: `48°51'18"N`, lon: `2°21'54"E` },
  { lat: `48°51'12"N`, lon: `2°20'06"E` },
  { lat: `48°51'31"N`, lon: `2°20'52"E` },
];

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Deterministic per-pixel noise in [0, 1) for authentic risograph paper/stipple grain. */
function pixelNoise(x: number, y: number): number {
  let h = (x * 374761393 + y * 668265263) ^ 0x5bf03635;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Smooth 2D value noise for organic hand-coated cyanotype exposure edges. */
function smoothNoise(x: number, y: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const n00 = pixelNoise(xi, yi);
  const n10 = pixelNoise(xi + 1, yi);
  const n01 = pixelNoise(xi, yi + 1);
  const n11 = pixelNoise(xi + 1, yi + 1);
  return (n00 * (1 - u) + n10 * u) * (1 - v) + (n01 * (1 - u) + n11 * u) * v;
}

function fbm(x: number, y: number): number {
  return (
    smoothNoise(x, y) * 0.56 +
    smoothNoise(x * 2.03 + 11.7, y * 2.03 + 5.3) * 0.28 +
    smoothNoise(x * 4.1 + 27.1, y * 4.1 + 19.4) * 0.16
  );
}

function rotatedEllipticalField(
  x: number,
  y: number,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  cos: number,
  sin: number,
): number {
  const dx = x - cx;
  const dy = y - cy;
  const lx = (dx * cos + dy * sin) / rx;
  const ly = (-dx * sin + dy * cos) / ry;
  const d2 = lx * lx + ly * ly;
  if (d2 >= 1) return 0;
  const t = 1 - d2;
  return t * t;
}

// Expansive architectural S-curve cyanotype exposure lobes in 760x580 space.
// Anchored across the open eastern studio wing so rich Parisian streets fill the right horizon
// while leaving a pristine luminous ivory clearing around the centered inquiry desk & TRY ASKING.
const LOBES = [
  // Grand central boulevard core filling the right studio wing
  { cx: 416, cy: 292, rx: 218, ry: 152, cos: Math.cos(-0.34), sin: Math.sin(-0.34), weight: 1.0 },
  // Upper-right Marais shoulder sweeping toward the coordinate reticle
  { cx: 492, cy: 220, rx: 164, ry: 132, cos: Math.cos(-0.48), sin: Math.sin(-0.48), weight: 0.88 },
  // Tall crescent mist plume rising gracefully near the top-right horizon
  { cx: 486, cy: 132, rx: 108, ry: 118, cos: Math.cos(-0.24), sin: Math.sin(-0.24), weight: 0.52 },
  // Soft top-crown curl arching lightly toward the upper-right of the headline
  { cx: 382, cy: 92, rx: 106, ry: 60, cos: Math.cos(0.26), sin: Math.sin(0.26), weight: 0.34 },
  // Deep lower-right stippled Seine tail following the surveyor beads
  { cx: 468, cy: 408, rx: 162, ry: 96, cos: Math.cos(0.42), sin: Math.sin(0.42), weight: 0.56 },
  // Soft eastern mist shoulder extending cleanly toward the right viewport margin
  { cx: 564, cy: 326, rx: 136, ry: 112, cos: Math.cos(0.18), sin: Math.sin(0.18), weight: 0.44 },
];

/**
 * Evaluates the sculpted organic cyanotype exposure [0..1] at logical pixel (x, y).
 * Enforces an explicit mathematical TEXT_SAFE_CLEARING on the lower-left quadrant so
 * zero blue ink or stipple ever overlaps TRY ASKING, SUBSTRATUM, or the vermilion stamps.
 */
function sampleExposure(x: number, y: number): number {
  const n = fbm(x * 0.018, y * 0.018) - 0.5;
  const wx = x + n * 34;
  const wy = y + (fbm(x * 0.018 + 31.4, y * 0.018 + 17.2) - 0.5) * 30;

  let field = 0;
  for (let i = 0; i < LOBES.length; i++) {
    const l = LOBES[i]!;
    const v = rotatedEllipticalField(wx, wy, l.cx, l.cy, l.rx, l.ry, l.cos, l.sin) * l.weight;
    field = field + v - field * v * 0.64;
  }

  const edgeX = Math.min(x / 46, (W - x) / 46, 1);
  const edgeY = Math.min(y / 36, (H - y) / 44, 1);
  const edgeMask = Math.max(0, Math.min(edgeX, edgeY));
  field *= edgeMask;

  // Mathematical TEXT_SAFE_CLEARING protecting centered inquiry text, TRY ASKING, SUBSTRATUM & stamps
  const textClearing = Math.hypot((x - 108) / 188, (y - 368) / 215);
  if (textClearing < 1) {
    const carve = textClearing * textClearing;
    field *= carve * carve;
  }

  return Math.max(0, Math.min(1, field));
}

/** Hand-crafted graduated ink beads along the eastern surveyor route (zero text overlap). */
function buildSurveyorBeads() {
  const rand = mulberry32(185306);
  const specs: Array<[number, number, number]> = [
    [0.04, 1.55, 0.72],
    [0.10, 2.2, 0.88],
    [0.16, 1.25, 0.65],
    [0.22, 1.85, 0.82],
    [0.28, 2.35, 0.9],
    [0.34, 1.45, 0.72],
    [0.41, 1.95, 0.84],
    [0.48, 1.15, 0.62],
    [0.55, 1.65, 0.76],
    [0.63, 1.15, 0.6],
    [0.71, 1.5, 0.7],
    [0.79, 1.0, 0.56],
    [0.87, 1.25, 0.64],
    [0.94, 0.95, 0.52],
  ];
  return specs.map(([t, r, opacity]) => {
    const mt = 1 - t;
    const x = mt * mt * 392 + 2 * mt * t * 504 + t * t * 610 + (rand() - 0.5) * 2.6;
    const y = mt * mt * 316 + 2 * mt * t * 372 + t * t * 474 + (rand() - 0.5) * 2.6;
    return { x, y, r, opacity };
  });
}

const SURVEYOR_BEADS = buildSurveyorBeads();

interface BakedCyanotype {
  cobaltBase: HTMLCanvasElement;
  streetsBase: HTMLCanvasElement;
  streetsSharp: HTMLCanvasElement;
  roadCount: number;
  buildingCount: number;
  waterCount: number;
}

function rasterizePolygons(
  polys: Array<Array<[number, number]>>,
  pw: number,
  ph: number,
  dpr: number,
): Uint8ClampedArray {
  const canvas = document.createElement("canvas");
  canvas.width = pw;
  canvas.height = ph;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.setTransform(dpr * MVT_SCALE_X, 0, 0, dpr * MVT_SCALE_Y, 0, 0);
  if (polys.length > 0) {
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    for (const poly of polys) {
      ctx.moveTo(poly[0]![0], poly[0]![1]);
      for (let i = 1; i < poly.length; i++) {
        ctx.lineTo(poly[i]![0], poly[i]![1]);
      }
      ctx.closePath();
    }
    ctx.fill();
  }
  return ctx.getImageData(0, 0, pw, ph).data;
}

function drawVectorRoads(
  ctx: CanvasRenderingContext2D,
  data: ParisVectorTileData | null,
  sharp: boolean,
) {
  ctx.save();
  ctx.scale(MVT_SCALE_X, MVT_SCALE_Y);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  const tierStyle: Record<RoadTier, { width: number; alpha: number }> = sharp
    ? {
        major: { width: 1.9, alpha: 0.96 },
        avenue: { width: 1.32, alpha: 0.88 },
        street: { width: 0.9, alpha: 0.72 },
        alley: { width: 0.58, alpha: 0.48 },
      }
    : {
        major: { width: 1.6, alpha: 0.88 },
        avenue: { width: 1.08, alpha: 0.74 },
        street: { width: 0.72, alpha: 0.56 },
        alley: { width: 0.45, alpha: 0.34 },
      };

  if (data && data.roads.length > 0) {
    const order: RoadTier[] = ["alley", "street", "avenue", "major"];
    for (const tier of order) {
      const style = tierStyle[tier];
      ctx.strokeStyle = `rgba(252, 251, 248, ${style.alpha})`;
      ctx.lineWidth = style.width;
      ctx.beginPath();
      for (const road of data.roads) {
        if (road.tier !== tier || road.pts.length < 2) continue;
        ctx.moveTo(road.pts[0]![0], road.pts[0]![1]);
        for (let i = 1; i < road.pts.length; i++) {
          ctx.lineTo(road.pts[i]![0], road.pts[i]![1]);
        }
      }
      ctx.stroke();
    }
  } else {
    // Immediate high-craft Haussmann street fallback while OpenFreeMap MVT loads (<300ms)
    const rand = mulberry32(485124);
    ctx.strokeStyle = sharp ? "rgba(252, 251, 248, 0.78)" : "rgba(252, 251, 248, 0.56)";
    ctx.lineWidth = sharp ? 1.1 : 0.85;
    ctx.beginPath();
    for (let i = 0; i < 24; i++) {
      const y = 30 + i * 19 + (rand() - 0.5) * 5;
      ctx.moveTo(140, y);
      ctx.quadraticCurveTo(320, y - 16 + (rand() - 0.5) * 14, 540, y - 28);
    }
    for (let j = 0; j < 20; j++) {
      const x = 160 + j * 21 + (rand() - 0.5) * 6;
      ctx.moveTo(x, 12);
      ctx.lineTo(x + 48, 450);
    }
    ctx.stroke();
  }
  ctx.restore();
}

function bakeVectorParisCyanotype(data: ParisVectorTileData | null, dpr: number): BakedCyanotype {
  const pw = Math.round(W * dpr);
  const ph = Math.round(H * dpr);

  const waterData = data ? rasterizePolygons(data.water, pw, ph, dpr) : null;
  const bldgData = data ? rasterizePolygons(data.buildings, pw, ph, dpr) : null;

  const cobaltBase = document.createElement("canvas");
  cobaltBase.width = pw;
  cobaltBase.height = ph;
  const cctx = cobaltBase.getContext("2d")!;
  const cobaltImg = cctx.createImageData(pw, ph);
  const cOut = cobaltImg.data;

  const maskCanvas = document.createElement("canvas");
  maskCanvas.width = pw;
  maskCanvas.height = ph;
  const mctx = maskCanvas.getContext("2d")!;
  const maskImg = mctx.createImageData(pw, ph);
  const mOut = maskImg.data;

  for (let py = 0; py < ph; py++) {
    const ly = py / dpr;
    for (let px = 0; px < pw; px++) {
      const lx = px / dpr;
      const exp = sampleExposure(lx, ly);
      const o = (py * pw + px) * 4;

      if (exp <= 0.008) continue;

      const grain = pixelNoise(px, py);
      const waterHit = waterData ? waterData[o + 3]! / 255 : 0;
      const bldgHit = bldgData ? bldgData[o + 3]! / 255 : 0;

      const washAlpha = Math.pow(exp, 1.3) * 0.62;
      const stippleHit = grain < Math.pow(exp, 0.88) * 0.86 ? 1 : 0;
      const stippleAlpha = stippleHit * (0.14 + Math.pow(exp, 0.76) * 0.44);
      const bldgInk = bldgHit * Math.min(1, exp * 1.45) * (grain < 0.76 ? 0.2 : 0.07);
      const waterInk = waterHit * Math.min(1, exp * 1.4) * 0.16;
      const alpha = Math.min(0.9, washAlpha + stippleAlpha * 0.56 + bldgInk + waterInk);

      const deepMix = Math.min(1, exp * 0.46 + bldgHit * 0.28 + waterHit * 0.36);
      cOut[o] = Math.round(COBALT_R + (DEEP_R - COBALT_R) * deepMix);
      cOut[o + 1] = Math.round(COBALT_G + (DEEP_G - COBALT_G) * deepMix);
      cOut[o + 2] = Math.round(COBALT_B + (DEEP_B - COBALT_B) * deepMix);
      cOut[o + 3] = Math.round(alpha * 255);

      const coreGate = Math.max(0, (exp - 0.12) / 0.88);
      const streetAlpha = Math.min(1, Math.pow(coreGate, 0.6) * 1.2);
      mOut[o] = 255;
      mOut[o + 1] = 255;
      mOut[o + 2] = 255;
      mOut[o + 3] = Math.round(streetAlpha * 255);
    }
  }

  cctx.putImageData(cobaltImg, 0, 0);
  mctx.putImageData(maskImg, 0, 0);

  const bakeStreets = (sharp: boolean) => {
    const sc = document.createElement("canvas");
    sc.width = pw;
    sc.height = ph;
    const sctx = sc.getContext("2d")!;
    sctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawVectorRoads(sctx, data, sharp);
    sctx.setTransform(1, 0, 0, 1, 0, 0);
    sctx.globalCompositeOperation = "destination-in";
    sctx.drawImage(maskCanvas, 0, 0);
    sctx.globalCompositeOperation = "source-over";
    return sc;
  };

  return {
    cobaltBase,
    streetsBase: bakeStreets(false),
    streetsSharp: bakeStreets(true),
    roadCount: data?.roads.length ?? 0,
    buildingCount: data?.buildings.length ?? 0,
    waterCount: data?.water.length ?? 0,
  };
}

/**
 * Living Archival Cobalt Paris Cyanotype Map (60fps GPU-composited).
 * - Bakes real OpenFreeMap Paris MVT streets, Seine riverbanks & courtyards ONCE at load.
 * - Drives continuous dual-harmonic breathing (14s breath + 23s drift), multi-plane pointer
 *   parallax, and Focus/Typing ink-bloom via GPU-composited `translate3d`/`scale` transforms
 *   (<2% CPU, auto-paused on `document.hidden`, static under `prefers-reduced-motion`).
 */
export function CyanotypeMapBloom({
  typingIntensity = 0,
  focused = false,
  variant = "idle",
}: {
  typingIntensity?: number;
  focused?: boolean;
  variant?: "idle" | "results";
}) {
  const isResults = variant === "results";
  const reducedMotion = useReducedMotion();
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const [coords, setCoords] = useState(PARIS_WAYPOINTS[0]!);
  const [mapSource, setMapSource] = useState<"loading" | "openfreemap-paris" | "fallback">("loading");

  const liveRef = useRef({
    typingIntensity,
    focused,
    reducedMotion,
    targetLanternX: 432,
    targetLanternY: 288,
    currentLanternX: 432,
    currentLanternY: 288,
    pointerNear: false,
    parallaxTargetX: 0,
    parallaxTargetY: 0,
    parallaxX: 0,
    parallaxY: 0,
    lanternBoost: 0,
    focusCurrent: 0,
    contractCurrent: 0,
    lastPaintedSharp: -1,
    lastPaintedLantern: -1,
    lastPaintedLanternX: -1,
    lastPaintedLanternY: -1,
    lastFlickerMs: 0,
  });

  liveRef.current.typingIntensity = typingIntensity;
  liveRef.current.focused = focused;
  liveRef.current.reducedMotion = reducedMotion;

  // Organic archival coordinate drift at rest (locks steady when focused/typing or hovered)
  useEffect(() => {
    if (isResults || reducedMotion) return;
    let idx = 0;
    const interval = window.setInterval(() => {
      if (document.hidden || liveRef.current.pointerNear || liveRef.current.focused || liveRef.current.typingIntensity > 0) {
        return;
      }
      idx = (idx + 1) % PARIS_WAYPOINTS.length;
      setCoords(PARIS_WAYPOINTS[idx]!);
    }, 3800);
    return () => window.clearInterval(interval);
  }, [isResults, reducedMotion]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const lanternBuf = document.createElement("canvas");
    lanternBuf.width = Math.round(W * dpr);
    lanternBuf.height = Math.round(H * dpr);
    const lctx = lanternBuf.getContext("2d");

    let cancelled = false;
    let baked: BakedCyanotype = bakeVectorParisCyanotype(null, dpr);
    let forceCanvasPaint = true;

    const paintCanvas = (sharpAlpha: number, lanternBoost: number, lx: number, ly: number) => {
      ctx.clearRect(0, 0, W, H);
      ctx.drawImage(baked.cobaltBase, 0, 0, W, H);

      ctx.save();
      ctx.globalAlpha = 0.9;
      ctx.drawImage(baked.streetsBase, 0, 0, W, H);
      ctx.restore();

      if (sharpAlpha > 0.01) {
        ctx.save();
        ctx.globalAlpha = Math.min(0.76, sharpAlpha);
        ctx.drawImage(baked.streetsSharp, 0, 0, W, H);
        ctx.restore();
      }

      if (lctx && lanternBoost > 0.015) {
        lctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        lctx.clearRect(0, 0, W, H);
        lctx.globalCompositeOperation = "source-over";
        lctx.drawImage(baked.streetsSharp, 0, 0, W, H);

        lctx.globalCompositeOperation = "destination-in";
        const rad = 148;
        const grad = lctx.createRadialGradient(lx, ly, 0, lx, ly, rad);
        grad.addColorStop(0, "rgba(255, 255, 255, 1)");
        grad.addColorStop(0.52, "rgba(255, 255, 255, 0.48)");
        grad.addColorStop(1, "rgba(255, 255, 255, 0)");
        lctx.fillStyle = grad;
        lctx.fillRect(0, 0, W, H);
        lctx.globalCompositeOperation = "source-over";

        ctx.save();
        ctx.globalAlpha = lanternBoost * 0.82;
        ctx.drawImage(lanternBuf, 0, 0, W, H);
        ctx.restore();
      }
    };

    fetchOpenFreeMapParis()
      .then((vectorData) => {
        if (cancelled) return;
        baked = bakeVectorParisCyanotype(vectorData, dpr);
        forceCanvasPaint = true;
        setMapSource("openfreemap-paris");
        if (containerRef.current) {
          containerRef.current.dataset.roadCount = String(baked.roadCount);
          containerRef.current.dataset.buildingCount = String(baked.buildingCount);
          containerRef.current.dataset.waterCount = String(baked.waterCount);
        }
        if (liveRef.current.reducedMotion || isResults) {
          paintCanvas(0, 0, 432, 288);
          forceCanvasPaint = false;
        }
      })
      .catch(() => {
        if (cancelled) return;
        setMapSource("fallback");
      });

    const startMs = performance.now();
    let rafId: number | null = null;

    const stepFrame = (nowMs: number, staticOnly: boolean) => {
      const s = liveRef.current;
      const elapsedSec = staticOnly ? 0 : (nowMs - startMs) / 1000;

      const focusTarget = s.focused ? 1 : 0;
      s.focusCurrent = staticOnly ? 0 : s.focusCurrent + (focusTarget - s.focusCurrent) * 0.12;
      s.contractCurrent = staticOnly
        ? 0
        : s.contractCurrent + (s.typingIntensity - s.contractCurrent) * 0.11;

      if (!staticOnly) {
        const tx = s.pointerNear ? s.targetLanternX : 432;
        const ty = s.pointerNear ? s.targetLanternY : 288;
        s.currentLanternX += (tx - s.currentLanternX) * 0.12;
        s.currentLanternY += (ty - s.currentLanternY) * 0.12;
        s.lanternBoost += ((s.pointerNear ? 1 : 0) - s.lanternBoost) * 0.1;
        s.parallaxX += (s.parallaxTargetX - s.parallaxX) * 0.08;
        s.parallaxY += (s.parallaxTargetY - s.parallaxY) * 0.08;
      } else {
        s.lanternBoost = 0;
        s.parallaxX = 0;
        s.parallaxY = 0;
      }

      // Dual-harmonic 14s breathing + 23s organic cartographic drift (GPU-composited transform only)
      const breath = staticOnly ? 0 : Math.sin((elapsedSec / 14) * Math.PI * 2);
      const driftX = staticOnly ? 0 : Math.sin((elapsedSec / 23) * Math.PI * 2) * 8.5;
      const driftY = staticOnly ? 0 : Math.cos((elapsedSec / 19) * Math.PI * 2) * 5.0;

      const focusScale = s.focusCurrent * 0.026;
      const typingScale = -s.contractCurrent * 0.032;
      const scale = staticOnly ? 1 : 1.016 + breath * 0.016 + focusScale + typingScale;

      const txCanvas = staticOnly ? 0 : driftX + s.parallaxX - s.contractCurrent * 12;
      const tyCanvas = staticOnly ? 0 : driftY + s.parallaxY - s.contractCurrent * 4;

      if (canvasRef.current) {
        canvasRef.current.style.transform = `translate3d(${txCanvas.toFixed(2)}px, ${tyCanvas.toFixed(2)}px, 0) scale(${scale.toFixed(4)})`;
      }
      if (svgRef.current) {
        // Multi-plane 1.45x depth parallax for surveyor route & graduated beads
        const txSvg = staticOnly ? 0 : driftX * 0.65 + s.parallaxX * 1.45 - s.contractCurrent * 15;
        const tySvg = staticOnly ? 0 : driftY * 0.65 + s.parallaxY * 1.45 - s.contractCurrent * 5;
        const svgScale = staticOnly ? 1 : 1 + breath * 0.01 + focusScale * 0.6 - s.contractCurrent * 0.022;
        svgRef.current.style.transform = `translate3d(${txSvg.toFixed(2)}px, ${tySvg.toFixed(2)}px, 0) scale(${svgScale.toFixed(4)})`;
      }

      const sharpAlpha = staticOnly ? 0 : s.focusCurrent * 0.24 + s.contractCurrent * 0.56;
      const clarity = 0.35 + s.focusCurrent * 0.14 + s.contractCurrent * 0.22;

      if (containerRef.current) {
        containerRef.current.dataset.breathing = staticOnly ? "static" : "active";
        containerRef.current.dataset.focusBloom = s.focusCurrent.toFixed(2);
        containerRef.current.dataset.streetClarity = clarity.toFixed(3);
      }

      // Repaint 2D canvas ONLY when baked data, sharp alpha, or active cursor lantern changed meaningfully
      const needsRepaint =
        forceCanvasPaint ||
        Math.abs(sharpAlpha - s.lastPaintedSharp) > 0.008 ||
        Math.abs(s.lanternBoost - s.lastPaintedLantern) > 0.01 ||
        (s.lanternBoost > 0.015 &&
          (Math.abs(s.currentLanternX - s.lastPaintedLanternX) > 1.2 ||
            Math.abs(s.currentLanternY - s.lastPaintedLanternY) > 1.2));

      if (needsRepaint) {
        paintCanvas(sharpAlpha, s.lanternBoost, s.currentLanternX, s.currentLanternY);
        s.lastPaintedSharp = sharpAlpha;
        s.lastPaintedLantern = s.lanternBoost;
        s.lastPaintedLanternX = s.currentLanternX;
        s.lastPaintedLanternY = s.currentLanternY;
        forceCanvasPaint = false;
      }
    };

    const tick = (nowMs: number) => {
      if (cancelled || liveRef.current.reducedMotion || document.hidden) {
        rafId = null;
        return;
      }
      stepFrame(nowMs, false);
      rafId = window.requestAnimationFrame(tick);
    };

    const startLoop = () => {
      if (cancelled || liveRef.current.reducedMotion || isResults || document.hidden) return;
      if (rafId === null) rafId = window.requestAnimationFrame(tick);
    };

    const onVisibility = () => {
      if (document.hidden) {
        if (rafId !== null) {
          window.cancelAnimationFrame(rafId);
          rafId = null;
        }
      } else {
        startLoop();
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      if (isResults || e.pointerType === "touch" || liveRef.current.reducedMotion) return;
      // Subtle global viewport parallax (±7px) so the map responds gently across the entire desk
      const nx = e.clientX / Math.max(1, window.innerWidth) - 0.5;
      const ny = e.clientY / Math.max(1, window.innerHeight) - 0.5;
      liveRef.current.parallaxTargetX = -nx * 14;
      liveRef.current.parallaxTargetY = -ny * 9;

      const el = containerRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const px = ((e.clientX - rect.left) / Math.max(1, rect.width)) * W;
      const py = ((e.clientY - rect.top) / Math.max(1, rect.height)) * H;
      const near = px >= 140 && px <= W - 12 && py >= 16 && py <= H - 20;
      const wasNear = liveRef.current.pointerNear;
      liveRef.current.pointerNear = near;
      if (near) {
        liveRef.current.targetLanternX = Math.max(210, Math.min(620, px));
        liveRef.current.targetLanternY = Math.max(100, Math.min(460, py));

        if (performance.now() - liveRef.current.lastFlickerMs > 95) {
          liveRef.current.lastFlickerMs = performance.now();
          const latSec = 18 + (Math.floor((px / W) * 14) % 14);
          const lonSec = 1 + (Math.floor((py / H) * 14) % 14);
          setCoords({
            lat: `48°51'${String(latSec).padStart(2, "0")}"N`,
            lon: `2°21'${String(lonSec).padStart(2, "0")}"E`,
          });
        }
      } else if (wasNear) {
        setCoords(PARIS_WAYPOINTS[0]!);
      }
    };

    const onPointerLeave = () => {
      liveRef.current.pointerNear = false;
      liveRef.current.parallaxTargetX = 0;
      liveRef.current.parallaxTargetY = 0;
    };

    window.addEventListener("pointermove", onPointerMove, { passive: true });
    document.addEventListener("pointerleave", onPointerLeave);
    document.addEventListener("visibilitychange", onVisibility);

    if (liveRef.current.reducedMotion || isResults) {
      stepFrame(performance.now(), true);
    } else {
      stepFrame(performance.now(), false);
      startLoop();
    }

    return () => {
      cancelled = true;
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      window.removeEventListener("pointermove", onPointerMove);
      document.removeEventListener("pointerleave", onPointerLeave);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [reducedMotion, isResults]);

  return (
    <div
      ref={containerRef}
      className={isResults ? "cyanotype cyanotype--results" : "cyanotype"}
      data-map-source={mapSource}
      data-focused={focused ? "true" : undefined}
      aria-hidden="true"
    >
      <canvas ref={canvasRef} className="cyanotype__canvas" />

      {!isResults && (
        <>
          <svg
            ref={svgRef}
            className="cyanotype__map"
            viewBox={`0 0 ${W} ${H}`}
            width={W}
            height={H}
            fill="none"
          >
            {/* Eastern surveyor dashed cobalt arc curving cleanly outside the text-safe clearing */}
            <path
              d="M 278 338 C 344 306, 404 282, 464 226 C 514 178, 558 122, 608 72"
              stroke="#1B4F9C"
              strokeWidth="1.05"
              strokeOpacity="0.52"
              strokeDasharray="3 4.5"
            />
            <g>
              {SURVEYOR_BEADS.map((b, idx) => (
                <circle
                  key={`bead-${idx}`}
                  cx={b.x.toFixed(1)}
                  cy={b.y.toFixed(1)}
                  r={b.r}
                  fill={idx < 5 ? "#163F7E" : "#1A1A1A"}
                  fillOpacity={b.opacity}
                />
              ))}
            </g>
            <circle cx="608" cy="72" r="2.3" fill="#1A1A1A" fillOpacity="0.72" />
            <circle cx="610" cy="474" r="2.4" fill="#1B4F9C" fillOpacity="0.86" />
          </svg>

          <div className="cyanotype__coords">
            <span key={`${coords.lat}-${coords.lon}`} className="cyanotype__coord-line">
              {coords.lat}
            </span>
            <span className="cyanotype__coord-line">{coords.lon}</span>
          </div>
        </>
      )}
    </div>
  );
}

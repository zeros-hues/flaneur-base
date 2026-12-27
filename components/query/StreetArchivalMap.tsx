"use client";

import { useEffect, useRef, useState } from "react";
import { useReducedMotion } from "@/lib/prefs";
import {
  fetchFullViewportParis,
  type ParisVectorTileData,
  type RoadTier,
} from "./paris-mvt";

const MAP_W = 1600;
const MAP_H = 1000;

// Timing contract (ms):
// 0-3500ms Inhale, 3500-7500ms Hold, 7500-11000ms Exhale, 11000-11600ms Quiet Beat (600ms)
const INHALE_MS = 3500;
const HOLD_END_MS = 7500;
const EXHALE_END_MS = 11000;
const CYCLE_TOTAL_MS = 11600;
const ARRIVAL_DELAY_MS = 320;

interface DistrictSpec {
  id: string;
  label: string;
  coords: string;
  /** Irregular street-hugging architectural polygon in 1600x1000 map space. */
  polygon: Array<[number, number]>;
  /** Anchor centroid in 1600x1000 space for feathered breathing mask expansion. */
  cx: number;
  cy: number;
  /** Micro-coordinate anchor just above the district's northern edge. */
  labelX: number;
  labelY: number;
}

// 4 Desktop Perimeter Anchor Zones — strictly outside central search safe zone (x: 440..1160, y: 240..740)
const DESKTOP_DISTRICTS: ReadonlyArray<DistrictSpec> = [
  {
    id: "marais-se",
    label: "Lower-Right",
    coords: `48°51'24"N · 2°21'05"E`,
    // Modest architectural wedge anchored over dense Châtelet / Marais Parisian blocks (east of Louvre)
    polygon: [
      [1296, 488],
      [1378, 444],
      [1494, 488],
      [1522, 636],
      [1464, 834],
      [1362, 742],
      [1236, 594],
    ],
    cx: 1388,
    cy: 618,
    labelX: 1390,
    labelY: 428,
  },
  {
    id: "etoile-nw",
    label: "Upper-Left",
    coords: `48°52'26"N · 2°17'42"E`,
    polygon: [
      [152, 134],
      [338, 108],
      [414, 212],
      [372, 376],
      [216, 408],
      [118, 286],
    ],
    cx: 266,
    cy: 256,
    labelX: 258,
    labelY: 94,
  },
  {
    id: "opera-ne",
    label: "Upper-Right",
    coords: `48°52'03"N · 2°20'18"E`,
    polygon: [
      [1194, 118],
      [1396, 102],
      [1472, 224],
      [1424, 374],
      [1258, 392],
      [1168, 256],
    ],
    cx: 1320,
    cy: 244,
    labelX: 1316,
    labelY: 88,
  },
  {
    id: "stgermain-sw",
    label: "Lower-Left",
    coords: `48°51'06"N · 2°18'54"E`,
    polygon: [
      [164, 548],
      [356, 516],
      [412, 652],
      [368, 838],
      [204, 864],
      [124, 712],
    ],
    cx: 270,
    cy: 690,
    labelX: 266,
    labelY: 500,
  },
];

// 4 Mobile Perimeter Anchor Zones (for narrow portrait 375x812 where cover crops X to ~550..1050)
// Strictly above y=230 and below y=760 — 0px overlap with centered search desk!
const MOBILE_DISTRICTS: ReadonlyArray<DistrictSpec> = [
  {
    id: "mob-se",
    label: "Lower-Right",
    coords: `48°51'24"N · 2°21'05"E`,
    polygon: [
      [786, 774],
      [964, 756],
      [1014, 862],
      [946, 954],
      [796, 938],
      [754, 846],
    ],
    cx: 882,
    cy: 856,
    labelX: 882,
    labelY: 742,
  },
  {
    id: "mob-nw",
    label: "Upper-Left",
    coords: `48°52'26"N · 2°17'42"E`,
    polygon: [
      [610, 62],
      [792, 48],
      [832, 148],
      [764, 224],
      [616, 210],
      [582, 126],
    ],
    cx: 704,
    cy: 138,
    labelX: 704,
    labelY: 36,
  },
  {
    id: "mob-ne",
    label: "Upper-Right",
    coords: `48°52'03"N · 2°20'18"E`,
    polygon: [
      [804, 58],
      [978, 48],
      [1018, 146],
      [954, 222],
      [814, 208],
      [776, 124],
    ],
    cx: 894,
    cy: 136,
    labelX: 894,
    labelY: 36,
  },
  {
    id: "mob-sw",
    label: "Lower-Left",
    coords: `48°51'06"N · 2°18'54"E`,
    polygon: [
      [604, 770],
      [782, 756],
      [824, 858],
      [758, 952],
      [616, 936],
      [576, 844],
    ],
    cx: 696,
    cy: 854,
    labelX: 696,
    labelY: 742,
  },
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

function easeOutCubic(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return 1 - Math.pow(1 - c, 3);
}

function easeInOutSine(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return -(Math.cos(Math.PI * c) - 1) / 2;
}

function tracePoly(ctx: CanvasRenderingContext2D, pts: Array<[number, number]>) {
  ctx.beginPath();
  ctx.moveTo(pts[0]![0], pts[0]![1]);
  for (let i = 1; i < pts.length; i++) {
    ctx.lineTo(pts[i]![0], pts[i]![1]);
  }
  ctx.closePath();
}

/**
 * Generates an instant high-craft Haussmann radial + courtyard architectural fallback
 * so the map looks engraved from frame 0 while real OpenFreeMap Paris tiles resolve (<250ms).
 */
function buildInstantParisFallback(): ParisVectorTileData {
  const rand = mulberry32(485124);
  const roads: ParisVectorTileData["roads"] = [];
  const buildings: ParisVectorTileData["buildings"] = [];

  // Radial star avenue network around upper-left Étoile (235, 195) & lower-right Bastille (1320, 680)
  const stars: Array<[number, number, number]> = [
    [220, 175, 12],
    [1310, 640, 8],
    [820, 160, 6],
  ];
  for (const [sx, sy, spokes] of stars) {
    for (let i = 0; i < spokes; i++) {
      const ang = (i / spokes) * Math.PI * 2 + 0.14;
      roads.push({
        tier: i % 2 === 0 ? "major" : "avenue",
        pts: [
          [sx + Math.cos(ang) * 26, sy + Math.sin(ang) * 26],
          [sx + Math.cos(ang) * 680, sy + Math.sin(ang) * 680],
        ],
      });
    }
  }

  // Orthogonal + tilted Haussmann blocks across 1600x1000
  for (let y = -40; y <= MAP_H + 40; y += 46) {
    roads.push({
      tier: y % 138 === 0 ? "avenue" : "street",
      pts: [
        [-40, y],
        [MAP_W * 0.5, y - 22 + (rand() - 0.5) * 16],
        [MAP_W + 40, y - 44],
      ],
    });
  }
  for (let x = -40; x <= MAP_W + 40; x += 58) {
    roads.push({
      tier: x % 174 === 0 ? "avenue" : "street",
      pts: [
        [x, -40],
        [x + 28 + (rand() - 0.5) * 18, MAP_H * 0.5],
        [x + 62, MAP_H + 40],
      ],
    });
  }

  // Architectural courtyard parcels
  for (let y = 16; y < MAP_H - 16; y += 46) {
    for (let x = 16; x < MAP_W - 16; x += 58) {
      if (rand() < 0.25) continue;
      const w = 26 + rand() * 18;
      const h = 18 + rand() * 16;
      const ox = x + (rand() - 0.5) * 10;
      const oy = y + (rand() - 0.5) * 8;
      buildings.push([
        [ox, oy],
        [ox + w, oy - 2],
        [ox + w + 2, oy + h],
        [ox + 1, oy + h + 1],
      ]);
    }
  }

  return { roads, water: [], buildings };
}

/**
 * Layer 1 — Full-Viewport Warm Pencil Architectural Base Map (#EAE6DC on #FCFBF8).
 * Renders crisp double-edged hollow avenues + courtyard outlines + soft radial center clearing.
 */
function paintBaseArchitecturalMap(
  ctx: CanvasRenderingContext2D,
  data: ParisVectorTileData,
  isMobile: boolean,
) {
  ctx.clearRect(0, 0, MAP_W, MAP_H);

  // 1. Seine riverbanks in whisper-pale paper tint with crisp quay outlines
  if (data.water.length > 0) {
    ctx.fillStyle = "rgba(234, 230, 220, 0.22)";
    ctx.strokeStyle = "#DCD6C9";
    ctx.lineWidth = 0.85;
    ctx.beginPath();
    for (const poly of data.water) {
      ctx.moveTo(poly[0]![0], poly[0]![1]);
      for (let i = 1; i < poly.length; i++) ctx.lineTo(poly[i]![0], poly[i]![1]);
      ctx.closePath();
    }
    ctx.fill();
    ctx.stroke();
  }

  // 2. Parisian courtyard building footprints — crisp warm pencil architectural blocks
  if (data.buildings.length > 0) {
    ctx.fillStyle = "rgba(244, 240, 231, 0.42)";
    ctx.strokeStyle = "#E1DCD0";
    ctx.lineWidth = 0.65;
    ctx.beginPath();
    for (const poly of data.buildings) {
      ctx.moveTo(poly[0]![0], poly[0]![1]);
      for (let i = 1; i < poly.length; i++) ctx.lineTo(poly[i]![0], poly[i]![1]);
      ctx.closePath();
    }
    ctx.fill();
    ctx.stroke();
  }

  // 3. Double-edged architectural streets (warm pencil outer casing + hollow #FCFBF8 inner road)
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  const roadSpecs: Array<{ tier: RoadTier; outer: number; inner: number; stroke: string }> = [
    { tier: "alley", outer: 1.5, inner: 0.6, stroke: "#E3DED2" },
    { tier: "street", outer: 2.75, inner: 1.45, stroke: "#DAD4C6" },
    { tier: "avenue", outer: 4.15, inner: 2.5, stroke: "#D2CBB9" },
    { tier: "major", outer: 5.85, inner: 3.9, stroke: "#C9C2B0" },
  ];

  // Pass 3a: Outer casings
  for (const cfg of roadSpecs) {
    ctx.strokeStyle = cfg.stroke;
    ctx.lineWidth = cfg.outer;
    ctx.beginPath();
    for (const road of data.roads) {
      if (road.tier !== cfg.tier) continue;
      ctx.moveTo(road.pts[0]![0], road.pts[0]![1]);
      for (let i = 1; i < road.pts.length; i++) ctx.lineTo(road.pts[i]![0], road.pts[i]![1]);
    }
    ctx.stroke();
  }

  // Pass 3b: Hollow bright cotton-paper street channels
  ctx.strokeStyle = "#FCFBF8";
  for (const cfg of roadSpecs) {
    ctx.lineWidth = cfg.inner;
    ctx.beginPath();
    for (const road of data.roads) {
      if (road.tier !== cfg.tier) continue;
      ctx.moveTo(road.pts[0]![0], road.pts[0]![1]);
      for (let i = 1; i < road.pts.length; i++) ctx.lineTo(road.pts[i]![0], road.pts[i]![1]);
    }
    ctx.stroke();
  }

  // 4. Soft luminous ivory radial clearing strictly behind the centered search column
  ctx.save();
  ctx.translate(MAP_W * 0.5, MAP_H * (isMobile ? 0.50 : 0.49));
  ctx.scale(isMobile ? 0.90 : 1.30, isMobile ? 0.62 : 0.86);
  const clearing = ctx.createRadialGradient(0, 0, 115, 0, 0, 405);
  clearing.addColorStop(0, "rgba(252, 251, 248, 0.99)");
  clearing.addColorStop(0.52, "rgba(252, 251, 248, 0.93)");
  clearing.addColorStop(0.78, "rgba(252, 251, 248, 0.44)");
  clearing.addColorStop(1, "rgba(252, 251, 248, 0)");
  ctx.fillStyle = clearing;
  ctx.beginPath();
  ctx.arc(0, 0, 405, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

/**
 * Layer 2 — Pre-baked Sharp Archival Cobalt (#1B4F9C) District with Feathered Outer Perimeter ONLY.
 * Shares exact 1600x1000 projection with Layer 1 (0.00px grid drift).
 * Sub-Pass A renders a subtle feathered cobalt halo strictly outside/along the polygon rim;
 * Sub-Pass B clips sharply (0px blur!) to render crisp cobalt building parcels, architectural
 * hatching, and double-edged hollow streets matching the reference engraving.
 */
function bakeCobaltDistrict(
  data: ParisVectorTileData,
  district: DistrictSpec,
  dpr: number,
): HTMLCanvasElement {
  const pw = Math.round(MAP_W * dpr);
  const ph = Math.round(MAP_H * dpr);

  // Offscreen A: Razor-sharp inner architectural engraving (ZERO blur on any inner line!)
  const sharpCanvas = document.createElement("canvas");
  sharpCanvas.width = pw;
  sharpCanvas.height = ph;
  const sctx = sharpCanvas.getContext("2d")!;
  sctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  // Compute district bounding box with generous bleed for feathered dissolve
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const [px, py] of district.polygon) {
    if (px < minX) minX = px;
    if (px > maxX) maxX = px;
    if (py < minY) minY = py;
    if (py > maxY) maxY = py;
  }
  const pad = 36;
  const inDistrictBox = (pts: Array<[number, number]>) => {
    for (let i = 0; i < pts.length; i++) {
      const [x, y] = pts[i]!;
      if (x >= minX - pad && x <= maxX + pad && y >= minY - pad && y <= maxY + pad) return true;
    }
    return false;
  };

  // Subtle paper-tinted cobalt district ground wash inside district bbox
  sctx.fillStyle = "rgba(27, 79, 156, 0.065)";
  sctx.fillRect(minX - pad, minY - pad, maxX - minX + pad * 2, maxY - minY + pad * 2);

  // Water tint inside district if Seine touches edge
  if (data.water.length > 0) {
    sctx.fillStyle = "rgba(27, 79, 156, 0.085)";
    sctx.beginPath();
    for (const poly of data.water) {
      if (!inDistrictBox(poly)) continue;
      sctx.moveTo(poly[0]![0], poly[0]![1]);
      for (let i = 1; i < poly.length; i++) sctx.lineTo(poly[i]![0], poly[i]![1]);
      sctx.closePath();
    }
    sctx.fill();
  }

  // Hand-tinted cobalt building parcels with crisp 0.9px #1B4F9C borders
  const shadeAlphas = [0.14, 0.20, 0.27, 0.34] as const;
  const buckets: Array<Array<Array<[number, number]>>> = [[], [], [], []];
  for (let b = 0; b < data.buildings.length; b++) {
    const poly = data.buildings[b]!;
    if (!inDistrictBox(poly)) continue;
    buckets[b & 3]!.push(poly);
  }
  for (let s = 0; s < buckets.length; s++) {
    const polys = buckets[s]!;
    if (!polys.length) continue;
    sctx.fillStyle = `rgba(27, 79, 156, ${shadeAlphas[s]})`;
    sctx.strokeStyle = "rgba(27, 79, 156, 0.78)";
    sctx.lineWidth = 0.9;
    sctx.beginPath();
    for (const poly of polys) {
      sctx.moveTo(poly[0]![0], poly[0]![1]);
      for (let i = 1; i < poly.length; i++) sctx.lineTo(poly[i]![0], poly[i]![1]);
      sctx.closePath();
    }
    sctx.fill();
    sctx.stroke();
  }

  // Delicate 45deg architectural engraving hatch across the district
  sctx.save();
  sctx.strokeStyle = "rgba(27, 79, 156, 0.11)";
  sctx.lineWidth = 0.55;
  sctx.beginPath();
  for (let d = minX - (maxY - minY) - pad; d < maxX + pad + 40; d += 7) {
    sctx.moveTo(d, maxY + pad);
    sctx.lineTo(d + (maxY - minY) + pad * 2, minY - pad);
  }
  sctx.stroke();
  sctx.restore();

  // Sharp co-registered Archival Cobalt double-edged avenues & hollow #FCFBF8 streets
  sctx.lineCap = "round";
  sctx.lineJoin = "round";
  const cobaltRoads: Array<{ tier: RoadTier; outer: number; inner: number; stroke: string }> = [
    { tier: "alley", outer: 1.7, inner: 0.65, stroke: "rgba(27, 79, 156, 0.65)" },
    { tier: "street", outer: 3.1, inner: 1.55, stroke: "rgba(27, 79, 156, 0.88)" },
    { tier: "avenue", outer: 4.5, inner: 2.6, stroke: "#1B4F9C" },
    { tier: "major", outer: 6.2, inner: 4.0, stroke: "#1B4F9C" },
  ];

  for (const cfg of cobaltRoads) {
    sctx.strokeStyle = cfg.stroke;
    sctx.lineWidth = cfg.outer;
    sctx.beginPath();
    for (const road of data.roads) {
      if (road.tier !== cfg.tier || !inDistrictBox(road.pts)) continue;
      sctx.moveTo(road.pts[0]![0], road.pts[0]![1]);
      for (let i = 1; i < road.pts.length; i++) sctx.lineTo(road.pts[i]![0], road.pts[i]![1]);
    }
    sctx.stroke();
  }

  sctx.strokeStyle = "#FCFBF8";
  for (const cfg of cobaltRoads) {
    sctx.lineWidth = cfg.inner;
    sctx.beginPath();
    for (const road of data.roads) {
      if (road.tier !== cfg.tier || !inDistrictBox(road.pts)) continue;
      sctx.moveTo(road.pts[0]![0], road.pts[0]![1]);
      for (let i = 1; i < road.pts.length; i++) sctx.lineTo(road.pts[i]![0], road.pts[i]![1]);
    }
    sctx.stroke();
  }

  // Offscreen B: Soft-feathered alpha mask — 100% opaque across inner architectural core,
  // softly dissolving ONLY along the outermost ~14px perimeter rim (NO knife-cut sticker edge!)
  const maskCanvas = document.createElement("canvas");
  maskCanvas.width = pw;
  maskCanvas.height = ph;
  const mctx = maskCanvas.getContext("2d")!;
  mctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  mctx.filter = "blur(9px)";
  tracePoly(mctx, district.polygon);
  mctx.fillStyle = "#000000";
  mctx.fill();
  mctx.filter = "none";

  // Apply feathered edge alpha mask to the razor-sharp inner engraving
  sctx.save();
  sctx.setTransform(1, 0, 0, 1, 0, 0);
  sctx.globalCompositeOperation = "destination-in";
  sctx.drawImage(maskCanvas, 0, 0);
  sctx.restore();

  // Final District Canvas: whisper-soft cobalt perimeter halo underneath + feathered-edge sharp engraving on top
  const canvas = document.createElement("canvas");
  canvas.width = pw;
  canvas.height = ph;
  const ctx = canvas.getContext("2d")!;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  ctx.save();
  ctx.filter = "blur(13px)";
  tracePoly(ctx, district.polygon);
  ctx.fillStyle = "rgba(27, 79, 156, 0.10)";
  ctx.fill();
  ctx.strokeStyle = "rgba(27, 79, 156, 0.16)";
  ctx.lineWidth = 10;
  ctx.stroke();
  ctx.restore();

  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(sharpCanvas, 0, 0);
  ctx.restore();

  return canvas;
}

/**
 * Full-Viewport Co-Registered Dual-Layer Parisian Architectural Map for The Street (/).
 * - Layer 1: Full-viewport ultra-fine warm pencil (#EAE6DC) Paris street grid + soft center clearing.
 * - Layer 2: Modest sharp Archival Cobalt (#1B4F9C) district with feathered outer halo ONLY,
 *   breathing cleanly across 4 non-overlapping perimeter quadrants (11s cycle + 600ms quiet beat).
 * - Focus/Typing Stillness: Immediately freezes breathing clock & dims active district to 35% (350ms).
 * - Idle-Only Parallax: ±4px max, heavy damping lerp 0.06 (disabled on focus/typing & reduced motion).
 */
export function StreetArchivalMap({
  focused = false,
  typing = false,
  leaving = false,
}: {
  focused?: boolean;
  typing?: boolean;
  leaving?: boolean;
}) {
  const reducedMotion = useReducedMotion();
  const stageRef = useRef<HTMLDivElement>(null);
  const planeRef = useRef<HTMLDivElement>(null);
  const baseCanvasRef = useRef<HTMLCanvasElement>(null);
  const districtCanvasRefs = useRef<Array<HTMLCanvasElement | null>>([null, null, null, null]);
  const districtWrapRefs = useRef<Array<HTMLDivElement | null>>([null, null, null, null]);
  const coordRef = useRef<SVGTextElement>(null);

  const [isMobile, setIsMobile] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [mapSource, setMapSource] = useState<"fallback" | "openfreemap-paris">("fallback");

  const districts = isMobile ? MOBILE_DISTRICTS : DESKTOP_DISTRICTS;
  const activeDistrict = districts[activeIndex] ?? districts[0]!;

  const liveRef = useRef({
    focused,
    typing,
    leaving,
    reducedMotion,
    activeIndex: 0,
    cycleMs: 0,
    arrivedMs: 0,
    parallaxX: 0,
    parallaxY: 0,
    parallaxTargetX: 0,
    parallaxTargetY: 0,
    dimMultiplier: 1,
  });

  liveRef.current.focused = focused;
  liveRef.current.typing = typing;
  liveRef.current.leaving = leaving;
  liveRef.current.reducedMotion = reducedMotion;

  useEffect(() => {
    const mq = window.matchMedia("(max-width: 768px)");
    const update = () => setIsMobile(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);

  // Bake Base Map + 4 Co-Registered Cobalt Districts ONCE (instant fallback -> live OpenFreeMap Paris)
  useEffect(() => {
    const baseCanvas = baseCanvasRef.current;
    if (!baseCanvas) return;
    const baseCtx = baseCanvas.getContext("2d");
    if (!baseCtx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    baseCanvas.width = Math.round(MAP_W * dpr);
    baseCanvas.height = Math.round(MAP_H * dpr);
    baseCtx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const paintAll = (data: ParisVectorTileData) => {
      baseCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      paintBaseArchitecturalMap(baseCtx, data, isMobile);

      districts.forEach((spec, idx) => {
        const target = districtCanvasRefs.current[idx];
        if (!target) return;
        const baked = bakeCobaltDistrict(data, spec, dpr);
        target.width = baked.width;
        target.height = baked.height;
        const tctx = target.getContext("2d");
        if (tctx) {
          tctx.clearRect(0, 0, target.width, target.height);
          tctx.drawImage(baked, 0, 0);
        }
      });
    };

    // Frame 0: immediate crisp architectural fallback
    paintAll(buildInstantParisFallback());

    let cancelled = false;
    fetchFullViewportParis()
      .then((parisData) => {
        if (cancelled) return;
        paintAll(parisData);
        setMapSource("openfreemap-paris");
      })
      .catch(() => {
        // Keep high-craft Haussmann fallback silently if offline
      });

    return () => {
      cancelled = true;
    };
  }, [isMobile, districts]);

  // Master 60fps GPU-composited Breathing Clock (11s + 600ms quiet beat) + Focus Freeze + Idle Parallax
  useEffect(() => {
    let rafId: number | null = null;
    let lastMs = performance.now();
    const mountMs = lastMs;

    const applyStaticReducedMotion = () => {
      for (let i = 0; i < 4; i++) {
        const wrap = districtWrapRefs.current[i];
        if (!wrap) continue;
        const isFirst = i === 0;
        const targetOpacity = isFirst ? (liveRef.current.focused || liveRef.current.typing ? 0.35 : 1) : 0;
        wrap.style.opacity = String(targetOpacity);
        wrap.style.transform = "scale(1)";
      }
      if (planeRef.current) {
        planeRef.current.style.transform = "translate3d(0px, 0px, 0px)";
      }
      if (stageRef.current) {
        stageRef.current.dataset.breathingPhase = "reduced-static";
        stageRef.current.dataset.activeDistrict = districts[0]!.id;
      }
    };

    if (reducedMotion) {
      applyStaticReducedMotion();
      return;
    }

    const tick = (nowMs: number) => {
      const dt = Math.min(50, Math.max(0, nowMs - lastMs));
      lastMs = nowMs;

      const s = liveRef.current;
      const isStill = s.focused || s.typing || s.leaving;

      // Advance breathing clock ONLY when idle, visible, and past the 320ms typography arrival delay
      const sinceMount = nowMs - mountMs;
      if (!isStill && !document.hidden && sinceMount >= ARRIVAL_DELAY_MS) {
        s.cycleMs += dt;
        if (s.cycleMs >= CYCLE_TOTAL_MS) {
          s.cycleMs -= CYCLE_TOTAL_MS;
          const nextIdx = (s.activeIndex + 1) % 4;
          s.activeIndex = nextIdx;
          setActiveIndex(nextIdx);
        }
      }

      // Compute cycle opacity, mask expansion & phase label
      const t = s.cycleMs;
      let cycleOpacity = 0;
      let maskScale = 0.88;
      let phase: "waiting" | "inhale" | "hold" | "exhale" | "quiet" = "waiting";

      if (sinceMount < ARRIVAL_DELAY_MS) {
        cycleOpacity = 0;
        maskScale = 0.88;
        phase = "waiting";
      } else if (t < INHALE_MS) {
        const p = easeOutCubic(t / INHALE_MS);
        cycleOpacity = p;
        maskScale = 0.88 + p * 0.12; // 0.88 -> 1.0
        phase = "inhale";
      } else if (t < HOLD_END_MS) {
        const p = easeInOutSine((t - INHALE_MS) / (HOLD_END_MS - INHALE_MS));
        cycleOpacity = 1;
        maskScale = 1.0 + p * 0.012; // 1.0 -> 1.012
        phase = "hold";
      } else if (t < EXHALE_END_MS) {
        const p = easeInOutSine((t - HOLD_END_MS) / (EXHALE_END_MS - HOLD_END_MS));
        cycleOpacity = 1 - p;
        maskScale = 1.012 - p * 0.022;
        phase = "exhale";
      } else {
        cycleOpacity = 0;
        maskScale = 0.88;
        phase = "quiet";
      }

      // Focus/Typing Stillness dim: 350ms smooth dim to 0.35 on focus/typing; 400ms smooth restore on blur
      const targetDim = s.leaving ? 0 : isStill ? 0.35 : 1.0;
      const dimRate = isStill ? 1 - Math.exp(-dt / 120) : 1 - Math.exp(-dt / 140);
      s.dimMultiplier += (targetDim - s.dimMultiplier) * dimRate;

      // Apply opacity & feathered mask expansion strictly around active district centroid using
      // exact object-fit: cover pixel projection (sub-pixel lock on every viewport aspect ratio!)
      const activeSpec = districts[s.activeIndex] ?? districts[0]!;
      const finalOpacity = Math.max(0, Math.min(1, cycleOpacity * s.dimMultiplier));
      const boxW = planeRef.current?.clientWidth || window.innerWidth || MAP_W;
      const boxH = planeRef.current?.clientHeight || window.innerHeight || MAP_H;
      const coverScale = Math.max(boxW / MAP_W, boxH / MAP_H);
      const offsetX = (boxW - MAP_W * coverScale) / 2;
      const offsetY = (boxH - MAP_H * coverScale) / 2;
      const px = offsetX + activeSpec.cx * coverScale;
      const py = offsetY + activeSpec.cy * coverScale;
      const innerRpx = (isMobile ? 135 : 190) * coverScale * maskScale;
      const outerRpx = (isMobile ? 190 : 275) * coverScale * maskScale;
      const maskValue = `radial-gradient(circle at ${px.toFixed(1)}px ${py.toFixed(1)}px, rgba(0,0,0,1) ${innerRpx.toFixed(1)}px, rgba(0,0,0,0.92) ${(innerRpx + 22 * coverScale).toFixed(1)}px, rgba(0,0,0,0) ${outerRpx.toFixed(1)}px)`;

      for (let i = 0; i < 4; i++) {
        const wrap = districtWrapRefs.current[i];
        if (!wrap) continue;
        if (i === s.activeIndex) {
          wrap.style.opacity = finalOpacity.toFixed(4);
          wrap.style.webkitMaskImage = maskValue;
          wrap.style.maskImage = maskValue;
        } else {
          wrap.style.opacity = "0";
        }
      }

      if (coordRef.current) {
        coordRef.current.style.opacity = finalOpacity.toFixed(4);
      }

      // Idle-only desktop pointer parallax (±4px max, heavy damping lerp 0.06)
      const targetPx = isStill || isMobile ? 0 : s.parallaxTargetX;
      const targetPy = isStill || isMobile ? 0 : s.parallaxTargetY;
      s.parallaxX += (targetPx - s.parallaxX) * 0.06;
      s.parallaxY += (targetPy - s.parallaxY) * 0.06;

      if (planeRef.current) {
        planeRef.current.style.transform = `translate3d(${s.parallaxX.toFixed(2)}px, ${s.parallaxY.toFixed(2)}px, 0px)`;
      }

      if (stageRef.current) {
        stageRef.current.dataset.breathingPhase = isStill ? "paused" : phase;
        stageRef.current.dataset.activeDistrict = activeSpec.id;
        stageRef.current.dataset.cycleMs = String(Math.round(s.cycleMs));
        stageRef.current.dataset.districtOpacity = finalOpacity.toFixed(3);
      }

      rafId = window.requestAnimationFrame(tick);
    };

    const onPointerMove = (e: PointerEvent) => {
      if (e.pointerType === "touch" || liveRef.current.reducedMotion) return;
      const nx = (e.clientX / Math.max(1, window.innerWidth) - 0.5) * 2; // -1..1
      const ny = (e.clientY / Math.max(1, window.innerHeight) - 0.5) * 2;
      liveRef.current.parallaxTargetX = -nx * 4;
      liveRef.current.parallaxTargetY = -ny * 4;
    };

    const onPointerLeave = () => {
      liveRef.current.parallaxTargetX = 0;
      liveRef.current.parallaxTargetY = 0;
    };

    window.addEventListener("pointermove", onPointerMove, { passive: true });
    document.addEventListener("pointerleave", onPointerLeave);
    rafId = window.requestAnimationFrame(tick);

    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      window.removeEventListener("pointermove", onPointerMove);
      document.removeEventListener("pointerleave", onPointerLeave);
    };
  }, [reducedMotion, isMobile, districts]);

  // Also sync static reduced-motion opacity immediately when focus changes
  useEffect(() => {
    if (!reducedMotion) return;
    const wrap = districtWrapRefs.current[0];
    if (wrap) {
      wrap.style.opacity = leaving ? "0" : focused || typing ? "0.35" : "1";
    }
    if (coordRef.current) {
      coordRef.current.style.opacity = leaving ? "0" : focused || typing ? "0.35" : "1";
    }
  }, [reducedMotion, focused, typing, leaving]);

  return (
    <div
      ref={stageRef}
      className={`street-map${leaving ? " street-map--leaving" : ""}`}
      data-map-source={mapSource}
      aria-hidden="true"
    >
      <div ref={planeRef} className="street-map__plane">
        {/* Layer 1: Full-Viewport Warm Pencil Architectural Base Grid (#EAE6DC) */}
        <canvas ref={baseCanvasRef} className="street-map__canvas street-map__canvas--base" />

        {/* Layer 2: 4 Co-Registered Sharp Archival Cobalt (#1B4F9C) Perimeter Districts */}
        {districts.map((spec, idx) => (
          <div
            key={spec.id}
            ref={(el) => {
              districtWrapRefs.current[idx] = el;
            }}
            className="street-map__district"
            style={{ opacity: 0 }}
          >
            <canvas
              ref={(el) => {
                districtCanvasRefs.current[idx] = el;
              }}
              className="street-map__canvas street-map__canvas--cobalt"
            />
          </div>
        ))}

        {/* Co-Registered Micro-Coordinate SVG Overlay (identical slice projection -> 0px drift) */}
        <svg
          className="street-map__coords-svg"
          viewBox={`0 0 ${MAP_W} ${MAP_H}`}
          preserveAspectRatio="xMidYMid slice"
          fill="none"
        >
          <text
            key={activeDistrict.id}
            ref={coordRef}
            x={activeDistrict.labelX}
            y={activeDistrict.labelY}
            textAnchor="middle"
            className="street-map__coord-label"
          >
            {activeDistrict.coords}
          </text>
        </svg>
      </div>
    </div>
  );
}

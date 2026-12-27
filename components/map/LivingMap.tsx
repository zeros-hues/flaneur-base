"use client";

import { useEffect, useRef, useState } from "react";
import { useReducedMotion } from "@/lib/prefs";
import {
  fetchFullViewportParis,
  type ParisVectorTileData,
  type RoadTier,
} from "@/components/query/paris-mvt";

const MAP_W = 1600;
const MAP_H = 1000;

// Loading reveal & 12s ambient breathing contract (ms)
const REVEAL_MS = 1200;
const INHALE_MS = 3800;
const HOLD_END_MS = 8200;
const EXHALE_END_MS = 12000;
const CYCLE_TOTAL_MS = 12600; // 12s cycle + 600ms quiet beat

// 3-plane parallax contract (heavy damping lerp 0.05, max ±8px active filament shift)
const PARALLAX_LERP = 0.05;
const MAX_SHIFT_FILAMENT = 8;
const RELIEF_DEPTH_RATIO = 0.38; // ±3.04px sunken relief plane

interface DistrictSpec {
  id: string;
  label: string;
  coords: string;
  polygon: Array<[number, number]>;
  cx: number;
  cy: number;
  labelX: number;
  labelY: number;
}

interface FilamentPath {
  pts: Array<[number, number]>;
  cumLen: number[];
  totalLen: number;
  isAmber: boolean;
  speed: number;
  phaseOffset: number;
  distFromCenter: number;
}

// 4 Desktop Perimeter Anchor Zones — Q0 starts in Upper-Left (Arc de Triomphe 12-spoke star)
// Strictly outside central search safe zone (x: 420..1180, y: 240..720) -> 0px text overlap!
const DESKTOP_DISTRICTS: ReadonlyArray<DistrictSpec> = [
  {
    id: "etoile-nw",
    label: "Upper-Left",
    coords: `48°52'26"N · 2°17'42"E`,
    polygon: [
      [112, 162],
      [340, 138],
      [416, 250],
      [368, 424],
      [204, 448],
      [92, 316],
    ],
    cx: 256,
    cy: 290,
    labelX: 254,
    labelY: 124,
  },
  {
    id: "marais-se",
    label: "Lower-Right",
    coords: `48°51'24"N · 2°21'05"E`,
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
    id: "opera-ne",
    label: "Upper-Right",
    coords: `48°52'03"N · 2°20'18"E`,
    polygon: [
      [1194, 158],
      [1396, 142],
      [1472, 260],
      [1424, 408],
      [1258, 424],
      [1168, 292],
    ],
    cx: 1320,
    cy: 282,
    labelX: 1316,
    labelY: 126,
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

// 4 Mobile Perimeter Anchor Zones — strictly above y=224 and below y=756 (0px overlap at 375x812!)
const MOBILE_DISTRICTS: ReadonlyArray<DistrictSpec> = [
  {
    id: "mob-nw",
    label: "Upper-Left",
    coords: `48°52'26"N · 2°17'42"E`,
    polygon: [
      [602, 192],
      [796, 184],
      [836, 256],
      [766, 314],
      [614, 304],
      [578, 240],
    ],
    cx: 704,
    cy: 248,
    labelX: 704,
    labelY: 174,
  },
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
    id: "mob-ne",
    label: "Upper-Right",
    coords: `48°52'03"N · 2°20'18"E`,
    polygon: [
      [804, 190],
      [978, 184],
      [1018, 254],
      [954, 312],
      [814, 302],
      [776, 238],
    ],
    cx: 894,
    cy: 246,
    labelX: 894,
    labelY: 174,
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

/** Exact cubic-bezier(0.25, 1, 0.5, 1) solver for the 1200ms capillary ink-bloom reveal. */
function cubicBezierReveal(x: number): number {
  const clamped = Math.max(0, Math.min(1, x));
  if (clamped === 0 || clamped === 1) return clamped;
  const x1 = 0.25, y1 = 1.0, x2 = 0.5, y2 = 1.0;
  let t = clamped;
  for (let i = 0; i < 6; i++) {
    const inv = 1 - t;
    const bx = 3 * inv * inv * t * x1 + 3 * inv * t * t * x2 + t * t * t;
    const dbx = 3 * inv * inv * x1 + 6 * inv * t * (x2 - x1) + 3 * t * t * (1 - x2);
    if (Math.abs(dbx) < 1e-5) break;
    t = Math.max(0, Math.min(1, t - (bx - clamped) / dbx));
  }
  const inv = 1 - t;
  return 3 * inv * inv * t * y1 + 3 * inv * t * t * y2 + t * t * t;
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

function buildInstantParisFallback(): ParisVectorTileData {
  const rand = mulberry32(485124);
  const roads: ParisVectorTileData["roads"] = [];
  const buildings: ParisVectorTileData["buildings"] = [];

  const stars: Array<[number, number, number]> = [
    [245, 225, 12],
    [1365, 625, 8],
    [820, 160, 6],
  ];
  for (const [sx, sy, spokes] of stars) {
    for (let i = 0; i < spokes; i++) {
      const ang = (i / spokes) * Math.PI * 2 + 0.14;
      roads.push({
        tier: i % 2 === 0 ? "major" : "avenue",
        pts: [
          [sx + Math.cos(ang) * 24, sy + Math.sin(ang) * 24],
          [sx + Math.cos(ang) * 680, sy + Math.sin(ang) * 680],
        ],
      });
    }
  }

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
 * Plane 1 (Sunken/Relief): Subtle recessed parchment relief with Seine riverbed,
 * gardens, and softly letterpress-debossed Parisian courtyard footprints.
 */
function paintReliefPlane(ctx: CanvasRenderingContext2D, data: ParisVectorTileData) {
  ctx.clearRect(0, 0, MAP_W, MAP_H);

  // Subtle warm archival paper atmospheric lighting gradient (top-left sunlit -> bottom-right warm vellum)
  const paperGrad = ctx.createLinearGradient(0, 0, MAP_W, MAP_H);
  paperGrad.addColorStop(0, "#FDFCF9");
  paperGrad.addColorStop(0.55, "#FCFBF8");
  paperGrad.addColorStop(1, "#F6F3EB");
  ctx.fillStyle = paperGrad;
  ctx.fillRect(0, 0, MAP_W, MAP_H);

  // Sunken Seine riverbed with subtle recessed bank rim
  if (data.water.length > 0) {
    ctx.save();
    ctx.fillStyle = "rgba(224, 219, 206, 0.34)";
    ctx.strokeStyle = "rgba(205, 198, 183, 0.72)";
    ctx.lineWidth = 1.0;
    ctx.beginPath();
    for (const poly of data.water) {
      ctx.moveTo(poly[0]![0], poly[0]![1]);
      for (let i = 1; i < poly.length; i++) ctx.lineTo(poly[i]![0], poly[i]![1]);
      ctx.closePath();
    }
    ctx.fill();
    ctx.stroke();

    // Soft inner recessed bank highlight
    ctx.translate(1.2, 1.2);
    ctx.strokeStyle = "rgba(255, 254, 250, 0.65)";
    ctx.lineWidth = 0.8;
    ctx.stroke();
    ctx.restore();
  }

  // Debossed architectural courtyard footprints (letterpress tactile relief)
  if (data.buildings.length > 0) {
    ctx.save();
    ctx.fillStyle = "rgba(239, 234, 223, 0.48)";
    ctx.strokeStyle = "#E0DACE";
    ctx.lineWidth = 0.65;
    ctx.beginPath();
    for (const poly of data.buildings) {
      ctx.moveTo(poly[0]![0], poly[0]![1]);
      for (let i = 1; i < poly.length; i++) ctx.lineTo(poly[i]![0], poly[i]![1]);
      ctx.closePath();
    }
    ctx.fill();
    ctx.stroke();

    // Subtle sunlit top-left bevel catch-light on relief blocks
    ctx.translate(-0.7, -0.7);
    ctx.strokeStyle = "rgba(255, 253, 248, 0.62)";
    ctx.lineWidth = 0.5;
    ctx.stroke();
    ctx.restore();
  }
}

/**
 * Plane 2a (Active Street Filament Layer): Crisp 1px double-edged vector cartography
 * + soft luminous radial center clearing & diffused contact attenuation beneath the vellum desk.
 */
function paintStreetFilamentPlane(
  ctx: CanvasRenderingContext2D,
  data: ParisVectorTileData,
  isMobile: boolean,
) {
  ctx.clearRect(0, 0, MAP_W, MAP_H);

  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  const roadSpecs: Array<{ tier: RoadTier; outer: number; inner: number; stroke: string }> = [
    { tier: "alley", outer: 1.45, inner: 0.55, stroke: "#E2DDD0" },
    { tier: "street", outer: 2.75, inner: 1.45, stroke: "#D8D2C4" },
    { tier: "avenue", outer: 4.15, inner: 2.5, stroke: "#CFC8B6" },
    { tier: "major", outer: 5.85, inner: 3.9, stroke: "#C6BFA9" },
  ];

  // Outer warm-pencil architectural street casings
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

  // Hollow bright cotton street channels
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

  // Luminous radial cotton-paper clearing strictly behind the elevated search desk
  ctx.save();
  ctx.translate(MAP_W * 0.5, MAP_H * (isMobile ? 0.50 : 0.49));
  ctx.scale(isMobile ? 0.90 : 1.32, isMobile ? 0.64 : 0.88);
  const clearing = ctx.createRadialGradient(0, 0, 115, 0, 0, 415);
  clearing.addColorStop(0, "rgba(252, 251, 248, 0.99)");
  clearing.addColorStop(0.54, "rgba(252, 251, 248, 0.93)");
  clearing.addColorStop(0.80, "rgba(252, 251, 248, 0.45)");
  clearing.addColorStop(1, "rgba(252, 251, 248, 0)");
  ctx.fillStyle = clearing;
  ctx.beginPath();
  ctx.arc(0, 0, 415, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Soft, diffused contact-light attenuation directly beneath the floating search card
  // (gives genuine elevated glassine-vellum depth on canvas with ZERO CSS box-shadow!)
  ctx.save();
  ctx.translate(MAP_W * 0.5, MAP_H * (isMobile ? 0.44 : 0.465));
  ctx.scale(isMobile ? 1.0 : 1.65, isMobile ? 0.24 : 0.26);
  const contact = ctx.createRadialGradient(0, 0, 40, 0, 0, 210);
  contact.addColorStop(0, "rgba(26, 26, 26, 0.036)");
  contact.addColorStop(0.55, "rgba(26, 26, 26, 0.016)");
  contact.addColorStop(1, "rgba(26, 26, 26, 0)");
  ctx.fillStyle = contact;
  ctx.beginPath();
  ctx.arc(0, 0, 210, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

/**
 * Pre-baked Sharp Archival Cobalt (#1B4F9C) District with Feathered Outer Perimeter ONLY.
 */
function bakeCobaltDistrict(
  data: ParisVectorTileData,
  district: DistrictSpec,
  dpr: number,
): HTMLCanvasElement {
  const pw = Math.round(MAP_W * dpr);
  const ph = Math.round(MAP_H * dpr);

  const sharpCanvas = document.createElement("canvas");
  sharpCanvas.width = pw;
  sharpCanvas.height = ph;
  const sctx = sharpCanvas.getContext("2d")!;
  sctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const [px, py] of district.polygon) {
    if (px < minX) minX = px;
    if (px > maxX) maxX = px;
    if (py < minY) minY = py;
    if (py > maxY) maxY = py;
  }
  const pad = 38;
  const inDistrictBox = (pts: Array<[number, number]>) => {
    for (let i = 0; i < pts.length; i++) {
      const [x, y] = pts[i]!;
      if (x >= minX - pad && x <= maxX + pad && y >= minY - pad && y <= maxY + pad) return true;
    }
    return false;
  };

  sctx.fillStyle = "rgba(27, 79, 156, 0.068)";
  sctx.fillRect(minX - pad, minY - pad, maxX - minX + pad * 2, maxY - minY + pad * 2);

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
    sctx.strokeStyle = "rgba(27, 79, 156, 0.80)";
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

  // 45deg architectural engraving hatch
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

  // Co-registered razor-sharp cobalt street filaments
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

  // Soft-feathered outer perimeter alpha mask (inner 85% stays 100% razor-sharp)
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

  sctx.save();
  sctx.setTransform(1, 0, 0, 1, 0, 0);
  sctx.globalCompositeOperation = "destination-in";
  sctx.drawImage(maskCanvas, 0, 0);
  sctx.restore();

  const canvas = document.createElement("canvas");
  canvas.width = pw;
  canvas.height = ph;
  const ctx = canvas.getContext("2d")!;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  // Subtle ambient outer cobalt bloom halo
  ctx.save();
  ctx.filter = "blur(14px)";
  tracePoly(ctx, district.polygon);
  ctx.fillStyle = "rgba(27, 79, 156, 0.11)";
  ctx.fill();
  ctx.strokeStyle = "rgba(27, 79, 156, 0.17)";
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
 * Extracts real OpenFreeMap street filament polylines within a district's capillary zone
 * so golden-amber and cobalt luminescent tracers travel along genuine Paris avenues.
 */
function buildDistrictFilaments(
  data: ParisVectorTileData,
  district: DistrictSpec,
): FilamentPath[] {
  const rand = mulberry32(Math.round(district.cx * 31 + district.cy * 17));
  const maxRadius = 250;
  const result: FilamentPath[] = [];

  for (const road of data.roads) {
    if (road.tier === "alley") continue;
    // Check if road touches near district centroid
    let minD = Infinity;
    for (const [x, y] of road.pts) {
      const d = Math.hypot(x - district.cx, y - district.cy);
      if (d < minD) minD = d;
    }
    if (minD > maxRadius) continue;

    // Orient polyline outward from district centroid so capillary ink wicks outward!
    const first = road.pts[0]!;
    const last = road.pts[road.pts.length - 1]!;
    const dFirst = Math.hypot(first[0] - district.cx, first[1] - district.cy);
    const dLast = Math.hypot(last[0] - district.cx, last[1] - district.cy);
    const pts = dLast < dFirst ? [...road.pts].reverse() : road.pts;

    const cumLen: number[] = [0];
    let totalLen = 0;
    for (let i = 1; i < pts.length; i++) {
      totalLen += Math.hypot(pts[i]![0] - pts[i - 1]![0], pts[i]![1] - pts[i - 1]![1]);
      cumLen.push(totalLen);
    }
    if (totalLen < 28) continue;

    result.push({
      pts,
      cumLen,
      totalLen,
      isAmber: rand() < 0.38,
      speed: 0.72 + rand() * 0.56,
      phaseOffset: rand(),
      distFromCenter: minD,
    });
  }

  // Prioritize radial/central filaments and cap to 28 for crisp 60fps performance
  return result
    .sort((a, b) => a.distFromCenter - b.distFromCenter)
    .slice(0, 28);
}

function samplePolyline(path: FilamentPath, dist: number): [number, number] {
  const target = Math.max(0, Math.min(path.totalLen, dist));
  const { pts, cumLen } = path;
  for (let i = 1; i < cumLen.length; i++) {
    if (cumLen[i]! >= target) {
      const segStart = cumLen[i - 1]!;
      const segLen = Math.max(0.001, cumLen[i]! - segStart);
      const frac = (target - segStart) / segLen;
      const x = pts[i - 1]![0] + (pts[i]![0] - pts[i - 1]![0]) * frac;
      const y = pts[i - 1]![1] + (pts[i]![1] - pts[i - 1]![1]) * frac;
      return [x, y];
    }
  }
  return pts[pts.length - 1]!;
}

function drawPolylineSegment(
  ctx: CanvasRenderingContext2D,
  path: FilamentPath,
  startDist: number,
  endDist: number,
) {
  const s = Math.max(0, Math.min(path.totalLen, startDist));
  const e = Math.max(s, Math.min(path.totalLen, endDist));
  if (e - s < 1.5) return;

  const [sx, sy] = samplePolyline(path, s);
  ctx.beginPath();
  ctx.moveTo(sx, sy);
  for (let i = 1; i < path.cumLen.length; i++) {
    const d = path.cumLen[i]!;
    if (d > s && d < e) {
      ctx.lineTo(path.pts[i]![0], path.pts[i]![1]);
    }
  }
  const [ex, ey] = samplePolyline(path, e);
  ctx.lineTo(ex, ey);
  ctx.stroke();
}

/**
 * LivingMap — 3-Plane 3D Parallax & Luminescent Capillary Ink-Bloom Cartography for The Street (/).
 *
 * - Plane 1 (Sunken/Relief): Recessed parchment paper, Seine riverbed & debossed block footprints (0.38x parallax).
 * - Plane 2 (Active Filaments): Crisp 1px OpenFreeMap Paris vector streets + raking volumetric sunlight wash
 *   + 4 feathered Archival Cobalt (#1B4F9C) districts + real-vector golden-amber/cobalt capillary tracers (1.0x, ±8px, lerp 0.05).
 * - Plane 3 (Interface Vellum): Propagates counter-parallax CSS custom properties (--street-ui-px/py) for subtle floating elevation.
 * - Loading Reveal: 1200ms capillary ink-bloom (cubic-bezier(0.25, 1, 0.5, 1)) radiating from upper-left Étoile.
 * - Focus Stillness: Freezes breathing clock & tracers immediately, settling smoothly into a calm 32% watermark.
 * - Accessibility: Full prefers-reduced-motion bypass presenting a static, crisply lit relief map.
 */
export function LivingMap({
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
  const reliefPlaneRef = useRef<HTMLDivElement>(null);
  const filamentPlaneRef = useRef<HTMLDivElement>(null);
  const lightWashRef = useRef<HTMLDivElement>(null);
  const reliefCanvasRef = useRef<HTMLCanvasElement>(null);
  const streetCanvasRef = useRef<HTMLCanvasElement>(null);
  const tracerCanvasRef = useRef<HTMLCanvasElement>(null);
  const districtCanvasRefs = useRef<Array<HTMLCanvasElement | null>>([null, null, null, null]);
  const districtWrapRefs = useRef<Array<HTMLDivElement | null>>([null, null, null, null]);
  const coordRef = useRef<SVGTextElement>(null);

  const [isMobile, setIsMobile] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [mapSource, setMapSource] = useState<"fallback" | "openfreemap-paris">("fallback");

  const districts = isMobile ? MOBILE_DISTRICTS : DESKTOP_DISTRICTS;
  const activeDistrict = districts[activeIndex] ?? districts[0]!;
  const filamentsRef = useRef<FilamentPath[][]>([[], [], [], []]);

  const liveRef = useRef({
    focused,
    typing,
    leaving,
    reducedMotion,
    activeIndex: 0,
    revealMs: 0,
    cycleMs: INHALE_MS, // Hand off seamlessly from 1200ms capillary bloom straight into Q0 Hold!
    tracerClockMs: 0,
    parallaxX: 0,
    parallaxY: 0,
    parallaxTargetX: 0,
    parallaxTargetY: 0,
    dimMultiplier: 1,
    tracerAlpha: 1,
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

  // Bake Relief Plane + Active Street Plane + 4 Cobalt Districts + Filament Paths ONCE
  useEffect(() => {
    const reliefCanvas = reliefCanvasRef.current;
    const streetCanvas = streetCanvasRef.current;
    const tracerCanvas = tracerCanvasRef.current;
    if (!reliefCanvas || !streetCanvas || !tracerCanvas) return;

    const reliefCtx = reliefCanvas.getContext("2d");
    const streetCtx = streetCanvas.getContext("2d");
    if (!reliefCtx || !streetCtx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const pw = Math.round(MAP_W * dpr);
    const ph = Math.round(MAP_H * dpr);

    reliefCanvas.width = pw;
    reliefCanvas.height = ph;
    streetCanvas.width = pw;
    streetCanvas.height = ph;
    tracerCanvas.width = pw;
    tracerCanvas.height = ph;

    const paintAll = (data: ParisVectorTileData) => {
      reliefCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      paintReliefPlane(reliefCtx, data);

      streetCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      paintStreetFilamentPlane(streetCtx, data, isMobile);

      filamentsRef.current = districts.map((spec) => buildDistrictFilaments(data, spec));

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

  // Master 60fps Loop: 1200ms Capillary Ink-Bloom Reveal -> 12s Breathing -> Focus Freeze -> 3-Plane Parallax
  useEffect(() => {
    let rafId: number | null = null;
    let lastMs = performance.now();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    const setUiParallaxVars = (px: number, py: number) => {
      const root = stageRef.current?.parentElement;
      if (!root) return;
      root.style.setProperty("--street-ui-px", `${(-px * 0.22).toFixed(2)}px`);
      root.style.setProperty("--street-ui-py", `${(-py * 0.22).toFixed(2)}px`);
    };

    const applyStaticReducedMotion = () => {
      for (let i = 0; i < 4; i++) {
        const wrap = districtWrapRefs.current[i];
        if (!wrap) continue;
        const isFirst = i === 0;
        const targetOpacity = isFirst ? (liveRef.current.focused || liveRef.current.typing ? 0.32 : 1) : 0;
        wrap.style.opacity = String(targetOpacity);
        wrap.style.webkitMaskImage = "none";
        wrap.style.maskImage = "none";
      }
      if (reliefPlaneRef.current) reliefPlaneRef.current.style.transform = "translate3d(0px, 0px, 0px)";
      if (filamentPlaneRef.current) filamentPlaneRef.current.style.transform = "translate3d(0px, 0px, 0px)";
      setUiParallaxVars(0, 0);

      const tCanvas = tracerCanvasRef.current;
      if (tCanvas) {
        const tctx = tCanvas.getContext("2d");
        tctx?.clearRect(0, 0, tCanvas.width, tCanvas.height);
      }
      if (stageRef.current) {
        stageRef.current.dataset.revealState = "reduced-static";
        stageRef.current.dataset.breathingPhase = "reduced-static";
        stageRef.current.dataset.activeDistrict = districts[0]!.id;
        stageRef.current.dataset.districtOpacity = liveRef.current.focused || liveRef.current.typing ? "0.320" : "1.000";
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

      // 1. Advance 1200ms Luminescent Capillary Reveal, then hand off smoothly into 12s Breathing Clock
      let revealing = s.revealMs < REVEAL_MS;
      if (!document.hidden) {
        if (revealing) {
          s.revealMs = Math.min(REVEAL_MS, s.revealMs + dt);
          s.tracerClockMs += dt;
        } else if (!isStill) {
          s.tracerClockMs += dt;
          s.cycleMs += dt;
          if (s.cycleMs >= CYCLE_TOTAL_MS) {
            s.cycleMs -= CYCLE_TOTAL_MS;
            const nextIdx = (s.activeIndex + 1) % 4;
            s.activeIndex = nextIdx;
            setActiveIndex(nextIdx);
          }
        }
      }
      revealing = s.revealMs < REVEAL_MS;

      // 2. Compute progressive capillary bloom mask + 12s ambient breathing opacity
      let cycleOpacity = 0;
      let maskScale = 0.88;
      let phase: "blooming" | "inhale" | "hold" | "exhale" | "quiet" = "blooming";
      const revealProgress = cubicBezierReveal(s.revealMs / REVEAL_MS);

      if (revealing) {
        // Capillary radial sweep: blooms 0.14 -> 1.0 across 1200ms with cubic-bezier(0.25, 1, 0.5, 1)
        cycleOpacity = Math.min(1, revealProgress * 1.12);
        maskScale = 0.14 + revealProgress * 0.86;
        phase = "blooming";
      } else {
        const t = s.cycleMs;
        if (t < INHALE_MS) {
          const p = easeOutCubic(t / INHALE_MS);
          cycleOpacity = p;
          maskScale = 0.86 + p * 0.14;
          phase = "inhale";
        } else if (t < HOLD_END_MS) {
          const p = easeInOutSine((t - INHALE_MS) / (HOLD_END_MS - INHALE_MS));
          cycleOpacity = 1;
          maskScale = 1.0 + p * 0.015;
          phase = "hold";
        } else if (t < EXHALE_END_MS) {
          const p = easeInOutSine((t - HOLD_END_MS) / (EXHALE_END_MS - HOLD_END_MS));
          cycleOpacity = 1 - p;
          maskScale = 1.015 - p * 0.025;
          phase = "exhale";
        } else {
          cycleOpacity = 0;
          maskScale = 0.86;
          phase = "quiet";
        }
      }

      // 3. Focus/Typing Stillness: settle smoothly into calm 32% watermark & fade tracers cleanly
      const targetDim = s.leaving ? 0 : isStill ? 0.32 : 1.0;
      const dimRate = isStill ? 1 - Math.exp(-dt / 120) : 1 - Math.exp(-dt / 150);
      s.dimMultiplier += (targetDim - s.dimMultiplier) * dimRate;

      const targetTracerAlpha = s.leaving || isStill || phase === "quiet" ? 0 : 1;
      s.tracerAlpha += (targetTracerAlpha - s.tracerAlpha) * (1 - Math.exp(-dt / 160));

      const activeSpec = districts[s.activeIndex] ?? districts[0]!;
      const finalOpacity = Math.max(0, Math.min(1, cycleOpacity * s.dimMultiplier));

      // Exact object-fit: cover pixel projection for zero street drift
      const boxW = filamentPlaneRef.current?.clientWidth || window.innerWidth || MAP_W;
      const boxH = filamentPlaneRef.current?.clientHeight || window.innerHeight || MAP_H;
      const coverScale = Math.max(boxW / MAP_W, boxH / MAP_H);
      const offsetX = (boxW - MAP_W * coverScale) / 2;
      const offsetY = (boxH - MAP_H * coverScale) / 2;
      const px = offsetX + activeSpec.cx * coverScale;
      const py = offsetY + activeSpec.cy * coverScale;
      const innerRpx = (isMobile ? 138 : 196) * coverScale * maskScale;
      const outerRpx = (isMobile ? 196 : 284) * coverScale * maskScale;
      const maskValue = `radial-gradient(circle at ${px.toFixed(1)}px ${py.toFixed(1)}px, rgba(0,0,0,1) ${innerRpx.toFixed(1)}px, rgba(0,0,0,0.92) ${(innerRpx + 24 * coverScale).toFixed(1)}px, rgba(0,0,0,0) ${outerRpx.toFixed(1)}px)`;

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

      // 4. Render Luminescent Capillary Ink Filaments & Micro-Sparkles on tracerCanvas
      const tCanvas = tracerCanvasRef.current;
      if (tCanvas) {
        const tctx = tCanvas.getContext("2d");
        if (tctx) {
          tctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          tctx.clearRect(0, 0, MAP_W, MAP_H);

          const paths = filamentsRef.current[s.activeIndex] ?? [];
          const effectiveTracer = s.tracerAlpha * Math.min(1, cycleOpacity * 1.15);

          if (effectiveTracer > 0.015 && paths.length > 0) {
            tctx.save();
            tctx.lineCap = "round";
            tctx.lineJoin = "round";

            if (revealing) {
              // 1200ms capillary wicking burst: bright golden-amber & cobalt filaments wicking outward
              const settleFade = 1 - Math.pow(Math.max(0, (revealProgress - 0.72) / 0.28), 1.6);
              const burstAlpha = effectiveTracer * (0.28 + 0.72 * settleFade);

              for (let i = 0; i < paths.length; i++) {
                const path = paths[i]!;
                const headFrac = Math.min(1, revealProgress * (0.85 + path.speed * 0.35));
                const headDist = path.totalLen * headFrac;
                const tailLen = Math.min(path.totalLen * 0.45, 76);
                const tailDist = Math.max(0, headDist - tailLen);

                // Luminous capillary filament stroke
                tctx.strokeStyle = path.isAmber
                  ? `rgba(245, 184, 46, ${(0.58 * burstAlpha).toFixed(3)})`
                  : `rgba(43, 108, 204, ${(0.64 * burstAlpha).toFixed(3)})`;
                tctx.lineWidth = path.isAmber ? 1.85 : 2.1;
                drawPolylineSegment(tctx, path, tailDist, headDist);

                // Crisp luminescent capillary tip micro-sparkle
                if (headFrac > 0.05 && headFrac < 0.98) {
                  const [hx, hy] = samplePolyline(path, headDist);
                  const glowR = path.isAmber ? 6.5 : 5.5;
                  const rg = tctx.createRadialGradient(hx, hy, 0.4, hx, hy, glowR);
                  if (path.isAmber) {
                    rg.addColorStop(0, `rgba(255, 224, 102, ${(0.95 * burstAlpha).toFixed(3)})`);
                    rg.addColorStop(0.45, `rgba(245, 184, 46, ${(0.42 * burstAlpha).toFixed(3)})`);
                    rg.addColorStop(1, "rgba(245, 184, 46, 0)");
                  } else {
                    rg.addColorStop(0, `rgba(147, 197, 253, ${(0.90 * burstAlpha).toFixed(3)})`);
                    rg.addColorStop(0.45, `rgba(27, 79, 156, ${(0.40 * burstAlpha).toFixed(3)})`);
                    rg.addColorStop(1, "rgba(27, 79, 156, 0)");
                  }
                  tctx.fillStyle = rg;
                  tctx.beginPath();
                  tctx.arc(hx, hy, glowR, 0, Math.PI * 2);
                  tctx.fill();
                }
              }
            } else {
              // Unhurried 12s ambient breathing shimmer: 10 quiet capillary tracers gliding slowly
              const breatheGlow = 0.55 + 0.45 * Math.sin((s.tracerClockMs / 1900) * Math.PI);
              const ambientAlpha = effectiveTracer * 0.48 * breatheGlow;
              const subsetCount = Math.min(10, paths.length);

              for (let i = 0; i < subsetCount; i++) {
                const path = paths[i]!;
                const cycleT = ((s.tracerClockMs * 0.00014 * path.speed) + path.phaseOffset) % 1;
                const envelope = Math.sin(cycleT * Math.PI);
                if (envelope < 0.05) continue;

                const headDist = path.totalLen * cycleT;
                const tailDist = Math.max(0, headDist - 42);
                const alpha = ambientAlpha * envelope;

                tctx.strokeStyle = path.isAmber
                  ? `rgba(240, 180, 41, ${(0.62 * alpha).toFixed(3)})`
                  : `rgba(56, 118, 212, ${(0.68 * alpha).toFixed(3)})`;
                tctx.lineWidth = 1.45;
                drawPolylineSegment(tctx, path, tailDist, headDist);

                const [hx, hy] = samplePolyline(path, headDist);
                const rg = tctx.createRadialGradient(hx, hy, 0.3, hx, hy, 4.5);
                rg.addColorStop(
                  0,
                  path.isAmber
                    ? `rgba(255, 224, 102, ${(0.9 * alpha).toFixed(3)})`
                    : `rgba(147, 197, 253, ${(0.85 * alpha).toFixed(3)})`,
                );
                rg.addColorStop(1, "rgba(255, 224, 102, 0)");
                tctx.fillStyle = rg;
                tctx.beginPath();
                tctx.arc(hx, hy, 4.5, 0, Math.PI * 2);
                tctx.fill();
              }
            }

            tctx.restore();
          }
        }
      }

      // 5. Multi-Layered 3D Perspective Parallax (heavy damping lerp 0.05, max ±8px active filaments)
      const targetPx = isStill || isMobile ? 0 : s.parallaxTargetX;
      const targetPy = isStill || isMobile ? 0 : s.parallaxTargetY;
      s.parallaxX += (targetPx - s.parallaxX) * PARALLAX_LERP;
      s.parallaxY += (targetPy - s.parallaxY) * PARALLAX_LERP;

      const reliefX = s.parallaxX * RELIEF_DEPTH_RATIO;
      const reliefY = s.parallaxY * RELIEF_DEPTH_RATIO;
      const tiltY = (s.parallaxX / MAX_SHIFT_FILAMENT) * 0.45; // subtle ±0.45deg 3D perspective
      const tiltX = -(s.parallaxY / MAX_SHIFT_FILAMENT) * 0.35;

      if (reliefPlaneRef.current) {
        reliefPlaneRef.current.style.transform = `translate3d(${reliefX.toFixed(2)}px, ${reliefY.toFixed(2)}px, 0px)`;
      }
      if (filamentPlaneRef.current) {
        filamentPlaneRef.current.style.transform = `perspective(1600px) translate3d(${s.parallaxX.toFixed(2)}px, ${s.parallaxY.toFixed(2)}px, 0px) rotateX(${tiltX.toFixed(3)}deg) rotateY(${tiltY.toFixed(3)}deg)`;
      }
      if (lightWashRef.current) {
        lightWashRef.current.style.transform = `translate3d(${(s.parallaxX * 1.4).toFixed(2)}px, ${(s.parallaxY * 1.4).toFixed(2)}px, 0px)`;
      }
      setUiParallaxVars(s.parallaxX, s.parallaxY);

      if (stageRef.current) {
        stageRef.current.dataset.revealState = revealing ? "blooming" : "settled";
        stageRef.current.dataset.breathingPhase = isStill ? "paused" : phase;
        stageRef.current.dataset.activeDistrict = activeSpec.id;
        stageRef.current.dataset.cycleMs = String(Math.round(s.cycleMs));
        stageRef.current.dataset.districtOpacity = finalOpacity.toFixed(3);
        stageRef.current.dataset.parallaxX = s.parallaxX.toFixed(2);
        stageRef.current.dataset.parallaxY = s.parallaxY.toFixed(2);
      }

      rafId = window.requestAnimationFrame(tick);
    };

    const onPointerMove = (e: PointerEvent) => {
      if (e.pointerType === "touch" || liveRef.current.reducedMotion) return;
      const nx = (e.clientX / Math.max(1, window.innerWidth) - 0.5) * 2; // -1..1
      const ny = (e.clientY / Math.max(1, window.innerHeight) - 0.5) * 2;
      liveRef.current.parallaxTargetX = -nx * MAX_SHIFT_FILAMENT;
      liveRef.current.parallaxTargetY = -ny * MAX_SHIFT_FILAMENT;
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

  // Keep static reduced-motion opacity synced immediately on focus changes
  useEffect(() => {
    if (!reducedMotion) return;
    const wrap = districtWrapRefs.current[0];
    if (wrap) {
      wrap.style.opacity = leaving ? "0" : focused || typing ? "0.32" : "1";
    }
    if (coordRef.current) {
      coordRef.current.style.opacity = leaving ? "0" : focused || typing ? "0.32" : "1";
    }
    if (stageRef.current) {
      stageRef.current.dataset.districtOpacity = leaving ? "0.000" : focused || typing ? "0.320" : "1.000";
    }
  }, [reducedMotion, focused, typing, leaving]);

  return (
    <div
      ref={stageRef}
      className={`street-map${leaving ? " street-map--leaving" : ""}`}
      data-map-source={mapSource}
      aria-hidden="true"
    >
      {/* Plane 1 (Sunken/Relief): Recessed parchment paper, Seine riverbed & debossed footprints */}
      <div ref={reliefPlaneRef} className="street-map__plane street-map__plane--relief">
        <canvas ref={reliefCanvasRef} className="street-map__canvas street-map__canvas--relief" />
      </div>

      {/* Plane 2 (Active Street Filaments): 1px vector streets + glowing cobalt districts + capillary tracers */}
      <div ref={filamentPlaneRef} className="street-map__plane street-map__plane--filaments">
        <canvas ref={streetCanvasRef} className="street-map__canvas street-map__canvas--base" />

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

        {/* Dynamic Luminescent Capillary Ink Filaments & Micro-Sparkles */}
        <canvas ref={tracerCanvasRef} className="street-map__canvas street-map__canvas--tracers" />

        {/* Co-Registered Micro-Coordinate SVG Overlay */}
        <svg
          className="street-map__coords-svg"
          viewBox={`0 0 ${MAP_W} ${MAP_H}`}
          preserveAspectRatio="xMidYMid slice"
          aria-hidden="true"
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

      {/* Raking Warm Volumetric Sunlight Wash (shifts gently with perspective) */}
      <div ref={lightWashRef} className="street-map__sunlight" aria-hidden="true" />
    </div>
  );
}

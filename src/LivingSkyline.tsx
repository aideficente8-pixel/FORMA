import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Clock,
  CloudRain,
  Eye,
  EyeOff,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  Sparkles,
  Sun,
  Volume2,
  VolumeX,
} from 'lucide-react';

export type WeatherMode = 'clear' | 'rain' | 'cyber';
export type TimeMode = 'auto' | 'realtime' | 'manual';

interface StoredPrefs {
  timeMode: TimeMode;
  hour: number;
  weather: WeatherMode;
  parallax: boolean;
  showSummary: boolean;
}

interface LivingSkylineProps {
  open: boolean;
  onClose: () => void;
  forceRealtime?: boolean;
  summary?: {
    periodLabel: string;
    netLabel: string;
    positive: boolean;
  };
}

const STORAGE_KEY = 'forma-skyline-prefs-v2';
const W = 1672;
const H = 941;

function loadPrefs(): StoredPrefs {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
    if (raw && typeof raw === 'object') {
      return {
        timeMode: raw.timeMode === 'realtime' || raw.timeMode === 'manual' ? raw.timeMode : 'auto',
        hour: typeof raw.hour === 'number' && Number.isFinite(raw.hour) ? ((raw.hour % 24) + 24) % 24 : 17.2,
        weather: raw.weather === 'rain' || raw.weather === 'cyber' ? raw.weather : 'clear',
        parallax: typeof raw.parallax === 'boolean' ? raw.parallax : true,
        showSummary: typeof raw.showSummary === 'boolean' ? raw.showSummary : true,
      };
    }
  } catch {}
  return {
    timeMode: 'auto',
    hour: 17.2,
    weather: 'clear',
    parallax: true,
    showSummary: true,
  };
}

function getLocalHour(): number {
  const now = new Date();
  return now.getHours() + now.getMinutes() / 60 + now.getSeconds() / 3600;
}

function formatClock(hour: number): string {
  const h = Math.floor(((hour % 24) + 24) % 24);
  const m = Math.floor((hour - Math.floor(hour)) * 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function computeSkyState(hour: number) {
  const h = ((hour % 24) + 24) % 24;

  const sunProgress = (h - 5.6) / 14.1;
  const sunAngle = sunProgress * Math.PI;
  const sunElev = sunProgress > -0.12 && sunProgress < 1.12 ? Math.sin(sunAngle) : -0.5;
  const sunU = 0.27 + Math.max(-0.08, Math.min(1.08, sunProgress)) * 0.44;
  const sunV = 0.545 - Math.max(-0.22, sunElev) * 0.43;

  const nightHours = h >= 19.3 ? h - 19.3 : h + 4.7;
  const moonProgress = nightHours / 10.4;
  const moonAngle = moonProgress * Math.PI;
  const moonElev = moonProgress > -0.08 && moonProgress < 1.08 ? Math.sin(moonAngle) : -0.5;
  const moonU = 0.28 + Math.max(-0.08, Math.min(1.08, moonProgress)) * 0.44;
  const moonV = 0.54 - Math.max(-0.22, moonElev) * 0.40;

  const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
  const smoothstep = (e0: number, e1: number, x: number) => {
    const t = clamp01((x - e0) / (e1 - e0));
    return t * t * (3 - 2 * t);
  };

  const dayFactor = smoothstep(-0.14, 0.34, sunElev);
  const goldenFactor = Math.exp(-Math.pow((sunElev - 0.06) / 0.22, 2)) * smoothstep(-0.25, -0.02, sunElev);
  const nightFactor = 1.0 - smoothstep(-0.18, 0.18, sunElev);
  const moonVis = smoothstep(-0.04, 0.18, moonElev) * smoothstep(0.65, 0.12, dayFactor);
  const sunVis = smoothstep(-0.06, 0.10, sunElev);

  let phase = 'Notte';
  if (h >= 5.2 && h < 7.6) phase = 'Alba';
  else if (h >= 7.6 && h < 11.5) phase = 'Mattina';
  else if (h >= 11.5 && h < 16.4) phase = 'Giorno';
  else if (h >= 16.4 && h < 19.6) phase = 'Tramonto';
  else if (h >= 19.6 && h < 21.2) phase = 'Crepuscolo';

  return {
    h,
    sunU,
    sunV,
    sunVis,
    moonU,
    moonV,
    moonVis,
    dayFactor,
    goldenFactor,
    nightFactor,
    phase,
  };
}

const VS_SRC = `
  attribute vec2 a_pos;
  varying vec2 v_uv;
  void main() {
    v_uv = a_pos * 0.5 + 0.5;
    v_uv.y = 1.0 - v_uv.y;
    gl_Position = vec4(a_pos, 0.0, 1.0);
  }
`;

const FS_SRC = `
  precision highp float;
  uniform sampler2D u_tex;
  uniform float u_time;
  uniform vec2 u_mouse;
  uniform float u_rain;
  uniform float u_cyber;
  uniform float u_day;
  uniform float u_golden;
  uniform float u_night;
  uniform vec3 u_sun;
  uniform vec3 u_moon;
  varying vec2 v_uv;

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }

  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash(i + vec2(0.0, 0.0)), hash(i + vec2(1.0, 0.0)), u.x),
      mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }

  float fbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
    for (int i = 0; i < 4; i++) {
      v += a * noise(p);
      p = rot * p * 2.04;
      a *= 0.5;
    }
    return v;
  }

  float penthouseMask(vec2 uv) {
    float leftWall = 1.0 - smoothstep(0.135, 0.145, uv.x);
    float ovR = 0.143;
    if (uv.y < 0.08) {
      ovR = mix(0.2180, 0.2295, smoothstep(0.01, 0.08, uv.y));
    } else if (uv.y < 0.165) {
      ovR = 0.2295;
    } else if (uv.y < 0.255) {
      float p = clamp((uv.y - 0.165) / 0.090, 0.0, 1.0);
      ovR = mix(0.2295, 0.1430, p * p * (1.85 - 0.85 * p));
    }
    float overhang = (1.0 - smoothstep(ovR - 0.004, ovR + 0.002, uv.x)) * (1.0 - smoothstep(0.245, 0.258, uv.y));
    return clamp(max(leftWall, overhang), 0.0, 1.0);
  }

  // Exact tapered silhouette of the tall right curved skyscraper & adjacent high roofs
  float tallTowerMask(vec2 uv) {
    if (uv.y < 0.183 || uv.y > 0.56 || uv.x < 0.870) return 0.0;
    float L = 0.9306;
    float R = 0.9312;
    if (uv.y < 0.204) {
      float p = clamp((uv.y - 0.186) / 0.018, 0.0, 1.0);
      L = mix(0.9306, 0.9255, p);
      R = mix(0.9312, 0.9408, p);
    } else if (uv.y < 0.280) {
      float p = (uv.y - 0.204) / 0.076;
      L = mix(0.9255, 0.9112, smoothstep(0.0, 1.0, p));
      R = mix(0.9408, 0.9422, p);
    } else {
      float p = clamp((uv.y - 0.280) / 0.180, 0.0, 1.0);
      L = mix(0.9112, 0.9045, p);
      R = mix(0.9422, 0.9445, p);
    }
    float topEdge = smoothstep(0.185, 0.190, uv.y);
    float insideMain = topEdge * smoothstep(L - 0.0025, L + 0.0025, uv.x) * (1.0 - smoothstep(R - 0.0025, R + 0.0025, uv.x));
    float insideLeftAdj = smoothstep(0.410, 0.416, uv.y) * smoothstep(0.872, 0.876, uv.x) * (1.0 - smoothstep(0.895, 0.899, uv.x));
    float insideFarRight = smoothstep(0.398, 0.404, uv.y) * smoothstep(0.970, 0.974, uv.x);
    return clamp(max(insideMain, max(insideLeftAdj, insideFarRight)), 0.0, 1.0);
  }

  float riverMask(vec2 uv) {
    float floorRail = mix(0.778, 0.928, clamp((uv.x - 0.262) / 0.738, 0.0, 1.0));
    float aboveFloor = 1.0 - smoothstep(floorRail - 0.018, floorRail + 0.004, uv.y);
    float topCut = smoothstep(0.642, 0.672, uv.y);

    float ty = clamp((uv.y - 0.655) / 0.235, 0.0, 1.0);
    float leftBank = mix(0.515, 0.500, smoothstep(0.0, 0.45, ty));
    leftBank = mix(leftBank, 0.680, smoothstep(0.45, 1.0, ty));
    float rightBank = mix(0.665, 0.858, smoothstep(0.0, 0.75, ty));
    rightBank = mix(rightBank, 0.875, smoothstep(0.75, 1.0, ty));

    float inLeft = smoothstep(leftBank - 0.025, leftBank + 0.028, uv.x);
    float inRight = 1.0 - smoothstep(rightBank - 0.028, rightBank + 0.022, uv.x);
    float bridgeBand = 1.0 - 0.78 * exp(-pow((uv.y - 0.656) / 0.012, 2.0)) * smoothstep(0.51, 0.56, uv.x) * (1.0 - smoothstep(0.66, 0.70, uv.x));

    float topRailY = mix(0.694, 0.752, clamp((uv.x - 0.262) / 0.738, 0.0, 1.0));
    float notTopRail = smoothstep(0.005, 0.013, abs(uv.y - topRailY));
    float belowTopRail = smoothstep(topRailY - 0.006, topRailY + 0.008, uv.y);
    float notPostCenter = mix(1.0, smoothstep(0.007, 0.015, abs(uv.x - 0.600)), belowTopRail);
    float notPostRight = mix(1.0, smoothstep(0.007, 0.015, abs(uv.x - 0.856)), belowTopRail);

    return aboveFloor * topCut * inLeft * inRight * bridgeBand * notTopRail * notPostCenter * notPostRight;
  }

  float terraceFloorMask(vec2 uv) {
    float floorRail = mix(0.778, 0.928, clamp((uv.x - 0.262) / 0.738, 0.0, 1.0));
    float belowRail = smoothstep(floorRail - 0.005, floorRail + 0.025, uv.y);
    float rightOfInterior = smoothstep(0.10, 0.17, uv.x);
    return belowRail * rightOfInterior;
  }

  float foliageMask(vec2 uv) {
    vec2 dTree = (uv - vec2(0.048, 0.495)) / vec2(0.058, 0.115);
    float tree = smoothstep(1.0, 0.22, dot(dTree, dTree));
    vec2 dShrub = (uv - vec2(0.205, 0.695)) / vec2(0.068, 0.036);
    float shrub = smoothstep(1.0, 0.25, dot(dShrub, dShrub));
    return clamp(tree + shrub, 0.0, 1.0);
  }

  float computeSkyMask(vec2 uv, vec3 orig) {
    float lum = dot(orig, vec3(0.299, 0.587, 0.114));
    float blueDom = orig.b - orig.r * 1.15;
    float skyColor = smoothstep(0.035, 0.105, blueDom) * (1.0 - smoothstep(0.16, 0.27, lum));
    float verticalEnv = 1.0 - smoothstep(0.45, 0.59, uv.y);
    float notPent = 1.0 - penthouseMask(uv);
    float notTallTower = 1.0 - tallTowerMask(uv);
    float highSkyBoost = (1.0 - smoothstep(0.35, 0.46, uv.y)) * notPent * notTallTower;
    return clamp(max(skyColor * verticalEnv * notPent * notTallTower, highSkyBoost), 0.0, 1.0);
  }

  void main() {
    float t = u_time;
    vec2 aspect = vec2(1672.0 / 941.0, 1.0);

    vec2 drift = vec2(sin(t * 0.23) * 0.0018, cos(t * 0.17) * 0.0011);
    vec2 cam = (v_uv - 0.5) * 0.978 + 0.5 + u_mouse * 0.009 + drift;
    vec2 uv = clamp(cam, 0.001, 0.999);

    float fMask = foliageMask(uv);
    if (fMask > 0.001) {
      float windAmp = 0.0014 + u_rain * 0.0012;
      float wx = sin(t * 1.65 + uv.y * 28.0 + uv.x * 14.0) * 0.65
               + sin(t * 3.1 + uv.y * 52.0) * 0.35;
      float wy = cos(t * 1.35 + uv.x * 24.0) * 0.45;
      uv += vec2(wx * windAmp, wy * windAmp * 0.45) * fMask;
    }

    float rMask = riverMask(uv);
    float rippleEnergy = 0.0;
    if (rMask > 0.001) {
      float depth = clamp((uv.y - 0.64) / 0.26, 0.0, 1.0);
      float freqY = mix(175.0, 62.0, depth);
      float freqX = mix(38.0, 16.0, depth);
      float speed = mix(1.35, 2.25, depth);

      float w1 = sin(uv.y * freqY - t * speed + uv.x * freqX);
      float w2 = sin(uv.y * (freqY * 1.62) + t * (speed * 0.85) - uv.x * (freqX * 1.4));
      float w3 = noise(vec2(uv.x * 36.0 + t * 0.35, uv.y * 95.0 - t * 0.95)) - 0.5;

      float wave = (w1 * 0.42 + w2 * 0.28 + w3 * 0.85);
      float ampX = mix(0.0008, 0.0029, depth) * (1.0 + u_rain * 0.45);
      float ampY = mix(0.0003, 0.0011, depth) * (1.0 + u_rain * 0.45);

      uv += vec2(wave * ampX, (w2 + w3) * ampY) * rMask;
      rippleEnergy = max(0.0, wave) * rMask;
    }

    vec3 orig = texture2D(u_tex, clamp(uv, 0.001, 0.999)).rgb;
    float skyMask = computeSkyMask(uv, orig);
    float pentMask = penthouseMask(uv);
    float fFloor = terraceFloorMask(uv);

    float skyY = clamp(uv.y / 0.58, 0.0, 1.0);
    vec3 nightTop = vec3(0.014, 0.036, 0.088);
    vec3 nightHor = vec3(0.045, 0.105, 0.220);
    vec3 skyNight = mix(nightTop, nightHor, pow(skyY, 1.25));

    vec3 dayTop = mix(vec3(0.11, 0.36, 0.72), vec3(0.22, 0.30, 0.42), u_rain * 0.72);
    vec3 dayMid = mix(vec3(0.32, 0.62, 0.90), vec3(0.38, 0.46, 0.56), u_rain * 0.72);
    vec3 dayHor = mix(vec3(0.74, 0.88, 0.98), vec3(0.54, 0.60, 0.68), u_rain * 0.65);
    vec3 skyDay = mix(dayTop, dayMid, smoothstep(0.0, 0.58, skyY));
    skyDay = mix(skyDay, dayHor, smoothstep(0.45, 1.0, skyY));

    vec3 goldTop = vec3(0.13, 0.18, 0.42);
    vec3 goldMid = vec3(0.58, 0.32, 0.46);
    vec3 goldHor = vec3(0.98, 0.58, 0.30);
    vec3 skyGold = mix(goldTop, goldMid, smoothstep(0.0, 0.55, skyY));
    skyGold = mix(skyGold, goldHor, smoothstep(0.42, 1.0, skyY));

    vec3 targetSky = mix(skyNight, skyDay, u_day);
    targetSky = mix(targetSky, skyGold, u_golden * (1.0 - u_rain * 0.55));

    float sunAzGlow = exp(-pow((uv.x - u_sun.x) / 0.34, 2.0)) * smoothstep(0.10, 0.95, skyY);
    targetSky += vec3(1.0, 0.52, 0.22) * sunAzGlow * u_golden * 0.52 * (1.0 - u_rain * 0.5);

    vec3 celestial = vec3(0.0);

    if (u_sun.z > 0.005) {
      vec2 dSun = (uv - u_sun.xy) * aspect;
      float distSun = length(dSun);
      float disc = 1.0 - smoothstep(0.026, 0.036, distSun);
      float corona = exp(-distSun * 14.0) * 0.85;
      float scatter = exp(-distSun * 3.4) * 0.42;
      float streak = exp(-abs(dSun.y) * 34.0) * exp(-abs(dSun.x) * 4.2) * (0.25 + u_golden * 0.55);

      vec3 sunCoreCol = mix(vec3(1.0, 0.97, 0.88), vec3(1.0, 0.82, 0.54), u_golden);
      vec3 sunHaloCol = mix(vec3(1.0, 0.90, 0.68), vec3(1.0, 0.48, 0.18), u_golden);
      float rainDim = 1.0 - u_rain * 0.65;
      celestial += (sunCoreCol * disc * 1.45 + sunHaloCol * (corona + scatter + streak)) * u_sun.z * rainDim;
    }

    if (u_moon.z > 0.005) {
      vec2 dMoon = (uv - u_moon.xy) * aspect;
      float distMoon = length(dMoon);
      float moonR = 0.029;
      float moonDisc = 1.0 - smoothstep(moonR - 0.003, moonR + 0.0025, distMoon);
      float maria = fbm(dMoon * 48.0 + vec2(3.7, 1.9));
      float moonShade = mix(0.76, 1.04, smoothstep(0.32, 0.68, maria));
      float limb = smoothstep(-0.028, 0.022, dMoon.x * 0.85 - dMoon.y * 0.45);
      float moonTex = moonShade * mix(0.65, 1.05, limb);

      float moonHalo = exp(-distMoon * 9.5) * 0.36 + exp(-distMoon * 3.2) * 0.14;
      vec3 moonCol = vec3(0.88, 0.94, 1.0);
      float rainDim = 1.0 - u_rain * 0.72;
      celestial += (moonCol * moonDisc * moonTex * 1.25 + vec3(0.45, 0.68, 0.98) * moonHalo) * u_moon.z * rainDim;
    }

    vec2 cloudUV = vec2(uv.x * 2.9 - t * 0.011, uv.y * 5.0 + t * 0.002);
    float c1 = fbm(cloudUV);
    float c2 = fbm(cloudUV * 2.1 + vec2(t * 0.007, -0.35));
    float cloudRaw = c1 * 0.65 + c2 * 0.35;
    float cloudDensity = smoothstep(0.42 - u_rain * 0.12, 0.78 - u_rain * 0.08, cloudRaw);
    float cloudHorizon = smoothstep(0.01, 0.18, uv.y) * (1.0 - smoothstep(0.40, 0.56, uv.y));
    float cloudAlpha = cloudDensity * cloudHorizon * (0.42 + u_day * 0.38 + u_rain * 0.32);

    vec3 cloudNight = vec3(0.11, 0.22, 0.42);
    vec3 cloudDay = mix(vec3(0.95, 0.97, 1.0), vec3(0.52, 0.58, 0.66), u_rain * 0.75);
    vec3 cloudGold = vec3(1.0, 0.66, 0.44);
    vec3 cloudBaseCol = mix(cloudNight, cloudDay, u_day);
    cloudBaseCol = mix(cloudBaseCol, cloudGold, u_golden * 0.85 * (1.0 - u_rain * 0.5));

    float nearSun = exp(-length((uv - u_sun.xy) * aspect) * 4.2) * u_sun.z;
    float nearMoon = exp(-length((uv - u_moon.xy) * aspect) * 5.0) * u_moon.z;
    cloudBaseCol += vec3(1.0, 0.86, 0.58) * nearSun * 0.42 + vec3(0.55, 0.76, 1.0) * nearMoon * 0.28;

    vec3 finalSky = targetSky + celestial * (1.0 - cloudAlpha * 0.55);
    finalSky = mix(finalSky, cloudBaseCol, clamp(cloudAlpha, 0.0, 0.88));

    vec3 sceneCol = orig;
    if (u_day > 0.001 || u_golden > 0.001) {
      vec3 lifted = pow(max(orig, vec3(0.0001)), vec3(0.66));
      vec3 dayLit = vec3(
        lifted.r * 1.18 + lifted.g * 0.18 + 0.06,
        lifted.g * 1.12 + lifted.b * 0.14 + 0.07,
        lifted.b * 1.04 + 0.09
      );
      dayLit = mix(dayLit, dayLit * vec3(0.88, 1.24, 0.82) + vec3(0.02, 0.07, 0.01), fMask * 0.75);

      float farBand = smoothstep(0.36, 0.56, uv.y) * (1.0 - smoothstep(0.62, 0.76, uv.y)) * (1.0 - pentMask);
      vec3 hazeCol = mix(vec3(0.62, 0.79, 0.95), vec3(0.96, 0.64, 0.44), u_golden * 0.85);
      hazeCol = mix(hazeCol, vec3(0.50, 0.56, 0.64), u_rain * 0.65);
      dayLit = mix(dayLit, hazeCol, farBand * 0.34);

      vec3 riverDayTint = mix(vec3(0.18, 0.44, 0.72), vec3(0.72, 0.44, 0.32), u_golden * 0.75);
      dayLit = mix(dayLit, dayLit * 0.72 + riverDayTint * 0.48, rMask * 0.72);

      vec3 terraceDay = mix(dayLit * vec3(1.06, 1.08, 1.12), dayLit * vec3(1.18, 0.96, 0.84), u_golden * 0.7);
      dayLit = mix(dayLit, terraceDay, fFloor * 0.65);

      float dayBlend = clamp(u_day * 0.88 + u_golden * 0.48, 0.0, 0.92);
      sceneCol = mix(orig, dayLit, dayBlend);
      sceneCol += vec3(0.24, 0.11, 0.03) * u_golden * (0.45 + 0.55 * (1.0 - pentMask)) * (1.0 - u_rain * 0.5);
    }

    vec3 col = mix(sceneCol, finalSky, skyMask);

    if (u_sun.z > 0.01) {
      float sunBleed = exp(-length((uv - u_sun.xy) * aspect) * 3.8) * u_sun.z * (1.0 - pentMask) * (1.0 - u_rain * 0.65);
      col += mix(vec3(0.95, 0.88, 0.72), vec3(1.0, 0.52, 0.22), u_golden) * sunBleed * 0.18;
    }

    if (rMask > 0.001) {
      float lum = dot(col, vec3(0.299, 0.587, 0.114));
      float glint = pow(clamp(rippleEnergy * 1.35, 0.0, 1.0), 2.3) * smoothstep(0.12, 0.58, lum);
      float sparkle = pow(noise(vec2(uv.x * 115.0 + t * 0.9, uv.y * 215.0 - t * 1.9)), 6.0) * rMask;

      vec3 baseShimmer = mix(vec3(0.32, 0.68, 1.0), vec3(1.0, 0.78, 0.48), smoothstep(0.35, 0.72, col.r / max(col.b, 0.05)));
      col += baseShimmer * (glint * 0.16 + sparkle * smoothstep(0.15, 0.55, lum) * 0.45);

      if (u_sun.z > 0.01) {
        float sunColX = exp(-pow((uv.x - u_sun.x) / 0.11, 2.0));
        float sunGlint = (0.35 + 0.65 * rippleEnergy * 1.6 + sparkle * 3.2) * sunColX * u_sun.z * (1.0 - u_rain * 0.65);
        vec3 sunRefCol = mix(vec3(1.0, 0.95, 0.82), vec3(1.0, 0.64, 0.28), u_golden);
        col += sunRefCol * sunGlint * 0.42 * rMask;
      }

      if (u_moon.z > 0.01) {
        float moonColX = exp(-pow((uv.x - u_moon.x) / 0.095, 2.0));
        float moonGlint = (0.28 + 0.72 * rippleEnergy * 1.5 + sparkle * 2.4) * moonColX * u_moon.z * (1.0 - u_rain * 0.65);
        col += vec3(0.68, 0.86, 1.0) * moonGlint * 0.34 * rMask;
      }
    }

    float indoorLight = clamp(0.18 + u_night * 0.82 + u_golden * 0.45, 0.0, 1.0);
    float warmBreath = 0.5 + 0.5 * sin(t * 0.85) * 0.65 + 0.5 * sin(t * 1.9 + 1.2) * 0.35;
    vec2 dLamp = (uv - vec2(0.070, 0.665)) / vec2(0.06, 0.08);
    float lampGlow = exp(-dot(dLamp, dLamp) * 1.4);
    vec2 dPlanter = (uv - vec2(0.202, 0.742)) / vec2(0.085, 0.045);
    float planterGlow = exp(-dot(dPlanter, dPlanter) * 1.8);
    vec2 dCeil = (uv - vec2(0.175, 0.085)) / vec2(0.09, 0.12);
    float ceilGlow = exp(-dot(dCeil, dCeil) * 1.5);
    vec2 dFloorWarm = (uv - vec2(0.085, 0.885)) / vec2(0.11, 0.12);
    float floorWarmGlow = exp(-dot(dFloorWarm, dFloorWarm) * 1.4);

    col += vec3(1.0, 0.62, 0.22) * (lampGlow * 0.078 + planterGlow * 0.056 + ceilGlow * 0.036 + floorWarmGlow * 0.045) * (0.55 + 0.45 * warmBreath) * indoorLight;

    if (fFloor > 0.001) {
      float wetWave = sin(uv.x * 26.0 + t * 0.65) * cos(uv.y * 42.0 - t * 0.45);
      vec3 floorBounce = mix(vec3(0.10, 0.32, 0.62), vec3(0.58, 0.76, 0.95), u_day);
      floorBounce = mix(floorBounce, vec3(0.95, 0.54, 0.26), u_golden * 0.75);
      col += floorBounce * (0.04 + u_rain * 0.09 + u_cyber * 0.06) * (0.5 + 0.5 * wetWave) * fFloor;
    }

    if (u_cyber > 0.001) {
      float cyanMask = smoothstep(0.28, 0.78, orig.b - orig.r * 0.85) * smoothstep(0.22, 0.72, orig.g);
      float pulse = 0.65 + 0.35 * sin(t * 2.1 - uv.y * 6.5 + uv.x * 3.0);
      col += vec3(0.08, 0.55, 0.98) * cyanMask * pulse * u_cyber * (0.28 + 0.32 * u_night);
    }

    if (u_rain > 0.001) {
      float mist = smoothstep(0.45, 0.72, uv.y) * (1.0 - smoothstep(0.72, 0.95, uv.y)) * (1.0 - pentMask);
      vec3 mistCol = mix(vec3(0.018, 0.038, 0.072), vec3(0.45, 0.52, 0.62), u_day * 0.8);
      col = mix(col, col * 0.92 + mistCol * 0.35, mist * u_rain * 0.58);
    }

    gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
  }
`;

export default function LivingSkyline({ open, onClose, summary, forceRealtime = false }: LivingSkylineProps) {
  const initial = useRef<StoredPrefs>(loadPrefs()).current;

  const [timeMode, setTimeMode] = useState<TimeMode>(initial.timeMode);
  const [sliderHour, setSliderHour] = useState<number>(initial.timeMode === 'realtime' ? getLocalHour() : initial.hour);
  const [weather, setWeather] = useState<WeatherMode>(initial.weather);
  const [parallax, setParallax] = useState<boolean>(initial.parallax);
  const [soundOn, setSoundOn] = useState<boolean>(false);
  const [hudHidden, setHudHidden] = useState<boolean>(false);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [showSummary, setShowSummary] = useState<boolean>(initial.showSummary);
  const [clockReadout, setClockReadout] = useState(() => {
    const sky = computeSkyState(initial.timeMode === 'realtime' ? getLocalHour() : initial.hour);
    return { time: formatClock(sky.h), phase: sky.phase, dayFactor: sky.dayFactor };
  });

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const scrimRef = useRef<HTMLDivElement | null>(null);

  const engineRef = useRef({
    timeMode: initial.timeMode,
    hour: initial.timeMode === 'realtime' ? getLocalHour() : initial.hour,
    weather: initial.weather,
    parallax: initial.parallax,
    soundOn: false,
    open,
    dragging: false,
    rainLevel: initial.weather === 'rain' ? 1 : 0,
    cyberLevel: initial.weather === 'cyber' ? 1 : 0,
    mouseX: 0,
    mouseY: 0,
    smoothMX: 0,
    smoothMY: 0,
  });

  const audioRef = useRef<{
    ctx: AudioContext | null;
    master: GainNode | null;
    rain: GainNode | null;
    night: GainNode | null;
  }>({ ctx: null, master: null, rain: null, night: null });

  // Sync React controls to live animation ref + persist
  useEffect(() => {
    engineRef.current.timeMode = forceRealtime ? 'realtime' : timeMode;
    engineRef.current.weather = weather;
    engineRef.current.parallax = parallax;
    engineRef.current.soundOn = soundOn;
    engineRef.current.open = open;

    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          timeMode,
          hour: engineRef.current.hour,
          weather,
          parallax,
          showSummary,
        })
      );
    } catch {}
  }, [timeMode, weather, parallax, soundOn, open, showSummary, forceRealtime]);

  // Reset hidden HUD whenever Skyline screen opens
  useEffect(() => {
    if (open) setHudHidden(false);
  }, [open]);

  // Keyboard shortcuts when Skyline screen is open
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key.toLowerCase() === 'h') {
        setHudHidden(v => !v);
      } else if (e.key === ' ') {
        e.preventDefault();
        setTimeMode(m => (m === 'auto' ? 'manual' : 'auto'));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  useEffect(() => {
    const onFs = () => setIsFullscreen(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  function ensureAudio() {
    if (audioRef.current.ctx) return;
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    const audioCtx = new AC();
    const master = audioCtx.createGain();
    master.gain.value = 0.0001;
    master.connect(audioCtx.destination);

    const sr = audioCtx.sampleRate;
    const buf = audioCtx.createBuffer(2, sr * 4, sr);
    for (let ch = 0; ch < 2; ch++) {
      const data = buf.getChannelData(ch);
      let b0 = 0, b1 = 0, b2 = 0;
      for (let i = 0; i < data.length; i++) {
        const white = Math.random() * 2 - 1;
        b0 = 0.997 * b0 + white * 0.029;
        b1 = 0.985 * b1 + white * 0.032;
        b2 = 0.950 * b2 + white * 0.048;
        data[i] = (b0 + b1 + b2 + white * 0.015) * 0.7;
      }
    }

    const srcNight = audioCtx.createBufferSource();
    srcNight.buffer = buf;
    srcNight.loop = true;
    const lp = audioCtx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 280;
    const night = audioCtx.createGain();
    night.gain.value = 0.42;
    srcNight.connect(lp).connect(night).connect(master);
    srcNight.start();

    const srcRain = audioCtx.createBufferSource();
    srcRain.buffer = buf;
    srcRain.loop = true;
    const bp = audioCtx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 1850;
    bp.Q.value = 0.65;
    const rain = audioCtx.createGain();
    rain.gain.value = 0;
    srcRain.connect(bp).connect(rain).connect(master);
    srcRain.start();

    audioRef.current = { ctx: audioCtx, master, rain, night };
  }

  function toggleSound() {
    ensureAudio();
    const a = audioRef.current;
    if (a.ctx && a.ctx.state === 'suspended') a.ctx.resume();
    setSoundOn(v => !v);
  }

  // Main WebGL2 + Canvas2D loop
  useEffect(() => {
    const displayCanvas = canvasRef.current;
    if (!displayCanvas) return;
    const ctx = displayCanvas.getContext('2d', { alpha: false });
    if (!ctx) return;

    const glCanvas = document.createElement('canvas');
    glCanvas.width = W;
    glCanvas.height = H;
    const gl =
      glCanvas.getContext('webgl2', { antialias: false, preserveDrawingBuffer: true }) ||
      glCanvas.getContext('webgl', { antialias: false, preserveDrawingBuffer: true });

    let glProgram: WebGLProgram | null = null;
    let glLoc: Record<string, WebGLUniformLocation | null> = {};

    if (gl) {
      const compile = (type: number, src: string) => {
        const sh = gl.createShader(type);
        if (!sh) return null;
        gl.shaderSource(sh, src);
        gl.compileShader(sh);
        return sh;
      };
      const vs = compile(gl.VERTEX_SHADER, VS_SRC);
      const fs = compile(gl.FRAGMENT_SHADER, FS_SRC);
      if (vs && fs) {
        glProgram = gl.createProgram();
        if (glProgram) {
          gl.attachShader(glProgram, vs);
          gl.attachShader(glProgram, fs);
          gl.linkProgram(glProgram);
          gl.useProgram(glProgram);

          const buf = gl.createBuffer();
          gl.bindBuffer(gl.ARRAY_BUFFER, buf);
          gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW);
          const posLoc = gl.getAttribLocation(glProgram, 'a_pos');
          gl.enableVertexAttribArray(posLoc);
          gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);

          glLoc = {
            time: gl.getUniformLocation(glProgram, 'u_time'),
            mouse: gl.getUniformLocation(glProgram, 'u_mouse'),
            rain: gl.getUniformLocation(glProgram, 'u_rain'),
            cyber: gl.getUniformLocation(glProgram, 'u_cyber'),
            day: gl.getUniformLocation(glProgram, 'u_day'),
            golden: gl.getUniformLocation(glProgram, 'u_golden'),
            night: gl.getUniformLocation(glProgram, 'u_night'),
            sun: gl.getUniformLocation(glProgram, 'u_sun'),
            moon: gl.getUniformLocation(glProgram, 'u_moon'),
          };
        }
      }
    }

    const stars = Array.from({ length: 68 }, (_, i) => ({
      u: 0.23 + (Math.sin(i * 91.7) * 0.5 + 0.5) * 0.72,
      v: 0.015 + (Math.cos(i * 47.3) * 0.5 + 0.5) * 0.38,
      r: 0.6 + (i % 4) * 0.35,
      phase: i * 1.37,
      speed: 0.7 + (i % 5) * 0.45,
      bright: 0.26 + (i % 3) * 0.2,
    }));

    const birds = Array.from({ length: 7 }, (_, i) => ({
      u: 0.25 + i * 0.09,
      v: 0.22 + (i % 4) * 0.055,
      speed: 0.009 + (i % 3) * 0.003,
      wingPhase: i * 1.4,
      wingSpeed: 5.5 + (i % 3) * 1.2,
      scale: 2.2 + (i % 3) * 0.9,
    }));

    const beacons = [
      { u: 0.931, v: 0.188, color: '#ff3b5c', period: 2.8, phase: 0.0, size: 3.4 },
      { u: 0.885, v: 0.415, color: '#ff3b5c', period: 3.1, phase: 1.1, size: 2.4 },
      { u: 0.793, v: 0.448, color: '#ff4260', period: 2.5, phase: 2.0, size: 2.4 },
      { u: 0.733, v: 0.556, color: '#60d5ff', period: 3.4, phase: 0.6, size: 2.2 },
      { u: 0.200, v: 0.511, color: '#ff3b5c', period: 2.9, phase: 1.8, size: 2.0 },
      { u: 0.326, v: 0.556, color: '#ff4260', period: 3.3, phase: 0.4, size: 1.9 },
      { u: 0.281, v: 0.578, color: '#60d5ff', period: 3.8, phase: 2.4, size: 1.8 },
      { u: 0.123, v: 0.432, color: '#ff4260', period: 3.0, phase: 0.9, size: 2.1 },
      { u: 0.985, v: 0.405, color: '#60d5ff', period: 2.7, phase: 1.5, size: 2.3 },
    ];

    const towerRibbonA: [number, number][] = [
      [0.928, 0.214], [0.916, 0.258], [0.913, 0.295],
      [0.923, 0.352], [0.931, 0.422], [0.926, 0.488],
      [0.906, 0.542], [0.896, 0.605],
    ];
    const towerRibbonB: [number, number][] = [
      [0.933, 0.440], [0.921, 0.495], [0.905, 0.545], [0.898, 0.590],
    ];
    const bridgePath: [number, number][] = [
      [0.520, 0.663], [0.562, 0.659], [0.610, 0.655], [0.652, 0.653], [0.692, 0.652],
    ];
    const highwayPath: [number, number][] = [
      [0.456, 0.768], [0.470, 0.736], [0.486, 0.712], [0.508, 0.694], [0.540, 0.680], [0.578, 0.671],
    ];

    const cars = Array.from({ length: 14 }, (_, i) => {
      const onBridge = i < 7;
      return {
        path: onBridge ? bridgePath : highwayPath,
        pos: (i * 0.173) % 1,
        dir: i % 2 === 0 ? 1 : -1,
        speed: (onBridge ? 0.042 : 0.052) * (0.75 + (i % 4) * 0.16),
        isTail: i % 2 === 1,
      };
    });

    const boatPath: [number, number][] = [
      [0.605, 0.680], [0.612, 0.715], [0.635, 0.755], [0.678, 0.798], [0.735, 0.840],
    ];
    const boats = [
      { pos: 0.15, speed: 0.0085, dir: 1 },
      { pos: 0.72, speed: 0.0068, dir: -1 },
    ];

    const windows = Array.from({ length: 46 }, (_, i) => {
      const ranges = [
        [0.19, 0.23, 0.53, 0.66],
        [0.31, 0.36, 0.56, 0.69],
        [0.72, 0.83, 0.49, 0.70],
        [0.85, 0.90, 0.44, 0.70],
        [0.95, 0.995, 0.46, 0.78],
      ][i % 5];
      const rx = Math.sin(i * 31.3 + 2.1) * 0.5 + 0.5;
      const ry = Math.cos(i * 19.7 + 0.8) * 0.5 + 0.5;
      return {
        u: ranges[0] + rx * (ranges[1] - ranges[0]),
        v: ranges[2] + ry * (ranges[3] - ranges[2]),
        phase: i * 2.13,
        speed: 0.28 + (i % 7) * 0.09,
        warm: i % 3 !== 0,
      };
    });

    const motes = Array.from({ length: 28 }, (_, i) => ({
      u: 0.015 + ((i * 0.067) % 0.24),
      v: 0.56 + ((i * 0.113) % 0.36),
      vx: 0.0014 + (i % 5) * 0.0004,
      vy: -0.0011 - (i % 4) * 0.0003,
      r: 0.85 + (i % 3) * 0.5,
      phase: i * 1.9,
    }));

    const raindrops = Array.from({ length: 200 }, () => ({
      x: Math.random() * W,
      y: Math.random() * H,
      len: 14 + Math.random() * 28,
      speed: 720 + Math.random() * 580,
      depth: 0.35 + Math.random() * 0.65,
    }));
    const splashes = Array.from({ length: 22 }, () => ({
      u: 0.15 + Math.random() * 0.82,
      v: 0.82 + Math.random() * 0.17,
      age: Math.random(),
      speed: 0.55 + Math.random() * 0.65,
    }));

    const samplePolyline = (pts: [number, number][], p: number): [number, number] => {
      const clamped = Math.max(0, Math.min(1, p));
      const scaled = clamped * (pts.length - 1);
      const idx = Math.min(pts.length - 2, Math.floor(scaled));
      const frac = scaled - idx;
      const a = pts[idx];
      const b = pts[idx + 1];
      return [a[0] + (b[0] - a[0]) * frac, a[1] + (b[1] - a[1]) * frac];
    };

    const sceneToCanvas = (u: number, v: number, t: number): [number, number] => {
      const s = engineRef.current;
      const driftX = Math.sin(t * 0.23) * 0.0018;
      const driftY = Math.cos(t * 0.17) * 0.0011;
      const ox = s.smoothMX * 0.009 + driftX;
      const oy = s.smoothMY * 0.009 + driftY;
      return [((u - ox - 0.5) / 0.978 + 0.5) * W, ((v - oy - 0.5) / 0.978 + 0.5) * H];
    };

    const drawGlowingPoint = (x: number, y: number, radius: number, inner: string, outer: string, alpha: number) => {
      if (alpha <= 0.005) return;
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = alpha;
      const g = ctx.createRadialGradient(x, y, 0, x, y, radius);
      g.addColorStop(0, inner);
      g.addColorStop(0.35, outer);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    };

    const drawTowerPulse = (pts: [number, number][], t: number, speed: number, phaseOffset: number, intensity: number) => {
      if (intensity <= 0.02) return;
      const head = ((t * speed + phaseOffset) % 1.35) - 0.15;
      const trailSteps = 18;
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.lineCap = 'round';
      for (let i = 0; i < trailSteps; i++) {
        const p0 = head - (i / trailSteps) * 0.24;
        const p1 = head - ((i + 1) / trailSteps) * 0.24;
        if (p0 < 0 || p1 > 1) continue;
        const [u0, v0] = samplePolyline(pts, p0);
        const [u1, v1] = samplePolyline(pts, p1);
        const [x0, y0] = sceneToCanvas(u0, v0, t);
        const [x1, y1] = sceneToCanvas(u1, v1, t);
        const fade = Math.pow(1 - i / trailSteps, 1.8) * intensity;

        ctx.strokeStyle = `rgba(90, 215, 255, ${fade * 0.55})`;
        ctx.lineWidth = 7.5 * (1 - (i / trailSteps) * 0.5);
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.lineTo(x1, y1);
        ctx.stroke();

        ctx.strokeStyle = `rgba(225, 248, 255, ${fade * 0.85})`;
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.lineTo(x1, y1);
        ctx.stroke();
      }
      if (head >= 0 && head <= 1) {
        const [uh, vh] = samplePolyline(pts, head);
        const [xh, yh] = sceneToCanvas(uh, vh, t);
        drawGlowingPoint(xh, yh, 26, 'rgba(230,252,255,0.95)', 'rgba(56,189,248,0.45)', intensity * 0.85);
      }
      ctx.restore();
    };

    const onPointerMove = (e: PointerEvent) => {
      engineRef.current.mouseX = (e.clientX / window.innerWidth - 0.5) * 2;
      engineRef.current.mouseY = (e.clientY / window.innerHeight - 0.5) * 2;
    };
    window.addEventListener('pointermove', onPointerMove, { passive: true });

    let ready = false;
    let sourceImg: HTMLImageElement | null = null;
    const img = new Image();
    img.onload = () => {
      sourceImg = img;
      if (gl) {
        const tex = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
      }
      ready = true;
    };
    img.src = '/images/forma-city-background.png';

    let rafId = 0;
    let startTime = performance.now();
    let lastTime = startTime;
    let lastUiSync = 0;

    const render = (now: number) => {
      rafId = requestAnimationFrame(render);
      if (document.hidden || !ready) {
        lastTime = now;
        return;
      }

      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;
      const t = (now - startTime) / 1000;
      const s = engineRef.current;

      if (!s.dragging) {
        if (s.timeMode === 'realtime') {
          s.hour = getLocalHour();
        } else if (s.timeMode === 'auto') {
          const speed = s.open ? 0.45 : 0.36;
          s.hour = (s.hour + speed * dt) % 24;
        }
      }

      const sky = computeSkyState(s.hour);

      // Light adaptive scrim behind Forma dashboard so the live sun, moon & river shine through while keeping text crisp
      if (scrimRef.current) {
        const baseScrim = s.open ? 0 : 0.24 + sky.dayFactor * 0.14 + sky.goldenFactor * 0.08;
        scrimRef.current.style.opacity = baseScrim.toFixed(3);
      }

      // Sync React HUD clock ~4 times per second when Skyline screen is open
      if (now - lastUiSync > 240) {
        lastUiSync = now;
        const formatted = formatClock(sky.h);
        setClockReadout(prev =>
          prev.time === formatted && prev.phase === sky.phase
            ? prev
            : { time: formatted, phase: sky.phase, dayFactor: sky.dayFactor }
        );
        if (!s.dragging && s.open) {
          setSliderHour(Number(s.hour.toFixed(2)));
        }
      }

      const targetRain = s.weather === 'rain' ? 1 : 0;
      const targetCyber = s.weather === 'cyber' ? 1 : 0;
      s.rainLevel += (targetRain - s.rainLevel) * Math.min(1, dt * 3.0);
      s.cyberLevel += (targetCyber - s.cyberLevel) * Math.min(1, dt * 3.0);

      const targetMX = s.parallax ? s.mouseX : 0;
      const targetMY = s.parallax ? s.mouseY : 0;
      s.smoothMX += (targetMX - s.smoothMX) * Math.min(1, dt * 3.2);
      s.smoothMY += (targetMY - s.smoothMY) * Math.min(1, dt * 3.2);

      // Update Web Audio smoothly
      const audio = audioRef.current;
      if (audio.ctx && audio.master && audio.rain && audio.night) {
        const at = audio.ctx.currentTime;
        audio.master.gain.setTargetAtTime(s.soundOn ? 0.28 : 0.0001, at, 0.35);
        audio.rain.gain.setTargetAtTime(s.rainLevel * 0.42, at, 0.4);
        audio.night.gain.setTargetAtTime(0.42 - s.rainLevel * 0.1, at, 0.4);
      }

      if (gl && glProgram) {
        gl.viewport(0, 0, W, H);
        gl.uniform1f(glLoc.time, t);
        gl.uniform2f(glLoc.mouse, s.smoothMX, s.smoothMY);
        gl.uniform1f(glLoc.rain, s.rainLevel);
        gl.uniform1f(glLoc.cyber, s.cyberLevel);
        gl.uniform1f(glLoc.day, sky.dayFactor);
        gl.uniform1f(glLoc.golden, sky.goldenFactor);
        gl.uniform1f(glLoc.night, sky.nightFactor);
        gl.uniform3f(glLoc.sun, sky.sunU, sky.sunV, sky.sunVis);
        gl.uniform3f(glLoc.moon, sky.moonU, sky.moonV, sky.moonVis);
        gl.drawArrays(gl.TRIANGLES, 0, 6);
        ctx.drawImage(glCanvas, 0, 0);
      } else if (sourceImg) {
        ctx.drawImage(sourceImg, 0, 0, W, H);
      }

      // Stars
      const starVis = sky.nightFactor * (1 - s.rainLevel * 0.88);
      if (starVis > 0.03) {
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        for (const st of stars) {
          const dm = Math.hypot(st.u - sky.moonU, st.v - sky.moonV);
          if (dm < 0.055 && sky.moonVis > 0.2) continue;
          const [sx, sy] = sceneToCanvas(st.u, st.v, t);
          const tw = 0.35 + 0.65 * Math.pow(0.5 + 0.5 * Math.sin(t * st.speed + st.phase), 2.2);
          ctx.fillStyle = `rgba(205, 232, 255, ${st.bright * tw * starVis})`;
          ctx.beginPath();
          ctx.arc(sx, sy, st.r, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }

      // Soaring daytime / sunset birds
      const birdVis = Math.max(sky.dayFactor, sky.goldenFactor * 0.9) * (1 - s.rainLevel * 0.9);
      if (birdVis > 0.05) {
        ctx.save();
        ctx.strokeStyle =
          sky.goldenFactor > 0.4
            ? `rgba(62, 34, 42, ${birdVis * 0.55})`
            : `rgba(34, 58, 92, ${birdVis * 0.42})`;
        ctx.lineWidth = 1.35;
        ctx.lineCap = 'round';
        for (const b of birds) {
          b.u += b.speed * dt;
          if (b.u > 0.88) b.u = 0.22;
          const bobV = b.v + Math.sin(t * 1.1 + b.wingPhase) * 0.008;
          const [bx, by] = sceneToCanvas(b.u, bobV, t);
          const flap = Math.sin(t * b.wingSpeed + b.wingPhase) * b.scale * 0.72;
          ctx.beginPath();
          ctx.moveTo(bx - b.scale * 1.8, by - flap);
          ctx.quadraticCurveTo(bx - b.scale * 0.8, by - b.scale * 0.5 - flap * 0.5, bx, by);
          ctx.quadraticCurveTo(bx + b.scale * 0.8, by - b.scale * 0.5 - flap * 0.5, bx + b.scale * 1.8, by - flap);
          ctx.stroke();
        }
        ctx.restore();
      }

      const cityLights = Math.max(0.08, Math.min(1.0, sky.nightFactor + sky.goldenFactor * 0.65));

      if (cityLights > 0.14) {
        for (const w of windows) {
          const pulse = Math.max(0, Math.sin(t * w.speed + w.phase));
          if (pulse < 0.45) continue;
          const a = ((pulse - 0.45) / 0.55) * 0.5 * cityLights;
          const [wx, wy] = sceneToCanvas(w.u, w.v, t);
          ctx.save();
          ctx.globalCompositeOperation = 'lighter';
          ctx.fillStyle = w.warm ? `rgba(255, 210, 140, ${a})` : `rgba(165, 225, 255, ${a})`;
          ctx.fillRect(wx - 1.2, wy - 0.8, 2.4, 1.6);
          ctx.restore();
        }
      }

      const neonBoost = 0.55 * cityLights + s.cyberLevel * (0.35 + 0.35 * cityLights);
      drawTowerPulse(towerRibbonA, t, 0.22, 0.0, neonBoost);
      drawTowerPulse(towerRibbonA, t, 0.22, 0.68, neonBoost * 0.72);
      drawTowerPulse(towerRibbonB, t, 0.31, 0.35, neonBoost * 0.8);

      const roofCaps: [number, number, number][] = [
        [0.801, 0.454, 34],
        [0.734, 0.557, 22],
        [0.281, 0.575, 20],
        [0.985, 0.405, 26],
      ];
      for (let i = 0; i < roofCaps.length; i++) {
        const [ru, rv, rr] = roofCaps[i];
        const [rx, ry] = sceneToCanvas(ru, rv, t);
        const p = 0.45 + 0.55 * Math.sin(t * 1.4 + i * 1.7);
        drawGlowingPoint(rx, ry, rr, 'rgba(180,242,255,0.55)', 'rgba(38,165,255,0.22)', (0.28 * cityLights + s.cyberLevel * 0.42) * p);
      }

      for (const b of beacons) {
        const wave = Math.pow(0.5 + 0.5 * Math.sin((t / b.period) * Math.PI * 2 + b.phase), 4.0);
        const [bx, by] = sceneToCanvas(b.u, b.v, t);
        const haloR = b.size * (3.6 + wave * 2.8);
        const inner = b.color === '#60d5ff' ? 'rgba(215,246,255,0.95)' : 'rgba(255,190,200,0.95)';
        const outer = b.color === '#60d5ff' ? 'rgba(56,189,248,0.5)' : 'rgba(255,48,82,0.55)';
        drawGlowingPoint(bx, by, haloR, inner, outer, (0.14 + wave * 0.84) * (0.28 + 0.72 * cityLights));
      }

      for (const c of cars) {
        c.pos = (c.pos + c.speed * c.dir * dt + 1) % 1;
        const [cu, cv] = samplePolyline(c.path, c.pos);
        const [cx, cy] = sceneToCanvas(cu, cv, t);
        const edgeFade = Math.sin(c.pos * Math.PI);
        const inner = c.isTail ? 'rgba(255,130,130,0.95)' : 'rgba(255,244,210,0.95)';
        const outer = c.isTail ? 'rgba(255,40,60,0.45)' : 'rgba(255,190,95,0.45)';
        drawGlowingPoint(cx, cy, c.isTail ? 7.2 : 8.2, inner, outer, edgeFade * (0.32 + 0.6 * cityLights));
      }

      for (const bt of boats) {
        bt.pos = (bt.pos + bt.speed * bt.dir * dt + 1) % 1;
        const [bu, bv] = samplePolyline(boatPath, bt.pos);
        const [bx, by] = sceneToCanvas(bu, bv, t);
        const edgeFade = Math.sin(bt.pos * Math.PI);
        drawGlowingPoint(bx, by, 7, 'rgba(255,245,220,0.9)', 'rgba(130,210,255,0.35)', edgeFade * (0.35 + 0.45 * cityLights));
        drawGlowingPoint(bx, by + 6, 9, 'rgba(180,230,255,0.35)', 'rgba(56,160,255,0.12)', edgeFade * 0.45);
      }

      if (cityLights > 0.2) {
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        for (const m of motes) {
          m.u += m.vx * dt;
          m.v += (m.vy + Math.sin(t * 0.9 + m.phase) * 0.001) * dt;
          if (m.u > 0.26) m.u = 0.01;
          if (m.v < 0.54) m.v = 0.92;
          const [mx, my] = sceneToCanvas(m.u, m.v, t);
          const a = (0.12 + 0.14 * Math.sin(t * 1.4 + m.phase)) * cityLights * (1 - s.rainLevel * 0.65);
          drawGlowingPoint(mx, my, m.r * 3.4, 'rgba(255,228,175,0.8)', 'rgba(255,170,75,0.2)', a);
        }
        ctx.restore();
      }

      if (s.rainLevel > 0.01) {
        ctx.save();
        const rl = s.rainLevel;
        ctx.lineCap = 'round';
        for (const r of raindrops) {
          r.y += r.speed * r.depth * dt;
          r.x -= r.speed * r.depth * 0.16 * dt;
          if (r.y > H + 40) {
            r.y = -40;
            r.x = Math.random() * (W + 180);
          }
          if (r.x < -40) r.x = W + 40;
          const leftWarm = r.x < W * 0.25 && cityLights > 0.35;
          const alpha = (0.1 + r.depth * 0.24) * rl;
          ctx.strokeStyle = leftWarm
            ? `rgba(255, 224, 178, ${alpha * 1.15})`
            : sky.dayFactor > 0.5
              ? `rgba(225, 240, 255, ${alpha * 1.1})`
              : `rgba(175, 222, 255, ${alpha})`;
          ctx.lineWidth = 0.65 + r.depth * 0.9;
          ctx.beginPath();
          ctx.moveTo(r.x, r.y);
          ctx.lineTo(r.x - r.len * 0.16 * r.depth, r.y + r.len * r.depth);
          ctx.stroke();
        }
        for (const sp of splashes) {
          sp.age += sp.speed * dt;
          if (sp.age >= 1) {
            sp.age = 0;
            sp.u = 0.12 + Math.random() * 0.85;
            sp.v = 0.81 + Math.random() * 0.17;
          }
          const [sx, sy] = sceneToCanvas(sp.u, sp.v, t);
          const rx = (3 + sp.age * 16) * (0.7 + (sp.v - 0.8) * 3.0);
          const ry = rx * 0.26;
          const a = (1 - sp.age) * 0.34 * rl;
          ctx.strokeStyle =
            sp.u < 0.26 && cityLights > 0.35
              ? `rgba(255, 212, 150, ${a})`
              : `rgba(195, 232, 255, ${a})`;
          ctx.lineWidth = 1.1;
          ctx.beginPath();
          ctx.ellipse(sx, sy, rx, ry, 0, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.restore();
      }
    };

    rafId = requestAnimationFrame(render);
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('pointermove', onPointerMove);
    };
  }, []);

  function jumpToHour(h: number) {
    engineRef.current.hour = h;
    setSliderHour(h);
    if (timeMode === 'realtime') setTimeMode('manual');
    const sky = computeSkyState(h);
    setClockReadout({ time: formatClock(sky.h), phase: sky.phase, dayFactor: sky.dayFactor });
  }

  function toggleFullscreen() {
    if (!document.fullscreenElement) document.documentElement.requestFullscreen?.();
    else document.exitFullscreen?.();
  }

  return (
    <>
      <canvas
        ref={canvasRef}
        className="forma-skyline-canvas"
        width={W}
        height={H}
        aria-hidden="true"
      />
      <div ref={scrimRef} className={`forma-skyline-scrim ${open ? 'zen-open' : ''}`} aria-hidden="true" />

      {open && (
        <div className={`forma-skyline-overlay ${hudHidden ? 'hud-hidden' : ''}`} role="dialog" aria-label="Forma Skyline">
          <div className="forma-skyline-top">
            <div className="forma-skyline-top-left">
              <button className="forma-skyline-back" onClick={onClose}>
                <ArrowLeft size={15} />
                <span>Torna a Forma</span>
              </button>
              <div className="forma-skyline-badge">
                <i />
                <span>Forma · Living Skyline</span>
              </div>
            </div>

            <div className="forma-skyline-top-right">
              {summary && showSummary && (
                <button
                  className={`forma-skyline-balance ${summary.positive ? 'positive' : 'negative'}`}
                  onClick={() => setShowSummary(false)}
                  title="Clicca per nascondere il saldo"
                >
                  <small>{summary.periodLabel}</small>
                  <strong>{summary.netLabel}</strong>
                </button>
              )}
              {summary && !showSummary && (
                <button
                  className="forma-skyline-pill-btn"
                  onClick={() => setShowSummary(true)}
                  title="Mostra saldo"
                >
                  <Eye size={14} />
                  <span>Saldo</span>
                </button>
              )}
              <div className="forma-skyline-clock">
                <strong>{clockReadout.time}</strong>
                <span>{clockReadout.phase}</span>
              </div>
            </div>
          </div>

          <div className="forma-skyline-dock" role="toolbar" aria-label="Controlli Skyline">
            <div className="forma-skyline-timeline">
              <button
                className={`forma-skyline-btn ${timeMode === 'auto' ? 'active' : ''}`}
                onClick={() => setTimeMode(m => (m === 'auto' ? 'manual' : 'auto'))}
                title="Ciclo automatico 24 ore (Spazio)"
              >
                {timeMode === 'auto' ? <Pause size={13} /> : <Play size={13} />}
                <span>Auto 24h</span>
              </button>
              <button
                className={`forma-skyline-btn ${timeMode === 'realtime' ? 'active' : ''}`}
                onClick={() => {
                  const nowH = getLocalHour();
                  engineRef.current.hour = nowH;
                  setSliderHour(nowH);
                  setTimeMode('realtime');
                }}
                title="Sincronizza con l'ora reale del tuo Mac"
              >
                <Clock size={13} />
                <span>Ora reale</span>
              </button>

              <input
                className="forma-skyline-slider"
                type="range"
                min={0}
                max={24}
                step={0.05}
                value={sliderHour}
                aria-label="Ora del giorno"
                onPointerDown={() => {
                  engineRef.current.dragging = true;
                }}
                onPointerUp={() => {
                  engineRef.current.dragging = false;
                }}
                onChange={e => {
                  const h = parseFloat(e.target.value);
                  engineRef.current.hour = h;
                  setSliderHour(h);
                  if (timeMode === 'realtime') setTimeMode('manual');
                  const sky = computeSkyState(h);
                  setClockReadout({ time: formatClock(sky.h), phase: sky.phase, dayFactor: sky.dayFactor });
                }}
              />

              <button className="forma-skyline-btn" onClick={() => jumpToHour(6.35)}>Alba</button>
              <button className="forma-skyline-btn" onClick={() => jumpToHour(12.8)}>Giorno</button>
              <button className="forma-skyline-btn" onClick={() => jumpToHour(18.65)}>Tramonto</button>
              <button className="forma-skyline-btn" onClick={() => jumpToHour(23.2)}>Notte</button>
            </div>

            <div className="forma-skyline-controls">
              <button
                className={`forma-skyline-btn ${weather === 'clear' ? 'active' : ''}`}
                onClick={() => setWeather('clear')}
              >
                <Sun size={13} />
                <span>Sereno</span>
              </button>
              <button
                className={`forma-skyline-btn ${weather === 'rain' ? 'active' : ''}`}
                onClick={() => setWeather('rain')}
              >
                <CloudRain size={13} />
                <span>Pioggia</span>
              </button>
              <button
                className={`forma-skyline-btn ${weather === 'cyber' ? 'active' : ''}`}
                onClick={() => setWeather('cyber')}
              >
                <Sparkles size={13} />
                <span>Neon</span>
              </button>

              <span className="forma-skyline-sep" />

              <button
                className={`forma-skyline-btn ${parallax ? 'active' : ''}`}
                onClick={() => setParallax(v => !v)}
              >
                <span>Parallax</span>
              </button>
              <button
                className={`forma-skyline-btn ${soundOn ? 'active' : ''}`}
                onClick={toggleSound}
              >
                {soundOn ? <Volume2 size={13} /> : <VolumeX size={13} />}
                <span>{soundOn ? 'Audio On' : 'Audio Off'}</span>
              </button>

              <span className="forma-skyline-sep" />

              <button className="forma-skyline-btn" onClick={toggleFullscreen}>
                {isFullscreen ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
                <span>{isFullscreen ? 'Riduci' : 'Fullscreen'}</span>
              </button>
              <button className="forma-skyline-btn" onClick={() => setHudHidden(true)} title="Nascondi controlli (H)">
                <EyeOff size={13} />
                <span>Nascondi</span>
              </button>
            </div>
          </div>

          {hudHidden && (
            <div className="forma-skyline-reveal-row">
              <button className="forma-skyline-reveal" onClick={() => setHudHidden(false)}>
                Mostra controlli
              </button>
              <button className="forma-skyline-reveal" onClick={onClose}>
                Torna a Forma
              </button>
            </div>
          )}
        </div>
      )}
    </>
  );
}

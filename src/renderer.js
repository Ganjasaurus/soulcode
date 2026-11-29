// SoulCode v2.0 3D (WebGL Three.js) & 2D (Canvas) Renderer:
// - 42 procedural toy kinds + 10x10x10 voxels + .clai/.glb/.obj + animated sprite strips (models3d.js)
// - Planetfolk 1-draw dynamic sky + clouds + sun/moon + stars across 9 themes (sky.js)
// - Pooled 1-draw 3D/2D VFX + weather + blob shadows + shake/flash/hitstop (vfx.js)
// - 3D Dither Occlusion Cutaway (4x4 Bayer discard on non-floor terrain & OCCLUDER_KINDS)
// - <= 2,000,000 WebGL pixel cap + Xbox One SraKmd <= 300 draw-call budget
// - webglcontextlost recovery + safe 2D fallback + Chrome 61 ResizeObserver guard + synchronous captureFrame()

import * as THREE from 'three';
import { isConsole, watchContext, CONSOLE_TIER } from './console-kit.js';
import * as artMod from './art.js';
import { clamp, cameraDefaults } from './model.js';
import { defaultMap, TILESETS, SHAPES as TERRAIN_SHAPES, tileCanvas, bounds, TerrainIndex } from './terrain.js';
import { LIMITS, SHAPES as CONTRACT_SHAPES, TILE_IDS } from './contracts.js';
import { makeToyMesh, exportGroupToGLB, renderVoxel2dThumb } from './models3d.js';
import { drawCreature2d } from './creature-runtime.js';
import { SkyDome, drawSky2D } from './sky.js';
import { VfxSystem } from './vfx.js';
import { renderTranslate } from './i18n/render.js';

export { exportGroupToGLB };

const EXTRA_TILE_COLORS = {
  water: { color: '#2b88c6', light: '#7ad8ff', dark: '#1a5f96' },
  lava: { color: '#e65325', light: '#ffbe42', dark: '#942111' },
  bounce: { color: '#d4429e', light: '#ff9fe0', dark: '#852263' },
  breakable: { color: '#9c7858', light: '#c9a684', dark: '#543c2c' },
  conveyor: { color: '#394c5c', light: '#6beeff', dark: '#202d38' },
};

const PALETTES = {
  forest: { top: '#347c65', side: '#203f3b', path: '#78a184', fog: '#142529' },
  night: { top: '#39445f', side: '#242b43', path: '#6a7191', fog: '#1b2034' },
  space: { top: '#28384a', side: '#192338', path: '#465b73', fog: '#101727' },
  race: { top: '#32675d', side: '#233e3e', path: '#364451', fog: '#15292d' },
  sand: { top: '#c5a87b', side: '#816e55', path: '#e3cba3', fog: '#2d2923' },
  dungeon: { top: '#4a3c59', side: '#281e33', path: '#6e5c7f', fog: '#1a1221' },
  sky: { top: '#5fa4d6', side: '#3d6f9e', path: '#a8dcff', fog: '#7cc2eb' },
  snow: { top: '#c8e0f0', side: '#7d9db8', path: '#eef8ff', fog: '#b4d0e6' },
  village: { top: '#568c61', side: '#355c40', path: '#bfa07a', fog: '#403830' },
};

const ALL_SHAPES = Object.assign({}, CONTRACT_SHAPES, TERRAIN_SHAPES);

/**
 * Pure helper enforcing LIMITS.webglMaxPixels (<= 2,000,000 pixels) and Xbox pixelRatio cap.
 */
export function computeCappedPixelRatio(w, h, rawDpr, consoleMode) {
  const safeW = Math.max(1, Number(w) || 1);
  const safeH = Math.max(1, Number(h) || 1);
  const maxDpr = consoleMode ? CONSOLE_TIER.pixelRatio : 2;
  const pixelCap = Math.sqrt(LIMITS.webglMaxPixels / (safeW * safeH));
  const target = Math.min(Number(rawDpr) || 1, maxDpr, pixelCap);
  return clamp(target, 0.25, maxDpr);
}

/**
 * Builds procedural unit BufferGeometry for all 7 SoulCode v2 terrain shapes:
 * cube, slab, pillar, ramp, stairs, fence, arch.
 * Centered at X/Z = 0, Y in [-h/2, +h/2] so InstancedMesh places cleanly at (x+0.5, y+h/2, z+0.5) with rotY.
 */
export function buildTerrainGeometry(shape) {
  const spec = ALL_SHAPES[shape] || ALL_SHAPES.cube;
  const h = spec.height || spec.h || 1;

  if (shape === 'floor') {
    return new THREE.BoxGeometry(1, 0.3, 1);
  }
  if (shape === 'pillar') {
    return new THREE.CylinderGeometry(0.42, 0.44, h, 10);
  }
  if (shape === 'ramp') {
    // Slopes upward toward -Z (rot=0 faces North: +Z low entry ascending to -Z high edge, matching terrain.js)
    const s = new THREE.Shape();
    s.moveTo(-0.5, -h * 0.5);
    s.lineTo(0.5, -h * 0.5);
    s.lineTo(-0.5, h * 0.5);
    s.closePath();
    const g = new THREE.ExtrudeGeometry(s, { depth: 1, bevelEnabled: false, steps: 1 });
    g.translate(0, 0, -0.5);
    g.rotateY(-Math.PI / 2);
    g.computeVertexNormals();
    return g;
  }
  if (shape === 'stairs') {
    // 4-step staircase ascending toward -Z inside 1x1x1 unit cell (matching terrain.js surfaceTop)
    const s = new THREE.Shape();
    s.moveTo(-0.5, -0.5);
    s.lineTo(0.5, -0.5);
    s.lineTo(0.5, -0.25);
    s.lineTo(0.25, -0.25);
    s.lineTo(0.25, 0.0);
    s.lineTo(0.0, 0.0);
    s.lineTo(0.0, 0.25);
    s.lineTo(-0.25, 0.25);
    s.lineTo(-0.25, 0.5);
    s.lineTo(-0.5, 0.5);
    s.closePath();
    const g = new THREE.ExtrudeGeometry(s, { depth: 1, bevelEnabled: false, steps: 1 });
    g.translate(0, 0, -0.5);
    g.rotateY(-Math.PI / 2);
    g.computeVertexNormals();
    return g;
  }
  if (shape === 'fence') {
    // Slatted rail fence along X axis (rotates with rot*PI/2)
    return mergeSimpleBoxes([
      [0.16, h, 0.16, -0.38, 0, 0],
      [0.16, h, 0.16, 0.38, 0, 0],
      [1.0, 0.14, 0.1, 0, h * 0.24, 0],
      [1.0, 0.14, 0.1, 0, -h * 0.12, 0],
    ]);
  }
  if (shape === 'arch') {
    // 2.0 tall gateway with 1.5 walk-through opening
    return mergeSimpleBoxes([
      [0.22, h, 0.5, -0.39, 0, 0],
      [0.22, h, 0.5, 0.39, 0, 0],
      [1.0, 0.48, 0.54, 0, h * 0.5 - 0.24, 0],
    ]);
  }
  return new THREE.BoxGeometry(1, h, 1);
}

function mergeSimpleBoxes(specs) {
  const parts = [];
  let totalVerts = 0;
  for (let i = 0; i < specs.length; i++) {
    const sp = specs[i];
    const g = new THREE.BoxGeometry(sp[0], sp[1], sp[2]).toNonIndexed();
    g.translate(sp[3], sp[4], sp[5]);
    parts.push(g);
    totalVerts += g.attributes.position.count;
  }
  const pos = new Float32Array(totalVerts * 3);
  const norm = new Float32Array(totalVerts * 3);
  const uv = new Float32Array(totalVerts * 2);
  let pOff = 0;
  let uOff = 0;
  for (let i = 0; i < parts.length; i++) {
    const g = parts[i];
    const vc = g.attributes.position.count;
    pos.set(g.attributes.position.array, pOff);
    norm.set(g.attributes.normal.array, pOff);
    if (g.attributes.uv) uv.set(g.attributes.uv.array, uOff);
    pOff += vc * 3;
    uOff += vc * 2;
    g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(norm, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  out.computeBoundingBox();
  out.computeBoundingSphere();
  return out;
}

function makeTileCanvasSafe(tile) {
  if (TILESETS[tile] && typeof tileCanvas === 'function') {
    try { return tileCanvas(tile); } catch (e) { /* fallback */ }
  }
  if (typeof document === 'undefined') return null;
  const spec = TILESETS[tile] || EXTRA_TILE_COLORS[tile] || TILESETS.grass;
  const c = document.createElement('canvas');
  c.width = c.height = 32;
  const ctx = c.getContext('2d');
  ctx.fillStyle = spec.color;
  ctx.fillRect(0, 0, 32, 32);
  if (tile === 'water') {
    ctx.fillStyle = spec.light;
    ctx.globalAlpha = 0.45;
    for (let y = 4; y < 32; y += 8) ctx.fillRect((y % 16) ? 2 : 10, y, 14, 2);
    ctx.globalAlpha = 1;
  } else if (tile === 'lava') {
    ctx.fillStyle = spec.light;
    ctx.fillRect(4, 5, 10, 4);
    ctx.fillRect(16, 17, 11, 5);
    ctx.fillStyle = spec.dark;
    ctx.fillRect(2, 24, 14, 3);
  } else if (tile === 'bounce') {
    ctx.strokeStyle = spec.light;
    ctx.lineWidth = 2;
    ctx.strokeRect(4, 4, 24, 24);
    ctx.fillStyle = spec.light;
    ctx.beginPath();
    ctx.arc(16, 16, 6, 0, Math.PI * 2);
    ctx.fill();
  } else if (tile === 'breakable') {
    ctx.strokeStyle = spec.dark;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(4, 4); ctx.lineTo(15, 14); ctx.lineTo(12, 27);
    ctx.moveTo(15, 14); ctx.lineTo(27, 18);
    ctx.stroke();
  } else if (tile === 'conveyor') {
    ctx.strokeStyle = spec.light;
    ctx.lineWidth = 2;
    for (let y = 8; y <= 24; y += 8) {
      ctx.beginPath();
      ctx.moveTo(8, y + 4); ctx.lineTo(16, y - 2); ctx.lineTo(24, y + 4);
      ctx.stroke();
    }
  } else {
    ctx.fillStyle = spec.light;
    ctx.globalAlpha = 0.3;
    ctx.fillRect(4, 4, 8, 8);
    ctx.globalAlpha = 1;
  }
  return c;
}

// ---------------------------------------------------------------------------
// Planetfolk/Dog Balls 4x4 Bayer Dither Occlusion Cutaway Shader Patch
// ---------------------------------------------------------------------------
// 8-Style Visual Look & Shader Style Engine (WebGL1-safe + 2D Canvas Mirror)
// ---------------------------------------------------------------------------

export const VISUAL_STYLE_DEFS = {
  planetfolk: { index: 0, outline: 0.0, sat: 1.0, warmth: 0.0, pixelScale: 1, contrast: 1.0, vignette: 0.0, glow: 0.0, posterize: 0, exposure: 1.08 },
  anime:      { index: 1, outline: 0.65, sat: 1.28, warmth: 0.06, pixelScale: 1, contrast: 1.08, vignette: 0.08, glow: 0.28, posterize: 4, exposure: 1.14 },
  retro64:    { index: 2, outline: 0.0, sat: 1.12, warmth: 0.05, pixelScale: 3, contrast: 1.08, vignette: 0.16, glow: 0.0, posterize: 12, exposure: 1.06 },
  gameboy:    { index: 3, outline: 0.25, sat: 0.0, warmth: 0.0, pixelScale: 4, contrast: 1.14, vignette: 0.14, glow: 0.0, posterize: 4, exposure: 1.04 },
  neon:       { index: 4, outline: 0.45, sat: 1.42, warmth: -0.1, pixelScale: 1, contrast: 1.24, vignette: 0.34, glow: 0.72, posterize: 0, exposure: 1.12 },
  watercolor: { index: 5, outline: 0.32, sat: 0.88, warmth: 0.18, pixelScale: 1, contrast: 0.94, vignette: 0.22, glow: 0.18, posterize: 0, exposure: 1.14 },
  noir:       { index: 6, outline: 0.48, sat: 0.0, warmth: 0.02, pixelScale: 1, contrast: 1.38, vignette: 0.46, glow: 0.12, posterize: 0, exposure: 1.05 },
  dreamy:     { index: 7, outline: 0.18, sat: 1.08, warmth: 0.22, pixelScale: 1, contrast: 0.96, vignette: 0.24, glow: 0.68, posterize: 0, exposure: 1.18 },
};

export function createStyleUniforms() {
  return {
    uStyleMode: { value: 0 },
    uStyleP1: { value: new THREE.Vector4(0, 1, 0, 1) },
    uStyleP2: { value: new THREE.Vector4(1, 0, 0, 0) },
    uStyleRes: { value: new THREE.Vector4(1 / 800, 1 / 600, 800, 600) },
  };
}

const _soulPatchState = new WeakMap();

export function patchSoulMaterial(material, styleUniforms, cutUniforms, enableCutaway = false) {
  if (!material) return material;
  let state = _soulPatchState.get(material);
  if (state) {
    if (enableCutaway && cutUniforms && !state.cut) {
      state.cut = true;
      state.cutUniforms = cutUniforms;
      material.needsUpdate = true;
    }
    if (styleUniforms && !state.styleUniforms) {
      state.styleUniforms = styleUniforms;
      material.needsUpdate = true;
    }
    return material;
  }

  const own = (k) => Object.prototype.hasOwnProperty.call(material, k);
  const prevCompile = own('onBeforeCompile') && typeof material.onBeforeCompile === 'function' ? material.onBeforeCompile : null;
  const prevKeyFn = own('customProgramCacheKey') && typeof material.customProgramCacheKey === 'function' ? material.customProgramCacheKey : null;
  let prevKeyStr = '';
  if (prevKeyFn) {
    try { prevKeyStr = String(prevKeyFn.call(material)); } catch (e) { prevKeyStr = ''; }
  }
  state = {
    prevKeyStr,
    prevCompile,
    styleUniforms: styleUniforms || null,
    cutUniforms: cutUniforms || null,
    cut: Boolean(enableCutaway && cutUniforms),
  };
  _soulPatchState.set(material, state);

  material.customProgramCacheKey = () => (
    state.prevKeyStr + '|sc-style-v21' + (state.styleUniforms ? '' : '-ns') + (state.cut ? '-cut' : '')
  );

  material.onBeforeCompile = (shader, glRenderer) => {
    if (state.prevCompile) {
      try { state.prevCompile.call(material, shader, glRenderer); } catch (e) { /* keep base compile */ }
    }
    const sUnif = state.styleUniforms;
    const cUnif = state.cut ? state.cutUniforms : null;
    const useCut = Boolean(state.cut && cUnif);
    if (sUnif) {
      shader.uniforms.uStyleMode = sUnif.uStyleMode;
      shader.uniforms.uStyleP1 = sUnif.uStyleP1;
      shader.uniforms.uStyleP2 = sUnif.uStyleP2;
      shader.uniforms.uStyleRes = sUnif.uStyleRes;
    }
    if (useCut) {
      shader.uniforms.uCutA = cUnif.uCutA;
      shader.uniforms.uCutAB = cUnif.uCutAB;
      shader.uniforms.uCutP = cUnif.uCutP;

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          [
            '#include <common>',
            'uniform vec4 uCutA;',
            'uniform vec4 uCutAB;',
            'varying vec4 vCut;',
          ].join('\n')
        )
        .replace(
          '#include <worldpos_vertex>',
          [
            '#include <worldpos_vertex>',
            'vec4 scCutWp = vec4( transformed, 1.0 );',
            '#ifdef USE_INSTANCING',
            '  scCutWp = instanceMatrix * scCutWp;',
            '#endif',
            'scCutWp = modelMatrix * scCutWp;',
            'vec3 scCutRel = scCutWp.xyz - uCutA.xyz;',
            'float scCutAlong = dot( scCutRel, uCutAB.xyz ) * uCutA.w;',
            'vCut = vec4( scCutRel - uCutAB.xyz * scCutAlong, scCutAlong );',
          ].join('\n')
        );
    }

    const cutDecl = useCut
      ? [
          'uniform vec4 uCutAB;',
          'uniform vec4 uCutP;',
          'varying vec4 vCut;',
        ].join('\n')
      : '';

    const cutFrag = useCut
      ? [
          'if ( uCutP.z > 0.01 ) {',
          '  float cutT = clamp( vCut.w, 0.0, 1.0 );',
          '  vec3 cutV = vCut.xyz + uCutAB.xyz * ( vCut.w - cutT );',
          '  float hole = 1.0 - clamp( ( dot( cutV, cutV ) - uCutP.x ) * uCutP.y, 0.0, 1.0 );',
          '  hole *= clamp( ( 1.0 - vCut.w ) * uCutAB.w * 2.0, 0.0, 1.0 );',
          '  float gone = hole * uCutP.z;',
          '  if ( gone > 0.01 ) {',
          '    vec2 cutP = mod( floor( gl_FragCoord.xy / max( uCutP.w, 1.0 ) ), 4.0 );',
          '    vec2 cutQ = floor( cutP * 0.5 );',
          '    float bayer = fract( cutP.x * 0.5 + cutP.y * cutP.y * 0.75 ) + fract( cutQ.x * 0.5 + cutQ.y * cutQ.y * 0.75 ) * 0.25 + 0.03125;',
          '    if ( gone > bayer ) discard;',
          '  }',
          '}',
        ].join('\n')
      : '';

    const styleFrag = sUnif
      ? [
          'if ( uStyleMode > 0.5 || abs( uStyleP1.y - 1.0 ) > 0.02 || abs( uStyleP1.z ) > 0.02 || abs( uStyleP2.x - 1.0 ) > 0.02 || uStyleP2.y > 0.01 ) {',
          '  vec3 scCol = clamp( gl_FragColor.rgb, 0.0, 1.0 );',
          '  float scLum = dot( scCol, vec3( 0.299, 0.587, 0.114 ) );',
          '  float scRim = 0.0;',
          '  #if defined(STANDARD)',
          '    vec3 scN = normalize( normal );',
          '    vec3 scV = normalize( vViewPosition );',
          '    scRim = 1.0 - clamp( abs( dot( scN, scV ) ), 0.0, 1.0 );',
          '  #endif',
          '  if ( uStyleMode > 0.5 && uStyleMode < 1.5 ) {',
          '    float celQ = clamp( floor( scLum * max( 2.0, uStyleP2.w ) + 0.35 ) / max( 2.0, uStyleP2.w ), 0.05, 1.0 );',
          '    scCol = scCol * ( mix( scLum, celQ, 0.65 ) / max( 0.04, scLum ) );',
          '    scCol += vec3( 0.12, 0.14, 0.18 ) * smoothstep( 0.52, 0.78, scRim ) * uStyleP2.z;',
          '    scCol = mix( scCol, vec3( 0.08, 0.06, 0.13 ), smoothstep( 0.72, 0.90, scRim ) * uStyleP1.x );',
          '  } else if ( uStyleMode >= 1.5 && uStyleMode < 2.5 ) {',
          '    vec2 scBp = mod( floor( ( gl_FragCoord.xy + vec2( 2.0, 1.0 ) ) / max( 1.0, floor( uStyleP1.w * 0.5 ) ) ), 4.0 );',
          '    vec2 scBq = floor( scBp * 0.5 );',
          '    float scBay = fract( scBp.x * 0.5 + scBp.y * scBp.y * 0.75 ) + fract( scBq.x * 0.5 + scBq.y * scBq.y * 0.75 ) * 0.25;',
          '    float lv = max( 4.0, uStyleP2.w );',
          '    scCol = floor( scCol * lv + ( scBay - 0.5 ) * 0.85 ) / lv;',
          '  } else if ( uStyleMode >= 2.5 && uStyleMode < 3.5 ) {',
          '    vec2 scBp = mod( floor( ( gl_FragCoord.xy + vec2( 2.0, 1.0 ) ) / max( 1.0, floor( uStyleP1.w * 0.5 ) ) ), 4.0 );',
          '    vec2 scBq = floor( scBp * 0.5 );',
          '    float scBay = fract( scBp.x * 0.5 + scBp.y * scBp.y * 0.75 ) + fract( scBq.x * 0.5 + scBq.y * scBq.y * 0.75 ) * 0.25;',
          '    float ql = clamp( floor( ( scLum + ( scBay - 0.5 ) * 0.24 ) * 3.99 ), 0.0, 3.0 );',
          '    vec3 gb0 = vec3( 0.059, 0.220, 0.059 );',
          '    vec3 gb1 = vec3( 0.188, 0.384, 0.188 );',
          '    vec3 gb2 = vec3( 0.545, 0.675, 0.059 );',
          '    vec3 gb3 = vec3( 0.608, 0.737, 0.059 );',
          '    vec3 gb = ql < 0.5 ? gb0 : ( ql < 1.5 ? gb1 : ( ql < 2.5 ? gb2 : gb3 ) );',
          '    gb = mix( gb, gb0, smoothstep( 0.75, 0.92, scRim ) * uStyleP1.x );',
          '    scCol = gb;',
          '  } else if ( uStyleMode >= 3.5 && uStyleMode < 4.5 ) {',
          '    float scan = 0.94 + 0.06 * sin( gl_FragCoord.y * 1.6 );',
          '    vec3 rimCol = mix( vec3( 0.06, 0.92, 1.0 ), vec3( 1.0, 0.22, 0.82 ), scRim );',
          '    scCol = ( scCol * vec3( 0.68, 0.64, 0.92 ) + rimCol * ( smoothstep( 0.38, 0.85, scRim ) * uStyleP2.z * 0.9 ) ) * scan;',
          '  } else if ( uStyleMode >= 4.5 && uStyleMode < 5.5 ) {',
          '    float paper = fract( sin( dot( floor( gl_FragCoord.xy * 0.5 ), vec2( 12.9898, 78.233 ) ) ) * 43758.5453 );',
          '    scCol = mix( scCol, vec3( 0.98, 0.95, 0.88 ), 0.16 ) * ( 0.95 + paper * 0.09 );',
          '    scCol *= 1.0 - smoothstep( 0.56, 0.90, scRim ) * uStyleP1.x * 0.45;',
          '  } else if ( uStyleMode >= 5.5 && uStyleMode < 6.5 ) {',
          '    float ink = smoothstep( 0.06, 0.92, scLum );',
          '    float grain = fract( sin( dot( gl_FragCoord.xy, vec2( 12.9898, 78.233 ) ) ) * 43758.5453 );',
          '    scCol = mix( vec3( 0.07, 0.08, 0.11 ), vec3( 0.90, 0.92, 0.95 ), ink ) * ( 0.95 + grain * 0.08 );',
          '    scCol = mix( scCol, vec3( 0.03, 0.03, 0.04 ), smoothstep( 0.72, 0.92, scRim ) * uStyleP1.x );',
          '  } else if ( uStyleMode >= 6.5 ) {',
          '    scCol = mix( scCol, vec3( 0.99, 0.86, 0.95 ), 0.18 );',
          '    scCol += vec3( 0.96, 0.76, 0.98 ) * smoothstep( 0.42, 0.86, scRim ) * uStyleP2.z * 0.45;',
          '  }',
          '  float gLum = dot( scCol, vec3( 0.299, 0.587, 0.114 ) );',
          '  if ( uStyleMode < 2.5 || uStyleMode > 3.5 ) {',
          '    scCol = mix( vec3( gLum ), scCol, uStyleP1.y );',
          '    scCol += vec3( uStyleP1.z * 0.14, uStyleP1.z * 0.04, -uStyleP1.z * 0.14 );',
          '  }',
          '  scCol = clamp( ( scCol - 0.5 ) * uStyleP2.x + 0.5, 0.0, 1.0 );',
          '  if ( uStyleP2.y > 0.01 ) {',
          '    vec2 vigUv = gl_FragCoord.xy * uStyleRes.xy - 0.5;',
          '    float vig = 1.0 - dot( vigUv, vigUv ) * uStyleP2.y * 1.45;',
          '    scCol *= clamp( vig, 0.35, 1.0 );',
          '  }',
          '  gl_FragColor.rgb = scCol;',
          '}',
        ].join('\n')
      : '';

    let frag = shader.fragmentShader.replace(
      '#include <common>',
      [
        '#include <common>',
        sUnif ? 'uniform float uStyleMode;\nuniform vec4 uStyleP1;\nuniform vec4 uStyleP2;\nuniform vec4 uStyleRes;' : '',
        cutDecl,
      ].join('\n')
    );
    if (frag.indexOf('#include <dithering_fragment>') >= 0) {
      frag = frag.replace('#include <dithering_fragment>', [cutFrag, '#include <dithering_fragment>', styleFrag].join('\n'));
    } else if (frag.indexOf('#include <fog_fragment>') >= 0) {
      frag = frag.replace('#include <fog_fragment>', [cutFrag, '#include <fog_fragment>', styleFrag].join('\n'));
    }
    shader.fragmentShader = frag;
  };
  return material;
}

function createCutawayUniforms() {
  return {
    uCutA: { value: new THREE.Vector4(0, 6, 0, 1) },
    uCutAB: { value: new THREE.Vector4(0, -1, 0, 1) },
    uCutP: { value: new THREE.Vector4(0.75, 0.5, 0, 1) },
  };
}

function patchCutawayMaterial(material, cutUniforms, styleUniforms = null) {
  return patchSoulMaterial(material, styleUniforms, cutUniforms, true);
}

// ---------------------------------------------------------------------------
// Renderer Class
// ---------------------------------------------------------------------------

export class Renderer {
  constructor(host, mode = '3d', opts = {}) {
    this.host = host;
    this.mode = mode === '2d' ? '2d' : '3d';
    this.onContextChange = opts.onContextChange || null;
    this.zoom = 1;
    this.angle = 0.62;
    this.elevation = 0.78;
    this.showGrid = false;
    this.selected = null;
    this.path = [];
    this.meshes = new Map();
    this.images = new Map();
    this.assetSources = new Map();
    this.assets = [];
    this.map = defaultMap();
    this.pan = { x: 0, y: 0, z: 0 };
    this.camConfig = cameraDefaults(this.mode === '3d' ? 'iso' : 'flat');
    this.followPoint = new THREE.Vector3();
    this.worldConfig = { backdropAssetId: '' };
    this.lang = opts.lang || (typeof document !== 'undefined' && document.documentElement && document.documentElement.lang) || 'en';
    this.contextLost = false;
    this.cutStrength = 0;
    this._cutUniforms = createCutawayUniforms();
    this._styleUniforms = createStyleUniforms();
    this.style = 'planetfolk';
    this.styleParams = {};
    this._pixelScale = 1;
    this._terrainGeoCache = new Map();
    this._tileTexCache = new Map();
    this._lastTerrainVersion = -1;
    this._lastObjects = [];
    this._lastSim = null;
    this._contextTimer = 0;
    this._isXbox = isConsole();

    this.canvas = document.createElement('canvas');
    this.canvas.setAttribute('aria-label', this.mode === '3d' ? '3D game world' : '2D game world');
    host.prepend(this.canvas);

    this.selectionLabel = document.createElement('div');
    this.selectionLabel.className = 'selection-tag';
    this.selectionLabel.hidden = true;
    host.append(this.selectionLabel);

    this.tiles = new Map();
    const tileKeys = TILE_IDS.slice();
    Object.keys(TILESETS).forEach((k) => { if (tileKeys.indexOf(k) < 0) tileKeys.push(k); });
    for (let i = 0; i < tileKeys.length; i++) {
      const k = tileKeys[i];
      const tc = makeTileCanvasSafe(k);
      if (tc) this.tiles.set(k, tc);
    }

    if (this.mode === '3d') {
      try {
        this._initWebGL();
      } catch (e) {
        if (this.canvas && this.canvas.parentNode) this.canvas.parentNode.removeChild(this.canvas);
        if (this.selectionLabel && this.selectionLabel.parentNode) this.selectionLabel.parentNode.removeChild(this.selectionLabel);
        throw e;
      }
    } else {
      this.ctx = this.canvas.getContext('2d');
      this.vfx = new VfxSystem('2d');
    }

    this._onResize = () => this.resize();
    if (typeof ResizeObserver !== 'undefined') {
      this.ro = new ResizeObserver(this._onResize);
      this.ro.observe(host);
    } else if (typeof window !== 'undefined') {
      window.addEventListener('resize', this._onResize);
      window.addEventListener('orientationchange', this._onResize);
    }
    this.resize();
  }

  _initWebGL() {
    const isXbox = this._isXbox;
    try {
      this.renderer = new THREE.WebGLRenderer({
        canvas: this.canvas,
        antialias: !isXbox,
        alpha: true,
        powerPreference: 'high-performance',
      });
    } catch (e) {
      this.renderer = new THREE.WebGLRenderer({
        canvas: this.canvas,
        antialias: false,
        alpha: true,
        powerPreference: 'default',
      });
    }

    this.renderer.shadowMap.enabled = !isXbox;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;

    this.world = new THREE.Scene();
    this.ortho = new THREE.OrthographicCamera(-12, 12, 8, -8, 0.1, 250);
    this.perspective = new THREE.PerspectiveCamera(65, 1, 0.07, 200);
    this.camera = this.ortho;

    this.hemi = new THREE.HemisphereLight('#c0e6f0', '#243d3e', 1.8);
    this.world.add(this.hemi);

    const sun = new THREE.DirectionalLight('#fff6e1', 2.45);
    sun.position.set(-7, 15, 8);
    sun.castShadow = !isXbox;
    const shadowSize = (typeof window !== 'undefined' && window.innerWidth < 600) ? 512 : 1024;
    sun.shadow.mapSize.set(shadowSize, shadowSize);
    Object.assign(sun.shadow.camera, { left: -20, right: 20, top: 20, bottom: -20 });
    sun.shadow.bias = -0.0008;
    sun.shadow.normalBias = 0.03;
    this.world.add(sun);
    this.sun = sun;

    const rim = new THREE.DirectionalLight('#73bdff', 0.8);
    rim.position.set(8, 5, -6);
    this.world.add(rim);
    this.rimLight = rim;

    this.sky = new SkyDome();
    this.world.add(this.sky.mesh);

    this.content = new THREE.Group();
    this.world.add(this.content);
    this.terrainGroup = new THREE.Group();
    this.world.add(this.terrainGroup);

    this.vfx = new VfxSystem('3d');
    if (isXbox) this.vfx.density = 0.7;
    this.world.add(this.vfx.mesh);

    this.ray = new THREE.Raycaster();
    this.groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    this.v = new THREE.Vector2();

    this.selectionBox = new THREE.Box3();
    this.selection = new THREE.Box3Helper(this.selectionBox, '#80eaff');
    this.selection.material.depthTest = false;
    this.selection.material.depthWrite = false;
    this.selection.material.transparent = true;
    this.selection.material.opacity = 0.95;
    this.selection.renderOrder = 999;
    this.selection.visible = false;
    this.world.add(this.selection);

    this.brushPreview = new THREE.Box3Helper(new THREE.Box3(), '#8ff5cd');
    this.brushPreview.material.depthTest = false;
    this.brushPreview.material.depthWrite = false;
    this.brushPreview.renderOrder = 998;
    this.brushPreview.visible = false;
    this.world.add(this.brushPreview);

    this._ctxWatch = watchContext(this.canvas, {
      onLost: (losses) => {
        this.contextLost = true;
        this._lastTerrainVersion = -1;
        clearTimeout(this._contextTimer);
        if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function' && typeof Event === 'function') {
          try { window.dispatchEvent(new Event('soulcode:memory-trim')); } catch (err) { /* noop */ }
        }
        if (this.onContextChange) this.onContextChange('lost', losses);
        if (losses >= 2) {
          this.fallbackTo2D();
        } else {
          this._contextTimer = setTimeout(() => {
            if (this.contextLost && !this._destroyed) this.fallbackTo2D();
          }, 4000);
        }
      },
      onRestored: (losses) => {
        clearTimeout(this._contextTimer);
        this.contextLost = false;
        this._lastTerrainVersion = -1;
        if (this.sky) this.sky.reupload();
        if (this.vfx) this.vfx.reupload();
        if (this.scene) {
          this.setScene(this.scene, this.assets, this.worldConfig);
          const liveMap = this._lastSim && this._lastSim.terrain && this._lastSim.terrain.map;
          if (liveMap && liveMap !== this.scene.map) {
            this.setTerrain(this.scene, liveMap);
          }
          // Keep invalidated so next draw() re-syncs against simulation.terrainVersion
          this._lastTerrainVersion = -1;
        }
        if (this.onContextChange) this.onContextChange('restored', losses);
      },
    });
  }

  _disposeWebGLResources() {
    if (this._ctxWatch && typeof this._ctxWatch.dispose === 'function') {
      try { this._ctxWatch.dispose(); } catch (e) { /* noop */ }
    }
    if (this.sun && this.sun.shadow && this.sun.shadow.map) {
      try { this.sun.shadow.map.dispose(); } catch (e) { /* noop */ }
      this.sun.shadow.map = null;
    }
    if (this.sun && this.sun.shadow && this.sun.shadow.mapPass) {
      try { this.sun.shadow.mapPass.dispose(); } catch (e) { /* noop */ }
      this.sun.shadow.mapPass = null;
    }
    if (this.renderer) {
      try {
        if (this.renderer.renderLists && typeof this.renderer.renderLists.dispose === 'function') {
          this.renderer.renderLists.dispose();
        }
        this.renderer.dispose();
        if (typeof this.renderer.forceContextLoss === 'function') {
          this.renderer.forceContextLoss();
        }
      } catch (e) { /* lost ctx */ }
      this.renderer = null;
    }
    if (this._terrainGeoCache) {
      this._terrainGeoCache.forEach((g) => { try { g.dispose(); } catch (e) {} });
      this._terrainGeoCache.clear();
    }
    if (this._tileTexCache) {
      this._tileTexCache.forEach((t) => { try { t.dispose(); } catch (e) {} });
      this._tileTexCache.clear();
    }
  }

  /**
   * Graceful 2D fallback after unrecovered/repeated WebGL context loss.
   * Creates a fresh canvas instead of calling getContext('2d') on the lost WebGL canvas.
   */
  fallbackTo2D() {
    if (this.mode === '2d' || this._destroyed) return;
    clearTimeout(this._contextTimer);
    this.contextLost = false;
    const lossCount = this._ctxWatch ? this._ctxWatch.losses : 1;
    if (this.sky) { this.sky.dispose(); this.sky = null; }
    if (this.vfx) { this.vfx.dispose(); this.vfx = null; }
    if (this.backdropTex) { this.backdropTex.dispose(); this.backdropTex = null; }
    if (this.world) this.disposeTree(this.world);
    this._disposeWebGLResources();
    this._ctxWatch = null;
    if (this.content) { this.content.clear(); this.content = null; }
    if (this.terrainGroup) { this.terrainGroup.clear(); this.terrainGroup = null; }
    if (this.pathGroup) { this.pathGroup.clear(); this.pathGroup = null; }
    if (this.meshes) this.meshes.clear();
    this.grid = null;
    this.selection = null;
    this.brushPreview = null;
    this.lastPath = '';
    this._lastTerrainVersion = -1;
    this.sun = null;
    this.hemi = null;
    this.rimLight = null;
    this.world = null;
    this.ortho = null;
    this.perspective = null;
    this.camera = null;

    const oldCanvas = this.canvas;
    const fresh = document.createElement('canvas');
    fresh.setAttribute('aria-label', '2D game world');
    if (oldCanvas.parentNode) oldCanvas.parentNode.replaceChild(fresh, oldCanvas);
    else this.host.prepend(fresh);
    this.canvas = fresh;
    this.mode = '2d';
    this.ctx = this.canvas.getContext('2d');
    this.vfx = new VfxSystem('2d');
    this.backdropSrc = '';
    this.resize();
    if (this.scene) {
      this.setBackdrop(this.worldConfig.backdropAssetId || '', this.assets);
      this.cacheTerrain2d();
    }
    if (this.onContextChange) this.onContextChange('fallback2d', lossCount);
  }

  get side() { return this.camConfig.preset === 'side'; }

  configure(config) {
    this.camConfig = Object.assign({}, cameraDefaults(this.mode === '3d' ? 'iso' : 'flat'), config || {});
    this.sideCenter = 4;
    if (this.scene) this.cacheTerrain2d();
  }

  resize() {
    this.w = this.host.clientWidth || 800;
    this.h = this.host.clientHeight || 600;
    const rawDpr = typeof devicePixelRatio !== 'undefined' ? devicePixelRatio : 1;
    const pxScale = Math.max(1, Number(this._pixelScale) || 1);
    if (this.renderer) {
      let dpr = computeCappedPixelRatio(this.w, this.h, rawDpr, this._isXbox);
      if (pxScale > 1) {
        const block = Math.max(Math.round(pxScale * 0.5 * rawDpr), Math.ceil(Math.sqrt((this.w * this.h * rawDpr * rawDpr) / 230400)));
        dpr = clamp(rawDpr / Math.max(1, block), 0.15, 2);
        if (this.canvas && this.canvas.style) this.canvas.style.imageRendering = 'pixelated';
      } else if (this.canvas && this.canvas.style) {
        this.canvas.style.imageRendering = '';
      }
      this.pixelRatio = dpr;
      this.renderer.setPixelRatio(dpr);
      this.renderer.setSize(this.w, this.h, false);
      const bufW = Math.max(1, this.w * dpr);
      const bufH = Math.max(1, this.h * dpr);
      this._styleUniforms.uStyleRes.value.set(1 / bufW, 1 / bufH, bufW, bufH);
      this.perspective.aspect = this.w / this.h;
      this.perspective.updateProjectionMatrix();
      this._cutUniforms.uCutP.value.w = Math.max(1, Math.round(dpr));
      this.updateCamera();
    } else if (this.ctx) {
      let dpr = Math.min(rawDpr, 2);
      if (pxScale > 1) {
        const block = Math.max(Math.round(pxScale * 0.5 * rawDpr), Math.ceil(Math.sqrt((this.w * this.h * rawDpr * rawDpr) / 129600)));
        dpr = clamp(rawDpr / Math.max(1, block), 0.2, 2);
        if (this.canvas && this.canvas.style) this.canvas.style.imageRendering = 'pixelated';
      } else if (this.canvas && this.canvas.style) {
        this.canvas.style.imageRendering = '';
      }
      this.pixelRatio = dpr;
      this.canvas.width = Math.max(1, Math.round(this.w * dpr));
      this.canvas.height = Math.max(1, Math.round(this.h * dpr));
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
  }

  updateCamera() {
    if (!this.ortho || this.playing) return;
    this.camera = this.ortho;
    const ar = this.w / this.h;
    const h = Math.max(8.2, this.map.depth * 0.65, (this.map.width / ar) * 0.6) / this.zoom;
    this.camera.left = -h * ar;
    this.camera.right = h * ar;
    this.camera.top = h;
    this.camera.bottom = -h;
    this.camera.position.set(
      this.pan.x + Math.sin(this.angle) * 70 * Math.cos(this.elevation),
      this.pan.y + Math.sin(this.elevation) * 70,
      this.pan.z + Math.cos(this.angle) * 70 * Math.cos(this.elevation)
    );
    this.camera.lookAt(this.pan.x, this.pan.y + 0.2, this.pan.z);
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld();
  }

  orbit(dx, dy) {
    this.angle += dx * 0.008;
    this.elevation = clamp(this.elevation + dy * 0.005, 0.2, 1.5);
    this.updateCamera();
  }

  panPixels(dx, dy) {
    if (this.renderer) {
      const units = (this.ortho.top - this.ortho.bottom) / this.h;
      this.pan.x -= dx * units * Math.cos(this.angle) + (dy * units * Math.sin(this.angle)) / Math.max(0.25, Math.sin(this.elevation));
      this.pan.z += dx * units * Math.sin(this.angle) - (dy * units * Math.cos(this.angle)) / Math.max(0.25, Math.sin(this.elevation));
    } else {
      const k = this.scale2d();
      this.pan.x -= dx / k;
      if (this.side) this.pan.y += dy / k;
      else this.pan.z -= dy / k;
    }
    this.updateCamera();
  }

  setZoom(z) {
    this.zoom = clamp(z, 0.3, 5);
    this.updateCamera();
  }

  reset() {
    this.angle = 0.62;
    this.elevation = 0.78;
    this.pan = { x: 0, y: 0, z: 0 };
    this.setZoom(1);
  }

  beginPlay(config, player) {
    this.configure(config);
    if (!this.playing) this.savedView = { pan: Object.assign({}, this.pan), zoom: this.zoom };
    this.playing = true;
    this.followPoint.set((player && player.x) || 0, (player && player.y) || 0, (player && player.z) || 0);
    this.cameraYaw = ((config && config.yaw) || 0) * Math.PI / 180;
    this.cameraPitch = ((config && config.angle) || 0) * Math.PI / 180;
    this.cameraReady = false;
    this._lastTerrainVersion = -1;
    if (this.vfx) this.vfx.clear();
  }

  endPlay() {
    this.playing = false;
    this.cutStrength = 0;
    this._cutUniforms.uCutP.value.z = 0;
    if (this.vfx) this.vfx.clear();
    if (this.savedView) {
      this.pan = this.savedView.pan;
      this.zoom = this.savedView.zoom;
    }
    if (this.ortho) {
      this.camera = this.ortho;
      this.updateCamera();
    }
  }

  updatePlayCamera(player, dt, shakeOffset) {
    if (!player) return;
    const c = this.camConfig;
    const a = 1 - Math.exp(-8 * dt);
    const target = new THREE.Vector3(player.x, player.y, player.z);
    if (c.follow || c.preset === 'first' || c.preset === 'third' || c.preset === 'side') {
      this.followPoint.lerp(target, a);
    } else {
      this.followPoint.set(0, 0, 0);
    }
    if (!this.renderer) return;

    const sx = shakeOffset ? shakeOffset.x : 0;
    const sy = shakeOffset ? shakeOffset.y : 0;
    const sz = shakeOffset ? shakeOffset.z : 0;

    if (c.preset === 'first' || c.preset === 'third') {
      this.camera = this.perspective;
      const f = this.followPoint;
      const yaw = this.cameraYaw;
      const pitch = this.cameraPitch;
      let position;
      let look;
      if (c.preset === 'first') {
        position = new THREE.Vector3(f.x, f.y + c.height, f.z);
        look = position.clone().add(new THREE.Vector3(
          -Math.sin(yaw) * Math.cos(pitch),
          -Math.sin(pitch),
          -Math.cos(yaw) * Math.cos(pitch)
        ));
      } else {
        look = new THREE.Vector3(f.x, f.y + 0.9, f.z);
        position = new THREE.Vector3(
          f.x + Math.sin(yaw) * c.distance * Math.cos(pitch),
          Math.max(f.y + 0.25, f.y + c.height + Math.sin(pitch) * c.distance * 0.45),
          f.z + Math.cos(yaw) * c.distance * Math.cos(pitch)
        );
        const direction = position.clone().sub(look);
        const distance = direction.length();
        direction.normalize();
        for (let d = 0.5; d < distance; d += 0.2) {
          const point = look.clone().addScaledVector(direction, d);
          if (this.terrainIndex && this.terrainIndex.blocked(point.x, point.z, point.y, 0.15, 0.12)) {
            position = look.clone().addScaledVector(direction, Math.max(0.4, d - 0.3));
            break;
          }
        }
      }
      if (!this.cameraReady) {
        this.camera.position.copy(position);
        this.lookAtPoint = look.clone();
        this.cameraReady = true;
      } else {
        this.camera.position.lerp(position, a);
        this.lookAtPoint.lerp(look, a);
      }
      this.camera.position.x += sx;
      this.camera.position.y += sy;
      this.camera.position.z += sz;
      this.camera.lookAt(this.lookAtPoint.x + sx * 0.3, this.lookAtPoint.y + sy * 0.3, this.lookAtPoint.z + sz * 0.3);
    } else {
      this.camera = this.ortho;
      const ar = this.w / this.h;
      const h = c.distance * 0.95;
      Object.assign(this.ortho, { left: -h * ar, right: h * ar, top: h, bottom: -h });
      const f = this.followPoint;
      this.camera.position.set(
        f.x + Math.sin(0.62 + this.cameraYaw) * c.distance * 3 + sx,
        f.y + c.height + Math.sin(c.angle * Math.PI / 180) * c.distance * 3 + sy,
        f.z + Math.cos(0.62 + this.cameraYaw) * c.distance * 3 + sz
      );
      this.camera.lookAt(f.x + sx * 0.3, f.y + 0.3 + sy * 0.3, f.z + sz * 0.3);
      this.camera.updateProjectionMatrix();
    }
    this.camera.updateMatrixWorld();
  }

  updateCutaway(player, dt) {
    const active = Boolean(this.playing && player && this.camera && (this.camConfig.preset === 'third' || this.camConfig.preset === 'iso'));
    const target = active ? 0.95 : 0;
    const rate = 1 - Math.exp(-10 * dt);
    this.cutStrength += (target - this.cutStrength) * rate;
    if (this.cutStrength < 0.005) this.cutStrength = 0;

    const u = this._cutUniforms;
    u.uCutP.value.z = this.cutStrength;
    if (!active || this.cutStrength <= 0.005) return;

    const camPos = this.camera.position;
    const bx = player.x;
    const by = (player.y || 0) + 0.9 * (player.scale || 1);
    const bz = player.z;
    const abx = bx - camPos.x;
    const aby = by - camPos.y;
    const abz = bz - camPos.z;
    const dist2 = Math.max(0.01, abx * abx + aby * aby + abz * abz);
    const dist = Math.sqrt(dist2);

    u.uCutA.value.set(camPos.x, camPos.y, camPos.z, 1 / dist2);
    u.uCutAB.value.set(abx, aby, abz, dist);
    const rInner = 0.85;
    const rOuter = 1.65;
    u.uCutP.value.x = rInner * rInner;
    u.uCutP.value.y = 1 / Math.max(0.01, rOuter * rOuter - rInner * rInner);
  }

  disposeTree(root) {
    if (!root || typeof root.traverse !== 'function') return;
    const geometries = new Set();
    const materials = new Set();
    const textures = new Set();
    const instancedMeshes = new Set();
    const skeletons = new Set();
    const disposedSkeletons = new Set();
    const texKeys = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'aoMap', 'alphaMap', 'bumpMap'];
    root.traverse((o) => {
      o.userData.disposed = true;
      if (o.userData.creatureCtrl && o.userData.creatureCtrl.dispose) {
        if (o.userData.creatureCtrl.skeleton) disposedSkeletons.add(o.userData.creatureCtrl.skeleton);
        o.userData.creatureCtrl.dispose();
        o.userData.creatureCtrl = null;
      }
      if (o.userData.mixer && o.userData.mixer.stopAllAction) o.userData.mixer.stopAllAction();
      if (o.isInstancedMesh && typeof o.dispose === 'function') instancedMeshes.add(o);
      if (o.isSkinnedMesh && o.skeleton && typeof o.skeleton.dispose === 'function') skeletons.add(o.skeleton);
      if (o.geometry && !o.geometry.userData.sharedToyGeo) geometries.add(o.geometry);
      const mats = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
      for (let i = 0; i < mats.length; i++) {
        const m = mats[i];
        materials.add(m);
        for (let k = 0; k < texKeys.length; k++) {
          const tex = m[texKeys[k]];
          if (tex && (!tex.userData || !tex.userData.cachedModelTexture)) textures.add(tex);
        }
      }
    });
    skeletons.forEach((sk) => { if (!disposedSkeletons.has(sk)) sk.dispose(); });
    instancedMeshes.forEach((im) => im.dispose());
    geometries.forEach((g) => g.dispose());
    materials.forEach((m) => m.dispose());
    textures.forEach((t) => t.dispose());
  }

  setLang(lang) {
    this.lang = lang || 'en';
  }

  setWorldStyle(style = 'planetfolk', styleParams = null) {
    const def = VISUAL_STYLE_DEFS[style] || VISUAL_STYLE_DEFS.planetfolk;
    const sp = styleParams && typeof styleParams === 'object' ? styleParams : {};
    const numOpt = (v, fb) => (v === undefined || v === null || !Number.isFinite(Number(v)) ? fb : Number(v));
    this.style = VISUAL_STYLE_DEFS[style] ? style : 'planetfolk';
    this.styleParams = sp;

    const outline = clamp(numOpt(sp.outline, def.outline), 0, 1);
    const sat = clamp(numOpt(sp.sat, def.sat), 0, 2);
    const warmth = clamp(numOpt(sp.warmth, def.warmth), -1, 1);
    const pixelScale = Math.round(clamp(numOpt(sp.pixelScale, def.pixelScale), 1, 6));
    const contrast = clamp(numOpt(sp.contrast, def.contrast), 0.5, 2);
    const vignette = clamp(numOpt(sp.vignette, def.vignette), 0, 1);
    const glow = clamp(numOpt(sp.glow, def.glow), 0, 1);
    const posterize = Math.round(clamp(numOpt(sp.posterize, def.posterize), 0, 16));

    this._styleUniforms.uStyleMode.value = def.index;
    this._styleUniforms.uStyleP1.value.set(outline, sat, warmth, pixelScale);
    this._styleUniforms.uStyleP2.value.set(contrast, vignette, glow, posterize);

    if (this.sky && typeof this.sky.setStyle === 'function') {
      this.sky.setStyle(def.index, contrast, vignette, glow, posterize, sat, warmth);
    }
    if (this.renderer) {
      this.renderer.toneMappingExposure = def.exposure;
    }
    if (this.worldConfig) {
      this.worldConfig = Object.assign({}, this.worldConfig, { style: this.style, styleParams: sp });
    }
    const prevPx = this._pixelScale;
    this._pixelScale = pixelScale;
    if (prevPx !== pixelScale) {
      this.resize();
    }
  }

  setBackdrop(backdropAssetId = '', assets = this.assets) {
    this.worldConfig = Object.assign({}, this.worldConfig, { backdropAssetId: backdropAssetId || '' });
    const asset = this.worldConfig.backdropAssetId
      ? assets.find((a) => a.id === this.worldConfig.backdropAssetId && a.kind === 'image')
      : null;
    const src = (asset && asset.src) || '';
    if (this.renderer) {
      if (!src) {
        if (this.backdropTex) { this.backdropTex.dispose(); this.backdropTex = null; }
        this.backdropSrc = '';
        this.world.background = null;
        if (this.sky) this.sky.mesh.visible = true;
      } else if (src !== this.backdropSrc) {
        this.backdropSrc = src;
        const tex = new THREE.TextureLoader().load(src, () => {
          if (this.backdropSrc === src && this.world) this.world.background = tex;
        });
        tex.colorSpace = THREE.SRGBColorSpace;
        if (this.backdropTex) this.backdropTex.dispose();
        this.backdropTex = tex;
        this.world.background = tex;
        if (this.sky) this.sky.mesh.visible = false;
      } else if (this.sky) {
        this.sky.mesh.visible = !this.world.background;
      }
    } else if (src !== this.backdropSrc) {
      this.backdropSrc = src;
      if (src) {
        const im = new Image();
        im.src = src;
        this.backdropImage = im;
      } else {
        this.backdropImage = null;
      }
    }
  }

  setScene(s, assets = [], worldConfig = this.worldConfig) {
    this.scene = s;
    this.map = s.map || defaultMap(s.theme);
    this.assets = assets;
    this.palette = PALETTES[s.theme] || PALETTES.forest;
    if (this.host && this.host.dataset) this.host.dataset.theme = s.theme;

    for (let i = 0; i < assets.length; i++) {
      const a = assets[i];
      const sig = (a.src || '') + '|' + (a.thumb || '') + '|' + (a.voxel && a.voxel.cells ? a.voxel.cells : '');
      if (this.assetSources.get(a.id) !== sig) {
        const keys = Array.from(this.images.keys());
        for (let j = 0; j < keys.length; j++) {
          if (keys[j].endsWith('|' + a.id)) this.images.delete(keys[j]);
        }
        this.assetSources.set(a.id, sig);
      }
    }

    this.setBackdrop((worldConfig && worldConfig.backdropAssetId) || '', assets);
    this.setWorldStyle((worldConfig && worldConfig.style) || 'planetfolk', worldConfig && worldConfig.styleParams);
    this.setTerrain(s);
    if (!this.renderer) return;

    this.disposeTree(this.content);
    this.content.clear();
    this.meshes.clear();

    const onMaterial = (mat, isOccluder) => {
      patchSoulMaterial(mat, this._styleUniforms, this._cutUniforms, Boolean(isOccluder));
    };

    for (let i = 0; i < s.objects.length; i++) {
      const o = s.objects[i];
      const g = makeToyMesh(o, assets, { onMaterial });
      this.content.add(g);
      this.meshes.set(o.id, g);
    }

    this._applyAtmosphere(0);
    this.updateCamera();
  }

  _applyAtmosphere(t) {
    if (!this.renderer || !this.sky || !this.scene) return;
    const look = this.sky.apply(this.scene.theme, {
      time: t,
      weather: this.scene.weather || 'clear',
      timeOfDay: this.scene.timeOfDay,
    });
    if (this.sun && look) {
      this.sun.color.set(look.sunColor);
      this.sun.intensity = look.sunIntensity;
    }
    if (this.hemi && look) {
      this.hemi.color.set(look.hemiSky);
      this.hemi.groundColor.set(look.hemiGround);
      this.hemi.intensity = look.hemiIntensity;
    }
  }

  setTerrain(s, mapOverride) {
    this.scene = s;
    this.map = mapOverride || s.map || defaultMap(s.theme);
    this.terrainIndex = new TerrainIndex({ theme: s.theme, map: this.map });
    this.cacheTerrain2d();
    if (!this.renderer) return;

    this.disposeTree(this.terrainGroup);
    this.terrainGroup.clear();

    const m = this.map;
    const groups = new Map();
    const overrides = new Map();
    for (let i = 0; i < m.tiles.length; i++) {
      const t = m.tiles[i];
      overrides.set(t.x + ',' + t.z, t.tile);
    }

    const add = (tile, shape, cell) => {
      const key = tile + ':' + shape;
      if (!groups.has(key)) groups.set(key, { tile, shape, cells: [] });
      groups.get(key).cells.push(cell);
    };

    for (let x = -m.width / 2; x < m.width / 2; x++) {
      for (let z = -m.depth / 2; z < m.depth / 2; z++) {
        const tile = overrides.get(x + ',' + z);
        if (tile === 'void' || (!m.base && !tile)) continue;
        add(tile || m.tileset, 'floor', { x, y: -0.3, z, rot: 0 });
      }
    }
    for (let i = 0; i < m.blocks.length; i++) {
      const b = m.blocks[i];
      if (!b || b.broken) continue;
      add(b.tile, b.shape || 'cube', b);
    }

    const textures = new Map();
    const baseOptsMap = new Map();
    const floorMaterials = new Map();
    const wallMaterials = new Map();
    const matrix = new THREE.Matrix4();
    const rotY = new THREE.Matrix4();

    groups.forEach(({ tile, shape, cells }) => {
      if (!textures.has(tile)) {
        let tc = this.tiles.get(tile);
        if (!tc) {
          tc = makeTileCanvasSafe(tile);
          if (tc) this.tiles.set(tile, tc);
        }
        let texture = tc ? this._tileTexCache.get(tile) : null;
        if (texture && texture.image !== tc) {
          texture.dispose();
          this._tileTexCache.delete(tile);
          texture = null;
        }
        if (!texture) {
          texture = new THREE.CanvasTexture(tc || this.tiles.get('grass'));
          texture.colorSpace = THREE.SRGBColorSpace;
          texture.magFilter = THREE.NearestFilter;
          texture.userData.cachedModelTexture = true;
          if (tc) this._tileTexCache.set(tile, texture);
        }
        textures.set(tile, texture);
        const isGlow = tile === 'lava' || tile === 'bounce';
        const baseOpts = {
          map: texture,
          roughness: tile === 'ice' ? 0.28 : tile === 'water' ? 0.25 : 0.85,
          transparent: tile === 'water',
          opacity: tile === 'water' ? 0.82 : 1,
        };
        if (isGlow) {
          baseOpts.emissive = tile === 'lava' ? '#ff6a22' : '#d4429e';
          baseOpts.emissiveIntensity = 0.28;
        }
        baseOptsMap.set(tile, baseOpts);
      }

      const spec = ALL_SHAPES[shape] || ALL_SHAPES.cube;
      const height = shape === 'floor' ? 0.3 : (spec.height || spec.h || 1);
      let geo = this._terrainGeoCache.get(shape);
      if (!geo) {
        geo = buildTerrainGeometry(shape);
        if (geo) {
          geo.userData.sharedToyGeo = true;
          this._terrainGeoCache.set(shape, geo);
        }
      }
      let material;
      if (shape === 'floor') {
        material = floorMaterials.get(tile);
        if (!material) {
          material = new THREE.MeshStandardMaterial(baseOptsMap.get(tile));
          patchSoulMaterial(material, this._styleUniforms, this._cutUniforms, false);
          floorMaterials.set(tile, material);
        }
      } else {
        material = wallMaterials.get(tile);
        if (!material) {
          material = new THREE.MeshStandardMaterial(baseOptsMap.get(tile));
          patchSoulMaterial(material, this._styleUniforms, this._cutUniforms, true);
          wallMaterials.set(tile, material);
        }
      }
      const batch = new THREE.InstancedMesh(geo, material, cells.length);

      for (let i = 0; i < cells.length; i++) {
        const b = cells[i];
        const r = ((Number(b.rot) || Number(b.dir) || 0) & 3) * (Math.PI * 0.5);
        matrix.makeTranslation(b.x + 0.5, b.y + height * 0.5, b.z + 0.5);
        if (r) {
          rotY.makeRotationY(-r);
          matrix.multiply(rotY);
        }
        batch.setMatrixAt(i, matrix);
      }
      batch.castShadow = shape !== 'floor' && !this._isXbox;
      batch.receiveShadow = true;
      batch.userData.terrain = true;
      batch.userData.shape = shape;
      batch.userData.cells = cells;
      batch.computeBoundingSphere();
      this.terrainGroup.add(batch);
    });

    if (m.decorated && m.base && s.theme === 'race') {
      const roadMat = new THREE.MeshStandardMaterial({ color: '#344653', roughness: 0.78, side: THREE.DoubleSide });
      patchSoulMaterial(roadMat, this._styleUniforms, this._cutUniforms, false);
      const road = new THREE.Mesh(
        new THREE.RingGeometry(2.9, 5.1, 4, 1, Math.PI / 4),
        roadMat
      );
      road.rotation.x = -Math.PI / 2;
      road.position.y = 0.018;
      road.scale.set(1.35, 0.9, 1);
      this.terrainGroup.add(road);
    }

    if (this.grid) {
      this.world.remove(this.grid);
      this.disposeTree(this.grid);
    }
    const gridSpan = Math.max(m.width, m.depth);
    this.grid = new THREE.GridHelper(gridSpan, gridSpan, '#86dfde', '#87bcc0');
    this.grid.position.y = 0.025;
    this.grid.material.transparent = true;
    this.grid.material.opacity = 0.15;
    this.world.add(this.grid);

    const extent = gridSpan * 0.65;
    Object.assign(this.sun.shadow.camera, { left: -extent, right: extent, top: extent, bottom: -extent });
    this.sun.shadow.camera.updateProjectionMatrix();
    this.updateCamera();
  }

  cacheTerrain2d() {
    if (this.renderer || !this.scene || typeof document === 'undefined') return;
    const m = this.map;
    const c = document.createElement('canvas');
    const cell = 32;
    c.width = m.width * cell;
    c.height = (this.side ? 20 : m.depth) * cell;
    const ctx = c.getContext('2d');
    const overrides = new Map();
    for (let i = 0; i < m.tiles.length; i++) {
      const t = m.tiles[i];
      overrides.set(t.x + ',' + t.z, t.tile);
    }
    const getTile = (name) => {
      let tc = this.tiles.get(name);
      if (!tc) {
        tc = makeTileCanvasSafe(name);
        if (tc) this.tiles.set(name, tc);
      }
      return tc || this.tiles.get('grass');
    };

    if (this.side) {
      for (let x = -m.width / 2; x < m.width / 2; x++) {
        const tile = overrides.get(x + ',0');
        if (tile === 'void' || (!m.base && !tile)) continue;
        ctx.fillStyle = (this.palette && this.palette.side) || '#24564d';
        ctx.fillRect((x + m.width / 2) * cell, 16 * cell, cell, 4 * cell);
        ctx.drawImage(getTile(tile || m.tileset), (x + m.width / 2) * cell, 16 * cell, cell, cell);
      }
      const sorted = m.blocks.slice().sort((a, b) => b.z - a.z);
      for (let i = 0; i < sorted.length; i++) {
        const b = sorted[i];
        if (b.broken) continue;
        const spec = ALL_SHAPES[b.shape] || ALL_SHAPES.cube;
        const h = spec.height || spec.h || 1;
        ctx.drawImage(getTile(b.tile), (b.x + m.width / 2) * cell, (16 - b.y - h) * cell, cell, h * cell);
      }
    } else {
      for (let x = -m.width / 2; x < m.width / 2; x++) {
        for (let z = -m.depth / 2; z < m.depth / 2; z++) {
          const t = overrides.get(x + ',' + z);
          if (t === 'void' || (!m.base && !t)) continue;
          ctx.drawImage(getTile(t || m.tileset), (x + m.width / 2) * cell, (z + m.depth / 2) * cell, cell, cell);
        }
      }
      const sorted = m.blocks.slice().sort((a, b) => a.y - b.y);
      for (let i = 0; i < sorted.length; i++) {
        const b = sorted[i];
        if (b.broken) continue;
        const x = (b.x + m.width / 2) * cell;
        const y = (b.z + m.depth / 2) * cell;
        ctx.drawImage(getTile(b.tile), x, y, cell, cell);
        ctx.fillStyle = 'rgba(0,0,0,0.28)';
        ctx.fillRect(x, y + cell - 3, cell, 3);
        ctx.strokeStyle = 'rgba(212,246,255,0.34)';
        ctx.strokeRect(x + 1, y + 1, cell - 2, cell - 2);
      }
    }
    this.terrainCanvas = c;
  }

  rayAt(clientX, clientY) {
    const r = this.canvas.getBoundingClientRect();
    this.v.set(((clientX - r.left) / this.w) * 2 - 1, -((clientY - r.top) / this.h) * 2 + 1);
    this.camera.updateMatrixWorld();
    this.world.updateMatrixWorld(true);
    this.ray.setFromCamera(this.v, this.camera);
  }

  screenToWorld(clientX, clientY, height = 0) {
    const r = this.canvas.getBoundingClientRect();
    const x = clientX - r.left;
    const y = clientY - r.top;
    const b = bounds(this.scene || { map: this.map }, 0.1);
    if (this.renderer) {
      this.rayAt(clientX, clientY);
      const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -height);
      const pt = new THREE.Vector3();
      if (!this.ray.ray.intersectPlane(plane, pt)) return { x: 0, y: height, z: 0 };
      return { x: clamp(pt.x, b.minX, b.maxX), y: height, z: clamp(pt.z, b.minZ, b.maxZ) };
    }
    const k = this.scale2d();
    const center = this.center2d();
    return this.side
      ? { x: clamp((x - this.w / 2) / k + center.x, b.minX, b.maxX), y: clamp(center.y - (y - this.h / 2) / k, 0, 20), z: 0.5 }
      : { x: clamp((x - this.w / 2) / k + center.x, b.minX, b.maxX), y: height, z: clamp((y - this.h / 2) / k + center.z + height, b.minZ, b.maxZ) };
  }

  placementPoint(x, y) {
    if (!this.renderer) return this.screenToWorld(x, y);
    this.rayAt(x, y);
    const hit = this.ray.intersectObjects(this.terrainGroup.children, true).find((h) => h.object.userData.terrain);
    if (hit && hit.face && hit.face.normal.y > 0.5) {
      return { x: hit.point.x, y: Math.max(0, hit.point.y), z: hit.point.z };
    }
    return this.screenToWorld(x, y);
  }

  terrainCell(x, y, brush) {
    if (!this.renderer) {
      const p = this.screenToWorld(x, y);
      return { x: Math.floor(p.x), y: this.side ? Math.floor(p.y) : (brush.layer || 0), z: this.side ? 0 : Math.floor(p.z) };
    }
    this.rayAt(x, y);
    if (brush.tool !== 'floor' && brush.layer === 0) {
      const hit = this.ray.intersectObjects(this.terrainGroup.children, true).find((h) => h.object.userData.terrain);
      if (hit && hit.face) {
        const point = hit.point.clone().addScaledVector(hit.face.normal, brush.erase ? -0.015 : 0.015);
        return { x: Math.floor(point.x), y: Math.max(0, Math.floor(point.y)), z: Math.floor(point.z) };
      }
    }
    const p = this.screenToWorld(x, y, brush.tool === 'floor' ? 0 : (brush.layer || 0));
    return { x: Math.floor(p.x), y: brush.layer || 0, z: Math.floor(p.z) };
  }

  hit(clientX, clientY, objects) {
    if (this.renderer) {
      this.rayAt(clientX, clientY);
      const valid = new Set(objects.filter((o) => o.visible !== false && !o.removed).map((o) => o.id));
      const targets = [];
      this.meshes.forEach((g, id) => { if (valid.has(id)) targets.push(g); });
      const hits = this.ray.intersectObjects(targets, true);
      return (hits[0] && hits[0].object && hits[0].object.userData.objectId) || null;
    }
    const r = this.canvas.getBoundingClientRect();
    const k = this.scale2d();
    const center = this.center2d();
    const px = clientX - r.left;
    const py = clientY - r.top;
    const sorted = objects.slice().sort((a, b) => (this.side ? a.z - b.z : b.z - a.z));
    const found = sorted.find((o) => {
      if (o.visible === false || o.removed) return false;
      const sx = this.w / 2 + (o.x - center.x) * k;
      const sy = this.h / 2 + (this.side ? center.y - o.y - 0.8 * o.scale : o.z - center.z - o.y) * k;
      const size = k * 1.8 * o.scale;
      const im = this.getImage(o);
      const asset = o.assetId ? this.assets.find((a) => a.id === o.assetId) : null;
      const frames = (asset && asset.frames) || 1;
      const ratio = o.kind === 'image' && im && im.naturalHeight
        ? ((im.naturalWidth / frames) / im.naturalHeight)
        : 1;
      return Math.abs(px - sx) < size * ratio * 0.5 && Math.abs(py - sy) < size * 0.5;
    });
    return (found && found.id) || null;
  }

  scale2d() {
    if (this.playing && (this.camConfig.follow || this.side)) return Math.min(this.w / 20, this.h / 13);
    return Math.min(this.w / (this.map.width + 2), this.h / (this.side ? 13 : this.map.depth + 2)) * this.zoom;
  }

  center2d() {
    if (this.playing && (this.camConfig.follow || this.side)) {
      return { x: this.followPoint.x, y: this.followPoint.y + 3, z: this.followPoint.z };
    }
    return { x: this.pan.x, y: (this.sideCenter || 4) + this.pan.y, z: this.pan.z };
  }

  getImage(o) {
    const key = o.kind + '|' + (o.color || '') + '|' + (o.assetId || '');
    if (!this.images.has(key)) {
      const asset = o.assetId ? this.assets.find((a) => a.id === o.assetId) : null;
      const artCanvasKey = 'artCanvas';
      const artCanvasFn = artMod[artCanvasKey];
      if (o.kind === 'image' && asset && asset.src) {
        const im = new Image();
        im.src = asset.src;
        this.images.set(key, im);
      } else if ((o.kind === 'model' || o.kind === 'voxel') && asset && asset.thumb) {
        const im = new Image();
        im.src = asset.thumb;
        this.images.set(key, im);
      } else if (o.kind === 'voxel' && asset && asset.voxel) {
        const vc = renderVoxel2dThumb(asset.voxel, 96);
        if (vc) {
          this.images.set(key, vc);
        } else if (typeof artCanvasFn === 'function') {
          this.images.set(key, artCanvasFn(o.kind, o.color, 80));
        }
      } else if (typeof artCanvasFn === 'function') {
        // Synchronous Canvas2D sprite (zero data:image/svg+xml, zero frame-0 flicker!)
        this.images.set(key, artCanvasFn(o.kind, o.color, 80));
      } else {
        const im = new Image();
        if (typeof artMod.art === 'function') {
          im.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(artMod.art(o.kind, o.color));
        }
        this.images.set(key, im);
      }
    }
    return this.images.get(key);
  }

  showSelection(o, x, y) {
    this.selectionLabel.hidden = !o || this.playing;
    if (!o || this.playing) return;
    const lang = this.lang || (typeof document !== 'undefined' && document.documentElement && document.documentElement.lang) || 'en';
    this.selectionLabel.textContent = o.name + (o.visible === false ? renderTranslate(lang, 'hud.hidden') : '');
    this.selectionLabel.style.left = clamp(x, 45, this.w - 45) + 'px';
    this.selectionLabel.style.top = clamp(y, 26, this.h - 30) + 'px';
    this.canvas.dataset.selectedId = o.id;
  }

  projectToScreen(x, y, z) {
    if (this.renderer && this.camera) {
      const p = new THREE.Vector3(x, y, z).project(this.camera);
      if (p.z > 1) return null;
      return { x: (p.x + 1) * this.w * 0.5, y: (1 - p.y) * this.h * 0.5 };
    }
    const k = this.scale2d();
    const center = this.center2d();
    return {
      x: this.w * 0.5 + (x - center.x) * k,
      y: this.h * 0.5 + (this.side ? center.y - y : z - y - center.z) * k,
    };
  }

  /**
   * Synchronous frame capture for RedNote 1080x1440 Share Cards & screenshots.
   * Forces an immediate render right before drawImage() so WebGL never returns a cleared black frame.
   */
  captureFrame(width, height) {
    const prevSelVis = this.selection ? this.selection.visible : false;
    const prevBrushVis = this.brushPreview ? this.brushPreview.visible : false;
    const prevPathVis = this.pathGroup ? this.pathGroup.visible : true;
    const prevGridVis = this.grid ? this.grid.visible : false;
    const prevShowGrid = this.showGrid;
    const prevSelected = this.selected;
    const prevBrushCell = this.brushCell;
    const prevPath = this.path;
    const prevLabelHidden = this.selectionLabel ? this.selectionLabel.hidden : true;
    const prevDatasetSel = (this.canvas && this.canvas.dataset) ? this.canvas.dataset.selectedId : undefined;
    try {
      if (this.selection) this.selection.visible = false;
      if (this.brushPreview) this.brushPreview.visible = false;
      if (this.pathGroup) this.pathGroup.visible = false;
      if (this.grid) this.grid.visible = false;
      this.showGrid = false;
      this.selected = null;
      this.brushCell = null;
      this.path = [];
      if (this.scene && !this.contextLost) {
        if (this.renderer && this.world && this.camera) {
          this.renderer.render(this.world, this.camera);
        } else if (this.ctx) {
          this.draw(this._lastObjects || this.scene.objects || [], this.lastDrawTime || 0, this._lastSim);
        }
      }
      const out = document.createElement('canvas');
      out.width = Math.max(1, Math.round(width || this.canvas.width || this.w || 640));
      out.height = Math.max(1, Math.round(height || this.canvas.height || this.h || 480));
      const ctx = out.getContext('2d');
      if (ctx && this.canvas && this.canvas.width > 0 && this.canvas.height > 0) {
        ctx.imageSmoothingEnabled = !(this._pixelScale > 1);
        ctx.drawImage(this.canvas, 0, 0, out.width, out.height);
      }
      return out;
    } finally {
      if (this.selection) this.selection.visible = prevSelVis;
      if (this.brushPreview) this.brushPreview.visible = prevBrushVis;
      if (this.pathGroup) this.pathGroup.visible = prevPathVis;
      if (this.grid) this.grid.visible = prevGridVis;
      this.showGrid = prevShowGrid;
      this.selected = prevSelected;
      this.brushCell = prevBrushCell;
      this.path = prevPath;
      if (this.selectionLabel) this.selectionLabel.hidden = prevLabelHidden;
      if (this.canvas && this.canvas.dataset) {
        if (prevDatasetSel !== undefined) this.canvas.dataset.selectedId = prevDatasetSel;
        else delete this.canvas.dataset.selectedId;
      }
      try {
        if (this.scene && !this.contextLost) {
          if (this.renderer && this.world && this.camera) {
            this.renderer.render(this.world, this.camera);
          } else if (this.ctx) {
            this.draw(this._lastObjects || this.scene.objects || [], this.lastDrawTime || 0, this._lastSim);
          }
        }
      } catch (e) { /* keep capture return intact */ }
    }
  }

  draw(objects, t = 0, simulation = null) {
    if (!this.scene) return;
    this._lastObjects = objects;
    this._lastSim = simulation;

    const dt = Math.min(0.05, Math.max(0.001, t - (this.lastDrawTime || t)));
    this.lastDrawTime = t;

    // Incremental terrain rebuild when Simulation signals breakable/door terrain mutation
    if (simulation && typeof simulation.terrainVersion === 'number' && simulation.terrainVersion !== this._lastTerrainVersion) {
      this._lastTerrainVersion = simulation.terrainVersion;
      if (simulation.terrain && simulation.terrain.map) {
        this.setTerrain(this.scene, simulation.terrain.map);
      }
    }

    // Weather emission & per-object continuous VFX emitters
    if (this.vfx) {
      if (this.scene.weather && this.scene.weather !== 'clear') {
        const center = (simulation && simulation.player) || this.pan;
        this.vfx.updateWeather(dt, this.scene.weather, center, Math.max(8, this.map.width * 0.55));
      }
      this.vfx.stepObjectEmitters(dt, objects, this.assets);
    }

    // Sync legacy simulation particles & bullets into VFX pool
    if (this.vfx && simulation && ((simulation.particles && simulation.particles.length) || (simulation.bullets && simulation.bullets.length))) {
      this.vfx.syncSimItems(simulation.particles, simulation.bullets);
    }

    const shakeOffset = this.vfx ? this.vfx.update(dt) : { x: 0, y: 0, z: 0 };

    if (simulation) {
      this.updatePlayCamera(simulation.player, dt, shakeOffset);
    }

    const selected = objects.find((o) => o.id === this.selected);
    if (!selected) {
      delete this.canvas.dataset.selectedId;
      this.selectionLabel.hidden = true;
    }

    if (this.renderer) {
      if (this.contextLost) return;

      // Sync newly spawned dynamic runtime objects (e.g. from Logic VM `spawn` or `spawner`!)
      const onMaterial = (mat, isOccluder) => {
        patchSoulMaterial(mat, this._styleUniforms, this._cutUniforms, Boolean(isOccluder));
      };

      const xboxShadows = this._isXbox && objects.length > 0 ? [] : null;

      for (let i = 0; i < objects.length; i++) {
        const o = objects[i];
        let g = this.meshes.get(o.id);
        // Rebuild dynamically spawned objects, fruit whose mergeTier upgraded, or creatures whose assetId changed
        if (
          !g ||
          (o.kind === 'fruit' && Number.isFinite(o.mergeTier) && g.userData.fruitTier !== o.mergeTier) ||
          (o.kind === 'creature' && (g.userData.creatureAssetId || '') !== (o.assetId || ''))
        ) {
          if (g) {
            this.content.remove(g);
            this.disposeTree(g);
          }
          g = makeToyMesh(o, this.assets, { onMaterial });
          this.content.add(g);
          this.meshes.set(o.id, g);
        }

        const isVisible = o.visible !== false && !o.removed && !(simulation && simulation.player === o && this.camConfig.preset === 'first');
        g.visible = isVisible;
        if (!isVisible) continue;

        g.position.set(o.x, o.y || 0, o.z);
        let sx = o.scale;
        let sy = o.scale;
        let sz = o.scale;

        if (o.kind === 'crystal' && !simulation) {
          g.position.y += Math.sin(t * 1.6 + o.x) * 0.12;
          g.rotation.y = (o.angle !== undefined ? o.angle : (o.rotation || 0)) + t * 0.4;
        } else {
          g.rotation.y = o.angle !== undefined ? o.angle : (o.rotation || 0);
        }

        // Procedural squash & stretch for slimes and active animStates
        if (o.kind === 'slime') {
          sy = o.scale * (1 + Math.sin(t * 3 + o.x) * 0.05);
        } else if (o.animState === 'jump' || o.animState === 'dash') {
          sy = o.scale * 1.12;
          sx = sz = o.scale * 0.92;
        } else if (o.animState === 'run') {
          sy = o.scale * (1 + Math.abs(Math.sin(t * 12)) * 0.06);
        } else if (o.animState === 'hurt' || (o.hitFlash && o.hitFlash > 0)) {
          sx = sz = o.scale * 1.1;
          sy = o.scale * 0.88;
        }
        g.scale.set(sx, sy, sz);

        // Animated sprite strip UV advance
        if (g.userData.spriteAnim) {
          const sa = g.userData.spriteAnim;
          const frame = Math.floor(t * sa.fps) % sa.frames;
          sa.tex.offset.x = frame / sa.frames;
        }

        if (g.userData.mixer) g.userData.mixer.update(dt);
        if (g.userData.creatureCtrl && g.userData.creatureCtrl.update) g.userData.creatureCtrl.update(dt, t, o);

        if (o.kind === 'image') {
          for (let j = 0; j < g.children.length; j++) {
            const s = g.children[j];
            if (s.userData.upright) {
              s.rotation.y = Math.atan2(this.camera.position.x - o.x, this.camera.position.z - o.z) - g.rotation.y;
            }
          }
        }

        if (xboxShadows && xboxShadows.length < 128) {
          xboxShadows.push({ x: o.x, y: 0.01, z: o.z, radius: 0.55 * o.scale, alpha: 0.3 });
        }
      }

      if (this._isXbox && this.vfx) {
        this.vfx.setShadows(xboxShadows || []);
      }

      this.updateCutaway(simulation && simulation.player, dt);
      this._applyAtmosphere(t);
      if (this.sky) {
        this.sky.mesh.visible = !this.world.background;
        if (this.sky.mesh.visible) this.sky.setCamera(this.camera, this.w / Math.max(1, this.h));
      }

      this.world.updateMatrixWorld(true);
      this.selection.visible = Boolean(selected && !simulation);
      this.selectionLabel.hidden = Boolean(simulation || !selected);
      if (selected && !simulation) {
        const g = this.meshes.get(selected.id);
        if (g) {
          this.selectionBox.setFromObject(g).expandByScalar(0.07);
          const p = new THREE.Vector3();
          this.selectionBox.getCenter(p);
          p.y = this.selectionBox.max.y + 0.2;
          p.project(this.camera);
          this.showSelection(selected, ((p.x + 1) * this.w) / 2, ((1 - p.y) * this.h) / 2);
        }
      }

      if (this.brushCell && !simulation) {
        const p = this.brushCell;
        this.brushPreview.visible = true;
        this.brushPreview.box.min.set(p.x, p.y, p.z);
        this.brushPreview.box.max.set(p.x + 1, p.y + (this.brushHeight || 1), p.z + 1);
      } else {
        this.brushPreview.visible = false;
      }

      if (this.grid) this.grid.visible = Boolean(this.showGrid && !simulation);
      this.drawPath3d();
      this.renderer.render(this.world, this.camera);
    } else {
      this.draw2d(objects, t, simulation, selected, shakeOffset);
    }
  }

  drawPath3d() {
    const str = JSON.stringify(this.path);
    if (str === this.lastPath) return;
    this.lastPath = str;
    if (this.pathGroup) {
      this.disposeTree(this.pathGroup);
      this.world.remove(this.pathGroup);
    }
    this.pathGroup = new THREE.Group();
    this.world.add(this.pathGroup);
    if (!this.path.length) return;
    const pts = this.path.map((p) => new THREE.Vector3(p.x, (p.y || 0) + 0.12, p.z));
    if (pts.length > 1) pts.push(pts[0].clone());
    const line = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(pts),
      new THREE.LineDashedMaterial({ color: '#8beaff', dashSize: 0.2, gapSize: 0.13, depthTest: false })
    );
    line.computeLineDistances();
    this.pathGroup.add(line);
    const dotGeo = new THREE.SphereGeometry(0.1, 8, 6);
    const dotMat = new THREE.MeshBasicMaterial({ color: '#abf5ff' });
    for (let i = 0; i < this.path.length; i++) {
      const p = this.path[i];
      const dot = new THREE.Mesh(dotGeo, dotMat);
      dot.position.set(p.x, (p.y || 0) + 0.12, p.z);
      this.pathGroup.add(dot);
    }
  }

  draw2d(objects, t, sim, selected, shakeOffset) {
    const c = this.ctx;
    if (!c) return;
    const k = this.scale2d();
    const m = this.map;
    const center = this.center2d();
    c.clearRect(0, 0, this.w, this.h);

    if (this.backdropImage && this.backdropImage.complete && this.backdropImage.naturalWidth) {
      const iw = this.backdropImage.naturalWidth;
      const ih = this.backdropImage.naturalHeight;
      const sc = Math.max(this.w / iw, this.h / ih);
      c.drawImage(this.backdropImage, (this.w - iw * sc) / 2, (this.h - ih * sc) / 2, iw * sc, ih * sc);
    } else {
      drawSky2D(c, this.w, this.h, this.scene.theme, { time: t, weather: this.scene.weather || 'clear', style: this.style });
    }

    const sxOff = (shakeOffset ? shakeOffset.x : 0) * k * 0.4;
    const syOff = (shakeOffset ? shakeOffset.y : 0) * k * 0.4;

    c.save();
    c.translate(this.w / 2 - center.x * k + sxOff, this.h / 2 + (this.side ? center.y * k : -center.z * k) + syOff);
    c.imageSmoothingEnabled = false;

    if (this.terrainCanvas) {
      c.drawImage(this.terrainCanvas, (-m.width / 2) * k, (this.side ? -16 : -m.depth / 2) * k, m.width * k, (this.side ? 20 : m.depth) * k);
    }

    if (m.decorated && this.scene.theme === 'race' && !this.side) {
      c.strokeStyle = '#344453';
      c.lineWidth = k * 2.2;
      c.strokeRect(-k * 4.6, -k * 2.8, k * 9.2, k * 5.6);
      c.strokeStyle = '#d3dbb9';
      c.lineWidth = 1;
      c.setLineDash([10, 10]);
      c.strokeRect(-k * 4.6, -k * 2.8, k * 9.2, k * 5.6);
      c.setLineDash([]);
    }

    if (this.showGrid && !sim) {
      c.strokeStyle = 'rgba(155,199,187,0.2)';
      c.lineWidth = 1;
      for (let x = -m.width / 2; x <= m.width / 2; x++) {
        c.beginPath();
        c.moveTo(x * k, (this.side ? -16 : -m.depth / 2) * k);
        c.lineTo(x * k, (this.side ? 0 : m.depth / 2) * k);
        c.stroke();
      }
      for (let y = this.side ? -16 : -m.depth / 2; y <= (this.side ? 0 : m.depth / 2); y++) {
        c.beginPath();
        c.moveTo((-m.width / 2) * k, y * k);
        c.lineTo((m.width / 2) * k, y * k);
        c.stroke();
      }
    }

    if (this.path.length && !sim) {
      c.strokeStyle = '#85ecff';
      c.lineWidth = 2;
      c.setLineDash([5, 5]);
      c.beginPath();
      for (let i = 0; i < this.path.length; i++) {
        const p = this.path[i];
        const px = p.x * k;
        const py = (this.side ? -(p.y || 0) : p.z) * k;
        if (i) c.lineTo(px, py);
        else c.moveTo(px, py);
      }
      c.closePath();
      c.stroke();
      c.setLineDash([]);
    }

    const sorted = objects.slice().sort((a, b) => (this.side ? b.z - a.z : a.z - b.z));
    for (let i = 0; i < sorted.length; i++) {
      const o = sorted[i];
      if (o.removed || o.visible === false) continue;
      const size = k * 1.8 * o.scale;
      if (o.kind === 'creature') {
        const creatureAsset = o.assetId ? this.assets.find((a) => a.id === o.assetId && a.kind === 'creature') : null;
        drawCreature2d(c, o, creatureAsset, t, o.x * k, (this.side ? -o.y - 0.8 * o.scale : o.z - o.y) * k, size);
        continue;
      }
      const im = this.getImage(o);
      const asset = o.kind === 'image' && o.assetId ? this.assets.find((a) => a.id === o.assetId) : null;
      const frames = clamp(Math.round(Number(asset && asset.frames) || 1), 1, 8);
      const fps = clamp(Number(asset && asset.fps) || 6, 1, 24);
      const isCanvas = im && typeof im.getContext === 'function';
      const ready = isCanvas || (im && im.complete && im.naturalWidth > 0);
      const imgW = isCanvas ? im.width : (im ? im.naturalWidth : 1);
      const imgH = isCanvas ? im.height : (im ? im.naturalHeight : 1);
      const frameW = imgW / frames;
      const ratio = o.kind === 'image' && imgH ? frameW / imgH : 1;

      c.save();
      c.translate(o.x * k, (this.side ? -o.y - 0.8 * o.scale : o.z - o.y) * k);
      if (o.kind === 'car' || o.kind === 'ship') {
        c.rotate(-(o.angle !== undefined ? o.angle : (o.rotation || 0)) + Math.PI);
      }
      if (ready) {
        if (frames > 1) {
          const fi = Math.floor(t * fps) % frames;
          c.drawImage(im, fi * frameW, 0, frameW, imgH, (-size * ratio) / 2, -size / 2, size * ratio, size);
        } else {
          c.drawImage(im, (-size * ratio) / 2, -size / 2, size * ratio, size);
        }
      }
      c.restore();
    }

    if (selected && !sim) {
      const size = k * 1.8 * selected.scale;
      const im = this.getImage(selected);
      const asset = selected.kind === 'image' && selected.assetId ? this.assets.find((a) => a.id === selected.assetId) : null;
      const frames = (asset && asset.frames) || 1;
      const ratio = selected.kind === 'image' && im && im.naturalHeight ? ((im.naturalWidth / frames) / im.naturalHeight) : 1;
      const x = selected.x * k;
      const y = (this.side ? -selected.y - 0.8 * selected.scale : selected.z - selected.y) * k;
      c.strokeStyle = '#8decff';
      c.lineWidth = 2;
      c.setLineDash([5, 3]);
      c.strokeRect(x - size * ratio * 0.55, y - size * 0.55, size * ratio * 1.1, size * 1.1);
      c.setLineDash([]);
      const corners = [[-1, -1], [-1, 1], [1, -1], [1, 1]];
      for (let i = 0; i < 4; i++) {
        const dx = corners[i][0];
        const dy = corners[i][1];
        c.fillStyle = '#c7f7ff';
        c.fillRect(x + dx * size * ratio * 0.55 - 3, y + dy * size * 0.55 - 3, 6, 6);
      }
      this.showSelection(
        selected,
        this.w / 2 + (selected.x - center.x) * k,
        this.h / 2 + (this.side ? center.y - selected.y - 0.8 * selected.scale : selected.z - selected.y - center.z) * k - size * 0.6
      );
    }

    if (this.brushCell && !sim) {
      const p = this.brushCell;
      c.strokeStyle = '#a4f3c4';
      c.lineWidth = 2;
      c.strokeRect(p.x * k, (this.side ? -p.y - 1 : p.z) * k, k, this.side ? k * (this.brushHeight || 1) : k);
    }

    if (this.vfx) this.vfx.draw2d(c, k, this.side);

    const simParts = (sim && sim.particles) || [];
    for (let i = 0; i < simParts.length; i++) {
      const p = simParts[i];
      c.globalAlpha = Math.min(1, p.life);
      c.fillStyle = p.color;
      c.fillRect(p.x * k, (this.side ? -p.y : p.z - p.y) * k, 4, 4);
    }
    c.globalAlpha = 1;
    const simBullets = (sim && sim.bullets) || [];
    for (let i = 0; i < simBullets.length; i++) {
      const b = simBullets[i];
      c.fillStyle = b.from === 'enemy' ? '#ff768e' : '#e3ffbc';
      c.fillRect(b.x * k - 2, (this.side ? -b.y : b.z - b.y) * k - 5, 5, 10);
    }
    c.restore();
    this._apply2dStyleOverlay(c);
  }

  _apply2dStyleOverlay(c) {
    const st = this.style;
    if (!st || st === 'planetfolk' || !c) return;
    c.save();
    if (st === 'gameboy') {
      c.globalCompositeOperation = 'color';
      c.fillStyle = '#8bac0f';
      c.fillRect(0, 0, this.w, this.h);
      c.globalCompositeOperation = 'multiply';
      c.fillStyle = 'rgba(155,188,15,0.28)';
      c.fillRect(0, 0, this.w, this.h);
    } else if (st === 'noir') {
      c.globalCompositeOperation = 'saturation';
      c.fillStyle = '#000000';
      c.fillRect(0, 0, this.w, this.h);
      c.globalCompositeOperation = 'multiply';
      c.fillStyle = 'rgba(185,192,204,0.22)';
      c.fillRect(0, 0, this.w, this.h);
    } else if (st === 'neon') {
      c.globalCompositeOperation = 'screen';
      const g = c.createLinearGradient(0, 0, this.w, this.h);
      g.addColorStop(0, 'rgba(30,220,255,0.16)');
      g.addColorStop(1, 'rgba(255,40,180,0.18)');
      c.fillStyle = g;
      c.fillRect(0, 0, this.w, this.h);
      c.globalCompositeOperation = 'source-over';
      c.fillStyle = 'rgba(0,0,0,0.08)';
      for (let y = 0; y < this.h; y += 4) c.fillRect(0, y, this.w, 1);
    } else if (st === 'watercolor') {
      c.globalCompositeOperation = 'screen';
      c.fillStyle = 'rgba(255,244,226,0.16)';
      c.fillRect(0, 0, this.w, this.h);
    } else if (st === 'dreamy') {
      c.globalCompositeOperation = 'screen';
      c.fillStyle = 'rgba(255,212,240,0.22)';
      c.fillRect(0, 0, this.w, this.h);
    } else if (st === 'anime') {
      c.globalCompositeOperation = 'overlay';
      c.fillStyle = 'rgba(255,248,236,0.12)';
      c.fillRect(0, 0, this.w, this.h);
    }
    const def = VISUAL_STYLE_DEFS[st];
    const vig = (this.styleParams && this.styleParams.vignette !== undefined) ? Number(this.styleParams.vignette) : (def ? def.vignette : 0);
    if (vig > 0.02) {
      c.globalCompositeOperation = 'source-over';
      const rg = c.createRadialGradient(this.w * 0.5, this.h * 0.5, Math.min(this.w, this.h) * 0.3, this.w * 0.5, this.h * 0.5, Math.max(this.w, this.h) * 0.72);
      rg.addColorStop(0, 'rgba(0,0,0,0)');
      rg.addColorStop(1, 'rgba(0,0,0,' + (vig * 0.55).toFixed(2) + ')');
      c.fillStyle = rg;
      c.fillRect(0, 0, this.w, this.h);
    }
    c.restore();
  }

  destroy() {
    this._destroyed = true;
    clearTimeout(this._contextTimer);
    if (this.ro) {
      this.ro.disconnect();
    } else if (typeof window !== 'undefined' && this._onResize) {
      window.removeEventListener('resize', this._onResize);
      window.removeEventListener('orientationchange', this._onResize);
    }
    if (this.sky) { this.sky.dispose(); this.sky = null; }
    if (this.vfx) { this.vfx.dispose(); this.vfx = null; }
    if (this.backdropTex) { this.backdropTex.dispose(); this.backdropTex = null; }
    if (this.world) this.disposeTree(this.world);
    this._disposeWebGLResources();
    this._ctxWatch = null;
    if (this.content) { this.content.clear(); this.content = null; }
    if (this.terrainGroup) { this.terrainGroup.clear(); this.terrainGroup = null; }
    if (this.pathGroup) { this.pathGroup.clear(); this.pathGroup = null; }
    if (this.meshes) this.meshes.clear();
    this.grid = null;
    this.selection = null;
    this.brushPreview = null;
    this.sun = null;
    this.hemi = null;
    this.rimLight = null;
    this.world = null;
    if (this.canvas) this.canvas.remove();
    if (this.selectionLabel) this.selectionLabel.remove();
  }
}

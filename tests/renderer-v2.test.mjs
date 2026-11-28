import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  KINDS,
  OCCLUDER_KINDS,
  SCENE_THEMES,
  WEATHER,
  LIMITS,
  SLICE_APIS,
} from '../src/contracts.js';
import * as models3d from '../src/models3d.js';
import * as skyMod from '../src/sky.js';
import * as vfxMod from '../src/vfx.js';
import * as rendererMod from '../src/renderer.js';
import * as runtimeMod from '../src/runtime.js';
import * as claiMod from '../src/clai-loader.js';
import * as consoleKitMod from '../src/console-kit.js';

function encodeUint8Base64(u8) {
  return Buffer.from(u8.buffer, u8.byteOffset, u8.byteLength).toString('base64');
}

test('SLICE_APIS.render contract exports all match', () => {
  const modMap = {
    renderer: rendererMod,
    models3d,
    sky: skyMod,
    vfx: vfxMod,
    runtime: runtimeMod,
    claiLoader: claiMod,
    consoleKit: consoleKitMod,
  };
  for (const [key, expected] of Object.entries(SLICE_APIS.render)) {
    if (!expected.length) continue;
    const mod = modMap[key];
    assert.ok(mod, 'Missing module ' + key);
    for (const sym of expected) {
      assert.ok(sym in mod, 'Missing export ' + sym + ' in ' + key);
    }
  }
});

test('models3d.makeToyMesh builds distinct merged <= 2-draw geometries for all 42 KINDS', () => {
  assert.equal(KINDS.length, 42);
  const occluderSet = new Set(OCCLUDER_KINDS);

  for (const kind of KINDS) {
    if (kind === 'image' || kind === 'model') continue;
    const matFlags = [];
    const obj = { id: 'obj-' + kind, kind, color: '#45c486', scale: 1 };
    const g = models3d.makeToyMesh(obj, [], {
      onMaterial: (_mat, isOcc) => matFlags.push(isOcc),
    });

    let meshCount = 0;
    let totalVerts = 0;
    let allIdsMatch = true;
    g.traverse((n) => {
      if (n.userData.objectId !== obj.id) allIdsMatch = false;
      if (n.isMesh) {
        meshCount++;
        const pos = n.geometry.attributes.position;
        assert.ok(pos && pos.count > 0, kind + ' mesh must have vertices');
        totalVerts += pos.count;
        for (let i = 0; i < Math.min(30, pos.array.length); i++) {
          assert.ok(Number.isFinite(pos.array[i]), kind + ' vertex must be finite');
        }
      }
    });

    assert.equal(allIdsMatch, true, kind + ' must tag objectId on every node');
    assert.ok(meshCount >= 1 && meshCount <= 2, kind + ' draw count (' + meshCount + ') must be 1..2 for Xbox budget');
    assert.ok(totalVerts >= 12, kind + ' must have non-trivial geometry');
    assert.equal(matFlags[0], occluderSet.has(kind), kind + ' occluder flag must match OCCLUDER_KINDS');
  }
});

test('models3d fruit scales by mergeTier and exportGroupToGLB emits valid GLB', () => {
  const g1 = models3d.makeToyMesh({ id: 'f1', kind: 'fruit', color: '#f05454', mergeTier: 1 }, []);
  const g9 = models3d.makeToyMesh({ id: 'f9', kind: 'fruit', color: '#f7c234', mergeTier: 9 }, []);
  const b1 = new THREE.Box3().setFromObject(g1).getSize(new THREE.Vector3());
  const b9 = new THREE.Box3().setFromObject(g9).getSize(new THREE.Vector3());
  assert.ok(b9.y > b1.y * 1.5, 'Tier 9 pineapple should be visibly larger than tier 1 apple');

  const hero = models3d.makeToyMesh({ id: 'h1', kind: 'hero', color: '#41d9f2' }, []);
  const glb = models3d.exportGroupToGLB(hero);
  assert.ok(glb instanceof Uint8Array && glb.byteLength > 200);
  const dv = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
  assert.equal(dv.getUint32(0, true), 0x46546c67, 'GLB magic header');
  assert.equal(dv.getUint32(4, true), 2, 'glTF version 2');
});

test('models3d.meshVoxel performs interior face culling and 1.6 normalization on 10x10x10 Uint8Array cells', () => {
  // 1) Empty voxel
  const empty = models3d.meshVoxel({ v: 1, s: 10, pal: ['#ff8065'], cells: encodeUint8Base64(new Uint8Array(1000)) });
  assert.equal(empty.positions.length, 0);
  assert.equal(empty.indices.length, 0);

  // 2) Single cell => 6 faces = 24 verts, 36 indices
  const oneGrid = new Uint8Array(1000);
  oneGrid[3 + 2 * 10 + 4 * 100] = 1;
  const one = models3d.meshVoxel({ v: 1, s: 10, pal: ['#ff8065'], cells: encodeUint8Base64(oneGrid) });
  assert.equal(one.positions.length / 3, 24);
  assert.equal(one.indices.length, 36);
  let minY = Infinity, maxY = -Infinity;
  for (let i = 1; i < one.positions.length; i += 3) {
    if (one.positions[i] < minY) minY = one.positions[i];
    if (one.positions[i] > maxY) maxY = one.positions[i];
  }
  assert.ok(Math.abs(minY) < 1e-4, 'minY normalized to 0');
  assert.ok(Math.abs(maxY - 1.6) < 1e-4, 'maxDim normalized to 1.6');

  // 3) Two adjacent cells => 10 outer faces (2 shared interior faces culled!), NOT 12
  const twoGrid = new Uint8Array(1000);
  twoGrid[2 + 0 * 10 + 2 * 100] = 1;
  twoGrid[3 + 0 * 10 + 2 * 100] = 2;
  const two = models3d.meshVoxel({ v: 1, s: 10, pal: ['#ff8065', '#41d9f2'], cells: encodeUint8Base64(twoGrid) });
  assert.equal(two.positions.length / 3, 40);
  assert.equal(two.indices.length, 60);

  // 4) 2x2x2 solid cube => 24 outer faces (all 24 interior faces culled!)
  const cubeGrid = new Uint8Array(1000);
  for (let z = 0; z < 2; z++) {
    for (let y = 0; y < 2; y++) {
      for (let x = 0; x < 2; x++) {
        cubeGrid[x + y * 10 + z * 100] = 1;
      }
    }
  }
  const cube = models3d.meshVoxel({ v: 1, s: 10, pal: ['#51dbb7'], cells: encodeUint8Base64(cubeGrid) });
  assert.equal(cube.positions.length / 3, 24 * 4);
  assert.equal(cube.indices.length, 24 * 6);

  // 5) buildVoxelGeometry wraps into cached Three.js BufferGeometry
  const geo = models3d.buildVoxelGeometry({ v: 1, s: 10, pal: ['#51dbb7'], cells: encodeUint8Base64(cubeGrid) });
  assert.ok(geo.attributes.position && geo.attributes.normal && geo.attributes.color && geo.index);
  assert.equal(geo.userData.sharedToyGeo, true);
});

test('renderer.buildTerrainGeometry supports all 7 v2 shapes + floor', () => {
  const shapes = ['floor', 'cube', 'slab', 'pillar', 'ramp', 'stairs', 'fence', 'arch'];
  for (const sh of shapes) {
    const geo = rendererMod.buildTerrainGeometry(sh);
    assert.ok(geo.attributes.position.count >= 12, sh + ' must produce geometry');
    assert.ok(geo.attributes.normal, sh + ' must have normals');
    geo.computeBoundingBox();
    const sz = geo.boundingBox.getSize(new THREE.Vector3());
    assert.ok(sz.x > 0 && sz.y > 0 && sz.z > 0, sh + ' must have positive bounds');
    geo.dispose();
  }
});

test('renderer.computeCappedPixelRatio enforces <= 2M WebGL pixel cap and Xbox tier', () => {
  // 4K screen at DPR 2 must cap below 2,000,000 pixels
  const dpr4k = rendererMod.computeCappedPixelRatio(3840, 2160, 2, false);
  assert.ok(Math.floor(3840 * dpr4k) * Math.floor(2160 * dpr4k) <= LIMITS.webglMaxPixels);

  // Retina phone 430x932 at DPR 3 caps at <= 2 and <= 2M pixels
  const dprPhone = rendererMod.computeCappedPixelRatio(430, 932, 3, false);
  assert.ok(dprPhone <= 2);
  assert.ok(Math.floor(430 * dprPhone) * Math.floor(932 * dprPhone) <= LIMITS.webglMaxPixels);

  // Xbox One console mode caps at pixelRatio <= 1
  const dprXbox = rendererMod.computeCappedPixelRatio(1280, 720, 2, true);
  assert.equal(dprXbox, 1);
});

test('SkyDome renders 1 triangle across all 9 themes, timeOfDay, and weather modes', () => {
  const sky = new skyMod.SkyDome();
  assert.equal(sky.mesh.geometry.attributes.position.count, 3);
  assert.equal(sky.mesh.renderOrder, -1000);
  assert.equal(sky.material.depthTest, false);
  assert.equal(sky.material.depthWrite, false);

  const persp = new THREE.PerspectiveCamera(65, 16 / 9, 0.1, 200);
  const ortho = new THREE.OrthographicCamera(-10, 10, 6, -6, 0.1, 200);
  sky.setCamera(persp, 16 / 9);
  assert.ok(sky.uniforms.uInvProj.value.elements.every(Number.isFinite));
  sky.setCamera(ortho, 16 / 9);
  assert.ok(sky.uniforms.uInvProj.value.elements.every(Number.isFinite));

  for (const theme of SCENE_THEMES) {
    for (const weather of WEATHER) {
      const look = sky.apply(theme, { time: 1.5, weather, timeOfDay: null });
      assert.ok(look.sunIntensity > 0);
      assert.ok(look.hemiIntensity > 0);
    }
  }
  for (const hr of [0, 6, 12, 18, 23]) {
    const look = sky.apply('forest', { time: 2, weather: 'clear', timeOfDay: hr });
    assert.ok(look.sunDir.length() > 0.99);
  }
  sky.dispose();
});

test('VfxSystem hides when empty (0 draws), activates on burst/shadows, and handles shake/flash/hitstop/floats', () => {
  const vfx = new vfxMod.VfxSystem('3d');
  assert.equal(vfx.mesh.visible, false, 'Empty VFX mesh must be hidden for 0 draw calls');

  // Update with no particles stays hidden
  vfx.update(0.016);
  assert.equal(vfx.mesh.visible, false);

  // Burst activates mesh; expiring auto-hides it
  vfx.burst('collect', 0, 1, 0, '#68edff', 10);
  vfx.update(0.016);
  assert.equal(vfx.mesh.visible, true);
  vfx.update(2.0);
  assert.equal(vfx.mesh.visible, false, 'Expired VFX particles should auto-hide mesh');

  // Xbox blob shadows keep mesh visible while non-empty, hide when cleared
  vfx.setShadows([{ x: 0, y: 0, z: 0, radius: 0.5 }]);
  vfx.update(0.016);
  assert.equal(vfx.mesh.visible, true);
  vfx.setShadows([]);
  vfx.update(0.016);
  assert.equal(vfx.mesh.visible, false);

  // Shake, flash, hitstop, floatText
  vfx.shake(0.8, 0.25);
  const off = vfx.update(0.016);
  assert.ok(Math.abs(off.x) + Math.abs(off.y) > 0);

  vfx.flash('#ff4466', 0.4, 0.2);
  assert.ok(vfx.getFlashState().alpha > 0);
  vfx.update(0.3);
  assert.equal(vfx.getFlashState(), null);

  vfx.triggerHitstop(0.05);
  assert.equal(vfx.consumeHitstop(0.02), true);
  assert.equal(vfx.consumeHitstop(0.04), true);
  assert.equal(vfx.consumeHitstop(0.01), false);

  for (let i = 0; i < 30; i++) vfx.floatText('+' + i, i, 1, 0);
  assert.equal(vfx.floats.length, 24, 'Floating text pool capped at 24');
  vfx.update(1.5);
  assert.equal(vfx.floats.length, 0);

  vfx.dispose();
});

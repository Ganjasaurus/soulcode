import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  KINDS,
  MAX_MODEL_BYTES,
  MAX_TOTAL_ASSET_BYTES,
  dataUrlBytes,
  makeProject,
  object,
  validateProject,
} from '../src/model.js';
import {
  RF_APPS,
  isTrustedRfOrigin,
  resolveRfAppUrl,
  bytesToBase64Url,
  base64UrlToBytes,
  hasPendingRfImport,
  sendToRfApp,
  installRfImportReceiver,
  targetsForKind,
} from '../src/rf-bridge.js';
import {
  isClaiFilename,
  looksLikeClaiJsonBytes,
  convertClaiBytesToGlb,
} from '../src/clai-loader.js';

const ROOT_DIR = join(dirname(fileURLToPath(import.meta.url)), '..');

function makeBase64OfByteLen(byteLen) {
  // Every 3 bytes = 4 base64 chars ('AAAA')
  const fullTriples = Math.floor(byteLen / 3);
  const rem = byteLen % 3;
  const tail = rem === 1 ? 'AA==' : rem === 2 ? 'AAA=' : '';
  return 'AAAA'.repeat(fullTriples) + tail;
}

const TINY_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl1sAAAAASUVORK5CYII=';

test('KINDS includes model and object("model") creates normalized model object', () => {
  assert.ok(KINDS.includes('model'));
  const m = object('model', 2, -3, { assetId: 'glb-1', name: 'Clay Bunny' });
  assert.equal(m.kind, 'model');
  assert.equal(m.assetId, 'glb-1');
  assert.equal(m.name, 'Clay Bunny');
  assert.equal(m.x, 2);
  assert.equal(m.z, -3);
  assert.deepEqual(m.behaviors, []);
});

test('validateProject accepts glb, gltf, obj, and octet-stream 3D model assets with format and thumb', () => {
  const p = makeProject('blank');
  const glbB64 = Buffer.from('glTF\x02\x00\x00\x00\x0c\x00\x00\x00').toString('base64');
  const gltfB64 = Buffer.from('{"asset":{"version":"2.0"}}').toString('base64');
  const objB64 = Buffer.from('v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n').toString('base64');

  p.assets = [
    { id: 'm1', kind: 'model', name: 'clay.glb', format: 'glb', thumb: TINY_PNG, src: `data:model/gltf-binary;base64,${glbB64}` },
    { id: 'm2', kind: 'model', name: 'rig.gltf', format: 'gltf', src: `data:model/gltf+json;base64,${gltfB64}` },
    { id: 'm3', kind: 'model', name: 'statue.obj', format: 'obj', src: `data:model/obj;base64,${objB64}` },
    { id: 'm4', kind: 'model', name: 'binary.glb', format: 'glb', src: `data:application/octet-stream;base64,${glbB64}` },
    // Arbitrary octet-stream WITHOUT kind === 'model' must be rejected
    { id: 'bad1', kind: 'image', name: 'evil.bin', src: `data:application/octet-stream;base64,${glbB64}` },
  ];
  p.scenes[0].objects.push(object('model', 1, 2, { id: 'obj-m1', assetId: 'm1', name: 'Clay Hero' }));

  const v = validateProject(p);
  assert.equal(v.assets.length, 4);
  assert.deepEqual(v.assets.map(a => a.id), ['m1', 'm2', 'm3', 'm4']);
  assert.equal(v.assets[0].kind, 'model');
  assert.equal(v.assets[0].format, 'glb');
  assert.equal(v.assets[0].thumb, TINY_PNG);
  assert.equal(v.assets[1].format, 'gltf');
  assert.equal(v.assets[2].format, 'obj');
  assert.ok(v.scenes[0].objects.some(o => o.id === 'obj-m1' && o.kind === 'model' && o.assetId === 'm1'));
});

test('validateProject enforces 12 MB per-model limit and 40 MB total asset budget', () => {
  const tenMbB64 = makeBase64OfByteLen(10 * 1024 * 1024);
  const thirteenMbB64 = makeBase64OfByteLen(13 * 1024 * 1024);
  assert.equal(dataUrlBytes(`data:model/gltf-binary;base64,${tenMbB64}`), 10 * 1024 * 1024);
  assert.ok(dataUrlBytes(`data:model/gltf-binary;base64,${thirteenMbB64}`) > MAX_MODEL_BYTES);

  const p = makeProject('blank');
  p.assets = [
    // > 12 MB single model -> rejected
    { id: 'too-big', kind: 'model', name: 'huge.glb', src: `data:model/gltf-binary;base64,${thirteenMbB64}` },
    // Four 10 MB models = 40 MB exact -> accepted
    { id: 'ok1', kind: 'model', name: 'a.glb', src: `data:model/gltf-binary;base64,${tenMbB64}` },
    { id: 'ok2', kind: 'model', name: 'b.glb', src: `data:model/gltf-binary;base64,${tenMbB64}` },
    { id: 'ok3', kind: 'model', name: 'c.glb', src: `data:model/gltf-binary;base64,${tenMbB64}` },
    { id: 'ok4', kind: 'model', name: 'd.glb', src: `data:model/gltf-binary;base64,${tenMbB64}` },
    // 5th model exceeds 40 MB total budget -> rejected
    { id: 'over-budget', kind: 'model', name: 'e.glb', src: `data:model/gltf-binary;base64,AAAA` },
  ];
  assert.equal(MAX_TOTAL_ASSET_BYTES, 40 * 1024 * 1024);
  const v = validateProject(p);
  assert.deepEqual(v.assets.map(a => a.id), ['ok1', 'ok2', 'ok3', 'ok4']);
});

test('validateProject preserves world.backdropAssetId and flat/wall billboard modes', () => {
  const p = makeProject('blank');
  assert.deepEqual(p.world, { backdropAssetId: '' });

  p.assets = [{ id: 'sky_photo_1', kind: 'image', name: 'sunset.png', src: TINY_PNG, width: 64, height: 64 }];
  p.world = { backdropAssetId: 'sky_photo_1' };
  p.scenes[0].objects.push(
    object('image', -2, 0, { id: 'rug', assetId: 'sky_photo_1', billboard: 'flat' }),
    object('image', 2, 0, { id: 'painting', assetId: 'sky_photo_1', billboard: 'wall' }),
    object('image', 0, 2, { id: 'hud-spr', assetId: 'sky_photo_1', billboard: 'screen' }),
    object('image', 0, -2, { id: 'bad-bb', assetId: 'sky_photo_1', billboard: 'diagonal' }),
  );

  const v = validateProject(p);
  assert.equal(v.world.backdropAssetId, 'sky_photo_1');
  const byId = Object.fromEntries(v.scenes[0].objects.map(o => [o.id, o]));
  assert.equal(byId.rug.billboard, 'flat');
  assert.equal(byId.painting.billboard, 'wall');
  assert.equal(byId['hud-spr'].billboard, 'screen');
  assert.equal(byId['bad-bb'].billboard, 'upright');

  // Unsafe backdropAssetId values are sanitized to empty string
  p.world = { backdropAssetId: 'https://evil.example/sky.png' };
  assert.equal(validateProject(p).world.backdropAssetId, '');
});

test('rf-bridge resolves URLs (including MASQUE coopRelay), validates origins, and delivers packets', async () => {
  assert.equal(RF_APPS.masque.coopRelay, true);
  assert.deepEqual(RF_APPS.soulcode.accepts, ['image', 'model3d', 'clai', 'audio']);

  assert.equal(isTrustedRfOrigin('https://clai.retrofleshed.com'), true);
  assert.equal(isTrustedRfOrigin('http://127.0.0.1:4173'), true);
  assert.equal(isTrustedRfOrigin('https://evil-retrofleshed.com'), false);

  const masqueUrl = new URL(resolveRfAppUrl('masque', 'soulcode', 'model3d', 'avatar', 'rf_tok_1'));
  assert.equal(masqueUrl.origin, 'https://masque.retrofleshed.com');
  assert.equal(masqueUrl.pathname, '/rf-relay.html');
  assert.equal(masqueUrl.searchParams.get('rf_import'), '1');
  assert.equal(masqueUrl.searchParams.get('rf_from'), 'soulcode');
  assert.equal(masqueUrl.searchParams.get('rf_kind'), 'model3d');
  assert.equal(masqueUrl.searchParams.get('rf_role'), 'avatar');
  assert.equal(masqueUrl.searchParams.get('rf_token'), 'rf_tok_1');

  const fotoeUrl = new URL(resolveRfAppUrl('fotoe', 'soulcode', 'image', 'screenshot', 'rf_tok_2'));
  assert.equal(fotoeUrl.pathname, '/');

  // Base64URL round-trip
  const sample = new Uint8Array([0, 1, 2, 127, 128, 254, 255]);
  const round = new Uint8Array(base64UrlToBytes(bytesToBase64Url(sample)));
  assert.deepEqual([...round], [...sample]);

  // Receiver packet delivery + ACK + deduplication
  const listeners = new Map();
  const mockWin = {
    location: { href: 'https://soulcode.retrofleshed.com/', origin: 'https://soulcode.retrofleshed.com', search: '', hash: '', pathname: '/' },
    addEventListener(type, fn) { listeners.set(type, fn); },
  };
  const received = [];
  const acks = [];
  installRfImportReceiver({
    appId: 'soulcode',
    accepts: ['image', 'model3d', 'audio'],
    targetWindow: mockWin,
    onImport: async (pkt) => { received.push(pkt); return true; },
  });

  const payload = new Uint8Array([0x67, 0x6c, 0x54, 0x46, 2, 0, 0, 0]).buffer;
  const sender = { postMessage(msg) { acks.push(msg); } };
  await listeners.get('message')({
    origin: 'https://clai.retrofleshed.com',
    source: sender,
    data: {
      type: 'rf:import',
      version: 1,
      token: 'tok_clay_1',
      from: 'clai',
      to: 'soulcode',
      kind: 'model3d',
      role: 'prop',
      name: 'sculpture.glb',
      mime: 'model/gltf-binary',
      bytes: payload,
    },
  });
  await new Promise(r => setTimeout(r, 20));
  assert.equal(received.length, 1);
  assert.equal(received[0].kind, 'model3d');
  assert.equal(received[0].role, 'prop');
  assert.equal(received[0].name, 'sculpture.glb');
  assert.equal(acks.length, 1);
  assert.equal(acks[0].type, 'rf:ack');

  // Duplicate token is ACKed without re-importing
  await listeners.get('message')({
    origin: 'https://clai.retrofleshed.com',
    source: sender,
    data: { type: 'rf:import', token: 'tok_clay_1', to: 'soulcode', kind: 'model3d', bytes: payload },
  });
  await new Promise(r => setTimeout(r, 20));
  assert.equal(received.length, 1);
  assert.equal(acks.length, 2);

  assert.ok(targetsForKind('audio', 'soulcode').some(a => a.id === 'glyphnote'));
});

test('dist/index.html file inputs omit custom accept filters so iPadOS Safari allows .glb, .clai, and .soulcode', () => {
  const html = readFileSync(join(ROOT_DIR, 'dist/index.html'), 'utf8');
  const assetInput = html.match(/<input\b[^>]*\bid="asset-input"[^>]*>/i)?.[0] || '';
  const projectInput = html.match(/<input\b[^>]*\bid="project-input"[^>]*>/i)?.[0] || '';
  assert.ok(assetInput, 'expected #asset-input in dist/index.html');
  assert.ok(projectInput, 'expected #project-input in dist/index.html');
  assert.equal(/\baccept\s*=/i.test(assetInput), false, '#asset-input must not have restrictive accept attribute');
  assert.equal(/\baccept\s*=/i.test(projectInput), false, '#project-input must not have restrictive accept attribute');

  const appSrc = readFileSync(join(ROOT_DIR, 'src/app.js'), 'utf8');
  assert.match(appSrc, /accepts:\s*\['image',\s*'model3d',\s*'clai',\s*'audio'\]/);
});

test('clai-loader converts both v3 solid-clay volume and v2 meshes .clai/.clai.json into valid glTF 2.0 GLB', () => {
  assert.equal(isClaiFilename('hero.clai'), true);
  assert.equal(isClaiFilename('hero.clai.json'), true);
  assert.equal(isClaiFilename('HERO.CLAI.JSON'), true);
  assert.equal(isClaiFilename('world.soulcode'), false);

  // 1) v3 solid-clay volume sphere (res = 12 -> 13^3 lattice)
  const res = 12;
  const n = res + 1;
  const count = n * n * n;
  const extent = 2.4;
  const step = (extent * 2) / res;
  const values = new Float32Array(count);
  const pigment = new Uint8Array(count * 3);
  for (let z = 0; z < n; z++) {
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        const px = -extent + x * step;
        const py = -extent + y * step;
        const pz = -extent + z * step;
        const i = x + y * n + z * n * n;
        values[i] = Math.hypot(px, py, pz) - 1.1;
        pigment[i * 3] = 240;
        pigment[i * 3 + 1] = 120;
        pigment[i * 3 + 2] = 75;
      }
    }
  }
  const v3Bytes = new TextEncoder().encode(JSON.stringify({
    format: 'clai',
    version: 3,
    name: 'Clay Critter',
    volume: {
      res,
      extent,
      values: Buffer.from(values.buffer).toString('base64'),
      pigment: Buffer.from(pigment.buffer).toString('base64'),
    },
  }));
  assert.equal(looksLikeClaiJsonBytes(v3Bytes), true);
  const v3Glb = convertClaiBytesToGlb(v3Bytes);
  assert.ok(v3Glb instanceof Uint8Array);
  assert.equal(v3Glb.byteLength % 4, 0);
  const dv3 = new DataView(v3Glb.buffer, v3Glb.byteOffset, v3Glb.byteLength);
  assert.equal(dv3.getUint32(0, true), 0x46546c67);
  assert.equal(dv3.getUint32(4, true), 2);
  assert.equal(dv3.getUint32(8, true), v3Glb.byteLength);
  const jsonLen3 = dv3.getUint32(12, true);
  const gltf3 = JSON.parse(new TextDecoder().decode(v3Glb.subarray(20, 20 + jsonLen3)).trim());
  assert.equal(gltf3.asset.version, '2.0');
  assert.ok(gltf3.meshes[0].primitives[0].attributes.POSITION !== undefined);
  assert.ok(gltf3.meshes[0].primitives[0].attributes.NORMAL !== undefined);
  assert.ok(gltf3.meshes[0].primitives[0].attributes.COLOR_0 !== undefined);
  assert.ok(gltf3.accessors[0].count > 20, 'expected non-empty meshed clay vertices');

  // Verify converted GLB passes validateProject as a model asset
  const proj = makeProject('blank');
  proj.assets = [{
    id: 'clai_1',
    kind: 'model',
    format: 'glb',
    name: 'Clay Critter.clai',
    src: `data:model/gltf-binary;base64,${Buffer.from(v3Glb).toString('base64')}`,
  }];
  const validated = validateProject(proj);
  assert.equal(validated.assets.length, 1);
  assert.equal(validated.assets[0].format, 'glb');

  // 2) v2 legacy meshes payload
  const v2Bytes = new TextEncoder().encode(JSON.stringify({
    format: 'clai',
    version: 2,
    name: 'Tetra Totem',
    meshes: [{
      name: 'Head',
      positions: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1],
      colors: [0.9, 0.4, 0.2, 0.9, 0.5, 0.3, 0.8, 0.3, 0.2, 0.95, 0.6, 0.4],
      indices: [0, 1, 2, 0, 1, 3, 1, 2, 3, 0, 2, 3],
      position: [0, 0.5, 0],
      scale: 1.25,
    }],
  }));
  const v2Glb = convertClaiBytesToGlb(v2Bytes);
  const dv2 = new DataView(v2Glb.buffer, v2Glb.byteOffset, v2Glb.byteLength);
  assert.equal(dv2.getUint32(0, true), 0x46546c67);
  const jsonLen2 = dv2.getUint32(12, true);
  const gltf2 = JSON.parse(new TextDecoder().decode(v2Glb.subarray(20, 20 + jsonLen2)).trim());
  assert.deepEqual(gltf2.nodes[0].translation, [0, 0.5, 0]);
  assert.deepEqual(gltf2.nodes[0].scale, [1.25, 1.25, 1.25]);

  // Empty volume (all positive SDF -> 0 triangles) throws a clear error
  const emptyVals = new Float32Array(9 * 9 * 9).fill(2.5);
  const emptyClai = new TextEncoder().encode(JSON.stringify({
    format: 'clai',
    version: 3,
    volume: { res: 8, extent: 2, values: Buffer.from(emptyVals.buffer).toString('base64') },
  }));
  assert.throws(() => convertClaiBytesToGlb(emptyClai), /0 triangles/);
});

test('rf-bridge v1.1 rescues opener-severed sends via #rf_b64 and receives kind="clai" packets', async () => {
  const oldWin = globalThis.window;
  const oldLoc = globalThis.location;
  const oldBC = globalThis.BroadcastChannel;
  globalThis.BroadcastChannel = undefined;

  let replacedHashUrl = '';
  const childPopup = {
    closed: false,
    location: { replace(u) { replacedHashUrl = u; } },
    postMessage() {},
  };
  globalThis.location = { origin: 'https://clai.retrofleshed.com', href: 'https://clai.retrofleshed.com/' };
  globalThis.window = {
    location: globalThis.location,
    navigator: { standalone: false },
    open() { return childPopup; },
    addEventListener() {},
    removeEventListener() {},
  };

  try {
    const claiPayload = new TextEncoder().encode(JSON.stringify({
      format: 'clai',
      version: 2,
      meshes: [{ positions: [0, 0, 0, 1, 0, 0, 0, 1, 0], indices: [0, 1, 2] }],
    }));

    const res = await sendToRfApp({
      from: 'clai',
      to: 'soulcode',
      kind: 'clai',
      role: 'prop',
      producePayload: () => ({ bytes: claiPayload, name: 'statue.clai', mime: 'application/json' }),
    });
    assert.equal(res.delivered, true);
    assert.equal(res.fallback, false);
    assert.ok(replacedHashUrl.includes('#rf_meta='), 'expected #rf_b64 hash rescue URL after 1100ms');

    const parsedUrl = new URL(replacedHashUrl);
    assert.equal(hasPendingRfImport(parsedUrl), true);

    let scrubbedUrl = '';
    const imported = [];
    const rxWin = {
      location: {
        href: parsedUrl.href,
        origin: parsedUrl.origin,
        pathname: parsedUrl.pathname,
        search: parsedUrl.search,
        hash: parsedUrl.hash,
      },
      history: {
        state: null,
        replaceState(_s, _t, u) {
          scrubbedUrl = u;
          const next = new URL(u, parsedUrl.origin);
          rxWin.location.href = next.href;
          rxWin.location.pathname = next.pathname;
          rxWin.location.search = next.search;
          rxWin.location.hash = next.hash;
        },
      },
      addEventListener() {},
      removeEventListener() {},
    };

    installRfImportReceiver({
      appId: 'soulcode',
      accepts: ['image', 'model3d', 'clai', 'audio'],
      targetWindow: rxWin,
      onImport: async (pkt) => { imported.push(pkt); return true; },
    });

    await new Promise(r => setTimeout(r, 20));
    assert.equal(imported.length, 1);
    assert.equal(imported[0].kind, 'clai');
    assert.equal(imported[0].name, 'statue.clai');
    assert.equal(scrubbedUrl.includes('rf_b64'), false, 'expected hash to be scrubbed from URL');
    const glb = convertClaiBytesToGlb(imported[0].bytes);
    assert.equal(new DataView(glb.buffer).getUint32(0, true), 0x46546c67);
  } finally {
    globalThis.window = oldWin;
    globalThis.location = oldLoc;
    globalThis.BroadcastChannel = oldBC;
  }
});

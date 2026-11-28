// Lightweight Motion Capture (80x60 Optical Flow + One-Euro Filter + Offline Touch/Gyro Puppet + Clip Recorder).
// Chrome 61 / ES2017 safe, Node-safe, zero external ML models or URLs.
// Camera permission is requested ONLY inside startCamera() on explicit user action.

import { FORGE_LIMITS, FLIP_EXPRESSIONS } from '../contracts.js';
import { encodeClip } from './rig-engine.js';

export const MOCAP_WIDTH = 80;
export const MOCAP_HEIGHT = 60;

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

// ---------- One-Euro Adaptive Low-Pass Filter ----------

function smoothingAlpha(cutoff, dt) {
  const tau = 1 / (2 * Math.PI * Math.max(cutoff, 0.001));
  return 1 / (1 + tau / Math.max(dt, 1 / 240));
}

export function createOneEuroFilter(opts) {
  const o = opts && typeof opts === 'object' ? opts : {};
  const minCutoff = Number.isFinite(Number(o.minCutoff)) && Number(o.minCutoff) > 0 ? Number(o.minCutoff) : 1.1;
  const beta = Number.isFinite(Number(o.beta)) && Number(o.beta) >= 0 ? Number(o.beta) : 0.08;
  const dCutoff = Number.isFinite(Number(o.dCutoff)) && Number(o.dCutoff) > 0 ? Number(o.dCutoff) : 1.0;

  let hasPrev = false;
  let prevX = 0;
  let prevDx = 0;

  return {
    filter: function filter(value, dt) {
      const x = Number.isFinite(Number(value)) ? Number(value) : 0;
      const step = Number.isFinite(Number(dt)) && Number(dt) > 0 ? clamp(Number(dt), 1 / 240, 0.25) : 1 / 30;
      if (!hasPrev) {
        hasPrev = true;
        prevX = x;
        prevDx = 0;
        return x;
      }
      const dx = (x - prevX) / step;
      const ad = smoothingAlpha(dCutoff, step);
      const edx = prevDx + ad * (dx - prevDx);
      const cutoff = minCutoff + beta * Math.abs(edx);
      const a = smoothingAlpha(cutoff, step);
      const out = prevX + a * (x - prevX);
      prevX = out;
      prevDx = edx;
      return out;
    },
    reset: function reset() {
      hasPrev = false;
      prevX = 0;
      prevDx = 0;
    },
  };
}

// ---------- Pure 80x60 Luma Optical Flow & Activity Tracker (Node-Testable) ----------

export function rgbaToLuma(rgba, width, height, outLuma) {
  const w = width || MOCAP_WIDTH;
  const h = height || MOCAP_HEIGHT;
  const count = w * h;
  const out = outLuma && outLuma.length >= count ? outLuma : new Uint8Array(count);
  for (let i = 0; i < count; i++) {
    const p = i * 4;
    out[i] = (rgba[p] * 77 + rgba[p + 1] * 150 + rgba[p + 2] * 29) >> 8;
  }
  return out;
}

export function createOpticalFlowTracker(width, height) {
  const w = clamp(Math.floor(Number(width) || MOCAP_WIDTH), 16, 160);
  const h = clamp(Math.floor(Number(height) || MOCAP_HEIGHT), 12, 120);
  const count = w * h;
  const blockSize = 8;
  const searchRadius = 2;

  let prev = null;
  let accX = 0;
  let accY = 0;
  let baseCx = 0.5;
  let baseCy = 0.5;
  let calibrated = false;
  let baseEyeLuma = 128;

  const fYaw = createOneEuroFilter({ minCutoff: 1.4, beta: 0.15 });
  const fPitch = createOneEuroFilter({ minCutoff: 1.4, beta: 0.15 });
  const fRoll = createOneEuroFilter({ minCutoff: 1.2, beta: 0.12 });
  const fBodyX = createOneEuroFilter({ minCutoff: 1.1, beta: 0.10 });
  const fBodyY = createOneEuroFilter({ minCutoff: 1.1, beta: 0.10 });
  const fArmL = createOneEuroFilter({ minCutoff: 1.8, beta: 0.25 });
  const fArmR = createOneEuroFilter({ minCutoff: 1.8, beta: 0.25 });
  const fMouth = createOneEuroFilter({ minCutoff: 2.0, beta: 0.30 });

  function reset() {
    prev = null;
    accX = 0;
    accY = 0;
    calibrated = false;
    baseCx = 0.5;
    baseCy = 0.5;
    baseEyeLuma = 128;
    fYaw.reset();
    fPitch.reset();
    fRoll.reset();
    fBodyX.reset();
    fBodyY.reset();
    fArmL.reset();
    fArmR.reset();
    fMouth.reset();
  }

  function processLuma(frame, dt) {
    const step = Number.isFinite(Number(dt)) && Number(dt) > 0 ? clamp(Number(dt), 1 / 120, 0.25) : 1 / 15;
    if (!frame || frame.length < count) {
      return {
        headYaw: 0, headPitch: 0, headRoll: 0,
        bodyX: 0, bodyY: 0,
        leftArm: 0, rightArm: 0,
        mouthOpen: 0, expression: 'neutral',
        flowX: 0, flowY: 0, energy: 0,
      };
    }

    // Compute intensity-weighted centroid & eye-band baseline.
    let sumW = 0;
    let sumX = 0;
    let sumY = 0;
    let eyeSum = 0;
    let eyeCnt = 0;
    const eyeY0 = Math.floor(h * 0.22);
    const eyeY1 = Math.floor(h * 0.42);
    const eyeX0 = Math.floor(w * 0.30);
    const eyeX1 = Math.floor(w * 0.70);

    for (let y = 0; y < h; y++) {
      const row = y * w;
      for (let x = 0; x < w; x++) {
        const lum = frame[row + x];
        // Weight foreground contrast slightly stronger in upper/center portrait region.
        const wt = lum + 1;
        sumW += wt;
        sumX += x * wt;
        sumY += y * wt;
        if (y >= eyeY0 && y < eyeY1 && x >= eyeX0 && x < eyeX1) {
          eyeSum += lum;
          eyeCnt++;
        }
      }
    }
    const cx = sumW > 0 ? sumX / (sumW * w) : 0.5;
    const cy = sumW > 0 ? sumY / (sumW * h) : 0.5;
    const eyeMean = eyeCnt > 0 ? eyeSum / eyeCnt : 128;

    if (!prev) {
      prev = new Uint8Array(count);
      prev.set(frame.subarray(0, count));
      baseCx = cx;
      baseCy = cy;
      baseEyeLuma = eyeMean;
      calibrated = true;
      return {
        headYaw: 0, headPitch: 0, headRoll: 0,
        bodyX: 0, bodyY: 0,
        leftArm: 0, rightArm: 0,
        mouthOpen: 0, expression: 'neutral',
        flowX: 0, flowY: 0, energy: 0,
      };
    }

    // Block-matching optical flow (SAD over 8x8 blocks with +/-2px search window).
    let flowSumX = 0;
    let flowSumY = 0;
    let flowWeight = 0;
    let leftFlowY = 0;
    let rightFlowY = 0;
    let leftCnt = 0;
    let rightCnt = 0;
    let leftArmEnergy = 0;
    let rightArmEnergy = 0;
    let mouthEnergy = 0;
    let mouthBlocks = 0;
    let totalEnergy = 0;
    let blockCount = 0;

    const minX = searchRadius;
    const minY = searchRadius;
    const maxX = w - blockSize - searchRadius;
    const maxY = h - blockSize - searchRadius;

    for (let by = minY; by <= maxY; by += blockSize) {
      for (let bx = minX; bx <= maxX; bx += blockSize) {
        // Compute zero-shift diff first to skip completely static background blocks.
        let zeroSad = 0;
        let blockVar = 0;
        const firstVal = prev[by * w + bx];
        for (let py = 0; py < blockSize; py += 2) {
          const row = (by + py) * w + bx;
          for (let px = 0; px < blockSize; px += 2) {
            const p0 = prev[row + px];
            const p1 = frame[row + px];
            zeroSad += Math.abs(p1 - p0);
            blockVar += Math.abs(p0 - firstVal);
          }
        }
        const normDiff = zeroSad / (16 * 255);
        totalEnergy += normDiff;
        blockCount++;

        const nxPos = (bx + blockSize * 0.5) / w;
        const nyPos = (by + blockSize * 0.5) / h;

        if (nxPos < 0.28) leftArmEnergy += normDiff;
        else if (nxPos > 0.72) rightArmEnergy += normDiff;
        if (nxPos >= 0.32 && nxPos <= 0.68 && nyPos >= 0.52 && nyPos <= 0.85) {
          mouthEnergy += normDiff;
          mouthBlocks++;
        }

        // Only estimate displacement on textured moving blocks.
        if (zeroSad < 40 || blockVar < 32) continue;

        let bestDx = 0;
        let bestDy = 0;
        let bestSad = zeroSad;
        for (let dy = -searchRadius; dy <= searchRadius; dy++) {
          for (let dx = -searchRadius; dx <= searchRadius; dx++) {
            if (dx === 0 && dy === 0) continue;
            let sad = 0;
            for (let py = 0; py < blockSize; py += 2) {
              const pRow = (by + py) * w + bx;
              const cRow = (by + py + dy) * w + (bx + dx);
              for (let px = 0; px < blockSize; px += 2) {
                sad += Math.abs(frame[cRow + px] - prev[pRow + px]);
              }
            }
            if (sad < bestSad) {
              bestSad = sad;
              bestDx = dx;
              bestDy = dy;
            }
          }
        }

        const improvement = zeroSad - bestSad;
        if (improvement > 12) {
          const bw = improvement / 255;
          flowSumX += bestDx * bw;
          flowSumY += bestDy * bw;
          flowWeight += bw;
          if (nxPos < 0.5) {
            leftFlowY += bestDy;
            leftCnt++;
          } else {
            rightFlowY += bestDy;
            rightCnt++;
          }
        }
      }
    }

    prev.set(frame.subarray(0, count));

    const flowX = flowWeight > 0 ? clamp(flowSumX / (flowWeight * searchRadius), -1, 1) : 0;
    const flowY = flowWeight > 0 ? clamp(flowSumY / (flowWeight * searchRadius), -1, 1) : 0;
    const energy = blockCount > 0 ? clamp(totalEnergy / blockCount * 4, 0, 1) : 0;

    // Leaky-integrate optical flow plus centroid displacement relative to calibration center.
    const decay = Math.exp(-2.2 * step);
    accX = clamp(accX * decay + flowX * 0.45, -1, 1);
    accY = clamp(accY * decay + flowY * 0.45, -1, 1);

    const centroidDx = calibrated ? clamp((cx - baseCx) * 4.5, -1, 1) : 0;
    const centroidDy = calibrated ? clamp((cy - baseCy) * 4.5, -1, 1) : 0;

    // Slowly re-center baseline when scene is quiet.
    if (energy < 0.05) {
      baseCx += (cx - baseCx) * 0.05;
      baseCy += (cy - baseCy) * 0.05;
      baseEyeLuma += (eyeMean - baseEyeLuma) * 0.05;
    }

    const rawYaw = clamp(-(accX * 0.65 + centroidDx * 0.7), -1, 1);
    const rawPitch = clamp(-(accY * 0.65 + centroidDy * 0.7), -1, 1);
    const leftAvgY = leftCnt > 0 ? leftFlowY / leftCnt : 0;
    const rightAvgY = rightCnt > 0 ? rightFlowY / rightCnt : 0;
    const rawRoll = clamp((rightAvgY - leftAvgY) * 0.6, -1, 1);

    const rawLeftArm = clamp(leftArmEnergy * 2.4, 0, 1);
    const rawRightArm = clamp(rightArmEnergy * 2.4, 0, 1);
    const rawMouth = mouthBlocks > 0 ? clamp((mouthEnergy / mouthBlocks) * 5.0, 0, 1) : 0;

    const headYaw = clamp(fYaw.filter(rawYaw, step), -1, 1);
    const headPitch = clamp(fPitch.filter(rawPitch, step), -1, 1);
    const headRoll = clamp(fRoll.filter(rawRoll, step), -1, 1);
    const bodyX = clamp(fBodyX.filter(clamp(accX * 0.5 + centroidDx * 0.6, -1, 1), step), -1, 1);
    const bodyY = clamp(fBodyY.filter(clamp(-accY * 0.5 - centroidDy * 0.6, -1, 1), step), -1, 1);
    const leftArm = clamp(fArmL.filter(rawLeftArm, step), 0, 1);
    const rightArm = clamp(fArmR.filter(rawRightArm, step), 0, 1);
    const mouthOpen = clamp(fMouth.filter(rawMouth, step), 0, 1);

    let expression = 'neutral';
    if (energy > 0.75) expression = 'ouch';
    else if (mouthOpen > 0.35) expression = 'talk';
    else if (leftArm + rightArm > 0.65) expression = 'happy';
    else if (baseEyeLuma - eyeMean > 18) expression = 'blink';

    return {
      headYaw: headYaw,
      headPitch: headPitch,
      headRoll: headRoll,
      bodyX: bodyX,
      bodyY: bodyY,
      leftArm: leftArm,
      rightArm: rightArm,
      mouthOpen: mouthOpen,
      expression: expression,
      flowX: flowX,
      flowY: flowY,
      energy: energy,
    };
  }

  return {
    width: w,
    height: h,
    processLuma: processLuma,
    reset: reset,
  };
}

// ---------- Tracking -> Rig Bone Pose Mapper ----------

export function mapTrackingToPose(bones, tracking) {
  const list = Array.isArray(bones) ? bones : [];
  const tr = tracking && typeof tracking === 'object' ? tracking : {};
  const yaw = clamp(Number(tr.headYaw) || 0, -1, 1);
  const pitch = clamp(Number(tr.headPitch) || 0, -1, 1);
  const roll = clamp(Number(tr.headRoll) || 0, -1, 1);
  const bx = clamp(Number(tr.bodyX) || 0, -1, 1);
  const by = clamp(Number(tr.bodyY) || 0, -1, 1);
  const armL = clamp(Number(tr.leftArm) || 0, 0, 1);
  const armR = clamp(Number(tr.rightArm) || 0, 0, 1);
  const mouth = clamp(Number(tr.mouthOpen) || 0, 0, 1);

  const out = [];
  for (let i = 0; i < list.length; i++) {
    const b = list[i];
    const role = b.role || b.id || 'other';
    let rx = 0;
    let ry = 0;
    let rz = 0;
    let ox = 0;
    let oy = 0;
    const oz = 0;

    if (role === 'root') {
      ox = bx * 0.16;
      oy = by * 0.12;
      rx = pitch * 0.12;
      ry = yaw * 0.22;
      rz = -roll * 0.14;
    } else if (role === 'spine') {
      rx = pitch * 0.24;
      ry = yaw * 0.30;
      rz = -roll * 0.22;
    } else if (role === 'head') {
      rx = pitch * 0.55 - mouth * 0.12;
      ry = yaw * 0.68;
      rz = -roll * 0.45;
    } else if (role === 'armL' || role === 'handL') {
      rx = -armL * 0.42;
      rz = -0.10 - armL * 1.10;
    } else if (role === 'armR' || role === 'handR') {
      rx = -armR * 0.42;
      rz = 0.10 + armR * 1.10;
    } else if (role === 'wingL') {
      rz = -0.12 - armL * 0.95;
    } else if (role === 'wingR') {
      rz = 0.12 + armR * 0.95;
    } else if (role === 'legL') {
      rx = -bx * 0.25 + by * 0.18;
    } else if (role === 'legR') {
      rx = bx * 0.25 + by * 0.18;
    } else if (role === 'tail') {
      ry = (bx + yaw) * 0.42;
      rx = by * 0.2;
    } else if (role === 'earL') {
      rz = -0.08 - mouth * 0.22 - armL * 0.15;
    } else if (role === 'earR') {
      rz = 0.08 + mouth * 0.22 + armR * 0.15;
    }

    out.push({
      id: b.id,
      rot: [rx, ry, rz],
      posOffset: [ox, oy, oz],
    });
  }
  return out;
}

// ---------- Fixed-Rate Clip Recorder (<= 4s @ 15 Hz = 60 frames) ----------

export function createClipRecorder(bones, fpsIn, maxSecIn) {
  const boneCount = Array.isArray(bones) ? Math.min(bones.length, FORGE_LIMITS.maxBones) : 0;
  const fps = clamp(Math.round(Number(fpsIn) || FORGE_LIMITS.clipFps), 1, 30);
  const maxSec = clamp(Number(maxSecIn) || FORGE_LIMITS.maxClipSeconds, 0.5, FORGE_LIMITS.maxClipSeconds);
  const maxFrames = Math.min(FORGE_LIMITS.maxClipFrames, Math.max(1, Math.round(fps * maxSec)));
  const interval = 1 / fps;

  let recording = false;
  let accum = 0;
  let frames = [];

  function samplePose(pose) {
    const fr = [];
    for (let i = 0; i < boneCount; i++) {
      const item = Array.isArray(pose) ? pose[i] : null;
      const rot = Array.isArray(item)
        ? item
        : (item && Array.isArray(item.rot) ? item.rot : [0, 0, 0]);
      fr.push([
        Number.isFinite(Number(rot[0])) ? Number(rot[0]) : 0,
        Number.isFinite(Number(rot[1])) ? Number(rot[1]) : 0,
        Number.isFinite(Number(rot[2])) ? Number(rot[2]) : 0,
      ]);
    }
    return fr;
  }

  function start() {
    recording = true;
    accum = interval; // capture immediate first frame on next pushPose
    frames = [];
  }

  function pushPose(pose, dt) {
    if (!recording) {
      return { recording: false, framesRecorded: frames.length, maxFrames: maxFrames, progress: frames.length / maxFrames };
    }
    const step = Number.isFinite(Number(dt)) && Number(dt) > 0 ? Number(dt) : interval;
    accum += step;
    while (accum >= interval && frames.length < maxFrames) {
      accum -= interval;
      frames.push(samplePose(pose));
    }
    if (frames.length >= maxFrames) {
      recording = false;
    }
    return {
      recording: recording,
      framesRecorded: frames.length,
      maxFrames: maxFrames,
      progress: frames.length / maxFrames,
    };
  }

  function stop() {
    recording = false;
    return {
      fps: fps,
      boneCount: boneCount,
      frameCount: frames.length,
      frames: frames.slice(),
      encoded: encodeClip(frames, { fps: fps, boneCount: boneCount }),
    };
  }

  return {
    start: start,
    pushPose: pushPose,
    stop: stop,
    isRecording: function isRecording() { return recording; },
    getStatus: function getStatus() {
      return {
        recording: recording,
        framesRecorded: frames.length,
        maxFrames: maxFrames,
        fps: fps,
        progress: frames.length / maxFrames,
      };
    },
  };
}

// ---------- Mocap Engine Orchestrator (Camera + Touch Puppet + Gyro) ----------

export function createMocapEngine(opts) {
  const options = opts && typeof opts === 'object' ? opts : {};
  const onPose = typeof options.onPose === 'function' ? options.onPose : function noop() {};
  const onStatus = typeof options.onStatus === 'function' ? options.onStatus : function noop() {};
  const onError = typeof options.onError === 'function' ? options.onError : function noop() {};
  let bones = Array.isArray(options.bones) ? options.bones : [];

  const tracker = createOpticalFlowTracker(MOCAP_WIDTH, MOCAP_HEIGHT);
  let mode = 'idle';
  let stream = null;
  let videoEl = null;
  let canvasEl = null;
  let ctx2d = null;
  let lumaBuf = null;
  let rafId = 0;
  let lastTs = 0;
  let unbindGyroFn = null;
  let forcedExpression = null;
  let camGen = 0;

  function stopTracks(s) {
    if (s && typeof s.getTracks === 'function') {
      const tracks = s.getTracks();
      for (let i = 0; i < tracks.length; i++) {
        try {
          if (tracks[i] && typeof tracks[i].stop === 'function') {
            tracks[i].stop();
          }
        } catch (e) {
          // Ignore track cleanup errors.
        }
      }
    }
  }

  let currentTracking = {
    headYaw: 0, headPitch: 0, headRoll: 0,
    bodyX: 0, bodyY: 0,
    leftArm: 0, rightArm: 0,
    mouthOpen: 0, expression: 'neutral',
  };

  function emitTracking(tr, source) {
    if (forcedExpression && FLIP_EXPRESSIONS.indexOf(forcedExpression) >= 0) {
      tr.expression = forcedExpression;
    }
    currentTracking = tr;
    const pose = mapTrackingToPose(bones, tr);
    onPose({
      tracking: tr,
      pose: pose,
      expression: tr.expression,
      source: source,
    });
    return tr;
  }

  function stopCamera() {
    camGen++;
    if (rafId && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(rafId);
    }
    rafId = 0;
    lastTs = 0;

    stopTracks(stream);
    stream = null;

    if (videoEl) {
      try {
        if (typeof videoEl.pause === 'function') videoEl.pause();
        videoEl.srcObject = null;
      } catch (e) {
        // Ignore DOM cleanup errors.
      }
      videoEl = null;
    }

    if (canvasEl) {
      canvasEl.width = 0;
      canvasEl.height = 0;
      canvasEl = null;
    }
    ctx2d = null;
    lumaBuf = null;
    tracker.reset();

    if (mode === 'camera') {
      mode = 'idle';
      onStatus('stopped');
    }
  }

  function cameraLoop(ts) {
    if (mode !== 'camera' || !videoEl || !ctx2d || !lumaBuf) return;
    if (typeof requestAnimationFrame === 'function') {
      rafId = requestAnimationFrame(cameraLoop);
    }
    const elapsed = lastTs ? (ts - lastTs) / 1000 : 1 / 15;
    if (lastTs && elapsed < 1 / 20) return; // Cap optical flow work to <= 20 Hz for battery & RAM
    lastTs = ts;

    try {
      if (videoEl.readyState >= 2) {
        ctx2d.drawImage(videoEl, 0, 0, MOCAP_WIDTH, MOCAP_HEIGHT);
        const img = ctx2d.getImageData(0, 0, MOCAP_WIDTH, MOCAP_HEIGHT);
        rgbaToLuma(img.data, MOCAP_WIDTH, MOCAP_HEIGHT, lumaBuf);
        const tr = tracker.processLuma(lumaBuf, elapsed);
        emitTracking(tr, 'camera');
      }
    } catch (e) {
      onError(e);
      stopCamera();
    }
  }

  function startCamera(cameraOpts) {
    const media = typeof navigator !== 'undefined' && navigator ? navigator.mediaDevices : null;
    if (!media || typeof media.getUserMedia !== 'function') {
      mode = 'puppet';
      onStatus('unavailable');
      return Promise.resolve({ ok: false, reason: 'unavailable' });
    }

    stopCamera();
    const gen = ++camGen;
    onStatus('requesting');

    const constraints = {
      video: { facingMode: 'user', width: 160, height: 120 },
      audio: false,
    };

    return media.getUserMedia(constraints).then(function onStream(s) {
      if (gen !== camGen) {
        stopTracks(s);
        return { ok: false, error: 'aborted' };
      }
      try {
        stream = s;
        mode = 'camera';
        lumaBuf = new Uint8Array(MOCAP_WIDTH * MOCAP_HEIGHT);

        if (typeof document !== 'undefined' && document && typeof document.createElement === 'function') {
          videoEl = cameraOpts && cameraOpts.video ? cameraOpts.video : document.createElement('video');
          videoEl.muted = true;
          videoEl.playsInline = true;
          videoEl.srcObject = s;
          if (typeof videoEl.play === 'function') {
            const playRes = videoEl.play();
            if (playRes && typeof playRes.catch === 'function') playRes.catch(function ignore() {});
          }
          canvasEl = document.createElement('canvas');
          canvasEl.width = MOCAP_WIDTH;
          canvasEl.height = MOCAP_HEIGHT;
          ctx2d = canvasEl.getContext('2d');
          if (typeof requestAnimationFrame === 'function') {
            rafId = requestAnimationFrame(cameraLoop);
          }
        }

        onStatus('camera');
        return { ok: true, stream: s, video: videoEl };
      } catch (setupErr) {
        if (stream !== s) stopTracks(s);
        stopCamera();
        mode = 'puppet';
        onStatus('error');
        onError(setupErr);
        return { ok: false, reason: 'setup', error: setupErr };
      }
    }, function onDenied(err) {
      if (gen !== camGen) {
        return { ok: false, error: 'aborted' };
      }
      stopCamera();
      mode = 'puppet';
      onStatus('denied');
      onError(err);
      return { ok: false, reason: 'denied', error: err };
    });
  }

  function setPuppetInput(nx, ny, boost, expr) {
    const x = clamp(Number(nx) || 0, -1, 1);
    const y = clamp(Number(ny) || 0, -1, 1);
    const b = typeof boost === 'boolean' ? (boost ? 1 : 0) : clamp(Number(boost) || 0, 0, 1);
    if (mode !== 'camera') mode = 'puppet';

    const exprOut = expr && FLIP_EXPRESSIONS.indexOf(expr) >= 0
      ? expr
      : (b > 0.5 ? 'happy' : Math.abs(x) > 0.75 ? 'talk' : 'neutral');

    const tr = {
      headYaw: x * 0.9,
      headPitch: y * 0.85,
      headRoll: -x * 0.45,
      bodyX: x * 0.6,
      bodyY: y * 0.5,
      leftArm: clamp(b * 0.9 + Math.max(0, -x) * 0.35, 0, 1),
      rightArm: clamp(b * 0.9 + Math.max(0, x) * 0.35, 0, 1),
      mouthOpen: b > 0.6 ? 0.65 : 0,
      expression: exprOut,
    };
    return emitTracking(tr, 'puppet');
  }

  function stopGyro() {
    if (typeof unbindGyroFn === 'function') {
      try {
        unbindGyroFn();
      } catch (e) {
        // Ignore gyro stop error.
      }
    }
    unbindGyroFn = null;
    if (mode === 'gyro') {
      mode = 'idle';
      onStatus('stopped');
    }
  }

  function bindGyro(sdk) {
    stopGyro();
    if (!sdk || typeof sdk.startGyro !== 'function') {
      return function noop() {};
    }
    mode = 'gyro';
    onStatus('gyro');
    const stopHandle = sdk.startGyro(function onGyroSample(sample) {
      if (!sample) return;
      const gx = clamp(Number(sample.gyroX) || 0, -1, 1);
      const gy = clamp(Number(sample.gyroY) || 0, -1, 1);
      const tr = {
        headYaw: gx * 0.85,
        headPitch: gy * 0.75,
        headRoll: -gx * 0.55,
        bodyX: gx * 0.5,
        bodyY: gy * 0.4,
        leftArm: clamp(Math.max(0, -gx) * 0.7, 0, 1),
        rightArm: clamp(Math.max(0, gx) * 0.7, 0, 1),
        mouthOpen: 0,
        expression: Math.abs(gx) + Math.abs(gy) > 1.2 ? 'happy' : 'neutral',
      };
      emitTracking(tr, 'gyro');
    });
    unbindGyroFn = function unbind() {
      if (typeof stopHandle === 'function') stopHandle();
      else if (typeof sdk.stopGyro === 'function') sdk.stopGyro();
    };
    return stopGyro;
  }

  function onVisibilityChange() {
    if (typeof document !== 'undefined' && document && document.visibilityState === 'hidden') {
      camGen++;
      stopCamera();
    }
  }

  let boundVis = false;
  if (typeof document !== 'undefined' && document && typeof document.addEventListener === 'function') {
    document.addEventListener('visibilitychange', onVisibilityChange);
    boundVis = true;
  }

  function destroy() {
    camGen++;
    stopCamera();
    stopGyro();
    if (boundVis && typeof document !== 'undefined' && document && typeof document.removeEventListener === 'function') {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      boundVis = false;
    }
  }

  return {
    startCamera: startCamera,
    stopCamera: stopCamera,
    setPuppetInput: setPuppetInput,
    bindGyro: bindGyro,
    stopGyro: stopGyro,
    setBones: function setBones(nextBones) { bones = Array.isArray(nextBones) ? nextBones : []; },
    setExpression: function setExpression(expr) {
      forcedExpression = expr && FLIP_EXPRESSIONS.indexOf(expr) >= 0 ? expr : null;
    },
    getTracking: function getTracking() { return currentTracking; },
    getStatus: function getStatus() { return mode; },
    processLuma: function processLuma(frame, dt) {
      const tr = tracker.processLuma(frame, dt);
      return emitTracking(tr, 'luma');
    },
    destroy: destroy,
  };
}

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
    } else if (role === 'spine' || role === 'chest' || role === 'body' || role === 'belly') {
      rx = pitch * 0.24;
      ry = yaw * 0.30;
      rz = -roll * 0.22;
    } else if (role === 'head') {
      rx = pitch * 0.55 - mouth * 0.12;
      ry = yaw * 0.68;
      rz = -roll * 0.45;
    } else if (role === 'armL') {
      rx = -armL * 0.42;
      rz = -0.10 - armL * 1.10;
    } else if (role === 'handL') {
      rx = -armL * 0.28;
      rz = -0.06 - armL * 0.55;
    } else if (role === 'armR') {
      rx = -armR * 0.42;
      rz = 0.10 + armR * 1.10;
    } else if (role === 'handR') {
      const waveOff = Number.isFinite(Number(tr.waveAngle)) ? Number(tr.waveAngle) * 0.42 : 0;
      rx = -armR * 0.28;
      rz = 0.06 + armR * 0.55 + waveOff;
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

// ---------- Built-In Minimalist Studio Pose Trainer (100% Offline & Permission-Free) ----------

const TRAINER_CYCLE_SEC = 9.0;

function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / Math.max(1e-5, edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function lerpNum(a, b, t) {
  return a + (b - a) * t;
}

function evalTrainerAct(actIdx, u) {
  const p = clamp(u, 0, 1);
  if (actIdx === 0) {
    // Act A: Big friendly wave (rightArm arcing high + playful head tilt & nod)
    const waveSin = Math.sin(p * Math.PI * 5);
    const waveEnv = smoothstep(0.0, 0.14, p) * (1 - smoothstep(0.86, 1.0, p));
    return {
      headYaw: 0.22 + 0.16 * Math.sin(p * Math.PI * 2.5),
      headPitch: 0.10 + 0.08 * Math.sin(p * Math.PI * 4),
      headRoll: -0.32 + 0.16 * waveSin * waveEnv,
      bodyX: 0.14 * Math.sin(p * Math.PI * 2),
      bodyY: 0.08 * Math.sin(p * Math.PI * 4),
      leftArm: 0.12 + 0.05 * Math.sin(p * Math.PI * 2),
      rightArm: clamp(0.76 + 0.22 * waveSin * waveEnv, 0.15, 1),
      mouthOpen: 0.30,
      waveAngle: waveSin * waveEnv,
      crouch: 0,
      sparkle: 0.25 * waveEnv,
      expression: (p > 0.80 && p < 0.89) ? 'blink' : 'happy',
      phaseName: 'wave',
    };
  }
  if (actIdx === 1) {
    // Act B: Joyful double-arm raise & sparkle grin
    const hop = Math.pow(Math.abs(Math.sin(p * Math.PI * 3)), 1.35);
    const raiseEnv = smoothstep(0.0, 0.16, p) * (1 - smoothstep(0.84, 1.0, p));
    return {
      headYaw: 0.26 * Math.sin(p * Math.PI * 2),
      headPitch: 0.24 + 0.10 * hop,
      headRoll: 0.14 * Math.sin(p * Math.PI * 3),
      bodyX: 0.10 * Math.sin(p * Math.PI * 2),
      bodyY: 0.14 + 0.46 * hop * raiseEnv,
      leftArm: clamp(0.84 + 0.16 * hop * raiseEnv, 0, 1),
      rightArm: clamp(0.84 + 0.16 * hop * raiseEnv, 0, 1),
      mouthOpen: 0.62,
      waveAngle: 0.15 * Math.sin(p * Math.PI * 6) * raiseEnv,
      crouch: 0,
      sparkle: 0.85 * raiseEnv,
      expression: 'happy',
      phaseName: 'cheer',
    };
  }
  // Act C: Side-to-side crouch / stretch bounce
  const sway = Math.sin(p * Math.PI * 2);
  const squat = 0.5 - 0.5 * Math.cos(p * Math.PI * 4);
  return {
    headYaw: sway * 0.62,
    headPitch: 0.06 - squat * 0.30,
    headRoll: -sway * 0.48,
    bodyX: sway * 0.66,
    bodyY: 0.16 - squat * 0.58,
    leftArm: clamp(0.18 + Math.max(0, sway) * 0.68 + squat * 0.12, 0, 1),
    rightArm: clamp(0.18 + Math.max(0, -sway) * 0.68 + squat * 0.12, 0, 1),
    mouthOpen: squat > 0.55 ? 0.44 : 0.14,
    waveAngle: -sway * 0.18,
    crouch: squat,
    sparkle: 0.12,
    expression: squat > 0.62 ? 'talk' : (p > 0.86 ? 'blink' : 'neutral'),
    phaseName: 'stretch',
  };
}

export function sampleTrainerPose(tSec) {
  const rawT = Number.isFinite(Number(tSec)) ? Number(tSec) : 0;
  const cyc = ((rawT % TRAINER_CYCLE_SEC) + TRAINER_CYCLE_SEC) % TRAINER_CYCLE_SEC;
  const actDur = TRAINER_CYCLE_SEC / 3; // 3.0s each
  const actIdx = Math.min(2, Math.floor(cyc / actDur));
  const localT = cyc - actIdx * actDur;
  const u = localT / actDur;
  const cur = evalTrainerAct(actIdx, u);

  // Smoothly crossfade last 0.35s of each act into the start of the next act for seamless looping
  const fadeWin = 0.35;
  let blended = cur;
  if (localT > actDur - fadeWin) {
    const nextIdx = (actIdx + 1) % 3;
    const next = evalTrainerAct(nextIdx, 0);
    const a = smoothstep(actDur - fadeWin, actDur, localT);
    blended = {
      headYaw: lerpNum(cur.headYaw, next.headYaw, a),
      headPitch: lerpNum(cur.headPitch, next.headPitch, a),
      headRoll: lerpNum(cur.headRoll, next.headRoll, a),
      bodyX: lerpNum(cur.bodyX, next.bodyX, a),
      bodyY: lerpNum(cur.bodyY, next.bodyY, a),
      leftArm: lerpNum(cur.leftArm, next.leftArm, a),
      rightArm: lerpNum(cur.rightArm, next.rightArm, a),
      mouthOpen: lerpNum(cur.mouthOpen, next.mouthOpen, a),
      waveAngle: lerpNum(cur.waveAngle, next.waveAngle, a),
      crouch: lerpNum(cur.crouch, next.crouch, a),
      sparkle: lerpNum(cur.sparkle, next.sparkle, a),
      expression: a > 0.5 ? next.expression : cur.expression,
      phaseName: cur.phaseName,
    };
  }

  return {
    headYaw: clamp(blended.headYaw, -1, 1),
    headPitch: clamp(blended.headPitch, -1, 1),
    headRoll: clamp(blended.headRoll, -1, 1),
    bodyX: clamp(blended.bodyX, -1, 1),
    bodyY: clamp(blended.bodyY, -1, 1),
    leftArm: clamp(blended.leftArm, 0, 1),
    rightArm: clamp(blended.rightArm, 0, 1),
    mouthOpen: clamp(blended.mouthOpen, 0, 1),
    expression: blended.expression,
    waveAngle: blended.waveAngle,
    crouch: blended.crouch,
    sparkle: blended.sparkle,
    phase: actIdx,
    phaseName: blended.phaseName,
    time: rawT,
  };
}

function drawRoundedPill(ctx, x, y, w, h, r) {
  const rad = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

function drawCapsuleLimb(ctx, ax, ay, bx, by, width, strokeStyle) {
  ctx.strokeStyle = strokeStyle;
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(ax, ay);
  ctx.lineTo(bx, by);
  ctx.stroke();
}

function drawSparkleStar(ctx, cx, cy, r, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(cx, cy - r);
  ctx.quadraticCurveTo(cx, cy, cx + r, cy);
  ctx.quadraticCurveTo(cx, cy, cx, cy + r);
  ctx.quadraticCurveTo(cx, cy, cx - r, cy);
  ctx.quadraticCurveTo(cx, cy, cx, cy - r);
  ctx.closePath();
  ctx.fill();
}

export function drawPoseTrainerCanvas(canvas, tr, tSec, drawOpts) {
  if (!canvas || typeof canvas.getContext !== 'function') return false;
  const g = canvas.getContext('2d');
  if (!g) return false;
  const opts = drawOpts && typeof drawOpts === 'object' ? drawOpts : {};
  const isZh = Boolean(opts.isZh || (typeof opts.lang === 'string' && opts.lang.indexOf('zh') === 0));
  const w = Math.max(80, Number(canvas.width) || 160);
  const h = Math.max(80, Number(canvas.height) || 160);
  const s = Math.min(w, h);
  const t = Number.isFinite(Number(tSec)) ? Number(tSec) : (Number(tr && tr.time) || 0);
  const pose = tr || sampleTrainerPose(t);

  g.save();
  if (typeof g.setTransform === 'function') g.setTransform(1, 0, 0, 1, 0, 0);

  // 1. Minimalist bright white studio backdrop
  if (typeof g.createLinearGradient === 'function') {
    const bgGrad = g.createLinearGradient(0, 0, 0, h);
    bgGrad.addColorStop(0, '#f9fdff');
    bgGrad.addColorStop(0.68, '#ecf5f9');
    bgGrad.addColorStop(1, '#d7e9f1');
    g.fillStyle = bgGrad;
  } else {
    g.fillStyle = '#eff7fa';
  }
  g.fillRect(0, 0, w, h);

  // 2. Studio floor horizon & perspective grid
  const horizonY = h * 0.70;
  g.fillStyle = '#dfeef5';
  g.fillRect(0, horizonY, w, h - horizonY);
  g.strokeStyle = 'rgba(20, 148, 166, 0.16)';
  g.lineWidth = Math.max(1, s * 0.006);
  // Horizontal floor rungs
  for (let r = 0; r < 4; r++) {
    const frac = (r + 1) / 4;
    const gy = horizonY + (h - horizonY) * (frac * frac * 0.85 + frac * 0.15);
    g.beginPath();
    g.moveTo(0, gy);
    g.lineTo(w, gy);
    g.stroke();
  }
  // Radiating perspective lines from center horizon
  for (let k = -4; k <= 4; k++) {
    g.beginPath();
    g.moveTo(w * 0.5 + k * w * 0.09, horizonY);
    g.lineTo(w * 0.5 + k * w * 0.28, h);
    g.stroke();
  }

  // 3. Glowing turquoise spotlight circle on studio floor
  const spotX = w * 0.5;
  const spotY = h * 0.82;
  const spotRx = s * 0.34;
  const spotRy = s * 0.095;
  const pulse = 0.92 + 0.08 * Math.sin(t * 3.5);
  g.save();
  g.translate(spotX, spotY);
  g.scale(1, spotRy / Math.max(1, spotRx));
  if (typeof g.createRadialGradient === 'function') {
    const spotGrad = g.createRadialGradient(0, 0, spotRx * 0.08, 0, 0, spotRx * pulse);
    spotGrad.addColorStop(0, 'rgba(45, 212, 191, 0.42)');
    spotGrad.addColorStop(0.62, 'rgba(56, 189, 248, 0.16)');
    spotGrad.addColorStop(1, 'rgba(56, 189, 248, 0)');
    g.fillStyle = spotGrad;
  } else {
    g.fillStyle = 'rgba(45, 212, 191, 0.25)';
  }
  g.beginPath();
  g.arc(0, 0, spotRx * pulse, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = 'rgba(20, 184, 166, 0.72)';
  g.lineWidth = Math.max(1.2, s * 0.012);
  g.beginPath();
  g.arc(0, 0, spotRx * 0.82 * pulse, 0, Math.PI * 2);
  g.stroke();
  g.restore();

  // 4. Compute exact 2D athletic skeleton locked to tracking pose
  const bx = Number(pose.bodyX) || 0;
  const by = Number(pose.bodyY) || 0;
  const yaw = Number(pose.headYaw) || 0;
  const pitch = Number(pose.headPitch) || 0;
  const roll = Number(pose.headRoll) || 0;
  const armL = clamp(Number(pose.leftArm) || 0, 0, 1);
  const armR = clamp(Number(pose.rightArm) || 0, 0, 1);
  const waveAng = Number(pose.waveAngle) || 0;

  const crouchPx = clamp(-by, 0, 0.7) * s * 0.14;
  const hopPx = clamp(by, 0, 0.8) * s * 0.095;
  const cx = w * 0.5 + bx * s * 0.11;
  const footY = spotY - hopPx;
  const hipY = footY - s * 0.26 + crouchPx;

  const hips = [cx, hipY];
  const hipL = [cx - s * 0.048, hipY + s * 0.014];
  const hipR = [cx + s * 0.048, hipY + s * 0.014];
  const ankleL = [w * 0.5 - s * 0.082 + bx * s * 0.032, footY];
  const ankleR = [w * 0.5 + s * 0.082 + bx * s * 0.032, footY];
  const kneeOut = s * (0.012 + clamp(-by, 0, 0.7) * 0.085);
  const kneeL = [(hipL[0] + ankleL[0]) * 0.5 - kneeOut, (hipL[1] + ankleL[1]) * 0.5 + crouchPx * 0.22];
  const kneeR = [(hipR[0] + ankleR[0]) * 0.5 + kneeOut, (hipR[1] + ankleR[1]) * 0.5 + crouchPx * 0.22];

  const torsoLeanX = bx * s * 0.03 - roll * s * 0.025;
  const neck = [cx + torsoLeanX, hipY - s * 0.215];
  const shoulderL = [neck[0] - s * 0.088, neck[1] + s * 0.022 - roll * s * 0.014];
  const shoulderR = [neck[0] + s * 0.088, neck[1] + s * 0.022 + roll * s * 0.014];
  const head = [
    neck[0] - roll * s * 0.032 + yaw * s * 0.018,
    neck[1] - s * 0.092 - pitch * s * 0.014,
  ];

  const upperLen = s * 0.125;
  const foreLen = s * 0.118;
  const lAng = 1.24 - armL * 2.32;
  const elbowL = [
    shoulderL[0] - Math.cos(lAng) * upperLen,
    shoulderL[1] + Math.sin(lAng) * upperLen,
  ];
  const lForeAng = lAng - (0.34 + armL * 0.52);
  const wristL = [
    elbowL[0] - Math.cos(lForeAng) * foreLen,
    elbowL[1] + Math.sin(lForeAng) * foreLen,
  ];

  const rAng = 1.24 - armR * 2.32;
  const elbowR = [
    shoulderR[0] + Math.cos(rAng) * upperLen,
    shoulderR[1] + Math.sin(rAng) * upperLen,
  ];
  const rForeAng = rAng - (0.34 + armR * 0.52) + waveAng * 0.52;
  const wristR = [
    elbowR[0] + Math.cos(rForeAng) * foreLen,
    elbowR[1] + Math.sin(rForeAng) * foreLen,
  ];

  // Floor contact shadow beneath athlete
  const shScale = clamp(1 - hopPx / (s * 0.18), 0.58, 1.05);
  g.save();
  g.translate(cx, spotY + s * 0.008);
  g.scale(1, 0.28);
  g.fillStyle = 'rgba(15, 52, 68, 0.20)';
  g.beginPath();
  g.arc(0, 0, s * 0.14 * shScale, 0, Math.PI * 2);
  g.fill();
  g.restore();

  // 5. Sleek alabaster studio athlete silhouette + cyan-teal athletic accents
  const legW = Math.max(4, s * 0.056);
  const armW = Math.max(3.5, s * 0.044);
  const outlineCol = '#93b7c8';
  const alabaster = '#ffffff';
  const tealMain = '#0ea5b7';
  const tealBright = '#2dd4bf';
  const slateShort = '#244559';

  // Legs contour + alabaster fill + cyan-teal athletic ankle cuffs
  drawCapsuleLimb(g, hipL[0], hipL[1], kneeL[0], kneeL[1], legW + 2.4, outlineCol);
  drawCapsuleLimb(g, kneeL[0], kneeL[1], ankleL[0], ankleL[1], legW * 0.88 + 2.4, outlineCol);
  drawCapsuleLimb(g, hipR[0], hipR[1], kneeR[0], kneeR[1], legW + 2.4, outlineCol);
  drawCapsuleLimb(g, kneeR[0], kneeR[1], ankleR[0], ankleR[1], legW * 0.88 + 2.4, outlineCol);

  drawCapsuleLimb(g, hipL[0], hipL[1], kneeL[0], kneeL[1], legW, slateShort);
  drawCapsuleLimb(g, kneeL[0], kneeL[1], ankleL[0], ankleL[1], legW * 0.86, alabaster);
  drawCapsuleLimb(g, hipR[0], hipR[1], kneeR[0], kneeR[1], legW, slateShort);
  drawCapsuleLimb(g, kneeR[0], kneeR[1], ankleR[0], ankleR[1], legW * 0.86, alabaster);

  // Arms contour + crisp alabaster limbs
  drawCapsuleLimb(g, shoulderL[0], shoulderL[1], elbowL[0], elbowL[1], armW + 2.2, outlineCol);
  drawCapsuleLimb(g, elbowL[0], elbowL[1], wristL[0], wristL[1], armW * 0.88 + 2.2, outlineCol);
  drawCapsuleLimb(g, shoulderR[0], shoulderR[1], elbowR[0], elbowR[1], armW + 2.2, outlineCol);
  drawCapsuleLimb(g, elbowR[0], elbowR[1], wristR[0], wristR[1], armW * 0.88 + 2.2, outlineCol);

  drawCapsuleLimb(g, shoulderL[0], shoulderL[1], elbowL[0], elbowL[1], armW, alabaster);
  drawCapsuleLimb(g, elbowL[0], elbowL[1], wristL[0], wristL[1], armW * 0.86, alabaster);
  drawCapsuleLimb(g, shoulderR[0], shoulderR[1], elbowR[0], elbowR[1], armW, alabaster);
  drawCapsuleLimb(g, elbowR[0], elbowR[1], wristR[0], wristR[1], armW * 0.86, alabaster);

  // Athletic cyan-teal wristbands
  drawCapsuleLimb(
    g,
    lerpNum(elbowL[0], wristL[0], 0.78),
    lerpNum(elbowL[1], wristL[1], 0.78),
    lerpNum(elbowL[0], wristL[0], 0.94),
    lerpNum(elbowL[1], wristL[1], 0.94),
    armW * 0.92,
    tealBright
  );
  drawCapsuleLimb(
    g,
    lerpNum(elbowR[0], wristR[0], 0.78),
    lerpNum(elbowR[1], wristR[1], 0.78),
    lerpNum(elbowR[0], wristR[0], 0.94),
    lerpNum(elbowR[1], wristR[1], 0.94),
    armW * 0.92,
    tealBright
  );

  // Sleek sculpted torso with cyan-teal athletic tank top
  g.beginPath();
  g.moveTo(shoulderL[0], shoulderL[1] - s * 0.008);
  g.lineTo(shoulderR[0], shoulderR[1] - s * 0.008);
  g.quadraticCurveTo(cx + s * 0.056 + torsoLeanX * 0.4, lerpNum(neck[1], hipY, 0.56), hipR[0] + s * 0.015, hipY + s * 0.02);
  g.lineTo(hipL[0] - s * 0.015, hipY + s * 0.02);
  g.quadraticCurveTo(cx - s * 0.056 + torsoLeanX * 0.4, lerpNum(neck[1], hipY, 0.56), shoulderL[0], shoulderL[1] - s * 0.008);
  g.closePath();
  if (typeof g.createLinearGradient === 'function') {
    const topGrad = g.createLinearGradient(neck[0], neck[1], hips[0], hips[1]);
    topGrad.addColorStop(0, '#22d3ee');
    topGrad.addColorStop(0.68, tealMain);
    topGrad.addColorStop(0.72, slateShort);
    topGrad.addColorStop(1, slateShort);
    g.fillStyle = topGrad;
  } else {
    g.fillStyle = tealMain;
  }
  g.fill();
  g.strokeStyle = '#0e7490';
  g.lineWidth = Math.max(1.2, s * 0.009);
  g.stroke();

  // Alabaster neck + stylized head with subtle athletic ponytail & serene face cue
  drawCapsuleLimb(g, neck[0], neck[1] + s * 0.015, head[0], head[1] + s * 0.04, s * 0.044, alabaster);
  const headR = s * 0.072;
  // Sleek cyan-teal athletic ponytail accent behind head
  g.fillStyle = '#0ea5b7';
  g.beginPath();
  g.arc(head[0] - headR * 0.72 - yaw * s * 0.018, head[1] - headR * 0.25, headR * 0.42, 0, Math.PI * 2);
  g.fill();

  g.fillStyle = alabaster;
  g.strokeStyle = outlineCol;
  g.lineWidth = Math.max(1.4, s * 0.011);
  g.beginPath();
  g.arc(head[0], head[1], headR, 0, Math.PI * 2);
  g.fill();
  g.stroke();

  // Subtle cyan-teal headband arc + friendly face cue
  g.strokeStyle = tealBright;
  g.lineWidth = Math.max(1.6, s * 0.013);
  g.beginPath();
  g.arc(head[0], head[1] - headR * 0.12, headR * 0.92, Math.PI * 1.15, Math.PI * 1.85);
  g.stroke();

  const eyeOffX = yaw * headR * 0.28;
  const eyeY = head[1] - headR * 0.04 - pitch * headR * 0.2;
  g.fillStyle = '#1e3a4c';
  if (pose.expression === 'blink') {
    g.fillRect(head[0] + eyeOffX - headR * 0.42, eyeY, headR * 0.26, Math.max(1.2, s * 0.009));
    g.fillRect(head[0] + eyeOffX + headR * 0.16, eyeY, headR * 0.26, Math.max(1.2, s * 0.009));
  } else {
    g.beginPath();
    g.arc(head[0] + eyeOffX - headR * 0.28, eyeY, Math.max(1.3, headR * 0.12), 0, Math.PI * 2);
    g.arc(head[0] + eyeOffX + headR * 0.28, eyeY, Math.max(1.3, headR * 0.12), 0, Math.PI * 2);
    g.fill();
  }
  if (pose.expression === 'happy') {
    g.strokeStyle = '#0ea5b7';
    g.lineWidth = Math.max(1.2, s * 0.01);
    g.beginPath();
    g.arc(head[0] + eyeOffX, eyeY + headR * 0.22, headR * 0.28, 0.15 * Math.PI, 0.85 * Math.PI);
    g.stroke();
  }

  // Cheer sparkle stars during high-energy happy pose
  const sp = Number(pose.sparkle) || 0;
  if (sp > 0.22) {
    const sr = s * (0.026 + 0.014 * Math.sin(t * 9)) * sp;
    drawSparkleStar(g, wristR[0] + s * 0.05, wristR[1] - s * 0.05, sr, '#14b8a6');
    drawSparkleStar(g, wristL[0] - s * 0.05, wristL[1] - s * 0.04, sr * 0.85, '#38bdf8');
    if (sp > 0.5) {
      drawSparkleStar(g, head[0] + s * 0.11, head[1] - s * 0.08, sr * 0.9, '#fbbf24');
    }
  }

  // 6. Emerald skeletal tracking rig lines & nodes
  const rigEdges = [
    [head, neck],
    [neck, hips],
    [shoulderL, neck],
    [neck, shoulderR],
    [shoulderL, elbowL],
    [elbowL, wristL],
    [shoulderR, elbowR],
    [elbowR, wristR],
    [hips, kneeL],
    [kneeL, ankleL],
    [hips, kneeR],
    [kneeR, ankleR],
  ];
  g.strokeStyle = 'rgba(16, 185, 129, 0.78)';
  g.lineWidth = Math.max(1.2, s * 0.011);
  g.lineCap = 'round';
  for (let i = 0; i < rigEdges.length; i++) {
    g.beginPath();
    g.moveTo(rigEdges[i][0][0], rigEdges[i][0][1]);
    g.lineTo(rigEdges[i][1][0], rigEdges[i][1][1]);
    g.stroke();
  }

  // Required tracking nodes: head, neck, L/R shoulders, L/R elbows, L/R wrists, hips, knees
  const nodes = [
    head, neck,
    shoulderL, shoulderR,
    elbowL, elbowR,
    wristL, wristR,
    hips, kneeL, kneeR,
  ];
  const nodeR = Math.max(2.4, s * 0.021);
  for (let i = 0; i < nodes.length; i++) {
    const pt = nodes[i];
    g.fillStyle = '#ffffff';
    g.beginPath();
    g.arc(pt[0], pt[1], nodeR + 1.1, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#10b981';
    g.beginPath();
    g.arc(pt[0], pt[1], nodeR, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#a7f3d0';
    g.beginPath();
    g.arc(pt[0] - nodeR * 0.25, pt[1] - nodeR * 0.25, nodeR * 0.36, 0, Math.PI * 2);
    g.fill();
  }

  // 7. Crisp top-left live pill ("MOCAP · 60Hz" / "实时动捕")
  const pillText = typeof opts.pillLabel === 'string' && opts.pillLabel
    ? opts.pillLabel
    : (isZh ? '实时动捕' : 'MOCAP · 60Hz');
  const fontPx = Math.max(9, Math.round(s * 0.068));
  const pillH = Math.max(16, Math.round(fontPx * 1.65));
  const pillW = Math.min(w - 12, Math.max(isZh ? 62 : 84, Math.round(pillText.length * fontPx * (isZh ? 1.15 : 0.68) + 20)));
  drawRoundedPill(g, 6, 6, pillW, pillH, pillH * 0.5);
  g.fillStyle = 'rgba(15, 31, 42, 0.82)';
  g.fill();
  g.strokeStyle = 'rgba(45, 212, 191, 0.55)';
  g.lineWidth = 1;
  g.stroke();

  // Pulsing live emerald dot
  const dotAlpha = 0.65 + 0.35 * Math.sin(t * 6);
  g.fillStyle = 'rgba(16, 185, 129, ' + dotAlpha.toFixed(2) + ')';
  g.beginPath();
  g.arc(13, 6 + pillH * 0.5, Math.max(2.4, pillH * 0.17), 0, Math.PI * 2);
  g.fill();

  g.fillStyle = '#ecfeff';
  g.font = '700 ' + fontPx + 'px sans-serif';
  g.textBaseline = 'middle';
  g.textAlign = 'left';
  g.fillText(pillText, 20, 6 + pillH * 0.5 + 0.5);

  // Subtle bottom-right act badge
  const phaseLabel = pose.phaseName === 'cheer'
    ? (isZh ? '欢呼' : 'CHEER')
    : pose.phaseName === 'stretch'
      ? (isZh ? '拉伸' : 'STRETCH')
      : (isZh ? '挥手' : 'WAVE');
  const subPx = Math.max(8, Math.round(s * 0.056));
  const subH = Math.max(14, Math.round(subPx * 1.55));
  const subW = Math.max(36, Math.round(phaseLabel.length * subPx * (isZh ? 1.2 : 0.74) + 12));
  drawRoundedPill(g, w - subW - 6, h - subH - 6, subW, subH, subH * 0.5);
  g.fillStyle = 'rgba(15, 31, 42, 0.68)';
  g.fill();
  g.fillStyle = '#99f6e4';
  g.font = '700 ' + subPx + 'px sans-serif';
  g.textAlign = 'center';
  g.fillText(phaseLabel, w - subW * 0.5 - 6, h - subH * 0.5 - 5.5);

  g.restore();
  return true;
}

// ---------- Mocap Engine Orchestrator (Camera + Pose Trainer + Touch Puppet + Gyro) ----------

export function createMocapEngine(opts) {
  const options = opts && typeof opts === 'object' ? opts : {};
  const onPose = typeof options.onPose === 'function' ? options.onPose : function noop() {};
  const onStatus = typeof options.onStatus === 'function' ? options.onStatus : function noop() {};
  const onError = typeof options.onError === 'function' ? options.onError : function noop() {};
  let bones = Array.isArray(options.bones) ? options.bones : [];
  const defaultIsZh = Boolean(options.isZh || (typeof options.lang === 'string' && options.lang.indexOf('zh') === 0));

  const tracker = createOpticalFlowTracker(MOCAP_WIDTH, MOCAP_HEIGHT);
  let mode = 'idle';
  let stream = null;
  let videoEl = null;
  let canvasEl = null;
  let ctx2d = null;
  let camPreviewCanvas = null;
  let lumaBuf = null;
  let rafId = 0;
  let lastTs = 0;
  let unbindGyroFn = null;
  let forcedExpression = null;
  let camGen = 0;

  // Pose Trainer state
  let trainerCanvas = null;
  let trainerDrawOpts = null;
  let trainerRafId = 0;
  let trainerTimerId = null;
  let trainerStartMs = 0;
  let trainerTimeSec = 0;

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

  function stopPoseTrainer() {
    if (trainerRafId && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(trainerRafId);
    }
    trainerRafId = 0;
    if (trainerTimerId !== null) {
      clearInterval(trainerTimerId);
      trainerTimerId = null;
    }
    trainerCanvas = null;
    trainerDrawOpts = null;
    trainerStartMs = 0;
    if (mode === 'trainer') {
      mode = 'idle';
      onStatus('stopped');
    }
  }

  function stepTrainerFrame(tSec) {
    const t = Number.isFinite(Number(tSec)) ? Number(tSec) : trainerTimeSec;
    trainerTimeSec = t;
    const tr = sampleTrainerPose(t);
    if (trainerCanvas) {
      try {
        drawPoseTrainerCanvas(trainerCanvas, tr, t, trainerDrawOpts || { isZh: defaultIsZh });
      } catch (e) {
        // Ignore headless canvas errors.
      }
    }
    return emitTracking(tr, 'trainer');
  }

  function trainerLoop(ts) {
    if (mode !== 'trainer') return;
    if (typeof requestAnimationFrame === 'function') {
      trainerRafId = requestAnimationFrame(trainerLoop);
    }
    const now = Number.isFinite(Number(ts)) ? Number(ts) : Date.now();
    if (!trainerStartMs) trainerStartMs = now;
    const elapsedSec = Math.max(0, (now - trainerStartMs) / 1000);
    stepTrainerFrame(elapsedSec);
  }

  function startPoseTrainer(canvasOrOpts, extraOpts) {
    stopCamera();
    stopGyro();
    stopPoseTrainer();

    let targetCanvas = null;
    let drawO = { isZh: defaultIsZh };
    if (canvasOrOpts && typeof canvasOrOpts === 'object' && typeof canvasOrOpts.getContext === 'function') {
      targetCanvas = canvasOrOpts;
      if (extraOpts && typeof extraOpts === 'object') {
        drawO = Object.assign({}, drawO, extraOpts);
      }
    } else if (canvasOrOpts && typeof canvasOrOpts === 'object') {
      if (canvasOrOpts.canvas && typeof canvasOrOpts.canvas.getContext === 'function') {
        targetCanvas = canvasOrOpts.canvas;
      }
      drawO = Object.assign({}, drawO, canvasOrOpts);
    }

    trainerCanvas = targetCanvas;
    trainerDrawOpts = drawO;
    trainerStartMs = 0;
    trainerTimeSec = 0;
    mode = 'trainer';
    onStatus('trainer');

    // Render and emit initial frame immediately so preview is live on frame 0
    stepTrainerFrame(0);

    if (typeof requestAnimationFrame === 'function') {
      trainerRafId = requestAnimationFrame(trainerLoop);
    } else if (typeof setInterval === 'function') {
      trainerStartMs = Date.now();
      trainerTimerId = setInterval(function onTrainerTick() {
        if (mode !== 'trainer') {
          stopPoseTrainer();
          return;
        }
        const elapsedSec = Math.max(0, (Date.now() - trainerStartMs) / 1000);
        stepTrainerFrame(elapsedSec);
      }, 33);
      if (trainerTimerId && typeof trainerTimerId.unref === 'function') {
        trainerTimerId.unref();
      }
    }

    return { ok: true, mode: 'trainer' };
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
    camPreviewCanvas = null;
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
        if (camPreviewCanvas && typeof camPreviewCanvas.getContext === 'function') {
          const pg = camPreviewCanvas.getContext('2d');
          if (pg) {
            const pw = camPreviewCanvas.width || 160;
            const ph = camPreviewCanvas.height || 160;
            pg.save();
            pg.translate(pw, 0);
            pg.scale(-1, 1);
            pg.drawImage(videoEl, 0, 0, pw, ph);
            pg.restore();
            drawRoundedPill(pg, 6, 6, defaultIsZh ? 62 : 76, 16, 8);
            pg.fillStyle = 'rgba(15, 31, 42, 0.78)';
            pg.fill();
            pg.fillStyle = '#10b981';
            pg.beginPath();
            pg.arc(13, 14, 3, 0, Math.PI * 2);
            pg.fill();
            pg.fillStyle = '#ecfeff';
            pg.font = '700 9px sans-serif';
            pg.textBaseline = 'middle';
            pg.textAlign = 'left';
            pg.fillText(defaultIsZh ? '实时动捕' : 'MOCAP · CAM', 20, 14.5);
          }
        }
        emitTracking(tr, 'camera');
      }
    } catch (e) {
      onError(e);
      stopCamera();
    }
  }

  function startCamera(cameraOpts) {
    stopPoseTrainer();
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
        camPreviewCanvas = cameraOpts && cameraOpts.previewCanvas ? cameraOpts.previewCanvas : null;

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
    if (mode === 'trainer') stopPoseTrainer();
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
    stopPoseTrainer();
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
      stopPoseTrainer();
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
    stopPoseTrainer();
    stopGyro();
    if (boundVis && typeof document !== 'undefined' && document && typeof document.removeEventListener === 'function') {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      boundVis = false;
    }
  }

  return {
    startCamera: startCamera,
    stopCamera: stopCamera,
    startPoseTrainer: startPoseTrainer,
    stopPoseTrainer: stopPoseTrainer,
    stepTrainerFrame: stepTrainerFrame,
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

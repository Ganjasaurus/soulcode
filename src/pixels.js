// Pure-JS RGBA pixel surface & sprite-strip primitives (Node & Chrome 61 safe, zero DOM dependency).

export class PixelSurface {
  constructor(width = 32, height = width, data) {
    this.width = width;
    this.height = height;
    this.data = data ? new Uint8ClampedArray(data) : new Uint8ClampedArray(width * height * 4);
  }

  snapshot() {
    return new Uint8ClampedArray(this.data);
  }

  restore(data) {
    this.data.set(data);
  }

  clone() {
    return new PixelSurface(this.width, this.height, this.data);
  }

  clear() {
    this.data.fill(0);
  }

  getPixel(x, y) {
    const px = Math.round(x);
    const py = Math.round(y);
    if (px < 0 || py < 0 || px >= this.width || py >= this.height) return [0, 0, 0, 0];
    const off = (py * this.width + px) * 4;
    return [this.data[off], this.data[off + 1], this.data[off + 2], this.data[off + 3]];
  }

  pixel(x, y, color, size = 1) {
    const offset = Math.floor((size - 1) / 2);
    for (let j = 0; j < size; j++) {
      for (let i = 0; i < size; i++) {
        const px = Math.round(x) + i - offset;
        const py = Math.round(y) + j - offset;
        if (px >= 0 && py >= 0 && px < this.width && py < this.height) {
          this.data.set(color, (py * this.width + px) * 4);
        }
      }
    }
  }

  pixelSym(x, y, color, size = 1, mirrorX = false) {
    this.pixel(x, y, color, size);
    if (mirrorX) {
      this.pixel(this.width - 1 - Math.round(x), y, color, size);
    }
  }

  line(x0, y0, x1, y1, color, size = 1) {
    let cx = Math.round(x0);
    let cy = Math.round(y0);
    const tx = Math.round(x1);
    const ty = Math.round(y1);
    const dx = Math.abs(tx - cx);
    const sx = cx < tx ? 1 : -1;
    const dy = -Math.abs(ty - cy);
    const sy = cy < ty ? 1 : -1;
    let error = dx + dy;
    for (;;) {
      this.pixel(cx, cy, color, size);
      if (cx === tx && cy === ty) break;
      const e = 2 * error;
      if (e >= dy) {
        error += dy;
        cx += sx;
      }
      if (e <= dx) {
        error += dx;
        cy += sy;
      }
    }
  }

  lineSym(x0, y0, x1, y1, color, size = 1, mirrorX = false) {
    this.line(x0, y0, x1, y1, color, size);
    if (mirrorX) {
      const w1 = this.width - 1;
      this.line(w1 - Math.round(x0), y0, w1 - Math.round(x1), y1, color, size);
    }
  }

  rect(x0, y0, x1, y1, color, filled = true) {
    const l = Math.min(x0, x1);
    const r = Math.max(x0, x1);
    const t = Math.min(y0, y1);
    const b = Math.max(y0, y1);
    for (let y = t; y <= b; y++) {
      for (let x = l; x <= r; x++) {
        if (filled || x === l || x === r || y === t || y === b) {
          this.pixel(x, y, color);
        }
      }
    }
  }

  rectSym(x0, y0, x1, y1, color, filled = true, mirrorX = false) {
    this.rect(x0, y0, x1, y1, color, filled);
    if (mirrorX) {
      const w1 = this.width - 1;
      this.rect(w1 - x0, y0, w1 - x1, y1, color, filled);
    }
  }

  ellipse(x0, y0, x1, y1, color, filled = true) {
    const cx = (x0 + x1) / 2;
    const cy = (y0 + y1) / 2;
    const rx = Math.max(0.5, Math.abs(x1 - x0) / 2);
    const ry = Math.max(0.5, Math.abs(y1 - y0) / 2);
    for (let y = Math.min(y0, y1); y <= Math.max(y0, y1); y++) {
      for (let x = Math.min(x0, x1); x <= Math.max(x0, x1); x++) {
        const d = ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2;
        if (d <= 1.2 && (filled || ((x - cx) / Math.max(0.1, rx - 1)) ** 2 + ((y - cy) / Math.max(0.1, ry - 1)) ** 2 >= 1)) {
          this.pixel(x, y, color);
        }
      }
    }
  }

  ellipseSym(x0, y0, x1, y1, color, filled = true, mirrorX = false) {
    this.ellipse(x0, y0, x1, y1, color, filled);
    if (mirrorX) {
      const w1 = this.width - 1;
      this.ellipse(w1 - x0, y0, w1 - x1, y1, color, filled);
    }
  }

  fill(x, y, color) {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return;
    const start = (y * this.width + x) * 4;
    const target = this.data.slice(start, start + 4);
    if (target.every((c, i) => c === color[i])) return;
    const stack = [y * this.width + x];
    const visited = new Uint8Array(this.width * this.height);
    while (stack.length) {
      const index = stack.pop();
      if (visited[index]) continue;
      visited[index] = 1;
      const offset = index * 4;
      if (!target.every((c, i) => this.data[offset + i] === c)) continue;
      this.data.set(color, offset);
      const px = index % this.width;
      const py = Math.floor(index / this.width);
      if (px > 0) stack.push(index - 1);
      if (px < this.width - 1) stack.push(index + 1);
      if (py > 0) stack.push(index - this.width);
      if (py < this.height - 1) stack.push(index + this.width);
    }
  }

  flipHorizontal() {
    const w = this.width;
    const h = this.height;
    const half = Math.floor(w / 2);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < half; x++) {
        const a = (y * w + x) * 4;
        const b = (y * w + (w - 1 - x)) * 4;
        for (let k = 0; k < 4; k++) {
          const tmp = this.data[a + k];
          this.data[a + k] = this.data[b + k];
          this.data[b + k] = tmp;
        }
      }
    }
  }

  flipVertical() {
    const w = this.width;
    const h = this.height;
    const rowLen = w * 4;
    const temp = new Uint8ClampedArray(rowLen);
    const half = Math.floor(h / 2);
    for (let y = 0; y < half; y++) {
      const topOff = y * rowLen;
      const botOff = (h - 1 - y) * rowLen;
      temp.set(this.data.subarray(topOff, topOff + rowLen));
      this.data.copyWithin(topOff, botOff, botOff + rowLen);
      this.data.set(temp, botOff);
    }
  }

  shift(dx = 0, dy = 0) {
    const sx = Math.round(dx);
    const sy = Math.round(dy);
    if (!sx && !sy) return;
    const w = this.width;
    const h = this.height;
    const next = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      const ny = y + sy;
      if (ny < 0 || ny >= h) continue;
      for (let x = 0; x < w; x++) {
        const nx = x + sx;
        if (nx < 0 || nx >= w) continue;
        const src = (y * w + x) * 4;
        const dst = (ny * w + nx) * 4;
        next[dst] = this.data[src];
        next[dst + 1] = this.data[src + 1];
        next[dst + 2] = this.data[src + 2];
        next[dst + 3] = this.data[src + 3];
      }
    }
    this.data.set(next);
  }

  resizeNearest(newWidth, newHeight = newWidth) {
    const nw = Math.max(1, Math.round(newWidth));
    const nh = Math.max(1, Math.round(newHeight));
    const out = new PixelSurface(nw, nh);
    for (let y = 0; y < nh; y++) {
      const sy = Math.min(this.height - 1, Math.floor((y * this.height) / nh));
      for (let x = 0; x < nw; x++) {
        const sx = Math.min(this.width - 1, Math.floor((x * this.width) / nw));
        const src = (sy * this.width + sx) * 4;
        const dst = (y * nw + x) * 4;
        out.data[dst] = this.data[src];
        out.data[dst + 1] = this.data[src + 1];
        out.data[dst + 2] = this.data[src + 2];
        out.data[dst + 3] = this.data[src + 3];
      }
    }
    return out;
  }
}

export function rgba(hex) {
  const s = String(hex || '#000000').trim();
  if (/^#[0-9a-f]{3}$/i.test(s)) {
    return [
      parseInt(s[1] + s[1], 16),
      parseInt(s[2] + s[2], 16),
      parseInt(s[3] + s[3], 16),
      255,
    ];
  }
  return [
    parseInt(s.slice(1, 3), 16) || 0,
    parseInt(s.slice(3, 5), 16) || 0,
    parseInt(s.slice(5, 7), 16) || 0,
    255,
  ];
}

export function rgbaToHex(c) {
  const to2 = (n) => Math.max(0, Math.min(255, Math.round(n || 0))).toString(16).padStart(2, '0');
  return '#' + to2(c[0]) + to2(c[1]) + to2(c[2]);
}

export function packHorizontalStrip(frames) {
  const list = Array.isArray(frames) && frames.length ? frames : [new PixelSurface(32, 32)];
  const fw = list[0].width;
  const fh = list[0].height;
  const count = Math.max(1, Math.min(8, list.length));
  const out = new PixelSurface(fw * count, fh);
  for (let idx = 0; idx < count; idx++) {
    const f = list[idx].width === fw && list[idx].height === fh ? list[idx] : list[idx].resizeNearest(fw, fh);
    for (let y = 0; y < fh; y++) {
      const srcOff = y * fw * 4;
      const dstOff = (y * out.width + idx * fw) * 4;
      out.data.set(f.data.subarray(srcOff, srcOff + fw * 4), dstOff);
    }
  }
  return out;
}

export function unpackHorizontalStrip(stripSurface, frameCount = 1) {
  const count = Math.max(1, Math.min(8, Math.round(frameCount || 1)));
  if (count === 1 || stripSurface.width < count) {
    return [stripSurface.clone()];
  }
  const fw = Math.max(1, Math.floor(stripSurface.width / count));
  const fh = stripSurface.height;
  const frames = [];
  for (let idx = 0; idx < count; idx++) {
    const frame = new PixelSurface(fw, fh);
    for (let y = 0; y < fh; y++) {
      const srcOff = (y * stripSurface.width + idx * fw) * 4;
      const dstOff = y * fw * 4;
      frame.data.set(stripSurface.data.subarray(srcOff, srcOff + fw * 4), dstOff);
    }
    frames.push(frame);
  }
  return frames;
}

export function tintOnionSkin(surface, r = 255, g = 110, b = 150, maxAlpha = 76) {
  const len = surface.width * surface.height * 4;
  const out = new Uint8ClampedArray(len);
  for (let i = 0; i < len; i += 4) {
    const a = surface.data[i + 3];
    if (a > 0) {
      out[i] = Math.round(surface.data[i] * 0.35 + r * 0.65);
      out[i + 1] = Math.round(surface.data[i + 1] * 0.35 + g * 0.65);
      out[i + 2] = Math.round(surface.data[i + 2] * 0.35 + b * 0.65);
      out[i + 3] = Math.round((a / 255) * maxAlpha);
    }
  }
  return out;
}

import decodeJpeg from "jpeg-js/lib/decoder";

import { FACEFINDER_B64 } from "./facefinder";

/**
 * Finding a face in a small photo, in plain JavaScript, so it runs the same in Expo Go
 * and in a build, on any phone.
 *
 * It is pico (Nenad Markus, MIT; https://github.com/nenadmarkus/picojs): a cascade of
 * pixel-comparison trees, small and fast. It answers only where a face is and how
 * big; no eyes, no mouth, no tracking. On a 160-pixel-wide picture it takes a few
 * milliseconds (see SELFIE), so a cheap phone can look several times a second.
 */

/** A face: centre and side (a square), each as a fraction of the picture's width or height; and how sure. */
export type FoundFace = { x: number; y: number; size: number; score: number };

type Classify = (r: number, c: number, s: number, pixels: Uint8Array, ldim: number) => number;

/** pico.unpack_cascade, typed. */
function unpackCascade(bytes: Uint8Array): Classify {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let p = 8; // the version number and training data come first
  const tdepth = view.getInt32(p, true);
  p += 4;
  const ntrees = view.getInt32(p, true);
  p += 4;
  const leaves = 2 ** tdepth;
  const tcodes = new Int8Array(ntrees * 4 * leaves);
  const tpreds = new Float32Array(ntrees * leaves);
  const thresh = new Float32Array(ntrees);
  for (let t = 0; t < ntrees; t++) {
    // The binary tests in the internal nodes (the first four of each tree are unused).
    const codes = 4 * leaves - 4;
    for (let i = 0; i < codes; i++) tcodes[t * 4 * leaves + 4 + i] = (bytes[p + i]! << 24) >> 24;
    p += codes;
    for (let i = 0; i < leaves; i++) {
      tpreds[t * leaves + i] = view.getFloat32(p, true);
      p += 4;
    }
    thresh[t] = view.getFloat32(p, true);
    p += 4;
  }
  return (r, c, s, pixels, ldim) => {
    r *= 256;
    c *= 256;
    let root = 0;
    let o = 0;
    for (let i = 0; i < ntrees; i++) {
      let idx = 1;
      for (let j = 0; j < tdepth; j++) {
        const a = pixels[((r + tcodes[root + 4 * idx]! * s) >> 8) * ldim + ((c + tcodes[root + 4 * idx + 1]! * s) >> 8)]!;
        const b = pixels[((r + tcodes[root + 4 * idx + 2]! * s) >> 8) * ldim + ((c + tcodes[root + 4 * idx + 3]! * s) >> 8)]!;
        idx = 2 * idx + (a <= b ? 1 : 0);
      }
      o += tpreds[leaves * i + idx - leaves]!;
      if (o <= thresh[i]!) return -1;
      root += 4 * leaves;
    }
    return o - thresh[ntrees - 1]!;
  };
}

/** Base64 to bytes, without depending on atob being there. */
function fromBase64(b64: string): Uint8Array {
  const table = new Uint8Array(128);
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  for (let i = 0; i < chars.length; i++) table[chars.charCodeAt(i)] = i;
  const clean = b64.replace(/[^A-Za-z0-9+/]/g, "");
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let o = 0;
  for (let i = 0; i + 3 < clean.length + 3; i += 4) {
    const n = (table[clean.charCodeAt(i)]! << 18) | (table[clean.charCodeAt(i + 1)]! << 12) | (table[clean.charCodeAt(i + 2)]! << 6) | table[clean.charCodeAt(i + 3)]!;
    if (o < out.length) out[o++] = (n >> 16) & 255;
    if (o < out.length) out[o++] = (n >> 8) & 255;
    if (o < out.length) out[o++] = n & 255;
  }
  return out;
}

let classify: Classify | null = null;
function cascade(): Classify {
  classify ??= unpackCascade(fromBase64(FACEFINDER_B64));
  return classify;
}

/** Unpack the cascade ahead of the first look, so that look is not the slow one. */
export function warmFaceFinder(): void {
  cascade();
}

/** pico.cluster_detections: neighbouring hits merged into one face each. */
function cluster(dets: number[][], iou: number): number[][] {
  dets.sort((a, b) => b[3]! - a[3]!);
  const overlap = (d1: number[], d2: number[]) => {
    const [r1, c1, s1] = d1 as [number, number, number];
    const [r2, c2, s2] = d2 as [number, number, number];
    const or = Math.max(0, Math.min(r1 + s1 / 2, r2 + s2 / 2) - Math.max(r1 - s1 / 2, r2 - s2 / 2));
    const oc = Math.max(0, Math.min(c1 + s1 / 2, c2 + s2 / 2) - Math.max(c1 - s1 / 2, c2 - s2 / 2));
    return (or * oc) / (s1 * s1 + s2 * s2 - or * oc);
  };
  const taken = new Array<boolean>(dets.length).fill(false);
  const out: number[][] = [];
  for (let i = 0; i < dets.length; i++) {
    if (taken[i]) continue;
    let r = 0;
    let c = 0;
    let s = 0;
    let q = 0;
    let n = 0;
    for (let j = i; j < dets.length; j++) {
      if (overlap(dets[i]!, dets[j]!) > iou) {
        taken[j] = true;
        r += dets[j]![0]!;
        c += dets[j]![1]!;
        s += dets[j]![2]!;
        q += dets[j]![3]!;
        n++;
      }
    }
    out.push([r / n, c / n, s / n, q]);
  }
  return out;
}

/** How hard to look. The defaults are pico's own; SELFIE is tuned for one big face. */
export type FindOptions = {
  /** How sure a face must be (the summed score of the windows that found it). */
  minScore?: number;
  /** The smallest face looked for, as a fraction of the shorter side. */
  minSize?: number;
  /** Each window size is this many times the last. */
  scaleStep?: number;
  /** Windows are moved this fraction of their size at a time. */
  shift?: number;
};

/**
 * For the profile-photo camera: one face, filling much of a small frame. Coarser steps
 * and no small faces make a look about two and a half times cheaper than pico's
 * defaults (about 10 ms with no JIT, as on a phone's Hermes, against 24); measured on
 * selfie framings it still finds the face where it is, and nothing in shirts, lettering
 * or a blank wall. It can miss a face cut off at the frame's edge, which only ever
 * affects the "to the middle" hint, never the green.
 */
export const SELFIE: FindOptions = { minScore: 10, minSize: 0.25, scaleStep: 1.2, shift: 0.12 };

/** Faces in grey pixels (one byte each, row by row), strongest first. */
export function findFacesInGrey(pixels: Uint8Array, width: number, height: number, options: FindOptions = {}): FoundFace[] {
  const { minScore = 25, minSize = 0.18, scaleStep = 1.1, shift = 0.1 } = options;
  const run = cascade();
  const dets: number[][] = [];
  const minsize = Math.max(20, Math.round(Math.min(width, height) * minSize));
  const maxsize = Math.min(width, height);
  for (let scale = minsize; scale <= maxsize; scale *= scaleStep) {
    const step = Math.max(shift * scale, 1) >> 0;
    const offset = (scale / 2 + 1) >> 0;
    for (let r = offset; r <= height - offset; r += step) {
      for (let c = offset; c <= width - offset; c += step) {
        const q = run(r, c, scale, pixels, width);
        if (q > 0) dets.push([r, c, scale, q]);
      }
    }
  }
  return cluster(dets, 0.2)
    .filter((d) => d[3]! >= minScore)
    .map(([r, c, s, q]) => ({ x: c! / width, y: r! / height, size: s! / width, score: q! }));
}

/** Faces in a JPEG given as base64 (a small one: about 100 pixels wide is plenty for a selfie). */
export function findFaces(jpegBase64: string, options?: FindOptions): { faces: FoundFace[]; width: number; height: number } {
  const img = decodeJpeg(fromBase64(jpegBase64), { useTArray: true, formatAsRGBA: true });
  const { width, height, data } = img;
  const grey = new Uint8Array(width * height);
  for (let i = 0, p = 0; i < grey.length; i++, p += 4) {
    // The same weights pico's own demo uses.
    grey[i] = (2 * data[p]! + 7 * data[p + 1]! + data[p + 2]!) / 10;
  }
  return { faces: findFacesInGrey(grey, width, height, options), width, height };
}

/*
 * READING A FACE ON THE TABLET (v2.68.0).
 *
 * The face-api library and its three models are served by THIS server under
 * /face/<version>/ (copied there by vite.config.js) and loaded only when a
 * device has face recognition switched on - nothing comes off the internet,
 * and no other page downloads a byte of it.
 *
 * What leaves the tablet is 128 numbers describing the face. The matching is
 * done on the server, so the tablet never holds anybody's saved face.
 */
/* global __FACE_BASE__ */
import { BLINK, yawOf } from '../../shared/liveness.js';
let loading = null;

export function loadFaceEngine() {
  if (!loading) {
    loading = (async () => {
      const faceapi = await import(/* @vite-ignore */ `${__FACE_BASE__}/face-api.esm.js`);
      try {
        await faceapi.tf.setBackend('webgl');
        await faceapi.tf.ready();
      } catch {
        await faceapi.tf.setBackend('cpu');
        await faceapi.tf.ready();
      }
      const models = `${__FACE_BASE__}/model`;
      await Promise.all([
        faceapi.nets.tinyFaceDetector.loadFromUri(models),
        faceapi.nets.faceLandmark68Net.loadFromUri(models),
        faceapi.nets.faceRecognitionNet.loadFromUri(models),
      ]);
      return faceapi;
    })().catch((err) => {
      loading = null; // a failed load can be tried again
      throw err;
    });
  }
  return loading;
}

/**
 * One face in this picture (a video, canvas or image), or null. A face too
 * small to read well - somebody far behind the person at the tablet - is
 * ignored rather than read badly. Also says how far the head is turned and
 * where the face is, for the liveness check (shared/liveness.js). The 128
 * numbers are the slow part, so `descriptor: false` skips them while only
 * watching a head turn. `patches: true` adds the eye areas for the blink.
 */
let grid = null;
function sample(input, cx, cy, w, h) {
  if (!grid) {
    grid = document.createElement('canvas');
    grid.width = BLINK.w;
    grid.height = BLINK.h;
  }
  const g = grid.getContext('2d', { willReadFrequently: true });
  g.drawImage(input, cx - w / 2, cy - h / 2, w, h, 0, 0, BLINK.w, BLINK.h);
  const data = g.getImageData(0, 0, BLINK.w, BLINK.h).data;
  const out = [];
  for (let i = 0; i < data.length; i += 4) out.push(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]);
  return out;
}

/**
 * The two eye areas and the nose area as small grey grids, for the blink
 * (shared/liveness.js). Sized off the eyes, so a face nearer the camera gives
 * the same grid, and divided by the nose area's own brightness, so a light
 * switched on in between is not read as anything.
 */
function patchesOf(input, points) {
  const eye = (from) => {
    const e = points.slice(from, from + 6);
    return {
      x: e.reduce((s, p) => s + p.x, 0) / 6,
      y: e.reduce((s, p) => s + p.y, 0) / 6,
      w: Math.hypot(e[3].x - e[0].x, e[3].y - e[0].y),
    };
  };
  const left = eye(36);
  const right = eye(42);
  const w = (left.w + right.w) / 2;
  if (!(w > 4)) return null;
  const face = sample(input, points[30].x, points[30].y, w * 1.5, w * 0.75);
  const mean = face.reduce((s, v) => s + v, 0) / face.length || 1;
  const norm = (list) => list.map((v) => v / mean);
  return {
    eyes: norm([...sample(input, left.x, left.y, w * 1.5, w * 0.75), ...sample(input, right.x, right.y, w * 1.5, w * 0.75)]),
    face: norm(face),
  };
}

let still = null;
/* One frame, held still. A video moves on while the model is thinking, so
   the eye pixels must come from the SAME frame the landmarks were found on -
   cutting them from a later frame read a face swapped in front of the camera
   as a blink. */
function freeze(video) {
  if (!still) still = document.createElement('canvas');
  still.width = video.videoWidth;
  still.height = video.videoHeight;
  still.getContext('2d', { willReadFrequently: true }).drawImage(video, 0, 0);
  return still;
}

export async function readFace(input, { minSize = 90, descriptor = true, patches = false } = {}) {
  const faceapi = await loadFaceEngine();
  if (patches && input && 'videoWidth' in input) {
    if (!input.videoWidth) return null;
    input = freeze(input);
  }
  let task = faceapi
    .detectSingleFace(input, new faceapi.TinyFaceDetectorOptions({ inputSize: 320, scoreThreshold: 0.5 }))
    .withFaceLandmarks();
  if (descriptor) task = task.withFaceDescriptor();
  const found = await task;
  if (!found) return null;
  const box = found.detection.box;
  if (Math.min(box.width, box.height) < minSize) return null;
  return {
    descriptor: descriptor ? Array.from(found.descriptor) : null,
    score: found.detection.score,
    box: { x: box.x, y: box.y, width: box.width, height: box.height },
    yaw: yawOf(found.landmarks.positions),
    patches: patches ? patchesOf(input, found.landmarks.positions) : null,
  };
}

/** The face in a photo already taken (the PIN path), or null. */
export async function readFaceFromBlob(blob) {
  const bitmap = await createImageBitmap(blob);
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  canvas.getContext('2d').drawImage(bitmap, 0, 0);
  return readFace(canvas, { minSize: 60 });
}

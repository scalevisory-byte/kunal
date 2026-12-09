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
import { yawOf } from '../../shared/liveness.js';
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
 * watching a head turn.
 */
export async function readFace(input, { minSize = 90, descriptor = true } = {}) {
  const faceapi = await loadFaceEngine();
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

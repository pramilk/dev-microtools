import type { FaceLandmarker } from '@mediapipe/tasks-vision';
// The runtime is served from this site, not from a CDN. These imports only give its address;
// nothing is downloaded until `detectFaces` is first called.
import wasmBinaryPath from '../../../node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_internal.wasm?url';
import wasmLoaderPath from '../../../node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_internal.js?url';
import { type FaceFacts, faceFacts } from '../../lib/tools/passportPhoto';

const MODEL_URL = '/models/face_landmarker.task';

let landmarker: Promise<FaceLandmarker> | null = null;

function load(): Promise<FaceLandmarker> {
  landmarker ??= import('@mediapipe/tasks-vision').then(({ FaceLandmarker }) =>
    FaceLandmarker.createFromOptions(
      { wasmLoaderPath, wasmBinaryPath },
      {
        baseOptions: { modelAssetPath: MODEL_URL, delegate: 'CPU' },
        runningMode: 'IMAGE',
        numFaces: 3,
        outputFaceBlendshapes: true,
        outputFacialTransformationMatrixes: true,
      }
    )
  );
  // A failed load must not be remembered, or trying again could never work.
  landmarker.catch(() => {
    landmarker = null;
  });
  return landmarker;
}

export interface Detected {
  count: number;
  /** The largest face, or null when there is none. */
  face: FaceFacts | null;
}

/** Finds faces on this device. The picture is not sent anywhere. */
export async function detectFaces(image: HTMLCanvasElement): Promise<Detected> {
  const result = (await load()).detect(image);
  const faces = result.faceLandmarks.map((points, i) => {
    const blend = new Map((result.faceBlendshapes[i]?.categories ?? []).map((c) => [c.categoryName, c.score]));
    return faceFacts(points, blend, result.facialTransformationMatrixes[i]?.data ?? null, image.width, image.height);
  });
  const size = (f: FaceFacts) => f.chin.y - f.eyes[0].y;
  const [largest = null] = faces.filter((f): f is FaceFacts => f !== null).sort((a, b) => size(b) - size(a));
  return { count: faces.length, face: largest };
}

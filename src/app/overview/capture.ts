/**
 * A picture of the 3D overview, for Export. The overview registers how to take one while it is
 * on screen; this module is tiny so the export dialog does not pull three.js into the main bundle.
 */
let capture: (() => Promise<Blob | null>) | undefined;

export function setOverviewCapture(fn: (() => Promise<Blob | null>) | undefined) {
  capture = fn;
}

export function captureOverview(): Promise<Blob | null> {
  return capture ? capture() : Promise.resolve(null);
}

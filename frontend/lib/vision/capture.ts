// Screen Sage capture helpers.
//
// The privacy fence lives here: we grab a SINGLE still frame via the browser's consent-gated
// Screen Capture API, then stop sharing immediately. The full frame stays in this tab's memory;
// only the rectangle the user lassoes (cropRegion) is ever handed back to be sent to the local
// vision model. Nothing is streamed or persisted.

export type CaptureFrame = { canvas: HTMLCanvasElement; width: number; height: number };
export type Crop = { dataUrl: string; base64: string; width: number; height: number };

type FrameCallbackVideo = HTMLVideoElement & {
  requestVideoFrameCallback?: (cb: () => void) => number;
};

export function supportsCapture(): boolean {
  return typeof navigator !== "undefined" && !!navigator.mediaDevices?.getDisplayMedia;
}

function waitForFrame(video: FrameCallbackVideo): Promise<void> {
  return new Promise((resolve) => {
    if (typeof video.requestVideoFrameCallback === "function") {
      video.requestVideoFrameCallback(() => resolve());
    } else {
      // Fallback: two rAFs to let the first frame paint.
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
    }
  });
}

/** Prompt the user to share a screen/window, grab ONE full-resolution still, then stop sharing. */
export async function captureScreenFrame(): Promise<CaptureFrame> {
  const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
  try {
    const track = stream.getVideoTracks()[0];
    const video = document.createElement("video") as FrameCallbackVideo;
    video.srcObject = stream;
    video.muted = true;
    await video.play();
    await waitForFrame(video);

    const s = track.getSettings();
    const w = video.videoWidth || s.width || window.innerWidth;
    const h = video.videoHeight || s.height || window.innerHeight;
    if (w < 1 || h < 1) throw new Error("Couldn't read the captured frame size — please try again.");

    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas 2D is unavailable in this browser.");
    ctx.drawImage(video, 0, 0, w, h);

    video.pause();
    video.srcObject = null;
    return { canvas, width: w, height: h };
  } finally {
    // Stop sharing the moment we have our still — the OS "sharing" indicator goes dark.
    stream.getTracks().forEach((t) => t.stop());
  }
}

/** Crop a region (in SOURCE image pixels) from the frozen frame, downscaled to maxDim, as PNG. */
export function cropRegion(
  source: HTMLCanvasElement,
  region: { x: number; y: number; w: number; h: number },
  maxDim = 1600,
): Crop {
  const sx = Math.max(0, Math.round(region.x));
  const sy = Math.max(0, Math.round(region.y));
  const sw = Math.max(1, Math.min(source.width - sx, Math.round(region.w)));
  const sh = Math.max(1, Math.min(source.height - sy, Math.round(region.h)));

  const scale = Math.min(1, maxDim / Math.max(sw, sh));
  const dw = Math.max(1, Math.round(sw * scale));
  const dh = Math.max(1, Math.round(sh * scale));

  const out = document.createElement("canvas");
  out.width = dw;
  out.height = dh;
  const ctx = out.getContext("2d");
  if (!ctx) throw new Error("Canvas 2D is unavailable in this browser.");
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(source, sx, sy, sw, sh, 0, 0, dw, dh);

  const dataUrl = out.toDataURL("image/png");
  const base64 = dataUrl.slice(dataUrl.indexOf(",") + 1);
  return { dataUrl, base64, width: dw, height: dh };
}

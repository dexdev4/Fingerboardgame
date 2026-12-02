// Recording a video with the device camera (getUserMedia + MediaRecorder).

/** Best supported recording format: MP4 (H.264) where available, otherwise WebM. */
export function recordingMime() {
  const options = ["video/mp4;codecs=avc1", "video/mp4", "video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"];
  return options.find((m) => typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(m)) || "";
}

/**
 * Open the camera. facing: "user" (front) or "environment" (back).
 * Asks for 720p at 30 fps; the camera may give something close.
 */
export async function openCamera(facing = "environment") {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error("This device can't open the camera here.");
  return navigator.mediaDevices.getUserMedia({
    audio: false,
    video: { facingMode: facing, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } },
  });
}

export function stopStream(stream) {
  stream?.getTracks().forEach((t) => t.stop());
}

/** Start recording a stream; returns { stop(): Promise<Blob>, mime }. */
export function startRecording(stream) {
  const mime = recordingMime();
  const rec = new MediaRecorder(stream, mime ? { mimeType: mime, videoBitsPerSecond: 6_000_000 } : undefined);
  const chunks = [];
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  rec.start(500);
  return {
    mime: rec.mimeType || mime,
    stop: () => new Promise((resolve) => {
      rec.onstop = () => resolve(new Blob(chunks, { type: rec.mimeType || mime || "video/webm" }));
      rec.stop();
    }),
  };
}

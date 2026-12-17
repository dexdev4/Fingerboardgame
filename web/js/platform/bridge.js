// Saving and sharing exported files.
//  - Inside the Android app: the native side (AndroidBridge) shows the system "Save to…" picker
//    or the share sheet. Files cross the bridge in base64 chunks (JS strings can't be huge).
//  - In a browser: a normal download, or the Web Share API where available.

const CHUNK = 512 * 1024; // bytes per bridge call
const pending = new Map();

/** Called by the Android side when a save/share finishes: (id, ok, message). */
window.__pmBridgeDone = (id, ok, message) => {
  const p = pending.get(id);
  if (!p) return;
  pending.delete(id);
  ok ? p.resolve(message) : p.reject(new Error(message || "Cancelled"));
};

export const inAndroidApp = () => typeof window.AndroidBridge !== "undefined";

function toBytes(data) {
  if (data instanceof Blob) return data.arrayBuffer().then((b) => new Uint8Array(b));
  if (typeof data === "string") return Promise.resolve(new TextEncoder().encode(data));
  return Promise.resolve(data instanceof Uint8Array ? data : new Uint8Array(data));
}

function base64(bytes) {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

async function viaAndroid(action, name, mime, data) {
  const bytes = await toBytes(data);
  const id = window.AndroidBridge.begin(name, mime);
  for (let o = 0; o < bytes.length; o += CHUNK) window.AndroidBridge.append(id, base64(bytes.subarray(o, o + CHUNK)));
  const done = new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
  window.AndroidBridge.finish(id, action);
  return done;
}

/** Save a file (Android: "Save to…" picker; browser: download). */
export async function saveFile(name, mime, data) {
  if (inAndroidApp()) return viaAndroid("save", name, mime, data);
  const bytes = await toBytes(data);
  const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
  return "downloaded";
}

/** Can files be shared to other apps from here? */
export function canShare() {
  return inAndroidApp() || (typeof navigator.canShare === "function" && navigator.canShare({ files: [new File([""], "a.txt", { type: "text/plain" })] }));
}

/** Share a file to another app (social, messaging, cloud drives...). */
export async function shareFile(name, mime, data) {
  if (inAndroidApp()) return viaAndroid("share", name, mime, data);
  const bytes = await toBytes(data);
  await navigator.share({ files: [new File([bytes], name, { type: mime })], title: name });
  return "shared";
}

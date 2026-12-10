// Small per-device preferences (the chosen preview character). Storage can be unavailable
// (private mode, cleared data), so every access falls back to the default.

export function getPref(key, fallback) {
  try {
    return localStorage.getItem(`pocketmocap.${key}`) ?? fallback;
  } catch {
    return fallback;
  }
}

export function setPref(key, value) {
  try {
    localStorage.setItem(`pocketmocap.${key}`, value);
  } catch {
    // Not remembered; fine.
  }
}

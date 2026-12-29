// What kind of device and browser this is.

export const isIos =
  /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

/** Material is Android's word. On Apple's devices the app calls the same Tinted. */
export const isApple = isIos || /^Mac/.test(navigator.platform);

/** Windows has no pictures for flags, only their two letters. Firefox brings its own. */
export const showsFlags = !/Windows/.test(navigator.userAgent) || /Firefox\//.test(navigator.userAgent);

export const installed = () =>
  matchMedia("(display-mode: standalone)").matches || (navigator as any).standalone === true;

/**
 * The web app manifest. With a join code, the installed app starts at /?join=<code>. mode is the phone's light or dark:
 * an installed app colors the phone's status bar and navigation bar from here (Firefox only from here), so they match
 * the page's background instead of showing a stray band (a green bar on top, a white one at the bottom). With code
 * "here", there is no start address: an iPhone then installs the page's own, with the invite's code after #
 * (docs/ENCRYPTION.md, "Joining").
 */
export function manifestFor(code: string, mode = "light", page = "") {
  // page: its color in the theme picked
  const bg = /^[0-9a-f]{6}$/i.test(page) ? `#${page}` : mode === "dark" ? "#19191c" : "#f9f8f4";
  const join = code !== "here" && /^[A-Za-z0-9]{4,20}$/.test(code) ? code.toUpperCase() : "";
  return {
    name: "7day Pantry",
    short_name: "7day Pantry",
    id: "/",
    start_url: code === "here" ? undefined : join ? `/?join=${join}` : "/",
    scope: "/",
    display: "standalone",
    background_color: bg,
    theme_color: bg,
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}

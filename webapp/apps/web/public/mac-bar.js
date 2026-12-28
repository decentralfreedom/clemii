// The note about the Mac app stays away for six hours once it was closed: set before the first paint, so it
// never flashes. src/tools/audio-to-text/MacBar.tsx knows the same key and time.
try { if (Date.now() - Number(localStorage.getItem("clemii.mac-bar")) < 6 * 60 * 60 * 1000) document.documentElement.dataset.macBar = "closed"; } catch { /* no storage: the note shows */ }

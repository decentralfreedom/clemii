// The note about the Mac app stays away once it was closed: set before the first paint, so it never flashes.
try { if (localStorage.getItem("clemii.mac-bar") === "closed") document.documentElement.dataset.macBar = "closed"; } catch { /* no storage: the note shows */ }

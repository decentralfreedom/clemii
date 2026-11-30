import { m } from "../paraglide/messages";
import "./mascot.css";
import listening from "../media/mascot/clemii-listening.webp";
import sad from "../media/mascot/clemii-sad.webp";
import avatar from "../media/mascot/clemii-avatar.webp";
import bigAvatar from "../media/mascot/big-avatar.webp";
import peeking from "../media/mascot/clemii-peeking-soft.webp";
import grip from "../media/mascot/clemii-grip-soft.webp";

export type MascotState = "listening" | "sad";

const descriptions: Record<MascotState, () => string> = {
  listening: m.mascot_listening,
  sad: m.mascot_sad,
};
const pictures: Record<MascotState, string> = { listening, sad };

/** A character in the editorial artwork, never a live microphone or app control. */
export function ClemiiMascot({ state }: { state: MascotState }) {
  return <div className={`clemii-mascot clemii-mascot-${state}`} role="img" aria-label={descriptions[state]()}>
    <ClemiiMascotArtwork state={state} />
  </div>;
}

/**
 * clemii, the little brother of the hero's pair: the hero's own 3D figure, stood up, posed and
 * photographed (scripts/generate-mascot.ts), so the page shows him without a second 3D scene.
 * `peeking` is him looking over a ledge, toned down to sit in the marble collage.
 */
export function ClemiiMascotArtwork({ state, peeking: over = false }: { state: MascotState; peeking?: boolean }) {
  return <img className="mascot-fallback" src={over ? peeking : pictures[state]} width="800" height="760" alt="" decoding="async" />;
}

/**
 * His profile picture, or his big brother's: head and shoulders on the logo's globe, cut to a
 * circle. The caller sets its size; the 256-pixel picture stays sharp at three times 85px.
 */
export function ClemiiAvatar({ label, className = "", brother = "clemii" }: { label?: string; className?: string; brother?: "clemii" | "big" }) {
  return <span className={`clemii-avatar ${className}`.trim()} role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
    <img src={brother === "big" ? bigAvatar : avatar} width="256" height="256" alt="" decoding="async" />
  </span>;
}

/** His hands alone, in the peeking picture's own frame: laid over the artwork that hides his body. */
export function ClemiiMascotGrip() {
  return <img src={grip} width="800" height="760" alt="" decoding="async" />;
}

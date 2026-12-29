// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// The tape: sound as a row of bars with one orange needle that always marks "now". Orange is used
// for nothing else on this page.
import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import type { VoiceLine } from "../../mic-test/instrument";
import { m } from "../../paraglide/messages";
import { soundRate, type Sound } from "../../meetings/store";
import { clockTime } from "./formats";

const pitch = 5;

/** The loudest sample behind each bar, as a share of the loudest bar. */
export function tapeBars(samples: Sound, count: number) {
  const bars = new Float32Array(count), step = samples.length / count;
  let most = 0;
  for (let bar = 0; bar < count; bar++) {
    let peak = 0;
    for (let at = Math.floor(bar * step); at < (bar + 1) * step; at++) peak = Math.max(peak, Math.abs(samples[at] ?? 0));
    bars[bar] = peak;
    most = Math.max(most, peak);
  }
  // A quiet recording fills the tape too; silence stays a row of dots.
  return bars.map((peak) => most > 32 ? (peak / most) ** 0.7 : 0);
}

/** The recording as a slider. `place` moves the needle without rendering anything again. */
export function Tape({ samples, place, onSeek, onDrag, tintAt }: {
  samples: Sound; place: RefObject<((seconds: number) => void) | undefined>; onSeek: (seconds: number) => void; onDrag: (seconds: number) => void;
  /** The colour of whoever speaks at a time. */
  tintAt?: (seconds: number) => string | undefined;
}) {
  const root = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const seconds = samples.length / soundRate;
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(Math.round(entry!.contentRect.width)));
    observer.observe(root.current!);
    return () => observer.disconnect();
  }, []);
  const bars = useMemo(() => tapeBars(samples, Math.floor(width / pitch)), [samples, width]);
  // One path for each colour: a path for every bar would be hundreds.
  const paths = new Map<string, string>();
  bars.forEach((level, index) => {
    const half = Math.max(0.5, level * 26), tint = tintAt?.((index + 0.5) / bars.length * seconds) ?? "var(--ton-voice)";
    paths.set(tint, `${paths.get(tint) ?? ""}M${index * pitch + 2.5} ${28 - half}V${28 + half}`);
  });
  const lines = [...paths].map(([tint, path]) => <path key={tint} d={path} style={{ stroke: tint }} />);
  const now = useRef(0);
  useEffect(() => {
    place.current = (at) => {
      now.current = at;
      const box = root.current;
      if (!box) return;
      box.style.setProperty("--at", `${Math.min(100, at / seconds * 100)}%`);
      box.setAttribute("aria-valuenow", String(Math.floor(at)));
      box.setAttribute("aria-valuetext", clockTime(at));
    };
    place.current(Math.min(now.current, seconds));
    return () => { place.current = undefined; };
  }, [place, seconds]);
  const under = (clientX: number) => {
    const box = root.current!.getBoundingClientRect();
    return Math.min(1, Math.max(0, (clientX - box.left) / box.width)) * seconds;
  };
  return <div ref={root} className="ton-tape" role="slider" tabIndex={0} aria-label={m.ton_position()} aria-valuemin={0} aria-valuemax={Math.floor(seconds)} aria-valuenow={0}
    onPointerDown={(event) => { event.currentTarget.setPointerCapture(event.pointerId); onDrag(under(event.clientX)); }}
    onPointerMove={(event) => { if (event.currentTarget.hasPointerCapture(event.pointerId)) onDrag(under(event.clientX)); }}
    onPointerUp={(event) => onSeek(under(event.clientX))}
    onPointerCancel={() => onSeek(now.current)}
    onKeyDown={(event) => {
      const by = { ArrowRight: 5, ArrowUp: 5, ArrowLeft: -5, ArrowDown: -5 }[event.key];
      const to = event.key === "Home" ? 0 : event.key === "End" ? seconds : by === undefined ? undefined : now.current + by;
      if (to === undefined) return;
      event.preventDefault();
      onSeek(Math.min(seconds, Math.max(0, to)));
    }}>
    <svg className="ton-tape-far" aria-hidden="true">{lines}</svg>
    <svg className="ton-tape-near" aria-hidden="true">{lines}</svg>
    <i className="ton-needle" />
  </div>;
}

/** Draws the voice running into the needle, with a dotted line for what is still to be said. */
export function drawLiveTape(canvas: HTMLCanvasElement | null, line: VoiceLine, glide: boolean) {
  if (!canvas?.clientWidth) return;
  const ratio = Math.min(2, devicePixelRatio || 1), width = canvas.clientWidth, height = canvas.clientHeight;
  if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) { canvas.width = Math.round(width * ratio); canvas.height = Math.round(height * ratio); }
  const context = canvas.getContext("2d");
  if (!context) return;
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  context.clearRect(0, 0, width, height);
  const needle = Math.round(width * 0.72), middle = height / 2 + 4, phase = glide ? line.phase : 0;
  context.lineCap = "round";
  context.lineWidth = 2.6;
  context.strokeStyle = "#86a9ff";
  context.beginPath();
  for (let back = 0; back < line.shown.length; back++) {
    const x = needle - 4 - (back + phase) * 6;
    if (x < 0) break;
    const half = 1 + line.shown[line.shown.length - 1 - back]! * (height / 2 - 14);
    context.moveTo(x, middle - half);
    context.lineTo(x, middle + half);
  }
  context.stroke();
  context.fillStyle = "#5a5a5e";
  for (let x = needle + 10; x < width; x += 6) context.fillRect(x, middle - 1, 2, 2);
  context.fillStyle = "#ff4f00";
  context.fillRect(needle - 1.5, 8, 3, height - 8);
  context.beginPath();
  context.arc(needle, 8, 7, 0, Math.PI * 2);
  context.fill();
}

const frac = (value: number) => { const wave = Math.sin(value * 127.1) * 43758.5; return wave - Math.floor(wave); };

/**
 * The opening picture: a meeting on three lines, one for each person. Their sound runs into the
 * needle and leaves it as their words. Decoration only. Each turn is a column as wide as its
 * sentence, so the lines stay in step without measuring anything.
 */
export function Meeting() {
  const people = ["Jana", "Emre", "Sofia"];
  const turns = [[0, m.show_meeting_1()], [1, m.show_meeting_2()], [2, m.show_meeting_3()], [0, m.show_meeting_4()], [1, m.show_meeting_5()]] as const;
  const run = (kind: "words" | "sound") => <div className="ton-run">{[0, 1, 2].map((copy) => <div key={copy}>
    {turns.map(([person, text], turn) => people.map((name, row) => row === person
      ? <span key={name + turn} style={{ gridArea: `${row + 1} / ${turn + 1}` }}>{text}{kind === "sound" && <Speech seed={turn * 90 + 7} />}</span>
      : kind === "sound" && <i key={name + turn} style={{ gridArea: `${row + 1} / ${turn + 1}` }} />))}
  </div>)}</div>;
  return <div className="ton-meeting" aria-hidden="true">
    <div className="ton-strip-words">{run("words")}</div>
    <div className="ton-strip-sound">{run("sound")}</div>
    {people.map((name) => <b key={name}>{name}</b>)}
    <i className="ton-needle" />
  </div>;
}

/** A sentence as sound: more bars than any sentence is wide, cut to its width. */
function Speech({ seed }: { seed: number }) {
  return <svg>{Array.from({ length: 160 }, (_, bar) => { const half = frac(seed + Math.floor(bar / 6)) < 0.14 ? 1 : 4 + frac(seed + bar * 1.7) * 24; return <path key={bar} d={`M${2 + bar * 7} ${30 - half | 0}V${30 + half | 0}`} />; })}</svg>;
}

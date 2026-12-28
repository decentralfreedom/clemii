// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// Parts the free tools' pages share.
import type { ReactNode } from "react";

const frac = (value: number) => { const wave = Math.sin(value * 127.1) * 43758.5; return wave - Math.floor(wave); };
/** Bars that look like speech: short words with pauses between them. */
export function Bars({ count, seed, height = 64 }: { count: number; seed: number; height?: number }) {
  const path = Array.from({ length: count }, (_, index) => {
    const quiet = frac(seed + Math.floor(index / 7)) < 0.18, half = quiet ? 0.5 : 3 + frac(seed + index * 1.7) * (height / 2 - 5);
    return `M${index * 6 + 2} ${(height / 2 - half).toFixed(1)}V${(height / 2 + half).toFixed(1)}`;
  }).join("");
  return <svg className="ton-bars" viewBox={`0 0 ${count * 6 - 2} ${height}`} preserveAspectRatio="none"><path d={path} /></svg>;
}

/** One question with its answer in a line; it opens in place to the whole answer. */
function Question({ question, short, children }: { question: string; short: string; children: ReactNode }) {
  return <details className="ton-question">
    <summary>
      <h3>{question}</h3> <strong>{short}</strong>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14" /><path d="M12 5v14" /></svg>
    </summary>
    <p>{children}</p>
  </details>;
}

export function Questions({ title, items }: { title: string; items: Array<{ q: string; short: string; a: ReactNode }> }) {
  return <section className="ton-questions" aria-labelledby="tool-faq">
    <h2 id="tool-faq">{title}</h2>
    <div>{items.map((item) => <Question key={item.q} question={item.q} short={item.short}>{item.a}</Question>)}</div>
  </section>;
}

// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
import { memo, useEffect, useLayoutEffect, useRef } from "react";

/** Waits this long after the last letter before a change is kept. */
const pause = 400;
const useBrowserLayout = typeof window === "undefined" ? useEffect : useLayoutEffect;

/**
 * Text that is changed where it stands. The browser owns it while somebody types, so the caret
 * never jumps; what was typed is told after a pause and, for good, when the text is left.
 */
export const Editable = memo(function Editable({ text, label, className, id, onChange }: {
  text: string; label: string; className?: string; id?: string; onChange: (text: string, isDone: boolean) => void;
}) {
  const box = useRef<HTMLSpanElement>(null), timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const told = useRef(text), latest = useRef(onChange);
  useEffect(() => { latest.current = onChange; });
  useBrowserLayout(() => {
    const element = box.current!;
    if (document.activeElement !== element && element.textContent !== text) element.textContent = text;
  }, [text]);
  const tell = (isDone: boolean) => {
    clearTimeout(timer.current);
    const now = box.current!.textContent!.replace(/\s+/g, " ").trim();
    if (now === told.current && !isDone) return;
    told.current = now;
    latest.current(now, isDone);
  };
  useEffect(() => () => clearTimeout(timer.current), []);
  return <span ref={box} id={id} className={className} contentEditable="plaintext-only" suppressContentEditableWarning role="textbox" aria-label={label} tabIndex={0} spellCheck
    onInput={() => { clearTimeout(timer.current); timer.current = setTimeout(() => tell(false), pause); }}
    onBlur={() => { tell(true); if (box.current!.textContent !== text) box.current!.textContent = told.current || text; }}
    onKeyDown={(event) => { if ((event.key === "Enter" && !event.nativeEvent.isComposing) || event.key === "Escape") { event.preventDefault(); event.currentTarget.blur(); } }}
  />;
});

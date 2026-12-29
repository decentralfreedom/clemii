// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { siApple } from "simple-icons";
import { DownloadLink } from "../components/DownloadExperience";
import { m } from "../paraglide/messages";

/** Saves a file through a temporary link; a download is a navigation, not a request. */
export function save(content: Blob, name: string) {
  const url = URL.createObjectURL(content), link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

/** Copying and saving as a menu that opens over the page and closes with Escape, a choice or a click elsewhere. */
export function ShareMenu({ items }: { items: Array<{ label: string; run: () => void }> }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null), trigger = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  useEffect(() => {
    if (!open) return;
    root.current?.querySelector<HTMLButtonElement>("[role=menuitem]")?.focus();
    const outside = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    addEventListener("pointerdown", outside);
    return () => removeEventListener("pointerdown", outside);
  }, [open]);
  const close = () => { setOpen(false); trigger.current?.focus(); };
  const onKey = (event: KeyboardEvent) => {
    if (!open) return;
    if (event.key === "Escape") return close();
    if (event.key === "Tab") return setOpen(false);
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    const buttons = [...root.current!.querySelectorAll<HTMLButtonElement>("[role=menuitem]")];
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement) + (event.key === "ArrowDown" ? 1 : -1);
    buttons[(at + buttons.length) % buttons.length]?.focus();
  };
  return <div className="ton-save" ref={root} onKeyDown={onKey}>
    <button ref={trigger} type="button" aria-label={m.meet_share()} title={m.meet_share()} aria-haspopup="menu" aria-expanded={open} aria-controls={open ? menuId : undefined} onClick={() => setOpen(!open)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 15V3.5M8 7l4-4 4 4M8.5 10.5H6.5v10h11v-10h-2" /></svg></button>
    {open && <div className="ton-menu" role="menu" id={menuId} aria-label={m.meet_share()}>
      {items.map((item) => <button key={item.label} type="button" role="menuitem" onClick={() => { item.run(); close(); }}>{item.label}</button>)}
    </div>}
  </div>;
}

/** Names a person everywhere at once. Choosing somebody else's name makes the two one. */
export function NameDialog({ name, others, onName, onClose }: { name: string; others: string[]; onName: (name: string) => void; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null), input = useRef<HTMLInputElement>(null);
  const titleId = useId();
  useEffect(() => { dialog.current!.showModal(); input.current!.select(); }, []);
  const submit = (event: FormEvent) => { event.preventDefault(); const value = input.current!.value.trim().slice(0, 60); if (value) onName(value); };
  return <dialog ref={dialog} className="ton-sure" aria-labelledby={titleId} onClose={onClose}>
    <form onSubmit={submit}>
      <h2 id={titleId}>{m.ton_name_title({ name })}</h2>
      <input ref={input} type="text" defaultValue={name} maxLength={60} autoComplete="off" aria-label={m.ton_name_label()} />
      {others.length > 0 && <><p>{m.ton_name_same()}</p><div className="ton-others">{others.map((other) => <button key={other} type="button" className="ton-button" onClick={() => onName(other)}>{other}</button>)}</div></>}
      <div>
        <button type="button" className="ton-button" onClick={() => dialog.current?.close()}>{m.att_cancel()}</button>
        <button type="submit" className="ton-button is-main">{m.ton_name_save()}</button>
      </div>
    </form>
  </dialog>;
}

/** The one strong button to the Mac app. */
export const GetClemii = () => <DownloadLink variant="custom" className="meet-get" mobileLabel={m.meet_mac()}><svg viewBox="0 0 24 24" aria-hidden="true"><path d={siApple.path} fill="currentColor" /></svg>{m.meet_mac()}</DownloadLink>;

/** A summary is written on a Mac, not here: what it gives, and the way to it. */
export function SummaryDialog({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null), titleId = useId();
  useEffect(() => { dialog.current!.showModal(); dialog.current!.focus(); }, []);
  return <dialog ref={dialog} className="meet-sheet is-short" tabIndex={-1} aria-labelledby={titleId} onClose={onClose} onClick={(event) => { if (event.target === event.currentTarget) event.currentTarget.close(); }}>
    <div>
      <img src="/clemii-mark.svg" alt="" />
      <h2 id={titleId}>{m.meet_ai_title()}</h2>
      <p>{m.meet_ai_text()}</p>
      <GetClemii />
      <button type="button" className="meet-privacy" onClick={() => dialog.current?.close()}>{m.meet_ai_later()}</button>
    </div>
  </dialog>;
}

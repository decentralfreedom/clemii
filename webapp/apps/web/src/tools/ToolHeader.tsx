// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
import { useId, useState } from "react";
import { siApple } from "simple-icons";
import { toolPaths, type SiteLanguage } from "../../shared/site";
import { DownloadLink } from "../components/DownloadExperience";
import { Logo } from "../components/Logo";
import { useBrowserValue } from "../components/useBrowserValue";
import { LanguageHint } from "../i18n/LanguageControls";
import { m } from "../paraglide/messages";
import { getLocale } from "../paraglide/runtime";
import "./tool-page.css";

// Read before the first paint by public/mac-bar.js, which knows the same key and time.
const storageKey = "clemii.mac-bar", closedFor = 6 * 60 * 60 * 1000;
function wasClosed() {
  try { return Date.now() - Number(localStorage.getItem(storageKey)) < closedFor; } catch { return false; }
}

/** Whether the note about the Mac app shows, and what closes it for a few hours. */
function useMacNote() {
  const closedBefore = useBrowserValue(wasClosed, false);
  const [closed, setClosed] = useState(false);
  return [!closedBefore && !closed, () => {
    try { localStorage.setItem(storageKey, String(Date.now())); } catch { /* no storage: closed for this visit */ }
    setClosed(true);
  }] as const;
}

const CloseIcon = () => <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg>;

function BarDownload() {
  return <DownloadLink variant="custom" className="mac-bar-download" mobileLabel={m.nav_download()}><svg viewBox="0 0 24 24" aria-hidden="true"><path d={siApple.path} fill="currentColor" /></svg>{m.nav_download()}</DownloadLink>;
}

/**
 * The top of a free tool's page: the way to clemii's home page and to the other tool, always there,
 * and above it one line about the Mac app that can be closed.
 */
export function ToolHeader({ lang, current, note }: { lang: SiteLanguage; current: "audio" | "mic"; note: string }) {
  const [hasNote, closeNote] = useMacNote();
  const menuId = useId();
  const home = lang === "de" ? "/de" : "/";
  return <>
    <LanguageHint />
    {hasNote && <aside className="mac-note" aria-label="clemii">
      <p>{note}</p>
      <button type="button" className="mac-bar-close" aria-label={m.language_hint_dismiss()} onClick={closeNote}><CloseIcon /></button>
    </aside>}
    <header className="tool-header">
      <Logo href={home} />
      {/* A row on wide screens; on phones the browser's own popover, opened by the button. */}
      <nav id={menuId} popover="auto" aria-label={m.nav_primary()}>
        <a href={home}>{m.tool_nav_app()}</a>
        <a href={toolPaths.audio[lang]} aria-current={current === "audio" ? "page" : undefined}>{m.tool_nav_audio()}</a>
        <a href={toolPaths.microphone[lang]} aria-current={current === "mic" ? "page" : undefined}>{m.tool_nav_mic()}</a>
      </nav>
      <BarDownload />
      <button type="button" className="tool-menu" popoverTarget={menuId} aria-label={m.nav_open()}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8h16M4 16h16" /></svg></button>
    </header>
  </>;
}

/** The note alone, above the visitor's recordings, whose sidebar takes over the logo once it is closed. */
export function MacBar() {
  const [open, close] = useMacNote();
  return open && <header className="mac-bar">
    <Logo href={getLocale() === "de" ? "/de" : "/"} />
    <p>{m.mac_bar()}</p>
    <BarDownload />
    <button type="button" className="mac-bar-close" aria-label={m.language_hint_dismiss()} onClick={close}><CloseIcon /></button>
  </header>;
}

// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
import { useId } from "react";
import { micTestPaths, type SiteLanguage } from "../../../shared/site";
import { audioToTextPaths } from "../../../shared/transcription";
import { Logo } from "../../components/Logo";
import { LanguageHint } from "../../i18n/LanguageControls";
import { m } from "../../paraglide/messages";
import { BarDownload, CloseIcon, useMacNote } from "./MacBar";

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
        <a href={audioToTextPaths[lang]} aria-current={current === "audio" ? "page" : undefined}>{m.tool_nav_audio()}</a>
        <a href={micTestPaths[lang]} aria-current={current === "mic" ? "page" : undefined}>{m.tool_nav_mic()}</a>
      </nav>
      <BarDownload />
      <button type="button" className="tool-menu" popoverTarget={menuId} aria-label={m.nav_open()}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8h16M4 16h16" /></svg></button>
    </header>
  </>;
}

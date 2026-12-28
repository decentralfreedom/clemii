// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
import { useState } from "react";
import { siApple } from "simple-icons";
import { DownloadLink } from "../../components/DownloadExperience";
import { Logo } from "../../components/Logo";
import { useBrowserValue } from "../../components/useBrowserValue";
import { LanguageHint } from "../../i18n/LanguageControls";
import { m } from "../../paraglide/messages";
import { getLocale } from "../../paraglide/runtime";

// Read before the first paint by public/mac-bar.js, which knows the same key and time.
const storageKey = "clemii.mac-bar", closedFor = 6 * 60 * 60 * 1000;
function wasClosed() {
  try { return Date.now() - Number(localStorage.getItem(storageKey)) < closedFor; } catch { return false; }
}

/** A note about the Mac app, above the tool and the visitor's meetings. Closed, it comes back after a few hours. */
export function MacBar({ hasLanguageHint = true, text = m.mac_bar() }: { hasLanguageHint?: boolean; text?: string }) {
  const closedBefore = useBrowserValue(wasClosed, false);
  const [closed, setClosed] = useState(false);
  return <>
    {hasLanguageHint && <LanguageHint />}
    {!closedBefore && !closed && <header className="mac-bar">
      <Logo href={getLocale() === "de" ? "/de" : "/"} />
      <p>{text}</p>
      <DownloadLink variant="custom" className="mac-bar-download" mobileLabel={m.nav_download()}><svg viewBox="0 0 24 24" aria-hidden="true"><path d={siApple.path} fill="currentColor" /></svg>{m.nav_download()}</DownloadLink>
      <button type="button" className="mac-bar-close" aria-label={m.language_hint_dismiss()} onClick={() => {
        try { localStorage.setItem(storageKey, String(Date.now())); } catch { /* no storage: closed for this visit */ }
        setClosed(true);
      }}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg></button>
    </header>}
  </>;
}

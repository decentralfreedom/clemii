// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
import { useState } from "react";
import { DownloadLink } from "../../components/DownloadExperience";
import { Logo } from "../../components/Logo";
import { useBrowserValue } from "../../components/useBrowserValue";
import { LanguageHint } from "../../i18n/LanguageControls";
import { m } from "../../paraglide/messages";
import { getLocale } from "../../paraglide/runtime";

// Read before the first paint by public/mac-bar.js.
const storageKey = "clemii.mac-bar";
function wasClosed() {
  try { return localStorage.getItem(storageKey) === "closed"; } catch { return false; }
}

/** The tool's only header: a note about the Mac app that can be closed for good. The footer has the site's links. */
export function MacBar() {
  const closedBefore = useBrowserValue(wasClosed, false);
  const [closed, setClosed] = useState(false);
  return <>
    <LanguageHint />
    {!closedBefore && !closed && <header className="mac-bar">
      <Logo href={getLocale() === "de" ? "/de" : "/"} />
      <p>{m.mac_bar()}</p>
      <DownloadLink variant="custom" className="mac-bar-download" mobileLabel={m.nav_download()}>{m.nav_download()}</DownloadLink>
      <button type="button" className="mac-bar-close" aria-label={m.language_hint_dismiss()} onClick={() => {
        try { localStorage.setItem(storageKey, "closed"); } catch { /* no storage: closed for this visit */ }
        setClosed(true);
      }}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg></button>
    </header>}
  </>;
}

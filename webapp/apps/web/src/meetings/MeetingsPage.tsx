// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
import type { TranscriptDocument } from "@clemii/transcript";
import { useRouter, useRouterState } from "@tanstack/react-router";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { recordingsPaths, sitePages, type SiteLanguage } from "../../shared/site";
import { siApple } from "simple-icons";
import { DocumentMetadata } from "../components/DocumentMetadata";
import { DownloadLink } from "../components/DownloadExperience";
import { Logo } from "../components/Logo";
import { useBrowserValue } from "../components/useBrowserValue";
import { m } from "../paraglide/messages";
import { getLocale } from "../paraglide/runtime";
import { MacBar } from "../tools/audio-to-text/MacBar";
import { FileInput, useCapture, Ways } from "../tools/audio-to-text/capture";
import "../tools/audio-to-text/audio-to-text.css";
import "../tools/audio-to-text/tape.css";
import "./meetings.css";
import { find, wordsOfSearch, type Found } from "./find";
import { lengthOf, MeetingView } from "./MeetingView";
import { meetings } from "./store";
import { meetingAddress, useMeetings, useOpenWritten } from "./useMeetings";

/** Safari alone removes what a site keeps when it is not used for a while; every browser on an iPhone is one. */
const isSafariBrowser = () => /^Apple/.test(navigator.vendor);

type Result = { document: TranscriptDocument; found: Found | undefined };

/** Today a time is enough, before that the day. */
function shortDate(created: string) {
  const date = new Date(created), isToday = date.toDateString() === new Date().toDateString();
  return isToday ? date.toLocaleTimeString(getLocale(), { hour: "numeric", minute: "2-digit" }) : date.toLocaleDateString(getLocale(), { day: "numeric", month: "short" });
}

function DeleteDialog({ document, onDelete, onClose }: { document: TranscriptDocument; onDelete: () => void; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null), titleId = useId();
  useEffect(() => { dialog.current!.showModal(); }, []);
  return <dialog ref={dialog} className="ton-sure" aria-labelledby={titleId} onClose={onClose}>
    <h2 id={titleId}>{m.meet_delete_title({ title: document.title })}</h2>
    <p>{m.meet_delete_body()}</p>
    <div>
      <button type="button" className="ton-button" onClick={() => dialog.current?.close()}>{m.att_cancel()}</button>
      <button type="button" className="ton-button is-main" onClick={onDelete}>{m.meet_delete()}</button>
    </div>
  </dialog>;
}

const GetClemii = () => <DownloadLink variant="custom" className="meet-get" mobileLabel={m.meet_mac()}><svg viewBox="0 0 24 24" aria-hidden="true"><path d={siApple.path} fill="currentColor" /></svg>{m.meet_mac()}</DownloadLink>;

/** Where the audio goes and where the recordings are, and the way to have it all on one Mac. */
function PrivacyDialog({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null), titleId = useId();
  const isSafari = useBrowserValue(isSafariBrowser, false);
  // The window itself has the focus at first, so no button looks pressed.
  useEffect(() => { dialog.current!.showModal(); dialog.current!.focus(); }, []);
  const points = [
    { title: m.meet_privacy_server(), text: m.meet_privacy_server_text(), icon: "M4 13h16M6.5 5h11l2.5 8v6H4v-6zM16.5 16h.01M13 16h.01" },
    { title: m.meet_privacy_browser(), text: m.meet_privacy_browser_text(), icon: "M3.5 5.5h17v13h-17zM3.5 9.5h17M6.5 7.5h.01M9 7.5h.01" },
    ...isSafari ? [{ title: m.meet_privacy_safari(), text: m.meet_privacy_safari_text(), icon: "M12 4v10M8 10.5l4 4 4-4M4.5 15.5v4h15v-4" }] : [],
  ];
  return <dialog ref={dialog} className="meet-sheet" tabIndex={-1} aria-labelledby={titleId} onClose={onClose} onClick={(event) => { if (event.target === event.currentTarget) event.currentTarget.close(); }}>
    <div>
      <svg className="meet-sheet-lock" viewBox="0 0 24 24" aria-hidden="true"><path d="M7.5 10.5V8a4.5 4.5 0 0 1 9 0v2.5M5.5 10.5h13v9h-13z" /></svg>
      <h2 id={titleId}>{m.meet_privacy_title()}</h2>
      <ul>{points.map(({ title, text, icon }) => <li key={title}><svg viewBox="0 0 24 24" aria-hidden="true"><path d={icon} /></svg><strong>{title}</strong><p>{text}</p></li>)}</ul>
    </div>
    <section>
      <h3>{m.meet_privacy_mac()}</h3><p>{m.meet_privacy_mac_text()}</p>
      <GetClemii />
      <button type="button" className="meet-privacy" onClick={() => dialog.current?.close()}>{m.meet_privacy_done()}</button>
    </section>
  </dialog>;
}

/** The visitor's meetings: `/recordings` in English, `/de/aufnahmen` in German. The open one stands after the #. */
export function MeetingsPage({ lang = "en" }: { lang?: SiteLanguage }) {
  const all = useMeetings(), { history } = useRouter();
  const chosen = useRouterState({ select: (state) => state.location.hash });
  const { choose, listen, alert, room } = useCapture(useOpenWritten());
  const [isPrivacyOpen, setPrivacy] = useState(false);
  const [wanted, setWanted] = useState("");
  const [deleting, setDeleting] = useState<TranscriptDocument>();
  // A wide window shows the newest one until another is chosen; a phone shows the list first.
  const open = all?.find(({ id }) => id === chosen) ?? all?.[0];
  const isChosen = open !== undefined && open.id === chosen;
  const kept = open ? meetings().kept(open.id) : "all";
  const isAtRisk = all?.some(({ id }) => meetings().kept(id) === "nothing") === true;
  useEffect(() => {
    if (!isAtRisk) return;
    const ask = (event: BeforeUnloadEvent) => event.preventDefault();
    addEventListener("beforeunload", ask);
    return () => removeEventListener("beforeunload", ask);
  }, [isAtRisk]);
  const words = useMemo(() => wordsOfSearch(wanted), [wanted]);
  const shown = useMemo(() => all?.flatMap((document): Result[] => {
    if (!words.length) return [{ document, found: undefined }];
    const found = find(words, document);
    return found ? [{ document, found }] : [];
  }), [all, words]);
  /** The passage a result leads to. Typing alone moves nothing. */
  const [target, setTarget] = useState<{ meeting: string; block: string }>();
  const openResult = ({ document, found }: Result) => {
    setTarget(found?.block ? { meeting: document.id, block: found.block } : undefined);
    if (document.id !== chosen) history.push(meetingAddress(document.id));
  };

  return <div className="att-page ton meet" data-view={isChosen ? "meeting" : "list"}>
    <DocumentMetadata {...sitePages[recordingsPaths[lang]]!} />
    <MacBar hasLanguageHint={false} text={m.meet_bar()} />
    {all && all.length > 0 && <nav className="meet-list" aria-label={m.meet_library()}>
      <header><Logo href={lang === "de" ? "/de" : "/"} /></header>
      <div className="meet-new">
        <button type="button" className="ton-button" aria-label={m.live_record()} onClick={() => void listen()}><i className="ton-dot" />{m.ton_record()}</button>
        <label className="ton-button"><FileInput choose={choose} /><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 16V4M7 9l5-5 5 5M4.5 15v5h15v-5" /></svg>{m.meet_upload()}</label>
      </div>
      <label className="meet-search"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5" /><path d="m15.5 15.5 5 5" /></svg>
        <input type="search" value={wanted} placeholder={m.meet_search()} aria-label={m.meet_search()} autoComplete="off" spellCheck={false} onChange={(event) => setWanted(event.target.value)} onKeyDown={(event) => {
          if (event.key === "Escape") { event.preventDefault(); setWanted(""); }
          if (event.key === "Enter" && !event.nativeEvent.isComposing && words.length && shown![0]) { event.currentTarget.blur(); openResult(shown![0]); }
        }} />
      </label>
      <ul>{shown!.map(({ document, found }) => <li key={document.id}>
        <a href={meetingAddress(document.id)} aria-current={document === open ? "page" : undefined} onClick={(event) => { if (event.metaKey || event.ctrlKey || event.shiftKey) return; event.preventDefault(); openResult({ document, found }); }}>
          <strong>{document.title}</strong><span>{shortDate(document.created)} · {found?.block ? <>{found.before}<mark>{found.hit}</mark>{found.after}</> : lengthOf(document.seconds)}</span>
        </a>
        <button type="button" aria-label={m.meet_delete_label({ title: document.title })} onClick={() => setDeleting(document)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M10 4h4M6.5 7l1 13h9l1-13M10 11v5M14 11v5" /></svg></button>
      </li>)}</ul>
      {shown!.length === 0 && <p className="meet-none">{m.meet_search_none()}</p>}
      <footer>
        <DownloadLink variant="custom" className="meet-app" mobileLabel={m.meet_app()}>
          <img src="/clemii-mark.svg" alt="" /><span><strong>{m.meet_app()}</strong><small>{m.meet_app_why()}</small></span><b>{m.meet_app_get()}</b>
        </DownloadLink>
        <button type="button" className="meet-privacy" aria-haspopup="dialog" onClick={(event) => { event.currentTarget.focus(); setPrivacy(true); }}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 10.5V8a5 5 0 0 1 10 0v2.5M5.5 10.5h13v9h-13z" /></svg>{m.meet_privacy()}</button>
      </footer>
    </nav>}
    <main id="main">
      {alert}
      {open ? <>
        <a className="meet-back" href={recordingsPaths[lang]} onClick={(event) => { event.preventDefault(); history.push(recordingsPaths[lang]); }}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 5-7 7 7 7" /></svg>{m.meet_library()}</a>
        <MeetingView key={open.id} document={open} kept={kept} words={words} target={isChosen && target?.meeting === open.id ? target : undefined} onMore={() => void listen(open.id)} />
      </> : !all ? <h1 className="att-live">{m.meet_library()}</h1> : <div className="ton-start">
        <header className="meet-first"><Logo href={lang === "de" ? "/de" : "/"} /><h1>{m.meet_library()}</h1><p>{m.meet_empty()}</p></header>
        <Ways choose={choose} listen={listen} />
      </div>}
    </main>
    {isPrivacyOpen && <PrivacyDialog onClose={() => setPrivacy(false)} />}
    {deleting && <DeleteDialog document={deleting} onClose={() => setDeleting(undefined)} onDelete={() => {
      void meetings().remove(deleting.id);
      if (deleting.id === chosen) history.replace(recordingsPaths[lang]);
      setDeleting(undefined);
    }} />}
    {room}
  </div>;
}

/** /de/aufnahmen. */
export function GermanMeetingsPage() {
  return <MeetingsPage lang="de" />;
}

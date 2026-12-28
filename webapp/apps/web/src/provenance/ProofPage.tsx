import { useEffect } from "react";
import { aboutPaths, verifiedMessagesPaths, type SiteLanguage } from "../../shared/site";
import { AppleIcon } from "../components/AppleIcon";
import { DownloadLink } from "../components/DownloadExperience";
import { Lines } from "../i18n/Lines";
import { ClemiiAvatar, ClemiiMascot } from "../landing/ClemiiMascot";
import { Header } from "../layout/Header";
import brothers from "../media/mascot/brothers.webp";
import brothersSmall from "../media/mascot/brothers-small.webp";
import { m } from "../paraglide/messages";
import { getLocale } from "../paraglide/runtime";
import { AudioCapture } from "./components/AudioCapture";
import { MessageComparison } from "./components/MessageComparison";
import { OriginTimeline } from "./components/OriginTimeline";
import { ProofIcon, type ProofIconKind } from "./components/ProofIcon";
import { TechnicalDetails } from "./components/TechnicalDetails";
import { TextTransformation } from "./components/TextTransformation";
import { VerificationBadge, type VerificationTone } from "./components/VerificationBadge";
import type { VerifiedProof } from "./crypto";
import { describeFailure } from "./failure";
import { chooseProofLanguage, formatDateTime, formatSavedTime, intlLocale, useProofLanguage } from "./language";
import { useProofVerification } from "./useProofVerification";
import "./proof.css";

export function ProofPage({ slug }: { slug: string }) {
  const state = useProofVerification(slug);
  const lang = useProofLanguage();
  useEffect(() => {
    const root = document.documentElement;
    const previous = { lang: root.lang, title: document.title };
    root.lang = lang;
    document.title = m.proof_document_title();
    return () => { root.lang = previous.lang; document.title = previous.title; };
  }, [lang]);
  const failure = state.status === "invalid" ? describeFailure(state.message) : undefined;
  const mood = state.status === "valid" ? "valid" : state.status === "loading" ? "loading" : failure?.kind === "mismatch" ? "invalid" : "unavailable";
  return (
    <div className="proof-page" data-mood={mood}>
      <Header />
      <main className="proof-main">
        {state.status === "loading" && <LoadingState />}
        {state.status === "valid" && <ValidProof proof={state.proof} lang={lang} />}
        {state.status === "expired" && <UnavailableState tone="warning" icon="clock" title={m.proof_expired_title()} detail={m.proof_expired_detail()} next={m.proof_expired_next()} companion />}
        {state.status === "revoked" && <UnavailableState tone="warning" icon="revoked" title={m.proof_revoked_title()} detail={m.proof_revoked_detail()} next={m.proof_revoked_next()} companion />}
        {state.status === "missing_key" && <UnavailableState tone="neutral" icon="link" title={m.proof_missing_title()} detail={m.proof_missing_detail()} next={m.proof_missing_next()} companion />}
        {failure?.kind === "mismatch" && <UnavailableState tone="invalid" icon="cross" title={m.proof_invalid_title()} detail={m.proof_invalid_detail()} reason={failure.reason} next={m.proof_invalid_next()} />}
        {failure?.kind === "not_found" && <UnavailableState tone="neutral" icon="search" title={m.proof_notfound_title()} detail={m.proof_notfound_detail()} reason={failure.reason} next={m.proof_notfound_next()} companion />}
        {failure?.kind === "unavailable" && <UnavailableState tone="neutral" icon="cloud-off" title={m.proof_unavailable_title()} detail={m.proof_unavailable_detail()} reason={failure.reason} next={m.proof_unavailable_next()} retry />}
      </main>
      <ProofFooter lang={lang} />
    </div>
  );
}

function ValidProof({ proof, lang }: { proof: VerifiedProof; lang: SiteLanguage }) {
  const { manifest } = proof;
  const source = manifest.capture.source;
  const hasAI = manifest.transformations.some(item => item.kind === "local_ai") || manifest.provenanceEvents?.some(event => event.kind === "local_ai_refined");
  const hasManualEdit = manifest.transformations.some(item => item.kind === "manual_hush_edit") || manifest.provenanceEvents?.some(event => event.kind === "manual_edit");
  const hasVoice = source === "microphone" || Boolean(manifest.voiceSegments?.length) || manifest.provenanceEvents?.some(event => event.kind === "voice_capture" || event.kind === "voice_section_added");
  const sourceLabel = source === "microphone" ? m.proof_source_voice() : source === "keyboard" ? m.proof_source_keyboard() : m.proof_source_history();
  return (
    <>
      <section className="proof-card proof-message" aria-label={m.proof_message_label()}>
        <div className="proof-band">
          <VerificationBadge tone="valid" icon="check" title={m.proof_valid_title()} detail={m.proof_valid_detail()}>
            <ul className="proof-checks" aria-label={m.proof_checks_label()}>
              <li><ProofIcon kind="check" />{m.proof_check_signature()}</li>
              <li><ProofIcon kind="check" />{m.proof_check_unchanged()}</li>
              <li><ProofIcon kind="check" />{m.proof_check_receipt()}</li>
            </ul>
          </VerificationBadge>
          <span className="proof-private-label"><ProofIcon kind="lock" />{m.proof_private()}</span>
        </div>
        <div className="proof-message-body">
          <div className="proof-author-row">
            <span className="proof-author-avatar" aria-hidden="true">{manifest.author?.displayName?.trim() ? manifest.author.displayName.trim().slice(0, 1).toLocaleUpperCase() : <ProofIcon kind="person" />}</span>
            <Author manifest={manifest} lang={lang} />
          </div>
          {/* A long message steps down to reading size, so a letter never fills screens with headline type. */}
          <blockquote className="proof-message-text" data-length={manifest.finalText.length > 220 || manifest.finalText.split("\n").length > 4 ? "long" : undefined}>{manifest.finalText}</blockquote>
          <div className="proof-message-bottom">
            <ul className="proof-facts" aria-label={m.proof_facts_label()}>
              <li data-kind={source === "microphone" ? "voice" : "text"}><ProofIcon kind={source === "microphone" ? "voice" : source === "keyboard" ? "text" : "revision"} />{sourceLabel}</li>
              {hasAI && <li data-kind="ai"><ProofIcon kind="ai" />{m.proof_fact_ai()}</li>}
              {hasManualEdit && <li data-kind="manual"><ProofIcon kind="manual" />{m.proof_fact_manual()}</li>}
            </ul>
            <button type="button" className="proof-history-link" onClick={() => {
              const history = document.getElementById("message-history");
              history?.focus({ preventScroll: true });
              history?.scrollIntoView({ block: "start" });
            }}>{m.proof_explore()}<ProofIcon kind="arrow-down" /></button>
          </div>
        </div>
      </section>

      <p className="proof-trust-note">
        <ProofIcon kind="info" />
        <span>{m.proof_limits()} <a href={verifiedMessagesPaths[getLocale()]}>{m.proof_limits_link()}<ProofIcon kind="arrow-right" /></a></span>
      </p>

      <div className="proof-evidence">
        <section className="proof-history" id="message-history" tabIndex={-1} aria-labelledby="history-title">
          <div className="proof-guide">
            <ClemiiAvatar className="proof-guide-avatar" />
            <div>
              <h2 id="history-title">{m.proof_history_title()}</h2>
              <p className="proof-guide-bubble">{manifest.version === 2 ? m.proof_history_intro() : m.proof_history_intro_legacy()}</p>
            </div>
          </div>
          <OriginTimeline manifest={manifest} lang={lang} />
        </section>
        <aside className="proof-wording" aria-label={m.proof_wording_label()}>
          <h2>{m.proof_wording_title()}</h2>
          <p className="proof-section-intro">{m.proof_wording_intro()}</p>
          <TextTransformation manifest={manifest} />
          {manifest.aiEditShare !== undefined && hasAI && <AIShare share={manifest.aiEditShare} lang={lang} />}
          {manifest.capture.audio ? <AudioCapture audio={manifest.capture.audio} /> : hasVoice ? <p className="proof-audio-note"><ProofIcon kind="lock" /><span><strong>{m.proof_audio_not_shared()}</strong> {m.proof_audio_history_included()}</span></p> : null}
          <MessageComparison signedText={manifest.finalText} />
        </aside>
      </div>

      <div className="proof-more">
        {manifest.activitySnapshot && <details className="proof-profile">
          <summary>{m.proof_activity_summary()}<span className="proof-chevron" aria-hidden="true"><ProofIcon kind="arrow-down" /></span></summary>
          <p>{wordsSpoken(manifest.activitySnapshot.totalWordsSpoken, lang)} {m.proof_activity_saved({ time: formatSavedTime(manifest.activitySnapshot.estimatedTimeSavedSeconds, lang) })}</p>
          <p>{m.proof_activity_note()}</p>
        </details>}
        <TechnicalDetails proof={proof} lang={lang} />
      </div>

      <section className="proof-invitation" aria-labelledby="invitation-title">
        <div className="proof-invitation-art" aria-hidden="true">
          <span className="proof-invitation-globe" />
          <span className="proof-invitation-orbit" />
          <img src={brothers} srcSet={`${brothersSmall} 560w, ${brothers} 960w`} sizes="(max-width: 760px) 300px, 440px" width="960" height="639" alt="" loading="lazy" decoding="async" />
        </div>
        <div className="proof-invitation-copy">
          <p className="proof-invitation-kicker">{m.proof_invite_kicker()}</p>
          <h2 id="invitation-title"><Lines text={m.proof_invite_title()} /></h2>
          <p>{m.proof_invite_body()}</p>
          <div className="proof-invitation-action">
            <DownloadLink variant="custom" className="proof-download"><AppleIcon />{m.download_for_mac()}</DownloadLink>
            <a className="proof-text-link" href={aboutPaths[lang]}>{m.proof_invite_learn()}<ProofIcon kind="arrow-right" /></a>
          </div>
          <p className="proof-invitation-meta">{m.proof_invite_meta()}</p>
        </div>
      </section>
    </>
  );
}

function wordsSpoken(count: number, lang: SiteLanguage) {
  const formatted = count.toLocaleString(intlLocale(lang));
  return new Intl.PluralRules(intlLocale(lang)).select(count) === "one" ? m.proof_activity_words_one({ count: formatted }) : m.proof_activity_words_other({ count: formatted });
}

function AIShare({ share, lang }: { share: number; lang: SiteLanguage }) {
  const percent = new Intl.NumberFormat(intlLocale(lang), { style: "percent", maximumFractionDigits: 0 }).format(share);
  return (
    <div className="proof-ai-share">
      <p><span>{m.proof_ai_share()}</span> <strong>{percent}</strong></p>
      <span className="proof-ai-meter" aria-hidden="true"><span style={{ width: `${Math.min(100, Math.max(0, share * 100))}%` }} /></span>
    </div>
  );
}

function Author({ manifest, lang }: { manifest: VerifiedProof["manifest"]; lang: SiteLanguage }) {
  const name = manifest.author?.displayName;
  return (
    <div className="proof-author">
      <p>{name || m.proof_author_anonymous()}{name && manifest.author!.identityKind === "self_declared" && <> <span className="proof-self-declared">{m.proof_self_declared()}</span></>}</p>
      <time dateTime={manifest.createdAt}>{m.proof_signed_at({ date: formatDateTime(manifest.createdAt, lang) })}</time>
    </div>
  );
}

function LoadingState() {
  return (
    <section className="proof-card proof-pending" aria-busy="true">
      <div className="proof-band">
        <VerificationBadge tone="neutral" icon="signature" busy title={m.proof_loading_title()} detail={m.proof_loading_detail()}>
          <ul className="proof-checks" aria-hidden="true">
            <li>{m.proof_checking_signature()}</li>
            <li>{m.proof_checking_unchanged()}</li>
            <li>{m.proof_checking_receipt()}</li>
          </ul>
        </VerificationBadge>
      </div>
      <div className="proof-loading-lines" aria-hidden="true"><span /><span /><span /></div>
    </section>
  );
}

function UnavailableState({ tone, icon, title, detail, reason, next, companion = false, retry = false }: {
  tone: VerificationTone; icon: ProofIconKind; title: string; detail: string; reason?: string; next: string; companion?: boolean; retry?: boolean;
}) {
  return (
    <section className="proof-card proof-unavailable" data-tone={tone}>
      <div className="proof-band">
        <VerificationBadge tone={tone} icon={icon} title={title} detail={detail}>
          {reason && <p className="proof-reason"><span>{m.proof_reason_label()}</span> {reason}</p>}
        </VerificationBadge>
      </div>
      <div className="proof-unavailable-body">
        <div className="proof-unavailable-help">
          <h2>{m.proof_next_label()}</h2>
          <p>{next}</p>
          <p className="proof-only-valid">{m.proof_only_valid()}</p>
          <div className="proof-unavailable-actions">
            {retry && <button type="button" className="proof-retry" onClick={() => location.reload()}><ProofIcon kind="retry" />{m.proof_retry()}</button>}
            <a className="proof-text-link" href={verifiedMessagesPaths[getLocale()]}>{m.proof_learn_verification()}<ProofIcon kind="arrow-right" /></a>
          </div>
        </div>
        {companion && <div className="proof-unavailable-companion" aria-hidden="true"><ClemiiMascot state="sad" /></div>}
      </div>
    </section>
  );
}

function ProofFooter({ lang }: { lang: SiteLanguage }) {
  const prefix = lang === "de" ? "/de" : "";
  return (
    <footer className="proof-footer">
      <p><ProofIcon kind="lock" />{m.proof_footer_note()}</p>
      <nav aria-label={m.footer_legal()}>
        <a href={`${prefix}/datenschutz`}>{m.footer_privacy()}</a>
        <a href={`${prefix}/impressum`}>{m.footer_imprint()}</a>
        <span className="proof-language" role="group" aria-label={m.footer_language()}>
          {(["en", "de"] as const).map((option) => (
            <button key={option} type="button" lang={option} aria-pressed={option === lang} onClick={() => chooseProofLanguage(option)}>
              {option === "en" ? "English" : "Deutsch"}
            </button>
          ))}
        </span>
      </nav>
    </footer>
  );
}

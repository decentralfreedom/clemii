import { siApple, siDiscord, siGithub } from "simple-icons";
import { useEffect, useId, useRef, useState } from "react";
import { DownloadLink } from "../components/DownloadExperience";
import { Logo } from "../components/Logo";
import { PageProgress } from "./PageProgress";
import { LanguageHint } from "../i18n/LanguageControls";
import { m } from "../paraglide/messages";
import { getLocale } from "../paraglide/runtime";
import { communityLinks } from "../../shared/site";
import "./header.css";

/** clemii's Discord server, through its permanent invite. */
export const communityURL = communityLinks.discord;

export function Header({
  theme = "light",
  currentPage,
  navigationLabel = m.nav_primary(),
  progress = false,
  compact = false,
}: {
  /** "auto" follows the system appearance, for a page with a dark mode of its own. */
  theme?: "light" | "dark" | "auto";
  currentPage?: "verified-messages";
  navigationLabel?: string;
  /** The scroll progress line; only the main landing page shows it. */
  progress?: boolean;
  /** Only the logo and the download, in a low bar: for a tool that needs the screen. */
  compact?: boolean;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuId = useId();
  const header = useRef<HTMLElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const menuOrigin = useRef({ left: 0, top: 0 });
  useEffect(() => {
    if (!menuOpen) return;
    const scrollPosition = menuOrigin.current;
    const body = document.body.style;
    const root = document.documentElement.style;
    const previous = { position: body.position, top: body.top, width: body.width, overflow: root.overflow };
    // Fixed body also locks touch scrolling in Safari. Keep body overflow free
    // for the download dialog's independent, nested scroll lock.
    body.position = "fixed";
    body.top = "0";
    body.width = "100%";
    root.overflow = "hidden";
    const keyboard = (event: KeyboardEvent) => {
      if ((event.target as Element).closest?.("dialog[open]")) return;
      if (event.key === "Escape") {
        setMenuOpen(false);
        toggle.current?.focus({ preventScroll: true });
      }
      if (event.key === "Tab") {
        const controls = Array.from(header.current?.querySelectorAll<HTMLElement>("a[href], button:not(:disabled)") ?? [])
          .filter(element => element.getClientRects().length > 0);
        const first = controls[0], last = controls.at(-1);
        const destination = event.shiftKey && document.activeElement === first ? last
          : !event.shiftKey && document.activeElement === last ? first : undefined;
        if (destination) { event.preventDefault(); destination.focus(); }
      }
    };
    const outside = (event: PointerEvent) => {
      if ((event.target as Element).closest?.("dialog[open]")) return;
      if (!header.current?.contains(event.target as Node)) setMenuOpen(false);
    };
    const desktop = matchMedia("(min-width: 761px)");
    const resized = () => { if (desktop.matches) setMenuOpen(false); };
    document.addEventListener("keydown", keyboard);
    document.addEventListener("pointerdown", outside);
    desktop.addEventListener("change", resized);
    return () => {
      document.removeEventListener("keydown", keyboard);
      document.removeEventListener("pointerdown", outside);
      desktop.removeEventListener("change", resized);
      body.position = previous.position;
      body.top = previous.top;
      body.width = previous.width;
      root.overflow = previous.overflow;
      window.scrollTo({ ...scrollPosition, behavior: "instant" });
    };
  }, [menuOpen]);
  if (compact) return (
    <><LanguageHint /><header className="site-header is-compact" data-theme={theme}>
      <nav aria-label={navigationLabel}>
        <div className="site-brand"><Logo href={getLocale() === "de" ? "/de" : "/"} /></div>
        <DownloadLink variant="custom" className="site-header-download" mobileLabel={m.download_for_mac()}>{m.download_for_mac()}</DownloadLink>
      </nav>
    </header></>
  );
  return (
    <><LanguageHint />{progress && <PageProgress />}<header ref={header} className="site-header" data-theme={theme} data-menu-open={menuOpen}>
      <nav aria-label={navigationLabel}>
        <div className="site-brand"><Logo href={getLocale() === "de" ? "/de" : "/"} /></div>
        <div className="site-mobile-start"><DownloadLink variant="custom" className="site-compact-download" mobileLabel={m.nav_get_started()}><svg viewBox="0 0 24 24" aria-hidden="true"><path d={siApple.path} fill="currentColor" /></svg>{m.nav_get_started()}</DownloadLink></div>
        <button ref={toggle} className="site-menu-toggle" type="button" aria-label={menuOpen ? m.nav_close() : m.nav_open()} aria-expanded={menuOpen} aria-controls={menuId} onClick={() => {
          if (!menuOpen) menuOrigin.current = { left: window.scrollX, top: window.scrollY };
          setMenuOpen(open => !open);
        }}>
          <svg viewBox="0 0 24 24" aria-hidden="true">{menuOpen ? <path d="m6 6 12 12M18 6 6 18" /> : <path d="M4 8h16M4 16h16" />}</svg>
        </button>
        <div id={menuId} className="site-header-links" data-open={menuOpen} onClick={event => { if (event.currentTarget.contains(event.target as Node) && (event.target as Element).closest("a")) setMenuOpen(false); }}>
          <a href="https://github.com/decentralfreedom/clemii" target="_blank" rel="noopener noreferrer" className="site-github">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d={siGithub.path} fill="currentColor" /></svg>
            GitHub
          </a>
          <a href="/verified-messages" aria-current={currentPage === "verified-messages" ? "page" : undefined}>Verified Messages</a>
          <a href={communityURL} target="_blank" rel="noopener noreferrer" className="site-community">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d={siDiscord.path} fill="currentColor" /></svg>
            {m.nav_community()}
          </a>
          <DownloadLink variant="custom" className="site-header-download"><svg viewBox="0 0 24 24" aria-hidden="true"><path d={siApple.path} fill="currentColor" /></svg>{m.nav_download()}</DownloadLink>
        </div>
      </nav>
    </header></>
  );
}

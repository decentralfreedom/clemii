import { Logo } from "../components/Logo";
import { communityURL } from "./Header";
import { blogPosts } from "../../shared/blog-posts.generated";
import { editorialPolicyPath, howWeComparePath } from "@clemii/article/taxonomy";
import { blogCopy } from "../../shared/blog";
import { aboutPaths, toolPaths, verifiedMessagesPaths, type SiteLanguage } from "../../shared/site";
import { legalConfig } from "../../shared/legal";
import { LanguageSwitcher } from "../i18n/LanguageControls";
import { m } from "../paraglide/messages";
import { getLocale } from "../paraglide/runtime";

export function Footer() {
  const language = getLocale() as SiteLanguage;
  const prefix = language === "de" ? "/de" : "";
  // The blog links appear only once that language has a published article.
  const hasBlog = blogPosts.some((post) => post.lang === language);
  return (
    <footer className="bg-stone px-5 pb-10 pt-16">
      <div className="mx-auto max-w-6xl border-t border-black/8 pt-10">
        {/* Phone: the long product list beside the two short groups; tablet: the brand above three columns; desktop: one row. */}
        <div className="grid grid-cols-2 grid-rows-[auto_auto_1fr] gap-x-6 gap-y-10 sm:grid-cols-3 sm:grid-rows-none lg:grid-cols-[1fr_auto_auto_auto] lg:gap-16">
          <div className="col-span-2 sm:col-span-3 lg:col-span-1">
            <Logo href={prefix || "/"} />
            <p className="mt-4 max-w-xs text-sm leading-6 text-muted">{m.footer_tagline()}</p>
            <LanguageSwitcher />
          </div>
          <nav aria-label={m.footer_product()} className="row-span-2 text-sm sm:row-span-1">
            <p className="font-semibold text-ink">{m.footer_product()}</p>
            <div className="mt-4 flex flex-col items-start gap-3 text-muted">
              <a className="transition hover:text-ink" href={aboutPaths[language]}>{m.footer_about()}</a>
              <a className="transition hover:text-ink" href={verifiedMessagesPaths[language]}>Verified Messages</a>
              <a className="transition hover:text-ink" href="/releases">{m.footer_releases()}</a>
              <a className="transition hover:text-ink" href={communityURL} target="_blank" rel="noopener noreferrer">{m.nav_community()}</a>
              {hasBlog && <a className="transition hover:text-ink" href={blogCopy[language].indexPath}>{m.footer_blog()}</a>}
              {hasBlog && <a className="transition hover:text-ink" href={editorialPolicyPath(language)}>{m.footer_editorial()}</a>}
              {hasBlog && <a className="transition hover:text-ink" href={howWeComparePath(language)}>{m.footer_how_we_compare()}</a>}
              <a className="transition hover:text-ink" href={`mailto:${legalConfig.operator.email}`}>{m.footer_contact()}</a>
            </div>
          </nav>
          <nav aria-label={m.footer_tools()} className="text-sm">
            <p className="font-semibold text-ink">{m.footer_tools()}</p>
            <div className="mt-4 flex flex-col items-start gap-3 text-muted">
              <a className="transition hover:text-ink" href={toolPaths.microphone[language]}>{m.footer_tool_microphone()}</a>
              <a className="transition hover:text-ink" href={toolPaths.audio[language]}>{m.footer_tool_audio()}</a>
            </div>
          </nav>
          <nav aria-label={m.footer_legal()} className="text-sm">
            <p className="font-semibold text-ink">{m.footer_legal()}</p>
            <div className="mt-4 flex flex-col items-start gap-3 text-muted">
              <a className="transition hover:text-ink" href={`${prefix}/impressum`}>{m.footer_imprint()}</a>
              <a className="transition hover:text-ink" href={`${prefix}/datenschutz`}>{m.footer_privacy()}</a>
            </div>
          </nav>
        </div>
        <div className="mt-12 border-t border-black/8 pt-6 text-xs text-muted">
          <span>© {new Date().getFullYear()} clemii</span>
        </div>
      </div>
    </footer>
  );
}

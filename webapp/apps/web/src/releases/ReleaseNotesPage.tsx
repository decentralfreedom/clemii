// SPDX-License-Identifier: AGPL-3.0-only
// Copyright 2026 Clemens Kressmann
import { Link } from "@tanstack/react-router";
import type { ClemiiRelease, ReleaseSection } from "../../shared/releases";
import {
  latestRelease,
  releaseImagePath,
  releasePath,
  releases,
} from "../../shared/releases";
import { ButtonLink } from "../components/ButtonLink";
import { DocumentMetadata } from "../components/DocumentMetadata";
import { Footer } from "../layout/Footer";
import { Header } from "../layout/Header";

// The brand's colours: indigo for what is new, sky for what got better, ember for what was fixed.
const sectionDot: Record<ReleaseSection["label"], string> = {
  New: "bg-brand-indigo",
  Improved: "bg-brand-sky",
  Fixed: "bg-brand-ember",
};

/** The release's picture: the brothers on the globe gradient, sized before it loads. */
function ReleaseImage({ release, eager = false }: { release: ClemiiRelease; eager?: boolean }) {
  return (
    <img
      src={releaseImagePath(release)}
      width={1200}
      height={630}
      alt=""
      loading={eager ? "eager" : "lazy"}
      fetchPriority={eager ? "high" : "auto"}
      decoding="async"
      className="aspect-[40/21] w-full rounded-[20px] bg-brand-indigo object-cover shadow-[0_1px_2px_rgb(35_30_90/0.08),0_12px_32px_-12px_rgb(35_30_90/0.28)] sm:rounded-3xl"
    />
  );
}

/** Version, date and channel: one line with separators, or stacked in the list's side column on wide screens. */
function ReleaseMeta({ release, stacked = false }: { release: ClemiiRelease; stacked?: boolean }) {
  const separator = <span aria-hidden="true" className={stacked ? "md:hidden" : undefined}>·</span>;
  return (
    <>
      <span className="font-semibold text-ink">{release.displayVersion}</span>
      {separator}
      <time dateTime={release.releasedAt}>{release.displayDate}</time>
      {separator}
      <span>{release.channel}</span>
    </>
  );
}

function ReleaseChanges({ release, level }: { release: ClemiiRelease; level: "h2" | "h3" }) {
  const Heading = level;
  return (
    <div className="mt-8 space-y-7">
      {release.sections.map((section) => (
        <section key={section.label} aria-labelledby={`${release.slug}-${section.label.toLowerCase()}`}>
          <Heading
            id={`${release.slug}-${section.label.toLowerCase()}`}
            className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.14em] text-muted"
          >
            <span className={`size-2 rounded-full ${sectionDot[section.label]}`} aria-hidden="true" />
            {section.label}
          </Heading>
          <ul className="mt-3 space-y-2.5">
            {section.items.map((item) => (
              <li key={item.title} className="leading-7 text-muted">
                <strong className="font-semibold text-ink">{item.title}.</strong> {item.detail}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

export function ReleaseIndexPage() {
  const hasPublicRelease = releases.some(
    (release) => release.visibility === "public",
  );

  return (
    <div className="min-h-screen bg-canvas text-ink">
      <DocumentMetadata
        title="clemii release notes"
        description="See what is new, improved, and fixed in every clemii release."
        canonicalPath="/releases"
        indexable={hasPublicRelease}
      />
      <Header navigationLabel="Release navigation" />
      <main className="px-5 pb-24 pt-10 sm:pb-32 sm:pt-16">
        <div className="mx-auto max-w-4xl">
          <header className="max-w-2xl">
            <h1 className="font-display text-5xl font-bold tracking-[-0.05em] sm:text-6xl">
              Release notes.
            </h1>
            <p className="mt-4 text-balance text-lg leading-8 text-muted">
              Every meaningful change to clemii, in one place.
            </p>
          </header>

          {releases.length === 0 ? (
            <section className="mt-12 rounded-3xl border border-black/8 bg-white p-8 sm:mt-16 sm:p-12">
              <p className="text-xs font-semibold uppercase tracking-[0.14em] text-soft">
                Coming soon
              </p>
              <h2 className="mt-4 font-display text-3xl font-bold tracking-[-0.04em] sm:text-4xl">
                The next release is on its way.
              </h2>
              <p className="mt-4 max-w-2xl leading-7 text-muted">
                We are preparing a new Mac build. Downloads will return here
                once it is ready. Earlier alpha builds are no longer available
                from this website.
              </p>
              <ButtonLink href="/" variant="secondary" className="mt-8">
                Explore clemii
              </ButtonLink>
            </section>
          ) : (
            <ol className="mt-12 sm:mt-16">
              {releases.map((release, index) => (
                <li key={release.slug}>
                  <article
                    id={release.slug}
                    aria-labelledby={`${release.slug}-title`}
                    className="scroll-mt-8 border-t border-black/8 py-10 sm:py-14 md:grid md:grid-cols-[160px_minmax(0,1fr)] md:gap-10"
                  >
                    <div className="mb-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted md:sticky md:top-8 md:mb-0 md:flex-col md:items-start md:gap-y-1.5 md:self-start md:pt-1.5">
                      <ReleaseMeta release={release} stacked />
                    </div>
                    <div className="min-w-0">
                      <h2 id={`${release.slug}-title`} className="font-display text-3xl font-bold tracking-[-0.04em] sm:text-4xl">
                        <Link
                          to="/releases/$slug"
                          params={{ slug: release.slug }}
                          className="rounded-sm transition hover:text-brand-indigo focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink"
                        >
                          {release.title}
                        </Link>
                      </h2>
                      <p className="mt-3 text-base leading-7 text-muted sm:text-lg sm:leading-8">
                        {release.summary}
                      </p>
                      <Link to="/releases/$slug" params={{ slug: release.slug }} tabIndex={-1} aria-hidden="true" className="mt-6 block">
                        <ReleaseImage release={release} eager={index === 0} />
                      </Link>
                      <ReleaseChanges release={release} level="h3" />
                      <Link
                        to="/releases/$slug"
                        params={{ slug: release.slug }}
                        className="mt-8 inline-flex min-h-10 items-center gap-1.5 text-sm font-semibold text-ink transition hover:text-brand-indigo"
                        aria-label={`Open permanent page for ${release.displayVersion}`}
                      >
                        Release page<span aria-hidden="true">→</span>
                      </Link>
                    </div>
                  </article>
                </li>
              ))}
            </ol>
          )}
        </div>
      </main>
      <Footer />
    </div>
  );
}

export function ReleaseDetailPage({ release }: { release: ClemiiRelease }) {
  return (
    <div className="min-h-screen bg-canvas text-ink">
      <DocumentMetadata
        title={`clemii ${release.displayVersion} release notes`}
        description={release.summary}
        canonicalPath={releasePath(release)}
        indexable={release.visibility === "public"}
      />
      <Header navigationLabel="Release navigation" />
      <main className="px-5 pb-24 pt-8 sm:pb-32 sm:pt-12">
        <article className="mx-auto max-w-3xl" aria-labelledby="release-title">
          <Link
            to="/releases"
            className="inline-flex min-h-10 items-center gap-1.5 text-sm font-semibold text-muted transition hover:text-ink"
          >
            <span aria-hidden="true">←</span>All releases
          </Link>

          <div className="mt-6 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted sm:mt-8">
            <ReleaseMeta release={release} />
          </div>
          <h1 id="release-title" className="mt-3 font-display text-4xl font-bold tracking-[-0.05em] sm:text-6xl">
            {release.title}
          </h1>
          <p className="mt-4 text-lg leading-8 text-muted sm:mt-5 sm:text-xl sm:leading-9">
            {release.summary}
          </p>
          <div className="mt-8 sm:mt-10">
            <ReleaseImage release={release} eager />
          </div>

          <ReleaseChanges release={release} level="h2" />

          {release.notes.length > 0 && (
            <section aria-labelledby="release-notes-good-to-know" className="mt-12 rounded-3xl bg-stone p-6 sm:p-8">
              <h2 id="release-notes-good-to-know" className="font-display text-xl font-bold tracking-[-0.03em]">
                Good to know
              </h2>
              <ul className="mt-4 space-y-3">
                {release.notes.map((note) => (
                  <li key={note} className="grid grid-cols-[6px_1fr] gap-3.5 leading-7 text-muted">
                    <span className="mt-[11px] size-1.5 rounded-full bg-brand-indigo" aria-hidden="true" />
                    {note}
                  </li>
                ))}
              </ul>
            </section>
          )}

          <p className="mt-10 border-t border-black/8 pt-6 text-sm leading-6 text-soft">
            Build {release.build} · {release.systemRequirements}
          </p>
        </article>
      </main>
      <Footer />
    </div>
  );
}

export function MissingReleasePage() {
  return (
    <div className="grid min-h-screen place-items-center bg-canvas px-5 text-center text-ink">
      <DocumentMetadata
        title="Release not found - clemii"
        description="This clemii release could not be found."
        canonicalPath="/releases"
        indexable={false}
      />
      <div>
        <p className="text-sm font-semibold text-muted">Release not found</p>
        <h1 className="mt-3 font-display text-5xl font-bold tracking-[-0.05em]">
          Nothing to install here.
        </h1>
        <ButtonLink href="/releases" className="mt-7">
          View all releases
        </ButtonLink>
      </div>
    </div>
  );
}

export function LatestReleasePage() {
  return latestRelease ? (
    <ReleaseDetailPage release={latestRelease} />
  ) : (
    <ReleaseIndexPage />
  );
}

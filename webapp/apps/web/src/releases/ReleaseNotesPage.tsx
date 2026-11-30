// SPDX-License-Identifier: AGPL-3.0-only
// Copyright 2026 Clemens Kressmann
import { Link } from "@tanstack/react-router";
import { siApple, siDiscord, siGithub } from "simple-icons";
import type { ClemiiRelease } from "../../shared/releases";
import {
  latestRelease,
  releaseImagePath,
  releasePath,
  releases,
} from "../../shared/releases";
import { ButtonLink } from "../components/ButtonLink";
import { DocumentMetadata } from "../components/DocumentMetadata";
import { DownloadLink } from "../components/DownloadExperience";
import { Footer } from "../layout/Footer";
import { communityURL, Header } from "../layout/Header";
import "./releases.css";

/** The release's picture: the brothers on the globe gradient, sized before it loads. */
function ReleasePicture({ release, eager = false }: { release: ClemiiRelease; eager?: boolean }) {
  return (
    <img
      src={releaseImagePath(release)}
      width={1200}
      height={630}
      alt=""
      loading={eager ? "eager" : "lazy"}
      fetchPriority={eager ? "high" : "auto"}
      decoding="async"
    />
  );
}

/** Each section as a coloured label and its items, each led by its title. */
function ReleaseChanges({ release, level }: { release: ClemiiRelease; level: "h2" | "h3" }) {
  const Heading = level;
  return (
    <div className="rn-changes">
      {release.sections.map((section) => (
        <section key={section.label} className="rn-section" aria-labelledby={`${release.slug}-${section.label.toLowerCase()}`}>
          <Heading id={`${release.slug}-${section.label.toLowerCase()}`} className="rn-label" data-kind={section.label}>
            {section.label}
          </Heading>
          <ul className="rn-items">
            {section.items.map((item) => (
              <li key={item.title}>
                <strong>{item.title}.</strong> {item.detail}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

/** Hear about the next release: the Discord community and the source on GitHub. */
function FollowAlong() {
  return (
    <section className="rn-follow" aria-labelledby="releases-follow">
      <div>
        <h2 id="releases-follow">Be there for the next one.</h2>
        <p>Every release is announced in the clemii community on Discord. Say what you would like next, or read the source of every change.</p>
      </div>
      <div className="rn-follow-actions">
        <a href={communityURL} target="_blank" rel="noopener noreferrer">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d={siDiscord.path} fill="currentColor" /></svg>
          Join the community
        </a>
        <a href="https://github.com/decentralfreedom/clemii" target="_blank" rel="noopener noreferrer">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d={siGithub.path} fill="currentColor" /></svg>
          Read the source
        </a>
      </div>
    </section>
  );
}

export function ReleaseIndexPage() {
  const hasPublicRelease = releases.some((release) => release.visibility === "public");
  return (
    <div className="releases">
      <DocumentMetadata
        title="clemii release notes"
        description="See what is new, improved, and fixed in every clemii release."
        canonicalPath="/releases"
        indexable={hasPublicRelease}
      />
      <Header navigationLabel="Release navigation" />
      <main>
        <header className="rn-hero">
          <div>
            <p className="rn-eyebrow">changelog</p>
            <h1>Release notes.</h1>
            <p className="rn-lede">Every meaningful change to clemii, in one place. Newest first, written for the people using it.</p>
            {latestRelease && (
              <>
                <div className="rn-hero-actions">
                  <DownloadLink variant="custom" className="rn-download">
                    <svg viewBox="0 0 24 24" aria-hidden="true"><path d={siApple.path} fill="currentColor" /></svg>
                    Download for Mac
                  </DownloadLink>
                  <a className="rn-text-link" href={`#${latestRelease.slug}`}>
                    What's new in {latestRelease.displayVersion}<span aria-hidden="true">↓</span>
                  </a>
                </div>
                <p className="rn-latest">Latest: {latestRelease.displayVersion}, {latestRelease.displayDate}. Apple silicon, macOS 15 or later.</p>
              </>
            )}
          </div>
          <img className="rn-brothers" src="/media/releases/brothers.webp" width={760} height={506} alt="" fetchPriority="high" decoding="async" />
        </header>
        <div className="rn-ribbon" aria-hidden="true" />

        {releases.length === 0 ? (
          <section className="rn-empty">
            <h2>The next release is on its way.</h2>
            <p>
              We are preparing a new Mac build. Downloads will return here once it is ready. Earlier alpha builds are no
              longer available from this website.
            </p>
            <ButtonLink href="/" variant="secondary" className="mt-8">Explore clemii</ButtonLink>
          </section>
        ) : (
          <ol className="rn-timeline" aria-label="All releases">
            {releases.map((release, index) => (
              <li key={release.slug} className="rn-release" id={release.slug}>
                <div className="rn-when">
                  <span className="rn-version">{release.displayVersion}</span>
                  <time dateTime={release.releasedAt}>{release.displayDate}</time>
                  <span className="rn-channel">{release.channel}</span>
                </div>
                <div className="rn-rail" aria-hidden="true"><span className="rn-node" /></div>
                <article className="rn-body" aria-labelledby={`${release.slug}-title`}>
                  <h2 id={`${release.slug}-title`}>
                    <Link to="/releases/$slug" params={{ slug: release.slug }}>{release.title}</Link>
                  </h2>
                  <p className="rn-summary">{release.summary}</p>
                  <Link to="/releases/$slug" params={{ slug: release.slug }} tabIndex={-1} aria-hidden="true" className="rn-picture">
                    <ReleasePicture release={release} eager={index === 0} />
                  </Link>
                  <ReleaseChanges release={release} level="h3" />
                  <Link
                    to="/releases/$slug"
                    params={{ slug: release.slug }}
                    className="rn-text-link rn-more"
                    aria-label={`Open permanent page for ${release.displayVersion}`}
                  >
                    Release page<span aria-hidden="true">→</span>
                  </Link>
                </article>
              </li>
            ))}
          </ol>
        )}
        <FollowAlong />
      </main>
      <Footer />
    </div>
  );
}

export function ReleaseDetailPage({ release }: { release: ClemiiRelease }) {
  const index = releases.indexOf(release);
  const newer = index > 0 ? releases[index - 1] : undefined;
  const older = releases[index + 1];
  return (
    <div className="releases">
      <DocumentMetadata
        title={`clemii ${release.displayVersion} release notes`}
        description={release.summary}
        canonicalPath={releasePath(release)}
        indexable={release.visibility === "public"}
      />
      <Header navigationLabel="Release navigation" />
      <main>
        <article className="rn-detail" aria-labelledby="release-title">
          <Link to="/releases" className="rn-back"><span aria-hidden="true">←</span>All releases</Link>
          <div className="rn-meta">
            <span className="rn-version">{release.displayVersion}</span>
            <span aria-hidden="true">·</span>
            <time dateTime={release.releasedAt}>{release.displayDate}</time>
            <span aria-hidden="true">·</span>
            <span>{release.channel}</span>
          </div>
          <h1 id="release-title">{release.title}</h1>
          <p className="rn-summary">{release.summary}</p>
          <div className="rn-picture"><ReleasePicture release={release} eager /></div>

          <ReleaseChanges release={release} level="h2" />

          {release.notes.length > 0 && (
            <section className="rn-notes" aria-labelledby="release-good-to-know">
              <h2 id="release-good-to-know">Good to know</h2>
              <ul>{release.notes.map((note) => <li key={note}>{note}</li>)}</ul>
            </section>
          )}
          <p className="rn-build">Build {release.build} · {release.systemRequirements}</p>

          {(older || newer) && (
            <nav className="rn-neighbours" aria-label="More releases">
              {older && (
                <Link to="/releases/$slug" params={{ slug: older.slug }} data-direction="older">
                  <span>← Older · {older.displayVersion}</span>
                  <strong>{older.title}</strong>
                </Link>
              )}
              {newer && (
                <Link to="/releases/$slug" params={{ slug: newer.slug }} data-direction="newer">
                  <span>Newer · {newer.displayVersion} →</span>
                  <strong>{newer.title}</strong>
                </Link>
              )}
            </nav>
          )}
        </article>
        <FollowAlong />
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

// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
import { Fragment, type ReactNode } from "react";
import type { BlogLanguage } from "@clemii/article/taxonomy";
import { blogCopy } from "../../shared/blog";
import { DocumentMetadata } from "../components/DocumentMetadata";
import { Footer } from "../layout/Footer";
import { BlogArrow, BlogHeader } from "./BlogArticlePage";
import { BlogDownloadBand } from "./BlogDownloadBand";
import "./blog.css";

/** A section of a trust page: a heading and its paragraphs or lists. */
export type PolicySection = { heading: string; body: ReactNode[] };

/**
 * The blog's trust pages (editorial policy, how we test): laid out as an
 * article, with the way back in the left margin and one reading column.
 */
export function BlogPolicyLayout({ lang, title, heading, lead, canonicalPath, summary, sections }: {
  lang: BlogLanguage;
  title: string;
  heading: string;
  lead: string;
  canonicalPath: string;
  /** Optional key facts shown above the sections. */
  summary?: { label: string; items: ReadonlyArray<readonly [term: string, detail: string]> };
  sections: PolicySection[];
}) {
  const copy = blogCopy[lang];
  return (
    <div className="min-h-screen bg-canvas text-ink" lang={lang}>
      <DocumentMetadata title={title} description={lead} canonicalPath={canonicalPath} language={lang} />
      <BlogHeader lang={lang} />
      <main className="blog-article-main">
        <article className="blog-article blog-policy" aria-labelledby="policy-title">
          <a className="blog-back" href={copy.indexPath}><BlogArrow direction="back" />{copy.allArticles}</a>
          <header className="blog-article-header">
            <h1 id="policy-title">{heading}</h1>
            <p className="blog-policy-lead">{lead}</p>
          </header>
          <div className="blog-body blog-prose">
            {summary && (
              <section className="blog-policy-summary" aria-label={summary.label}>
                <p className="blog-policy-summary-label">{summary.label}</p>
                <dl>
                  {summary.items.map(([term, detail]) => (
                    <div key={term}><dt>{term}</dt><dd>{detail}</dd></div>
                  ))}
                </dl>
              </section>
            )}
            {sections.map((section) => (
              <section key={section.heading}>
                <h2>{section.heading}</h2>
                {section.body.map((block, index) => typeof block === "string" ? <p key={index}>{block}</p> : <Fragment key={index}>{block}</Fragment>)}
              </section>
            ))}
          </div>
        </article>
      </main>
      <BlogDownloadBand lang={lang} />
      <Footer />
    </div>
  );
}

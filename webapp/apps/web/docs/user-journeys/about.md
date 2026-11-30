# About page

A visitor wants to know what clemii is, what it stands for, who makes it and how to take part.

ABOUT-001: the footer's "About clemii" link opens `/about` in English and `/de/ueber-clemii` in German (du form, like the landing page). The page tells one story, one focus per screen, in short sentences without colons or semicolons: the hero ("Made for your voice. Built in the open.", the second line in the logo's violet) with the two brothers before the globe; what clemii holds on to (its purpose on the left, the four values on the right: yours not ours, open by default with a GitHub link, honest about your data with a privacy policy link, craft); the vision for 2035 on a night sky with the brothers standing on a planet's horizon; the brothers and where the name comes from; the maker as a short personal note beside his photos (author data: LinkedIn, GitHub, the author page when that language's blog has one); three ways to join in (Discord, GitHub issues, email from `legalConfig.operator.email`), each with a brother; and a closing download banner that clemii peeks over. Purpose, values and vision are the owner's own (Collins and Porras, "Building Your Company's Vision"); factual statements repeat what the landing page, FAQ, legal configuration or author data already says. Links on the page share one sign, a chevron that becomes an arrow on hover.

ABOUT-002: both addresses are prerendered and indexable, with their own title, description and canonical, reciprocal hreflang links (English as `x-default`), sitemap entries, and AboutPage structured data whose main entity is the site's Organization with the maker as founder and GitHub and Discord as its profiles. The footer's language switcher moves between the two.

ABOUT-003: the page fits 320px without horizontal scrolling. Its artwork is baked WebP (`scripts/generate-mascot.ts`) and the maker's photos are small WebP files without metadata, hashed by the build: no 3D scene. Sections below the fold rise into view as they are scrolled to, the hero brothers float and the photos fan out on hover; with Reduce Motion, or without script, everything simply stands.

Tests: `tests/about.spec.ts`.

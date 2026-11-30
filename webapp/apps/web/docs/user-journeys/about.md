# About page

A visitor wants to know what clemii is, what it stands for, who makes it and how to take part.

ABOUT-001: the footer's "About clemii" link opens `/about` in English and `/de/ueber-clemii` in German (du form, like the landing page). The page shows the header, the two brothers before the logo's globe, what clemii does (dictation, Live Write, the beta assistant), its principles (local by default, the user's own cloud AI plan only as an opt-in, free and open source on GitHub, the privacy policy, Verified Messages), the brothers introduced with their profile pictures beside the logo, the maker from the blog's author data (portrait, role, bio, LinkedIn and GitHub, and the author page when that language's blog has one), and how to get involved: Discord, GitHub issues and email (`legalConfig.operator.email`), followed by the download. Every statement repeats something the landing page, FAQ, legal configuration or author data already says.

ABOUT-002: both addresses are prerendered and indexable, with their own title, description and canonical, reciprocal hreflang links (English as `x-default`), sitemap entries, and AboutPage structured data whose main entity is the site's Organization with the maker as founder and GitHub and Discord as its profiles. The footer's language switcher moves between the two.

ABOUT-003: the page fits 320px without horizontal scrolling. Its artwork is baked WebP (`scripts/generate-mascot.ts`): no 3D scene, no CSS or SVG filters.

Tests: `tests/about.spec.ts`.

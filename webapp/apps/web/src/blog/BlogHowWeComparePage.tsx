// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
import { editorialPolicyPath, howWeComparePath, type BlogLanguage } from "@clemii/article/taxonomy";
import { blogCopy } from "../../shared/blog";
import { legalConfig } from "../../shared/legal";
import { communityLinks } from "../../shared/site";
import { BlogPolicyLayout, type PolicySection } from "./BlogPolicyLayout";

// How comparison articles are researched: desk research from vendor pages and
// public user feedback. Other apps are never lab-tested, so nothing here may
// suggest accuracy or speed tests of them. The speech model part describes
// benchmarks/speech-models/README.md; keep the two in sync and never state a
// result here: results live in the articles and the benchmarks.
const benchmarksURL = `${communityLinks.github}/tree/main/benchmarks`;
const email = legalConfig.operator.email;

const content: Record<BlogLanguage, { lead: string; summary: { label: string; items: Array<[string, string]> }; sections: PolicySection[] }> = {
  en: {
    lead: "How the comparison articles on the clemii blog are researched: where the facts come from, how we read what users say, what plays no part, and the limits of the method.",
    summary: {
      label: "The method at a glance",
      items: [
        ["Facts", "Only from each vendor's own pages, with the retrieval date"],
        ["User opinions", "Public feedback, grouped into themes and linked"],
        ["Lab tests of other apps", "None, so no accuracy or speed claims about them"],
        ["Model numbers", "Only from our own open benchmarks"],
        ["Re-checked", "Every 3 months, shown as the Updated date"],
        ["Paid placement", "None, and no affiliate links"],
      ],
    },
    sections: [
      { heading: "What this page covers", body: [
        <p>When an article compares dictation apps for Mac, on their own or head to head, this page explains how it was researched, so you can judge it before you rely on it. How articles are researched, written and corrected in general is in our <a href={editorialPolicyPath("en")}>editorial policy</a>.</p>,
      ] },
      { heading: "Where the facts come from", body: [
        "Features, plans, prices, supported platforms, where speech is processed and privacy terms come only from each vendor's own pages: pricing pages, documentation, privacy policies, terms and changelogs. Each of these sources is listed in the article with the date we retrieved it.",
      ] },
      { heading: "What users say", body: [
        "To show how apps work for the people who use them, we read public user feedback: Reddit, App Store and Mac App Store reviews, Product Hunt reviews, Hacker News and forums.",
        <ul>
          <li><strong>Themes.</strong> We group comments into recurring themes, such as accuracy with accents, price or privacy concerns, and quote or link representative comments.</li>
          <li><strong>Stated scope.</strong> Each article says how many sources we looked at and when.</li>
          <li><strong>Opinions stay opinions.</strong> What users say is presented as their opinion, with a link, never as our finding. We do not claim that a theme applies to every user.</li>
          <li><strong>No scores of our own.</strong> This is qualitative research: we do not calculate star averages or ratings of our own.</li>
        </ul>,
      ] },
      { heading: "No lab tests of other apps", body: [
        "We do not run accuracy or speed tests on other apps, so our articles make no accuracy or speed claims about them. Where users describe accuracy or speed, it appears as their opinion, as described above.",
      ] },
      { heading: "How we measure speech models", body: [
        "Numbers about speech models such as Whisper and Parakeet come only from our own open benchmarks. They use public test data, so anyone can run them again:",
        <ul>
          <li><strong>Data:</strong> the first 100 English and the first 100 German clips from the test split of Google's FLEURS dataset, which is clean read speech.</li>
          <li><strong>Accuracy:</strong> word error rate, computed with the open-source jiwer library after the same text normalisation for every model: Unicode normalisation, lowercase, punctuation removed except apostrophes, numbers left as they are.</li>
          <li><strong>Speed:</strong> audio length divided by processing time, so 50x means one minute of audio in a little over a second. Each model runs in its own process, after one warm-up clip that does not count.</li>
          <li><strong>Setup:</strong> the Mac, the macOS version, the software versions and the date of every run are in the benchmark's README.</li>
        </ul>,
        <p>These numbers come from Apple's MLX framework, not from clemii, which runs its speech model through Core ML. They show how the models compare with each other, not how fast a particular app is. The scripts, settings and raw results are in the <a href={benchmarksURL}>benchmarks folder on GitHub</a>. For small language models that write text, we measure writing speed only, not the quality of the writing.</p>,
      ] },
      { heading: "How often we re-check", body: [
        "Apps change quickly. We re-check comparison and pricing articles every three months and set their Updated date at each re-check, so the date shows when they were last checked. When a re-check changes a feature, a price or a recommendation, we correct the article too.",
      ] },
      { heading: "What plays no part", body: [
        <ul>
          <li>Marketing superlatives, a vendor's or our own, such as "the most accurate" or "the fastest".</li>
          <li>Money. We have no affiliate deals and no paid placements.</li>
          <li>Whether an app is ours. clemii is described from the same kinds of sources, with the same care, as every other app.</li>
        </ul>,
      ] },
      { heading: "clemii in our comparisons", body: [
        "clemii is made by the people who write this blog, so we have a stake in how it comes across. That is why its limits are shown next to its strengths: it is an alpha release, it needs a Mac with Apple silicon and macOS 15 or later, and there is no Windows or iPhone app.",
      ] },
      { heading: "Limits of the method", body: [
        "Public feedback leans toward people who had problems or hold strong opinions, so it shows which themes come up, not how common they are. Vendor pages can change at any time; the retrieval date shows which version an article describes. Without lab tests of other apps, we cannot say which app recognises your voice best. The speech model benchmarks use clean read speech: meetings, strong accents and background noise score worse.",
      ] },
      { heading: "Report an error", body: [
        <p>If a fact looks wrong or is out of date, write to <a href={`mailto:${email}`}>{email}</a>. We check it and correct the article. A corrected fact, price or recommendation gets a dated note that says what changed.</p>,
      ] },
    ],
  },
  de: {
    lead: "Wie die Vergleichsartikel im clemii Blog recherchiert werden: woher die Fakten stammen, wie Nutzerstimmen ausgewertet werden, was keine Rolle spielt und wo die Methode an Grenzen stößt.",
    summary: {
      label: "Die Methode auf einen Blick",
      items: [
        ["Fakten", "Nur von den Seiten des jeweiligen Herstellers, mit Abrufdatum"],
        ["Nutzerstimmen", "Öffentliches Feedback, nach Themen gruppiert und verlinkt"],
        ["Eigene Tests anderer Apps", "Keine, daher keine Aussagen zu Genauigkeit oder Tempo"],
        ["Zahlen zu Modellen", "Nur aus den offenen Benchmarks von clemii"],
        ["Nachgeprüft", "Alle 3 Monate, sichtbar am Datum der Aktualisierung"],
        ["Bezahlte Platzierung", "Keine, auch keine Affiliate-Links"],
      ],
    },
    sections: [
      { heading: "Worum es geht", body: [
        <p>Vergleicht ein Artikel im clemii Blog Diktier-Apps für den Mac, einzeln oder direkt gegeneinander, erklärt diese Seite, wie er recherchiert wurde, damit er sich einordnen lässt. Wie Artikel allgemein recherchiert, geschrieben und korrigiert werden, steht in den <a href={editorialPolicyPath("de")}>redaktionellen Richtlinien</a>.</p>,
      ] },
      { heading: "Woher die Fakten stammen", body: [
        "Funktionen, Tarife, Preise, unterstützte Plattformen, der Ort der Sprachverarbeitung und Datenschutzbedingungen stammen nur von den Seiten des jeweiligen Herstellers: Preisseiten, Dokumentation, Datenschutzerklärungen, Nutzungsbedingungen und Changelogs. Jede dieser Quellen steht im Artikel mit dem Datum, an dem sie abgerufen wurde.",
      ] },
      { heading: "Was Nutzer sagen", body: [
        "Wie sich Apps im Alltag bewähren, zeigt öffentliches Feedback: Reddit, Bewertungen im App Store und Mac App Store, Bewertungen auf Product Hunt, Hacker News und Foren.",
        <ul>
          <li><strong>Themen.</strong> Kommentare werden nach wiederkehrenden Themen gruppiert, etwa Genauigkeit bei Akzenten, Preis oder Bedenken beim Datenschutz. Typische Kommentare werden zitiert oder verlinkt.</li>
          <li><strong>Offener Umfang.</strong> Jeder Artikel nennt, wie viele Quellen ausgewertet wurden und wann.</li>
          <li><strong>Meinungen bleiben Meinungen.</strong> Nutzerstimmen erscheinen als Meinung der Nutzer, mit Link, nie als eigenes Ergebnis. Ein Thema gilt nicht automatisch für alle Nutzer.</li>
          <li><strong>Keine eigenen Bewertungen.</strong> Die Auswertung ist qualitativ: Es werden keine eigenen Sterne-Durchschnitte oder Noten berechnet.</li>
        </ul>,
      ] },
      { heading: "Keine eigenen Tests anderer Apps", body: [
        "Andere Apps werden nicht auf Genauigkeit oder Tempo getestet. Deshalb enthalten die Artikel keine Aussagen zu Genauigkeit oder Tempo dieser Apps. Beschreiben Nutzer Genauigkeit oder Tempo, erscheint das als ihre Meinung, wie oben beschrieben.",
      ] },
      { heading: "So werden Sprachmodelle gemessen", body: [
        "Zahlen zu Sprachmodellen wie Whisper und Parakeet stammen nur aus den offenen Benchmarks von clemii. Sie nutzen öffentliche Testdaten, damit jeder sie wiederholen kann:",
        <ul>
          <li><strong>Daten:</strong> die ersten 100 englischen und die ersten 100 deutschen Clips aus dem Test-Split des FLEURS-Datensatzes von Google, also sauber vorgelesene Sprache.</li>
          <li><strong>Genauigkeit:</strong> Wortfehlerrate, berechnet mit der Open-Source-Bibliothek jiwer, nach derselben Textnormalisierung für jedes Modell: Unicode-Normalisierung, Kleinschreibung, Satzzeichen außer Apostrophen entfernt, Zahlen unverändert.</li>
          <li><strong>Tempo:</strong> Audiolänge geteilt durch Rechenzeit; 50x heißt, eine Minute Audio ist in gut einer Sekunde verarbeitet. Jedes Modell läuft in einem eigenen Prozess, nach einem Aufwärm-Clip, der nicht zählt.</li>
          <li><strong>Aufbau:</strong> Mac, macOS-Version, Software-Versionen und Datum jedes Durchlaufs stehen in der README des Benchmarks.</li>
        </ul>,
        <p>Diese Zahlen stammen aus Apples MLX-Framework, nicht aus clemii, das sein Sprachmodell über Core ML ausführt. Sie zeigen, wie die Modelle untereinander abschneiden, nicht, wie schnell eine bestimmte App ist. Skripte, Einstellungen und Rohdaten liegen im <a href={benchmarksURL}>Benchmark-Ordner auf GitHub</a>. Bei kleinen KI-Modellen, die Text schreiben, wird nur das Schreibtempo gemessen, nicht die Qualität der Texte.</p>,
      ] },
      { heading: "Wie oft nachgeprüft wird", body: [
        "Apps ändern sich schnell. Vergleichs- und Preisartikel werden alle drei Monate erneut geprüft, und bei jeder Prüfung wird ihr Aktualisierungsdatum gesetzt. So zeigt das Datum, wann zuletzt geprüft wurde. Ändert sich dabei eine Funktion, ein Preis oder eine Empfehlung, wird auch der Artikel korrigiert.",
      ] },
      { heading: "Was keine Rolle spielt", body: [
        <ul>
          <li>Superlative aus der Werbung, ob vom Hersteller oder von clemii selbst, etwa „am genauesten“ oder „am schnellsten“.</li>
          <li>Geld. Es gibt keine Affiliate-Partnerschaften und keine bezahlten Platzierungen.</li>
          <li>Ob eine App aus dem eigenen Haus stammt. clemii wird aus denselben Arten von Quellen und mit derselben Sorgfalt beschrieben wie jede andere App.</li>
        </ul>,
      ] },
      { heading: "clemii in den Vergleichen", body: [
        "clemii stammt von denselben Leuten, die diesen Blog schreiben. Deshalb stehen die Grenzen von clemii neben seinen Stärken: clemii ist eine Alpha-Version, braucht einen Mac mit Apple Silicon und macOS 15 oder neuer, und es gibt keine App für Windows oder das iPhone.",
      ] },
      { heading: "Grenzen der Methode", body: [
        "Öffentliches Feedback stammt eher von Menschen mit Problemen oder starken Meinungen. Es zeigt, welche Themen auftauchen, nicht, wie häufig sie sind. Herstellerseiten können sich jederzeit ändern; das Abrufdatum zeigt, welchen Stand ein Artikel beschreibt. Ohne eigene Tests anderer Apps lässt sich nicht sagen, welche App eine bestimmte Stimme am besten erkennt. Die Benchmarks der Sprachmodelle nutzen sauber vorgelesene Sprache: Besprechungen, starke Akzente und Hintergrundgeräusche schneiden schlechter ab.",
      ] },
      { heading: "Fehler melden", body: [
        <p>Wirkt eine Angabe falsch oder ist sie veraltet, bitte an <a href={`mailto:${email}`}>{email}</a> schreiben. Die Meldung wird geprüft und der Artikel korrigiert. Eine korrigierte Angabe, ein korrigierter Preis oder eine geänderte Empfehlung bekommt einen datierten Hinweis, was sich geändert hat.</p>,
      ] },
    ],
  },
};

export function BlogHowWeComparePage({ lang }: { lang: BlogLanguage }) {
  const copy = blogCopy[lang];
  const page = content[lang];
  return (
    <BlogPolicyLayout lang={lang} title={copy.howWeCompareTitle} heading={copy.howWeCompareHeading} lead={page.lead}
      canonicalPath={howWeComparePath(lang)} summary={page.summary} sections={page.sections} />
  );
}

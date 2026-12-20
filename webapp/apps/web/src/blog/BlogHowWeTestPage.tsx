// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
import { editorialPolicyPath, howWeTestPath, type BlogLanguage } from "@clemii/article/taxonomy";
import { blogCopy } from "../../shared/blog";
import { legalConfig } from "../../shared/legal";
import { communityLinks } from "../../shared/site";
import { BlogPolicyLayout, type PolicySection } from "./BlogPolicyLayout";

// The protocol every test and comparison on the blog follows. The speech model
// part describes benchmarks/speech-models/README.md; keep the two in sync and
// never state a result here: results live in the articles and the benchmarks.
const benchmarksURL = `${communityLinks.github}/tree/main/benchmarks`;
const email = legalConfig.operator.email;

const content: Record<BlogLanguage, { lead: string; summary: { label: string; items: Array<[string, string]> }; sections: PolicySection[] }> = {
  en: {
    lead: "The protocol behind every test and comparison on the clemii blog: what we measure, on which Mac, where the facts come from, and what plays no part in a result.",
    summary: {
      label: "The protocol at a glance",
      items: [
        ["Same audio", "Identical recordings for every app, through a virtual audio input"],
        ["Measured", "Word error rate, and time from the end of speech to text"],
        ["Settings", "Defaults, with app version and plan noted"],
        ["Facts", "Only from the vendor's own pages, with the retrieval date"],
        ["Re-checked", "Every 3 months for comparisons and pricing, shown as the Updated date"],
        ["Paid placement", "None, and no affiliate links"],
      ],
    },
    sections: [
      { heading: "What this page covers", body: [
        <p>When an article compares dictation apps for Mac or the speech models behind them, this page explains how the test was done, so you can judge a result before you rely on it. How articles are researched, written and corrected in general is in our <a href={editorialPolicyPath("en")}>editorial policy</a>.</p>,
      ] },
      { heading: "How we compare dictation apps", body: [
        "Whether an article puts two apps head to head or tests many at once, every app goes through the same protocol:",
        <ul>
          <li><strong>The same audio for every app.</strong> We play the same set of English and German recordings into each app on one test Mac through a virtual audio input, so every app hears exactly the same speech.</li>
          <li><strong>Default settings.</strong> Each app runs with its default settings unless the article says otherwise. We note the app version and the plan we used: free, trial or paid.</li>
          <li><strong>Accuracy.</strong> We compare each app's text with a transcript of the recordings that was checked by hand, and report the word error rate: the share of words the app got wrong, left out or added. Lower is better. It uses the same text normalisation as our speech model benchmarks, described below.</li>
          <li><strong>Speed.</strong> We measure the time from the end of speech until the text appears in the text field.</li>
        </ul>,
      ] },
      { heading: "How we measure speech models", body: [
        "Articles about speech models such as Whisper and Parakeet cite our open benchmarks. They use public test data, so anyone can run them again:",
        <ul>
          <li><strong>Data:</strong> the first 100 English and the first 100 German clips from the test split of Google's FLEURS dataset, which is clean read speech.</li>
          <li><strong>Accuracy:</strong> word error rate, computed with the open-source jiwer library after the same text normalisation for every model: Unicode normalisation, lowercase, punctuation removed except apostrophes, numbers left as they are.</li>
          <li><strong>Speed:</strong> audio length divided by processing time, so 50x means one minute of audio in a little over a second. Each model runs in its own process, after one warm-up clip that does not count.</li>
          <li><strong>Setup:</strong> the Mac, the macOS version, the software versions and the date of every run are in the benchmark's README.</li>
        </ul>,
        <p>These numbers come from Apple's MLX framework, not from clemii, which runs its speech model through Core ML. They show how the models compare with each other, not how fast a particular app is. The scripts, settings and raw results are in the <a href={benchmarksURL}>benchmarks folder on GitHub</a>. For small language models that write text, we measure writing speed only, not the quality of the writing.</p>,
      ] },
      { heading: "Where the facts come from", body: [
        "Prices, plans, features and privacy terms of other apps come only from the vendor's own pages: pricing pages, documentation, privacy policies and terms. Each of these sources is listed in the article with the date we retrieved it.",
      ] },
      { heading: "What every test names", body: [
        "Each test article names the Mac model, the macOS version, the version of every app or model and the test date, so you can tell whether a result still applies to you.",
      ] },
      { heading: "How often we re-check", body: [
        "Apps change quickly. We re-check comparisons and pricing articles every three months and set their Updated date at each re-check, so the date shows when they were last checked. When a re-check changes a result, a price or a recommendation, we correct the article too.",
      ] },
      { heading: "What plays no part", body: [
        <ul>
          <li>Marketing claims, a vendor's or our own. A result is what we measured.</li>
          <li>Money. We have no affiliate deals and no paid placements.</li>
          <li>Whether an app is ours. clemii goes through the same test as every other app.</li>
        </ul>,
      ] },
      { heading: "clemii in our tests", body: [
        "clemii is made by the people who write this blog, so we have a stake in how it does. That is why it is held to the same recordings and measurements as every other app, and its limits are shown next to its results: it is an alpha release, it needs a Mac with Apple silicon and macOS 15 or later, and there is no Windows or iPhone app.",
      ] },
      { heading: "Limits of our tests", body: [
        "We test on one Mac with our own recordings. Your voice, accent, microphone, room and settings can give different results, and so can another Mac. FLEURS is clean read speech: meetings, strong accents and background noise score worse.",
      ] },
      { heading: "Report an error", body: [
        <p>If a result looks wrong or a fact is out of date, write to <a href={`mailto:${email}`}>{email}</a>. We check it and correct the article. A corrected result, price or recommendation gets a dated note that says what changed.</p>,
      ] },
    ],
  },
  de: {
    lead: "Das Protokoll hinter jedem Test und Vergleich im clemii Blog: was gemessen wird, auf welchem Mac, woher die Fakten stammen und was für ein Ergebnis keine Rolle spielt.",
    summary: {
      label: "Das Protokoll auf einen Blick",
      items: [
        ["Gleiches Audio", "Identische Aufnahmen für jede App, über einen virtuellen Audioeingang"],
        ["Gemessen", "Wortfehlerrate und Zeit vom Ende der Sprache bis zum Text"],
        ["Einstellungen", "Standardeinstellungen, mit App-Version und Tarif"],
        ["Fakten", "Nur von den Seiten des Herstellers, mit Abrufdatum"],
        ["Nachgeprüft", "Alle 3 Monate bei Vergleichen und Preisen, sichtbar am Datum der Aktualisierung"],
        ["Bezahlte Platzierung", "Keine, auch keine Affiliate-Links"],
      ],
    },
    sections: [
      { heading: "Worum es geht", body: [
        <p>Vergleicht ein Artikel im clemii Blog Diktier-Apps für den Mac oder die Sprachmodelle dahinter, erklärt diese Seite, wie dabei getestet wird, damit sich jedes Ergebnis einordnen lässt. Wie Artikel allgemein recherchiert, geschrieben und korrigiert werden, steht in den <a href={editorialPolicyPath("de")}>redaktionellen Richtlinien</a>.</p>,
      ] },
      { heading: "So werden Diktier-Apps verglichen", body: [
        "Ob zwei Apps gegeneinander antreten oder viele in einem Test: Jede App durchläuft dasselbe Protokoll.",
        <ul>
          <li><strong>Dasselbe Audio für jede App.</strong> Dieselben englischen und deutschen Aufnahmen laufen auf einem Test-Mac über einen virtuellen Audioeingang in jede App. So hört jede App exakt dieselbe Sprache.</li>
          <li><strong>Standardeinstellungen.</strong> Jede App läuft mit ihren Standardeinstellungen, sofern der Artikel nichts anderes sagt. App-Version und genutzter Tarif (kostenlos, Testphase oder bezahlt) werden notiert.</li>
          <li><strong>Genauigkeit.</strong> Der Text jeder App wird mit einem von Hand geprüften Transkript der Aufnahmen verglichen. Daraus ergibt sich die Wortfehlerrate: der Anteil der Wörter, die falsch erkannt, ausgelassen oder hinzugefügt wurden. Niedriger ist besser. Dabei gilt dieselbe Textnormalisierung wie bei den Benchmarks der Sprachmodelle, die weiter unten beschrieben sind.</li>
          <li><strong>Tempo.</strong> Gemessen wird die Zeit vom Ende der Sprache, bis der Text im Textfeld steht.</li>
        </ul>,
      ] },
      { heading: "So werden Sprachmodelle gemessen", body: [
        "Artikel über Sprachmodelle wie Whisper und Parakeet zitieren die offenen Benchmarks von clemii. Sie nutzen öffentliche Testdaten, damit jeder sie wiederholen kann:",
        <ul>
          <li><strong>Daten:</strong> die ersten 100 englischen und die ersten 100 deutschen Clips aus dem Test-Split des FLEURS-Datensatzes von Google, also sauber vorgelesene Sprache.</li>
          <li><strong>Genauigkeit:</strong> Wortfehlerrate, berechnet mit der Open-Source-Bibliothek jiwer, nach derselben Textnormalisierung für jedes Modell: Unicode-Normalisierung, Kleinschreibung, Satzzeichen außer Apostrophen entfernt, Zahlen unverändert.</li>
          <li><strong>Tempo:</strong> Audiolänge geteilt durch Rechenzeit; 50x heißt, eine Minute Audio ist in gut einer Sekunde verarbeitet. Jedes Modell läuft in einem eigenen Prozess, nach einem Aufwärm-Clip, der nicht zählt.</li>
          <li><strong>Aufbau:</strong> Mac, macOS-Version, Software-Versionen und Datum jedes Durchlaufs stehen in der README des Benchmarks.</li>
        </ul>,
        <p>Diese Zahlen stammen aus Apples MLX-Framework, nicht aus clemii, das sein Sprachmodell über Core ML ausführt. Sie zeigen, wie die Modelle untereinander abschneiden, nicht, wie schnell eine bestimmte App ist. Skripte, Einstellungen und Rohdaten liegen im <a href={benchmarksURL}>Benchmark-Ordner auf GitHub</a>. Bei kleinen KI-Modellen, die Text schreiben, wird nur das Schreibtempo gemessen, nicht die Qualität der Texte.</p>,
      ] },
      { heading: "Woher die Fakten stammen", body: [
        "Preise, Tarife, Funktionen und Datenschutzbedingungen anderer Apps stammen nur von den Seiten des Herstellers selbst: Preisseiten, Dokumentation, Datenschutzerklärungen und Nutzungsbedingungen. Jede dieser Quellen steht im Artikel mit dem Datum, an dem sie abgerufen wurde.",
      ] },
      { heading: "Was jeder Test nennt", body: [
        "Jeder Testartikel nennt Mac-Modell, macOS-Version, die Version jeder App und jedes Modells und das Testdatum. So lässt sich einschätzen, ob ein Ergebnis noch gilt.",
      ] },
      { heading: "Wie oft nachgeprüft wird", body: [
        "Apps ändern sich schnell. Vergleiche und Preisartikel werden alle drei Monate erneut geprüft, und bei jeder Prüfung wird ihr Aktualisierungsdatum gesetzt. So zeigt das Datum, wann zuletzt geprüft wurde. Ändert sich dabei ein Ergebnis, ein Preis oder eine Empfehlung, wird auch der Artikel korrigiert.",
      ] },
      { heading: "Was keine Rolle spielt", body: [
        <ul>
          <li>Werbeaussagen, ob vom Hersteller oder von clemii selbst. Ein Ergebnis ist, was gemessen wurde.</li>
          <li>Geld. Es gibt keine Affiliate-Partnerschaften und keine bezahlten Platzierungen.</li>
          <li>Ob eine App aus dem eigenen Haus stammt. clemii durchläuft denselben Test wie jede andere App.</li>
        </ul>,
      ] },
      { heading: "clemii in den Tests", body: [
        "clemii stammt von denselben Leuten, die diesen Blog schreiben. Deshalb gelten für clemii dieselben Aufnahmen und Messungen wie für jede andere App, und seine Grenzen stehen neben seinen Ergebnissen: clemii ist eine Alpha-Version, braucht einen Mac mit Apple Silicon und macOS 15 oder neuer, und es gibt keine App für Windows oder das iPhone.",
      ] },
      { heading: "Grenzen der Tests", body: [
        "Getestet wird auf einem Mac mit eigenen Aufnahmen. Mit anderer Stimme, anderem Akzent, Mikrofon oder Raum, mit anderen Einstellungen oder auf einem anderen Mac können die Ergebnisse abweichen. FLEURS besteht aus sauber vorgelesener Sprache: Besprechungen, starke Akzente und Hintergrundgeräusche schneiden schlechter ab.",
      ] },
      { heading: "Fehler melden", body: [
        <p>Wirkt ein Ergebnis falsch oder ist eine Angabe veraltet, bitte an <a href={`mailto:${email}`}>{email}</a> schreiben. Die Meldung wird geprüft und der Artikel korrigiert. Ein korrigiertes Ergebnis, ein korrigierter Preis oder eine geänderte Empfehlung bekommt einen datierten Hinweis, was sich geändert hat.</p>,
      ] },
    ],
  },
};

export function BlogHowWeTestPage({ lang }: { lang: BlogLanguage }) {
  const copy = blogCopy[lang];
  const page = content[lang];
  return (
    <BlogPolicyLayout lang={lang} title={copy.howWeTestTitle} heading={copy.howWeTestHeading} lead={page.lead}
      canonicalPath={howWeTestPath(lang)} summary={page.summary} sections={page.sections} />
  );
}

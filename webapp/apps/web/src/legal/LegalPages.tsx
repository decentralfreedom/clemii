import type { ReactNode } from "react";
import { legalConfig } from "../../shared/legal";
import { DocumentMetadata } from "../components/DocumentMetadata";
import { Footer } from "../layout/Footer";
import { Header } from "../layout/Header";
import { BlogArrow } from "../blog/BlogArticlePage";
import "../blog/blog.css";

type LegalLanguage = "en" | "de";
type LegalPageKind = "imprint" | "privacy";

const routes: Record<LegalLanguage, Record<LegalPageKind, string>> = {
  en: { imprint: "/impressum", privacy: "/datenschutz" },
  de: { imprint: "/de/impressum", privacy: "/de/datenschutz" },
};

const labels = {
  en: {
    home: "Home",
    updated: "Last updated",
  },
  de: {
    home: "Startseite",
    updated: "Stand",
  },
} as const;

function LegalShell({
  language,
  page,
  title,
  description,
  updatedAt,
  children,
}: {
  language: LegalLanguage;
  page: LegalPageKind;
  title: string;
  description: string;
  updatedAt: string;
  children: ReactNode;
}) {
  const copy = labels[language];
  const canonicalPath = routes[language][page];

  return (
    <div className="min-h-screen bg-canvas text-ink">
      <DocumentMetadata
        title={`${title} - clemii`}
        description={description}
        canonicalPath={canonicalPath}
        indexable={!legalConfig.isPlaceholder}
        language={language}
      />
      <Header />
      <main className="blog-article-main">
        {/* Same layout as a blog article: the way home sits in the left margin. The
            footer switcher changes the language. */}
        <article className="blog-article" aria-labelledby="legal-title">
          <a className="blog-back" href={language === "de" ? "/de" : "/"}><BlogArrow direction="back" />{copy.home}</a>
          <header className="blog-article-header">
            <h1 id="legal-title" className="break-words font-display text-5xl font-bold tracking-[-0.05em] [hyphens:auto] sm:text-6xl">
              {title}
            </h1>
            <p className="mt-5 text-sm text-muted">
              {copy.updated}: {updatedAt}
            </p>
          </header>
          <div className="blog-body legal-copy space-y-12 text-[17px] leading-8 text-muted">
            {children}
          </div>
        </article>
      </main>
      <Footer />
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="font-display text-2xl font-bold tracking-[-0.03em] text-ink">
        {title}
      </h2>
      <div className="mt-4 space-y-4">{children}</div>
    </section>
  );
}

function Address({ language }: { language: LegalLanguage }) {
  const { operator } = legalConfig;
  return (
    <address className="not-italic">
      {operator.name}
      <br />
      {operator.careOf}
      <br />
      {operator.street}
      <br />
      {operator.postalCode} {operator.city}
      <br />
      {operator.country[language]}
    </address>
  );
}

function Contact({ language }: { language: LegalLanguage }) {
  const { operator } = legalConfig;
  return (
    <>
      <Address language={language} />
      <p>
        {language === "en" ? "Email" : "E-Mail"}: {" "}
        <a
          className="font-semibold text-ink underline underline-offset-4"
          href={`mailto:${operator.email}`}
        >
          {operator.email}
        </a>
      </p>
    </>
  );
}

export function ImprintPage({ language = "en" }: { language?: LegalLanguage }) {
  const { operator } = legalConfig;
  const english = language === "en";

  return (
    <LegalShell
      language={language}
      page="imprint"
      title={english ? "Legal notice" : "Impressum"}
      description={
        english
          ? "Provider identification and contact information for clemii."
          : "Anbieterkennzeichnung und Kontakt für clemii."
      }
      updatedAt={english ? "11 November 2026" : "11. November 2026"}
    >
      <Section title={english ? "Information under Section 5 DDG" : "Angaben gemäß § 5 DDG"}>
        <Address language={language} />
      </Section>

      <Section title={english ? "Contact" : "Kontakt"}>
        <p>
          {english ? "Email" : "E-Mail"}: {" "}
          <a
            className="font-semibold text-ink underline underline-offset-4"
            href={`mailto:${operator.email}`}
          >
            {operator.email}
          </a>
        </p>
      </Section>

      <Section title={english ? "VAT" : "Umsatzsteuer"}>
        <p>
          {english
            ? "VAT identification number under Section 27a of the German VAT Act: "
            : "Umsatzsteuer-Identifikationsnummer gemäß § 27a UStG: "}
          <span>{operator.vatId[language]}</span>
        </p>
      </Section>

      <Section title={english ? "Project status" : "Projektstatus"}>
        <p>{legalConfig.projectStatus[language]}</p>
        <p>
          {english
            ? "Sponsorship does not give sponsors access to messages, audio, proof contents or usage profiles."
            : "Sponsoring gewährt Sponsoren keinen Zugriff auf Nachrichten, Audiodaten, Proof-Inhalte oder Nutzungsprofile."}
        </p>
      </Section>

      <Section title={english ? "Consumer dispute resolution" : "Verbraucherstreitbeilegung"}>
        <p>
          {english
            ? "The provider is neither obliged nor currently willing to participate in dispute resolution proceedings before a consumer arbitration board."
            : "Der Anbieter ist nicht verpflichtet und derzeit nicht bereit, an Streitbeilegungsverfahren vor einer Verbraucherschlichtungsstelle teilzunehmen."}
        </p>
      </Section>

    </LegalShell>
  );
}

export function PrivacyPolicyPage({
  language = "en",
}: {
  language?: LegalLanguage;
}) {
  const { operator } = legalConfig;
  const english = language === "en";

  return (
    <LegalShell
      language={language}
      page="privacy"
      title={english ? "Privacy policy" : "Datenschutzerklärung"}
      description={
        english
          ? "How clemii handles data on the website, during downloads and for optional Verified Messages."
          : "Wie clemii auf der Website, beim Download und bei optionalen Verified Messages mit Daten umgeht."
      }
      updatedAt={english ? "29 December 2026" : "29. Dezember 2026"}
    >
      <Section title={english ? "1. Controller" : "1. Verantwortlicher"}>
        <Contact language={language} />
      </Section>

      <Section title={english ? "2. Principle: local processing" : "2. Grundsatz: lokale Verarbeitung"}>
        <p>
          {english
            ? "The core Mac app processes speech, transcripts, personal vocabulary and local AI refinements on the Mac. Using dictation or writing features alone does not transmit these contents to clemii."
            : "Die Kernfunktionen der Mac-App verarbeiten Sprache, Transkripte, persönliche Wörterbücher und lokale KI-Verfeinerungen grundsätzlich auf dem Mac. Diese Inhalte werden nicht allein durch die Nutzung der Diktier- oder Schreibfunktionen an clemii übertragen."}
        </p>
        <p>
          {english
            ? "Meetings: when you start a recording in the Mac app, it records your microphone and the sound your Mac plays. Recording, transcript, the distinction between speakers and, by default, the summary are made and stored on your Mac. clemii receives none of it. To notice a call, the app asks macOS which programs are using sound; it does not listen, and it stores neither the program nor the time. Recordings stay until you delete them. You decide whom you record: tell everyone beforehand and obtain their consent where it is required."
            : "Meetings: Startest du in der Mac-App eine Aufnahme, nimmt sie dein Mikrofon und den Ton auf, den dein Mac abspielt. Aufnahme, Transkript, die Unterscheidung der Sprecher und standardmäßig auch die Zusammenfassung entstehen und bleiben auf deinem Mac. clemii erhält nichts davon. Um einen Anruf zu bemerken, fragt die App macOS, welche Programme gerade Ton verwenden; sie hört dabei nicht mit und speichert weder Programm noch Zeitpunkt. Aufnahmen bleiben, bis du sie löschst. Du entscheidest, wen du aufnimmst: Informiere vorher alle und hole ihre Einwilligung ein, wo sie erforderlich ist."}
        </p>
        <p>
          {english
            ? "Data is transmitted to the clemii service only for features that explicitly require a network connection, particularly downloads, update checks and optional published Verified Messages."
            : "Eine Übertragung an den clemii-Dienst erfolgt nur für Funktionen, die eine Netzwerkverbindung ausdrücklich benötigen, insbesondere Downloads, Update-Prüfungen und optional veröffentlichte Verified Messages."}
        </p>
      </Section>

      <Section title={english ? "3. Website access and technical logs" : "3. Aufruf der Website und technische Protokolle"}>
        <p>
          {english ? "Our servers are hosted by " : "Unsere Server werden bei "}
          {legalConfig.hosting.provider[language]}, {legalConfig.hosting.address[language]}.
          {english ? " Server location: " : " Serverstandort: "}
          {legalConfig.hosting.serverLocation[language]}.
          {english
            ? " The website, proof service and database run on this infrastructure. The encrypted content of Verified Messages is stored on it and at Cloudflare (sections 4 and 5). Cloudflare also handles the connections described below; hosting in Germany does not mean all network processing is limited to Germany."
            : " Website, Proof-Dienst und Datenbank laufen auf dieser Infrastruktur. Der verschlüsselte Inhalt von Verified Messages wird dort und bei Cloudflare gespeichert (Ziffern 4 und 5). Cloudflare verarbeitet zusätzlich die unten beschriebenen Verbindungen; Hosting in Deutschland bedeutet nicht, dass sämtliche Netzwerkverarbeitung auf Deutschland beschränkt ist."}
        </p>
        <p>
          <a className="text-ink underline underline-offset-4" href={legalConfig.hosting.privacyURL}>
            {english ? "Hetzner privacy information" : "Datenschutzhinweise von Hetzner"}
          </a>
        </p>
        <p>
          {english
            ? "Accessing the website requires technical connection data, including the IP address, time, requested URL, referrer, browser and operating system information, and HTTP status. For abuse prevention, the API keeps IP-based request counters in server memory. Entries expire within two minutes for the current one-minute rate-limit windows, even when traffic stops. Each limiter holds at most 10,000 entries. The application does not create a persistent user profile from these counters. Infrastructure providers may also keep security and access logs."
            : "Beim Aufruf der Website fallen technische Verbindungsdaten an, darunter IP-Adresse, Zeitpunkt, angeforderte URL, Referrer, Browser- und Betriebssystemangaben sowie HTTP-Status. Zum Missbrauchsschutz hält die API IP-bezogene Anfragezähler im Server-Arbeitsspeicher. Einträge werden bei den derzeitigen einminütigen Zeitfenstern innerhalb von zwei Minuten entfernt, auch ohne weitere Anfragen. Jeder Limiter hält höchstens 10.000 Einträge. Die Anwendung erstellt daraus kein dauerhaftes Nutzerprofil. Infrastruktur-Anbieter können zusätzlich Sicherheits- und Zugriffsprotokolle führen."}
        </p>
        <p>
          {english
            ? "The purpose is to provide the website and API securely, reliably and with resistance to abuse. The legal basis is Article 6(1)(f) GDPR. The legitimate interest is operational security, error diagnosis and protection against automated attacks."
            : "Zweck ist die sichere, stabile und missbrauchsarme Bereitstellung der Website und API. Rechtsgrundlage ist Art. 6 Abs. 1 lit. f DSGVO. Das berechtigte Interesse liegt in Betriebssicherheit, Fehlerdiagnose und Abwehr automatisierter Angriffe."}
        </p>
        <p>
          {english
            ? "Technical hosting providers process connection data on the operator's instructions. Security logs are retained only for as long as required for reliable operation, incident analysis and legal obligations."
            : "Technische Hosting-Anbieter verarbeiten Verbindungsdaten im Auftrag des Betreibers. Sicherheitsprotokolle werden nur so lange aufbewahrt, wie es für den zuverlässigen Betrieb, die Analyse von Vorfällen und gesetzliche Pflichten erforderlich ist."}
        </p>
      </Section>

      <Section title={english ? "4. Cloudflare and app downloads" : "4. Cloudflare und App-Downloads"}>
        <p>Cloudflare, Inc., 101 Townsend Street, San Francisco, CA 94107, USA.</p>
        <p>
          {english
            ? "Cloudflare provides DNS, protection and delivery functions, as well as downloads of installation files. Versioned DMG files are stored in Cloudflare R2 and delivered through updates.clemii.com (and updates.behu.sh for builds released under the former name hush). The encrypted content of Verified Messages is stored in a non-public R2 bucket in the EU; Cloudflare does not receive the decryption key. Encrypted daily backups of the proof database are kept in a separate, non-public R2 bucket (see Verified Messages). Cloudflare processes connection and device information required for transmission, protection and caching."
            : "Für DNS, Schutz- und Auslieferungsfunktionen sowie den Download von Installationsdateien wird Cloudflare eingesetzt. Versionsgebundene DMG-Dateien liegen in Cloudflare R2 und werden über updates.clemii.com ausgeliefert (und über updates.behu.sh für Versionen, die unter dem früheren Namen hush erschienen sind). Der verschlüsselte Inhalt von Verified Messages liegt in einem nicht öffentlichen R2-Bucket in der EU; den Entschlüsselungsschlüssel erhält Cloudflare nicht. Verschlüsselte tägliche Sicherungen der Proof-Datenbank liegen in einem separaten, nicht öffentlichen R2-Bucket (siehe Verified Messages). Dabei verarbeitet Cloudflare insbesondere Verbindungs- und Geräteinformationen, die für Übertragung, Schutz und Zwischenspeicherung erforderlich sind."}
        </p>
        <p>
          {english
            ? "The legal basis is Article 6(1)(f) GDPR: secure and reliable delivery. Processing can also take place outside the EEA, including in the USA. Cloudflare's published data processing terms provide for the EU-US Data Privacy Framework and standard contractual clauses for restricted transfers. You can read these safeguards in the linked terms."
            : "Rechtsgrundlage ist Art. 6 Abs. 1 lit. f DSGVO: sichere und zuverlässige Auslieferung. Die Verarbeitung kann auch außerhalb des EWR, insbesondere in den USA, stattfinden. Die veröffentlichten Auftragsverarbeitungsbedingungen von Cloudflare sehen das EU-US Data Privacy Framework und Standardvertragsklauseln für beschränkte Übermittlungen vor. Diese Garantien sind in den verlinkten Bedingungen beschrieben."}
        </p>
        <p><a className="text-ink underline underline-offset-4" href="https://www.cloudflare.com/cloudflare-customer-dpa/">{english ? "Cloudflare data processing terms" : "Auftragsverarbeitungsbedingungen von Cloudflare"}</a></p>
      </Section>

      <Section title="5. Verified Messages">
        <p>
          {english
            ? "Verified Messages are optional. When one is published, the service processes the installation's public signing key, its fingerprint and type, app and platform versions, and timestamps. The private signing key stays on the Mac. The proof stores technical metadata, cryptographic bindings, encrypted content, size, status and expiry time."
            : "Verified Messages sind optional. Bei ihrer Veröffentlichung verarbeitet der Dienst den öffentlichen Signaturschlüssel der Installation, seinen Fingerabdruck und Typ, App- und Plattformversion sowie Zeitstempel. Der private Signaturschlüssel bleibt auf dem Mac. Für den Proof werden technische Metadaten, kryptografische Bindungen, verschlüsselter Inhalt, Größe, Status und Ablaufzeit gespeichert."}
        </p>
        <p>
          {english
            ? "The message content is encrypted on the Mac before transmission. The decryption key remains in the private fragment of the shared link and is not sent to the clemii service. Original audio is not uploaded as part of the public proof content. Anyone with the complete link can decrypt the encrypted content in their browser until it expires or is revoked."
            : "Der Nachrichteninhalt wird vor der Übertragung auf dem Mac verschlüsselt. Der Entschlüsselungsschlüssel steht im privaten Fragment des geteilten Links und wird nicht an den clemii-Dienst gesendet. Originalaudio wird nicht als Teil des öffentlichen Proof-Inhalts hochgeladen. Wer den vollständigen Link besitzt, kann den verschlüsselten Inhalt bis zum Ablauf oder Widerruf im eigenen Browser entschlüsseln."}
        </p>
        <p>
          {english
            ? "The purpose is the explicitly requested publication and technical verification of a proof. The legal basis is Article 6(1)(b) GDPR for the requested feature and Article 6(1)(f) GDPR for integrity, abuse prevention and error diagnosis."
            : "Zweck ist die ausdrücklich angeforderte Veröffentlichung und technische Verifikation eines Proofs. Rechtsgrundlage ist Art. 6 Abs. 1 lit. b DSGVO für die vom Nutzer angeforderte Funktion sowie Art. 6 Abs. 1 lit. f DSGVO für Integrität, Missbrauchsschutz und Fehlerdiagnose."}
        </p>
        <p>
          {english
            ? `Users choose an expiry between one minute and 90 days. After expiry or revocation, the service no longer returns the encrypted content. Encrypted objects, proof metadata and short aliases become eligible for automatic deletion 24 hours after expiry or revocation. Uncompleted reservations become eligible 24 hours after creation. Cleanup runs every minute in bounded batches and retries failures; outages or a backlog can delay removal. Expired one-time challenges are also deleted. The public installation key remains registered so the Mac can publish again. To request deletion, contact ${operator.email}. Deletion from live storage does not immediately remove backups. A daily backup of the proof database (installation keys, proof metadata and aliases, never message content or decryption keys) is stored encrypted at rest with Cloudflare R2, separate from the server, and deleted automatically after at most 9 days. Other recovery copies, for example from a server migration or kept because of an incident or a legal preservation requirement, have no fixed erasure deadline in the current alpha. Expiry or deletion cannot remove copies that recipients have already saved. Do not send your complete private link or decryption key in a support request.`
            : `Nutzer wählen eine Ablaufzeit von mindestens einer Minute und höchstens 90 Tagen. Nach Ablauf oder Widerruf liefert der Dienst den verschlüsselten Inhalt nicht mehr aus. Verschlüsselte Objekte, Proof-Metadaten und Kurzlinks werden 24 Stunden nach Ablauf oder Widerruf zur automatischen Löschung vorgesehen. Nicht abgeschlossene Reservierungen werden 24 Stunden nach Erstellung zur Löschung vorgesehen. Die Bereinigung läuft minütlich in begrenzten Stapeln und wiederholt fehlgeschlagene Löschungen; Störungen oder Rückstände können die Entfernung verzögern. Abgelaufene Einmal-Challenges werden ebenfalls gelöscht. Der öffentliche Installationsschlüssel bleibt registriert, damit der Mac erneut veröffentlichen kann. Für eine Löschanfrage wende dich an ${operator.email}. Die Löschung im laufenden Speicher entfernt Sicherungen nicht sofort. Eine tägliche Sicherung der Proof-Datenbank (Installationsschlüssel, Proof-Metadaten und Kurzlinks, nie Nachrichteninhalte oder Entschlüsselungsschlüssel) wird bei Cloudflare R2 getrennt vom Server und im Ruhezustand verschlüsselt gespeichert und nach höchstens 9 Tagen automatisch gelöscht. Andere Wiederherstellungskopien, etwa aus einer Servermigration oder wegen eines Vorfalls oder einer gesetzlichen Aufbewahrungspflicht, haben in der aktuellen Alpha keine feste Löschfrist. Ablauf oder Löschung entfernen keine bereits von Empfängern gespeicherten Kopien. Sende bei einer Support-Anfrage weder den vollständigen privaten Link noch den Entschlüsselungsschlüssel.`}
        </p>
      </Section>

      <Section title={english ? "6. Update checks" : "6. Update-Prüfungen"}>
        <p>
          {english
            ? "The app can use Sparkle to check for new versions. Update files and the signed update feed are delivered through updates.clemii.com (updates.behu.sh for builds released under the former name hush). This produces the connection data described in sections 3 and 4. Message text and audio are not transmitted. Section 7 explains what we count from these requests."
            : "Die App kann über Sparkle prüfen, ob eine neue Version verfügbar ist. Die Update-Dateien und das signierte Update-Feed werden über updates.clemii.com ausgeliefert (updates.behu.sh für Versionen, die unter dem früheren Namen hush erschienen sind). Hierbei fallen die unter Ziffer 3 und 4 beschriebenen Verbindungsdaten an. Es werden keine Nachrichtentexte oder Audiodaten übertragen. Was wir aus diesen Anfragen zählen, steht in Ziffer 7."}
        </p>
        <p>
          {english
            ? "Optional speech and AI models are downloaded from their distribution services, including Hugging Face. Those services receive the requested model URL and technical connection data such as your IP address. The model download itself does not upload your audio or messages. Opening a website through the assistant also connects to that website, whose privacy policy applies."
            : "Optionale Sprach- und KI-Modelle werden von ihren Distributionsdiensten heruntergeladen, darunter Hugging Face. Diese Dienste erhalten die angeforderte Modell-URL und technische Verbindungsdaten wie deine IP-Adresse. Der Modell-Download selbst lädt keine Audiodaten oder Nachrichten hoch. Öffnet der Assistent eine Website, entsteht außerdem eine Verbindung zu dieser Website; dort gelten deren Datenschutzhinweise."}
        </p>
        <p><a className="text-ink underline underline-offset-4" href="https://huggingface.co/privacy">{english ? "Hugging Face privacy information" : "Datenschutzhinweise von Hugging Face"}</a></p>
      </Section>

      <Section title={english ? "7. What clemii counts" : "7. Was clemii zählt"}>
        <p>
          {english
            ? "We want to know how many people use clemii and which versions are in use, so that security updates reach everyone. For this we count update checks and downloads as totals per day. We count requests, not people."
            : "Wir möchten wissen, wie viele Menschen clemii nutzen und welche Versionen im Einsatz sind, damit Sicherheitsupdates alle erreichen. Dafür zählen wir Update-Prüfungen und Downloads als Summen pro Tag. Wir zählen Anfragen, keine Menschen."}
        </p>
        <p>
          {english
            ? "When the app checks for updates (section 6), it sends the app version with the request, for example “clemii/0.1.0 Sparkle/2.9.0”. This is how every app that uses Sparkle checks for updates. The request contains no user, device or installation ID, and nothing about what you dictate or write. Counting adds nothing to this request and reads nothing new on your Mac."
            : "Prüft die App auf Updates (Ziffer 6), sendet sie dabei die App-Version mit, zum Beispiel „clemii/0.1.0 Sparkle/2.9.0“. So prüft jede App, die Sparkle verwendet, auf Updates. Die Anfrage enthält keine Nutzer-, Geräte- oder Installationskennung und nichts darüber, was du diktierst oder schreibst. Das Zählen fügt dieser Anfrage nichts hinzu und liest nichts Neues auf deinem Mac."}
        </p>
        <p>
          {english
            ? "A small program at Cloudflare (a Cloudflare Worker) passes requests for the update feed, the update downloads (full archives and smaller delta updates) and the installers (DMG) on unchanged and counts them. We store only daily totals: the day, the kind of request (update check, full update, delta update or installer), the app version and the number. Versions the Worker does not recognise are counted as “other”."
            : "Ein kleines Programm bei Cloudflare (ein Cloudflare Worker) reicht Anfragen nach dem Update-Feed, nach Update-Downloads (vollständige Archive und kleinere Delta-Updates) und nach Installationsdateien (DMG) unverändert weiter und zählt sie. Wir speichern nur Tagessummen: den Tag, die Art der Anfrage (Update-Prüfung, vollständiges Update, Delta-Update oder Installationsdatei), die App-Version und die Anzahl. Versionen, die der Worker nicht erkennt, zählen als „other“."}
        </p>
        <p>
          {english
            ? "To leave out repeated requests, the Worker computes a one-way hash (SHA-256) of the IP address, the app or browser identifier (User-Agent) and a random value that changes every day, separately for each kind of request and version. A request with the same hash counts only once while the Worker keeps the day in its working memory; after a few minutes without requests it starts again with a new random value, so the totals can still include repeats. IP addresses and User-Agents are not stored. The random value and the hashes are kept only in the Worker’s working memory, are never written to storage, and are deleted when the day ends (UTC), or earlier if the Worker restarts. After that, nobody can be recognised from one day to the next, not even by us. We keep no request log."
            : "Um wiederholte Anfragen herauszurechnen, bildet der Worker für jede Art von Anfrage und jede Version einen Einweg-Hash (SHA-256) aus IP-Adresse, App- oder Browserkennung (User-Agent) und einem Zufallswert, der sich jeden Tag ändert. Eine Anfrage mit demselben Hash zählt nur einmal, solange der Worker den Tag im Arbeitsspeicher hält; nach einigen Minuten ohne Anfragen beginnt er mit einem neuen Zufallswert, daher können die Summen trotzdem Wiederholungen enthalten. IP-Adressen und User-Agents werden nicht gespeichert. Der Zufallswert und die Hashes liegen nur im Arbeitsspeicher des Workers, werden nie dauerhaft gespeichert und am Tagesende (UTC) gelöscht, bei einem Neustart des Workers auch früher. Danach lässt sich niemand von einem Tag zum nächsten wiedererkennen, auch nicht durch uns. Wir führen kein Anfrageprotokoll."}
        </p>
        <p>
          {english
            ? "The legal basis is Article 6(1)(f) GDPR. Our legitimate interest is knowing how many installations receive updates and how quickly new versions arrive, so that we can plan releases and fix problems. Only daily totals remain, and they describe no person. Cloudflare processes the requests on our behalf (section 4). You can object at any time (section 12)."
            : "Rechtsgrundlage ist Art. 6 Abs. 1 lit. f DSGVO. Unser berechtigtes Interesse besteht darin, zu wissen, wie viele Installationen Updates erhalten und wie schnell neue Versionen ankommen, um Veröffentlichungen zu planen und Fehler zu beheben. Übrig bleiben nur Tagessummen, die keine Person beschreiben. Cloudflare verarbeitet die Anfragen in unserem Auftrag (Ziffer 4). Du kannst jederzeit widersprechen (Ziffer 12)."}
        </p>
        <p>
          {english
            ? "To turn off automatic update checks, click the clemii icon in the menu bar, choose Settings…, then About, and turn off “Check for updates automatically”. In versions before clemii 0.1.0-alpha.17, quit clemii and run this command in Terminal instead:"
            : "Um die automatische Update-Prüfung auszuschalten, klicke in der Menüleiste auf das clemii-Symbol, wähle Settings…, dann About, und schalte „Check for updates automatically“ aus. In Versionen vor clemii 0.1.0-alpha.17 beende clemii stattdessen und führe diesen Befehl im Terminal aus:"}
        </p>
        <pre className="whitespace-pre-wrap rounded-lg bg-ink/5 px-4 py-3 font-mono text-sm [overflow-wrap:anywhere] [font-variant-ligatures:none]"><code>defaults write com.decentralfreedom.clemii SUEnableAutomaticChecks -bool false</code></pre>
        <p>
          {english
            ? "clemii then checks for updates only when you choose “Check for Updates…” in its menu, and you need to look for security updates yourself. To turn automatic checks on again, turn the switch back on, or run the same command with “true” instead of “false”."
            : "clemii sucht dann nur noch nach Updates, wenn du im Menü „Check for Updates…“ wählst, und du musst selbst nach Sicherheitsupdates schauen. Um die automatische Prüfung wieder einzuschalten, schalte den Schalter wieder ein oder führe denselben Befehl mit „true“ statt „false“ aus."}
        </p>
      </Section>

      <Section title={english ? "8. Optional ChatGPT connection in the app" : "8. Optionale ChatGPT-Verbindung in der App"}>
        <p>
          {english
            ? "Live Write, the assistant and meeting notes are written on your Mac by default. You can instead connect your own ChatGPT plan and turn it on separately for each feature. Before anything is sent, the app asks for your consent and says what will be sent. You sign in on OpenAI's website; the app never receives your OpenAI password or your ChatGPT chats. The sign-in tokens are kept in your Mac's keychain."
            : "Live Write, der Assistent und Meeting-Notizen werden standardmäßig auf deinem Mac geschrieben. Du kannst stattdessen deinen eigenen ChatGPT-Tarif verbinden und ihn für jede Funktion einzeln einschalten. Bevor etwas gesendet wird, bittet die App um deine Einwilligung und nennt, was gesendet wird. Die Anmeldung erfolgt auf der Website von OpenAI; die App erhält weder dein OpenAI-Passwort noch deine ChatGPT-Chats. Die Anmeldedaten werden im Schlüsselbund deines Macs gespeichert."}
        </p>
        <p>
          {english
            ? "When it is on, the app sends requests directly from your Mac to OpenAI under your own account, not through a clemii server. For Live Write this is the text you dictated, with your chosen writing style, its creativity setting, the language and the words in your vocabulary; your screen is not sent. For the assistant it is your request, text the assistant reads from the app you are working in and, when it helps, a screenshot of that window. For meetings it is the transcript with the names of the people in it, and the notes you ask it to change; new meetings are sent when they are written down or added from a file, older ones without notes when you open them. This includes what others said, so make sure they agree. Recordings are never sent. The app asks OpenAI not to keep them as stored API responses (store: false). Because you use your own account, your ChatGPT account settings and OpenAI's privacy policy apply: depending on your ChatGPT data controls, OpenAI may keep your requests and use them to improve its models. You can turn model improvement off in ChatGPT's data controls. Requests count toward your plan's limits. The operator of clemii does not receive or store this content. Insofar as the operator of clemii is responsible for sending it to OpenAI at all, the legal basis is your consent under Article 6(1)(a) GDPR, which you give separately for each feature in the app and can withdraw at any time by turning that feature off or disconnecting."
            : "Ist die Verbindung eingeschaltet, sendet die App Anfragen direkt von deinem Mac an OpenAI, unter deinem eigenen Konto und nicht über einen clemii-Server. Bei Live Write sind das der diktierte Text, dein gewählter Schreibstil mit seiner Kreativitätseinstellung, die Sprache und die Wörter aus deinem Wortschatz; dein Bildschirm wird nicht gesendet. Beim Assistenten sind es deine Anfrage, Text, den der Assistent aus der App liest, in der du arbeitest, und, wenn es hilft, ein Bildschirmfoto dieses Fensters. Bei Meetings sind es das Transkript mit den Namen der Beteiligten und die Notizen, die du ändern lässt; neue Meetings werden gesendet, sobald sie aufgeschrieben oder aus einer Datei hinzugefügt sind, ältere ohne Notizen beim Öffnen. Dazu gehört auch, was andere gesagt haben; stelle sicher, dass sie einverstanden sind. Aufnahmen werden nie gesendet. Die App bittet OpenAI, sie nicht als gespeicherte API-Antworten aufzubewahren (store: false). Da du dein eigenes Konto nutzt, gelten die Einstellungen deines ChatGPT-Kontos und die Datenschutzerklärung von OpenAI: Je nach deinen ChatGPT-Datenkontrollen kann OpenAI deine Anfragen aufbewahren und zur Verbesserung seiner Modelle nutzen. Die Modellverbesserung kannst du in den Datenkontrollen von ChatGPT ausschalten. Anfragen zählen zu den Limits deines Tarifs. Der Betreiber von clemii erhält und speichert diese Inhalte nicht. Soweit der Betreiber von clemii für die Übermittlung an OpenAI überhaupt verantwortlich ist, ist Rechtsgrundlage deine Einwilligung nach Art. 6 Abs. 1 lit. a DSGVO, die du in der App für jede Funktion einzeln erteilst und jederzeit widerrufen kannst, indem du die Funktion ausschaltest oder die Verbindung trennst."}
        </p>
        <p>
          {english
            ? "For users in the EEA and Switzerland, OpenAI Ireland Limited, 1st Floor, The Liffey Trust Centre, 117-126 Sheriff Street Upper, Dublin 1, D01 YC43, Ireland, is responsible for this processing under your ChatGPT account. According to its Europe privacy policy, OpenAI processes data outside the EEA, including in the USA, and relies on the European Commission's adequacy decisions or standard contractual clauses for these transfers. You can turn ChatGPT off for each feature or disconnect at any time; the app then writes on your Mac again and deletes the sign-in tokens from the keychain."
            : "Für Nutzer im EWR und in der Schweiz ist die OpenAI Ireland Limited, 1st Floor, The Liffey Trust Centre, 117-126 Sheriff Street Upper, Dublin 1, D01 YC43, Irland, für diese Verarbeitung im Rahmen deines ChatGPT-Kontos verantwortlich. Laut ihrer europäischen Datenschutzerklärung verarbeitet OpenAI Daten auch außerhalb des EWR, insbesondere in den USA, und stützt diese Übermittlungen auf Angemessenheitsbeschlüsse der Europäischen Kommission oder Standardvertragsklauseln. Du kannst ChatGPT jederzeit für jede Funktion ausschalten oder die Verbindung trennen; die App schreibt dann wieder auf deinem Mac und löscht die Anmeldedaten aus dem Schlüsselbund."}
        </p>
        <p><a className="text-ink underline underline-offset-4" href="https://openai.com/policies/eu-privacy-policy/">{english ? "OpenAI's Europe privacy policy" : "Europäische Datenschutzerklärung von OpenAI"}</a></p>
      </Section>

      <Section title={english ? "9. Contact by email" : "9. Kontakt per E-Mail"}>
        <p>
          {english
            ? "Email for hello@clemii.com is handled by Apple's iCloud Mail. Cloudflare manages the domain's DNS records; it is not the mailbox provider. Apple Mail is the app used to access the mailbox. Apple processes the email content and associated transmission data to deliver and store correspondence. Processing may also take place outside the EEA, including in the USA; Apple's privacy information explains the applicable entities and transfer safeguards."
            : "E-Mails an hello@clemii.com werden über Apples iCloud Mail verarbeitet. Cloudflare verwaltet die DNS-Einträge der Domain und ist nicht der Postfachanbieter. Apple Mail ist die Anwendung für den Zugriff auf das Postfach. Apple verarbeitet E-Mail-Inhalte und zugehörige Übermittlungsdaten, um die Korrespondenz zuzustellen und zu speichern. Die Verarbeitung kann auch außerhalb des EWR, insbesondere in den USA, erfolgen; Apples Datenschutzhinweise erläutern die zuständigen Gesellschaften und Übermittlungsgarantien."}
        </p>
        <p><a className="text-ink underline underline-offset-4" href="https://www.apple.com/legal/privacy/">{english ? "Apple privacy information" : "Datenschutzhinweise von Apple"}</a></p>
        <p>
          {english
            ? "When you contact us by email, the sender address, content, technical metadata and any other voluntarily provided information are processed to handle the request. Depending on the request, the legal basis is Article 6(1)(b) or (f) GDPR. Messages are deleted when they are no longer required for handling the request or statutory evidence."
            : "Bei einer Kontaktaufnahme per E-Mail werden Absenderadresse, Inhalt, technische Metadaten und weitere freiwillig übermittelte Angaben zur Bearbeitung der Anfrage verarbeitet. Rechtsgrundlage ist je nach Anlass Art. 6 Abs. 1 lit. b oder lit. f DSGVO. Nachrichten werden gelöscht, wenn sie für die Bearbeitung und gesetzliche Nachweise nicht mehr erforderlich sind."}
        </p>
      </Section>

      <Section title={english ? "10. Cookies, local storage and visit counting" : "10. Cookies, lokale Speicherung und Besuchszählung"}>
        <p>
          {english
            ? "The public website uses no advertising, sets no non-essential cookies and, apart from the audio-to-text tool described next, stores only two of your choices in your browser (local storage), and only once you make them: the language you picked, and that you closed the note about the Mac app. They are never sent to us, and clearing this site's data in your browser removes them. The website runs no analytics script in your browser."
            : "Die öffentliche Website verwendet keine Werbung, setzt keine nicht erforderlichen Cookies und speichert, abgesehen vom unten beschriebenen Audio-Transkriptions-Tool, nur zwei deiner Entscheidungen in deinem Browser (Local Storage), und erst wenn du sie triffst: die gewählte Sprache und dass du den Hinweis auf die Mac-App geschlossen hast. Sie werden nie an uns gesendet; löschst du die Daten dieser Website in deinem Browser, werden sie entfernt. Die Website führt kein Analyse-Skript in deinem Browser aus."}
        </p>
        <p>
          {english
            ? "Audio-to-text tool (/audio-to-text, /de/audio-transkribieren): when you start a recording or add a file, your browser sends its sound in short pieces to our server at the hosting provider named in section 3 in Germany. There a speech model writes down the words. If you ask to tell people apart, the server also describes how each voice in a piece sounds, as a row of numbers, and your browser compares them within this one recording; they are not used to find out who somebody is. Our server holds the sound, the text and these numbers in working memory only for as long as it takes to answer, and writes none of them to disk or to a log. The connection passes through Cloudflare (section 4), which forwards it encrypted in transit but can technically process its content. At most the first 10 minutes of a recording or file are written down. Your recordings, their text and the names you give are kept in your browser's storage (IndexedDB), so you find them again; they stay until you delete them there or clear this site's data. Please record or upload other people only with their consent. The legal basis for writing down your recording is Article 6(1)(b) GDPR, because you ask for it; for other people's voices in it, Article 6(1)(f) GDPR, our legitimate interest being to provide the function you asked for. The tool's page tells our server when a transcription starts and when it is complete, with the page, the rough length of the audio (for example 1 to 10 minutes) and the model's name. These two events are counted like the microphone test's events below, with the same User-Agent and shortened IP address, and not at all if your browser sends Do Not Track or Global Privacy Control."
            : "Audio-Transkriptions-Tool (/de/audio-transkribieren, /audio-to-text): Startest du eine Aufnahme oder fügst eine Datei hinzu, sendet dein Browser den Ton in kurzen Stücken an unseren Server beim in Ziffer 3 genannten Hosting-Anbieter in Deutschland. Dort schreibt ein Sprachmodell die Wörter auf. Möchtest du Personen unterscheiden, beschreibt der Server außerdem den Klang jeder Stimme in einem Stück als Zahlenreihe, und dein Browser vergleicht sie innerhalb dieser einen Aufnahme; sie dienen nicht dazu, herauszufinden, wer jemand ist. Unser Server hält Ton, Text und diese Zahlen nur so lange im Arbeitsspeicher, bis er geantwortet hat, und schreibt nichts davon auf eine Festplatte oder in ein Protokoll. Die Verbindung läuft über Cloudflare (Ziffer 4); Cloudflare leitet sie bei der Übertragung verschlüsselt weiter, kann ihren Inhalt technisch aber verarbeiten. Aufgeschrieben werden höchstens die ersten 10 Minuten einer Aufnahme oder Datei. Deine Aufnahmen, ihr Text und die Namen, die du vergibst, liegen im Speicher deines Browsers (IndexedDB), damit du sie wiederfindest; sie bleiben, bis du sie dort löschst oder die Daten dieser Website entfernst. Nimm andere Personen bitte nur mit ihrer Einwilligung auf und lade ihre Aufnahmen nur mit Einwilligung hoch. Rechtsgrundlage für das Aufschreiben deiner Aufnahme ist Art. 6 Abs. 1 lit. b DSGVO, weil du es anforderst; für die Stimmen anderer Personen darin Art. 6 Abs. 1 lit. f DSGVO, wobei unser berechtigtes Interesse darin besteht, die von dir angeforderte Funktion bereitzustellen. Die Seite des Tools teilt unserem Server mit, wann eine Transkription beginnt und wann sie fertig ist, mit der Seite, der ungefähren Länge des Audios (zum Beispiel 1 bis 10 Minuten) und dem Namen des Modells. Diese beiden Ereignisse werden wie die Ereignisse des Mikrofontests unten gezählt, mit demselben User-Agent und derselben gekürzten IP-Adresse, und gar nicht, wenn dein Browser „Do Not Track“ oder „Global Privacy Control“ sendet."}
        </p>
        <p>
          {english
            ? "We count page views, downloads of the app and starts of the microphone test to learn which pages are read, which lead to downloads and whether the test is used. Counting happens on our server, not in your browser. When your browser loads a page, our server records a page view; prefetched pages you may never see are not counted. When you select a download button, it records a download event before it forwards you to the file. When the microphone test (/mic-test) starts, the page tells our server, which records a test event; the audio, the names of your microphones and the measured levels stay in your browser and are never sent. An event contains the page, with no parameters except campaign tags in the link you followed (such as utm_source=newsletter, which name the link, not you); a download event without them carries the website from which you reached the page you downloaded from, reduced on our server to its domain (or “direct” if there was none) and kept only in that page's download links, never in a cookie or your browser's storage; the time, the website you came from (browsers send only its domain), your browser's preferred language, its User-Agent (browser, operating system and device type) and your IP address shortened to its network: the last part of an IPv4 address and everything after the first 48 bits of an IPv6 address are removed on our server first. From the shortened address, the counting service derives the country, the region and at most the city; from it and the User-Agent it forms an anonymous visit identifier with a value that changes every month. Neither the full nor the shortened address is stored, and no profile across websites is built."
            : "Wir zählen Seitenaufrufe, Downloads der App und Starts des Mikrofontests, um zu erfahren, welche Seiten gelesen werden, welche zu Downloads führen und ob der Test genutzt wird. Gezählt wird auf unserem Server, nicht in deinem Browser. Lädt dein Browser eine Seite, erfasst unser Server einen Seitenaufruf; vorab geladene Seiten, die du vielleicht nie siehst, werden nicht gezählt. Wählst du einen Download-Button, erfasst er ein Download-Ereignis, bevor er dich zur Datei weiterleitet. Startet der Mikrofontest (/de/mikrofon-test), meldet die Seite das unserem Server, der ein Test-Ereignis erfasst; der Ton, die Namen deiner Mikrofone und die gemessenen Pegel bleiben in deinem Browser und werden nie gesendet. Ein Ereignis enthält die Seite, ohne Parameter außer Kampagnen-Kennzeichnungen im aufgerufenen Link (etwa utm_source=newsletter; sie bezeichnen den Link, nicht dich); ein Download-Ereignis ohne sie enthält die Website, von der du auf die Seite mit dem Download-Button kamst, auf unserem Server auf ihre Domain reduziert (oder „direct“, wenn es keine gab) und nur in den Download-Links dieser Seite gehalten, nie in einem Cookie oder im Speicher deines Browsers; den Zeitpunkt, die Website, von der du kamst (Browser senden nur deren Domain), deine bevorzugte Browsersprache, den User-Agent deines Browsers (Browser, Betriebssystem und Geräteart) und deine IP-Adresse, gekürzt auf ihr Netz: Bei IPv4 wird der letzte Teil, bei IPv6 alles nach den ersten 48 Bit bereits auf unserem Server entfernt. Aus der gekürzten Adresse leitet der Zähldienst Land, Region und höchstens die Stadt ab; aus ihr und dem User-Agent bildet er eine anonyme Besuchskennung mit einem Wert, der sich jeden Monat ändert. Weder die vollständige noch die gekürzte Adresse wird gespeichert, und es entsteht kein websiteübergreifendes Profil."}
        </p>
        <p>
          {english
            ? "Counting runs on our own instance of the open-source software Umami, on the servers of the hosting provider named in section 3 in Germany; it is not a third-party analytics service, and the data is not shared with anyone. The connection to it passes through Cloudflare (section 4). If your browser sends Do Not Track or Global Privacy Control, nothing is counted. Pages, downloads and the microphone test always work."
            : "Die Zählung läuft auf unserer eigenen Instanz der Open-Source-Software Umami, auf den Servern des in Ziffer 3 genannten Hosting-Anbieters in Deutschland; sie ist kein Analysedienst eines Dritten, und die Daten werden an niemanden weitergegeben. Die Verbindung dorthin läuft über Cloudflare (Ziffer 4). Sendet dein Browser „Do Not Track“ oder „Global Privacy Control“, wird nichts gezählt. Seiten, Downloads und der Mikrofontest funktionieren immer."}
        </p>
        <p>
          {english
            ? "The legal basis is Article 6(1)(f) GDPR. The legitimate interest is learning which pages are read, which lead to downloads and whether the microphone test and the audio-to-text tool are used, so we can improve the website and the articles. You can object at any time (section 12), for example by turning on Global Privacy Control. The events are kept as long as we compare pages over time; an automatic deletion period has not been set yet and will be added here."
            : "Rechtsgrundlage ist Art. 6 Abs. 1 lit. f DSGVO. Das berechtigte Interesse besteht darin, zu erfahren, welche Seiten gelesen werden, welche zu Downloads führen und ob der Mikrofontest und das Audio-Transkriptions-Tool genutzt werden, um Website und Artikel zu verbessern. Du kannst jederzeit widersprechen (Ziffer 12), zum Beispiel indem du „Global Privacy Control“ einschaltest. Die Ereignisse werden aufbewahrt, solange wir Seiten über die Zeit vergleichen; eine automatische Löschfrist ist noch nicht festgelegt und wird hier ergänzt."}
        </p>
      </Section>

      <Section title={english ? "11. Recipients and processors" : "11. Empfänger und Auftragsverarbeiter"}>
        <p>
          {english
            ? "Only parties required to operate and provide the service receive data. These include the hosting provider named above, which also runs our own visit counting (section 10), Cloudflare for delivery and for counting update checks and downloads (section 7), and Apple for email correspondence. If you connect ChatGPT (section 8), your Mac sends the content described there directly to OpenAI under your own account. Data is not disclosed to sponsors for advertising, analytics or profiling."
            : "Daten erhalten nur Stellen, die für Betrieb und Bereitstellung erforderlich sind. Dazu gehören der oben genannte Hosting-Anbieter, auf dessen Servern auch unsere eigene Besuchszählung läuft (Ziffer 10), Cloudflare für die Auslieferung und für das Zählen von Update-Prüfungen und Downloads (Ziffer 7) und Apple für E-Mail-Korrespondenz. Verbindest du ChatGPT (Ziffer 8), sendet dein Mac die dort beschriebenen Inhalte direkt an OpenAI, unter deinem eigenen Konto. Eine Weitergabe an Sponsoren zu Werbe-, Analyse- oder Profilbildungszwecken findet nicht statt."}
        </p>
      </Section>

      <Section title={english ? "12. Data subject rights" : "12. Rechte betroffener Personen"}>
        <p>
          {english
            ? `Under the GDPR, data subjects may have rights to access, rectification, erasure, restriction, portability and objection. Consent can be withdrawn for the future. Requests can be sent to ${operator.email}.`
            : `Betroffene Personen haben nach Maßgabe der DSGVO Rechte auf Auskunft, Berichtigung, Löschung, Einschränkung, Datenübertragbarkeit und Widerspruch. Erteilte Einwilligungen können mit Wirkung für die Zukunft widerrufen werden. Anfragen können an ${operator.email} gerichtet werden.`}
        </p>
        <p>
          {english
            ? "Where processing is based on legitimate interests, you can object on grounds relating to your particular situation (Article 21 GDPR). clemii does not use these data for automated decisions with legal or similarly significant effects under Article 22 GDPR."
            : "Beruht eine Verarbeitung auf berechtigten Interessen, kannst du aus Gründen deiner besonderen Situation widersprechen (Art. 21 DSGVO). clemii verwendet diese Daten nicht für automatisierte Entscheidungen mit rechtlicher oder ähnlich erheblicher Wirkung nach Art. 22 DSGVO."}
        </p>
        <p>
          {english
            ? "A complaint may also be lodged with a data protection supervisory authority, particularly in the EU member state of the person's residence, workplace or the alleged infringement."
            : "Außerdem besteht ein Beschwerderecht bei einer Datenschutzaufsichtsbehörde, insbesondere im EU-Mitgliedstaat des Aufenthaltsorts, des Arbeitsplatzes oder des Orts des mutmaßlichen Verstoßes."}
        </p>
      </Section>

      <Section title={english ? "13. Changes to this policy" : "13. Änderungen dieser Erklärung"}>
        <p>
          {english
            ? "This policy will be updated if features, providers, retention periods, legal bases or future funding change. The version published on this page applies."
            : "Diese Erklärung wird angepasst, wenn sich Funktionen, Dienstleister, Speicherdauern, Rechtsgrundlagen oder eine spätere Finanzierung ändern. Maßgeblich ist die auf dieser Seite veröffentlichte Fassung."}
        </p>
      </Section>
    </LegalShell>
  );
}

/** The German pages, as their own exports so the router can load them on demand. */
export function GermanImprintPage() {
  return <ImprintPage language="de" />;
}

export function GermanPrivacyPolicyPage() {
  return <PrivacyPolicyPage language="de" />;
}

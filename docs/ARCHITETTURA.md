# TutorAI architettura e harness di studio

Stato: **versione consolidata (v3.1)** — allineata alla [Specifica di prodotto v3.1](SPECIFICA.md), ai [Contratti e dati](CONTRATTI_E_DATI.md) e al [Piano di sviluppo](PIANO.md), aggiornata con il flusso reale di studio STEM, OCR sistematico e strategia Model-Lab di Fase 0.

| Ambito | Baseline consolidata (Fase 1 → Fase 2) | Cosa rinviare a Fasi 3–4 (solo su evidenza) |
| --- | --- | --- |
| 1 App, editor e sync | PWA autonoma React/TS/Vite, TanStack Query, Tiptap (MIT) + MathLive + Excalidraw editabile, **Dexie + protocollo ottimistico server**, Fastify/Hono + Zod + Drizzle, Better Auth (senza SSO) | **Study Together** (presenza + thread chiarimenti a sinistra con appunti destri separati, senza Yjs), Yjs/Hocuspocus (solo per eventuale co-editing sugli appunti), Capacitor (store), Tauri 2 (desktop offline), SSO IDEM SAML, plugin Obsidian separato |
| 2 Dati, storage e OCR | PostgreSQL (`FTS` + **indice simbolico** + `pg_trgm` + `pgvector`), `pg-boss`, Cloudflare R2 (o Supabase), `pypdfium2` + `DocumentParserProvider` (**OCR VLM sistematico su PDF STEM**, nativo solo su testo/metadati) + **Compendio Unificato riconciliato** | Visual RAG cross-corso (`ColQwen2.5` + Qdrant), reranker obbligatorio (solo se giustificato dal benchmark), ParadeDB BM25 |
| 3 AI, oracolo STEM e budget | Vercel AI SDK (**modello primario + escalation** calibrati in Model Lab), contesto **modulare con Prompt Caching** (`Charter + Stato + lezione attiva` + finestra scorrevole micro-blocchi), **verifica matematica autorevole server-side** (SymPy sandboxed), prenotazione atomica budget, Langfuse (metadati) | Routing multilivello automatico, Batch API (solo se conforme alla matrice ZDR/retention), Pyodide Web Worker (esercizi Python), PGlite SQL |
| 4 Harness, visuali ed export | Funzioni di dominio TS, ritagli WebP, **micro-widget interattivi dichiarativi**, **SVG editoriali raffinabili** (incluso *Proof Skeleton*), **Polish bozza** come diff, Excalidraw (SVG deterministico in F1; variante AI in F2), `ts-fsrs`, foto esercizi a 2 stadi (F2), Typst WASM + Anki (F2) | Audio lezioni (`WhisperX` / `Deepgram Nova-3`), simulatore orale real-time (`LiveKit Agents` / `Pipecat` + Silero VAD), cataloghi diagrammi estesi |

## 1 Tecnologie, sync sequenziale e accesso

### Stack applicativo unificato (TypeScript end-to-end)

La base è una **web app autonoma e installabile (PWA)** progettata per studio a due pannelli su desktop/tablet e consultazione/ripasso rapido su telefono in mobilità (es. in autobus prima di un esame).

* **Frontend:** React + TypeScript + Vite, **TanStack Query** (caching, retry, stato di rete), **cmdk** (Archivio `Ctrl+K` in Fase 2), **Motion** (micro-interazioni con `prefers-reduced-motion`).
* **Editor STEM:** **Tiptap / ProseMirror** con estensioni **MIT** (`UniqueID`, `Mathematics`, `Highlight` multicolore, `Dropcursor`, `BubbleMenu`), **KaTeX** per il rendering, **MathLive** per input visuale di formule su desktop/tablet (sorgente LaTeX canonica), **Excalidraw** (MIT) come blocco schizzo editabile e **Pragmatic Drag and Drop** (+ pulsante `+ Appunti` per touch/tastiera).
* **Backend e contratti:** **Fastify** (`fastify-type-provider-zod`) o **Hono** + **Zod** come singola fonte di verità condivisa fra database, API, structured outputs AI e client + **Drizzle ORM** (SQL esplicito, migrazioni trasparenti, zero vendor lock-in).
* **Worker e job:** worker Node + **`pg-boss`** su PostgreSQL per job persistenti, isolati e riprendibili senza Redis/Kafka in MVP.
* **Autenticazione (senza SSO Ateneo in MVP):** **Better Auth** integrato nel backend applicativo:
  * *Fase 1:* Email+Password + 1 provider OAuth per validare subito continuità e ripresa PC ↔ telefono;
  * *Fase 2:* **Passkey (WebAuthn)** per rientro rapido a 1 click su dispositivi personali e plugin **Anonymous** per la modalità *Ospite* blindata (corso dimostrativo già elaborato + budget rigido + migrazione del consumo all'account registrato).
  * *Fase 4 (istituzionale):* attivazione **SSO Ateneo (IDEM GARR / SAML 2.0)** via `@better-auth/sso` o broker Keycloak senza toccare il modello di dominio.

### Sync multi-dispositivo: perché Dexie + protocollo server in Fase 1–2

Il caso d'uso reale di uno studente singolo è il **passaggio sequenziale** tra dispositivi (PC → tablet → telefono). Un CRDT live (Yjs/Hocuspocus) introdurrebbe un secondo stato autorevole fuori dalla transazione PostgreSQL, rompendo l'atomicità promessa sul merge delle patch quando un dispositivo offline si riconnette dopo una patch accettata su un altro dispositivo.

* **Scelta consolidata Fase 1–2:** **Dexie (IndexedDB)** per bozza locale e coda mutazioni (`baseRevisionId`, `clientMutationId`, `clientSequence`). Il server aggiorna la testa della nota in transazione ACID **solo se `baseRevisionId` coincide**, gestisce retry duplicati in modo idempotente e su divergenza conserva entrambe le versioni aprendo un confronto esplicito.
* **Mobilità (autobus):** Service Worker PWA + cache locale per appunti, spiegazioni ed esercitazioni offline (distinte dalle verifiche certificate lato server; vedi [Contratti e dati](CONTRATTI_E_DATI.md)).
* **Condizione per riaprire Yjs (Fase 3–4):** solo se il pilota misura modifiche concorrenti frequenti su due dispositivi attivi contemporaneamente o se entra il co-editing sullo stesso foglio di appunti, accompagnato da un protocollo formale di serializzazione dei merge. Per la modalità **Study Together** (pannello sinistro condiviso e pannello destro individuale per ciascun partecipante) Yjs sugli appunti **non è necessario**: sono sufficienti un canale real-time leggero per presenza (avatar nella barra superiore) ed eventi sui chiarimenti ancorati a sinistra, predisponendo fin dalle Fasi 1–2 ancoraggi stabili sulla spiegazione e metadati `authorUserId` / `studySessionId` opzionale sui chiarimenti.

### Pipeline documentale, sicurezza import e OCR

1. **Difesa in profondità sull'import (`ZIP` e `PDF`):** prima di qualunque coda AI, il worker applica limiti cumulativi durante decompressione e rendering: numero massimo di file, byte massimi espansi, controllo anti *Zip Slip* sui percorsi, limite pagine, limite megapixel raster e timeout CPU per singolo job. Un file anomalo fallisce in isolamento senza degradare altri corsi.
2. **Rendering server-side (`pypdfium2`) + viewer client (`PDF.js`):** **`pypdfium2`** (Apache 2.0/BSD) genera raster e ritagli WebP/PNG sul server in modo rapido e fedele anche su PDF Beamer/LaTeX (evitando fragilità di `node-canvas` e la licenza AGPL di PyMuPDF); **`PDF.js`** gestisce il viewer interattivo e l'overlay delle regioni nel browser.
3. **Contratto `DocumentParserProvider` (qualità OCR prima del risparmio \$0):**
   * *Fase 1:* estrazione nativa a \$0 **solo su Markdown, trascrizioni, testo puro** e metadati/bounding box strutturali; sulle **slide e dispense PDF STEM** si applica **sistematicamente 1 percorso OCR VLM Managed ad alta fedeltà** (candidati Fase 0: `DeepSeek OCR`, `Mistral OCR 3/4.1`, `olmOCR`, dove un deck da 40 slide costa < \$0,01–\$0,08 evitando formule rotte). L'output dichiara sempre `verified_region`, `text_ok_region_uncertain` oppure `page_only`.
   * *Riconciliazione multi-fonte (Compendio Unificato):* job dedicato che fonde slide OCR, trascrizioni e vecchie dispense in un compendio canonico per lezione/sezione con tag `verified_current_year` vs `provisional_prior_year`, registri prove omesse / esercizi / consigli del prof e aggiornamenti incrementali quando arrivano nuove lezioni.
   * *Fase 2:* estensione dietro lo stesso contratto a **BYOK** (con cifratura envelope, revoca immediata, limiti spesa e chiarezza sulle condizioni dell'account esterno) e **Locale** (pairing autenticato worker↔account, versioning e validazione rigorosa dei manifest restituiti).
4. **Audit di licenza e conformità per singolo artefatto:** la scelta del motore Managed si chiude nel Model Lab di Fase 0 su slide STEM reali (incluse slide manoscritte), verificando sia la licenza esatta di **codice, checkpoint e dipendenze** sia la **residenza UE/ZDR** (es. `Mistral OCR` UE nativo vs `DeepSeek OCR` diretto/serverless UE vs `allenai/olmOCR-2-7B-1025` Apache-2.0).

## 2 Gestione dei dati, storage e recupero per attività

### Tre classi con responsabilità distinte

| Classe | Contenuti | Regola |
| --- | --- | --- |
| Originali e asset privati | PDF, file estratti, foto esercizi, asset binari Excalidraw | **Cloudflare R2** (egress zero, ideale per ritagli WebP e slide) o Storage privato Supabase; URL firmati brevi per utente/corso; nessuna condivisione cross-account delle slide |
| Stato e storia autorevoli | Utenti, corsi, albero fonti, revisioni JSON, `Dubbi`, patch, evidenze, trascrizioni foto, `ts-fsrs`, budget e `providerAttempts` | PostgreSQL con transazioni ACID; appunti ed evidenze sempre separati |
| Derivati ricostruibili | Indici testuali/simbolici/vettoriali, miniature, ritagli WebP, varianti SVG | Versionati per input + pipeline; purgati integralmente alla cancellazione del corso |

### Recupero governato dall'attività, contesto modulare e ricerca simbolica

Anziché inviare l'intero compendio del corso e tutta la cronologia grezza a ogni turno (pattern che su 30 turni gonfia inutilmente i token e degrada il focus) o affidarsi a un RAG a chunk fissi che spezza le dimostrazioni, TutorAI usa un **contesto modulare guidato dall'attività** (escludendo sempre soluzioni e aiuti proibiti dal prefisso cachato):

* **Prefisso stabile in Prompt Cache (~8k–15k token):** `Study Method Charter` (regole pedagogiche, lingua d'esame, ritmo domande) + stato compatto di `Exam Roadmap` / `T-P-E` / `Error Log` + **sola lezione o sezione attiva** estratta dal Compendio Unificato.
* **Finestra scorrevole sui micro-blocchi:** mantiene in chiaro solo il micro-blocco attivo e un riepilogo sintetico dei blocchi già chiusi nella lezione (taglio stimato del **40%–51%** sui costi rispetto a una chat monolitica su 85k+ token).
* **Strategia di recupero a 4 livelli (con tool-calling su richiesta):**
  1. **Riferimento diretto:** selezione (`# Selected text`) o `regionId` noto → caricamento chirurgico del blocco e del suo intorno minimo.
  2. **Sezione completa con premesse (Tree / `PageIndex`):** navigazione dell'albero strutturale del corso in PostgreSQL per caricare teoremi, ipotesi e dimostrazioni intere (o lezioni precedenti richiamate come prerequisito).
  3. **Ricerca ibrida tra sezioni (cross-corso):** combina **`FTS`**, **`pg_trgm`** (solo per termini testuali e nomi di teoremi), **campo simbolico normalizzato dedicato** (che preserva operatori `<`, `>`, `<=`, `->`, `||`, pedici LaTeX) e **`pgvector`** (HNSW) per parafrasi. Reranker escluso in Fase 1 salvo evidenza sul benchmark.
  4. **Lezione intera (con Prompt Caching):** usata per copertura globale, revisione ampia o sintesi di fine modulo, misurata nel benchmark `8k / 20k / 40k`.

## 3 Layer AI, oracolo STEM, conformità ZDR e costi

### SDK agnostico, budget atomico e idempotenza dei tentativi

* **Vercel AI SDK** (Apache 2.0) con schemi **Zod** unificati: consente di cambiare provider senza riscrivere il dominio. In Fase 1 si usa **1 provider e 1 profilo principale** + eventuale escalation offline/mirata per il benchmark, rimandando routing automatico complesso a dopo le misure.
* **Prenotazione atomica del budget:** prima di accodare un job AI/OCR, il backend riserva atomicamente il costo massimo stimato verificando sia il **tetto per account** sia il **tetto globale giornaliero**, poi riconcilia sul consumo effettivo restituito dal provider (modello estensibile al **pool condiviso di sessione** con ripartizione equa `1/N` tra partecipanti attivi per *Study Together* nelle Fasi 3–4).
* **Retry senza doppi effetti e senza costi ciechi:** ogni `operationId` traccia separatamente i singoli `providerAttempts`. Dopo un timeout di rete (esito sconosciuto, potenzialmente già fatturato dal provider) rispetto a un errore certo (`4xx`/`5xx`), il retry verifica la disponibilità di budget residuo prima di ripartire.

### Conformità dati: matrice obbligatoria prima dei calcoli economici

Residenza UE, esclusione dall'addestramento e **Zero Data Retention (ZDR)** sono proprietà indipendenti e variano per endpoint (es. gli endpoint `/v1/batches` di alcuni provider non supportano ZDR).
* Prima di fissare il budget del pilota si compila la **matrice `provider × endpoint × modello × regione × retention`**.
* L'uso di Batch API o Prompt Caching è ammesso **solo** sulle combinazioni conformi alla policy approvata; il modello economico (media e **p95**, separando **uso ordinario** e **settimana pre-esame**) viene calcolato esclusivamente su percorsi legali e conformi.

### Oracolo matematico autorevole (server) vs feedback UX (browser)

| Livello | Tecnologia | Ruolo e autorità |
| --- | --- | --- |
| **Client UX (non autorevole)** | `MathLive` + `CortexJS Compute Engine` | Validazione sintattica istantanea, anteprima espressioni e comodità input su tablet. **Mai** usato per promuovere concetti o aggiornare FSRS. |
| **Verifica autorevole (server)** | Micro-servizio **SymPy sandboxed** + regole su dominio esplicito | Esegue equivalenze simboliche e controlli di dominio (es. `x/x` vs `1` con `x ≠ 0`) su famiglie di esercizi dichiarate, accettando espressioni strutturate e operazioni in allowlist con limiti rigidi di CPU/RAM/timeout. Restituisce **3 esiti: `corretto`, `errato`, `indeterminato`**. |
| **Foto esercizi (Fase 2)** | VLM trascrizione → revisione utente → verifica server | Separa trascrizione (modificabile dallo studente) da valutazione; segni illeggibili danno `indeterminato`; ogni correzione ricalcola evidenza e FSRS. |
| **Codice Python (opzionale Fase 3+)** | `Pyodide` in **Web Worker isolato** | Sandbox opzionale client-side separata da credenziali/DOM principale con terminazione su timeout; non sostituisce la verifica server sulle prove certificate. |

### Osservabilità privacy-by-design (Langfuse)

* **Default di produzione (solo metadati):** ogni trace registra `operationId`, `providerAttemptId`, versioni prompt/schema/parser, token input/cache/output, latenza p50/p95, esito e costo — **senza** testo integrale di slide, risposte o foto dello studente.
* **Eval pedagogici offline:** suite dedicata su dataset autorizzati/anonimizzati per misurare *Grounded Citation Precision*, *No-Spoiling Rate*, *Socratic Precision* e resistenza a prompt injection.

## 4 Harness applicativo, schizzi Excalidraw ed export sicuro

```mermaid
flowchart LR
    A[Fonti e limiti import] --> B[Parser e Albero]
    B --> C[Recupero per attivita]
    C --> D[Spiegazione e Visuali]
    D --> E[Appunti Dexie, Dubbi, Excalidraw]
    E --> F[Snapshot confermato e Revisione]
    F --> G[Domande e Merge 409]
    G --> H[Verifica Server e Oracolo 3 esiti]
    H --> I[Evidenze, ts-fsrs e Agenda]
```

| Operazione | Ingresso → Risultato | Controllo autorevole |
| --- | --- | --- |
| `reconcileCourseCompendium` | Fonti OCR + trascrizioni + dispense precedenti → Compendio Unificato + registri prove/esercizi/note docente | Versioning incrementale; separa esplicitamente `verified_current_year` da `provisional_prior_year` |
| `planCourseRoadmap` | Intervista conversazionale + programma + `temi_esame` → `StudyMethodCharter` + `ExamRoadmap` | Nessuna soluzione svelata in pianificazione; ore core/flessibili e banca esercizi tracciate |
| `retrieveContext` | Attività, selezione/query, fase → prefisso cachato (`Charter + Stato + lezione attiva`) + `regionId` | Server filtra tenant, versioni e blocca aiuti/soluzioni in verifica |
| `renderSourceRegion` | `regionId` verificato → URL firmato WebP (o pagina intera se incerto) | Worker `pypdfium2` su coordinate validate |
| `renderInteractiveWidget` | Spec dichiarativa JSON validata (slider, toggle, barre/tabelle) → micro-widget sandboxed | Allowlist stretta di primitive reattive; nessun JS arbitrario nel DOM |
| `refineEditorialSvg` | Prompt/SVG precedente + istruzione breve → nuova variante SVG validata | **SVG Visual Harness** server-side (allowlist XML, zero script, check overlap, storico versioni) |
| `cleanSketchVariant` (F2) | Rappresentazione compatta scena + `sourceSceneHash` (+ raster se freehand) → variante riallineata/SVG | Legata all'hash iniziale; verifica semantica nodi/frecce/pedici |
| `reviewSnapshot` / `polishNoteDraft` | Snapshot confermato (+ `Dubbi` per revisione, oppure richiesta *Polish* forma/LaTeX/inglese) → domande o patch con hash | Nessuna mutazione diretta; merge atomico in transazione Postgres (`409 PATCH_CONFLICT`) |
| `verifyAttemptServer` | Risposta/foto (trascrizione confermata) + dominio + confidenza → esito ternario + aggiornamento `T/P/E` ed `ErrorLog` | Regole server + SymPy sandboxed + `ts-fsrs` |
| `exportOrShareNote` | Nota + modalità (`personal_export` vs `public_share`) → Markdown/Typst/Anki | Policy per asset: `public_share` rimuove/sostituisce asset del docente |

### Gestione degli schizzi Excalidraw

* **Fase 1:** blocco Excalidraw nativo sempre modificabile; salvataggio atomico della scena JSON + **tutti gli asset binari referenziati** + generazione deterministica dell'anteprima SVG.
* **Fase 2 (pulizia AI opzionale):** produce una **variante separata** agganciata a `sourceSceneHash`. Invece di inviare l'intero JSON grezzo (pesante su tratti a mano libera), invia una descrizione strutturata compatta di nodi, testi e collegamenti (più raster solo se necessario) facendo proporre **operazioni circoscritte di allineamento/etichettatura** rese poi dal renderer (o SVG pulito validato), così è verificabile che nodi, pedici e versi delle frecce non siano stati alterati.

## Model Lab e prove di Fase 0 (prima dello sviluppo completo dell'app)

Prima di costruire l'applicazione estesa si eseguono in un **Model Lab** leggero (script + anteprime HTML con KaTeX/SVG) le prove empiriche su materiali reali universitari:

| Prova | Cosa confrontare su materiali reali annotati | Decisione chiusa |
| --- | --- | --- |
| 1. OCR STEM sistematico e licenze | Slide reali (incluse manoscritte/Beamer con formule sottili, matrici, grafici): confronto `pypdfium2` nativo vs `DeepSeek OCR` vs `Mistral OCR 3/4.1` vs `olmOCR` su fedeltà LaTeX, accuratezza `regionId`, costo/1.000 pagine e audit licenze/UE-ZDR | Scelta del motore OCR VLM di Fase 1 e regola di instradamento |
| 2. Qualità didattica, System Prompt e Polish (blind) | Confronto **alla cieca** tra 4–5 modelli candidati (Primary vs Escalation) a parità di System Prompt (`Charter` + micro-blocchi + feedback 4 parti + correzione inglese + *Polish* bozza) su una lezione STEM reale | Scelta della coppia `Primary / Escalation` e congelamento System Prompt v1 |
| 3. Generazione e raffinamento SVG editoriali | 4–5 diagrammi STEM vari (incluso *Proof Skeleton* a 2 colonne) passati ai modelli candidati e validati dall'**SVG Visual Harness** (`svg.ts`), più 1 giro di raffinamento iterativo | Modello ottimale per SVG, prompt visivo e soglie harness |
| 4. Contesto modulare, cache e ricerca simbolica | Confronto chat monolitica vs contesto modulare (`Charter + Stato + lezione attiva` + finestra scorrevole) a `8k / 20k / 40k` freddo/caldo, ricerca simbolica (`C(a)<C(b)` vs `C(a)>C(b)`) e test recall@20 per reranker | Politica contesto/caching, necessità reranker e budget reali per lezione/mese |
| 5. Continuità Dexie, `409`, conformità e SymPy | Scenario tablet offline + patch su PC + interruzione server; matrice `provider×endpoint×regione×retention`; test SymPy sandboxed (timeout, memoria, dominio `x/x` vs `1`) | Endpoint ammessi, zero perdita lavoro (`AC08/AC12`) e oracolo server |

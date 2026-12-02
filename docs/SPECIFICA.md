# TutorAI specifica di prodotto

Stato: **versione consolidata (v3.1)** — evoluta dalla baseline dual-model (Gemini 4 Neon + GPT 6.2 Astra) e calibrata sul flusso reale di studio universitario STEM (riconciliazione multi-fonte, pianificazione conversazionale con temi d'esame, micro-blocchi interattivi, modalità bilingue, raffinamento bozze/SVG e valutazione Model-Lab di Fase 0).

Per l'architettura implementativa, i contratti di integrità e il piano di verifica leggere [Architettura](ARCHITETTURA.md), [Contratti e dati](CONTRATTI_E_DATI.md), [Piano di sviluppo](PIANO.md) e [Decisioni e perimetro](domande.md). Il [mockup](../prototype/index.html) e [auth.js](../prototype/auth.js) restano riferimenti interattivi esplorativi con backend simulato.

TutorAI accompagna uno studente universitario STEM dalla prima comprensione alla preparazione dell'esame in un'applicazione **autonoma e multi-dispositivo** (desktop, tablet e telefono). Organizza i materiali del corso, fornisce spiegazioni collegate alle fonti, lascia allo studente la proprietà dei propri appunti e individua incomprensioni tramite domande mirate, correzioni verificabili, verifiche senza aiuti e ripassi cadenzati.

La misura di successo è la capacità di comprendere, ricordare e applicare autonomamente nel tempo. La quantità di testo generato e l'estetica degli appunti non bastano a dimostrarla.

## 1 Stato dei requisiti

| Livello | Significato |
| --- | --- |
| V Visione | Obiettivo di prodotto indicato dall'autore, nelle slide o nel mockup interattivo |
| C Consolidato | Comportamento di prodotto o vincolo di integrità approvato e vincolante |
| P Proposta | Scelta implementativa/tecnologica adottata come baseline di fase, verificabile e sostituibile tramite prove di Fase 0 |
| A Aperto | Parametro operativo o di business da fissare prima del pilota (campioni reali, budget/margine, dispositivi) |

Regola di separazione: **V e C fissano il comportamento richiesto**, mai una libreria specifica. Le librerie, i motori OCR e le strategie infrastrutturali restano **P** e si congelano per ogni fase al superamento delle prove di verifica.

## 2 Utente, contesto e mobilità

**V/C.** Lo studente prepara corsi universitari STEM con slide, PDF, trascrizioni, appunti, programma, esercizi del docente e temi d'esame. Servono formule, notazione LaTeX, codice leggibile, figure, diagrammi interattivi, schizzi rapidi e dimostrazioni.

**V/C.** TutorAI è un prodotto **completamente autonomo** rispetto a strumenti terzi: custodisce internamente corsi, appunti, spiegazioni, allegati e storico verifiche, navigabili tramite Archivio a cartelle (`Ctrl+K`). Parte da una postazione desktop/tablet a due pannelli affiancati e garantisce un **passaggio fluido tra dispositivi** fino al **telefono in mobilità** (consultazione di appunti/spiegazioni e ripassi rapidi in autobus prima dell'esame, anche con connettività discontinua). Un eventuale plugin Obsidian è un'estensione futura separata, senza vincoli sul formato canonico interno.

Il prodotto aiuta sia chi affronta un argomento per la prima volta sia chi prepara l'esame. Il percorso scelto non certifica il livello di conoscenza: anche in preparazione d'esame un concetto può richiedere una spiegazione completa.

## 3 Due percorsi di ingresso

### Lezione per lezione

**V/C.** Avvio breve: scegliere il percorso, identificare il corso, caricare i materiali disponibili (anche più file o archivio `.zip` soggetto a limiti di sicurezza) e aprire una prima unità utile. La mappa del corso resta modificabile. I prerequisiti compaiono quando servono, senza diagnosi iniziale obbligatoria.

Se il materiale manca o è parziale, si richiede almeno un argomento e, se disponibile, il programma. Le spiegazioni non fondate su fonti del docente sono segnalate come provvisorie.

### Preparazione esame e pianificazione conversazionale flessibile

**V/C.** Ingresso flessibile e **conversazionale** (non un modulo rigido): lo studente può spiegare liberamente la propria situazione (punti di partenza *fresh start*, scadenza appello, ore settimanali, festività, lezioni future ancora in arrivo, lacune note) oppure farsi guidare da brevi domande mirate del tutor. Nella stessa fase può caricare programma, materiali parziali e **temi d'esame degli appelli passati** (più eventuali soluzioni non ufficiali di studenti, sempre trattate come materiale da controverificare e mai come *answer key* certificato).

La pianificazione genera due artefatti persistenti e modificabili nel tempo:
* **Study Method Charter (contratto pedagogico del corso):** fissa in modo stabile stile delle spiegazioni (*intuition before formalization*, *fresh start*, rigore matematico allineato alla notazione del docente), gestione lingua (**modalità bilingue**: pianificazione e meta-feedback nella lingua dell'utente, spiegazioni/prove/risposte nella lingua d'esame — es. inglese — con correzione linguistica in formato *exam-ready*), divieto di spoiler prima del tentativo autonomo e priorità agli esercizi autentici del docente.
* **Exam Roadmap (piano vivo):** separa **ore core** e **ore flessibili** (es. festività/recuperi), imposta il ritmo settimanale (*Understand & Formalize* / *Prove & Apply* / *Verify & Consolidate*), mappa la **banca di esercizi autentici** collegati ai prerequisiti (con soluzioni bloccate fino al tentativo), distingue la **profondità richiesta per teorema** (*full proof*, *proof skeleton*, *omitted*) e marca esplicitamente come **provvisori** i moduli coperti solo da appunti di anni passati finché non arrivano le nuove lezioni.

**C/P.** *Analisi dei temi d'esame e audit delle fonti in pianificazione:* caricando file con ruolo `temi_esame`, `dispensa` di altri studenti o `soluzioni_non_ufficiali`, il pianificatore (1) esegue un **reverse engineering della prova** (formato, durata, competenze richieste), (2) raggruppa i quesiti in **famiglie di esercizi deduplicate** (evitando di ripetere identiche costruzioni ricorrenti tra appelli diversi e dando maggior peso agli appelli recenti, senza attribuire probabilità predittive arbitrarie), (3) svolge un **audit critico preliminare** delle dispense di altri studenti rispetto al programma ufficiale (segnalando `proof omitted`, lacune di programma e possibili imprecisioni matematiche) e (4) dichiara **avvisi di realismo espliciti** (es. scenario **ore core** vs **ore con festività/extra**, rischio copertura insufficiente se la scadenza è stretta).

**V/C.** *Separazione tra Regista di Corso e Sessione di Studio:* la conversazione di pianificazione e monitoraggio del corso resta un contesto dedicato (aggiornamento calendario, nuove lezioni in arrivo, ricalibro settimanale, valutazione rischi), distinto dalle singole sessioni di studio/verifica che ereditano automaticamente `Charter`, `Roadmap`, stato `T/P/E` ed `Error Log` senza alcun prompt manuale di handoff.

Un argomento non testato nella diagnosi resta “non verificato”. Il piano si ricalibra facilmente quando arrivano nuove lezioni o cambiano scadenza, disponibilità o esiti.

### Compendio Unificato del Corso (riconciliazione multi-fonte)

**V/C.** Nella pratica universitaria i materiali sono spesso frammentati e disomogenei: **slide manoscritte o poco leggibili del docente**, **trascrizioni delle registrazioni**, **dispense di studenti di anni passati** (talvolta incomplete o con `proof omitted`/refusi) ed esercizi d'esame. Oltre a indicizzare i file originali, TutorAI prevede un layer di **riconciliazione multi-fonte** che costruisce e aggiorna incrementalmente un **Compendio Unificato del Corso** con:
* **Gerarchia esplicita delle fonti e stato di verifica:** distingue chiaramente i moduli **verificati sulle lezioni dell'anno corrente** (notazione e convenzioni del docente) dalle sezioni **provvisorie** basate su appunti di anni precedenti, segnalando discrepanze ed errori matematici.
* **Registri didattici estratti:** *Omitted/Sketched Proofs Ledger* (cosa il prof ha omesso, accennato o lasciato come esercizio), *Classroom Exercises Ledger* e *Professor Exam Advisories* (trappole e calibrate difficoltà dichiarate a lezione).
* **Aggiornamento incrementale:** quando lo studente carica una nuova lezione (es. L14+), il sistema integra e sostituisce solo le parti provvisorie coinvolte senza rigenerare l'intero corso. Le slide originali restano sempre accessibili a un click per il controllo di allineamento.

## 4 Ciclo di studio comune

| Fase | Esperienza dello studente | Risultato conservato |
| --- | --- | --- |
| Preparazione e Piano | Consulta obiettivo, stato `T/P/E`, **panoramica sempre visibile di cosa manca** nella lezione/modulo e riparte dall'**Error Log** aperto | Unità/micro-blocchi, Charter, Roadmap, prerequisiti e fonti verificate |
| Spiegazione a micro-blocchi | Lavora a sinistra **un micro-blocco alla volta** (*intuizione → formalizzazione → esempio/widget interattivo → micro-check attivo*), regola il **ritmo delle domande** (`Spedito / Standard / Socratico`), consulta slide originali solo se vuole verificare allineamento e chiede chiarimenti chirurgici su selezione | Micro-blocchi versionati, widget/SVG editoriali, fonti validate e chiarimenti ancorati |
| Elaborazione e Polish | Scrive appunti a destra con parole proprie, trasferisce formule/diagrammi/ritagli, segna `Dubbi`, disegna schizzi, **raffinando iterativamente gli SVG** con istruzioni brevi e potendo richiedere una **rifinitura editoriale ("Polish")** di forma, LaTeX e inglese *exam-ready* | Bozza con salvataggio confermato, revisioni, varianti SVG e provenienza per blocco |
| Revisione concettuale | Preme “Verifica i miei appunti”: il tutor parte dai `Dubbi` aperti e dagli errori di rigore/notazione con domande ancorate e feedback in 4 parti (*verdetto → correzione matematica → correzione lingua → risposta exam-ready*) | Snapshot immutabile confermato, questioni rilevate, risposte, aiuti usati ed Error Log |
| Merge | Esamina proposte (sia da Revisione concettuale sia da Polish editoriale) come diff con motivo e fonte; accetta, rifiuta o modifica manualmente | Nuova revisione dell'appunto e storico delle decisioni |
| Verifica e ripasso | Svolge micro-verifiche, esercizi autentici del docente (con indizi progressivi), quiz focus, foto di svolgimenti su carta o modalità Feynman | Evidenze immutabili, esito deterministico server, aggiornamento livelli `T/P/E`, Error Log e calendario FSRS |

**V/C.** La spiegazione guidata sta a sinistra; gli appunti dello studente a destra. L'AI non inserisce automaticamente una bozza negli appunti: la struttura appartiene allo studente. È previsto il **trasferimento attivo curato dallo studente** (drag & drop o pulsante `+ Appunti`) di formule chiave, **SVG editoriali** (con possibilità di **raffinamento iterativo** tramite brevi istruzioni testuali), brevi estratti e ritagli di slide nel punto scelto del foglio. Ogni blocco importato conserva il proprio attributo di provenienza così che la revisione AI distingua il lavoro personale dello studente dagli asset copiati dalle fonti.

**V/C.** *Micro-blocchi, controllo del ritmo e visibilità di cosa manca:* per evitare muri di testo passivi, la lezione è suddivisa in **micro-blocchi interattivi** (con eventuali **micro-widget interattivi inline**, es. slider su parametri/probabilità, toggle o esempi dinamici, per costruire l'intuizione prima delle formule). Lo studente ha sempre visibile una **strip/panoramica di avanzamento** (*fatto / in corso / cosa manca nella lezione e nel modulo*) e un controllo diretto del **ritmo delle domande** (es. `Spedito`, `Standard`, `Socratico stretto` + comando rapido *"Meno domande, procedi"*), così il tutor non rallenta lo studio con interrogazioni eccessive sui passaggi già chiari.

**V/C.** *Distinzione tra Revisione concettuale e Rifinitura editoriale (Polish):* oltre alla revisione socratica che parte dai `Dubbi` e verifica la tenuta concettuale/matematica, lo studente può richiedere esplicitamente una **rifinitura editoriale ("Polish")** sulla propria bozza scritta a mano (per migliorare chiarezza, formattazione LaTeX e inglese accademico *exam-ready* senza alterare struttura e significato). Anche il Polish passa sempre come **diff controllabile** (mai sovrascrittura silenziosa) e non promuove mai la conoscenza dimostrata.

La revisione inizia su richiesta esplicita e non interrompe la digitazione. Se la pagina è vuota o lo studente è bloccato, il tutor offre spiegazione e spunto senza soglie arbitrarie di parole.

**V/C.** Durante la scrittura lo studente può inserire blocchi **`Dubbio`** dedicati (prioritari alla revisione) e blocchi **schizzo a mano libera** (scena vettoriale sempre modificabile con esportazione SVG deterministica). Nella Fase 2 può chiedere esplicitamente all'AI una **variante ripulita** dello schizzo da confrontare e accettare, conservando sempre la scena originale e i suoi asset in forma reversibile.

Sugli argomenti nuovi si forniscono spiegazioni esplicite ed esempi svolti. Sugli esercizi già tentati (nell'app o da foto su carta) si offrono indizi progressivi (domanda guida → hint → scheletro → soluzione completa) senza regalare subito la soluzione. Una verifica dichiarata senza aiuti nasconde appunti e aiuti nell'app fino alla consegna.

### Modalità Study Together (estensione Fasi 3–4 con predisposizione architetturale)

**V/C (Estensione post-MVP).** Dopo il consolidamento del ciclo individuale (Fasi 1–2), TutorAI prevede la modalità **Study Together** (attivabile dalla barra superiore con icona gruppo di utenti) per studiare in gruppo in tempo reale:

* **Pannello sinistro condiviso, pannello destro separato:** tutti i partecipanti nella sessione condividono la stessa unità/spiegazione a sinistra, mentre il pannello destro (*I miei appunti*) resta strettamente **personale e separato** per ciascuno studente (con bozza, blocchi `Dubbio`, schizzi e revisioni indipendenti).
* **Presenza stile collaborativo:** in alto a destra compaiono le icone/avatar dei partecipanti connessi alla sessione di studio.
* **Chiarimenti condivisi su passaggio evidenziato:** quando un partecipante pone una domanda o chiede un chiarimento a sinistra, il passaggio resta **evidenziato** nella vista condivisa; gli altri partecipanti vedono il punto evidenziato e possono consultare domanda e risposta nel **popup contestuale** (anteprima rapida su hover desktop e apertura tramite click/tap/tastiera su ogni dispositivo) senza rigenerare richieste AI duplicate.
* **Pool condiviso di token e verifiche individuali:** i nuovi chiarimenti generati nella sessione attingono da un **pool condiviso di token/budget equamente suddiviso tra i partecipanti attivi** (es. diviso per 2 in coppia). Se un partecipante avvia una *verifica senza aiuti*, la vista *Study Together* viene sospesa/nascosta per quel partecipante fino alla consegna.
* **Predisposizione architetturale (da Fase 1–2):** poiché gli appunti a destra restano individuali, *Study Together* **non richiede CRDT/Yjs** sull'editor; richiede soltanto di mantenere fin da subito ancoraggi stabili sulla spiegazione, autore/visibilità sui chiarimenti e un modello di prenotazione budget estensibile alla ripartizione tra più account.

## 5 Requisiti funzionali

Gli ID collegano progettazione, sviluppo e scenari di accettazione (`AC01–AC18`).

| ID | Livello | Comportamento richiesto |
| --- | --- | --- |
| F01 | V/C | Creare un corso, scegliere uno dei due percorsi, accedere (senza SSO Ateneo in MVP) e riprendere il lavoro tra desktop, tablet e telefono |
| F02 | V/C | Differenziare onboarding breve e pianificazione d'esame **conversazionale e flessibile** (domande guidate o racconto libero dello studente + temi d'esame passati), generando *Study Method Charter* (inclusa modalità bilingue) ed *Exam Roadmap* (ore core/flessibili, profondità per teorema, banca esercizi autentici) |
| F03 | C | Importare più fonti (PDF, Markdown, trascrizioni, `.zip` con limiti di sicurezza), mostrare stato per file/pagina, conservare ruolo/provenienza e costruire/aggiornare incrementalmente un **Compendio Unificato del Corso** (verificato vs provvisorio, prove omesse, esercizi e note del docente) |
| F04 | V/C | Organizzare corso, moduli, lezioni, unità/micro-blocchi e prerequisiti in una mappa correggibile, con **panoramica sempre visibile di cosa manca**, Archivio a cartelle (`Ctrl+K`) e Knowledge Brain |
| F05 | V/C | Fornire spiegazioni a **micro-blocchi** coerenti con le fonti, adattabili per dettaglio/stile, **ritmo domande** (`Spedito/Standard/Socratico`) e **lingua d'esame** (con micro-widget interattivi ed SVG editoriali raffinabili iterativamente) |
| F06 | V/C | Selezionare testo a sinistra per approfondimento, semplificazione, esempio, fonte o suggerimento *"cosa scrivere negli appunti"*, e trasferire attivamente formule, diagrammi o ritagli negli appunti |
| F07 | V/C | Scrivere appunti liberi a destra con titoli, elenchi, evidenziatore multi-colore, formule LaTeX/visuali, codice, blocchi `Dubbio`, immagini, schizzi modificabili (variante AI in F2) e richiesta esplicita di **rifinitura editoriale (Polish)** di forma/LaTeX/lingua come diff |
| F08 | V/C | Salvare bozze, revisioni, posizione di lettura, stato micro-blocco/Charter/Roadmap ed Error Log con sincronizzazione affidabile tra dispositivi e recupero esplicito dei conflitti |
| F09 | V/C | Avviare una revisione esplicita su snapshot confermato, prioritizzando i `Dubbi` aperti e ancorando le domande ai punti pertinenti della bozza (con feedback matematico, correzione lingua e versione *exam-ready*) |
| F10 | V/C | Registrare risposte, aiuti e calibrazione di sicurezza; adattare il feedback evitando tassonomie pedagogiche da imparare |
| F11 | V/C | Mostrare correzioni come diff con motivo e fonte; consentire accettazione, rifiuto e modifica manuale senza sovrascritture silenziose |
| F12 | V/C | Conservare separatamente appunti consolidati ed evidenze immutabili di apprendimento, con storico delle verifiche consultabile |
| F13 | V/C | Proporre verifiche focus (scelta multipla, scritta, mista, foto di esercizi con trascrizione verificabile e modalità Feynman) con almeno una verifica senza aiuti nell'app |
| F14 | V/C | Usare **Error Log** strutturato, livelli **`T / P / E`** (*Theory / Proof / Exam ready*), calibrazione di sicurezza e prerequisiti per guidare ripassi, aprire la sessione successiva dagli errori aperti e dare priorità agli esercizi del docente disponibili |
| F15 | V/C | Mostrare obiettivi, calendario interattivo dei richiami (scheduler FSRS + agenda manuale) e attività aggiornate a progresso e scadenza |
| F16 | C | Esportare gli appunti (distinguendo export personale da condivisione sicura priva di materiali protetti del docente) e cancellare completamente dati, indici, derivati e copie gestite |
| F17 | V/C | Tracciare e validare sempre fonti del corso, integrazioni esterne ed esempi AI; nascondere i badge inline di default con toggle rapido `Mostra fonti`, mantenendo espliciti contrasti rilevanti o assenza di fonti |

### Formati e contenuti

**C.** Il perimetro comprende PDF, slide esportate in PDF, TXT/Markdown, trascrizioni, programma, esercizi/temi d'esame e foto di svolgimenti manoscritti (Fase 2). Per figure, formule e codice l'estrazione dichiara i propri limiti: l'originale e la posizione verificata restano sempre consultabili.

**P.** Per Fase 1: PDF con testo selezionabile e PDF STEM tramite un **unico percorso OCR gestito** (con fallback a pagina originale), TXT/Markdown, trascrizioni e testo incollato. In Fase 2: archivi `.zip` protetti da limiti di espansione, foto di esercizi su carta e, dietro il medesimo contratto di parsing, eventuali modalità OCR aggiuntive (BYOK e Locale) e valutazione PPTX nativo (note del relatore). Audio lezioni e simulatore orale rientrano nelle Fasi 3–4.

## 6 Fonti, visibilità, sicurezza e copyright

**C.** *Visibilità pulita in lettura:* il backend valida e persiste ogni citazione (file, versione, `pageIndex` fisico, `pageLabel` stampato, passaggio o `regionId`). In Studio i badge inline delle fonti sono **nascosti di default** e attivabili con un **toggle rapido `Mostra fonti`** (menu lettura, scorciatoia o Impostazioni). Le fonti restano sempre raggiungibili dal popup di selezione (`Fonte`), dai diff e dagli esiti delle verifiche (`Vedi fonte`). Contrasti sostanziali tra fonti o unità provvisorie senza materiali restano comunque segnalati in modo discreto (`F17`).

**C.** *Protezione del copyright delle slide in export, condivisione e Study Together:* i materiali caricati dal docente sono **strettamente privati per account**. Poiché un appunto personale può incorporare ritagli delle slide (`curated_from_slide`), il sistema **distingue rigidamente**:
* **Export personale privato** (solo per il proprietario dell'account): può includere i ritagli e i riferimenti collegati;
* **Condivisione esterna (`Share` / link nota):** applica la policy per singolo asset incorporato ed **esclude o sostituisce con riferimento testuale** qualunque ritaglio o file appartenente alle slide del docente, condividendo solo testo, formule e schizzi originali dello studente;
* **Sessione privata *Study Together* (Fasi 3–4):** stanza sincrona ristretta agli invitati della sessione, che condivide la vista di studio del pannello sinistro per l'apprendimento comune senza abilitare download o export dei file originali del docente da parte degli invitati.

**C/P.** *Sicurezza anti-prompt-injection e limiti di import:* ogni contenuto nei file caricati è dato non fidato, mai comando eseguibile. L'import di PDF e `.zip` applica limiti cumulativi durante estrazione e rendering (numero file, byte espansi, controllo path traversal *Zip Slip*, numero pagine, pixel totali e tempo CPU) isolando il singolo job fallito.

## 7 Stati, integrità ed evidenze

Questa sezione definisce le invarianti vincolanti di integrità (**C** salvo dettagli tecnici **P**).

### Bozza, sincronizzazione sequenziale e merge atomico

Stati principali della sessione: preparazione, studio, revisione, proposta di merge, verifica senza aiuti, pausa e conclusione. La bozza rimane editabile anche durante attese AI o cadute di rete.

**C/P.** *Scelta Fase 1–2 (Dexie + protocollo server ottimistico):* per garantire atomicità reale su revisioni e merge senza introdurre ambiguità di ordinamento tra database SQL e CRDT live, la persistenza locale usa **Dexie (IndexedDB)** con coda mutazioni (`baseRevisionId`, `clientMutationId`, `clientSequence`). Il server aggiorna la testa della nota **solo se `baseRevisionId` coincide**, gestisce duplicati in modo idempotente e su base divergente conserva entrambe le versioni presentando un confronto esplicito (mai sovrascrittura silenziosa). “Verifica i miei appunti” parte solo dopo conferma della bozza visibile, creando uno snapshot immutabile (`revisionId`). L'adozione di Yjs è rinviata solo se il pilota mostrerà reale necessità di editing simultaneo multi-device o co-editing sugli appunti; per la modalità *Study Together* (appunti a destra separati e sinistra condivisa) è sufficiente un canale leggero di presenza ed eventi sui chiarimenti.

Ogni merge registra: `baseRevisionId`, ancoraggio, `expectedBlockHash`, contenuto precedente/proposto, motivo, fonti e decisione. Una modifica concorrente sullo stesso passaggio produce **`409 PATCH_CONFLICT`** con confronto fra base, corrente e proposta. Il merge non promuove mai automaticamente la conoscenza dimostrata.

### Ancoraggi al testo

Conservare documento, `revisionId`, `blockId` (o nodo atomico), intervallo UTF-16 `[inizio, fine)`, citazione esatta, contesto adiacente e hash di precondizione, senza dipendere dalle coordinate a schermo. Stati: `exact`, `mapped`, `ambiguous`, `missing`. Se ambiguo o mancante, mostrare il passaggio originale come *da ricollegare*.

### Stato di conoscenza, autorità della verifica e foto esercizi

| Stato | Significato |
| --- | --- |
| Non studiato | Nessuna attività di studio registrata |
| In corso | Unità avviata e attività non conclusa |
| Studiato da verificare | Studio o revisione svolti, senza evidenza indipendente sufficiente |
| Da ripassare | Errore, misconception ad alta sicurezza o richiamo scaduto |
| Dimostrato senza aiuti | Evidenza registrata in una verifica priva di aiuti attestabile lato server |

**V/C.** *Granularità STEM (`T / P / E`) ed Error Log:* per i corsi universitari con dimostrazioni ed esercizi formali, ogni modulo/concetto traccia tre dimensioni complementari — **`T` (Theory ready:** definizioni, ipotesi e intuizione senza guardare), **`P` (Proof ready:** ricostruzione autonoma di scheletro e passaggi chiave della dimostrazione), **`E` (Exam ready:** risoluzione senza aiuti di un quesito autentico o variante nuova) — insieme a un **Error Log** compatto (*tipo di errore → causa → correzione breve → data/esito del nuovo tentativo*). Nessun argomento diventa `E` per la sola lettura di una soluzione o l'accettazione di un diff.

**C.** *Autorità della valutazione ed esito ternario:*
* Il browser fornisce feedback locale immediato (`MathLive` + `CortexJS Compute Engine`), ma **non è mai fonte autorevole per promuovere un concetto o aggiornare FSRS**.
* Le verifiche persistenti usano validazione **ripetibile lato server** su tracce versionate con **dominio matematico dichiarato** (es. `x/x` e `1` differiscono per `x = 0`) e **tre esiti espliciti: `corretto`, `errato`, `indeterminato`**.
* *Foto di esercizi su carta (Fase 2):* il flusso separa obbligatoriamente **(1) trascrizione visiva riga-per-riga** (esposta e **correggibile dallo studente** in caso di errore OCR) da **(2) verifica matematica e feedback**. Un segno illeggibile produce esito **`indeterminato`**; ogni rettifica ricalcola evidenza, progresso e richiamo FSRS evitando che errori di lettura diventino false lacune.
* *Calibrazione metacognitiva:* il livello di sicurezza dichiarato (`low`, `medium`, `high`) amplifica la priorità **solo** su esiti confermati (`corretto` o `errato`), mai su esiti `indeterminato`.
* *Quiz offline e mobilità (scenario autobus):* una sessione svolta offline su telefono ha `attemptId` stabile e traccia versionata; se la condizione *senza aiuti* non è attestabile in modo sincronizzato col server (o se un aiuto è stato aperto su un altro dispositivo), al rientro online l'attività viene salvata come **esercitazione / ripasso guidato** con al massimo un singolo aggiornamento logico coerente dello scheduler, senza corrompere le verifiche certificate `Dimostrato senza aiuti`.

## 8 Modello logico dei dati

Implementabile integralmente in PostgreSQL relazionale (senza database a grafo).

| Entità | Informazioni essenziali e relazioni |
| --- | --- |
| Utente e profilo | Identità (email/password, OAuth, Passkey in Fase 2, sessione Ospite con budget tracciato), preferenze tema/lettura |
| Corso e Piano | Nome, percorso, programma, copertina/icona, scadenza esame, **Study Method Charter** (stile, lingua studio/meta, pacing default), **Exam Roadmap** (ore core/flessibili, cadenza, profondità per teorema, banca esercizi autentici) |
| Fonte, versione e Compendio | File/testo, formato, ruolo didattico (`slide`, `trascrizione`, `dispensa`, `appunti`, `esercizi`, `temi_esame`, `soluzioni_non_ufficiali`), hash, versione, stato per pagina e **Compendio Unificato riconciliato** (verificato vs provvisorio, prove omesse, consigli del prof) |
| Albero, passaggi e regioni | Nodi gerarchici (sezione/teorema/slide), passaggi con testo + rappresentazione simbolica ricercabile, `pageIndex`/`pageLabel`, `regionId` con stato confidenza (`verified`, `uncertain`, `page_only`) |
| Profilo d'esame | Frequenza concetti, tipologie d'esercizio e insidie estratti dai `temi_esame` (Fase 2) |
| Concetto | Obiettivi e relazioni `prerequisito_ids` |
| Modulo, lezione e unità | Struttura ordinata e modificabile del corso con spiegazioni versionate e fonti |
| Sessione e stato di lettura | Percorso, unità, fase, posizione nei pannelli e ripresa sequenziale tra dispositivi |
| Appunto e revisione | Revisioni JSON canoniche immutabili con `blockId`, `origin`, blocchi `Dubbio`, evidenziati, formule, asset trascinati e `sketchBlock` (scena Excalidraw + asset binari + variante AI legata a `sourceSceneHash`) |
| Revisione didattica e patch | Snapshot base, `Dubbi` prioritari, domande, risposte, aiuti, proposte con hash/citazioni e decisioni |
| Verifica ed evidenza | `attemptId`, versione traccia, stato indipendenza server (`withoutAid`), trascrizione foto modificabile, esito ternario (`corretto`/`errato`/`indeterminato`), confidenza, valutazione rivedibile |
| Progresso, `T/P/E`, Error Log e agenda | Stato per concetto, dimensioni **`T/P/E`**, **Error Log** strutturato, parametri `ts-fsrs`, richiami automatici/manuali e `completedBy` (`quiz` vs `manual`) |
| Operazioni, tentativi e budget | `operationId`, `providerAttempts` separati per contabilizzazione retry, prenotazione atomica budget per account/globale, export e richieste di cancellazione |

## 9 Perimetro delle fasi di prodotto

### Fase 1 — Prima lezione integrata (uscita strettamente verificabile)
* **Ingresso e continuità:** accesso persistente (Email+Password + 1 OAuth), ripresa sequenziale PC ↔ telefono e **Dexie + salvataggio ottimistico server** con recupero bozza e gestione conflitti.
* **Materiali e fonti:** 1 lezione multifonte reale (PDF slide, trascrizione, Markdown) tramite **1 percorso OCR gestito** dietro contratto `DocumentParserProvider` (con stato `testo ok / regione incerta` e fallback pagina originale); badge fonti nascosti di default + toggle `Mostra fonti`.
* **Studio e appunti:** spiegazione a sinistra, editor Tiptap a destra con `MathLive`, blocco `Dubbio`, evidenziatore, trasferimento curato di 1 formula/ritaglio con provenienza, **Excalidraw editabile + export SVG deterministico**, revisione ancorata su snapshot e diff con `409 PATCH_CONFLICT`.
* **Verifica, ripasso e controllo costi:** 1 provider AI (via Vercel AI SDK) con prenotazione atomica del budget, telemetria metadati (senza contenuti sensibili di default), verifica senza aiuti (MCQ + risposta aperta su regole/dominio espliciti a 3 esiti) e 1 richiamo **`ts-fsrs`** fruibile su telefono.
* **Criterio di uscita Fase 1:** una lezione multifonte completata da uno studente su due dispositivi (PC + telefono) in cui il team ricostruisce con precisione *quali fonti hanno sostenuto la risposta, quale testo è cambiato, perché è cambiato il progresso e quanto è costata l'intera sessione*.

### Fase 2 — MVP completo a due percorsi
* Percorso *Preparazione esame* completo con diagnosi e **analisi dei `temi_esame`**;
* **Pulizia AI degli schizzi Excalidraw** (variante separata legata a `sourceSceneHash` con operazioni controllate + verifica preservazione pedici/frecce);
* **Foto esercizi su carta** con flusso a 2 stadi (*trascrizione correggibile* → *verifica a 3 esiti*);
* **Modalità Feynman**, **calibrazione metacognitiva**, formato quiz misto e **Knowledge Brain** con root-cause sui prerequisiti;
* **Modalità Ospite sicura** (corso demo pre-elaborato + 3 chiarimenti Tier 1 + tetto globale giornaliero + migrazione account che conserva il consumo già maturato) e **Passkey**;
* Estensione del contratto `DocumentParserProvider` a **OCR BYOK** (con cifratura, revoca e limiti) e **OCR Locale** (pairing sicuro + validazione manifest), più eventuale PPTX nativo;
* **Archivio `Ctrl+K`**, cache PWA per appunti/esercitazioni in mobilità, export personale (**Markdown**, **Typst WASM PDF**, **Anki `.apkg`**) e condivisione sicura priva di asset protetti del docente.

### Fasi 3–4 — Estensioni post-pilota (solo su evidenza)
* **Modalità `Study Together`** (dopo consolidamento del flusso individuale): stanza privata su invito con icona gruppo di utenti e avatar di presenza in alto a destra, pannello sinistro condiviso (passaggi evidenziati e chiarimenti in popup per tutti i partecipanti), pannello destro separato per ciascuno studente e pool token diviso equamente tra i partecipanti (predisposizione architetturale fin dalle Fasi 1–2, senza Yjs sugli appunti);
* Editing simultaneo real-time (**Yjs**) se il pilota dimostra modifiche concorrenti frequenti sugli stessi appunti o co-editing dello stesso foglio;
* Esecuzione codice **Pyodide** in Web Worker isolato (per corsi Python) e **PGlite** (per Basi di Dati);
* **Visual RAG** cross-corso (`ColQwen2.5` + Qdrant) se il recupero su grandi archivi di slide grafiche lo giustifica;
* **Audio lezioni** (`WhisperX` / `Deepgram Nova-3`) + allineamento audio ↔ slide e **simulatore orale real-time** (`LiveKit Agents` / `Pipecat`);
* **SSO Ateneo federato** (`IDEM GARR` SAML 2.0), packaging **Capacitor** / **Tauri 2** e plugin separato per **Obsidian**.

## 10 Qualità, conformità dati e parametri operativi aperti

**C/P (Privacy, Retention e GDPR):**
* Distinzione netta tra **residenza dati UE**, **esclusione dall'addestramento** e **Zero Data Retention (ZDR)**. Prima dell'attivazione di qualsiasi endpoint AI (inclusi eventuali endpoint Batch, che presso alcuni provider non supportano ZDR), il team compila e approva la **matrice `provider × endpoint × modello × regione × retention`**; le stime economiche usano esclusivamente endpoint conformi.
* **Telemetria privacy-by-design:** i trace di produzione (Langfuse/log) memorizzano di default **solo ID, versioni, tempi, token e costi**, non testo di slide, foto o risposte dello studente. Eventuali campioni diagnostici richiedono dataset autorizzati/anonimizzati e TTL esplicito.
* **Cancellazione e dispositivi condivisi:** la cancellazione di un corso/account copre database, R2, indici e derivati; logout, cambio account e riconnessione di un dispositivo offline dopo cancellazione invalidano e ripuliscono la cache locale.

Restano **A** (raccolti in [domande.md](domande.md)): selezione delle 2–3 lezioni reali autorizzate per Fase 0, target economico/margine mensile per studente (media e p95 tra uso ordinario e pre-esame), dispositivi Android di test e inclusione di PPTX/ricerca web in Fase 2.

## 11 Progetto tecnico consolidato (baseline di Fase 0–2)

**P.** Stack unificato TypeScript: PWA **React + TypeScript + Vite**, **TanStack Query**, **Tiptap/ProseMirror** (estensioni MIT + **MathLive** + **Excalidraw**), **Dexie** (Fase 1–2), **Fastify** (o **Hono**) + **Zod** + **Drizzle ORM**, **PostgreSQL** (`FTS` + campo simbolico dedicato + `pg_trgm` + `pgvector`), **`pg-boss`**, **Better Auth**, **Cloudflare R2** (o Supabase), **Vercel AI SDK** e **Langfuse** (metadati di default).

### 11.1 Materiali, sicurezza import e OCR gestito (Fase 1) → pluggable (Fase 2)

1. **Upload sicuro con limiti cumulativi:** validazione autorizzazione, MIME reale e limiti su numero file, byte espansi (protezione *Zip Slip* / *zip bomb*), pagine massime, pixel totali e timeout CPU per job.
2. **Rendering server-side (`pypdfium2`):** rasterizzazione veloce e fedele di pagine e ritagli in WebP/PNG (Apache 2.0/BSD); `PDF.js` resta il visualizzatore interattivo lato client.
3. **Contratto `DocumentParserProvider` (qualità estrema prima del risparmio):** estrazione digitale nativa a \$0 **solo su Markdown, trascrizioni, testo puro** e per metadati/bounding box strutturali; sulle **slide e dispense PDF STEM** (dove l'estrazione nativa spesso corrompe pedici, frazioni, matrici o layout a colonne anche su PDF "selezionabili") si applica **sistematicamente un percorso OCR VLM Managed ad alta fedeltà** (es. `DeepSeek OCR`, `Mistral OCR 3/4.1`, `olmOCR`, selezionato nel Model Lab di Fase 0 bilanciando accuratezza LaTeX, costo/1.000 pagine e conformità UE/ZDR). L'output distingue comunque per ogni blocco/figura: `verified_region`, `text_ok_region_uncertain` e `page_only`.
4. **Riconciliazione multi-fonte (Compendio Unificato):** una pipeline dedicata fonde slide OCR + trascrizioni + dispense precedenti in un compendio pulito e strutturato per lezione/sezione, evidenziando prove omesse, esercizi in aula, consigli del docente e porzioni provvisorie; si aggiorna incrementalmente all'arrivo di nuove lezioni.
5. **Audit obbligatorio delle licenze e conformità:** per ogni motore OCR candidato (DeepSeek OCR, Mistral OCR, Docling, MinerU, `allenai/olmOCR-2-7B-1025`, VLM gestito) si registrano licenza esatta di **codice, checkpoint e dipendenze** e collocazione UE/ZDR (es. endpoint diretto vs hosting UE/serverless).
6. **Estensione Fase 2 (`BYOK` e `Locale`):** aggiunte dietro lo stesso contratto solo dopo aver chiuso cifratura/revoca/limiti delle chiavi esterne (BYOK) e pairing sicuro worker↔account con validazione rigorosa dei manifest (Locale).

### 11.2 Recupero del contesto per attività e ricerca simbolica

Il recupero è governato dall'**attività**, non da una soglia fissa di token, e applica sempre prima i filtri di utente, corso, versioni autorizzate e fase (escludendo soluzioni/aiuti non consentiti dal prefisso cachato):

1. **Riferimento diretto:** se lo studente seleziona un passaggio o richiede una slide/figura nota (`regionId`), carica direttamente quel blocco con il suo intorno minimo (costo recupero quasi nullo).
2. **Sezione completa con premesse:** per spiegazioni o dimostrazioni legate a un teorema/unità, naviga l'**albero strutturale** del documento (modello ispirato a `PageIndex`) mantenendo integre premesse e definizioni.
3. **Ricerca ibrida tra sezioni:** combina `FTS` PostgreSQL, **`pg_trgm` per nomi/termini testuali** (non per operatori, poiché `pg_trgm` ignora i caratteri non alfanumerici), una **rappresentazione simbolica normalizzata dedicata** per formule/codice (che preserva operatori come `<`, `>`, `→`, `∥`, così `C(a) < C(b)` resta distinto da `C(a) > C(b)`) e **`pgvector`**. Nessun reranker in Fase 1 salvo evidenza sul benchmark che i passaggi giusti siano presenti nei top-20 ma scartati dal contesto finale.
4. **Lezione intera (con Prompt Caching):** usata quando serve copertura globale (revisione ampia o sintesi) e confermata vantaggiosa dal benchmark `8k / 20k / 40k` a freddo e a caldo.

### 11.3 Esempio completo: dalla slide alla spiegazione fino agli appunti

| Passo | Responsabilità e dati |
| --- | --- |
| Catalogazione | `fonte-v1`, `pageIndex = 13`, `pageLabel = "14"`. `passaggio-14` e `regione-demo-14` sono registrati con stato `verified_region`. Se il parser non certifica il riquadro, registra `text_ok_region_uncertain` e apre la pagina intera. |
| Richiesta “slide 14” | Risoluzione deterministica nel manifest (**0 chiamate AI**). |
| Contesto e risposta | Il modello riceve catalogo ID + testo (e raster WebP della regione solo se servono dettagli visivi) e produce JSON validato da Zod. I badge inline restano nascosti in Studio salvo toggle `Mostra fonti`. |
| Trasferimento curato | Drag & drop (`Pragmatic Drag and Drop` + `Dropcursor`) o click `+ Appunti` inserisce un nodo atomico con `origin: "curated_from_explanation"` o `"curated_from_slide"`. |
| Export vs Condivisione | L'export personale conserva il riferimento; la condivisione esterna rimuove/sostituisce gli asset del docente tutelando il copyright. |

Esempio di output applicativo strutturato con identificatori illustrativi:

```json
{
  "blocks": [
    {
      "kind": "paragraph",
      "text": "La relazione causale implica un ordine dei timestamp. Dai soli timestamp non si ricava il percorso causale.",
      "citationIds": ["passaggio-14"]
    },
    {
      "kind": "sourceFigure",
      "regionId": "regione-demo-14",
      "citationIds": ["passaggio-14"],
      "caption": "Passaggio della slide sugli orologi logici."
    }
  ]
}
```

### 11.4 Harness, oracolo server, budget atomico e telemetria

* **SDK agnostico:** **Vercel AI SDK** (Apache 2.0) con schemi **Zod** condivisi. In Fase 1 si parte con **1 provider e 1 profilo principale** più escalation controllata per dimostrazioni/revisioni difficili, evitando routing multilivello complesso prima dei benchmark.
* **Controllo economico e retry:** prenotazione atomica del **costo massimo stimato** prima di accodare ogni job (tetto per account + **tetto globale giornaliero**), riconciliazione a consuntivo, e tracciamento di ogni singolo `providerAttemptId` sotto lo stesso `operationId` (distinguendo timeout a esito sconosciuto da fallimento certo prima di ritentare). Il modello di contabilizzazione resta predisposto per ripartire il costo su un **pool condiviso** tra partecipanti nelle future sessioni *Study Together*.
* **Oracolo matematico autorevole:** feedback immediato client-side con `CortexJS Compute Engine`, verifica autorevole **server-side** su esercizi a dominio dichiarato con esito ternario (`corretto`, `errato`, `indeterminato`) tramite micro-servizio **SymPy sandboxed** (espressioni strutturate, allowlist operazioni, limiti rigidi di CPU/RAM/timeout). Eventuale esecuzione Python in browser tramite **Pyodide** solo in **Web Worker isolato** (separato da credenziali/stato app) nelle fasi successive.
* **Telemetria ed eval (Langfuse):** metadati di default (ID, versioni, token, cache, tempi, costi); eval offline su dataset autorizzati per *Grounded Citation Precision*, *No-Spoiling Rate*, *Socratic Precision* e *Adversarial Prompt-Injection Resistance*.

### 11.5 Schizzi Excalidraw, micro-widget interattivi ed SVG editoriali raffinabili

1. **Ritaglio verificato della fonte originale** (`pypdfium2` → WebP).
2. **Schizzo Excalidraw (MIT):** in Fase 1 lo studente disegna/modifica liberamente e il nodo conserva la scena originale + tutti gli asset binari referenziati + export SVG deterministico. In Fase 2 la pulizia AI produce una **variante separata** agganciata a `sourceSceneHash` (proponendo operazioni strutturate di riallineamento/etichettatura o SVG pulito) con verifica semantica che pedici, nodi e versi delle frecce restino intatti.
3. **SVG editoriali generati dall'AI con raffinamento iterativo:** il tutor genera **SVG puliti di qualità editoriale** su qualsiasi materia STEM coerenti con il design system di TutorAI (carta calda `#fcfbf8` / temi Seppia e Scuro, palette semantica per entità/ipotesi/avversari/conclusioni, sans-serif per etichette + serif italic per variabili matematiche con pedici/apici puliti, connettori sotto i nodi, e pattern dedicati come il **Proof Skeleton a 2 colonne** *Proof Phases ↔ Ingredients Used*). Lo studente può **raffinare iterativamente** ogni SVG con brevi istruzioni testuali (*"sposta questa freccia"*, *"rendi più chiara la legenda"*) conservando la versione precedente. Ogni SVG passa da un **SVG Visual Harness** lato server: parser XML stretto con allowlist di tag/attributi grafici, blocco assoluto di `<script>`, event handler, `<foreignObject>` e URL esterni, limiti di complessità, controllo di leggibilità/sovrapposizione e fino a 1 passaggio di auto-correzione entro budget, con resa sicura lato client e drag & drop negli appunti.
4. **Micro-widget interattivi inline (intuizione attiva):** per concetti dove uno statico non basta (es. variare un parametro/probabilità e osservare min-entropy o distanza statistica, alternare *hidden vs public seed*, campionare esiti), il tutor può emettere **micro-widget dichiarativi/sandboxed** su un set stretto di primitive sicure (slider, toggle, bottoni sample, barre/tabelle reattive) senza codice arbitrario non fidato nel DOM principale.

### 11.6 Mobilità, accesso e continuità tra dispositivi

* **Desktop, Tablet e Telefono:** split-view su schermi ampi; viste rapide e diff verticale su telefono; `MathLive` e pulsante `+ Appunti` per usabilità touch completa; **cache PWA selettiva** per appunti, spiegazioni ed esercitazioni rapide in autobus.
* **Accesso (Better Auth, senza SSO Ateneo in MVP):** Fase 1 con Email+Password + 1 OAuth e ripresa sequenziale PC↔telefono; Fase 2 con **Passkey (WebAuthn)** e **Modalità Ospite** (corso demo già elaborato, tetto rigido chiarimenti Tier 1, 1 job concorrente, tetto giornaliero globale e migrazione del consumo all'account registrato; nessuno stato residuo esposto dopo logout su PC condivisi).

### 11.7 Decisioni chiuse dalla revisione dual-model (sintesi)

La revisione comparativa (Gemini 4 Neon + GPT 6.2 Astra) ha chiuso tutti e 6 i nodi architetturali v2:

| Nodo v2 | Decisione finale consolidata (v3) |
| --- | --- |
| 1. Sync (Yjs vs Dexie) | **Dexie + protocollo ottimistico server** (`baseRevisionId`, `mutationId`, `clientSequence`) in Fase 1–2 per atomicità reale con merge `409`; Yjs rinviato solo se emergerà editing simultaneo reale. |
| 2. Oracolo STEM (Pyodide vs Server) | **CortexJS** locale solo per UX; **verifica autorevole server-side** con dominio esplicito ed esito ternario (`corretto`/`errato`/`indeterminato`) + SymPy sandboxed server; Pyodide solo in Web Worker isolato opzionale (Fase 3+). |
| 3. OCR (3 modalità + licenze) | Contratto unico `DocumentParserProvider` + **1 solo percorso Managed** in Fase 1 (con stato `text_ok_region_uncertain`); **BYOK e Locale** in Fase 2; audit di licenza obbligatorio per `(codice, checkpoint, dipendenze)`. |
| 4. Cache vs RAG e `pg_trgm` | Strategia **per attività** (diretto → sezione → ibrido → lezione intera) misurata a `8k/20k/40k`; reranker solo su evidenza; **campo simbolico dedicato** per operatori matematici accanto a `pg_trgm` (solo termini testuali). |
| 5. Excalidraw → SVG | **Originale editabile + asset binari + SVG deterministico** in Fase 1; pulizia AI come variante separata su `sourceSceneHash` in Fase 2 con verifica semantica su pedici/frecce. |
| 6. ZDR/Batch, Costi e Ospite | **Matrice `provider×endpoint×regione×retention`** obbligatoria prima di contare su Batch; stima media + p95 (ordinario vs pre-esame); **prenotazione atomica budget** + tetto globale; Ospite su corso demo + max 3 chiarimenti Tier 1. |

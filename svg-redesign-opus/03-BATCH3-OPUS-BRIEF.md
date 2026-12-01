# TutorAI · Batch 3 Creative SVG Brief (Low-Token Budget)

**Goal:** Design **3 standalone `1440×900` vector UI mockups** in `svg-redesign-opus/mockups/` (`09-dettaglio-corso.svg`, `10-studio-revisione-diff.svg`, `11-wizard-piano-e-kit.svg`) elevating the 3 areas of the live prototype that still feel wireframe-like.

## Token-Saving Rules (Strict)
- **DO NOT read** `prototype/index.html`, CSS files, docs, or existing SVGs in `svg-redesign-opus/mockups/` — all required tokens are below.
- **Read ONLY** the 3–4 images explicitly listed under each SVG (plus `../screenshot/01-home-corsi.png` once if you want to verify the updated 4-tab left rail).
- Output pure, valid standalone XML SVGs (`viewBox="0 0 1440 900"`, clean semantic `<g>` groups, self-contained `<defs>`).

## Shared Style-DNA
- **Fonts:** `.sans{font-family:Inter,'Segoe UI',system-ui,sans-serif}`, `.serif{font-family:Newsreader,'Source Serif 4',Georgia,serif}`, `.mono{font-family:'JetBrains Mono',Consolas,monospace}`.
- **Palette:** Canvas `#eceef3` · Warm paper `#f6f4ef` · Card `#ffffff` · Subtle border `#e2e2e6` · Ink `#141416` / `#4b4b52` / `#8a8a92` · Cobalt `#2b86ff → #1565f2 → #0b4fd6` · Emerald AI `#48c788 → #248a5c` (+ 4-point sparkle `#spk`) · Amber `#cf9a12` on `#fef7e6` · Red `#d9534f` on `#fef2f2` · Shadows `#1b2a4a` opacity `.07–.09` · Fine dot-matrix `#c7d0e0` (light) / `#ffffff` `.22` (cobalt).
- **Left Flowing Wave Rail (`x=16, y=16, w=88, h=868, rx=30`):** Top white rounded brand tile (tilted cobalt notebook + sparkle + mint check) → **4 primary tabs** (`Corsi`, `Studio`, `Ripasso` with active dot, **`Archivio`**) → bottom theme switcher (`Light / Sepia / Dark`) → avatar `L` (`Profilo`).

---

## 1. `svg-redesign-opus/mockups/09-dettaglio-corso.svg`
*Dettaglio Corso & Mappa Percorso (`Sistemi Distribuiti`)*
- **Inspect ONLY:** `../screenshot/03-dettaglio-corso.png` (current flat list to replace), `./references/craft.do_-1024x416.webp`, `./references/b6bdd1d9acb4d561e97b6780a2be7ffa.jpg`.
- **Keep functional parity:** Top `← Corsi` pill · compact cobalt hero (`Sistemi Distribuiti`, `Lezione per lezione · 4 lezioni · 2 di 4 unità verificate`) · discreet actions (`1 file senza OCR` amber pill, `Materiali`, `+ Aggiungi lezione`) · **all 4 units connected visually as a guided learning path** (not flat table rows):
  1. `1.1 Modello di sistema asincrono` (*Verificata* ✓)
  2. `1.2 Relazione Happened-Before` (*Verificata* ✓)
  3. `1.3 Orologi Logici di Lamport` (*In corso*, highlighted active node, `Riprendi →` CTA + quick quiz pill)
  4. `1.4 Orologi Vettoriali` (*Da iniziare*, subtle `Prerequisito 1.3` badge)
- **Creative direction:** Replace the empty white rectangle + plain rows with an airy, icon-led **course journey map / connected Craft cards** and a clean discreet materials summary/drawer peek on the side.

## 2. `svg-redesign-opus/mockups/10-studio-revisione-diff.svg`
*Studio Split-View: Revisione Socratica + Diff/Merge Editoriale*
- **Inspect ONLY:** `../screenshot/04c-studio-revisione-socratica.png`, `../screenshot/04d-studio-diff-merge.png`, `./references/ebcff175d43e41e033926d4362bab944.jpg`.
- **Keep functional parity:** Rail (`Studio` active) · Topbar (`Indice`, `Sistemi Distribuiti > 1.3 Orologi Logici di Lamport`, `3/4`).
  - **Left pane (`Spiegazione | Slide`, `Lettura ▾`):** Formula card `C_j ← max(C_j, t_m) + 1`, Lamport dotted-grid diagram (`P₁/P₂/P₃`) highlighting a **concurrent counterexample** (`C(A) < C(B)` without message chain).
  - **Right pane (`I miei appunti · Salvato · v1 → v2`):** Warm paper `#f6f4ef` sheet with student bullets, the imprecise sentence softly highlighted in amber, a **compact collapsed pill/trace of the resolved Socratic question** (`"Ipotesi mancante: nessun messaggio → A ∥ B"`), and an airy **editorial `Proposta di aggiornamento` card** (avoid narrow 2-column cramped strikethrough boxes: use a clean stacked `Prima / Dopo` or inline diff with short reason, collapsible `Mostra fonti`, and `Modifica a mano · Rifiuta · Accetta modifica ✓`).
- **Creative direction:** Make AI note revision feel like a calm, warm Craft/Lao Note editorial tutor rather than a cramped Git diff form.

## 3. `svg-redesign-opus/mockups/11-wizard-piano-e-kit.svg`
*Wizard Passo 3 (Mappa & Piano d'esame) + Creative UI Kit*
- **Inspect ONLY:** `../screenshot/02c-wizard-step3-mappa.png`, `../screenshot/04b-studio-slide.png`, `../cosa vogliamo faccia/Screenshot 2026-11-20 112519.png`, `./references/fdc095a248a3306d2a30a9ef6e327df0.jpg`.
- **Layout (`1440×900` cleanly split into 2 balanced zones on warm dotted paper `#f6f4ef`):**
  - **Left Zone (~820px, with top `← Torna ai corsi` + stepper `✓ Obiettivo · ✓ Materiali · 3 Mappa`):**
    - `Conferma il piano d'esame` (`Reti di Calcolatori · 10h/sett`), 3 editable unit rows (`1.1 Fondamenti`, `1.2 Modelli e controllo`, `1.3 Tracce d'esame`) with clean diagnosis pills (`Nuova / Da ripassare / Già vista`), and an expressive **visual exam timeline/roadmap** (`Priorità 1 Lacune → Settimana 3 Verifiche → Pre-esame 2027-02-12`) replacing the 3 flat grey boxes + `Inizia a studiare →`.
  - **Right Zone (~540px): `Creative Component Kit` (3 stacked cards ready to translate into the app):**
    1. **Enriched Slide Viewer** (fixing the empty white box in `04b-studio-slide.png`: crisp `12/28` slide frame with highlighted theorem callout + mini thumbnail strip / concept chips).
    2. **Modular STEM Bit/Block Diagram** on dotted canvas (inspired by the crisp `0 0 0 0 0 0 1 0` network/host bit blocks in `Screenshot 2026-11-20 112519.png`, adapted to TutorAI's light/cobalt/emerald palette).
    3. **Ink-Loop Material Processing ("giro d'inchiostro") + OCR status badge** (signature micro-illustration for Wizard Step 2 PDF parsing).

## Final Check
After writing the 3 SVGs, validate XML with:
`python -c "import xml.etree.ElementTree as ET, glob; [ET.parse(p) for p in sorted(glob.glob('svg-redesign-opus/mockups/09-*.svg') + glob.glob('svg-redesign-opus/mockups/1*.svg'))]; print('SVG_XML_OK')"`

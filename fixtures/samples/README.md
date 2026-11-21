# Materiali di prova locali (privati — ignorati da Git)

Copia qui 2–3 dei tuoi materiali universitari reali (slide PDF con formule/diagrammi, dispense, trascrizioni o `.md`) per testare direttamente lo **Strato 1 (`services/stem-worker`)**.

Questa cartella è configurata in `.gitignore` affinché i PDF privati dei docenti non vengano mai committati nel repository.

## Come testare un tuo PDF subito (Strato 1)

```powershell
uv run --directory services/stem-worker python -m stem_worker.cli inspect "..\..\fixtures\samples\tuo-file.pdf"
```

Il comando stampa:
- pagine fisiche ed etichette stampate (`pageIndex` vs `pageLabel`), rotazioni e dimensioni;
- stato di affidabilità di ogni pagina/regione (`verified_region`, `text_ok_region_uncertain`, `page_only`);
- albero delle sezioni, passaggi estratti e token simbolici normalizzati;
- anteprima/ritagli WebP salvati in `fixtures/samples/_out/` (anch'essi ignorati da Git).

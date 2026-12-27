# Documentazione ZNoteKeeper

| File | Contenuto |
| --- | --- |
| [presentazione-utente.md](presentazione-utente.md) | Funzioni e casi d'uso spiegati per l'utente finale |
| [presentazione-commerciale.md](presentazione-commerciale.md) | Presentazione commerciale: proposta di valore, pubblico, vantaggi, sicurezza |
| [specifiche/bacheca.md](specifiche/bacheca.md) | Specifiche della bacheca per monitor: requisiti, comportamento, impostazioni, sicurezza, limiti e prove |
| [specifiche/bacheca-riuso.md](specifiche/bacheca-riuso.md) | Bacheca: com'è realizzata e come riusarla in un altro progetto |
| [specifiche/devops.md](specifiche/devops.md) | Avanzamento da Azure DevOps: collegamenti, riassunti di Claude e testo della schedulazione |
| [decisioni.md](decisioni.md) | Decisioni prese dopo la revisione: riferimento per lo sviluppo |
| [revisione-critica.md](revisione-critica.md) | Difetti e miglioramenti trovati su presentazione e mockup |
| [mockup/znotekeeper-mockup.html](mockup/znotekeeper-mockup.html) | Mockup interattivo (vista telefono e PC): scaricalo e aprilo nel browser |

Requisiti raccolti finora (24 novembre 2026):

- Funzioni di una lista attività completa: liste, scadenze, ripetizioni, sotto-attività, stella, riordino.
- Note organizzate come un raccoglitore: gruppi di sezioni › sezioni › pagine.
- Testo salvato in Markdown, scritto con un editor visuale.
- Tutti i dati cifrati nel database; ogni utente WordPress abilitato dall'admin ha dati separati e la propria password di cifratura, con codice di recupero e link via email facoltativo.
- PWA installabile su telefono e PC, con layout a colonne su schermo grande.
- Email inoltrata a una casella dedicata → nota (solo oggetto e corpo).
- Disegno a mano libera nelle note.

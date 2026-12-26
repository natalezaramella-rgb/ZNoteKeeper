# Specifiche – Bacheca per monitor

Capitolo aggiornato alla versione **3.36.0** (26 dicembre 2026). Descrive come si comporta la bacheca oggi, compresi sicurezza, limiti e prove. Per la realizzazione e il riuso in altri progetti: [bacheca-riuso.md](bacheca-riuso.md).

## 1. Scopo

Una pagina da tenere aperta su uno o più monitor, che mostra a rotazione le pagine scelte: schede di progetti, elenchi di attività e calendari, ognuna con i suoi filtri. Si apre con un PIN, senza utente e password. Le bacheche possono essere più di una, ciascuna con contenuti propri.

## 2. Requisiti

| # | Richiesta (R1-R18: 24 dicembre 2026; R19-R28: 26 dicembre 2026) | Da versione | Dove |
| --- | --- | --- | --- |
| R1 | Pagina per un monitor full HD | 3.29.0 | § 4 |
| R2 | Accesso con PIN di 8 cifre, senza utente e password | 3.29.0 | § 3, § 7 |
| R3 | Scadenza del PIN in giorni, scelta nelle impostazioni | 3.29.0 | § 3 |
| R4 | Pagine a rotazione, con i secondi scelti nelle impostazioni | 3.29.0 | § 4 |
| R5 | Pagina con le schede dei progetti: responsabile, ultimo stato, attività in scadenza | 3.29.0 | § 5 |
| R6 | Pagina con le attività scadute e in scadenza nei prossimi N giorni | 3.29.0 | § 5 |
| R7 | Scadenze raggruppate per giorno | 3.29.0 | § 5 |
| R8 | Tema chiaro e scuro | 3.29.0 | § 4 |
| R9 | Le pagine lunghe scorrono da sole | 3.29.0 | § 4 |
| R10 | Scelta di uno o più stati, per progetti e attività | 3.29.0 | § 6 |
| R11 | Filtri con i tag | 3.29.0 | § 6 |
| R12 | Aggiornamento dei dati ogni tot secondi, scelti nelle impostazioni | 3.29.0 | § 6 |
| R13 | Schermo intero dalla schermata Home di iPad | 3.29.1 | § 4 |
| R14 | Fermare e scorrere con il tocco, pulsanti Riprendi e Cambia | 3.31.0 | § 4 |
| R15 | Riquadri più grandi e colori leggibili su iPad | 3.31.0 | § 4 |
| R16 | Bacheche diverse su monitor diversi | 3.32.0 | § 3 |
| R17 | Indirizzo unico con QR code: dal telefono si sceglie la bacheca e si scrive il PIN; alla scadenza si ricomincia | 3.32.0 | § 3 |
| R18 | Possibilità di aggiungere altre pagine | 3.29.0 | § 9 |
| R19 | Pagina calendario delle attività in un intervallo di date, per esempio da 5 giorni fa a 15 avanti | 3.34.0 | § 5 |
| R20 | Pagina generica di attività con filtri: titolo, tag, scadenza, assegnatario e altro | 3.34.0 | § 5, § 6 |
| R21 | Una o più pagine di ognuno dei due tipi nella stessa bacheca, ciascuna con il suo filtro | 3.34.0 | § 6 |
| R22 | Titolo da mostrare per ogni pagina aggiunta | 3.34.0 | § 5 |
| R23 | Gestione delle bacheche in una sezione propria del menu principale | 3.35.0 | § 3 |
| R24 | In bacheca le attività prendono i colori dati agli elenchi, soprattutto nel calendario | 3.35.0 | § 5 |
| R25 | Pagine Progetti quante se ne vogliono, ognuna con i suoi filtri | 3.36.0 | § 5, § 6 |
| R26 | Nella bacheca solo i parametri della bacheca; ogni pagina ha i propri | 3.36.0 | § 6 |
| R27 | Scadenza «tutte le scadute più i prossimi N giorni» in una pagina Attività | 3.36.0 | § 6 |
| R28 | Icona di avviso sulle attività scadute | 3.36.0 | § 5 |

La 3.30.0 (indirizzo breve scelto dall'utente) non è mai stata installata: l'ha sostituita l'indirizzo unico con QR code.

## 3. Bacheche, PIN e collegamento dei monitor

### Bacheche

- Si gestiscono nella sezione **Bacheche** del menu principale; su telefono è in **Altro**. Fino alla 3.34.0 erano in Impostazioni. Su PC l'elenco sta a sinistra e la bacheca aperta a destra.
- La sezione richiede la connessione al sito.
- Ogni utente ne può avere 12.
- Ognuna ha nome (fino a 60 caratteri), PIN, scadenza, pagine, tempi e tema propri.
- **Duplica** crea una bacheca nuova con le stesse impostazioni e un PIN suo.
- **Elimina** scollega i monitor e cancella dal sito la copia dei dati. Le note dell'utente non cambiano.
- La bacheca creata prima della 3.32.0 resta attiva, con il nome «Bacheca», lo stesso PIN e gli stessi monitor.

### PIN

- Ha 8 cifre. Quelli troppo regolari (cifre uguali, coppie o quartine ripetute, sequenze) sono rifiutati.
- Dura da 1 a 3650 giorni; il valore proposto è 30.
- **Rinnova** fa ripartire la scadenza da oggi con lo stesso PIN. Se il PIN non era ancora scaduto, i monitor restano collegati.
- **Cambia PIN** scollega tutti i monitor di quella bacheca.
- Alla scadenza i monitor si scollegano e la copia dei dati viene cancellata dal sito.

### Indirizzi

| Indirizzo | Uso |
| --- | --- |
| `/znotekeeper/bacheca/` | Unico per tutti i monitor: mostra il QR code |
| `/znotekeeper/bacheca/collega` | Pagina per il telefono: si apre inquadrando il QR code |
| `/znotekeeper/bacheca/<codice>` | Indirizzo diretto di una bacheca: chiede il PIN sul monitor |

### Collegamento con il QR code

1. Il monitor apre l'indirizzo unico e mostra un QR code e un codice di controllo di 4 caratteri.
2. Il telefono inquadra il QR code. Non serve un accesso a ZNoteKeeper.
3. Sul telefono compaiono lo stesso codice di controllo e l'elenco delle bacheche. Se il codice è diverso non si deve continuare.
4. Si sceglie la bacheca, si scrive il PIN e, volendo, un nome per il monitor.
5. La bacheca parte sul monitor dopo pochi secondi.
6. Quando il PIN scade o viene cambiato, il monitor torna da solo al QR code. Un PIN scaduto va prima rinnovato o cambiato nella sezione Bacheche.

Il QR code vale 10 minuti, si rinnova da solo e serve per un solo collegamento. **Scrivi il PIN qui** permette di fare tutto dal monitor, senza telefono.

### Elenco e monitor collegati

- L'elenco mostra le bacheche di tutti gli utenti abilitati del sito, con il nome leggibile **prima** del PIN.
- Togliendo **Mostra nell'elenco del telefono** il nome sparisce dal sito e la bacheca si apre solo dal suo indirizzo diretto.
- Per ogni bacheca si vedono i monitor collegati e quando sono stati visti l'ultima volta; si scollegano uno alla volta o tutti insieme.

## 4. Comportamento sul monitor

### Rotazione

- Ogni pagina ha i suoi secondi, da 3 a 3600 (di base 20; 30 per il Calendario). Valgono per **una schermata**.
- Una pagina più alta dello schermo scorre da sola e dura in proporzione: con 20 secondi, due schermate e mezza durano 50 secondi.
- Con dati nuovi la pagina si aggiorna restando nel punto in cui era.

### Comandi

| Comando | Effetto |
| --- | --- |
| Tocco o rotella | Ferma la pagina, che si scorre a mano |
| **Riprendi** | Riparte dal punto in cui si è arrivati |
| **Cambia** | Passa alla pagina dopo, restando ferma |
| Frecce ← → | Pagina precedente o successiva |
| Spazio | Ferma o riprende |
| F o doppio clic | Schermo intero |
| T o pulsante sole/luna | Tema chiaro o scuro, solo su quel monitor |

Riprendi e Cambia compaiono in basso a destra quando la pagina è ferma; Cambia solo se le pagine sono più di una. Dopo 5 minuti senza tocchi la pagina riparte da sola.

### Aspetto

- Misure pensate per 1920×1080, che si adattano alla finestra. In verticale la pagina si ridispone.
- Schede e righe crescono quando gli elementi sono pochi.
- Tema predefinito della bacheca: come il sito, scuro o chiaro. I colori vengono dallo stile del sito e devono restare leggibili anche quando il sito è scuro e il dispositivo è in modalità chiara.
- In alto ci sono titolo, riassunto, ora e data. Dopo un'ora senza aggiornamenti compare l'età dei dati; senza rete compare «Senza connessione» e restano gli ultimi dati.
- Aggiunta alla schermata Home di iPad o tablet si apre a schermo intero. L'icona chiede il collegamento una volta, anche se il browser era già collegato.
- Dove il browser lo permette, lo schermo non va in sospensione.
- Dopo un aggiornamento del plugin il monitor ricarica la pagina da solo.

## 5. Pagine

Tutte le pagine sono dello stesso genere: se ne mettono fino a 22 per bacheca, di tre tipi e anche più volte lo stesso tipo. Ognuna ha titolo, secondi e filtri propri. Il titolo si legge in alto sul monitor, con accanto il riassunto. L'ordine dell'elenco è quello della rotazione.

**Progetti.** Una scheda per progetto con titolo, stato, responsabile, testo dell'ultimo stato e sua data. In fondo alla scheda: quante attività sono scadute e quante in scadenza, con le prime due per data. Il testo dello stato è limitato a 1500 caratteri; immagini e disegni non passano in bacheca.

**Calendario.** Attività con data e appuntamenti dei calendari collegati, da N giorni fa a M giorni avanti. Due viste:

- **Calendario a settimane:** da lunedì a domenica, con oggi evidenziato. I giorni fuori dall'intervallo restano vuoti. Se le voci sono molte le settimane si allungano e la pagina scorre.
- **Elenco giorno per giorno:** un gruppo per ogni giorno che contiene qualcosa.

**Attività.** Un elenco di attività scelte con i filtri, raggruppato per scadenza, elenco o assegnatario. Per scadenza vengono prima le scadute, tutte insieme e con i giorni di ritardo, poi un gruppo per giorno. Ogni riga mostra titolo, progetto o elenco, responsabili, ora e stella; lo stato compare se è diverso da «Da fare». Può comprendere anche attività senza scadenza. Raggruppando per assegnatario, un'attività con due persone compare sotto entrambe.

Le attività create da Claude compaiono solo se l'utente ha scelto di vederle nell'app.

**Attività scadute.** Hanno un'icona di avviso, un triangolo rosso, in tutte le pagine.

**Appuntamenti.** In Calendario e Attività si riconoscono dal bordo colorato. Quelli di più giorni compaiono in ogni giorno. Spariscono dal monitor 4 ore dopo la fine, anche se l'app è chiusa. Nelle pagine Progetti non compaiono.

### Colori degli elenchi (dalla 3.35.0)

Il colore è quello dato all'elenco in Attività, dal menu ⋮.

- In Calendario e Attività riempie la voce. Gli appuntamenti hanno una tinta più leggera e il bordo dello stesso colore. Una scaduta ha in più il bordo rosso.
- Gli elenchi senza colore seguono la scadenza: rosso per le scadute, arancione per oggi e domani.
- In ogni pagina di questi due tipi si può scegliere di usare solo i colori della scadenza.

### Pagine nate prima della 3.36.0

Fino alla 3.35.0 «Progetti» e «Attività in scadenza» erano due pagine fisse, con i filtri nella bacheca. Si convertono da sole in una pagina Progetti e in una pagina Attività («Scadute, più i prossimi giorni»), con gli stessi filtri, secondi e giorni. PIN e monitor collegati non cambiano. Se qualche elenco era escluso, nella pagina restano spuntati gli altri: un elenco creato dopo va spuntato a mano.

## 6. Impostazioni

### Della bacheca

| Impostazione | Valori | Di base |
| --- | --- | --- |
| Nome, PIN, scadenza, monitor collegati | § 3 | |
| Pagine | Accese o spente (almeno una accesa), secondi, ordine con le frecce | Progetti e Attività in scadenza |
| Aggiornamento dei dati | 5–3600 secondi | 30 |
| Tema | Come il sito, scuro, chiaro | Come il sito |

### Di ogni pagina

In **Pagine e rotazione** i pulsanti Progetti, Attività e Calendario aggiungono una pagina, **Modifica** la apre, **Duplica** la copia, **Togli la pagina** la elimina. In cima alla pagina si legge quante voci mostra in quel momento.

| Impostazione | Tipo | Valori | Di base |
| --- | --- | --- | --- |
| Titolo | Tutti | Fino a 40 caratteri | Nome del tipo |
| Parole nel titolo | Tutti | Devono esserci tutte, in qualsiasi ordine; maiuscole e accenti non contano | Nessuna |
| Tag | Tutti | Nessuno, uno o più | Nessuno: si vede tutto |
| Stati delle attività | Tutti | Da fare, In corso, In attesa (almeno uno) | Tutti |
| Stato del progetto | Progetti | Uno o più, compreso «Vuoto» | Quelli visibili nell'app, esclusi i conclusi, archiviati o simili |
| Responsabile | Progetti | Nessuno, uno o più; anche «Senza responsabile» | Nessuno: si vede tutto |
| Altri campi a scelta | Progetti | Per ogni campo: nessuno, uno o più valori; anche «Vuoto» | Nessuno: si vede tutto |
| Attività nelle schede | Progetti | Scadute e prossimi 0–90 giorni; tag delle attività | 7 giorni, nessun tag |
| Solo con attività | Progetti | Solo i progetti con almeno un'attività scaduta o in scadenza | No |
| Vista | Calendario | A settimane, giorno per giorno | A settimane |
| Scadenza | Attività | Tutte; scadute più i prossimi giorni; in un intervallo; già scadute; senza scadenza | Tutte |
| Prossimi giorni | Attività con le scadute | 0–90 | 7 |
| Intervallo | Calendario; Attività con intervallo | Da 0–90 giorni fa a 0–180 avanti | 5 e 15 |
| Attività completate | Con un intervallo | Sì, no | No |
| Appuntamenti | Con un intervallo o con le scadute più i prossimi giorni | Sì, no | Sì nel Calendario, no in Attività |
| Colori | Calendario, Attività | Degli elenchi, secondo la scadenza | Degli elenchi |
| Raggruppa per | Attività | Scadenza, elenco, assegnatario | Scadenza |
| Elenchi, assegnatari | Calendario, Attività | Nessuno, uno o più; anche «Senza assegnatario» | Nessuno: si vede tutto |
| Progetto | Calendario, Attività | Tutti o uno | Tutti |
| Stella | Calendario, Attività | Solo quelle con la stella | No |

- Filtri diversi valgono insieme. Dentro lo stesso filtro basta una delle scelte.
- Gli appuntamenti rispettano solo i filtri per titolo, elenco e intervallo. Con un filtro per tag, assegnatario, progetto o stella non compaiono, perché non ne hanno.
- Una sotto-attività senza assegnatario prende quello della sua attività.
- Un'attività vale anche con i tag del suo progetto.
- «In corso» e «In attesa» arrivano dalle azioni di progetti e riunioni. Le altre attività aperte sono «Da fare».

## 7. Dati e sicurezza

### Principio

Il PIN **non apre lo spazio dell'utente**. Apre solo una copia dei dati mostrati in quella bacheca, preparata e cifrata nel browser del proprietario. Ogni bacheca ha una copia e una chiave proprie, quindi un monitor riceve solo i suoi dati.

### Cifratura

- La copia è cifrata con una chiave casuale K di 256 bit (AES-256-GCM).
- K è chiusa due volte: con una chiave ricavata dal PIN (PBKDF2-SHA-256, 600.000 iterazioni, poi HKDF) e con la chiave del sito, che dipende dai salt di `wp-config.php`.
- Il PIN non arriva mai al sito: arriva un valore ricavato dal PIN, di cui si conserva solo l'impronta con chiave.
- Il monitor tiene K come chiave non estraibile nel browser e riceve un gettone; il sito ne conserva l'impronta.
- PIN e chiavi delle bacheche stanno nelle impostazioni dell'utente, cifrate come il resto.

### QR code

- Il monitor crea una coppia di chiavi usa e getta (ECDH P-256). Il QR code contiene il codice e l'impronta della chiave pubblica, dopo il `#`: quella parte non viene inviata al sito nell'indirizzo.
- Il telefono verifica l'impronta, apre K con il PIN e la chiude per la chiave del monitor. Il sito fa solo da tramite e non vede né PIN né K.

### Tentativi

Ogni 5 PIN sbagliati la bacheca non accetta nuovi collegamenti: 15 minuti la prima volta, un'ora la seconda e la terza, poi sei ore. Il conteggio è per bacheca e un PIN giusto lo azzera. I monitor già collegati non ne risentono.

### Rischi accettati

- Chi ha **sia** il database **sia** `wp-config.php` può provare tutti i PIN e leggere la copia della bacheca, non il resto delle note.
- Chi apre l'indirizzo unico legge i nomi delle bacheche in elenco e può far scattare l'attesa sbagliando apposta il PIN.
- Come per tutto ZNoteKeeper, non c'è protezione da un amministratore che modifica il codice del plugin.

## 8. Limiti

- **I dati nuovi arrivano solo mentre ZNoteKeeper è aperto e sbloccato** su un dispositivo del proprietario, perché il sito non può leggere le note. Altrimenti restano gli ultimi dati; «oggi», «domani» e «scaduta» si ricalcolano comunque ogni giorno.
- La copia contiene 14 giorni in più di quelli mostrati, così la bacheca resta corretta anche se l'app non si apre per un po'.
- Le modifiche fatte dal widget Android o da Claude arrivano in bacheca alla prima apertura dell'app.
- Più monitor sullo stesso PC con l'indirizzo unico richiedono un profilo del browser per ogni schermo.
- Una pagina Calendario o Attività contiene al massimo 500 voci; quante ne restano fuori è scritto in alto sul monitor.
- Gli appuntamenti arrivano in bacheca dopo che l'app ha letto i calendari collegati, quindi sempre con l'app aperta.
- Mostrando gli appuntamenti, titolo e ora si leggono sul monitor.
- La copia cifrata può pesare fino a 2 MB. In attesa di collegamento ci possono essere 300 QR code su tutto il sito.
- La 3.32.0 cambia la tabella delle bacheche: tornare alla 3.31.0 con più bacheche richiede attenzione.

## 9. Riferimenti per lo sviluppo

| File | Contenuto |
| --- | --- |
| `includes/class-znk-board.php` | Tabelle, pagine pubbliche, API, tentativi, scadenze |
| `app/js/board.js` | Sezione Bacheche, scelta dei dati, invio delle copie |
| `app/js/boardkey.js` | PIN, chiavi e cifratura, collegamento con il QR code |
| `app/board/board-view.js`, `board.css` | Pagina del monitor |
| `app/board/board-link.js`, `link.css` | Pagina del telefono |

- **Tabelle** (con il prefisso del plugin): `boards`, `board_sessions` (monitor collegati), `board_pairs` (QR code in attesa).
- **API del proprietario** (`znk/v1/board…`, con l'app sbloccata): elenco, creazione e cambio PIN, eliminazione, `days`, `kick`, `name`, `data`.
- **API pubbliche** (`znk/v1/wall/…`, tutte POST): `open`, `data`, `list`, `pair/new`, `pair/poll`, `pair/info`, `pair/open`, `pair/done`.
- **Pagine:** configurazione in `cfg.views`, in ordine di rotazione (tipi `proj`, `list`, `cal`); `pageOf()` in `board.js` completa i valori mancanti, `projectsData()` e `tasksData()` preparano i dati, `VIEWS` di `board-view.js` li disegna. Gli appuntamenti arrivano da `app/js/calfeeds.js`.
- **Conversione:** `legacy()` in `board.js` porta la configurazione vecchia in `cfg.views`; si salva alla prima modifica. I campi vecchi restano, per i dispositivi non ancora aggiornati. `upgrade()` in `board-view.js` legge le copie dei dati fatte prima della 3.36.0.
- **Aggiungere un tipo di pagina:** una voce in `TYPES` di `board.js`, con i suoi valori in `pageOf()`, i dati in `pageData()` e i filtri in `paintPage()`, e una in `VIEWS` di `board-view.js`, con il disegno. Rotazione, scorrimento, ordine e secondi valgono da soli. Nella copia vanno messi solo i dati da mostrare.

## 10. Prove

- **Fatte in locale, con dati finti (3.32.0):** passaggio dalla 3.31.0 con una bacheca attiva, due bacheche con filtri diversi, collegamento con QR code, PIN sbagliato, QR code già usato, scadenza e nuovo giro, nome nascosto, PIN sul monitor, scollegamento di un solo monitor, eliminazione.
- **Fatte in locale, con dati finti (3.34.0):** più pagine dei due tipi nella stessa bacheca, ogni filtro da solo e insieme ad altri, duplicazione, intervallo di date, attività completate, sparizione degli appuntamenti con l'app chiusa, monitor full HD e tablet in verticale, sito scuro con dispositivo chiaro, impostazioni da telefono.
- **Fatte in locale, con dati finti (3.35.0):** sezione Bacheche su PC e telefono, creazione, duplicazione, eliminazione, tasto indietro, assenza di rete; colori degli elenchi sul monitor e contrasto del testo con le nove tinte, su sito chiaro e scuro.
- **Fatte in locale, con dati finti (3.36.0):** conversione di una bacheca vecchia con un elenco escluso, copia dei dati nel formato vecchio, filtri dei progetti (titolo, tag, responsabile, solo con attività), scadute più i prossimi giorni, icona di avviso, ordine, duplicazione, PC, telefono e monitor full HD.
- **Fatte su zaramella.com (3.32.0):** la pagina con il QR code si apre e la bacheca già esistente è nell'elenco.
- **Da fare:** giro completo con un telefono vero, tocco e colori su un iPad vero, calendari veri.

## 11. Versioni

| Versione | Novità | PR |
| --- | --- | --- |
| 3.29.0 | Prima bacheca: PIN, rotazione, due pagine, filtri, tema | #37 |
| 3.29.1 | Schermo intero dalla schermata Home | #39 |
| 3.31.0 | Tocco con Riprendi e Cambia, riquadri più grandi, colori | #40 |
| 3.32.0 | Più bacheche, indirizzo unico con QR code | #41 |
| 3.34.0 | Pagine Calendario e Attività, quante se ne vogliono, con titolo e filtri propri | #44 |
| 3.35.0 | Sezione Bacheche nel menu principale, colori degli elenchi | #45 |
| 3.36.0 | Tutte le pagine con filtri propri, anche Progetti; ordine; scadute più i prossimi giorni; icona di avviso | #46 |

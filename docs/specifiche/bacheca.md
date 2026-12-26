# Specifiche – Bacheca per monitor

Capitolo aggiornato alla versione **3.32.0** (24 dicembre 2026). Descrive come si comporta la bacheca oggi, compresi sicurezza, limiti e prove. Per la realizzazione e il riuso in altri progetti: [bacheca-riuso.md](bacheca-riuso.md).

## 1. Scopo

Una pagina da tenere aperta su uno o più monitor, che mostra a rotazione lo stato dei progetti e le attività in scadenza. Si apre con un PIN, senza utente e password. Le bacheche possono essere più di una, ciascuna con contenuti propri.

## 2. Requisiti

| # | Richiesta (24 dicembre 2026) | Da versione | Dove |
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

La 3.30.0 (indirizzo breve scelto dall'utente) non è mai stata installata: l'ha sostituita l'indirizzo unico con QR code.

## 3. Bacheche, PIN e collegamento dei monitor

### Bacheche

- Si gestiscono in **Impostazioni › Bacheche**. Ogni utente ne può avere 12.
- Ognuna ha nome (fino a 60 caratteri), PIN, scadenza, pagine, filtri, tempi e tema propri.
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
6. Quando il PIN scade o viene cambiato, il monitor torna da solo al QR code. Un PIN scaduto va prima rinnovato o cambiato in Impostazioni › Bacheche.

Il QR code vale 10 minuti, si rinnova da solo e serve per un solo collegamento. **Scrivi il PIN qui** permette di fare tutto dal monitor, senza telefono.

### Elenco e monitor collegati

- L'elenco mostra le bacheche di tutti gli utenti abilitati del sito, con il nome leggibile **prima** del PIN.
- Togliendo **Mostra nell'elenco del telefono** il nome sparisce dal sito e la bacheca si apre solo dal suo indirizzo diretto.
- Per ogni bacheca si vedono i monitor collegati e quando sono stati visti l'ultima volta; si scollegano uno alla volta o tutti insieme.

## 4. Comportamento sul monitor

### Rotazione

- Ogni pagina ha i suoi secondi, da 3 a 3600 (di base 20). Valgono per **una schermata**.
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

### Progetti

Una scheda per progetto con titolo, stato, responsabile, testo dell'ultimo stato e sua data. In fondo alla scheda: quante attività sono scadute e quante in scadenza, con le prime due per data. Il testo dello stato è limitato a 1500 caratteri; immagini e disegni non passano in bacheca.

### Attività in scadenza

Prima le scadute, tutte insieme e con i giorni di ritardo; poi un gruppo per giorno (Oggi, Domani, data). Ogni riga mostra titolo, progetto o elenco, responsabili, ora e stella; lo stato compare se è diverso da «Da fare».

Le attività completate non compaiono. Quelle create da Claude compaiono solo se l'utente ha scelto di vederle nell'app.

## 6. Impostazioni di ogni bacheca

| Impostazione | Valori | Di base |
| --- | --- | --- |
| Pagine | Progetti, Attività in scadenza (almeno una) | Entrambe |
| Secondi per pagina | 3–3600 | 20 |
| Giorni in anticipo (N) | 0–90, oltre alle scadute | 7 |
| Aggiornamento dei dati | 5–3600 secondi | 30 |
| Stati dei progetti | Uno o più, compreso «Senza stato» | Quelli visibili nell'app, esclusi i conclusi, archiviati o simili |
| Stati delle attività | Da fare, In corso, In attesa (almeno uno) | Tutti |
| Tag dei progetti e tag delle attività | Nessuno, uno o più | Nessuno: si vede tutto |
| Elenchi | Quali elenchi entrano in «Attività in scadenza» | Tutti |
| Tema | Come il sito, scuro, chiaro | Come il sito |

- Con più tag scelti ne basta uno. Un'attività vale anche con i tag del suo progetto.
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
- La copia cifrata può pesare fino a 2 MB. In attesa di collegamento ci possono essere 300 QR code su tutto il sito.
- La 3.32.0 cambia la tabella delle bacheche: tornare alla 3.31.0 con più bacheche richiede attenzione.

## 9. Riferimenti per lo sviluppo

| File | Contenuto |
| --- | --- |
| `includes/class-znk-board.php` | Tabelle, pagine pubbliche, API, tentativi, scadenze |
| `app/js/board.js` | Impostazioni, scelta dei dati, invio delle copie |
| `app/js/boardkey.js` | PIN, chiavi e cifratura, collegamento con il QR code |
| `app/board/board-view.js`, `board.css` | Pagina del monitor |
| `app/board/board-link.js`, `link.css` | Pagina del telefono |

- **Tabelle** (con il prefisso del plugin): `boards`, `board_sessions` (monitor collegati), `board_pairs` (QR code in attesa).
- **API del proprietario** (`znk/v1/board…`, con l'app sbloccata): elenco, creazione e cambio PIN, eliminazione, `days`, `kick`, `name`, `data`.
- **API pubbliche** (`znk/v1/wall/…`, tutte POST): `open`, `data`, `list`, `pair/new`, `pair/poll`, `pair/info`, `pair/open`, `pair/done`.
- **Aggiungere una pagina:** una voce in `PAGES` di `board.js`, con i dati che servono, e una in `VIEWS` di `board-view.js`, con il disegno. Rotazione, scorrimento e impostazioni valgono da sole. Nella copia vanno messi solo i dati da mostrare.

## 10. Prove

- **Fatte in locale, con dati finti (3.32.0):** passaggio dalla 3.31.0 con una bacheca attiva, due bacheche con filtri diversi, collegamento con QR code, PIN sbagliato, QR code già usato, scadenza e nuovo giro, nome nascosto, PIN sul monitor, scollegamento di un solo monitor, eliminazione.
- **Fatte su zaramella.com:** la pagina con il QR code si apre e la bacheca già esistente è nell'elenco.
- **Da fare:** giro completo con un telefono vero, tocco e colori su un iPad vero.

## 11. Versioni

| Versione | Novità | PR |
| --- | --- | --- |
| 3.29.0 | Prima bacheca: PIN, rotazione, due pagine, filtri, tema | #37 |
| 3.29.1 | Schermo intero dalla schermata Home | #39 |
| 3.31.0 | Tocco con Riprendi e Cambia, riquadri più grandi, colori | #40 |
| 3.32.0 | Più bacheche, indirizzo unico con QR code | #41 |

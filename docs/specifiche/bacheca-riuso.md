# Bacheca per monitor – com'è realizzata e come riusarla

Guida per portare la bacheca di ZNoteKeeper in un altro progetto, scritta sul codice della **3.32.0** (24 dicembre 2026); formato delle pagine aggiornato alla **3.36.0** (26 dicembre 2026). I numeri di riga dei file sono quelli della 3.32.0. Il comportamento visto dall'utente è in [bacheca.md](bacheca.md).

Codice: `github.com/natalezaramella-rgb/ZNoteKeeper`, cartella `znotekeeper/`. Circa 2000 righe in 7 file, più la libreria dei QR code, senza passaggi di compilazione: PHP e moduli JavaScript.

## 1. Lo schema in breve

```
App del proprietario            Sito                         Monitor
(aperta e autorizzata)          (non legge i dati)           (nessun account)

sceglie i dati da mostrare
li cifra con la chiave K  ───►  conserva la copia cifrata ──► la scarica ogni N secondi
                                                             la apre con K
                                                             disegna le pagine a rotazione

Telefono: inquadra il QR del monitor, scrive il PIN, apre K e la passa al monitor chiusa per lui
```

Le parti sono quattro e quasi indipendenti:

1. **Copia dei dati**: un JSON con le sole cose da mostrare, preparato da chi può leggerle.
2. **Accesso**: PIN con scadenza, tentativi limitati, gettone per ogni monitor.
3. **Collegamento con QR code**: il monitor si collega senza tastiera.
4. **Visualizzazione**: pagine a rotazione, scorrimento, tocco, tema.

## 2. Prima scelta: serve la cifratura nel browser?

Dipende da chi può leggere i dati nel nuovo progetto.

| Caso | Che cosa fare |
| --- | --- |
| Il server **non** può leggere i dati, come in ZNoteKeeper | Riusare tutto com'è. La copia si aggiorna solo quando un'app autorizzata è aperta |
| Il server **può** leggere i dati, come in un gestionale normale | Preparare la copia sul server a ogni richiesta del monitor. K e la sua cifratura si possono togliere; restano PIN, gettoni, QR code e visualizzazione |

Il secondo caso è più semplice e toglie il limite più fastidioso: i dati sono sempre aggiornati, anche con l'app chiusa. In quel caso il QR code serve solo a consegnare il gettone al monitor, e bastano il codice, il segreto del monitor e il controllo del PIN.

## 3. Che cosa si riusa

| File (righe) | Riuso | Da cambiare |
| --- | --- | --- |
| `app/js/boardkey.js` (97) | Quasi intero | Importa solo `rand`, `b64`, `unb64` da `crypto.js`. Cambiare i prefissi `znk-board…` |
| `app/board/board-view.js` (471) | Quasi intero | `VIEWS`, `projCard`, `itemRow`, `groups`, `weeksHTML` sono i contenuti di ZNoteKeeper. QR code, PIN, rotazione, tocco e tema sono generici |
| `app/board/board.css` (134) | Struttura e misure | Colori: usa le variabili CSS di `app.css` |
| `app/board/board-link.js` (85), `link.css` (17) | Interi | Testi |
| `includes/class-znk-board.php` (796) | Logica intera | Fuori da WordPress vanno riscritti rotte, database e pagina HTML |
| `app/js/board.js` (389) | Schema della finestra impostazioni e dell'invio | `projectsData`, `dueData` e i filtri leggono progetti e attività di ZNoteKeeper |
| `app/vendor/qrcode.js` | Intero | Niente: licenza MIT |

### Dipendenze da ZNoteKeeper da sostituire

| Usato da | Che cosa | Che cosa fa |
| --- | --- | --- |
| PHP | `ZNK_Secret` | Chiave del sito, AES-256-GCM, gettoni casuali, impronte |
| PHP | `ZNK_DB::t()`, `ZNK_DB::now()` | Nome delle tabelle, ora in UTC |
| PHP | `ZNK_Auth::session_from_request()` | Riconosce il proprietario |
| PHP | `ZNK_Users::is_enabled()` | L'utente è ancora abilitato? |
| PHP | `ZNK_Style`, `ZNK_App` | Colori del sito, indirizzi |
| PHP | Azione giornaliera `znk_daily` | Cancella copie e QR code scaduti |
| Monitor | `icons.js`, `ui.js`, `md.js` | Icone, date, Markdown |
| Impostazioni | `store.js`, `api.js`, `projects.js`, `meet.js`, `tags.js` | Dati e chiamate dell'app |

## 4. Dati

### Tabelle

**`boards`**, una riga per bacheca

| Campo | Contenuto |
| --- | --- |
| `bid` | Codice casuale di 8 caratteri (senza i, l, o, 0, 1) |
| `user_id`, `name` | Proprietario; nome in chiaro, vuoto se non è in elenco |
| `pin_auth` | Impronta HMAC del valore ricavato dal PIN |
| `kwrap` | K chiusa con il PIN, richiusa con la chiave del sito |
| `khash` | Impronta di K: riconosce un'app rimasta a un PIN vecchio |
| `days`, `exp_at` | Durata e scadenza |
| `fails`, `lock_until` | Tentativi sbagliati e attesa |
| `data`, `h`, `ver`, `checked_at` | Copia cifrata, sua impronta, numero di versione, ultima conferma dell'app |

**`board_sessions`**, una riga per monitor collegato: impronta del gettone, `bid`, nome del monitor, ultima volta visto.

**`board_pairs`**, una riga per QR code in attesa: codice, impronta del segreto del monitor, chiave pubblica, bacheca scelta, impronta del permesso dato al telefono, chiave chiusa per il monitor, scadenza.

### La copia

```json
{
  "v": 2,
  "every": 30,
  "theme": "auto",
  "pages": [
    { "id": "proj", "key": "codice della pagina", "title": "Progetti", "sec": 20, "data": { "days": 7, "busy": false, "items": [ { "t": "Titolo", "ow": "Responsabile", "st": "In corso", "md": "Testo dello stato", "due": [] } ] } },
    { "id": "list", "key": "altro codice", "title": "Attività in scadenza", "sec": 20, "data": { "group": "due", "color": "list", "due": "soon", "days": 7, "items": [ { "t": "Titolo", "d": "2026-12-24", "h": "09:30", "r": ["Nome"] } ] } }
  ]
}
```

- Contiene anche i tempi e il tema, quindi una modifica alle impostazioni arriva al monitor insieme ai dati.
- Le date restano date. «Oggi» e «scaduta» li calcola il monitor, che così è corretto anche il giorno dopo.
- Contiene 14 giorni in più di quelli mostrati, per restare corretta se non arrivano aggiornamenti.

## 5. API

Tutte in `znk/v1`. Quelle del monitor e del telefono sono pubbliche e in POST.

| Rotta | Chi la chiama | Che cosa fa |
| --- | --- | --- |
| `board` GET / POST / DELETE | Proprietario | Elenco, creazione o cambio PIN, eliminazione |
| `board/days`, `name`, `kick` | Proprietario | Rinnovo, nome in elenco, scollegamento |
| `board/data` | Proprietario | Manda la copia |
| `wall/open` | Monitor | Bacheca e PIN trasformato: riceve gettone e K chiusa |
| `wall/data` | Monitor | Con il gettone: copia se è cambiata, altrimenti solo la conferma |
| `wall/list` | Monitor | Nomi delle bacheche in elenco |
| `wall/pair/new`, `pair/poll` | Monitor | Chiede il QR code, poi chiede se il telefono ha finito |
| `wall/pair/info`, `pair/open`, `pair/done` | Telefono | Chiave del monitor ed elenco; controllo del PIN; consegna di K |

Il monitor manda la versione che ha già (`ver`): se è uguale, il sito risponde senza dati. Ogni risposta porta anche la versione del plugin; se è cambiata, il monitor ricarica la pagina una volta sola.

## 6. Accesso e cifratura

### Dal PIN alle chiavi

```
PIN ─ PBKDF2-SHA-256 (600.000, sale = bid) ─ HKDF ─┬─► auth: va al sito, che ne tiene l'HMAC
                                                   └─► wrap: resta nel browser e apre K
```

- Sito e database non vedono mai il PIN.
- `kwrap` è chiusa anche con una chiave che dipende da `wp-config.php`: chi ruba solo il database non può provare i PIN.
- Ogni cifratura è legata al suo uso e alla sua bacheca (dati aggiuntivi di AES-GCM), quindi una copia non si può spostare su un'altra bacheca.
- Cambiare PIN crea una K nuova.

### QR code, passo per passo

1. Il monitor crea una coppia ECDH P-256 con chiave privata non estraibile e manda al sito quella pubblica.
2. Il sito risponde con un codice, valido 10 minuti, e un segreto che resta al monitor.
3. Il QR code contiene l'indirizzo `…/collega#<codice>.<impronta della chiave pubblica>`. La parte dopo `#` non viene inviata al sito nell'indirizzo.
4. Il telefono chiede al sito la chiave pubblica e ne controlla l'impronta. Se il sito la scambiasse, se ne accorgerebbe.
5. Monitor e telefono mostrano gli stessi 4 caratteri: servono a chi guarda, per non collegare il monitor di qualcun altro.
6. Il PIN giusto dà al telefono K chiusa e un permesso monouso. Il telefono apre K, la chiude per il monitor (ECDH, HKDF, AES-GCM) e la consegna.
7. Il monitor, che chiede ogni 2,5 secondi (8 dopo dieci minuti), la ritira una volta sola insieme al gettone.

### Regole da non perdere

- **Contare il tentativo prima di controllare il PIN**, con un solo `UPDATE`: altrimenti richieste in parallelo aggirano il limite.
- **Conservare solo impronte** di gettoni e segreti.
- **PIN deboli rifiutati** e attese crescenti: 8 cifre sono poche.
- **K non estraibile** sul monitor (`CryptoKey` in IndexedDB).
- **Pagina pubblica blindata**: Content-Security-Policy senza script esterni, `no-referrer`, `noindex`, vietata negli iframe.
- **Alla scadenza** si cancellano copia e gettoni, non solo l'accesso.
- **Tetto ai QR code in attesa**, perché chiunque può chiederne.

## 7. Visualizzazione

- **Misure:** tutto in `rem` legati alla finestra, quindi lo stesso disegno si adatta a monitor 16:9, tablet e verticale.
- **Durata:** `durata = secondi × (1 + parte nascosta / altezza schermo)`. La pagina sta ferma metà dei secondi all'inizio e metà alla fine; nel mezzo scorre.
- **Ferma e riprendi:** tocco, rotella o spazio fermano. Riprendi calcola il tempo dalla posizione raggiunta, così riparte da lì. Dopo 5 minuti senza tocchi riparte da sola.
- **Dati nuovi:** la pagina si ridisegna solo se il contenuto cambia e mantiene la posizione.
- **Dimensione:** `size()` prova misure via via più piccole finché le righe stanno nello schermo.
- **Memoria del monitor:** una per l'indirizzo unico e una per ogni indirizzo diretto, così più finestre non si disturbano.

### Aggiungere una pagina

Dalla 3.36.0 si aggiunge un **tipo** di pagina: l'utente ne mette poi quante ne vuole.

In `board.js`, voce in `TYPES`, i suoi valori in `pageOf()`, i dati in `pageData()` e i filtri in `paintPage()`:

```js
orders: { label: 'Ordini', hint: 'Ordini da evadere.', sec: 20 }
```

In `board-view.js`, voce in `VIEWS`:

```js
orders: {
  title: 'Ordini',
  note: d => `${d.items.length} ordini`,
  html: d => d.items.map(o => `<div class="wrow">${esc(o.t)}</div>`).join(''),
}
```

Ogni testo va passato da `esc()`, o da `mdInline()` e `mdToHtml()` che ripuliscono l'HTML. Rotazione, scorrimento, secondi, ordine e casella nelle impostazioni funzionano da soli.

## 8. Trappole incontrate

| Trappola | Soluzione |
| --- | --- |
| Sito scuro e iPad in modalità chiara: testo chiaro su riquadri chiari | Ricavare anche i colori dei riquadri e degli stati dalla tavolozza del sito; provare tutte le combinazioni |
| iPad non apre a schermo intero dalla Home | Servono i meta `apple-mobile-web-app-*` e il manifest; un'icona creata prima va rifatta |
| L'icona sulla Home di iOS ha una memoria separata da Safari | Il monitor va collegato di nuovo dall'icona |
| Dopo un aggiornamento il monitor usa moduli vecchi dalla cache | Import map con la versione nell'indirizzo di ogni modulo, ammessa nella CSP con la sua impronta |
| Più schermi sullo stesso PC mostrano la stessa bacheca | Un profilo del browser per ogni schermo |
| Una bacheca con più viste sembra più semplice | Ogni monitor riceverebbe i dati di tutte: meglio copie, chiavi e PIN separati |
| Indirizzo facile da ricordare | Chiunque può sbagliare il PIN apposta e bloccare i nuovi collegamenti; i monitor già collegati devono restare fuori dal blocco |
| `crypto.subtle` manca | Funziona solo con https (o su localhost) |
| I moduli condivisi vogliono altro | `md.js` richiede gli script turndown; le icone richiedono `installSprite()` |
| Prove con WordPress su SQLite | Lo sblocco dell'app fallisce: usare MariaDB, e copiare il plugin invece di collegarlo con un link simbolico |

## 9. Ordine consigliato per un nuovo progetto

1. Decidere chi può leggere i dati (§ 2).
2. Fare la visualizzazione con dati finti: `board-view.js` e `board.css`, partendo da `start()` in poi.
3. Aggiungere PIN, tentativi, scadenza e gettoni.
4. Aggiungere la copia dei dati e le impostazioni.
5. Aggiungere il QR code.
6. Provare: PIN sbagliato fino all'attesa, scadenza e rinnovo, QR code usato due volte, rete assente, sito scuro con dispositivo chiaro, tablet e telefono veri.

Il giro con un telefono vero e un iPad vero non è ancora stato confermato nemmeno in ZNoteKeeper.

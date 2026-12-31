=== ZNoteKeeper ===
Requires at least: 6.2
Requires PHP: 7.4
Stable tag: 3.41.0
License: GPLv2 or later

Diario (gruppi › sezioni › pagine) e attività in stile Google Tasks, cifrati nel browser, usabili come app (PWA) su telefono e PC.

== Installazione ==

1. Plugin › Aggiungi nuovo › Carica plugin: carica znotekeeper.zip e attiva.
2. Utenti › ZNoteKeeper: abilita gli utenti che possono usarlo. Ricevono un'email con il link.
3. L'utente apre /znotekeeper/ (o la voce "ZNoteKeeper" nella barra in alto), sceglie la password delle note
   e salva il codice di recupero. La password non lascia mai il dispositivo.
4. Su telefono: menu del browser › "Aggiungi a schermata Home" / "Installa app". Su PC: icona "Installa" nella barra dell'indirizzo.

Serve HTTPS (la cifratura del browser, il service worker e le notifiche funzionano solo su HTTPS).

== Cifratura ==

* Tutti i contenuti (titoli, testi, disegni, immagini, email importate) sono cifrati nel browser con AES-256-GCM prima di arrivare al sito.
  In chiaro restano solo: tipo di elemento, struttura (cartella padre, ordine), date di scadenza/promemoria, stato completato, dimensioni.
* Chiave principale casuale, protetta da: password delle note (PBKDF2 600.000 iterazioni), codice di recupero di 24 caratteri
  e, se attivo, il recupero via email.
* Il recupero via email è legato all'indirizzo e alla password di WordPress: se cambiano, smette di funzionare e va riattivato.
  Dopo la conferma del link c'è un'attesa di sicurezza di 24 ore, con avviso via email e possibilità di annullare.
* Sblocco con impronta/volto: WebAuthn con estensione PRF. Funziona su Android (Chrome) e su iPhone/iPad con iOS 18 o successivi
  (Safari o app installata), su PC con Windows Hello o Touch ID dove il browser lo supporta.

== Verifica in due passaggi ==

Facoltativa, la attiva ogni utente da Impostazioni › Sicurezza. Usa un'app di autenticazione (TOTP a 6 cifre: Google Authenticator, Microsoft Authenticator, Aegis, 1Password…).

* Il sito consegna la cassaforte e apre la sessione solo dopo password delle note (o PIN, impronta, «Ricordami») più il codice.
* Ogni dispositivo può restare fidato per 1, 7 o 30 giorni, oppure si può chiedere il codice a ogni sblocco.
* 10 codici di riserva monouso. Chi perde telefono e codici rientra con il codice di recupero di 24 caratteri, che spegne la verifica.
* Il segreto TOTP è cifrato con la chiave del sito; i codici di riserva sono conservati come impronte. I tentativi sono limitati come per la password.
* Limiti: senza rete le note già scaricate si aprono in sola lettura con la sola password; non protegge da chi amministra il sito.

== Widget Android delle attività ==

App Android leggera (ZNoteKeeper Widget, app/widget/znotekeeper-widget.apk) con un widget per la schermata Home:
mostra un elenco di attività, le spunta (anche le ricorrenti, creando la successiva) e ne aggiunge di nuove
(titolo, dettagli, data, ora, stella). Toccando un'attività si apre direttamente in ZNoteKeeper (/znotekeeper/?task=id).

* Si scarica e si collega da Impostazioni › App sul telefono e sul PC › Widget Android (password delle note richiesta).
* La chiave dello spazio arriva al telefono chiusa con una chiave di passaggio che sta solo nel link di collegamento;
  il sito la consegna una volta sola entro 15 minuti. Sul telefono resta cifrata con una chiave del Keystore di Android.
* Il collegamento del widget legge solo elenchi e attività e scrive solo spunte e attività nuove: non vede pagine,
  segreti né impostazioni e non può usare le altre funzioni dell'API. Si scollega da Impostazioni › Sicurezza › Dispositivi collegati.
* Sorgenti in android-widget/ del repository: si compila con Gradle (gradlew assembleRelease, serve Google Maven per Android Auto). L'APK va firmato sempre con la stessa chiave.

== Galaxy Watch e altri orologi Wear OS (3.38.0) ==

App per l'orologio (sorgenti in android-watch/, Wear OS 3 o successivo) con le stesse funzioni del widget Android: mostra un
elenco di attività con le sotto-attività, le spunta (anche le ricorrenti) e ne aggiunge di nuove a voce o da tastiera, con
dettagli, data, ora e stella. Toccando un'attività se ne leggono i dettagli e la si può aprire sul telefono. La ghiera fa
scorrere gli elenchi e sceglie data e ora. Accanto al quadrante si può mettere un riquadro con le prime tre attività, da
spuntare lì, e «+».

* L'orologio parla da solo con il sito (Wi-Fi, rete mobile o tramite il telefono): l'app del telefono non serve.
* Si collega con un QR code mostrato dall'orologio: si inquadra con il telefono, si controlla che le quattro cifre siano
  uguali e si conferma con la password delle note. L'orologio sceglie il proprio token e nel QR code ne mette solo l'impronta;
  la chiave di passaggio sta dopo il «#» dell'indirizzo, che il browser non manda al sito. Il codice vale 10 minuti.
* Il collegamento ha gli stessi permessi del widget (elenchi e attività) e si scollega dallo stesso posto.
* L'APK va firmato con la stessa chiave dell'app Android e si installa con adb (debug wireless).

== Email → nota ==

Ogni utente ha un indirizzo personale del tipo  casella+codice@tuodominio.it.
Si inoltra lì un'email: oggetto → titolo, corpo → testo, immagini e PDF fino a 5 MB → allegati cifrati.
Il sito cifra subito il messaggio con la chiave pubblica dell'utente e lo cancella: solo l'app può leggerlo.
Sono accettati solo i mittenti che l'utente ha aggiunto in Impostazioni.

Configurazione in Utenti › ZNoteKeeper › Email → nota. Due modi:

1) IMAP (il più semplice)
   * Crea una casella dedicata, es. note@tuodominio.it, che accetti il "plus addressing" (note+qualcosa@ arriva in note@).
     Gmail, Google Workspace, Microsoft 365, Fastmail lo supportano; su cPanel/Plesk di solito sì
     (in alternativa crea un "catch-all"/inoltro per note-*).
   * Inserisci server IMAP (es. imap.tuodominio.it), porta 993, SSL, utente e password della casella, cartella INBOX.
   * Il sito controlla la casella ogni 5 minuti e cancella i messaggi dopo averli importati.
   * WP-Cron parte solo quando qualcuno visita il sito: per avere controlli regolari aggiungi un cron di sistema
     (pannello dell'hosting), es. ogni 5 minuti:
       wget -q -O - https://tuodominio.it/wp-cron.php?doing_wp_cron >/dev/null 2>&1
     e, facoltativo, in wp-config.php:  define('DISABLE_WP_CRON', true);
   * Gmail: serve una "password per le app" (account con verifica in due passaggi).

2) Webhook (immediato)
   * Un servizio di posta in arrivo inoltra il messaggio grezzo (MIME) con una POST all'URL mostrato nella pagina,
     che contiene la chiave segreta (?key=...).
   * Esempi: Cloudflare Email Routing + Email Worker (fetch POST di message.raw), Mailgun Routes ("store and notify" o
     forward con campo body-mime), SendGrid Inbound Parse (opzione "raw").
   * Campi accettati: corpo grezzo della richiesta oppure campi raw / email / body-mime / mime; destinatario in to / recipient.

Controllo SPF/DKIM: se attivo (consigliato), si accettano solo email con esito "pass" nell'intestazione
Authentication-Results aggiunta dal server di posta.

== Accessi clienti ==

Nella sezione «Accessi» dell'app si registrano gli accessi da dare ai clienti (cliente, email, software, indirizzo, nome utente, password iniziale), cifrati come le note.
«Invia accessi» manda al cliente un'email (modello modificabile, con segnaposto {cliente} {software} {indirizzo} {utente} {link} {scadenza} {ore} {mittente}) con indirizzo, nome utente e un link monouso valido per le ore scelte.
Il link apre /znotekeeper/access/: la password si vede una sola volta, premendo «Mostra». Con «Invia nuovo link» si manda un nuovo link e il precedente smette di funzionare.
Sicurezza: il browser cifra i dati da mostrare con una chiave casuale (AES-256-GCM) che sta solo nella parte del link dopo «#», che i browser non mandano al sito. Il sito non salva la chiave: conserva l'impronta del token, il testo cifrato e la scadenza, e cancella il cifrato appena il cliente lo legge o il link scade. Aprire il link senza premere «Mostra» (come fanno i filtri antispam) non lo consuma.
L'email parte da WordPress (wp_mail) con il nome e l'indirizzo mittente scelti nel modello (l'indirizzo deve essere del dominio del sito); le risposte vanno all'email del tuo utente del sito. Massimo 30 invii all'ora per utente.

== Aspetto ==

L'app prende da sola colori e caratteri dal tema del sito: stili globali dei temi a blocchi (theme.json e modifiche fatte nell'Editor del sito), tavolozza del tema, Astra, GeneratePress, Kadence, OceanWP e lo sfondo del Personalizza. Da sfondo, testo e colore principale ricava la versione chiara e quella scura con contrasto leggibile. Anche la pagina dei dati di accesso per i clienti usa questi colori.

In Utenti › ZNoteKeeper › Aspetto l'amministratore vede cosa è stato trovato, può correggere ogni valore, scegliere l'icona del sito come logo, tornare ai colori originali di ZNoteKeeper e usare «Rileva dalla home page» per i temi costruiti con page builder. I caratteri si usano solo se i loro file stanno sul sito stesso: l'app non carica risorse esterne. Se il tema usa Google Fonts, il pulsante «Ospita i caratteri sul sito» li scarica una volta in wp-content/uploads/znotekeeper-fonts/ e l'app li usa da lì, senza contattare Google.

== Google Tasks ==

Sincronizzazione nei due sensi di elenchi e attività con Google Tasks (titolo, note, completata, data, sotto-attività, ordine, spostamenti tra elenchi, eliminazioni).

* Configurazione (amministratore): Utenti › ZNoteKeeper › Google Tasks. Serve un client OAuth «Applicazione web» di Google Cloud con l'API Google Tasks attiva e, come URI di reindirizzamento, l'indirizzo mostrato in quella pagina.
* Ogni utente collega il proprio account da Impostazioni › Google Tasks e può escludere singoli elenchi.
* La sincronizzazione avviene nel browser mentre l'app è aperta e sbloccata (ogni 3 minuti e dopo ogni modifica): il sito non vede le attività. Il token di rinnovo di Google è conservato cifrato tra i dati dell'utente; il sito lo inoltra a Google solo per rinnovare l'accesso, senza salvarlo.
* Su Google gli elenchi sincronizzati sono in chiaro. Tag, stella, colori, ora, ripetizioni, allegati e disegni restano solo in ZNoteKeeper.
* Conflitti: vince la modifica più recente; se le note cambiano da entrambe le parti si tengono tutti e due i testi. Ciò che viene eliminato da una parte va nel cestino dell'altra (o viene eliminato su Google), a meno che nel frattempo sia stato modificato: allora la modifica vince.

== Calendari nelle Attività ==

Dalla 3.33.0. Attività › Calendari collegati (o Impostazioni › Calendari). Nessuna applicazione da registrare presso Google o Microsoft.

* Lettura: per ogni calendario si incolla il link iCal di sola lettura e si sceglie l'elenco in cui mostrarne gli appuntamenti e quanto avanti guardare. Google: Impostazioni › calendario › Integra calendario › Indirizzo segreto in formato iCal. Outlook sul web: Impostazioni › Calendario › Calendari condivisi › Pubblica un calendario, link ICS. Se la voce manca, l'ha spenta l'amministratore dell'account.
* Gli appuntamenti non diventano attività e non si salvano: l'app li rilegge ogni 10 minuti mentre è aperta. Spariscono 4 ore dopo la fine. Senza rete non si vedono; nelle bacheche compaiono solo nelle pagine aggiunte che li prevedono (dalla 3.34.0), e non compaiono nel widget Android e nel connettore Claude.
* Il sito scarica il file per conto del browser (solo da calendar.google.com e dagli indirizzi di Outlook) e non salva né link né contenuto. I link stanno cifrati tra i dati dell'utente (elemento «calfeeds»).
* Scrittura: indicando la casella email del calendario, «Nuovo appuntamento» manda un invito iCalendar a quella casella. Modifica e annullamento valgono solo per gli appuntamenti creati qui. L'invito finisce nel calendario principale della casella; in Gmail, a seconda di «Aggiungi inviti al mio calendario», può servire accettarlo o avere il mittente tra i contatti. L'email non è cifrata.
* Calendario predefinito (menu ⋮ dell'elenco): le attività con data futura dell'elenco vanno sul calendario, titolo e data soltanto. Senza ora = tutto il giorno, con l'ora = un'ora. Data, ora e titolo cambiati qui mandano un aggiornamento; attività eliminata, spostata di elenco o senza più data = evento annullato; completata = evento lasciato com'è. Se l'evento viene spostato sul calendario cambia la data dell'attività; se viene tolto, l'attività resta. Gli inviti partono circa un minuto dopo la modifica, con l'app aperta; al massimo 60 all'ora.
* Il formato iCal lo legge ical.js 2.2.1 (Mozilla Public License 2.0, https://github.com/kewisch/ical.js), in app/vendor/ical.min.js.

== Accesso con Google ==

Dalla 1.17.0.

Utenti › ZNoteKeeper › Accesso con Google: accendi «Accedi con Google» sulla pagina di accesso (usa il client della scheda Google Tasks e lo stesso URI di reindirizzamento, niente da aggiungere in Google Cloud).
Chi non ha un utente chiede l'accesso con il suo account Google: l'amministratore riceve un'email e approva o rifiuta. Solo all'approvazione viene creato l'utente WordPress (Sottoscrittore), abilitato a ZNoteKeeper, e la persona riceve l'invito.
Agli accessi successivi la persona è riconosciuta dall'identificativo Google, non dall'email. Gli amministratori non possono entrare con Google; un utente esistente con la stessa email viene collegato solo per Gmail o domini Google Workspace.
Dalla 1.21.0 l'app ha una sua pagina di accesso (/znotekeeper/login/) con nome utente o email e password del sito e «Accedi con Google»: chi apre /znotekeeper/ non passa più dalla pagina di accesso di WordPress. Chi ha la verifica in due passaggi di un altro plugin del sito (WP 2FA) viene mandato alla pagina di WordPress per completarla; la verifica di ZNoteKeeper resta allo sblocco, solo per chi l'ha attivata.
Google sostituisce solo l'accesso al sito: le note restano chiuse con la password scelta al primo sblocco (ed eventuale verifica in due passaggi).

== Notifiche ==

Le notifiche push dei promemoria sono senza contenuto ("Hai un'attività in scadenza"): il sito non conosce i titoli.
Su iPhone servono iOS 16.4+ e l'app installata nella schermata Home.

== Progetti ==

Sezione «Progetti» (dalla 1.16.0): ogni progetto ha titolo, descrizione, tag e un elenco di note e idee
(idea, nota o cosa da fare, con dettagli in Markdown). I campi aggiunti dal menu ⋮ («Nuovo campo…») valgono per tutti
i progetti e si usano nei filtri. Vista Elenco o Kanban con una colonna per ogni valore di Stato (o di un altro campo
a scelta); trascinando una scheda cambia lo stato. Progetti, note e definizione dei campi sono cifrati nel browser come
il resto dei dati.

Dalla 1.18.0: i campi si raggruppano su due livelli (rientro in «Gestisci campi», riquadri nel dettaglio; il tipo
«Gruppo» è un titolo senza valore). La tecnologia non è più un campo fisso: creando un campo di testo «Tecnologia» i
valori già scritti tornano lì. Gli stati (e le scelte di ogni campo a scelta) si aggiungono, rinominano, riordinano e
colorano da «Stato: aggiungi, colori, nascondi…»; l'occhio nasconde i progetti in uno stato in elenco e nel Kanban.

Dalla 1.19.0 ogni tag può avere un colore (tocca il tag nel dettaglio, oppure «Colori» accanto all'elenco dei tag):
vale in Progetti, Attività e Diario ed è salvato cifrato nelle impostazioni.

Dalla 1.20.0 anche i progetti e le loro note e idee hanno gli allegati (fino a 10 MB, cifrati nel browser),
come attività e pagine del Diario; su PC si possono trascinare i file sul dettaglio.

Versione 2.4.6: il tuo nome nell'app, nei report delle riunioni e nelle email è «Nome Cognome» del profilo WordPress (se compilati) invece del nome utente.

Versione 2.4.5: sul telefono (e col trackpad su PC) il gesto orizzontale fatto sopra una colonna del Kanban passa da una colonna all'altra; prima funzionava solo partendo dai bordi.

Versione 2.4.4: su PC i Kanban (Attività, Progetti, azioni del progetto) scorrono a destra e sinistra con la rotella, Maiusc+rotella, il trackpad, la barra sottile in basso o trascinando lo sfondo.

Versione 2.4.3: nel report email l'ordine è Dettagli, Appunti, Decisioni, Azioni.

Versione 2.4.2: il dettaglio del progetto si apre a finestra intera (pulsante in alto) per lavorare sul Kanban delle azioni; nella riunione ogni azione mostra il suo stato (Da fare, In corso, In attesa, Fatta) e lo si può cambiare anche da lì.

Versione 2.4.1: nel report email la tabella delle azioni è in fondo, dopo gli appunti.

Versione 2.4.0 (Riunioni e Progetti): più righe selezionate negli appunti (es. una riga e il suo elenco puntato) diventano UNA sola azione o decisione, con le righe successive come dettagli; il responsabile aggiunto a un'azione compare subito; nel report email gli appunti sono formattati (paragrafi, elenchi, titoli) e non c'è più l'elenco «Le tue azioni» in cima: le azioni e decisioni del destinatario sono evidenziate in giallo nelle tabelle; nel dettaglio del progetto le azioni delle riunioni collegate e quelle aggiunte nel progetto stanno in un Kanban per stato (Da fare, In corso, In attesa, Fatta) con gli estremi della riunione, più le decisioni delle riunioni; nell'elenco e nel Kanban dei progetti un pallino numerato indica le azioni ancora aperte.

Versione 2.3.1: scrivendo # in un testo (appunti, titoli, ricerche) compaiono i tag già usati in tutte le funzioni, filtrati mentre scrivi; frecce e Invio per inserirli.

Versione 2.3.0: tag comuni a tutte le funzioni. Gli #hashtag valgono anche in Riunioni (oggetto, appunti, decisioni, azioni) e nei Progetti (descrizione, note e idee); la ricerca con #tag trova pagine, attività, progetti e riunioni; la vista di un tag mostra tutto ciò che lo usa; suggerimenti e colori dei tag condivisi.

Versione 2.2.0 (Riunioni): rubrica delle persone con nome, email e azienda; nel campo partecipanti i suggerimenti dalla rubrica mentre scrivi (nome, azienda o email), «+» e «Nuova persona» aprono un piccolo form; tocco su un partecipante per modificarlo, segnarlo assente o toglierlo; pulsante rubrica nell'elenco delle riunioni.

Versione 2.1.1: menu a sinistra su PC più compatto (icone più piccole e vicine) e scorrevole con frecce quando non sta in altezza.

Versione 2.1.0 (Riunioni):
- nuova sezione «Riunioni» (Alt+9): oggetto, data e ora compilate in automatico, luogo, progetto, partecipanti
  (presenti/assenti), appunti in Markdown con disegni;
- pannelli richiudibili Decisioni e Azioni: il cursore su una riga degli appunti (o più righe selezionate) e
  «Decisione» / «Azione» (Alt+D / Alt+A) la COPIANO nel pannello; @nome e una data diventano responsabili e
  data obiettivo; uno o più responsabili, anche esterni alla riunione; la riga copiata resta segnata negli appunti;
- le azioni assegnate a «Io» vanno anche in Attività, lista «Riunioni» (si può spegnere); stato fatta/da fare condiviso;
- «Invia report»: a ogni persona con email (facoltativa, salvata cifrata nella rubrica) un'email con in cima le sue
  azioni, poi dettagli, decisioni, tutte le azioni e gli appunti; copia a sé; risposte all'organizzatore;
- verbale in Markdown, «Prossima riunione» con stessi partecipanti e azioni aperte; riunioni in Cerca e nel cestino.

Versione 2.0.0 («I miei secrets»):
- ricerca in tutti i secrets per titolo, nome utente, indirizzo e dominio, note, campi non nascosti, tag (#tag),
  cartella e nomi degli allegati; più parole devono esserci tutte; accenti e maiuscole non contano;
- tag colorati, barra dei tag sopra l'elenco (più tag insieme), «Gestisci tag» per colore, rinomina/unione e
  rimozione da tutte le voci; i colori stanno in un elemento personale protetto dalla password dei segreti;
- selezione multipla delle voci (anche dopo una ricerca o un filtro) per eliminarle o cambiarne i tag insieme;
  nel cestino per ripristinarle o eliminarle definitivamente;
- allegati nelle voci: ogni file ha una chiave AES-256 propria custodita solo dentro la voce cifrata, quindi chi
  vede la voce condivisa può aprirlo e il sito conserva solo byte cifrati (tabella znk_vblobs);
- immagini, allegati e disegni del Foglio segreto e dei Secrets clienti ricevono anche la cifratura della
  password dei segreti (quelli già presenti vengono richiusi al primo sblocco);
- estensione Chrome 2.0.0: la ricerca trova anche note e tag.

== Diario condiviso con un link ==

Dal menu ⋯ di un diario: «Condividi con un link…». Chi ha il link apre il diario su /znotekeeper/condiviso/ senza account.
* Due link: sola lettura e, se attivato, lettura e scrittura (spegnendolo il link di modifica smette subito di funzionare). «Cambia link» invalida quelli mandati; «Smetti di condividere» cancella la copia dal sito.
* L'app del proprietario ricopia il diario cifrato con una chiave casuale che sta solo nel frammento # del link: il sito conserva testo cifrato e le impronte dei gettoni.
* Le modifiche degli ospiti (testo, titoli, nuove pagine, sezioni e gruppi, immagini incollate) arrivano nel diario alla prima sincronizzazione dell'app del proprietario; ciò che eliminano finisce nel suo Cestino.

== Bacheca per monitor ==

Dalla 3.36.0 tutte le pagine sono dello stesso genere: se ne mettono quante si vuole (fino a 22), di tre tipi, ognuna con titolo, secondi e filtri propri, e si ordinano con le frecce. Nella bacheca restano solo nome, PIN, monitor, tema, aggiornamento ed elenco delle pagine.
* Progetti: filtri per titolo, stato, tag, responsabile e campi a scelta; nelle schede le attività scadute e dei prossimi N giorni, per stato e tag; a scelta solo i progetti che ne hanno.
* Attività: tra le scadenze c'è anche «Scadute, più i prossimi giorni».
* Le attività scadute hanno un'icona di avviso.
* Le bacheche di prima si convertono da sole: «Progetti» e «Attività in scadenza» diventano due pagine normali con gli stessi filtri. Se qualche elenco era escluso, un elenco creato dopo va spuntato a mano.

Dalla 3.35.0 le bacheche si gestiscono nella sezione «Bacheche» del menu principale (su telefono in Altro), non più in Impostazioni. Su telefono la barra in basso non lampeggia più quando si arriva in fondo a una pagina lunga.

Dalla 3.34.0 a ogni bacheca si aggiungono quante pagine si vuole di due tipi, ognuna con titolo, secondi e filtri propri: Bacheche › bacheca › Pagine e rotazione.
* Calendario: attività con data e appuntamenti dei calendari collegati, da N giorni fa a M giorni avanti (predefinito 5 e 15), a settimane o giorno per giorno.
* Attività: elenco raggruppato per scadenza, elenco o assegnatario; scadenza qualsiasi, in un intervallo di giorni, già passata o assente.
* Colori (dalla 3.35.0): attività e appuntamenti prendono il colore del loro elenco, quello scelto in Attività dal menu ⋮; le scadute hanno in più il bordo rosso. In alternativa i colori seguono la scadenza.
* Filtri di entrambe: parole nel titolo, elenchi, tag, assegnatari, progetto, stato, stella. Le completate si possono mostrare solo con un intervallo di date.
* Gli appuntamenti spariscono dal monitor 4 ore dopo la fine anche ad app chiusa. Non hanno tag, assegnatario, progetto né stella: con uno di questi filtri non compaiono. Al massimo 500 righe per pagina.

Dalla 3.32.0 le bacheche possono essere più di una (sezione Bacheche, fino a 12), ognuna con nome, PIN, scadenza, pagine, filtri, tempi e tema propri. «Duplica» copia le impostazioni.
* Tutti i monitor aprono lo stesso indirizzo, /znotekeeper/bacheca/, che mostra un QR code. Inquadrandolo con il telefono si controlla il codice di 4 caratteri, si sceglie la bacheca e si scrive il PIN: la bacheca parte sul monitor. Alla scadenza del PIN il monitor torna al QR code; il PIN va prima rinnovato in ZNoteKeeper. Da un touch si può anche scrivere il PIN sul monitor.
* Il PIN non arriva né al sito né al monitor: il telefono apre la chiave della bacheca e la chiude per la chiave usa e getta del monitor, la cui impronta è nel QR code. Il QR code vale 10 minuti e si rinnova da solo.
* I nomi delle bacheche in elenco si leggono prima del PIN, da chiunque apra l'indirizzo: togliendo «Mostra nell'elenco del telefono» il nome sparisce dal sito e la bacheca si apre solo con il suo indirizzo diretto. Chi vede l'elenco può anche far scattare l'attesa per i PIN sbagliati; i monitor già collegati non ne risentono.
* Più monitor sullo stesso PC con l'indirizzo unico: serve un profilo del browser per ogni schermo, perché le finestre dello stesso profilo condividono la bacheca.

Dalla 3.29.0: una pagina per un monitor full HD (/znotekeeper/bacheca/<codice>) che si apre con un PIN di 8 cifre, senza utente e password.
* Pagine a rotazione, ognuna con i suoi secondi: Progetti (responsabile, ultimo stato, attività in scadenza) e Attività in scadenza (scadute, di oggi e dei prossimi N giorni, raggruppate per giorno). I secondi valgono per una schermata: una pagina più lunga scorre da sola e dura in proporzione. Si scelgono gli stati dei progetti e delle attività, i tag e ogni quanti secondi il monitor aggiorna i dati. Sul monitor: frecce per cambiare pagina, spazio per fermare, F per lo schermo intero, T per il tema chiaro o scuro (solo su quel monitor; il tema predefinito è in Impostazioni).
* Dalla 3.31.0 un tocco (o la rotella) ferma la pagina e si scorre col dito; in basso a destra compaiono Riprendi, che riparte da lì, e Cambia, che passa alla pagina dopo restando ferma. Dopo 5 minuti senza tocchi riparte da sola.
* Dalla 3.31.0 schede e righe sono più grandi, e crescono ancora quando le attività sono poche. Con un sito scuro i colori restano leggibili anche su un dispositivo in modalità chiara.
* Su iPad e tablet: Condividi › Aggiungi alla schermata Home, e dall'icona si apre a schermo intero (dalla 3.29.1). L'icona chiede il PIN una volta anche se in Safari era già stato scritto.
* Il PIN scade dopo i giorni scelti (1-3650). Alla scadenza, al cambio del PIN o spegnendo la bacheca i monitor si scollegano.
* Il PIN non apre lo spazio dell'utente: apre solo una copia dei dati mostrati, cifrata nel browser del proprietario. La chiave della copia è chiusa con il PIN e con la chiave del sito (salt di wp-config.php). Dopo 5 PIN sbagliati si aspetta 15 minuti, poi un'ora, poi sei.
* Limite: chi ha sia il database sia wp-config.php può provare tutti i PIN e leggere la copia (non il resto delle note).
* La copia si aggiorna mentre l'app è aperta e sbloccata su un dispositivo del proprietario. Le modifiche fatte dal widget Android o da Claude arrivano alla prima apertura dell'app.

== Lead e campagne nel CRM (3.40.0) ==

CRM › Lead e campagne: campagne interne di ricerca, fatte a mano dagli agenti su una griglia stile foglio Excel. Nessun invio
di email. Un lead esiste una volta sola e può stare in più campagne.

* Il responsabile crea la campagna (titolo, descrizione, lancio, chiusura prevista facoltativa, agenti, colonne), importa uno o
  più file Excel, che restano archiviati (fino a 2 MB l'uno), oppure parte dai lead filtrati di una campagna precedente.
* Un agente scrive solo nelle righe libere o sue; scrivendo in una riga libera la prende in carico. La regola la applica il sito.
* Da analizzare → In analisi → Analizzato → Qualificato (Prospect nella rubrica dell'agente scelto). Gli scarti proposti dagli
  agenti si confermano tutti insieme in CRM › Scarti da confermare.
* Connettore Claude: permesso «Lead e campagne», spento finché non lo si attiva. Claude crea campagne, aggiunge lead, compila i
  campi con la fonte, legge dati e statistiche, propone scarti. Non qualifica e non elimina. Referenti, telefoni ed email
  restano esclusi se non si spunta la casella dedicata.

== Persone e aziende doppie ==

Dalla 3.25.0 ogni persona compare una volta sola: nomi scritti con maiuscole o accenti diversi («ludovica rossi» e «Ludovica Rossi») diventano da soli il nome della rubrica in riunioni, attività, azioni e progetti.

Dalla 3.25.1 su PC le barre dei pulsanti non si sovrappongono più: in Progetti Elenco/Kanban sono due icone accanto al titolo, nelle Riunioni le scritte di «Termina» e «Invia report» spariscono quando lo spazio è poco, e le barre di formattazione vanno a capo invece di nascondere i pulsanti.

Dalla 3.25.3, se il database del sito non accetta scritture (per esempio perché è pieno), l'app lo dice e si ferma, invece di sbloccarsi e ribloccarsi di continuo; il dispositivo resta ricordato.

Dalla 3.26.0 l'importazione da OneNote pesa meno: le immagini vengono ridotte, i disegni a mano semplificati, e il PDF originale delle pagine scritte a mano è facoltativo. Prima di iniziare mostra il peso stimato, durante l'importazione lo spazio già usato, e si può interrompere. Vanno bene anche i file .zip già esportati; riesportando con il nuovo script, i disegni che sono note scritte a mano vengono trascritti in testo dal riconoscimento di Windows (sul PC, senza internet) e quelli incerti restano disegni.
CRM › Contatti (e Aziende) mostra «possibili doppioni» quando ci sono persone con lo stesso nome anche a parole invertite o con la stessa email (aziende: stesso nome a parte S.r.l./S.p.A. o stessa P. IVA). «Controlla e unisci» le elenca: scegli il nome che resta e premi Unisci.
Dal menu ⋯ di un contatto o di un'azienda: «Unisci con…». Unendo, riunioni, attività, azioni dei progetti, responsabili dei progetti, appuntamenti, opportunità e collegamenti alle aziende passano alla scheda che resta; i dati mancanti si completano, quelli diversi finiscono nelle note e il doppione va nel Cestino.

== Disinstallazione ==

Eliminando il plugin dalla pagina Plugin si cancellano tabelle e impostazioni (tutti i dati degli utenti).

Versione 2.5.0: connettore per Claude. Da Impostazioni › Claude copi l'indirizzo del connettore e lo aggiungi in Claude
(Impostazioni › Connettori › Aggiungi connettore personalizzato): Claude può leggere e scrivere attività, progetti, riunioni e
pagine del Diario, nelle sezioni e con i permessi che scegli tu. I segreti restano sempre esclusi. Per rispondere a Claude il
sito custodisce la chiave delle note chiusa con il token di Claude e la apre solo durante le sue richieste; ogni collegamento
si revoca dalle Impostazioni e ogni richiesta finisce nel registro degli accessi (senza titoli né testi).

Versione 2.5.1: dopo un aggiornamento l'app si ricarica da sola appena la nuova versione è pronta (se è già sbloccata lo
propone), così le novità compaiono subito senza chiudere e riaprire.

Versione 2.6.0: nel Kanban delle azioni di un progetto le schede si trascinano tra le colonne e sopra/sotto nella stessa
colonna per dare la priorità, come nel Kanban dei progetti; l'ordine resta salvato (cifrato) ed è lo stesso che vede Claude.
Su PC si trascina la scheda con il mouse, sul telefono la maniglia in alto a destra.

Versione 3.0.0: CRM per agenti, prima parte. L'amministratore lo accende per singolo utente in Utenti › ZNoteKeeper › CRM,
dove imposta anche il superiore (organigramma) e chi gestisce il catalogo. Nel CRM: aziende e contatti cifrati, un contatto
può stare in più aziende con un ruolo per ognuna. La rubrica è unica: le persone delle Riunioni diventano contatti (la
vecchia rubrica resta come copia di sicurezza) e la ricerca trova anche aziende e contatti.

Versione 3.1.0: CRM › Importa. Aziende e contatti da Excel (.xlsx), CSV (anche con il punto e virgola), CSV di Google
Contatti e vCard (.vcf, anche dal telefono). Il file si legge sul dispositivo; colonne riconosciute da sole e modificabili,
riga delle intestazioni trovata da sola, un'azienda con più referenti e ruoli, niente doppioni (si completano i dati già
presenti senza sovrascriverli).

Versione 3.2.0: CRM › Catalogo. Prodotti, linee di prodotto e listini condivisi tra gli utenti del CRM e cifrati con una
chiave di gruppo che il sito non conosce (ogni utente ha una sua coppia di chiavi; chi ha già la chiave la consegna da sola
ai colleghi nuovi quando apre l'app). Modifica chi ha «gestione catalogo». Listini generali con prezzo e sconto massimo per
voce, listini cliente con prezzi dedicati (legati per codice cliente o P. IVA). Il responsabile assegna i listini ai suoi
agenti; ogni agente vede solo i suoi. Importazione dei prodotti da Excel o CSV.

Versione 3.3.0: CRM › Oggi, Agenda e Opportunità. Appuntamenti e visite (esito e prossimo passo), frequenza di visita per
azienda o per categoria (A 30, B 60, C 90 giorni), cruscotto con clienti da visitare, cose da riprendere e pipeline.
Opportunità per anno (tendina in alto; anno = data di chiusura, o data obiettivo se aperta), Kanban per fase con
trascinamento, data di vittoria o perdita impostata da sola al cambio di fase, motivo della perdita. Righe miste nella
stessa opportunità: prodotti del catalogo con il prezzo del listino (cliente o generale, sconto fino al massimo della voce,
prezzo non modificabile), progetti dalla sezione Progetti e righe libere; senza righe vale il valore stimato.

Versione 3.4.0: CRM › Giro. Per ogni giornata: appuntamenti a orario fisso più tappe libere (clienti scelti o suggeriti
tra quelli da visitare), partenza, ora, durata visita e ritorno. Con la chiave Google Maps (Utenti › ZNoteKeeper › CRM;
API Geocoding, Routes e Maps Static, limitata al sito) calcola posizioni (salvate cifrate nella scheda), tempi reali di
guida e l'ordine migliore rispettando gli orari fissi, con mappa. «Fissa le tappe in agenda» crea gli appuntamenti agli
orari stimati. Senza chiave si ordinano le tappe a mano; in entrambi i casi «Apri in Google Maps» avvia la navigazione.

Versione 3.5.0: CRM › calendario. Ogni agente collega da Agenda il suo Google Calendar o Microsoft 365. Gli appuntamenti
del CRM diventano eventi (con orario, durata e luogo; senza ora = giornata intera; visite fatte con ✓), uno spostamento fatto
sul calendario torna nel CRM, un appuntamento annullato o eliminato toglie l'evento, e gli altri impegni del calendario
compaiono in agenda come «occupato». Sincronizzazione nel browser (ogni 3 minuti e subito dopo una modifica); il sito fa
solo da ponte per i token. Google usa il client OAuth di Google Tasks (serve anche Google Calendar API); Microsoft 365
richiede un'app registrata in Microsoft Entra, da inserire in Utenti › ZNoteKeeper › CRM.

Versione 3.6.0: CRM › organigramma e obiettivi. Ogni agente con un superiore condivide in automatico (cifrato con la chiave
del CRM, leggibile solo da chi gli sta sopra) appuntamenti e opportunità. Il superiore assegna a ogni agente l'obiettivo
annuo: totale e, facoltativi, per linea di prodotto (categoria del catalogo) e per i progetti. «Squadra» mostra la classifica
dell'anno (obiettivo, vinto, raggiungimento, pipeline, visite) e, toccando un agente, il dettaglio per voce, opportunità,
agenda, ultime visite e listini assegnati. «Obiettivi» mostra all'agente il suo raggiungimento, anche nel cruscotto Oggi.
Versione 3.7.0: l'app Android (2.0.0, stessa app del widget) funziona anche in Android Auto. In auto mostra l'agenda di
oggi e domani (attività con data, riunioni e appuntamenti del CRM con «Prossima tappa» del giro), «Naviga» apre Google Maps o Waze verso il luogo della riunione, «Fatto»
spunta un'attività, e un elenco delle azioni assegnate a te nelle riunioni e nei progetti. I promemoria (attività all'ora,
riunioni e appuntamenti del CRM 15 minuti prima con il luogo) vengono letti ad alta voce: rispondendo a voce si aggiunge un'attività. «Detta»
crea un'attività o un appunto nel Diario. Il collegamento dell'app ora legge anche riunioni, progetti e nomi delle sezioni
del Diario e può creare solo pagine nuove; mai segreti, allegati, disegni o modifiche ai contenuti esistenti.

Versione 3.7.1: app Android 2.1.0 con gli appuntamenti del CRM in Android Auto («Prossima tappa», Naviga, Chiama,
promemoria 15 minuti prima di ogni visita).

Versione 3.7.2: app Android 2.1.1. In Android Auto compare l'app con le schermate (prima si vedeva solo «nessun nuovo
messaggio» perché dichiarava anche le notifiche di messaggistica): nuovo pulsante «Elenchi» con tutte le attività da fare
per elenco. I promemoria con risposta restano sul telefono, non più in auto.

Versione 3.7.3: app Android 2.1.1 compilata (pulsante «Elenchi» in Android Auto).

Versione 3.8.0: app Android 2.2.0. Android Auto accetta con «Origini sconosciute» solo le app audio: ZNoteKeeper ora
compare come app audio. Si sfogliano Oggi, Domani, Azioni ed Elenchi; toccando una voce la si ascolta (sintesi vocale),
con «Fatto» e avanti/indietro; «Riproduci» legge il riepilogo di oggi. Le schermate restano per il Play Store.

Versione 3.9.0: connettore per Claude, nuovo strumento «Leggi tutto per tag» (znk_leggi_tag). Dato un tag (es.
#claude-agenti) restituisce in un colpo solo, in Markdown, progetti (descrizione, campi, azioni, decisioni, note e idee),
riunioni (appunti, decisioni, azioni), attività aperte e pagine del Diario con quel tag. Mai i segreti.

Versione 3.10.0: suggerimenti dei tag ovunque. Appena si scrive # in un testo (Diario, attività, progetti, riunioni,
CRM, ricerche) compare il menu dei tag già usati; continuando a scrivere (#cli) restano quelli simili: prima quelli che
iniziano così, poi quelli che lo contengono, poi quelli che gli somigliano. Nei campi tag di attività, progetti e CRM il
menu compare già al tocco. Su telefono funziona anche con le tastiere che compongono le parole (Gboard), si sceglie col
tocco e il menu resta sopra la tastiera. Esclusi Foglio segreto e I miei secrets.

Versione 3.11.0: evidenziatore e colore del testo in tutti gli editor (Diario, attività, progetti, riunioni, segreti).
Pulsanti «ab» (evidenziatore: giallo, verde, azzurro, rosa, arancione) e «A» (colore: rosso, arancione, verde, blu,
viola, grigio) nella barra; ✕ toglie. Senza selezione vale per la parola sotto il cursore; Ctrl+Maiusc+H evidenzia
con l'ultimo colore. Nel Markdown restano come HTML in linea con una classe (<mark class="hl-y">, <span class="tc-r">),
mai con style: i colori veri li decide il tema chiaro/scuro. Nel report email delle riunioni diventano stili in linea.

Versione 3.12.0: il Markdown si vede formattato in progetti e attività. La descrizione del progetto è un editor visuale
(stessa barra delle note, con evidenziatore e colore) che salva in Markdown; le note dei progetti chiuse mostrano il testo
formattato (un tocco apre l'editor); elenco e Kanban dei progetti e le righe delle attività mostrano grassetto, corsivo,
codice e colori. Negli editor il Markdown scritto a mano (**grassetto**, *corsivo*, `codice`, ~~barrato~~) diventa
formattazione appena chiuso, e il testo incollato con Markdown (titoli, elenchi, tabelle, link) viene riconosciuto.
Un a capo singolo resta un a capo (come scrive Claude).

Versione 3.13.0: i Progetti diventano la memoria di lavoro di Claude (l'equivalente dei file .md di contesto). Nel
dettaglio del progetto due schede: «Le mie note» (idee, note, cose da fare dell'utente) e «Claude» (Istruzioni per
Claude, Contesto, Documenti, registro delle Decisioni con stato attiva/superata, Diario di lavoro). Le voci scritte da
Claude portano l'etichetta «Claude», messa dal server. Dal menu di una nota «Sposta in Claude › …», dal menu del
progetto «Copia riga per CLAUDE.md». Connettore: progetto_contesto (tutto il progetto in un Markdown, con le regole su
dove salvare), progetto_salva (decisione, diario, contesto, documento, istruzioni; più voci insieme; aggiungi,
sostituisci o modifica), progetto_nota_aggiorna; nome del progetto anche approssimato o omesso (ultimo usato). Claude non
modifica descrizione e note dell'utente, salvo opzione in Impostazioni › Claude.

Versione 3.14.0: nel progetto tre linguette, Note, Attività e Claude (via il menu a tendina Idea/Nota/Da fare). Ogni
linguetta ha il suo riquadro per una nuova voce: titolo più testo con editor visuale (Ctrl+Invio aggiunge). Le idee sono
diventate note. «Attività» mostra le attività vere collegate al progetto (d.proj), senza copie: si creano nell'elenco
«Progetti» delle Attività, si completano da tutte e due le parti, e nel dettaglio di un'attività si sceglie o si apre il
progetto collegato. I vecchi «Da fare» dei progetti diventano attività collegate alla prima apertura dei Progetti.
Connettore: progetto_salva dove=todo e progetto_nota_aggiungi tipo=todo creano attività collegate; attivita_crea accetta
«progetto»; progetto_contesto elenca le attività collegate.

Versione 3.15.0: pagina Progetti più compatta. Nella colonna di sinistra niente più elenco dei tag sotto la ricerca
(si cerca ancora con #tag) e niente tag sulle righe dei progetti. Nella scheda del progetto i tag stanno subito sotto il
titolo: i primi 5 per uso nell'insieme dei progetti, poi «…» per vederli tutti, e un + a destra per aggiungerne uno. La
descrizione mostra solo le prime righe con «Espandi» (si apre da sola quando ci scrivi). Nel Kanban delle azioni la riga
«Nuova azione» è sostituita da un + accanto al nome di ogni colonna: l'azione nasce in quello stato e si scrive in un
pop-up (testo, responsabili, data obiettivo; @nome e una data nel testo valgono ancora).

Versione 3.15.1: nel Kanban dei progetti le schede non mostrano più i tag (si vedono aprendo il progetto).

Versione 3.15.2: nei Progetti tolto il chip degli stati nascosti (es. «Archiviato ✕») sotto la ricerca; al suo posto un'icona archivio barrata accanto all'imbuto: toccandola si tolgono la barra e i progetti negli stati nascosti diventano visibili, in Elenco e in Kanban; un altro tocco li nasconde di nuovo (scelta del dispositivo).

Versione 3.16.0: le attività create da Claude (attivita_crea e cose da fare del progetto) sono marcate «di Claude» e nella schermata Attività restano nascoste finché non si spunta «Attività di Claude» nella colonna di sinistra (scelta sincronizzata, predefinito spento); quando sono visibili hanno il chip «Claude». Le attività create da Claude prima della 3.16.0 vengono riconosciute una volta sola dall'ora di creazione nel registro degli accessi. Le note della linguetta Claude dei progetti non diventano attività. Le azioni delle riunioni assegnate a «Io» restano attività normali.

Versione 3.16.1: il connettore Claude mette sempre le attività di un progetto nell'elenco «Progetti» con il riferimento al progetto (anche se Claude indica come elenco il nome del progetto) e non dà tag alle sotto-attività; attivita_aggiorna accetta «progetto». Nella linguetta Attività del progetto le attività di Claude sono nascoste con la casella «Mostra le attività di Claude» (predefinito spento) e hanno il chip «Claude». Riordino una tantum: gli elenchi con il nome di un progetto cedono le attività di Claude a «Progetti» e, se vuoti, vanno nel cestino; le sotto-attività di Claude perdono i tag.

Versione 3.16.2: le attività collegate a un progetto create da Claude non hanno tag propri (valgono quelli del progetto), anche quelle già create; la casella «Mostra le attività di Claude» del progetto aggiorna subito l'elenco.

Versione 3.16.3: nelle istruzioni del connettore Claude la regola «nelle attività non aggiungere tag, salvo richiesta esplicita dell'utente; attività di progetto con «progetto», niente elenchi per progetto». I tag messi dall'utente nell'app restano liberi.

Versione 3.26.3: connettore Claude, corretto il collegamento quando sullo stesso sito è attivo anche un altro connettore (WP MCP). ZNoteKeeper ha ora un'identità OAuth con percorso proprio (/wp-json/znk/v1) e risponde per primo ai soli suoi indirizzi /.well-known/, così Claude non finisce più sugli indirizzi di accesso dell'altro plugin.

Versione 3.26.4: connettore Claude, se il database non riesce a salvare (per esempio quota piena) il rinnovo dell'accesso risponde «riprova più tardi» e il collegamento resta valido, invece di perdersi.

Versione 3.27.0: allegati dal connettore Claude. Con allegato_aggiungi Claude allega file a progetti, note di progetto, attività, riunioni e pagine del Diario: i documenti (fino a 10 MB) sono cifrati nel database come quelli aggiunti dall'app; zip, apk e altri artefatti (fino a 50 MB) vanno nella galleria di WordPress e negli allegati resta il link. I file in galleria NON sono cifrati: hanno un nome con una parte casuale e la voce è privata, ma chi ha l'indirizzo può scaricarli. Con allegato_scarica Claude scarica gli allegati degli elementi che può leggere (link temporaneo di 15 minuti per quelli cifrati); progetti, attività, riunioni e pagine letti da Claude elencano i loro allegati. Allegati anche nelle Riunioni dell'app. Se il database supera il 90% della quota (opzione znk_db_quota_mb, predefinita 1024 MB, 0 = nessun controllo) i documenti da Claude vengono rifiutati invece di bloccare il sito.

Versione 3.28.0: filtro «In scadenza» nelle Attività. Mostra da tutti gli elenchi, anche nascosti, le attività da fare già scadute o che scadono oggi o domani, dalla più vecchia. Su PC è nella colonna a sinistra sotto «Speciali», su telefono è il primo pulsante sopra le colonne; il numero è rosso se ce n'è almeno una già scaduta. Si combina con tag, Speciali e testo.

Versione 3.28.1: attività ricorrenti. Completandone una, prima o dopo la scadenza, nasce la prossima con la data successiva; se è scaduta da più ricorrenze si passa alla prima da oggi in poi, così non nasce già scaduta. Vale anche per le attività collegate completate dal Kanban di un progetto o dal CRM. Riaprire e completare di nuovo una ricorrente non crea più doppioni.

Versione 3.28.2: accesso. Chi ha la verifica in due passaggi del sito (WP 2FA) entra da /znotekeeper/login/ con nome utente, password e codice, senza rifare l'accesso sulla pagina di WordPress. Se il browser propone la password delle note al posto di quella del sito, il messaggio lo dice. Dopo lo sblocco la barra delle sezioni non resta più nascosta sul telefono, e chi era rimasto nelle Impostazioni riparte dalle Attività.

Versione 3.38.0: app per Galaxy Watch e altri orologi Wear OS, con le attività al polso e un riquadro accanto al quadrante (vedi «Galaxy Watch e altri orologi Wear OS»). Impostazioni › App sul telefono e sul PC › Galaxy Watch.

Versione 3.40.0: CRM, lead e campagne di ricerca in una griglia stile Excel, con importazione, presa in carico, statistiche, qualifica su più righe divisa tra gli agenti e cruscotto degli scarti; strumenti per le campagne nel connettore Claude (vedi «Lead e campagne nel CRM»).

Versione 3.41.0: progetti collegati ad Azure DevOps. Dal menu ⋮ del progetto, «Collega ad Azure DevOps…» aggiunge l'indirizzo di uno o più progetti DevOps. Il riquadro «Avanzamento DevOps», sotto «Ultimo stato progetto», mostra il riassunto giornaliero e quello settimanale, ognuno con il suo storico (300 versioni); li scrive solo Claude dal connettore e l'app non li modifica. Nei giorni senza novità non cambia nulla; se Claude non riesce a leggere DevOps compare un avviso con la data. La nuova sezione «Avanzamenti» (su telefono in Altro) elenca i riassunti di tutti i progetti: ultimo giorno, 7 giorni, 30 giorni o settimanale. Il sito non si collega a DevOps e non ne conserva credenziali: legge Claude, con gli strumenti progetti_devops e progetto_devops_salva. Collegamenti e riassunti sono cifrati come il resto del progetto.

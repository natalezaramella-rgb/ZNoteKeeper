# CRM: lead e campagne di ricerca

Versione 3.40.0, 31 dicembre 2026.

## A che cosa serve

Le campagne sono ricerche interne che gli agenti fanno a mano su un elenco di aziende da contattare. Non sono campagne di mailing: non parte nessun invio. Il risultato è decidere quali lead diventano Prospect.

## Concetti

- **Lead**: l'azienda. Esiste una volta sola, anche se passa in più campagne.
- **Riga**: il lead dentro una campagna, con stato, agente e valori.
- **Colonna**: proprietà da analizzare (testo, scelta da elenco e altri tipi), presa da un elenco comune a tutte le campagne, così i confronti restano possibili.
- **Campagna**: titolo, descrizione, data di lancio, chiusura prevista facoltativa, agenti, colonne, file archiviati.

## Stati

| Da | A | Chi | Come |
|---|---|---|---|
| (nuova riga) | Da analizzare | automatico | da Excel, a mano, da una campagna precedente o da Claude; sempre libera |
| Da analizzare | In analisi | agente | scrive o conferma il primo dato e la riga diventa sua |
| In analisi | Analizzato | agente | tutte le colonne compilate, oppure «Segna analizzato» anche con campi vuoti |
| Analizzato | Qualificato | responsabile | anche su più righe, con scelta di uno o più agenti e divisione equa |
| prima di Qualificato | Scarto proposto | agente | motivo obbligatorio, «riprova dal» facoltativo |
| Scarto proposto | Scartato | responsabile | da «Scarti da confermare», tutti insieme o uno per volta; oppure «Rimanda in analisi» |

Il responsabile può scartare direttamente, riaprire uno scarto e togliere la qualifica finché l'azienda non è stata contattata.

## Regole

1. L'agente modifica solo righe libere o sue; vede quelle dei colleghi della stessa campagna. Può riassegnare o liberare le proprie.
2. Le righe riprese da una campagna precedente non hanno mai un agente.
3. Un lead già lavorato ha la riga colorata e il numero di campagne, cliccabile. Chi è già cliente o prospect ha un secondo colore.
4. I valori precedenti al lancio, quelli presi dal file e quelli dell'AI sono in corsivo finché una persona non li conferma.
5. Nell'importazione un lead già noto si riconosce da partita IVA, sito o nome. Se il file ha un valore diverso, si sceglie quale tenere.
6. Chiudendo la campagna i valori vengono fotografati: gli aggiornamenti successivi del lead non cambiano le sue statistiche.
7. Una riga presa e non toccata per 7 giorni è segnalata come ferma e il responsabile può liberarla.
8. Alla qualifica l'azienda entra come Prospect «da contattare» nella rubrica dell'agente alla sua prima apertura del CRM. L'esito del contatto torna nella campagna.

## Dove sono i dati

Tabella `crm_shared`, cifrata nel browser con la chiave di gruppo del CRM. In chiaro ci sono solo le informazioni che servono al sito per applicare le regole: `acl` (agente), `flag` (stato), `pid` (campagna) e `ref` (lead).

| Tipo | Contenuto |
|---|---|
| `camp` | campagna |
| `lead` | azienda e valori |
| `lrow` | lead in una campagna |
| `lcol` | colonna dell'elenco comune |
| `cfile` | file caricato (fino a 2 MB) |

La colonna si chiama `pid` e non `parent` perché WordPress (`wpdb`) tratta ogni campo di nome `parent` come numero e vi scriverebbe 0.

I controlli sono sul sito (`includes/class-znk-leads.php`), non solo nell'app: se due agenti prendono la stessa riga insieme, vince il primo.

## Connettore Claude

Permesso «Lead e campagne» in Impostazioni › Claude: nessun accesso (predefinito), sola lettura, lettura e scrittura. Una casella a parte consente di leggere referenti, telefoni ed email.

| Strumento | Che cosa fa |
|---|---|
| `campagne_elenca` | campagne, colonne e agenti |
| `campagna_leggi` | righe filtrate e statistiche |
| `campagna_crea` | nuova campagna, anche dai lead filtrati di una precedente |
| `lead_aggiungi` | fino a 100 aziende per volta, con riconoscimento dei doppioni |
| `lead_compila` | valori con la pagina da cui vengono |
| `lead_proponi_scarto` | proposta con motivo |

Claude vede e scrive solo dove può farlo l'utente che lo ha collegato. Non qualifica, non scarta e non elimina. Se una persona ha già scritto un valore, il suo resta e quello di Claude appare accanto come proposta.

## Limiti attuali

- La selezione di più righe c'è solo su PC; sul telefono si lavora un lead alla volta e non si qualifica.
- Il formato Excel definitivo non è ancora stato provato. Le colonne che il CRM non conosce diventano colonne della campagna.

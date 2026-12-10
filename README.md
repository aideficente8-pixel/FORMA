# Forma — Budget personale

Dashboard React + TypeScript + Tailwind CSS con icone Lucide e canvas React Flow.

## Avvio

`npm install` e `npm run dev`. Build: `npm run build`.

## Dati

Il primo avvio è vuoto, senza transazioni o debiti dimostrativi. La valuta è la sterlina britannica (GBP). Le modifiche vengono salvate nel browser, chiave `forma-budget-v1`. Il salvataggio è specifico del browser e dell'indirizzo utilizzato. Esporta regolarmente un backup JSON dalla dock laterale; il ripristino sostituisce i dati correnti dopo conferma. Nessun collegamento bancario o pagamento reale.

## Funzioni

- Overview con KPI e cashflow annuale.
- Inserimento e rimozione movimenti, ricerca, selezione mese/anno, tag multipli.
- Debiti con priorità, rata, scadenza e progresso; registrazione rata collegata alle spese. Eliminare una rata dallo storico ripristina il residuo del debito.
- Tabella annuale e confronto entrate/uscite; analisi tag e gestione nome/colore.
- Canvas con nodi annuali, mensili, tag del mese e debiti; connessioni delle rate registrate. Pan, zoom e trascinamento; le posizioni dei nodi non sono salvate.
- I movimenti ricorrenti sono contrassegnati: non vengono duplicati automaticamente nei mesi successivi.

I tag multipli si sovrappongono nell'analisi, mentre entrate e uscite complessive contano ogni movimento una sola volta. Il tasso di risparmio è il rapporto tra saldo e entrate del periodo.

## File

`src/types.ts`: schema dati. `src/style.css`: token e stili. `src/main.tsx`: applicazione e viste.

## Avvio automatico sul Mac

Servizio utente `local.forma.budget`, configurato in `~/Library/LaunchAgents/local.forma.budget.plist`. Si avvia al login e serve la build dalla cartella `dist` su `http://localhost:5199`, accessibile soltanto dal Mac. Il link mantiene la stessa origine, quindi conserva i dati di Opera. Non spostare questa cartella. Dopo modifiche al codice eseguire `npm run build`; il servizio legge automaticamente i nuovi file. I log sono in `~/Library/Logs/FormaBudget`.

## Stato operativo e limiti scelti

La versione locale è considerata pronta per l’uso personale dopo il collaudo delle funzioni interne: movimenti, debiti/rate, risparmi, calendario, backup/ripristino e persistenza tra ricariche. Restano intenzionalmente fuori dal perimetro attuale:

- sincronizzazione cloud o tra dispositivi;
- collegamenti bancari live e pagamenti reali;
- generazione automatica dei movimenti ricorrenti;
- notifiche esterne quando Forma è chiusa.

I movimenti ricorrenti restano quindi un contrassegno informativo, le scadenze si controllano nell’app e i backup automatici restano copie locali sul Mac. Questa è una decisione di prodotto, non una funzione incompleta.

## Widget ridimensionabili

La dashboard Forma usa la disposizione con piano mensile blu e 12 mesi, saldo lime, budget e pannelli entrate/uscite. Su computer, trascina la maniglia nell’angolo inferiore destro di ogni widget per modificare larghezza e altezza. I widget si ridistribuiscono nella griglia senza sovrapporsi. La maniglia supporta anche i tasti freccia e il tasto Home per ripristinare il singolo widget; il doppio clic ripristina lo stesso widget.

“Ripristina layout” azzera solo le dimensioni personalizzate. Dimensioni e budget mensili sono salvati insieme ai dati nel browser e inclusi nel backup JSON. Su telefono il layout torna a una colonna e le maniglie sono nascoste; le dimensioni desktop sono conservate.

## Spostare i widget

Trascina la maniglia ⠿ in alto al centro del widget e rilascialo su un altro widget: l’indicatore lime mostra se sarà inserito prima o dopo. Puoi così affiancare i widget desiderati; se non entrano nella stessa riga, riduci la larghezza con la maniglia nell’angolo. Durante il trascinamento la pagina scorre vicino ai bordi superiore e inferiore.

La maniglia di spostamento supporta anche frecce, Home ed End. L’ordine è salvato in `dashboardOrder` insieme alle dimensioni in `dashboardLayout`, compresi nel backup JSON. “Ripristina layout” riporta ordine e dimensioni iniziali senza modificare transazioni, debiti o budget.

## Gemini dentro Forma

Il vecchio contenuto della card blu è sostituito dalla chat Gemini. Il mese si sceglie dalla barra superiore; le nuove card verde e rossa mostrano i totali di entrate e uscite del periodo e aprono il modulo corretto per aggiungere un movimento.

In “Collega la tua chiave API”, inserisci la chiave direttamente nell’app. Il server locale ne verifica l’accesso ai modelli Gemini Flash e sceglie un modello disponibile. La chiave è conservata esclusivamente in `~/.config/forma/gemini.json` con permessi 600, dentro una cartella con permessi 700; non è inviata al browser né inclusa nel backup JSON. Serve una chiave Google AI Studio con quota disponibile. Il servizio locale avviato al login gestisce anche le richieste API.

Le conversazioni vengono salvate con i dati del budget e sono incluse nel backup. Lo spazio Gemini operativo invia il contesto descritto sotto e può modificare Forma tramite operazioni validate.

## Spazio Gemini operativo

Il simbolo giallo in cima alla dock apre “AI Gemini”. La chat è separata e non viene più mostrata nell’Overview. Su telefono c’è un pulsante AI nella dock inferiore.

A ogni richiesta, Gemini riceve la fotografia corrente dei dati di Forma: tutti i movimenti, debiti, tag, budget, widget e layout, più il periodo selezionato. La chiave API resta esclusivamente sul Mac. Non vengono inviati i vecchi snapshot di annullamento. Il modello può leggere tutti gli anni e chiedere operazioni strutturate per creare, aggiornare o rimuovere record; registrare rate; impostare budget; cambiare vista e periodo; organizzare i widget e scaricare il backup.

Le operazioni vengono validate e applicate insieme sullo stato locale più recente. Un lotto non valido non applica modifiche parziali. Le ultime cinque modifiche ai dati sono annullabili dal comando “Annulla ultima modifica” nello spazio AI. I widget creati sono salvati nel database e nel backup JSON: note, promemoria con data e completamento, grafici collegati ai dati reali e piani di risparmio con obiettivo, importo risparmiato e quota mensile. Sono modificabili a mano, spostabili e ridimensionabili nell’Overview.

I promemoria indicano la scadenza mentre si usa Forma; non generano notifiche esterne a browser chiuso. I piani di risparmio registrano progressi e stime; non trasferiscono denaro. Gemini controlla le funzioni di Forma, non il computer, le banche o altri siti.

## Storico debiti
Il pannello Debiti unisce le uscite collegate tramite debtId e le scadenze scheduledPayments. I filtri mostrano tutti gli anni per default; il mese selezionato è opzionale. Registrare una rata pianificata crea una sola uscita con scheduleId e riduce il residuo; annullare il pagamento rimuove l’uscita e riapre la scadenza. Importazione JSON di storico con anteprima, riconciliazione e deduplicazione tramite sourceId; i pagamenti aggiuntivi locali sono conservati. Backup e annullamento includono le scadenze. Nessun trasferimento bancario viene eseguito.


## Backup automatici e sincronizzazione locale
Ogni salvataggio crea una copia sul Mac in `~/Library/Application Support/Forma/Backups`, separata per profilo browser. Vengono mantenute le ultime 40 copie e una copia giornaliera per gli ultimi 30 giorni disponibili. La chiave API non è inclusa. Il pulsante scudo apre elenco, anteprima e ripristino; il backup JSON manuale resta disponibile. Le copie restano sullo stesso Mac: non sono un backup cloud.
Le schede sullo stesso indirizzo e profilo browser si aggiornano insieme. Le modifiche sono serializzate; una modifica basata su dati superati viene rifiutata con un avviso anziché sovrascrivere un'altra scheda. Opera, altri browser e localhost/127.0.0.1 hanno archivi distinti.

## Risparmi, obiettivi e prossime scadenze
Gli accantonamenti e prelievi sono separati dalle entrate/uscite. Ogni registrazione può essere assegnata a un obiettivo: l'assegnazione non crea altro denaro. Il totale SAVING e i progressi dei piani sono calcolati dallo stesso registro. Eliminare un obiettivo conserva il denaro e libera le assegnazioni. I prelievi non possono superare il saldo del relativo obiettivo o della quota non assegnata.
Gemini riceve anche registro risparmi e rate pianificate; può creare/modificare/eliminare scadenze aperte e pagarle collegando un'unica uscita. Le rate pagate richiedono l'annullamento del pagamento prima della modifica.
Il widget Overview “Prossimi 7 giorni” mostra da oggi ai sei giorni successivi rate aperte e promemoria incompleti, con un richiamo separato alle scadenze arretrate. Usa la data corrente, indipendentemente dal periodo storico selezionato.


## Importazione Barclays gratuita (CSV)
La sezione Carte e conti importa CSV GBP con anteprima e scelta delle colonne: data UK o ISO, descrizione, importo con segno oppure entrate/uscite separate. Supporta CSV con virgole, punto e virgola o tabulazioni, campi tra virgolette, virgole nei testi e BOM. Righe invalide bloccano l'intero file; massimo 5 MB e 10.000 movimenti. Il file viene elaborato nel browser, senza inviarlo a servizi bancari.
Il nome conto deve essere stabile e distinto per ogni conto. La deduplicazione usa conto/data/descrizione/importo e numero di occorrenza per conservare operazioni identiche ripetute nello stesso file. File sovrapposti con descrizioni bancarie cambiate richiedono controllo manuale. Possibili corrispondenze con movimenti manuali sono escluse per default; si possono selezionare se sono operazioni distinte. Trasferimenti interni e pagamenti di carte richiedono revisione prima del salvataggio, senza riconciliazione automatica con rate già registrate.
I nuovi movimenti confluiscono in IN/OUT e nei totali; categoria iniziale opzionale. Una sola modifica annullabile comprende tutto il lotto e la fotografia del saldo manuale. Nessuna autenticazione bancaria, costo o sincronizzazione live. Il saldo disponibile facoltativo richiede una data e resta distinto dal saldo netto mensile; non viene ricostruito da un estratto parziale. Un nuovo import senza saldo conserva l'ultimo saldo e la sua data. Backup automatico/manuale includono le fotografie dei conti.
Verificato con CSV sintetico: parsing, entrate/uscite, date impossibili, doppia importazione, persistenza dopo reload e annullamento. Non ancora verificato con un estratto reale dell'utente. La prima versione supportava solo Barclays; vedere l’estensione multicarta sotto.


## Estensione multicarta: Barclays, Uphold, Capital One, Zable
Carte e conti permette di scegliere i quattro emittenti e importare CSV GBP con colonne personalizzabili. Si tratta di un importatore generico, non di quattro connessioni bancarie certificate: gli estratti reali e la disponibilità di CSV di ciascun emittente non sono ancora verificati. Uphold richiede un CSV dei movimenti della carta in GBP, non il registro multiasset/crypto. Nessun parsing PDF/XLSX.
Per Capital One e Zable si inseriscono manualmente debito utilizzato, limite e data; la disponibilità calcolata è limite meno debito e non considera autonomamente operazioni pendenti. Valori manuali salvabili anche senza nuovi movimenti. Per aggiornare un limite serve anche un nuovo debito utilizzato con data. I dati restano separati dal DEBS Manager e non ne riconciliano automaticamente i piani.
Le fonti delle importazioni sono distinte per emittente; gli ID dei precedenti CSV Barclays sono invariati. L’anteprima permette l’inversione dei segni e la marcatura esplicita di un trasferimento/pagamento carta. Queste righe sono salvate in bankTransfers, mostrate nello storico e incluse in backup/undo; non entrano nei totali Income/Expense. Nessun abbinamento automatico tra i due lati di un trasferimento: l’utente deve classificare entrambi correttamente. Descrizioni riconoscibili come pagamenti e possibili duplicati sono escluse per default e richiedono selezione consapevole.
Verificato con dati sintetici: import carta con inversione segni, spesa £25 e pagamento £100 classificato trasferimento -> Income £0, Expense £25; limite £1000 e debito £300 -> disponibilità £700; persistenza dopo reload; saldo-only Uphold; annullamento dei lotti inclusi i trasferimenti e valori manuali. Dati di prova rimossi dal browser separato.

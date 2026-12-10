# Forma Android

Progetto Android Capacitor 8 generato dalla versione attuale di Forma.

## Stato
- Build React compilata e copiata nel contenitore Android.
- Progetto nativo Android creato.
- APK debug 1.0 generato. Build Gradle riuscita e firma APK v2 verificata. Prova su telefono ancora da eseguire.
- Configurati JDK 21, SDK Android 36, Build Tools 36 e platform-tools nel profilo del Mac. Android Studio è facoltativo per questa compilazione da terminale.
- Dati locali del telefono separati dal browser sul Mac. Trasferimento via backup JSON da verificare su dispositivo.
- Gemini escluso dal pacchetto Android.
- Le API /api/backups richiedono il servizio locale Mac. Il pacchetto attuale non offre queste API sul telefono.
- Download/esportazione, selezione file, pulsante Indietro e persistenza WebView richiedono verifica e adattamento nativo prima dell’uso quotidiano.
- Nessuna sincronizzazione Mac/Android implementata.

## Comandi
Da questa cartella:
- npm install
- npm run sync
- npm run open
- npm run apk (rileva automaticamente JDK e SDK configurati)

L’APK debug, dopo una compilazione riuscita, viene copiato in outputs/Forma-Android.apk. È una versione di prova firmata con il certificato debug locale. Conservare quel certificato per installare aggiornamenti compatibili.

# Molassi · Web app 3D

Una web app sullo stile di Kozielska (vinode.io): **video renderizzati da Unreal** + una **scena Three.js
invisibile** che segue la stessa camera fotogramma per fotogramma. Serve a evidenziare gli appartamenti,
gestire hover e click e mostrare le etichette. Non usa Pixel Streaming: funziona su qualsiasi browser
e telefono e si pubblica come sito statico.

## Struttura

```
Molassi/                  (C:/Users/User27/Documents/GitHub/Alfieri/Molassi)
  index.html, src/        app (Vite, JS senza framework, three.js)
    stage.js              motore video + camera sincronizzata + box 3D + raycast
    main.js               interfaccia: filtri, lista, dettaglio, confronto, preferiti, routing (#/…)
    style.css
  public/data/            cameras.json, site.json, occluders.json   (generati)
  public/media/           mp4 + poster/miniature                   (generati)
  raw/                    export da Unreal + CSV appartamenti      (sorgenti dei dati)
  scripts/
    build_data.py         raw/ -> public/data
    encode.mjs            PNG di Movie Render Queue -> mp4 (desktop + _m mobile)
    ue_export_occluders.py   (da eseguire in Unreal) occlusori per l'overlay
    ue_write_camera_keys.py, ue_render_clips.py, ue_remote_exec.py   (helper Unreal)
  docs/                   analisi di Kozielska e materiale di lavoro (screenshot di prova delle camere)
```

Il progetto Unreal resta in `C:/Users/User27/Documents/Unreal Projects/Molassi`: i render PNG vengono scritti
in `Saved/MolassiRenders` di quel progetto e `encode.mjs` li legge da lì (percorso modificabile con la variabile
d'ambiente `MOLASSI_RENDERS`). Gli script `ue_*.py` scrivono e leggono direttamente in `raw/` di questa cartella.

## Pipeline

1. **Camere (Unreal):** le Level Sequence in `/Game/MolassiClips` (24 fps). Le traiettorie sono generate
   da `raw/paths.py` (camera sempre puntata sul soggetto, transizioni che sorvolano la corte).
   `raw/paths.json` contiene posizione e target per ogni fotogramma ed è la stessa fonte usata per scrivere i keyframe.
   - Loop: `CAM_alto_lontana`, `CAM_corte`, `CAM_mulino`, `CAM_interni`
   - Transizioni: `TR_alto_to_corte`, `TR_alto_to_mulino` (l'ultimo fotogramma coincide con il primo del loop di arrivo)
   - Ogni sequence ha una traccia MPC `MPC_ContextOcclusion.Enabled = 0` (contesto sempre opaco)
     e una traccia di visibilità che nasconde tutti i `BP_POI` e i `BP_Route`.
   - Backup delle sequence originali: `/Game/MolassiClips/_Backup_20261209`.
2. **Render:** Movie Render Queue con la configurazione `MolassiClips_PNG_1080p` e uscita in
   `C:/Users/User27/Documents/Unreal Projects/Molassi/Saved/MolassiRenders/<Sequence>/frame.####.png`. Servono 200 fotogrammi di riscaldamento renderizzati,
   altrimenti le tile Cesium restano sfocate.
3. **Video:** `npm run encode` (ffmpeg incluso via `ffmpeg-static`). I loop sono codificati avanti e indietro
   (ping-pong), così si chiudono senza stacchi; le transizioni anche al contrario per il ritorno.
4. **Dati:** `npm run data`. Legge `raw/appartamenti.csv` (esportato dal Google Sheet),
   `raw/pois_full.json` (box delle unità da `BP_POI`), `raw/paths.json` e `raw/occluders.json`.
5. **Sviluppo:** `npm run dev`. **Pubblicazione:** `npm run build`, poi si carica `dist/` su un hosting statico
   (i video conviene metterli su una CDN).

### Aggiornare prezzi e disponibilità
Scarica il foglio come CSV in `raw/appartamenti.csv` (colonne: codice, Surface, Price in migliaia di €,
BedroomsCount, BathroomsCount, Availability = Available/Reserved/Sold), poi `npm run data`.

### Convenzione coordinate
Unreal (cm, Z in alto, mano sinistra) → Three.js (m, Y in alto, mano destra): `(x, z, y) / 100`.
FOV verticale = `2·atan((sensorWidth/aspect)/2 / focale)` con filmback 23,76 × 13,365 mm.

## Cose da completare
- Gli appartamenti AT5, B13 e CT1 non hanno un box `BP_POI` in Unreal: compaiono nella lista ma non in 3D.
- Il modulo contatti non invia nulla: va collegato a un endpoint (CRM o email).
- Le piante degli appartamenti (PNG/PDF) non ci sono ancora: si aggiungono nella scheda di dettaglio.
- I testi di home e servizi sono provvisori.

## Pubblicazione su GitHub Pages

Il sito si pubblica da solo a ogni push sul ramo `main` (`.github/workflows/pages.yml`: `vite build`, poi GitHub Pages).

1. GitHub Desktop → *File → Add local repository* → questa cartella → *Publish repository*.
   Con un account GitHub gratuito Pages funziona solo se il repository è **pubblico**.
2. Su github.com, nel repository: *Settings → Pages → Build and deployment → Source: GitHub Actions*.
3. Dopo un paio di minuti il sito è su `https://<utente>.github.io/<repository>/` (lo mostra anche *Actions*).

Video: in `public/media` ci sono le versioni web (1920×1080, ~10 MB l'una) e quelle per telefono (`_m`). I master
2560×1440 stanno in `media_master/` (esclusi da git): dopo un nuovo render e `npm run encode`, sposta i file senza
`_m` in `media_master/` e lancia `node scripts/encode_web.mjs <nome>` per rifare la copia web.
Le piante originali (`Piante PDF/`) sono escluse da git: il sito usa le WebP in `public/plans` (`npm run plans`).

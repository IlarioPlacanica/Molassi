# Analisi della web app Kozielska (vinode.io) e piano per Molassi

Fonte: https://kozielska.vinode.io/Kozielska/Zone_A, analizzata il 2026-12-09 (DOM, bundle JS, rete, screenshot).

## 1. Il punto chiave: NON è Pixel Streaming

Sembra un 3D in tempo reale, ma è un **video pre-renderizzato da Unreal** con sopra una
**scena Three.js invisibile** per l'interazione. La libreria Pixel Streaming UE5.5 è nel bundle
(e anche un client WebXR), ma in produzione non viene usata: la console mostra `ws://localhost` fallito.

| Livello | Tecnologia | Ruolo |
|---|---|---|
| Sfondo | `<video>` MP4 H.264 1920x1080, 30 fps, da `media.vinode.io` (CDN) | Immagine fotorealistica renderizzata con Movie Render Queue |
| Sopra | `<canvas>` WebGL Three.js, `alpha:true` | Mesh "proxy" degli appartamenti: hover, click, contorni colorati, etichette |
| UI | Next.js (React) + styled-components + zustand + i18next | Pannelli, filtri, lista, schede |
| Dati | API `/api/apartments` → CMS **Strapi** (campi `documentId`, `publishedAt`) sincronizzato da un CRM (voxdeveloper) | Prezzi, stati, stanze, PDF |

### 1.1 Convenzione dei video
`Sequencer_<CameraDiPartenza>_<CameraDiArrivo>.mp4`
- `Sequencer_CameraKozielskaZoneA1_CameraKozielskaZoneA1.mp4` → **loop idle** (5,3 s, in loop: nuvole, auto, alberi)
- `Sequencer_CameraKozielskaZoneHero2_CameraKozielskaZoneA1.mp4` → **transizione** da una vista all'altra
- Cartelle separate `h264/desktop` e `h264/mobile` (inquadrature diverse per il formato verticale)
- `Thumbnails/Thumbnail_<Camera>.jpeg` per i pulsanti del carosello in basso

Navigare = riprodurre la transizione A→B, poi passare al loop B→B senza stacchi.

### 1.2 Sincronizzazione camera (il trucco)
Nel bundle c'è un JSON esportato da Sequencer:
```json
{ "fps":30, "sensorWidth":23.76, "levelSequences":[
  { "levelSequenceName":"Sequencer_CameraKozielskaBuildingA1V1",
    "viewTransition":[ { "viewName":"CameraKozielskaBuildingA1V2", "frame":195,
      "currentPointOnRail":[ {frame, value, arriveTangent, leaveTangent, interpMode:"RCIM_Cubic", ...} ],
      "currentLenghtFocal":[ ... ],
      "targetLocation":{ "x":[...], "y":[...], "z":[...] } } ] } ] }
```
- Le camere sono **CameraRig_Rail** + **Cine Camera** con *LookAt* su un target.
- Vengono esportate le chiavi delle curve (posizione sul binario, focale, target): Three.js le
  rivaluta a `video.currentTime * fps` e muove la sua camera in modo identico a quella di Unreal.
- Il FOV si calcola da focale + larghezza del sensore (`setCameraHFocalLength`), con
  correzione per l'aspect ratio. Le unità sono in cm Unreal (Z-up), convertite al sistema Three.js (Y-up).
- Classi: `VideoSyncController`, `SequencerManager`, `ThreeJSManager`, `BuildingMaterialController`,
  `PointOfInterestController`, `HintsController`.

### 1.3 Modelli proxy (GLB)
Configurazione per progetto:
```json
{"name":"Kozielska","models":[{"path":"/models/BuildingA_Outlines.glb",
  "floorplanPath":"/models/floorplan/BuildingA_Floorplans.glb","type":"A",
  "buildings":[{"name":"A1V","zone":"A","location":{...},"rotation":{"Pitch":0,"Yaw":0,"Roll":0}}]}]}
```
- Una mesh per appartamento, il nome mappa sul record del CMS (es. `A1V` + piano 2 + numero 06 → `2_06`).
- Il materiale cambia in base allo **stato**: rosso = venduto, verde = disponibile, giallo = riservato;
  appare con un fade quando il loop idle è attivo e sparisce durante le transizioni.
- Raycaster sul puntatore → hover (tooltip con nome, m², stanze, piano, prezzo) → click (pagina appartamento).
- Anche hover su una card della lista → evidenzia l'appartamento in 3D (sincronizzazione nei due sensi).

## 2. Flusso utente (schermate)

1. **Hero** (`#section1`): video in loop + titolo + "Sprawdź oferty" (Vedi offerte).
2. **Selezione edificio** (`#section2`, "Wybierz budynek"): vista aerea del lotto, etichette 3D
   "Etap 1..6" con il numero di offerte o "Niedostępne". Pannello a sinistra con filtri + lista
   (72 offerte). In basso il carosello **Strefa** con le 4 camere (A1–A4) attorno al complesso
   e una bussola in basso a destra.
3. **Vista edificio** (`/Kozielska/Zone_A/Kozielska_A1V`): transizione → camera ravvicinata, contorni degli
   appartamenti colorati per stato, carosello "Zewnątrz" con più punti di vista attorno all'edificio.
4. **Appartamento** (`/.../Kozielska_A1V/2_06?floor=2`): la camera vola su una **pianta dall'alto
   renderizzata** (`CameraPlan<Tipo>FloorPlan<N>`), l'unità in evidenza e il resto sfocato o scurito.
   Scheda: stanze con m², piano, stanze, stato, toggle posto auto (+50.000), PDF appartamento,
   prospetto informativo, storico prezzi, prezzo/m², prezzo, CONTATTO, preferiti, confronto.
   Ci sono anche **panorami 360** degli interni (`panorama.floors[].rooms[]` → jpg) con POI interni.
5. **Servizi** (`#section3`, "Udogodnienia"): vista dall'alto con icone POI; lista con foto e
   descrizione; il carosello di ~16 punti (palestra, padel, giardino…) fa volare la camera su ciascuno.
6. **Localizzazione** (`#section4`, `Zone_All`): vista aerea della città con icone POI (trasporti,
   negozi) e lista per categoria.

Filtri: ricerca testo, edificio, piano, stanze (1/2/3), slider del prezzo, Balcone/Loggia/Terrazza/Preferiti/In vendita.
URL profondi e condivisibili per ogni stato (zone/building/apartment).

## 3. Confronto con Molassi oggi

Molassi oggi è un'**app Unreal eseguibile** (template ArchVizExplorer, BP_Explorer_Pawn,
BP_UnitSearch_Widget, section view, POI con TriggerVolume). Ha già: ricerca unità, POI, section view.
Kozielska invece funziona **in qualunque browser e telefono senza GPU né server di streaming**:
costa poco su CDN e si scala a molti utenti.

Due strade:

| | A) Stile Vinode (video + Three.js) | B) Pixel Streaming dell'app attuale |
|---|---|---|
| Qualità visiva | Massima (path tracing / MRQ offline) | Quella in tempo reale |
| Costo per utente | ~0 (CDN) | GPU cloud per ogni sessione |
| Mobile | Ottimo | Latenza e costi |
| Libertà di camera | Solo viste predefinite | Libera |
| Lavoro | Pipeline di render + web app da costruire | Riusa quasi tutto |

**Raccomandazione:** strada A per il sito pubblico (è ciò che rende Kozielska convincente),
riusando la scena Unreal di Molassi come sorgente dei render.

## 4. Piano di replica per Molassi (strada A)

### Fase 1 – Unreal: camere e render
1. Definire le viste: `Hero`, 3–4 viste del lotto (`ZoneA1..A4`), 2–N viste per edificio, una
   `FloorPlan` per piano o tipo, viste dei servizi, una vista città.
2. Per ogni vista: CameraRig_Rail + CineCamera con LookAt su un target, nominate
   `CameraMolassi<Vista>`.
3. Level Sequence per **loop** (3–6 s, chiusura senza stacco: vento, nuvole, persone) e per
   **transizioni** A→B (1–2 s), nominate `Sequencer_<A>_<B>`.
4. Rendering con Movie Render Queue a 1920x1080 30 fps (più una versione 1080x1920 per mobile),
   poi encoding H.264 con keyframe frequenti (`-g 15`) per riavvii rapidi, più le miniature JPEG.
5. Pianta: camera ortografica o tele dall'alto per piano, senza soffitti (si può riusare la section view).

### Fase 2 – Unreal: esportazione dati di sincronizzazione
6. Script Python in editor (via Remote Control, già attivo) che legge ogni Level Sequence e
   scrive `sequencer.json` con fps, sensorWidth e chiavi di posizione sul binario, focale e target. Alternativa più
   semplice: campionare la camera **per frame** (posizione, rotazione e FOV a ogni fotogramma) senza
   rivalutare le curve sul web.
7. Esportare in **GLB** (il plugin GLTFExporter è già nel progetto) le mesh proxy degli appartamenti:
   volumi semplici per unità, nominati `<Edificio>_<Piano>_<Numero>`, uno per edificio + uno per le piante.

### Fase 3 – Web app
8. Next.js (o Vite + React) con: `VideoController` (preload, transizione → loop con doppio buffer
   di `<video>`), `ThreeJSManager` (camera sincronizzata su `requestVideoFrameCallback`),
   raycast, materiali per stato, etichette HTML proiettate dai punti 3D.
9. Routing `/molassi/[zona]/[edificio]/[appartamento]` + sezioni con ancora.
10. UI: pannello filtri + lista + confronto/preferiti, scheda appartamento, carosello delle viste, bussola.
11. Backend dati: Strapi/Directus oppure, per iniziare, un JSON/Google Sheet con gli appartamenti
    (nome, edificio, piano, m², stanze, stato, prezzo, pianta PNG, PDF).
12. Hosting: sito su Vercel/Netlify, video su CDN (Cloudflare R2/Bunny) con range requests.

### MVP consigliato
Hero + **una** vista del lotto (loop) + **un** edificio con contorni cliccabili + scheda appartamento
con dati da JSON. Serve a dimostrare la sincronizzazione video/Three.js, il pezzo più rischioso; il resto è UI.

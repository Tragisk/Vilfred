# Vilfred

Privat digitalt fotoalbum. Siden er almindelig HTML, CSS og JavaScript uden byggetrin. Login, database og billeder ligger i det eksisterende Supabase-projekt `lea-iql-rapporter`.

**Skriv aldrig koden, private nøgler eller familiens billeder i dette repo. Det er offentligt.**

## Filer

| Fil | Indhold |
|---|---|
| `index.html`, `style.css` | Siden og designet |
| `op/` | Visningssiden: samme album, men uden upload og redigering |
| `js/app.js` | Galleri, filtre, tidslinje, mindebog, stor visning |
| `js/upload.js`, `js/billede.js` | Uploadkø, EXIF-dato, visningskopier |
| `js/api.js` | Login, session, database og Storage |
| `supabase/migrations/` | Databasen, bucket og alle adgangsregler |
| `supabase/functions/vilfred-login/` | Tjekker koden på serveren |
| `backup/backup.py` | Backup, kontrol og gendannelse |

## Sådan virker login

1. Koden sendes til edge-funktionen `vilfred-login`, som sammenligner den med en bcrypt-hash i det private skema `vilfred_privat`.
2. Er den rigtig, udstedes en almindelig Supabase Auth-session til en intern bruger. Brugeren har intet kodeord og en mailadresse, der ikke kan modtage mail.
3. RLS på tabellen og Storage spørger ved hvert kald, om sessionen stadig findes. Logout virker derfor med det samme.

Grænser for forkerte koder: 5 pr. kvarter pr. netværk, 25 pr. time og 60 pr. døgn i alt. Rammes den samlede grænse, kan ingen logge ind, før den falder. Enheder, der allerede er logget ind, mærker det ikke.

**Skift redigeringskode** (logger alle redigerende enheder ud). Kør i Supabase SQL Editor:

```sql
select vilfred_privat.skift_kode('din-nye-kode');
```

En længere kode med bogstaver er markant sikrere end seks cifre.

### Visningssiden `/op`

På `/op` kan man se, søge og hente billeder, men ikke uploade, rette, markere eller slette. Siden har sin egen interne bruger, og RLS afviser alle dens forsøg på at skrive. Sæt eller skift visningskoden sådan:

```sql
select vilfred_privat.skift_visningskode('en-anden-kode');
```

Del kun visningskoden med dem, der skal se med. Den afvises på den almindelige side. Redigeringskoden virker også på `/op`, men giver dér kun visning.

Billeder vises med links, der udløber efter en time. Et link, som nogen har kopieret, virker altså i op til en time, også efter logout.

## Opsætning

1. Kør filerne i `supabase/migrations/` i rækkefølge.
2. Sæt koderne med `skift_kode` og `skift_visningskode` (se ovenfor).
3. Udgiv `vilfred-login` med *Verify JWT* slået **fra**. Funktionen tjekker selv adgangen.
4. Ret `js/config.js`, hvis projektet er et andet. I `index.html` står projektets adresse også i `Content-Security-Policy`.
5. GitHub: Settings → Pages → Deploy from a branch → `main` / root. Hver ændring på `main` udgives automatisk.

Der er ingen miljøvariabler at sætte. Edge-funktionen bruger `SUPABASE_URL`, `SUPABASE_ANON_KEY` og `SUPABASE_SERVICE_ROLE_KEY`, som Supabase selv leverer. Nøglen i `config.js` er den offentlige *publishable key*.

## Billeder og datoer

- Hvert billede gemmes som urørt original, stor visning (2048 px) og lille visning (720 px).
- Datoen er kameraets lokale tid, uden tidszone. Rækkefølgen er EXIF, manuel dato, uploadtidspunkt. Kameraets dato bevares i `exif_taken_at`, også når datoen rettes.
- HEIC gemmes som original. I browsere uden HEIC hentes en omformer fra jsDelivr. Omformningen sker på enheden. Skrifttyperne hentes også fra jsDelivr. Uden den bruges systemets skrifter.

## Backup

Supabase' egne backups dækker databasen på betalte planer, men **ikke filerne i Storage**. Brug derfor scriptet, som tager begge dele. Det kræver Python 3.8 eller nyere.

```
python backup/backup.py hent    D:\VilfredBackup
python backup/backup.py kontrol D:\VilfredBackup
python backup/backup.py gendan  D:\VilfredBackup
```

- `hent` henter kun det nye og kan køres så tit, det skal være. Slettede billeder bliver liggende i backuppen.
- `kontrol` læser hver original og sammenligner med dens SHA-256.
- `gendan` lægger kun det tilbage, der mangler i albummet.

Forslag: kør `hent` hver uge med Windows Opgavestyring, og `kontrol` hver måned. Hav to kopier, hvoraf den ene ligger et andet sted end hjemme. Prøv at åbne et par tilfældige billeder fra mappen en gang om året.

Går hele projektet tabt: følg *Opsætning* i et nyt projekt, og kør `gendan`.

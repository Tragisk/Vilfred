#!/usr/bin/env python3
"""Backup af Vilfreds fotoalbum. Kræver kun Python 3.8+ (ingen ekstra pakker).

  python backup.py hent     D:\\VilfredBackup   Henter nye billeder og alle historier
  python backup.py kontrol  D:\\VilfredBackup   Tjekker hver fil mod dens digitale fingeraftryk
  python backup.py gendan   D:\\VilfredBackup   Lægger manglende billeder tilbage i albummet

Koden spørges der om, eller den læses fra miljøvariablen VILFRED_KODE.
Backuppen sletter aldrig noget lokalt, heller ikke hvis et billede er slettet i albummet.
"""
import datetime, getpass, hashlib, json, os, pathlib, sys, time, urllib.error, urllib.parse, urllib.request

URL = os.environ.get("VILFRED_URL", "https://jmkicrzqmzbetzzjoqtd.supabase.co")
NOEGLE = "sb_publishable_Yajk8wbnfRaXD62am-P4Lw_0URMJke3"  # offentlig, giver ingen adgang alene
BUCKET = "vilfred-photos"
STIER = ("storage_path", "display_path", "thumb_path")
session = {}


def kald(metode, sti, data=None, type_="application/json", adgang=True, forsoeg=3):
    if adgang and session["expires_at"] < time.time() + 60:
        session.update(json.loads(kald("POST", "/auth/v1/token?grant_type=refresh_token", {"refresh_token": session["refresh_token"]}, adgang=False)))
    h = {"apikey": NOEGLE, "Content-Type": type_, "User-Agent": "vilfred-backup"}
    if adgang:
        h["Authorization"] = "Bearer " + session["access_token"]
    krop = json.dumps(data).encode() if isinstance(data, (dict, list)) else data
    for n in range(forsoeg):
        try:
            with urllib.request.urlopen(urllib.request.Request(URL + sti, krop, h, method=metode), timeout=120) as r:
                return r.read()
        except urllib.error.HTTPError as e:
            if e.code < 500 or n == forsoeg - 1:
                raise
        except (urllib.error.URLError, TimeoutError, ConnectionError):
            if n == forsoeg - 1:
                raise
        time.sleep(2 * (n + 1))


def login():
    kode = os.environ.get("VILFRED_KODE") or getpass.getpass("Kode til albummet: ")
    try:
        session.update(json.loads(kald("POST", "/functions/v1/vilfred-login", {"kode": kode}, adgang=False)))
    except urllib.error.HTTPError as e:
        sys.exit({401: "Koden er forkert.", 429: "For mange forkerte forsøg. Vent et kvarter."}.get(e.code, f"Login fejlede ({e.code})."))


def hent_raekker():
    alle = []
    while True:
        r = json.loads(kald("GET", f"/rest/v1/vilfred_billeder?select=*&order=created_at.asc,id.asc&limit=500&offset={len(alle)}"))
        alle += r
        if len(r) < 500:
            return alle


def lokal(mappe, sti):
    m = (mappe / "billeder" / sti).resolve()
    if (mappe / "billeder").resolve() not in m.parents:
        sys.exit("Ugyldig sti i backuppen: " + sti)
    return m


def er_hel(mappe, b):
    f = lokal(mappe, b["storage_path"])
    return f.is_file() and hashlib.sha256(f.read_bytes()).hexdigest() == b["sha256"]


def gem(fil, indhold):  # skriver færdigt, før filen får sit rigtige navn
    fil.parent.mkdir(parents=True, exist_ok=True)
    tmp = fil.with_name(fil.name + ".tmp")
    tmp.write_bytes(indhold)
    os.replace(tmp, fil)


def laes(mappe):
    f = mappe / "billeder.json"
    return json.loads(f.read_text("utf-8")) if f.exists() else []


def hent(mappe):
    login()
    raekker, gamle, nye, fejl = hent_raekker(), laes(mappe), 0, 0
    if gamle and not raekker:
        sys.exit("Albummet svarer med 0 billeder, men backuppen har nogle. Stopper uden at ændre noget.")
    for i, b in enumerate(raekker, 1):
        for felt in STIER:
            f = lokal(mappe, b[felt])
            if f.is_file() and (felt != "storage_path" or f.stat().st_size == b["size_bytes"]):
                continue
            try:
                d = kald("GET", f"/storage/v1/object/authenticated/{BUCKET}/{urllib.parse.quote(b[felt])}")
                if felt == "storage_path" and hashlib.sha256(d).hexdigest() != b["sha256"]:
                    raise ValueError("fingeraftrykket passer ikke")
                gem(f, d)
                nye += 1
            except Exception as e:
                fejl += 1
                print(f"  FEJL {b[felt]}: {e}")
        print(f"\r{i} af {len(raekker)}", end="", flush=True)
    kendt = {b["id"] for b in raekker}
    samlet = raekker + [dict(b, slettet_i_album=True) for b in gamle if b["id"] not in kendt]
    tekst = json.dumps(samlet, ensure_ascii=False, indent=1).encode()
    gem(mappe / "billeder.json", tekst)
    gem(mappe / "historik" / f"billeder-{datetime.datetime.now():%Y-%m-%d-%H%M%S}.json", tekst)
    print(f"\nBackup {'med fejl' if fejl else 'færdig'}: {len(raekker)} billeder, {nye} nye filer, {fejl} fejl.")
    sys.exit(1 if fejl else 0)


def kontrol(mappe):
    alle = laes(mappe)
    if not alle:
        sys.exit("Der er ingen backup i mappen.")
    daarlige = [b for b in alle if not er_hel(mappe, b)]
    for b in daarlige:
        print("  MANGLER ELLER BESKADIGET:", b["storage_path"], b.get("title") or "")
    print(f"{len(alle) - len(daarlige)} af {len(alle)} originaler er hele.")
    sys.exit(1 if daarlige else 0)


def gendan(mappe):
    alle = [b for b in laes(mappe) if not b.get("slettet_i_album")]
    login()
    findes = {b["sha256"] for b in hent_raekker()}
    mangler, fejl = [b for b in alle if b["sha256"] not in findes], 0
    print(f"{len(mangler)} billeder mangler i albummet.")
    if not mangler or input("Skriv JA for at lægge dem tilbage: ").strip() != "JA":
        return
    for b in mangler:
        try:
            if not er_hel(mappe, b):
                raise ValueError("originalen mangler eller er beskadiget i backuppen")
            for felt in STIER:
                try:
                    kald("POST", f"/storage/v1/object/{BUCKET}/{urllib.parse.quote(b[felt])}", lokal(mappe, b[felt]).read_bytes(), b["mime_type"] if felt == "storage_path" else "image/jpeg")
                except urllib.error.HTTPError as e:
                    if e.code != 409 and b'"409"' not in e.read():
                        raise
            kald("POST", "/rest/v1/vilfred_billeder", {k: v for k, v in b.items() if k != "search_text"})
        except Exception as e:
            fejl += 1
            print(f"  FEJL {b['storage_path']}: {e}")
    print(f"{len(mangler) - fejl} billeder er lagt tilbage, {fejl} fejl.")
    sys.exit(1 if fejl else 0)


if __name__ == "__main__":
    valg = {"hent": hent, "kontrol": kontrol, "gendan": gendan}
    if len(sys.argv) != 3 or sys.argv[1] not in valg:
        sys.exit(__doc__)
    valg[sys.argv[1]](pathlib.Path(sys.argv[2]))

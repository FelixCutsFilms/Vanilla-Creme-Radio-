#!/usr/bin/env python3
"""Übernimmt die Sender der Mac-App in die Android-App.

Liest die Senderliste aus dem Speicher der installierten Mac-App (nur lesend)
und schreibt sie nach docs/my-stations.json. Der nächste Android-Build nimmt
die Datei mit, die App fügt neue Sender beim Start einmalig ein.
Die Datei steht in .gitignore und wird nicht veröffentlicht.
"""
import json
import shutil
import sqlite3
import sys
import tempfile
from pathlib import Path

APP_ID = "com.felixh.radio"
OUT = Path(__file__).resolve().parent.parent / "docs" / "my-stations.json"


def databases():
    lib = Path.home() / "Library"
    roots = [
        lib / "WebKit" / APP_ID,
        lib / "Containers" / APP_ID / "Data" / "Library" / "WebKit",
    ]
    found = []
    for root in roots:
        if root.exists():
            found += root.rglob("localstorage.sqlite3")
            found += root.rglob("*.localstorage")

    def changed(db):
        wal = Path(f"{db}-wal")
        return max(p.stat().st_mtime for p in (db, wal) if p.exists())

    return sorted(found, key=changed, reverse=True)


def read_stations(db):
    # Auf einer Kopie arbeiten: Die App könnte gerade laufen.
    with tempfile.TemporaryDirectory() as tmp:
        copy = Path(tmp) / "ls.sqlite3"
        for suffix in ("", "-wal"):
            source = Path(f"{db}{suffix}")
            if source.exists():
                shutil.copyfile(source, f"{copy}{suffix}")
        con = sqlite3.connect(copy)
        try:
            row = con.execute("SELECT value FROM ItemTable WHERE key = 'radio_stations'").fetchone()
        finally:
            con.close()
    if not row:
        return None
    raw = row[0]
    text = raw.decode("utf-16-le") if isinstance(raw, bytes) else raw
    return [
        {"name": s["name"], "url": s["url"], "genre": s.get("genre") or ""}
        for s in json.loads(text)
        if s.get("name") and s.get("url")
    ]


def main():
    for db in databases():
        try:
            stations = read_stations(db)
        except (sqlite3.Error, ValueError, KeyError, OSError) as e:
            print(f"Übersprungen: {db} ({e})", file=sys.stderr)
            continue
        if stations:
            OUT.write_text(json.dumps(stations, ensure_ascii=False, indent=1), encoding="utf-8")
            print(f"{len(stations)} Sender aus der Mac-App übernommen:")
            for s in stations:
                print(f"  - {s['name']}")
            return 0
    print("Keine Senderliste der Mac-App gefunden. Bitte schick mir diese Ausgabe:", file=sys.stderr)
    webkit = Path.home() / "Library" / "WebKit"
    try:
        for p in sorted(webkit.iterdir()):
            if "radio" in p.name.lower() or "tauri" in p.name.lower():
                print(f"  {p}", file=sys.stderr)
    except OSError as e:
        print(f"  {webkit}: {e}", file=sys.stderr)
    return 1


if __name__ == "__main__":
    sys.exit(main())

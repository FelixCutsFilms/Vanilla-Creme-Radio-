# Vanilla Creme Radio — Android-App (Tauri)

Die Android-App nutzt die mobile Oberfläche aus `docs/` und die Rust-Funktionen
aus `src-tauri/`. Netzwerkanfragen (Senderverzeichnis, DJ Sets, laufender
Titel) laufen über Rust, deshalb gibt es keine Browser-Beschränkungen:
HTTP-Sender spielen, DJ Sets laden, und der laufende Titel wird angezeigt.

Alle Schritte laufen auf dem Mac im Terminal, im Projektordner
(`/Users/felixh./Documents/12.Apps/RadioApp`).

## 1. Android Studio installieren

1. [Android Studio](https://developer.android.com/studio) herunterladen und installieren.
2. Android Studio öffnen → **More Actions → SDK Manager**.
3. Tab **SDK Platforms**: die neueste Android-Version anhaken.
4. Tab **SDK Tools**: anhaken:
   - Android SDK Build-Tools
   - Android SDK Command-line Tools
   - Android SDK Platform-Tools
   - NDK (Side by side)
5. **Apply** → herunterladen lassen.

## 2. Java 21 und Umgebungsvariablen

Die Android-Buildwerkzeuge (Gradle) laufen zuverlässig mit **Java 21**. Neuere
Versionen (z. B. Java 25) brechen mit „Unsupported class file major version 69" ab.

```bash
brew install --cask temurin@21
```

Diese Zeilen ans Ende von `~/.zshrc` anhängen (z. B. mit `open -e ~/.zshrc`):

```bash
export JAVA_HOME="$(/usr/libexec/java_home -v 21)"
export ANDROID_HOME="$HOME/Library/Android/sdk"
export NDK_HOME="$ANDROID_HOME/ndk/$(ls -1 $ANDROID_HOME/ndk | tail -1)"
```

Danach das Terminal schließen und neu öffnen.

## 3. Projekt einrichten (einmalig)

```bash
git pull
bash scripts/android-setup.sh
```

Das Skript installiert die Rust-Ziele für Android, erzeugt das Android-Projekt
unter `src-tauri/gen/android`, schaltet HTTP-Streams frei und übernimmt das
App-Icon. Das erzeugte
Projekt danach committen:

```bash
git add src-tauri/gen/android && git commit -m "Add generated Android project" && git push
```

## 4. App aufs Handy bringen

**Variante A — per USB direkt starten (zum Testen):**

1. Am Handy die Entwickleroptionen aktivieren: *Einstellungen → Über das Telefon →
   7× auf „Build-Nummer" tippen*. Dann *Entwickleroptionen → USB-Debugging* einschalten.
2. Handy per USB anschließen, die Abfrage am Handy bestätigen.
3. ```bash
   npm run tauri android dev
   ```

**Variante B — APK-Datei bauen und installieren:**

```bash
npm run tauri android build -- --apk --debug
```

Die APK liegt danach unter `src-tauri/gen/android/app/build/outputs/apk/`.
Aufs Handy kopieren (z. B. per Google Drive oder Mail) und öffnen. Android
fragt einmalig, ob Installationen aus dieser Quelle erlaubt sind.

## Sender aus der Mac-App mitnehmen

```bash
python3 scripts/sender-vom-mac.py
```

Danach wie gewohnt bauen. Neue Sender erscheinen in der App ganz oben. Das
Skript lässt sich vor jedem Build wiederholen, es kommen nur neue dazu.

## Gut zu wissen

- **App-Kennung:** Android nutzt `com.felixh.vanillacremeradio`
  (`src-tauri/tauri.android.conf.json`). Die Desktop-App behält
  `com.felixh.radio`, damit die dort gespeicherten Sender erhalten bleiben.
- **App-Icon:** Das Setup-Skript kopiert die Icons aus `src-tauri/icons/android/`
  ins Android-Projekt. Bei einem neuen Icon `npm run tauri icon pfad/zum/icon.png`
  ausführen, das schreibt direkt ins Android-Projekt.
- **Play Store:** Dafür braucht es später einen signierten Release-Build
  (`npm run tauri android build -- --aab`) mit eigenem Signaturschlüssel.
- **Nativer Player:** Auf Android spielt nicht der Webplayer, sondern Media3/
  ExoPlayer als Hintergrunddienst (`PlaybackService.kt`, `RadioPlayerPlugin.kt`
  in `src-tauri/gen/android/app/src/main/java/com/felixh/vanillacremeradio/`).
  Er spielt bei gesperrtem Bildschirm weiter, zeigt Steuerung in Benachrichtigung
  und Sperrbildschirm und liest den Songtitel aus demselben Stream.
- **Android-Projekt nicht neu erzeugen:** `src-tauri/gen/android` enthält diese
  eigenen Dateien. Ein erneutes `tauri android init` würde sie überschreiben.

# Wsparcie macOS — stan prac

Ten branch (`macos-support`) ma sprawić, żeby DotTinker działał **również na macOS**, a nie tylko na Linuksie. Nie jest to osobna „wersja na Maca”: kod pozostaje jeden, a różnice między systemami są obsłużone w kodzie przez `#[cfg(target_os = "...")]` i pole `"platforms"` w capabilities. Na Linuksie wszystko działa dokładnie tak jak na `main`.

Po zrobieniu punktów z listy „Do zrobienia” branch idzie przez PR do `main`, a ten plik można usunąć albo przenieść do `docs/`.

## Uruchomienie na Macu

```bash
# jednorazowo: Rust (https://rustup.rs)
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh

npm install
npm run tauri dev
```

Pierwsza kompilacja trwa kilka minut. Testy backendu: `cargo test --manifest-path src-tauri/Cargo.toml`.

## Co jest już zrobione

| Zmiana | Dlaczego |
|---|---|
| `src-tauri/icons/icon.icns` i `icon.ico` wygenerowane z `icon.png` (osobny commit) | Oba pliki były puste (0 bajtów). Na Linuksie nikt tego nie zauważył, bo używane są PNG-i, ale na Macu w trybie dev Tauri ładuje `.icns` jako ikonę w Docku i aplikacja crashowała na starcie (`creating icon`). |
| `"macOS"` dodane do `platforms` w `src-tauri/capabilities/default.json` | Bez tego na Macu frontend nie dostaje uprawnienia `core:event:allow-listen` i skaner kończy się błędem `event.listen not allowed`. |
| Operacje na plikach macOS w `src-tauri/src/file_session.rs` | Deskryptory katalogów i `openat`/`renameatx_np`/`unlinkat` utrzymują operacje w katalogu, który został sprawdzony; zamiana i usuwanie weryfikują przeniesiony plik przed usunięciem. Flagi plików są zachowywane, a flagi blokujące zmianę lub usunięcie powodują odmowę zapisu. |

Zgłoszony przed tymi zmianami stan testów na Macu: 11 testów `file_session` przechodzi, a 4 testy skanera nie przechodzą (patrz punkt 3). Ten PR dodaje dwa testy macOS-only weryfikujące zachowanie flag; wymagają uruchomienia na macOS.

## Do zrobienia

### 1. Bezpieczny zapis plików na macOS (zaimplementowany; wymaga testu natywnego)

Zapis, tworzenie kopii i usuwanie kopii używają deskryptora otwartego katalogu oraz nazw względnych (`openat`, `renameatx_np`, `unlinkat`), więc zmiana ścieżki katalogu nie przekieruje operacji. Pliki tymczasowe mają losowe nazwy i są tworzone z `O_EXCL | O_NOFOLLOW`. Zapis atomowo zamienia plik docelowy z plikiem tymczasowym, sprawdza przeniesiony plik względem zapisanej tożsamości i treści, a przy niezgodności próbuje cofnąć zamianę. Usuwanie kopii najpierw przenosi ją do unikalnej nazwy kwarantanny i weryfikuje tożsamość oraz treść przed `unlinkat`.

Flagi uniemożliwiające bezpieczną zamianę lub usunięcie (`UF_IMMUTABLE`, `UF_APPEND`, `SF_IMMUTABLE`, `SF_APPEND`, `SF_NOUNLINK`) są odrzucane. Pozostałe flagi są kopiowane na plik tymczasowy i sprawdzane; zapis kończy się błędem, jeśli system nie pozwala ich zachować. Testy na macOS powinny potwierdzić zachowanie flag i działanie `RENAME_SWAP` na obsługiwanych systemach plików.

### 2. Skaner: lokalizacje konfiguracji na macOS

**Problem:** `scanner.rs` przeszukuje głównie linuksowe lokalizacje (`~/.config`, `/etc`, sandboxy Flatpak/Snap itd.). Na Macu wyników będzie mniej.

**Do zrobienia:**

- dodać `~/Library/Application Support/` (np. VS Code, Zed, iTerm2 i inne);
- `~/Library/Preferences/` zawiera głównie binarne `.plist`, których nie edytujemy jako UTF-8. Trzeba zdecydować, czy je pomijać, czy pokazywać jako tylko do odczytu;
- `/etc` na macOS to link do `/private/etc`, więc trzeba uważać na duplikaty i kanonizację ścieżek;
- wiele narzędzi CLI na Macu nadal używa `~/.config` i plików w `~`, więc to zostaje bez zmian.

### 3. Testy skanera na macOS

Nie przechodzą 4 testy (to różnice środowiska, nie błędy aplikacji):

- `reports_non_utf8_paths_and_dangling_links`: APFS nie pozwala tworzyć nazw plików, które nie są poprawnym UTF-8 (`Illegal byte sequence`). Część z nazwą nie-UTF-8 trzeba wyłączyć na macOS (`#[cfg(target_os = "linux")]`);
- `discovers_new_guided_formats_even_when_empty`, `discovers_empty_terminal_files_and_structured_configs`, `discovers_user_sandbox_and_system_candidates_and_filters_non_config`: najpewniej katalog tymczasowy `/var/...` na macOS to symlink do `/private/var/...`, więc porównania ścieżek się nie zgadzają. Trzeba kanonizować oczekiwane ścieżki w testach.

### 4. CI na macOS

**Problem:** `.github/workflows/ci.yml` uruchamia testy tylko na `ubuntu-24.04`, więc nic nie pilnuje, żeby kod nadal kompilował się na Macu.

**Do zrobienia:** dodać job (albo `matrix`) na `macos-latest` z tymi samymi krokami (`npm ci`, `npm test`, `npm run build`, `cargo fmt --check`, `cargo test --locked`), bez kroku `apt-get`.

### 5. Ikona aplikacji

**Problem:** obecna ikona (`src-tauri/icons/icon.png`) to placeholder, czyli jednolity czerwony kwadrat 512×512. Widać go w Docku na Macu i w menu aplikacji na Linuksie.

**Do zrobienia:**

- przygotować właściwą ikonę: PNG **1024×1024** z przezroczystością (albo SVG). Na macOS ikony mają kształt zaokrąglonego kwadratu z marginesem; według szablonu Apple sama grafika zajmuje ok. 824×824 px na płótnie 1024×1024;
- wygenerować wszystkie rozmiary jednym poleceniem i zacommitować wynik:

  ```bash
  npx tauri icon sciezka/do/ikony-1024.png
  ```

  To nadpisze wszystkie pliki w `src-tauri/icons/` (PNG, `.icns`, `.ico`) dla obu systemów.

> Uwaga: Tauri wkompilowuje ikony w binarkę. Po podmianie ikon `cargo` może nie zauważyć zmiany i użyć starej binarki. Wtedy pomaga `cargo clean -p dottinker --manifest-path src-tauri/Cargo.toml`.

### 6. README

README opisuje DotTinker jako aplikację wyłącznie linuksową („Linux desktop app”, „Linux Configuration Discovery”, instrukcje tylko dla `.deb` itp.). Trzeba dopisać macOS: instalację z `.dmg`, wymagania i znane ograniczenia.

### 7. Wydawanie wersji na Maca (decyzja na później)

- **Podpis i notaryzacja:** bez konta Apple Developer (99 USD rocznie) aplikacji nie da się podpisać ani notaryzować. Użytkownicy zobaczą ostrzeżenie „nie można zweryfikować dewelopera” i będą musieli otworzyć ją przez prawy klik → Otwórz. Na wersje testowe to wystarczy, na „prawdziwe” wydanie raczej nie.
- **Intel i Apple Silicon:** `npm run tauri build -- --target universal-apple-darwin` buduje jedną paczkę na oba typy procesorów (wymaga `rustup target add x86_64-apple-darwin aarch64-apple-darwin`).
- **Release w CI:** obecny proces wydań jest pod Linuksa. Trzeba dodać budowanie `.dmg` na runnerze macOS i sumy kontrolne, tak jak dla paczek linuksowych.

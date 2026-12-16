// Příkazy pro okno appky: databáze, zálohy, výběr souboru a heslo. Výpočty i
// slučování jsou ve společném jádru (packages/core), šifra ve WebCrypto.

mod store;

use std::{collections::HashSet, fs, path::{Path, PathBuf}, sync::Mutex};

use serde_json::{Map, Value};
use tauri::{DragDropEvent, Emitter, Manager, State, WindowEvent};
use tauri_plugin_dialog::DialogExt;

use store::{text, Res, RunResult, Store};

const PACKAGE_MAX_BYTES: u64 = 2 * 1024 * 1024 * 1024;

// Okno smí číst jen soubory, které vybral člověk (dialog, dvojklik, přetažení).
// Ty z dvojkliku a přetažení čekají v `opened`, až si je okno vyzvedne.
#[derive(Default)]
struct Files {
    allowed: Mutex<HashSet<PathBuf>>,
    opened: Mutex<Vec<PathBuf>>,
}

impl Files {
    fn allow(&self, path: PathBuf) -> Res<String> {
        let name = path.to_string_lossy().into_owned();
        self.allowed.lock().map_err(text)?.insert(path);
        Ok(name)
    }

    fn take_opened(&self) -> Res<Vec<String>> {
        let opened = std::mem::take(&mut *self.opened.lock().map_err(text)?);
        // Jiné přípony okno jen ohlásí, číst je nesmí.
        opened.into_iter().map(|p| if is_package(&p) { self.allow(p) } else { Ok(p.to_string_lossy().into_owned()) }).collect()
    }
}

fn is_package(p: &Path) -> bool {
    p.extension().is_some_and(|e| e.eq_ignore_ascii_case("dprenos"))
}

fn hand_over(app: &tauri::AppHandle, paths: Vec<PathBuf>) {
    if paths.is_empty() {
        return;
    }
    if let Ok(mut opened) = app.state::<Files>().opened.lock() {
        opened.extend(paths);
    }
    let _ = app.emit("files-opened", ());
}

#[tauri::command(async)]
fn db_open(s: State<Store>, db: &str) -> Res<String> {
    s.open(db)
}

#[tauri::command(async)]
fn db_close(s: State<Store>, db: &str) -> Res<()> {
    s.close(db)
}

#[tauri::command(async)]
fn db_exec(s: State<Store>, db: &str, sql: &str) -> Res<()> {
    s.exec(db, sql)
}

#[tauri::command(async)]
fn db_run(s: State<Store>, db: &str, sql: &str, params: Vec<Value>) -> Res<RunResult> {
    s.run(db, sql, &params)
}

#[tauri::command(async)]
fn db_all(s: State<Store>, db: &str, sql: &str, params: Vec<Value>) -> Res<Vec<Map<String, Value>>> {
    s.all(db, sql, &params)
}

#[tauri::command(async)]
fn db_restore(s: State<Store>, db: &str, backup: &str) -> Res<()> {
    s.restore(db, backup)
}

#[tauri::command(async)]
fn backup_new(s: State<Store>, db: &str, name: &str) -> Res<String> {
    s.backup_new(db, name)
}

#[tauri::command(async)]
fn profile_remove(s: State<Store>, db: &str) -> Res<()> {
    s.remove(db)
}

#[tauri::command(async)]
fn pick_package(app: tauri::AppHandle, files: State<Files>) -> Res<Option<String>> {
    let picked = app
        .dialog()
        .file()
        .set_title("Vyber soubor z telefonu")
        .add_filter("Přenos z Docházky", &["dprenos"])
        .add_filter("Všechny soubory", &["*"])
        .blocking_pick_file();
    match picked {
        Some(p) => files.allow(p.into_path().map_err(text)?).map(Some),
        None => Ok(None),
    }
}

// Soubory z dvojkliku v Průzkumníku a z přetažení do okna.
#[tauri::command]
fn opened_files(files: State<Files>) -> Res<Vec<String>> {
    files.take_opened()
}

#[tauri::command(async)]
fn file_read(files: State<Files>, path: &str) -> Res<tauri::ipc::Response> {
    let path = PathBuf::from(path);
    if !files.allowed.lock().map_err(text)?.contains(&path) {
        return Err("Soubor nebyl vybraný.".into());
    }
    if fs::metadata(&path).map_err(|_| "Soubor nejde otevřít. Není přesunutý nebo smazaný?")?.len() > PACKAGE_MAX_BYTES {
        return Err("Soubor je moc velký.".into());
    }
    Ok(tauri::ipc::Response::new(fs::read(&path).map_err(text)?))
}

// Hesla pro přenos ve Správci přihlašovacích údajů Windows.
fn credential() -> Res<keyring::Entry> {
    keyring::Entry::new("Dochazka", "heslo-pro-prenos").map_err(text)
}

#[tauri::command(async)]
fn secret_get() -> Res<Option<String>> {
    match credential()?.get_password() {
        Ok(v) => Ok(Some(v)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(text(e)),
    }
}

#[tauri::command(async)]
fn secret_set(value: Option<String>) -> Res<()> {
    match value {
        Some(v) => credential()?.set_password(&v).map_err(text),
        None => match credential()?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(e) => Err(text(e)),
        },
    }
}

fn files_in(args: impl IntoIterator<Item = String>) -> Vec<PathBuf> {
    args.into_iter().skip(1).map(PathBuf::from).filter(|p| p.is_file()).collect()
}

pub fn run() {
    tauri::Builder::default()
        // Druhé spuštění jen předá soubor první appce - dvě by si psaly do stejné databáze.
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.set_focus();
            }
            hand_over(app, files_in(args));
        }))
        .on_window_event(|window, event| {
            let WindowEvent::DragDrop(drag) = event else { return };
            let app = window.app_handle();
            match drag {
                DragDropEvent::Enter { paths, .. } => {
                    let _ = app.emit("files-dragged", !paths.is_empty());
                }
                DragDropEvent::Drop { paths, .. } => {
                    let _ = app.emit("files-dragged", false);
                    hand_over(app, paths.clone());
                }
                DragDropEvent::Leave => {
                    let _ = app.emit("files-dragged", false);
                }
                _ => {}
            }
        })
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            // DOCHAZKA_SLOZKA: jiná složka s daty (zkoušení bez skutečných dat).
            let root = match std::env::var_os("DOCHAZKA_SLOZKA") {
                Some(dir) => PathBuf::from(dir),
                None => app.path().data_dir()?.join("Dochazka"),
            };
            fs::create_dir_all(&root)?;
            app.manage(Store::new(root));
            app.manage(Files { opened: Mutex::new(files_in(std::env::args())), ..Default::default() });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            db_open, db_close, db_exec, db_run, db_all, db_restore, backup_new, profile_remove, pick_package, opened_files, file_read, secret_get, secret_set
        ])
        .run(tauri::generate_context!())
        .expect("Docházku se nepodařilo spustit");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn okno_smi_cist_jen_balicky() {
        let files = Files::default();
        files.opened.lock().unwrap().extend(["a/1.DPRENOS", "a/zaloha.dochazka", "a/foto.jpg"].map(PathBuf::from));
        assert_eq!(files.take_opened().unwrap(), ["a/1.DPRENOS", "a/zaloha.dochazka", "a/foto.jpg"]);
        assert_eq!(*files.allowed.lock().unwrap(), HashSet::from([PathBuf::from("a/1.DPRENOS")]));
        assert!(files.take_opened().unwrap().is_empty());
    }
}
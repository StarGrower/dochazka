// Příkazy pro okno appky: databáze, zálohy, výběr souboru a heslo. Výpočty i
// slučování jsou ve společném jádru (packages/core), šifra ve WebCrypto.

mod store;

use std::{collections::HashSet, fs, path::PathBuf, sync::Mutex};

use serde_json::{Map, Value};
use tauri::{Emitter, Manager, State};
use tauri_plugin_dialog::DialogExt;

use store::{text, Res, RunResult, Store};

const PACKAGE_MAX_BYTES: u64 = 2 * 1024 * 1024 * 1024;

// Okno smí číst jen soubory, které vybral člověk (dialog, dvojklik).
#[derive(Default)]
struct Files {
    allowed: Mutex<HashSet<PathBuf>>,
    opened: Mutex<Option<PathBuf>>,
}

impl Files {
    fn allow(&self, path: PathBuf) -> Res<String> {
        let name = path.to_string_lossy().into_owned();
        self.allowed.lock().map_err(text)?.insert(path);
        Ok(name)
    }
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

// Soubor, na který člověk poklepal v Průzkumníku.
#[tauri::command]
fn opened_package(files: State<Files>) -> Res<Option<String>> {
    match files.opened.lock().map_err(text)?.take() {
        Some(p) => files.allow(p).map(Some),
        None => Ok(None),
    }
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

fn package_in(args: impl IntoIterator<Item = String>) -> Option<PathBuf> {
    args.into_iter().skip(1).map(PathBuf::from).find(|p| p.is_file())
}

pub fn run() {
    tauri::Builder::default()
        // Druhé spuštění jen předá soubor první appce - dvě by si psaly do stejné databáze.
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.set_focus();
            }
            if let Some(p) = package_in(args) {
                if let Ok(path) = app.state::<Files>().allow(p) {
                    let _ = app.emit("open-package", path);
                }
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            // DOCHAZKA_SLOZKA: jiná složka s daty (zkoušení bez skutečných dat).
            let root = match std::env::var_os("DOCHAZKA_SLOZKA") {
                Some(dir) => PathBuf::from(dir),
                None => app.path().data_dir()?.join("Dochazka"),
            };
            fs::create_dir_all(&root)?;
            app.manage(Store::new(root));
            app.manage(Files { opened: Mutex::new(package_in(std::env::args())), ..Default::default() });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            db_open, db_close, db_exec, db_run, db_all, db_restore, backup_new, profile_remove, pick_package, opened_package, file_read, secret_get, secret_set
        ])
        .run(tauri::generate_context!())
        .expect("Docházku se nepodařilo spustit");
}

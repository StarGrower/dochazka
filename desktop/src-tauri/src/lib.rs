// Příkazy pro okno appky: databáze, zálohy, výběr souboru a heslo. Výpočty i
// slučování jsou ve společném jádru (packages/core), šifra ve WebCrypto.

mod hello;
mod pdf;
mod store;

use std::{collections::HashSet, fs, os::windows::process::CommandExt, path::{Path, PathBuf}, sync::Mutex};

use base64::{engine::general_purpose::STANDARD as BASE64, Engine};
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
    // Kam smí okno zapisovat: soubory a složky, které člověk vybral.
    writable: Mutex<HashSet<PathBuf>>,
}

impl Files {
    fn allow(&self, path: PathBuf) -> Res<String> {
        let name = path.to_string_lossy().into_owned();
        self.allowed.lock().map_err(text)?.insert(path);
        Ok(name)
    }

    fn allow_writing(&self, path: PathBuf) -> Res<String> {
        let name = path.to_string_lossy().into_owned();
        self.writable.lock().map_err(text)?.insert(path);
        Ok(name)
    }

    fn may_write(&self, path: &Path) -> Res<bool> {
        let writable = self.writable.lock().map_err(text)?;
        Ok(writable.contains(path) || path.parent().is_some_and(|dir| writable.contains(dir)))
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

// Kam uložit nový soubor; přepsání už existujícího potvrzuje okno Windows.
#[tauri::command(async)]
fn pick_save(app: tauri::AppHandle, files: State<Files>, name: &str) -> Res<Option<String>> {
    let extension = Path::new(name).extension().and_then(|e| e.to_str()).unwrap_or("*");
    let label = match extension {
        "dprenos" => "Přenos z Docházky",
        "pdf" => "PDF",
        "xlsx" => "Excel",
        "zip" => "ZIP",
        "csv" => "CSV",
        _ => "Soubor",
    };
    match app.dialog().file().set_title("Uložit").set_file_name(name).add_filter(label, &[extension]).blocking_save_file() {
        Some(p) => files.allow_writing(p.into_path().map_err(text)?).map(Some),
        None => Ok(None),
    }
}

#[tauri::command(async)]
fn pick_folder(app: tauri::AppHandle, files: State<Files>) -> Res<Option<String>> {
    match app.dialog().file().set_title("Vyber složku").blocking_pick_folder() {
        Some(p) => files.allow_writing(p.into_path().map_err(text)?).map(Some),
        None => Ok(None),
    }
}

// Obsah jde v těle požadavku, cesta v hlavičce (base64, hlavička neumí češtinu).
#[tauri::command(async)]
fn file_write(files: State<Files>, request: tauri::ipc::Request<'_>) -> Res<String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else { return Err("Chybí obsah souboru.".into()) };
    let encoded = request.headers().get("cesta").and_then(|v| v.to_str().ok()).ok_or("Chybí cesta.")?;
    let path = PathBuf::from(String::from_utf8(BASE64.decode(encoded).map_err(text)?).map_err(text)?);
    write_chosen(&files, &path, bytes)
}

// Nejdřív vedle a pak přejmenovat: nedopsaný soubor nikdy nevypadá jako hotový.
// Přepsat smí jen soubor, který člověk sám potvrdil; ve vybrané složce přidá číslo.
fn write_chosen(files: &Files, path: &Path, bytes: &[u8]) -> Res<String> {
    if !files.may_write(path)? {
        return Err("Sem appka zapisovat nesmí.".into());
    }
    let confirmed = files.writable.lock().map_err(text)?.contains(path);
    let path = &if confirmed { path.to_path_buf() } else { free_name(path) };
    let mut part = path.as_os_str().to_owned();
    part.push(".cast");
    let part = PathBuf::from(part);
    fs::write(&part, bytes).and_then(|()| fs::rename(&part, path)).map_err(|e| {
        let _ = fs::remove_file(&part);
        format!("Soubor se nepodařilo uložit. Není otevřený v jiném programu? ({e})")
    })?;
    Ok(path.to_string_lossy().into_owned())
}

// "Faktura.pdf" -> "Faktura (2).pdf", když už tam je.
fn free_name(path: &Path) -> PathBuf {
    let part = |p: Option<&std::ffi::OsStr>| p.unwrap_or_default().to_string_lossy().into_owned();
    let (stem, extension) = (part(path.file_stem()), part(path.extension()));
    let mut free = path.to_path_buf();
    let mut n = 1;
    while free.exists() {
        n += 1;
        free = path.with_file_name(format!("{stem} ({n}).{extension}"));
    }
    free
}

// PDF z HTML jako data; na disk se dostane až přes file_write.
#[tauri::command(async)]
fn pdf_make(app: tauri::AppHandle, html: String, width: f64, height: f64) -> Res<tauri::ipc::Response> {
    pdf::make(&app, html, width, height).map(tauri::ipc::Response::new)
}

// Ukáže uložený soubor v Průzkumníku.
#[tauri::command(async)]
fn file_show(files: State<Files>, path: &str) -> Res<()> {
    let path = PathBuf::from(path);
    if !files.may_write(&path)? || !path.exists() {
        return Err("Soubor už tam není.".into());
    }
    std::process::Command::new("explorer").raw_arg(format!("/select,\"{}\"", path.display())).spawn().map_err(text)?;
    Ok(())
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

#[tauri::command(async)]
fn hello_available() -> bool {
    hello::available()
}

#[tauri::command(async)]
fn hello_verify(window: tauri::WebviewWindow) -> Res<bool> {
    hello::verify(window.hwnd().map_err(text)?)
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
        .register_uri_scheme_protocol(pdf::SCHEME, |context, _| pdf::serve(context.app_handle()))
        .manage(pdf::Printer::default())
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
            db_open, db_close, db_exec, db_run, db_all, db_restore, backup_new, profile_remove, pick_package, pick_save, pick_folder, file_write, file_show, pdf_make, opened_files, file_read, secret_get, secret_set, hello_available, hello_verify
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

    #[test]
    fn okno_zapisuje_jen_kam_clovek_vybral() {
        let dir = std::env::temp_dir().join(format!("dochazka-test-zapis-{}", std::process::id()));
        fs::create_dir_all(dir.join("jinam")).unwrap();
        let files = Files::default();
        let target = dir.join("Žluťoučký kůň.pdf");
        assert!(write_chosen(&files, &target, b"x").is_err());
        files.allow_writing(dir.clone()).unwrap();
        write_chosen(&files, &target, b"a").unwrap();
        let second = write_chosen(&files, &target, b"b").unwrap();
        assert!(second.ends_with("Žluťoučký kůň (2).pdf"));
        assert_eq!(fs::read(&target).unwrap(), b"a");
        files.allow_writing(target.clone()).unwrap();
        write_chosen(&files, &target, b"bc").unwrap();
        assert_eq!(fs::read(&target).unwrap(), b"bc");
        assert!(write_chosen(&files, &dir.join("jinam").join("y.pdf"), b"x").is_err());
        assert!(write_chosen(&files, &dir.join("jinam").join("..").join("..").join("y.pdf"), b"x").is_err());
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 3); // žádný zbytek .cast
        fs::remove_dir_all(&dir).unwrap();
    }
}
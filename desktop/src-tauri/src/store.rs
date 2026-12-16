// Databáze na disku: %APPDATA%\Dochazka\spolecne.db a lide\<uuid>\dochazka.db.
// Na každý soubor jedno připojení, transakce řadí za sebe appka (platform.ts).

use std::{collections::HashMap, fs, path::PathBuf, sync::Mutex};

use base64::{engine::general_purpose::STANDARD, Engine};
use rusqlite::{types::{Value as Sql, ValueRef}, Connection};
use serde::Serialize;
use serde_json::{json, Map, Value};

pub type Res<T> = Result<T, String>;

const BACKUPS_KEPT: usize = 20;

pub fn text<E: std::fmt::Display>(e: E) -> String {
    e.to_string()
}

// Cesty s lomítky /, jádro je tak čeká i na Windows.
fn slashes(p: &std::path::Path) -> String {
    p.to_string_lossy().replace('\\', "/")
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RunResult {
    last_insert_row_id: i64,
    changes: u64,
}

pub struct Store {
    root: PathBuf,
    open: Mutex<HashMap<String, Connection>>,
}

fn is_person(db: &str) -> bool {
    db.len() == 32 && db.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

fn to_sql(v: &Value) -> Res<Sql> {
    Ok(match v {
        Value::Null => Sql::Null,
        Value::Bool(b) => Sql::Integer(*b as i64),
        Value::Number(n) => match n.as_i64() {
            Some(i) => Sql::Integer(i),
            None => Sql::Real(n.as_f64().ok_or("Neplatné číslo.")?),
        },
        Value::String(s) => Sql::Text(s.clone()),
        Value::Object(o) => match o.get("$b").and_then(Value::as_str) {
            Some(b) => Sql::Blob(STANDARD.decode(b).map_err(text)?),
            None => return Err("Neplatná hodnota.".into()),
        },
        Value::Array(_) => return Err("Neplatná hodnota.".into()),
    })
}

fn from_sql(v: ValueRef) -> Value {
    match v {
        ValueRef::Null => Value::Null,
        ValueRef::Integer(i) => json!(i),
        ValueRef::Real(f) => json!(f),
        ValueRef::Text(t) => json!(String::from_utf8_lossy(t)),
        ValueRef::Blob(b) => json!({ "$b": STANDARD.encode(b) }),
    }
}

impl Store {
    pub fn new(root: PathBuf) -> Self {
        Store { root, open: Mutex::new(HashMap::new()) }
    }

    // Jméno databáze jde z okna appky, proto se z něj nikdy neskládá cesta bez kontroly.
    fn path(&self, db: &str) -> Res<PathBuf> {
        match db {
            "spolecne" => Ok(self.root.join("spolecne.db")),
            _ if is_person(db) => Ok(self.root.join("lide").join(db).join("dochazka.db")),
            _ => Err("Neplatný profil.".into()),
        }
    }

    fn with<T>(&self, db: &str, f: impl FnOnce(&Connection) -> rusqlite::Result<T>) -> Res<T> {
        let open = self.open.lock().map_err(text)?;
        f(open.get(db).ok_or("Databáze není otevřená.")?).map_err(text)
    }

    pub fn open(&self, db: &str) -> Res<String> {
        let path = self.path(db)?;
        fs::create_dir_all(path.parent().unwrap()).map_err(text)?;
        let mut open = self.open.lock().map_err(text)?;
        if !open.contains_key(db) {
            let c = Connection::open(&path).map_err(text)?;
            // Stejně jako v telefonu (přibalená SQLite má kontrolu odkazů zapnutou).
            c.execute_batch("PRAGMA foreign_keys = OFF; PRAGMA busy_timeout = 5000;").map_err(text)?;
            open.insert(db.into(), c);
        }
        Ok(slashes(&path))
    }

    pub fn close(&self, db: &str) -> Res<()> {
        if let Some(c) = self.open.lock().map_err(text)?.remove(db) {
            c.close().map_err(|(_, e)| text(e))?;
        }
        Ok(())
    }

    pub fn exec(&self, db: &str, sql: &str) -> Res<()> {
        self.with(db, |c| c.execute_batch(sql))
    }

    pub fn run(&self, db: &str, sql: &str, params: &[Value]) -> Res<RunResult> {
        let params = params.iter().map(to_sql).collect::<Res<Vec<_>>>()?;
        self.with(db, |c| {
            let changes = c.execute(sql, rusqlite::params_from_iter(params))? as u64;
            Ok(RunResult { last_insert_row_id: c.last_insert_rowid(), changes })
        })
    }

    pub fn all(&self, db: &str, sql: &str, params: &[Value]) -> Res<Vec<Map<String, Value>>> {
        let params = params.iter().map(to_sql).collect::<Res<Vec<_>>>()?;
        self.with(db, |c| {
            let mut stmt = c.prepare(sql)?;
            let names: Vec<String> = stmt.column_names().into_iter().map(String::from).collect();
            let mut rows = stmt.query(rusqlite::params_from_iter(params))?;
            let mut out = Vec::new();
            while let Some(row) = rows.next()? {
                let mut m = Map::new();
                for (i, n) in names.iter().enumerate() {
                    m.insert(n.clone(), from_sql(row.get_ref(i)?));
                }
                out.push(m);
            }
            Ok(out)
        })
    }

    fn backups(&self, db: &str) -> Res<PathBuf> {
        if !is_person(db) {
            return Err("Neplatný profil.".into());
        }
        Ok(self.root.join("zalohy").join(db))
    }

    // Cesta pro novou zálohu; nejstarší nad limit smaže (jména začínají datem).
    pub fn backup_new(&self, db: &str, name: &str) -> Res<String> {
        if name.is_empty() || !name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-') {
            return Err("Neplatný název zálohy.".into());
        }
        let dir = self.backups(db)?;
        fs::create_dir_all(&dir).map_err(text)?;
        let mut files: Vec<PathBuf> = fs::read_dir(&dir)
            .map_err(text)?
            .filter_map(|f| f.ok().map(|f| f.path()))
            .filter(|p| p.extension().is_some_and(|e| e == "db"))
            .collect();
        files.sort();
        let extra = (files.len() + 1).saturating_sub(BACKUPS_KEPT);
        for f in files.iter().take(extra) {
            fs::remove_file(f).map_err(text)?;
        }
        Ok(slashes(&dir.join(format!("{name}.db"))))
    }

    pub fn restore(&self, db: &str, backup: &str) -> Res<()> {
        let dir = self.backups(db)?;
        let file = PathBuf::from(backup);
        if !file.is_file() {
            return Err("Záloha už neexistuje.".into());
        }
        if file.canonicalize().map_err(text)?.parent() != Some(dir.canonicalize().map_err(text)?.as_path()) {
            return Err("Neplatná záloha.".into());
        }
        self.close(db)?;
        let path = self.path(db)?;
        // Nejdřív celá kopie vedle, teprve pak výměna - výpadek uprostřed nic nezničí.
        let fresh = path.with_extension("nova");
        fs::copy(&file, &fresh).map_err(text)?;
        for end in ["db-wal", "db-shm"] {
            let f = path.with_extension(end);
            if f.exists() {
                fs::remove_file(f).map_err(text)?;
            }
        }
        fs::rename(&fresh, &path).map_err(text)
    }

    pub fn remove(&self, db: &str) -> Res<()> {
        if !is_person(db) {
            return Err("Neplatný profil.".into());
        }
        self.close(db)?;
        let dir = self.root.join("lide").join(db);
        if dir.exists() {
            fs::remove_dir_all(dir).map_err(text)?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const ME: &str = "0123456789abcdef0123456789abcdef";

    fn store(name: &str) -> Store {
        let root = std::env::temp_dir().join(format!("dochazka-test-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        Store::new(root)
    }

    #[test]
    fn hodnoty_projdou_beze_zmeny() {
        let s = store("hodnoty");
        s.open(ME).unwrap();
        s.exec(ME, "CREATE TABLE t (a REAL, b TEXT, c BLOB, d INTEGER)").unwrap();
        // čísla tak, jak přijdou z okna appky
        for n in ["31.4159265", "-41.271828182845905", "0.1", "8.7", "49.123456789012344", "1e-7"] {
            let v: Value = serde_json::from_str(n).unwrap();
            s.run(ME, "INSERT INTO t (a) VALUES (?)", &[v]).unwrap();
            let back = s.all(ME, "SELECT a FROM t ORDER BY rowid DESC LIMIT 1", &[]).unwrap();
            assert_eq!(back[0]["a"].as_f64().unwrap().to_bits(), n.parse::<f64>().unwrap().to_bits(), "{n}");
        }
        let r = s.run(ME, "INSERT INTO t VALUES (?, ?, ?, ?)", &[json!(8), json!("Žluťoučký"), json!({ "$b": "AAEC/w==" }), Value::Null]).unwrap();
        assert_eq!((r.last_insert_row_id, r.changes), (7, 1));
        let row = &s.all(ME, "SELECT b, c, d FROM t WHERE rowid = ?", &[json!(7)]).unwrap()[0];
        assert_eq!(Value::Object(row.clone()), json!({ "b": "Žluťoučký", "c": { "$b": "AAEC/w==" }, "d": null }));
        assert_eq!(s.all(ME, "PRAGMA foreign_keys", &[]).unwrap()[0]["foreign_keys"], json!(0));
    }

    #[test]
    fn zaloha_a_obnova() {
        let s = store("zaloha");
        s.open(ME).unwrap();
        s.exec(ME, "PRAGMA journal_mode = WAL; CREATE TABLE t (a); INSERT INTO t VALUES ('puvodni')").unwrap();
        let backup = s.backup_new(ME, "2026-12-16-pred-nactenim").unwrap();
        s.exec(ME, &format!("VACUUM INTO '{backup}'")).unwrap();
        s.exec(ME, "UPDATE t SET a = 'novy'").unwrap();
        s.restore(ME, &backup).unwrap();
        s.open(ME).unwrap();
        assert_eq!(s.all(ME, "SELECT a FROM t", &[]).unwrap()[0]["a"], json!("puvodni"));
        // cizí soubor jako záloha ne
        let other = s.root.join("lide").join(ME).join("dochazka.db");
        assert!(s.restore(ME, other.to_str().unwrap()).is_err());
        assert!(s.restore(ME, "neexistuje.db").is_err());
        // drží se jen posledních 20
        for i in 10..40 {
            let p = s.backup_new(ME, &format!("2027-01-{i}")).unwrap();
            fs::write(p, "x").unwrap();
        }
        assert_eq!(fs::read_dir(s.backups(ME).unwrap()).unwrap().count(), BACKUPS_KEPT);
        s.remove(ME).unwrap();
        assert!(!s.path(ME).unwrap().exists());
    }

    #[test]
    fn jmeno_profilu_nesmi_byt_cesta() {
        let s = store("cesty");
        for bad in ["", "..", "../../x", "0123456789ABCDEF0123456789ABCDEF", "C:\\x"] {
            assert!(s.open(bad).is_err() && s.remove(bad).is_err(), "{bad}");
        }
        assert!(s.remove("spolecne").is_err());
        assert!(s.backup_new(ME, "../x").is_err());
    }
}

// HTML -> PDF přes WebView2 (stejné jádro jako okno appky). Stránka se
// načte do neviditelného okna z paměti a PDF se vrátí jako data, takže na
// disku nezůstane žádná dočasná kopie.

use std::{sync::{mpsc, Mutex}, time::Duration};

use tauri::{http::Response, webview::PageLoadEvent, AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};
use webview2_com::{
    Microsoft::Web::WebView2::Win32::{ICoreWebView2Environment6, ICoreWebView2PrintSettings, ICoreWebView2_16},
    PrintToPdfStreamCompletedHandler,
};
use windows::{core::Interface, Win32::System::Com::{IStream, STREAM_SEEK_SET}};

use crate::store::{text, Res};

pub const SCHEME: &str = "tisk";
const WINDOW: &str = "pdf";
const TIMEOUT: Duration = Duration::from_secs(60);

#[derive(Default)]
pub struct Printer {
    page: Mutex<Vec<u8>>,
    one_at_a_time: Mutex<()>,
}

// Obsah jen z textu samotného: žádné skripty ani síť.
pub fn serve(app: &AppHandle) -> Response<Vec<u8>> {
    let body = app.state::<Printer>().page.lock().map(|p| p.clone()).unwrap_or_default();
    Response::builder()
        .header("Content-Type", "text/html; charset=utf-8")
        .header("Cache-Control", "no-store")
        .header("Content-Security-Policy", "default-src 'none'; img-src data:; font-src data:; style-src 'unsafe-inline'")
        .body(body)
        .unwrap_or_default()
}

// Šířka a výška v bodech (1/72 palce); okraje má stránka v CSS.
pub fn make(app: &AppHandle, html: String, width: f64, height: f64) -> Res<Vec<u8>> {
    let printer = app.state::<Printer>();
    let _one = printer.one_at_a_time.lock().map_err(text)?;
    *printer.page.lock().map_err(text)? = html.into_bytes();
    let done = print(app, width, height);
    if let Some(w) = app.get_webview_window(WINDOW) {
        let _ = w.destroy();
    }
    if let Ok(mut page) = printer.page.lock() {
        page.clear();
    }
    done
}

fn print(app: &AppHandle, width: f64, height: f64) -> Res<Vec<u8>> {
    let (loaded, wait_loaded) = mpsc::channel();
    let url = format!("{SCHEME}://localhost/").parse().map_err(text)?;
    let window = WebviewWindowBuilder::new(app, WINDOW, WebviewUrl::CustomProtocol(url))
        .visible(false)
        .focused(false)
        .skip_taskbar(true)
        .on_page_load(move |_, p| {
            if p.event() == PageLoadEvent::Finished {
                let _ = loaded.send(());
            }
        })
        .build()
        .map_err(text)?;
    wait_loaded.recv_timeout(TIMEOUT).map_err(|_| "Stránka pro PDF se nenačetla.")?;

    let (result, wait_result) = mpsc::channel::<Res<Vec<u8>>>();
    let failed = result.clone();
    window
        .with_webview(move |view| {
            // SAFETY: běží v hlavním vlákně okna, rozhraní WebView2 se jinde nepoužije.
            let started = unsafe {
                (|| -> windows::core::Result<()> {
                    let environment: ICoreWebView2Environment6 = view.environment().cast()?;
                    let settings = environment.CreatePrintSettings()?;
                    set_up(&settings, width, height)?;
                    let page: ICoreWebView2_16 = view.controller().CoreWebView2()?.cast()?;
                    page.PrintToPdfStream(
                        &settings,
                        &PrintToPdfStreamCompletedHandler::create(Box::new(move |status, stream| {
                            let pdf = match (status, stream) {
                                (Ok(()), Some(s)) => read_all(&s).map_err(text),
                                (Err(e), _) => Err(text(e)),
                                (Ok(()), None) => Err("PDF je prázdné.".to_string()),
                            };
                            let _ = result.send(pdf);
                            Ok(())
                        })),
                    )
                })()
            };
            if let Err(e) = started {
                let _ = failed.send(Err(format!("Windows PDF nevytvořily. Pomůže aktualizace Microsoft Edge WebView2. ({e})")));
            }
        })
        .map_err(text)?;
    wait_result.recv_timeout(TIMEOUT).map_err(|_| "Tvorba PDF trvala moc dlouho.")?
}

unsafe fn set_up(s: &ICoreWebView2PrintSettings, width: f64, height: f64) -> windows::core::Result<()> {
    s.SetPageWidth(width / 72.0)?;
    s.SetPageHeight(height / 72.0)?;
    s.SetMarginTop(0.0)?;
    s.SetMarginRight(0.0)?;
    s.SetMarginBottom(0.0)?;
    s.SetMarginLeft(0.0)?;
    s.SetShouldPrintBackgrounds(true)?;
    s.SetShouldPrintHeaderAndFooter(false)
}

fn read_all(stream: &IStream) -> windows::core::Result<Vec<u8>> {
    let mut out = Vec::new();
    let mut part = vec![0u8; 256 * 1024];
    // SAFETY: zapisuje se jen do `part`, nejvýš jeho délka.
    unsafe {
        stream.Seek(0, STREAM_SEEK_SET, None)?;
        loop {
            let mut read = 0u32;
            stream.Read(part.as_mut_ptr().cast(), part.len() as u32, Some(&mut read)).ok()?;
            if read == 0 {
                return Ok(out);
            }
            out.extend_from_slice(&part[..read as usize]);
        }
    }
}

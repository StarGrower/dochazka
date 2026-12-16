// Bez okna příkazové řádky.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    dochazka_lib::run()
}

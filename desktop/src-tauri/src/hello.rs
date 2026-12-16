// Windows Hello (obličej, otisk nebo PIN) pro zámek appky.

use windows::{
    core::{factory, HSTRING},
    Security::Credentials::UI::{UserConsentVerificationResult as Outcome, UserConsentVerifier, UserConsentVerifierAvailability},
    Win32::{Foundation::HWND, System::WinRT::IUserConsentVerifierInterop},
};
use windows_future::IAsyncOperation;

use crate::store::{text, Res};

pub fn available() -> bool {
    UserConsentVerifier::CheckAvailabilityAsync().and_then(|o| o.join()).is_ok_and(|a| a == UserConsentVerifierAvailability::Available)
}

// Ok(false) = člověk okno zavřel. Okno Windows patří k oknu appky, jinak by se otevřelo za ním.
pub fn verify(window: HWND) -> Res<bool> {
    let interop = factory::<UserConsentVerifier, IUserConsentVerifierInterop>().map_err(text)?;
    // SAFETY: okno appky žije déle než dotaz, volá se z jejího příkazu.
    let asked: IAsyncOperation<Outcome> = unsafe { interop.RequestVerificationForWindowAsync(window, &HSTRING::from("Odemknout Docházku")) }.map_err(text)?;
    match asked.join().map_err(text)? {
        Outcome::Verified => Ok(true),
        Outcome::Canceled => Ok(false),
        Outcome::DeviceBusy => Err("Windows Hello je zaneprázdněné, zkus to znovu.".into()),
        Outcome::RetriesExhausted => Err("Moc pokusů. Použij heslo.".into()),
        _ => Err("Windows Hello teď nejde použít. Použij heslo.".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // Na počítači bez Hello nesmí dotaz skončit chybou, jen odpovědí "není".
    #[test]
    fn windows_odpovi_jestli_je_hello() {
        let answer = UserConsentVerifier::CheckAvailabilityAsync().and_then(|o| o.join()).unwrap();
        println!("{answer:?}");
        assert!(factory::<UserConsentVerifier, IUserConsentVerifierInterop>().is_ok());
    }
}

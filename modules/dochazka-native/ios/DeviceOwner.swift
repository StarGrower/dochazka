// Ověření majitele telefonu: Face ID / Touch ID, po neúspěchu kód telefonu
// (zámek příležitostných příjmů).

import LocalAuthentication

enum DeviceOwner {
  // "" = ověřeno, "cancel" = zrušeno, jinak text chyby.
  static func authenticate(reason: String, completion: @escaping (String) -> Void) {
    let context = LAContext()
    context.localizedCancelTitle = "Zrušit"
    var problem: NSError?
    guard context.canEvaluatePolicy(.deviceOwnerAuthentication, error: &problem) else {
      let noCode = problem?.code == LAError.Code.passcodeNotSet.rawValue
      completion(noCode ? "Telefon nemá nastavený kód. Nastav ho v Nastavení iPhonu." : (problem?.localizedDescription ?? "Ověření teď nejde použít."))
      return
    }
    context.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: reason) { success, error in
      if success {
        completion("")
        return
      }
      switch (error as? LAError)?.code {
      case .userCancel, .appCancel, .systemCancel: completion("cancel")
      default: completion(error?.localizedDescription ?? "Ověření se nepovedlo.")
      }
    }
  }
}

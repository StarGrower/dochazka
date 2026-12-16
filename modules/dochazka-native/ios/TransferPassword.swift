// Heslo pro přenos v Klíčence. Na rozdíl od klíče záloh jen v tomhle
// telefonu (nesynchronizuje se a nejde ani do zálohy telefonu) - když se
// ztratí, nastaví se nové a pošle se nový balíček, data zůstávají.

import Foundation
import Security

enum TransferPassword {
  private static let query: [String: Any] = [
    kSecClass as String: kSecClassGenericPassword,
    kSecAttrService as String: "cz.kalensky.dochazka.prenos",
    kSecAttrAccount as String: "transfer-password-v1",
  ]

  static func load() throws -> String {
    var search = query
    search[kSecReturnData as String] = true
    search[kSecMatchLimit as String] = kSecMatchLimitOne
    var item: CFTypeRef?
    let status = SecItemCopyMatching(search as CFDictionary, &item)
    if status == errSecItemNotFound { throw TransferError.noPassword }
    guard status == errSecSuccess, let data = item as? Data, let text = String(data: data, encoding: .utf8) else {
      throw TransferError.keychain(status)
    }
    return text
  }

  static func exists() -> Bool {
    return (try? load()) != nil
  }

  static func save(_ password: String) throws {
    let text = TransferCrypto.normalize(password)
    guard text.count >= TransferCrypto.minPasswordLength else { throw TransferError.shortPassword }
    let values: [String: Any] = [
      kSecValueData as String: Data(text.utf8),
      kSecAttrAccessible as String: kSecAttrAccessibleWhenUnlockedThisDeviceOnly,
    ]
    var status = SecItemUpdate(query as CFDictionary, values as CFDictionary)
    if status == errSecItemNotFound {
      status = SecItemAdd(query.merging(values) { $1 } as CFDictionary, nil)
    }
    guard status == errSecSuccess else { throw TransferError.keychain(status) }
  }

  // Náhodné heslo k opsání na počítač: 4× 4 znaky bez zaměnitelných (0/O,
  // 1/I/L), zhruba 79 bitů. Index mimo abecedu se zahodí, ať jsou všechny
  // znaky stejně pravděpodobné.
  static func suggest() throws -> String {
    let alphabet = Array("ABCDEFGHJKMNPQRSTUVWXYZ23456789")
    var out: [Character] = []
    while out.count < 16 {
      for byte in try TransferCrypto.randomBytes(16) where out.count < 16 {
        let index = Int(byte & 31)
        if index < alphabet.count { out.append(alphabet[index]) }
      }
    }
    return stride(from: 0, to: 16, by: 4).map { String(out[$0..<($0 + 4)]) }.joined(separator: "-")
  }
}

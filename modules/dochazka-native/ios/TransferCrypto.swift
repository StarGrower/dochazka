// Šifrování balíčku pro přenos do počítače (.dprenos). Formát popisuje
// lib/transferFormat.ts, protějšek v Node je scripts/dprenos-crypto.ts.
//
// Jen systémové knihovny (bez ExpoModulesCore), ať jde soubor přeložit i
// samostatně - scripts/transfer-check ověřuje, že soubor ze Swiftu otevře
// Node a naopak.

import CommonCrypto
import CryptoKit
import Foundation
import Security

enum TransferError: Error, CustomStringConvertible {
  case notTransfer, isBackup, corrupt, newer, wrongPassword, noPassword, shortPassword
  case keychain(OSStatus)

  // Texty stejné jako TRANSFER_MESSAGES v lib/transferFormat.ts.
  var description: String {
    switch self {
    case .notTransfer: return "Tohle není soubor pro přenos z Docházky."
    case .isBackup: return "Tohle je záloha, ne přenos. Zálohu obnovíš v Nastavení → Záloha."
    case .corrupt: return "Soubor je poškozený nebo neúplný. Pošli ho znovu."
    case .newer: return "Soubor je z novější verze Docházky. Nejdřív aktualizuj tuhle appku."
    case .wrongPassword: return "Špatné heslo pro přenos."
    case .noPassword: return "Heslo pro přenos není nastavené."
    case .shortPassword: return "Heslo pro přenos musí mít aspoň \(TransferCrypto.minPasswordLength) znaků."
    case .keychain(let status): return "Klíčenka vrátila chybu \(status)."
    }
  }
}

enum TransferCrypto {
  static let minPasswordLength = 12
  static let iterations = 600_000
  static let maxIterations = 10_000_000
  private static let format = 1
  private static let magic = Data("DPRENOS1".utf8)
  private static let backupMagic = Data("DOCHZK01".utf8)

  struct Header: Codable {
    let format: Int
    let kdf: String
    let iterations: Int
    let salt: String
    let nonce: String
    let cipher: String
  }

  static func normalize(_ password: String) -> String {
    return password.trimmingCharacters(in: .whitespacesAndNewlines).precomposedStringWithCanonicalMapping
  }

  static func randomBytes(_ count: Int) throws -> Data {
    var bytes = [UInt8](repeating: 0, count: count)
    let status = SecRandomCopyBytes(kSecRandomDefault, count, &bytes)
    guard status == errSecSuccess else { throw TransferError.keychain(status) }
    return Data(bytes)
  }

  private static func deriveKey(password: String, salt: Data, iterations: Int) throws -> SymmetricKey {
    let secret = normalize(password).utf8.map { CChar(bitPattern: $0) }
    let saltBytes = [UInt8](salt)
    var derived = [UInt8](repeating: 0, count: 32)
    let status = CCKeyDerivationPBKDF(
      CCPBKDFAlgorithm(kCCPBKDF2), secret, secret.count, saltBytes, saltBytes.count,
      CCPseudoRandomAlgorithm(kCCPRFHmacAlgSHA256), UInt32(iterations), &derived, derived.count
    )
    guard status == kCCSuccess else { throw TransferError.wrongPassword }
    return SymmetricKey(data: Data(derived))
  }

  static func encrypt(_ plain: Data, password: String) throws -> Data {
    let salt = try randomBytes(16)
    let nonce = try randomBytes(12)
    let header = Header(
      format: format, kdf: "PBKDF2-HMAC-SHA256", iterations: iterations,
      salt: salt.base64EncodedString(), nonce: nonce.base64EncodedString(), cipher: "AES-256-GCM"
    )
    let json = try JSONEncoder().encode(header)
    var prefix = magic
    withUnsafeBytes(of: UInt32(json.count).bigEndian) { prefix.append(contentsOf: $0) }
    prefix.append(json)
    let key = try deriveKey(password: password, salt: salt, iterations: iterations)
    let box = try AES.GCM.seal(plain, using: key, nonce: AES.GCM.Nonce(data: nonce), authenticating: prefix)
    var out = prefix
    out.append(box.ciphertext)
    out.append(box.tag)
    let sum = Data(SHA256.hash(data: out))
    out.append(sum)
    return out
  }

  static func decrypt(_ input: Data, password: String) throws -> Data {
    let file = Data(input) // indexy od nuly
    let start = file.prefix(8)
    if start == backupMagic { throw TransferError.isBackup }
    if start != magic {
      let isNewer = start.count == 8 && start.prefix(7) == magic.prefix(7) && (48...57).contains(start[7])
      throw isNewer ? TransferError.newer : TransferError.notTransfer
    }
    guard file.count >= 12 + 2 + 16 + 32 else { throw TransferError.corrupt }
    let body = file.prefix(file.count - 32)
    guard Data(SHA256.hash(data: body)) == Data(file.suffix(32)) else { throw TransferError.corrupt }

    let length = file[8..<12].reduce(0) { $0 << 8 | Int($1) }
    guard 12 + length + 16 <= body.count, let header = try? JSONDecoder().decode(Header.self, from: Data(body[12..<(12 + length)])) else {
      throw TransferError.corrupt
    }
    if header.format > format { throw TransferError.newer }
    guard header.kdf == "PBKDF2-HMAC-SHA256", header.cipher == "AES-256-GCM",
          (iterations...maxIterations).contains(header.iterations),
          let salt = Data(base64Encoded: header.salt), salt.count == 16,
          let nonce = Data(base64Encoded: header.nonce), nonce.count == 12 else {
      throw TransferError.corrupt
    }
    let sealed = Data(body[(12 + length)...])
    let key = try deriveKey(password: password, salt: salt, iterations: header.iterations)
    do {
      let box = try AES.GCM.SealedBox(nonce: AES.GCM.Nonce(data: nonce), ciphertext: sealed.dropLast(16), tag: sealed.suffix(16))
      return try AES.GCM.open(box, using: key, authenticating: Data(body.prefix(12 + length)))
    } catch {
      // Součet souboru sedí, takže nesedí heslo.
      throw TransferError.wrongPassword
    }
  }
}

// Přeloží se spolu s TransferCrypto.swift (viz run.sh):
//   transfer-check encrypt|decrypt vstup výstup heslo
// Chyba jde na stderr jako text pro uživatele, návratový kód 1.

import Foundation

let args = CommandLine.arguments
guard args.count == 5 else { fatalError("encrypt|decrypt vstup výstup heslo") }
do {
  let input = try Data(contentsOf: URL(fileURLWithPath: args[2]))
  let output = args[1] == "encrypt"
    ? try TransferCrypto.encrypt(input, password: args[4])
    : try TransferCrypto.decrypt(input, password: args[4])
  try output.write(to: URL(fileURLWithPath: args[3]))
} catch {
  FileHandle.standardError.write(Data("\(error)\n".utf8))
  exit(1)
}

// Malá appka do iOS simulátoru: vytiskne vzorová HTML do PDF STEJNÝM kódem
// jako expo-print (ExpoWKPDFRenderer.swift se bere z node_modules).
import UIKit

struct Page: Decodable {
  struct Margins: Decodable { let top: CGFloat; let right: CGFloat; let bottom: CGFloat; let left: CGFloat }
  let width: CGFloat
  let height: CGFloat
  let margins: Margins
}

final class AppDelegate: UIResponder, UIApplicationDelegate {
  var window: UIWindow?
  var queue: [URL] = []
  var task: ExpoWKPDFRenderer?

  func application(_ application: UIApplication, didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
    window = UIWindow(frame: UIScreen.main.bounds)
    window?.rootViewController = UIViewController()
    window?.makeKeyAndVisible()
    queue = (Bundle.main.urls(forResourcesWithExtension: "html", subdirectory: nil) ?? []).sorted { $0.path < $1.path }
    next()
    return true
  }

  func next() {
    let documents = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
    guard !queue.isEmpty else {
      try? Data("ok".utf8).write(to: documents.appendingPathComponent("HOTOVO"))
      return
    }
    let url = queue.removeFirst()
    let name = url.deletingPathExtension().lastPathComponent
    let html = try! String(contentsOf: url, encoding: .utf8)
    let page = try! JSONDecoder().decode(Page.self, from: Data(contentsOf: url.deletingPathExtension().appendingPathExtension("json")))
    let m = page.margins
    let printable = CGRect(x: m.left, y: m.top, width: page.width - m.left - m.right, height: page.height - m.top - m.bottom)
    task = ExpoWKPDFRenderer(htmlString: html, pageSize: CGSize(width: page.width, height: page.height), printableRect: printable) { data, _, _, _ in
      try? data?.write(to: documents.appendingPathComponent("\(name).pdf"))
      DispatchQueue.main.async { self.next() }
    }
    task?.pdfWithHtml()
  }
}

UIApplicationMain(CommandLine.argc, CommandLine.unsafeArgv, nil, NSStringFromClass(AppDelegate.self))

// Fast Fleet as a Mac app: runs the server inside the bundle and shows its pages in a window. See "The Mac app" in README.md.
import AppKit
import ServiceManagement
import WebKit

let env = ProcessInfo.processInfo.environment
let port = env["PORT"] ?? "4320"
// The same address server.ts prints, so that the login is not mixed up with a test copy's.
let home = URL(string: "http://\(env["FAST_FLEET_TEST_COPY"] == "1" ? "127.0.0.1" : "localhost"):\(port)/")!
let records = env["FAST_FLEET_DATA"].map { URL(fileURLWithPath: $0) }
  ?? FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Application Support/Fast Fleet/db")
let backups = URL(fileURLWithPath: records.path + "-backups")
let logFile = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Logs/Fast Fleet.log")

@MainActor final class AppDelegate: NSObject, NSApplicationDelegate, NSMenuItemValidation, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate {
  var window: NSWindow!, web: WKWebView!, server: Process?, serverInput: Pipe?
  var started = Date(), quitting = false, awake: NSObjectProtocol?

  func applicationDidFinishLaunching(_: Notification) {
    buildMenu()
    web = WKWebView(frame: .zero)
    web.navigationDelegate = self
    web.uiDelegate = self
    window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1180, height: 820), styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
    window.title = "Fast Fleet"
    window.contentMinSize = NSSize(width: 380, height: 560)
    window.isReleasedWhenClosed = false
    window.contentView = web
    window.center()
    window.setFrameAutosaveName("Main")
    window.makeKeyAndOrderFront(nil)
    NSApp.activate(ignoringOtherApps: true)
    // Tata keeps no history: whatever is missed while the Mac sleeps is lost. The screen may still turn off.
    awake = ProcessInfo.processInfo.beginActivity(options: [.idleSystemSleepDisabled, .suddenTerminationDisabled, .automaticTerminationDisabled], reason: "Reading fuel from Tata")
    startServer()
  }

  // MARK: The server

  func startServer() {
    let resources = Bundle.main.resourceURL!, process = Process(), input = Pipe()
    process.executableURL = resources.appendingPathComponent("node")
    process.arguments = [resources.appendingPathComponent("app/server.ts").path]
    var vars = env.filter { ["HOME", "TMPDIR", "USER", "LANG"].contains($0.key) || $0.key.hasPrefix("FAST_FLEET_") }
    vars["PATH"] = "/usr/bin:/bin"
    vars["PORT"] = port
    vars["FAST_FLEET_DATA"] = records.path
    vars["FAST_FLEET_SETUP"] = "1"
    vars["FAST_FLEET_WINDOW"] = "1" // the server stops when this app is gone, also after a crash
    process.environment = vars
    process.standardInput = input
    do {
      try FileManager.default.createDirectory(at: records.deletingLastPathComponent(), withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
      if !FileManager.default.fileExists(atPath: logFile.path) { FileManager.default.createFile(atPath: logFile.path, contents: nil, attributes: [.posixPermissions: 0o600]) }
      let log = try FileHandle(forWritingTo: logFile)
      try log.seekToEnd()
      process.standardOutput = log
      process.standardError = log
      process.terminationHandler = { _ in DispatchQueue.main.async { self.serverStopped() } }
      try process.run()
    } catch { return failed(error.localizedDescription) }
    server = process
    serverInput = input
    started = Date()
    waitForServer(process)
  }

  func waitForServer(_ process: Process) {
    guard process.isRunning, !quitting else { return }
    var request = URLRequest(url: home.appendingPathComponent("login"), timeoutInterval: 5)
    request.cachePolicy = .reloadIgnoringLocalCacheData
    URLSession.shared.dataTask(with: request) { _, response, _ in
      let ready = (response as? HTTPURLResponse)?.statusCode == 200
      DispatchQueue.main.async {
        // An answer counts only while our own server runs: another copy may hold the port.
        guard process.isRunning, !self.quitting else { return }
        if ready { self.web.load(URLRequest(url: self.web.url ?? home)) }
        else { DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) { self.waitForServer(process) } }
      }
    }.resume()
  }

  func serverStopped() {
    server = nil
    if quitting { return NSApp.reply(toApplicationShouldTerminate: true) }
    // One that ran for a while is started again, so the readings go on. One that cannot start would only fail again.
    if Date().timeIntervalSince(started) > 60 { startServer() } else { failed("Another copy may be open.") }
  }

  func failed(_ why: String) {
    let alert = NSAlert()
    alert.messageText = "Fast Fleet could not start"
    alert.informativeText = why
    alert.addButton(withTitle: "Try Again")
    alert.addButton(withTitle: "Quit")
    alert.addButton(withTitle: "Show Details")
    switch alert.runModal() {
    case .alertFirstButtonReturn: startServer()
    case .alertThirdButtonReturn: NSWorkspace.shared.open(logFile); NSApp.terminate(nil)
    default: NSApp.terminate(nil)
    }
  }

  // MARK: Closing and quitting

  func applicationShouldTerminateAfterLastWindowClosed(_: NSApplication) -> Bool { false }
  func applicationShouldHandleReopen(_: NSApplication, hasVisibleWindows: Bool) -> Bool {
    if !hasVisibleWindows { window.makeKeyAndOrderFront(nil) }
    return true
  }
  func applicationShouldTerminate(_: NSApplication) -> NSApplication.TerminateReply {
    guard let server, server.isRunning else { return .terminateNow }
    if quitting { return .terminateLater }
    // Turning the Mac off must not wait for an answer.
    let shuttingDown = NSAppleEventManager.shared().currentAppleEvent?.attributeDescriptor(forKeyword: AEKeyword(kAEQuitReason)) != nil
    if !shuttingDown {
      let alert = NSAlert()
      alert.messageText = "Quit Fast Fleet?"
      alert.informativeText = "Fuel readings stop until you open it again."
      alert.addButton(withTitle: "Keep Running")
      alert.addButton(withTitle: "Quit")
      if alert.runModal() == .alertFirstButtonReturn { window.orderOut(nil); return .terminateCancel }
    }
    quitting = true
    server.terminate() // it finishes what it is saving, then closes the records
    return .terminateLater
  }

  // MARK: Pages

  func webView(_: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
    guard let url = action.request.url else { return decisionHandler(.cancel) }
    if url.host != home.host || url.port != home.port {
      if ["http", "https"].contains(url.scheme) { NSWorkspace.shared.open(url) }
      return decisionHandler(url.scheme == "about" ? .allow : .cancel)
    }
    decisionHandler(action.shouldPerformDownload ? .download : .allow)
  }
  func webView(_: WKWebView, decidePolicyFor response: WKNavigationResponse, decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
    decisionHandler(response.canShowMIMEType ? .allow : .download)
  }
  func webView(_: WKWebView, navigationAction _: WKNavigationAction, didBecome download: WKDownload) { download.delegate = self }
  func webView(_: WKWebView, navigationResponse _: WKNavigationResponse, didBecome download: WKDownload) { download.delegate = self }
  func webViewWebContentProcessDidTerminate(_ web: WKWebView) { web.reload() }

  func download(_: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename name: String, completionHandler: @escaping (URL?) -> Void) {
    if let status = (response as? HTTPURLResponse)?.statusCode, status >= 400 { completionHandler(nil); return say("The file could not be made.") }
    let panel = NSSavePanel()
    panel.nameFieldStringValue = name
    panel.directoryURL = FileManager.default.urls(for: .downloadsDirectory, in: .userDomainMask).first
    panel.beginSheetModal(for: window) { answer in
      guard answer == .OK, let url = panel.url else { return completionHandler(nil) }
      try? FileManager.default.removeItem(at: url) // the panel already asked about replacing it
      completionHandler(url)
    }
  }
  func download(_: WKDownload, didFailWithError error: Error, resumeData _: Data?) {
    if (error as NSError).code != NSURLErrorCancelled { say("The file could not be saved.") }
  }
  func say(_ text: String) {
    let alert = NSAlert()
    alert.messageText = text
    alert.beginSheetModal(for: window)
  }

  func webView(_: WKWebView, runOpenPanelWith options: WKOpenPanelParameters, initiatedByFrame _: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
    let panel = NSOpenPanel()
    panel.allowsMultipleSelection = options.allowsMultipleSelection
    panel.beginSheetModal(for: window) { completionHandler($0 == .OK ? panel.urls : nil) }
  }

  // MARK: Menu

  func buildMenu() {
    let bar = NSMenu()
    func menu(_ title: String, _ items: [NSMenuItem]) {
      let holder = NSMenuItem(), menu = NSMenu(title: title)
      items.forEach(menu.addItem)
      holder.submenu = menu
      bar.addItem(holder)
    }
    func item(_ title: String, _ action: Selector, _ key: String = "", _ mask: NSEvent.ModifierFlags = .command) -> NSMenuItem {
      let item = NSMenuItem(title: title, action: action, keyEquivalent: key)
      item.keyEquivalentModifierMask = mask
      return item
    }
    menu("Fast Fleet", [
      item("About Fast Fleet", #selector(NSApplication.orderFrontStandardAboutPanel(_:))), .separator(),
      item("Settings", #selector(openSettings), ","), item("Open When Mac Starts", #selector(toggleLogin)), .separator(),
      item("Hide Fast Fleet", #selector(NSApplication.hide(_:)), "h"), item("Hide Others", #selector(NSApplication.hideOtherApplications(_:)), "h", [.command, .option]), .separator(),
      item("Quit Fast Fleet", #selector(NSApplication.terminate(_:)), "q")
    ])
    menu("File", [item("Show Backups", #selector(showBackups)), .separator(), item("Close Window", #selector(NSWindow.performClose(_:)), "w")])
    menu("Edit", [
      item("Undo", Selector(("undo:")), "z"), item("Redo", Selector(("redo:")), "z", [.command, .shift]), .separator(),
      item("Cut", #selector(NSText.cut(_:)), "x"), item("Copy", #selector(NSText.copy(_:)), "c"), item("Paste", #selector(NSText.paste(_:)), "v"), item("Select All", #selector(NSText.selectAll(_:)), "a")
    ])
    menu("View", [
      item("Back", #selector(goBack), "["), item("Reload", #selector(reload), "r"), .separator(),
      item("Bigger", #selector(bigger), "+"), item("Smaller", #selector(smaller), "-"), item("Actual Size", #selector(actualSize), "0")
    ])
    menu("Window", [item("Minimize", #selector(NSWindow.performMiniaturize(_:)), "m"), item("Show Fast Fleet", #selector(showWindow), "1")])
    NSApp.mainMenu = bar
  }
  @objc func showWindow() { window.makeKeyAndOrderFront(nil) }
  @objc func openSettings() { showWindow(); web.load(URLRequest(url: home.appendingPathComponent("settings"))) }
  @objc func goBack() { web.goBack() }
  @objc func reload() { web.reload() }
  @objc func bigger() { web.pageZoom = min(web.pageZoom + 0.1, 2) }
  @objc func smaller() { web.pageZoom = max(web.pageZoom - 0.1, 0.6) }
  @objc func actualSize() { web.pageZoom = 1 }
  @objc func showBackups() {
    if FileManager.default.fileExists(atPath: backups.path) { NSWorkspace.shared.open(backups) } else { say("No backups yet.") }
  }
  @objc func toggleLogin() {
    let app = SMAppService.mainApp
    do { if app.status == .enabled { try app.unregister() } else { try app.register() } }
    catch { say("This could not be changed. Try System Settings > General > Login Items.") }
  }
  func validateMenuItem(_ item: NSMenuItem) -> Bool {
    if item.action == #selector(toggleLogin) { item.state = SMAppService.mainApp.status == .enabled ? .on : .off }
    return true
  }
}

// Not started from top-level code: wrapping run() in MainActor.assumeIsolated there crashed inside WebKit.
@main enum Main {
  @MainActor static let delegate = AppDelegate()
  @MainActor static func main() {
    NSApplication.shared.delegate = delegate
    NSApplication.shared.setActivationPolicy(.regular)
    NSApplication.shared.run()
  }
}

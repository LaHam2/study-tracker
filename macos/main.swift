// Study Tracker for macOS: a native window around the local tracker (http://127.0.0.1:<port>),
// unlocked with Touch ID. The token that opens a server session lives in the Keychain; the app hands it to
// the server only after Touch ID (or the Mac password) succeeds, and locks again on sleep, screen lock,
// inactivity or ⌘L.
import AppKit
@preconcurrency import WebKit
import LocalAuthentication
import Security

let keychainService = "com.example.study-tracker"
let keychainAccount = "app-token"
let launchAgent = "com.example.study-tracker"

let info = Bundle.main.infoDictionary ?? [:]
let trackerBase = URL(string: (info["StudyTrackerURL"] as? String) ?? "http://127.0.0.1:4319")!
let defaults = UserDefaults.standard

/// Minutes in the background before the app locks itself (0 = only on sleep / screen lock / ⌘L).
var lockAfterMinutes: Int {
  defaults.object(forKey: "lockAfterMinutes") == nil ? 10 : defaults.integer(forKey: "lockAfterMinutes")
}

func readToken() -> String? {
  let query: [String: Any] = [
    kSecClass as String: kSecClassGenericPassword,
    kSecAttrService as String: keychainService,
    kSecAttrAccount as String: keychainAccount,
    kSecReturnData as String: true,
    kSecMatchLimit as String: kSecMatchLimitOne,
  ]
  var out: CFTypeRef?
  guard SecItemCopyMatching(query as CFDictionary, &out) == errSecSuccess, let data = out as? Data else { return nil }
  return String(data: data, encoding: .utf8)?.trimmingCharacters(in: .whitespacesAndNewlines)
}

func isTrackerURL(_ url: URL?) -> Bool {
  guard let url = url, let host = url.host else { return url?.scheme == "about" }
  return (host == trackerBase.host || host == "localhost") && url.port == trackerBase.port
}

// MARK: - Lock screen

final class LockView: NSVisualEffectView {
  let button = NSButton(title: "Déverrouiller avec Touch ID", target: nil, action: nil)
  let status = NSTextField(labelWithString: "")

  override init(frame: NSRect) {
    super.init(frame: frame)
    material = .underWindowBackground
    blendingMode = .behindWindow
    state = .followsWindowActiveState

    let icon = NSImageView(image: NSApp.applicationIconImage)
    icon.imageScaling = .scaleProportionallyUpOrDown
    icon.translatesAutoresizingMaskIntoConstraints = false
    NSLayoutConstraint.activate([icon.widthAnchor.constraint(equalToConstant: 112), icon.heightAnchor.constraint(equalToConstant: 112)])

    let title = NSTextField(labelWithString: "Study Tracker")
    title.font = .systemFont(ofSize: 26, weight: .semibold)
    let subtitle = NSTextField(labelWithString: "Verrouillé. Déverrouille avec Touch ID ou le mot de passe de ton Mac.")
    subtitle.font = .systemFont(ofSize: 13)
    subtitle.textColor = .secondaryLabelColor

    button.bezelStyle = .rounded
    button.controlSize = .large
    button.keyEquivalent = "\r"
    button.image = NSImage(systemSymbolName: "touchid", accessibilityDescription: nil)
    button.imagePosition = .imageLeading

    status.font = .systemFont(ofSize: 12)
    status.textColor = .secondaryLabelColor
    status.alignment = .center
    status.lineBreakMode = .byWordWrapping
    status.maximumNumberOfLines = 3
    status.preferredMaxLayoutWidth = 380

    let stack = NSStackView(views: [icon, title, subtitle, button, status])
    stack.orientation = .vertical
    stack.alignment = .centerX
    stack.spacing = 10
    stack.setCustomSpacing(18, after: icon)
    stack.setCustomSpacing(22, after: subtitle)
    stack.translatesAutoresizingMaskIntoConstraints = false
    addSubview(stack)
    NSLayoutConstraint.activate([
      stack.centerXAnchor.constraint(equalTo: centerXAnchor),
      stack.centerYAnchor.constraint(equalTo: centerYAnchor, constant: -20),
      stack.leadingAnchor.constraint(greaterThanOrEqualTo: leadingAnchor, constant: 24),
    ])
  }

  required init?(coder: NSCoder) { fatalError() }

  // While shown, swallow clicks so nothing reaches the web view underneath; once hidden, let everything through.
  override func hitTest(_ point: NSPoint) -> NSView? {
    guard !isHidden else { return nil }
    return super.hitTest(point) ?? self
  }
}

// MARK: - App

final class AppDelegate: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler, NSWindowDelegate {
  var window: NSWindow!
  var web: WKWebView!
  var lockView: LockView!
  var locked = true
  var unlocking = false
  var resumePath = "/"
  var backgroundTimer: Timer?

  func applicationDidFinishLaunching(_ note: Notification) {
    buildMenu()

    let config = WKWebViewConfiguration()
    config.websiteDataStore = .default()
    config.userContentController.add(self, name: "studyTracker")
    config.preferences.isElementFullscreenEnabled = true
    web = WKWebView(frame: .zero, configuration: config)
    web.navigationDelegate = self
    web.uiDelegate = self
    web.allowsBackForwardNavigationGestures = true
    web.allowsMagnification = true
    web.setValue(false, forKey: "drawsBackground")

    window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1320, height: 860),
                      styleMask: [.titled, .closable, .miniaturizable, .resizable],
                      backing: .buffered, defer: false)
    window.title = "Study Tracker"
    window.minSize = NSSize(width: 720, height: 520)
    window.tabbingMode = .disallowed
    window.delegate = self
    window.isReleasedWhenClosed = false

    let root = NSView()
    web.translatesAutoresizingMaskIntoConstraints = false
    root.addSubview(web)
    lockView = LockView(frame: .zero)
    lockView.translatesAutoresizingMaskIntoConstraints = false
    lockView.button.target = self
    lockView.button.action = #selector(unlock)
    root.addSubview(lockView)
    for v in [web!, lockView!] as [NSView] {
      NSLayoutConstraint.activate([
        v.leadingAnchor.constraint(equalTo: root.leadingAnchor), v.trailingAnchor.constraint(equalTo: root.trailingAnchor),
        v.bottomAnchor.constraint(equalTo: root.bottomAnchor),
      ])
    }
    NSLayoutConstraint.activate([web.topAnchor.constraint(equalTo: root.topAnchor), lockView.topAnchor.constraint(equalTo: root.topAnchor)])
    window.contentView = root
    if !window.setFrameUsingName("StudyTrackerMain") { window.center() }
    window.setFrameAutosaveName("StudyTrackerMain")
    window.makeKeyAndOrderFront(nil)

    let ws = NSWorkspace.shared.notificationCenter
    ws.addObserver(self, selector: #selector(systemLock), name: NSWorkspace.willSleepNotification, object: nil)
    ws.addObserver(self, selector: #selector(systemLock), name: NSWorkspace.screensDidSleepNotification, object: nil)
    ws.addObserver(self, selector: #selector(systemLock), name: NSWorkspace.sessionDidResignActiveNotification, object: nil)
    DistributedNotificationCenter.default().addObserver(self, selector: #selector(systemLock), name: Notification.Name("com.apple.screenIsLocked"), object: nil)

    showLock(message: nil)
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) { self.unlock() }
  }

  func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { false }

  func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
    window.makeKeyAndOrderFront(nil)
    if locked && !unlocking { unlock() }
    return true
  }

  func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
    guard !locked else { return .terminateNow }
    endServerSession { NSApp.reply(toApplicationShouldTerminate: true) }
    return .terminateLater
  }

  // Inactivity: lock after N minutes in the background.
  func applicationDidResignActive(_ note: Notification) {
    backgroundTimer?.invalidate()
    guard lockAfterMinutes > 0, !locked else { return }
    backgroundTimer = Timer.scheduledTimer(withTimeInterval: TimeInterval(lockAfterMinutes * 60), repeats: false) { [weak self] _ in
      self?.lock()
    }
  }

  func applicationDidBecomeActive(_ note: Notification) {
    backgroundTimer?.invalidate()
    backgroundTimer = nil
  }

  // Closing the window locks: the app keeps running in the Dock and asks for Touch ID when reopened.
  func windowShouldClose(_ sender: NSWindow) -> Bool {
    lock()
    sender.orderOut(nil)
    return false
  }

  // MARK: lock / unlock

  @objc func systemLock() { lock() }

  @objc func lock() {
    backgroundTimer?.invalidate()
    guard !locked else { return }
    if let url = web.url, isTrackerURL(url), url.path != "/auth/lock" {
      var path = url.path.isEmpty ? "/" : url.path
      if let q = url.query { path += "?" + q }
      if let f = url.fragment { path += "#" + f }
      resumePath = path
    }
    locked = true
    showLock(message: nil)
    endServerSession(nil)
  }

  /// Ends the server session and blanks the page (the lock page has no content).
  func endServerSession(_ done: (() -> Void)?) {
    web.load(URLRequest(url: trackerBase.appendingPathComponent("auth/lock")))
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) { done?() }
  }

  func showLock(message: String?) {
    lockView.isHidden = false
    lockView.status.stringValue = message ?? ""
    lockView.button.isEnabled = true
    window.makeFirstResponder(lockView.button)
  }

  @objc func unlock() {
    guard locked, !unlocking else { return }
    unlocking = true
    lockView.button.isEnabled = false
    lockView.status.stringValue = ""
    let ctx = LAContext()
    ctx.localizedCancelTitle = "Annuler"
    var err: NSError?
    guard ctx.canEvaluatePolicy(.deviceOwnerAuthentication, error: &err) else {
      finishUnlock(error: "Authentification indisponible : \(err?.localizedDescription ?? "inconnue").")
      return
    }
    ctx.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: "déverrouiller Study Tracker") { ok, error in
      DispatchQueue.main.async {
        guard ok else {
          let code = (error as? LAError)?.code
          let cancelled = code == .userCancel || code == .appCancel || code == .systemCancel
          self.finishUnlock(error: cancelled ? nil : (error?.localizedDescription ?? "Échec de l’authentification."))
          return
        }
        self.openSession()
      }
    }
  }

  func finishUnlock(error: String?) {
    unlocking = false
    showLock(message: error)
  }

  func openSession() {
    guard let token = readToken() else {
      finishUnlock(error: "Jeton introuvable dans le Trousseau. Réinstalle l’app avec scripts/install-app.sh.")
      return
    }
    ensureServer { up in
      guard up else {
        self.finishUnlock(error: "Le serveur du tracker ne répond pas. Vérifie qu’il est installé (scripts/install-autostart.sh).")
        return
      }
      var comps = URLComponents(url: self.endpoint("auth/unlock"), resolvingAgainstBaseURL: false)!
      comps.queryItems = [URLQueryItem(name: "next", value: self.resumePath)]
      var req = URLRequest(url: comps.url!)
      req.setValue(token, forHTTPHeaderField: "x-study-tracker-token")
      req.cachePolicy = .reloadIgnoringLocalCacheData
      self.web.load(req)
    }
  }

  func endpoint(_ path: String) -> URL { trackerBase.appendingPathComponent(path) }

  /// Pings the server; if it does not answer, asks launchd to (re)start it and waits up to ~10 s.
  func ensureServer(attempt: Int = 0, _ done: @escaping (Bool) -> Void) {
    var req = URLRequest(url: endpoint("api/ping"), cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 1.5)
    req.httpMethod = "GET"
    URLSession.shared.dataTask(with: req) { data, resp, _ in
      let ok = (resp as? HTTPURLResponse)?.statusCode == 200 && String(data: data ?? Data(), encoding: .utf8)?.contains("study-tracker") == true
      DispatchQueue.main.async {
        if ok { return done(true) }
        if attempt == 0 {
          let p = Process()
          p.executableURL = URL(fileURLWithPath: "/bin/launchctl")
          p.arguments = ["kickstart", "gui/\(getuid())/\(launchAgent)"]
          try? p.run()
        }
        if attempt >= 20 { return done(false) }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { self.ensureServer(attempt: attempt + 1, done) }
      }
    }.resume()
  }

  // MARK: web view

  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
    guard unlocking, let url = webView.url, isTrackerURL(url) else { return }
    if url.path.hasPrefix("/auth/") {
      finishUnlock(error: "Le serveur a refusé le jeton. Réinstalle l’app avec scripts/install-app.sh.")
      return
    }
    unlocking = false
    locked = false
    lockView.isHidden = true
    window.makeFirstResponder(web)
  }

  func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
    if unlocking { finishUnlock(error: "Connexion au tracker impossible : \(error.localizedDescription)") }
  }

  func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
    guard let body = message.body as? [String: Any], body["type"] as? String == "locked" else { return }
    lock()
  }

  // Links outside the tracker open in the default browser.
  func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
    guard let url = action.request.url else { return decisionHandler(.cancel) }
    if isTrackerURL(url) || url.scheme == "blob" || url.scheme == "data" { return decisionHandler(.allow) }
    if action.navigationType == .linkActivated || action.targetFrame == nil || action.targetFrame?.isMainFrame == true {
      NSWorkspace.shared.open(url)
      return decisionHandler(.cancel)
    }
    decisionHandler(.allow)
  }

  func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
    if let url = action.request.url {
      if isTrackerURL(url) { webView.load(action.request) } else { NSWorkspace.shared.open(url) }
    }
    return nil
  }

  func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
    let a = NSAlert()
    a.messageText = message
    a.addButton(withTitle: "OK")
    a.beginSheetModal(for: window) { _ in completionHandler() }
  }

  func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
    let a = NSAlert()
    let parts = message.components(separatedBy: "\n\n")
    a.messageText = parts[0]
    if parts.count > 1 { a.informativeText = parts.dropFirst().joined(separator: "\n\n") }
    a.addButton(withTitle: "OK")
    a.addButton(withTitle: "Annuler")
    a.beginSheetModal(for: window) { r in completionHandler(r == .alertFirstButtonReturn) }
  }

  func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (String?) -> Void) {
    let a = NSAlert()
    a.messageText = prompt
    let field = NSSecureTextField(frame: NSRect(x: 0, y: 0, width: 260, height: 24))
    field.stringValue = defaultText ?? ""
    a.accessoryView = field
    a.addButton(withTitle: "OK")
    a.addButton(withTitle: "Annuler")
    a.window.initialFirstResponder = field
    a.beginSheetModal(for: window) { r in completionHandler(r == .alertFirstButtonReturn ? field.stringValue : nil) }
  }

  func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
    let panel = NSOpenPanel()
    panel.allowsMultipleSelection = parameters.allowsMultipleSelection
    panel.canChooseDirectories = parameters.allowsDirectories
    panel.beginSheetModal(for: window) { r in completionHandler(r == .OK ? panel.urls : nil) }
  }

  func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
    if !locked { webView.reload() }
  }

  // MARK: menu actions

  @objc func reloadPage() { if !locked { web.reload() } }
  @objc func goBack() { if !locked { web.goBack() } }
  @objc func goForward() { if !locked { web.goForward() } }
  @objc func zoomIn() { web.pageZoom = min(web.pageZoom + 0.1, 2.0) }
  @objc func zoomOut() { web.pageZoom = max(web.pageZoom - 0.1, 0.5) }
  @objc func zoomReset() { web.pageZoom = 1.0 }
  @objc func showWindow() {
    window.makeKeyAndOrderFront(nil)
    if locked && !unlocking { unlock() }
  }
  @objc func openInBrowser() { NSWorkspace.shared.open(URL(string: "https://tracker.example.com")!) }

  @objc func setLockDelay(_ sender: NSMenuItem) {
    defaults.set(sender.tag, forKey: "lockAfterMinutes")
    sender.menu?.items.forEach { $0.state = $0.tag == sender.tag ? .on : .off }
  }

  func go(_ hash: String) {
    guard !locked else { return }
    web.evaluateJavaScript("location.hash = \(String(reflecting: hash))")
  }
  @objc func goToday() { go("#/today") }
  @objc func goPlan() { go("#/plan") }
  @objc func goCourses() { go("#/courses") }
  @objc func goChat() { go("#/chat") }
  @objc func goSettings() { go("#/settings") }

  func buildMenu() {
    let main = NSMenu()
    func item(_ title: String, _ action: Selector?, _ key: String = "", _ mods: NSEvent.ModifierFlags = .command, target: AnyObject? = nil) -> NSMenuItem {
      let i = NSMenuItem(title: title, action: action, keyEquivalent: key)
      i.keyEquivalentModifierMask = mods
      i.target = target
      return i
    }
    func submenu(_ title: String, _ items: [NSMenuItem]) -> NSMenuItem {
      let top = NSMenuItem(title: title, action: nil, keyEquivalent: "")
      let m = NSMenu(title: title)
      items.forEach { m.addItem($0) }
      top.submenu = m
      main.addItem(top)
      return top
    }

    let delay = NSMenu(title: "Verrouiller après inactivité")
    for (label, minutes) in [("5 minutes", 5), ("10 minutes", 10), ("30 minutes", 30), ("1 heure", 60), ("Jamais", 0)] {
      let i = item(label, #selector(setLockDelay(_:)), "", [], target: self)
      i.tag = minutes
      i.state = minutes == lockAfterMinutes ? .on : .off
      delay.addItem(i)
    }
    let delayItem = NSMenuItem(title: "Verrouiller après inactivité", action: nil, keyEquivalent: "")
    delayItem.submenu = delay

    _ = submenu("Study Tracker", [
      item("À propos de Study Tracker", #selector(NSApplication.orderFrontStandardAboutPanel(_:)), ""),
      .separator(),
      item("Verrouiller", #selector(lock), "l", target: self),
      delayItem,
      .separator(),
      item("Masquer Study Tracker", #selector(NSApplication.hide(_:)), "h"),
      item("Masquer les autres", #selector(NSApplication.hideOtherApplications(_:)), "h", [.command, .option]),
      item("Tout afficher", #selector(NSApplication.unhideAllApplications(_:)), ""),
      .separator(),
      item("Quitter Study Tracker", #selector(NSApplication.terminate(_:)), "q"),
    ])
    _ = submenu("Édition", [
      item("Annuler", Selector(("undo:")), "z"),
      item("Rétablir", Selector(("redo:")), "z", [.command, .shift]),
      .separator(),
      item("Couper", #selector(NSText.cut(_:)), "x"),
      item("Copier", #selector(NSText.copy(_:)), "c"),
      item("Coller", #selector(NSText.paste(_:)), "v"),
      item("Tout sélectionner", #selector(NSText.selectAll(_:)), "a"),
    ])
    _ = submenu("Présentation", [
      item("Recharger", #selector(reloadPage), "r", target: self),
      .separator(),
      item("Taille réelle", #selector(zoomReset), "0", target: self),
      item("Agrandir", #selector(zoomIn), "+", target: self),
      item("Réduire", #selector(zoomOut), "-", target: self),
      .separator(),
      item("Plein écran", #selector(NSWindow.toggleFullScreen(_:)), "f", [.command, .control]),
    ])
    _ = submenu("Aller", [
      item("Précédent", #selector(goBack), "[", target: self),
      item("Suivant", #selector(goForward), "]", target: self),
      .separator(),
      item("Aujourd’hui", #selector(goToday), "1", target: self),
      item("Plan", #selector(goPlan), "2", target: self),
      item("Cours", #selector(goCourses), "3", target: self),
      item("ChatGPT", #selector(goChat), "4", target: self),
      item("Réglages…", #selector(goSettings), ",", target: self),
      .separator(),
      item("Ouvrir tracker.example.com dans le navigateur", #selector(openInBrowser), "", target: self),
    ])
    let win = submenu("Fenêtre", [
      item("Réduire dans le Dock", #selector(NSWindow.performMiniaturize(_:)), "m"),
      item("Zoom", #selector(NSWindow.performZoom(_:)), ""),
      item("Fermer", #selector(NSWindow.performClose(_:)), "w"),
      .separator(),
      item("Study Tracker", #selector(showWindow), "0", [.command, .option], target: self),
    ])
    NSApp.mainMenu = main
    NSApp.windowsMenu = win.submenu
  }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.activate(ignoringOtherApps: true)
app.run()

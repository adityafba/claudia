import AppKit
@preconcurrency import WebKit
import ClaudiaKit

@MainActor
final class MainWindow: NSWindowController, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
    private var webView: WKWebView!
    private var pendingPath: String?
    private var webPort = 3737
    private var sessionStarted = false
    private var authenticating = false

    init() {
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .default()
        let web = WKWebView(frame: .zero, configuration: configuration)
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1180, height: 780),
                              styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
        window.title = "Claudia"
        window.minSize = NSSize(width: 760, height: 560)
        window.isReleasedWhenClosed = false
        window.contentView = web
        window.center()
        super.init(window: window)
        webView = web
        web.navigationDelegate = self
        web.uiDelegate = self
        configuration.userContentController.add(WeakScriptHandler(self), name: "claudia")
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) tidak didukung") }

    func open(path: String) {
        pendingPath = path.hasPrefix("/") && !path.hasPrefix("//") ? path : "/"
        showWindow(nil)
        window?.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        if sessionStarted {
            loadPath(pendingPath ?? "/")
            pendingPath = nil
            return
        }
        authenticate()
    }

    private func authenticate() {
        do {
            webPort = try AppConfiguration.load().webPort
            authenticating = true
            let token = try LocalSessionToken.write(home: AppConfiguration.home)
            var request = URLRequest(url: localURL("/api/auth/local-session"))
            request.mainDocumentURL = localURL("/")
            request.httpMethod = "POST"
            request.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
            request.httpBody = Data("token=\(token)".utf8)
            webView.load(request)
        } catch { showError("Sesi belum siap. Siapkan mesin lewat panduan awal, lalu coba lagi.") }
    }

    private func localURL(_ path: String) -> URL { URL(string: "http://127.0.0.1:\(webPort)\(path)")! }
    private func loadPath(_ path: String) { webView.load(URLRequest(url: localURL(path))) }

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = navigationAction.request.url else { decisionHandler(.cancel); return }
        // Next's local-session 303 may canonicalize req.url to localhost. Keep
        // this single bootstrap redirect on the exact origin that set the cookie.
        if authenticating, url.scheme == "http", url.host == "localhost", url.port == webPort,
           url.path == "/", url.query == nil, url.user == nil, url.password == nil {
            authenticating = false
            decisionHandler(.cancel)
            loadPath("/")
            return
        }
        if WebPolicy.isLocal(url, port: webPort) { decisionHandler(.allow); return }
        decisionHandler(.cancel)
        if navigationAction.targetFrame?.isMainFrame != false && WebPolicy.mayOpenExternally(url) { NSWorkspace.shared.open(url) }
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationResponse: WKNavigationResponse,
                 decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        guard let url = navigationResponse.response.url, WebPolicy.isLocal(url, port: webPort) else {
            decisionHandler(.cancel); return
        }
        if navigationResponse.isForMainFrame, url.path == "/api/auth/local-session",
           let http = navigationResponse.response as? HTTPURLResponse {
            decisionHandler(.cancel)
            authenticating = false
            if http.statusCode == 409 { loadPath("/login") }
            else { showError("Sesi belum berhasil dibuat. Tekan Coba lagi untuk membuka Claudia.") }
            return
        }
        decisionHandler(.allow)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard let url = webView.url, WebPolicy.isLocal(url, port: webPort) else { return }
        if url.path == "/" {
            sessionStarted = true
            authenticating = false
            if let path = pendingPath, path != "/" { pendingPath = nil; loadPath(path) }
            else { pendingPath = nil }
        }
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        let failure = error as NSError
        guard failure.code != NSURLErrorCancelled,
              !(failure.domain == "WebKitErrorDomain" && failure.code == 102) else { return }
        showError("Jendela Claudia belum tersambung. Pastikan layanan web berjalan.")
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { sessionStarted = false; authenticate() }

    func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin,
                 initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType,
                 decisionHandler: @escaping (WKPermissionDecision) -> Void) {
        let trusted = origin.protocol == "http" && origin.host == "127.0.0.1" && origin.port == webPort
            && frame.isMainFrame && type == .microphone
        decisionHandler(trusted ? .grant : .deny)
    }

    private func showError(_ message: String) {
        sessionStarted = false
        let alert = NSAlert()
        alert.messageText = "Claudia belum dapat dibuka"
        alert.informativeText = message
        alert.addButton(withTitle: "Coba lagi")
        alert.addButton(withTitle: "Tutup")
        if let window {
            alert.beginSheetModal(for: window) { [weak self] response in
                if response == .alertFirstButtonReturn { self?.authenticate() }
            }
        }
    }

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = navigationAction.request.url {
            if WebPolicy.isLocal(url, port: webPort) { webView.load(navigationAction.request) }
            else if WebPolicy.mayOpenExternally(url) { NSWorkspace.shared.open(url) }
        }
        return nil
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        let origin = message.frameInfo.securityOrigin
        guard message.frameInfo.isMainFrame, origin.protocol == "http", origin.host == "127.0.0.1", origin.port == webPort,
              let payload = WebPolicy.notification(message.body) else { return }
        Task { await Notifications.shared.fromWeb(title: payload.title, body: payload.body) }
    }
}

private final class WeakScriptHandler: NSObject, WKScriptMessageHandler {
    weak var target: WKScriptMessageHandler?
    init(_ target: WKScriptMessageHandler) { self.target = target }
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        target?.userContentController(userContentController, didReceive: message)
    }
}

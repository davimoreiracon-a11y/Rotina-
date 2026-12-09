import SwiftUI
import UIKit
import WebKit

@main
struct PulseApp: App {
    var body: some Scene {
        WindowGroup {
            WebScreen().ignoresSafeArea()
        }
    }
}

struct WebScreen: UIViewControllerRepresentable {
    func makeUIViewController(context: Context) -> WebViewController { WebViewController() }
    func updateUIViewController(_ vc: WebViewController, context: Context) {}
}

/// O app é o próprio Pulse AI (o site publicado) com Bluetooth de verdade:
/// a página usa navigator.bluetooth, que aqui é ligado ao CoreBluetooth (BLEBridge).
final class WebViewController: UIViewController, WKNavigationDelegate, WKUIDelegate {
    static let appURL = URL(string: "https://davimoreiracon-a11y.github.io/Rotina-/pulse/")!

    private let bridge = BLEBridge()
    private var webView: WKWebView!

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(red: 0.04, green: 0.05, blue: 0.05, alpha: 1)

        let config = WKWebViewConfiguration()
        let uc = WKUserContentController()
        if let url = Bundle.main.url(forResource: "ble-polyfill", withExtension: "js"), let src = try? String(contentsOf: url) {
            uc.addUserScript(WKUserScript(source: src, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        }
        uc.add(bridge, name: "pulseBle")
        config.userContentController = uc
        config.websiteDataStore = .default()
        config.applicationNameForUserAgent = "PulseAI-iOS/0.1"

        webView = WKWebView(frame: view.bounds, configuration: config)
        webView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        webView.isOpaque = false
        webView.backgroundColor = view.backgroundColor
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        webView.navigationDelegate = self
        webView.uiDelegate = self
        if #available(iOS 16.4, *) { webView.isInspectable = true }
        view.addSubview(webView)

        let refresh = UIRefreshControl()
        refresh.addTarget(self, action: #selector(reload(_:)), for: .valueChanged)
        webView.scrollView.refreshControl = refresh

        bridge.webView = webView
        bridge.presenter = self
        webView.load(URLRequest(url: Self.appURL))

        NotificationCenter.default.addObserver(self, selector: #selector(becameActive), name: UIApplication.didBecomeActiveNotification, object: nil)
    }

    @objc private func reload(_ sender: UIRefreshControl) {
        webView.reload()
        sender.endRefreshing()
    }

    /// Avisa a página que o app voltou para a frente (ela decide se sincroniza).
    @objc private func becameActive() {
        webView.evaluateJavaScript("window.dispatchEvent(new Event('pulse-native-active'))", completionHandler: nil)
    }

    // Links externos abrem no Safari; o Pulse AI fica no app.
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        if let url = action.request.url, let host = url.host, action.navigationType == .linkActivated,
           host != Self.appURL.host && !host.hasSuffix("supabase.co") {
            UIApplication.shared.open(url)
            return decisionHandler(.cancel)
        }
        decisionHandler(.allow)
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { showOffline(error) }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) { showOffline(error) }

    private func showOffline(_ error: Error) {
        let html = """
        <html><head><meta name='viewport' content='width=device-width,initial-scale=1'></head>
        <body style='background:#0a0d0c;color:#cfd6d2;font:16px -apple-system;padding:60px 24px;text-align:center'>
        <h2>Sem conexão</h2><p>O Pulse AI precisa de internet para abrir.<br>Puxe a tela para baixo para tentar de novo.</p></body></html>
        """
        webView.loadHTMLString(html, baseURL: nil)
        webView.scrollView.refreshControl?.removeTarget(nil, action: nil, for: .allEvents)
        webView.scrollView.refreshControl?.addTarget(self, action: #selector(retry(_:)), for: .valueChanged)
    }

    @objc private func retry(_ sender: UIRefreshControl) {
        sender.endRefreshing()
        sender.removeTarget(nil, action: nil, for: .allEvents)
        sender.addTarget(self, action: #selector(reload(_:)), for: .valueChanged)
        webView.load(URLRequest(url: Self.appURL))
    }

    // alert/confirm da página
    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        let a = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        a.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler() })
        present(a, animated: true)
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let a = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        a.addAction(UIAlertAction(title: "Cancelar", style: .cancel) { _ in completionHandler(false) })
        a.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler(true) })
        present(a, animated: true)
    }
}

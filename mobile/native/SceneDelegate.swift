import Capacitor
import UIKit
import WebKit

class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }
        window = UIWindow(windowScene: windowScene)
        window?.rootViewController = HQViewController()
        window?.makeKeyAndVisible()
        SceneDelegateProxy.shared.scene(scene, willConnectTo: session, options: connectionOptions)
    }
}

/// Holds the page clear of the clock, the camera and the home bar, on HQ's own dark blue.
class HQViewController: UIViewController {
    private let page = HQPageController()

    override var preferredStatusBarStyle: UIStatusBarStyle { .lightContent }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(red: 0x14 / 255, green: 0x21 / 255, blue: 0x3D / 255, alpha: 1)
        addChild(page)
        page.view.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(page.view)
        let safe = view.safeAreaLayoutGuide
        NSLayoutConstraint.activate([
            page.view.topAnchor.constraint(equalTo: safe.topAnchor), page.view.bottomAnchor.constraint(equalTo: safe.bottomAnchor),
            page.view.leadingAnchor.constraint(equalTo: safe.leadingAnchor), page.view.trailingAnchor.constraint(equalTo: safe.trailingAnchor)
        ])
        page.didMove(toParent: self)
    }
}

class HQPageController: CAPBridgeViewController {
    private var navigation: HQNavigation?

    override func capacitorDidLoad() {
        if let handler = webView?.navigationDelegate as? NSObject & WKNavigationDelegate {
            navigation = HQNavigation(handler)
            webView?.navigationDelegate = navigation
        }
        bridge?.registerPluginInstance(HQDownloads())
        webView?.allowsBackForwardNavigationGestures = true // swipe from the edge to go back
    }
}

/// Tapping a link while a page is still loading cancels that page. Capacitor counts the cancel as a
/// failure and shows the "HQ did not open" screen, so leave cancels out and pass everything else on.
class HQNavigation: NSObject, WKNavigationDelegate {
    private let next: NSObject & WKNavigationDelegate

    init(_ next: NSObject & WKNavigationDelegate) { self.next = next }

    override func responds(to selector: Selector!) -> Bool { super.responds(to: selector) || next.responds(to: selector) }
    override func forwardingTarget(for selector: Selector!) -> Any? { next }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        if !cancelled(error) { next.webView?(webView, didFail: navigation, withError: error) }
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        if !cancelled(error) { next.webView?(webView, didFailProvisionalNavigation: navigation, withError: error) }
    }

    private func cancelled(_ error: Error) -> Bool {
        let e = error as NSError
        return (e.domain == NSURLErrorDomain && e.code == NSURLErrorCancelled) || (e.domain == "WebKitErrorDomain" && e.code == 102)
    }
}

/// An export would open as plain text inside the app. Fetch it with the owner's sign-in and offer
/// the share sheet instead (Save to Files, Mail and so on).
@objc(HQDownloads)
class HQDownloads: CAPPlugin, CAPBridgedPlugin {
    let identifier = "HQDownloads"
    let jsName = "HQDownloads"
    let pluginMethods: [CAPPluginMethod] = []

    override func shouldOverrideLoad(_ navigationAction: WKNavigationAction) -> NSNumber? {
        guard let url = navigationAction.request.url, let home = bridge?.config.serverURL,
              url.scheme == home.scheme, url.host == home.host, url.port == home.port,
              url.path.hasPrefix("/api/biz/export/") else { return nil }
        webView?.configuration.websiteDataStore.httpCookieStore.getAllCookies { [weak self] cookies in
            var request = URLRequest(url: url)
            let mine = cookies.filter { $0.domain == url.host }
            request.allHTTPHeaderFields = HTTPCookie.requestHeaderFields(with: mine)
            URLSession(configuration: .ephemeral).downloadTask(with: request) { file, response, _ in
                var saved: URL?
                if let file, let http = response as? HTTPURLResponse, http.statusCode == 200 {
                    let target = FileManager.default.temporaryDirectory.appendingPathComponent(http.suggestedFilename ?? "hq-export")
                    try? FileManager.default.removeItem(at: target)
                    if (try? FileManager.default.moveItem(at: file, to: target)) != nil { saved = target }
                }
                DispatchQueue.main.async { self?.offer(saved) }
            }.resume()
        }
        return true
    }

    private func offer(_ file: URL?) {
        guard let screen = bridge?.viewController else { return }
        guard let file else {
            let alert = UIAlertController(title: "The file did not download", message: "Check your internet connection and try again.", preferredStyle: .alert)
            alert.addAction(UIAlertAction(title: "OK", style: .default))
            return screen.present(alert, animated: true)
        }
        let sheet = UIActivityViewController(activityItems: [file], applicationActivities: nil)
        sheet.popoverPresentationController?.sourceView = screen.view
        sheet.popoverPresentationController?.sourceRect = CGRect(x: screen.view.bounds.midX, y: 60, width: 1, height: 1)
        screen.present(sheet, animated: true)
    }
}

import UIKit
import Capacitor

// Follows https://capacitorjs.com/docs/updating/8-5. SceneDelegateProxy only exists
// from Capacitor 8.5, so on 8.4 the URL events go through ApplicationDelegateProxy,
// which posts the same notifications. Switch to SceneDelegateProxy when upgrading.
class SceneDelegate: UIResponder, UIWindowSceneDelegate {

    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }

        let urlContexts = connectionOptions.urlContexts
        let userActivities = connectionOptions.userActivities
        if !urlContexts.isEmpty || !userActivities.isEmpty {
            // On a cold start plugins are not loaded yet and would miss the events.
            var token: NSObjectProtocol?
            token = NotificationCenter.default.addObserver(forName: .capacitorViewDidAppear, object: nil, queue: .main) { [weak self] _ in
                if let token {
                    NotificationCenter.default.removeObserver(token)
                }
                self?.scene(scene, openURLContexts: urlContexts)
                userActivities.forEach { self?.scene(scene, continue: $0) }
            }
        }

        window = UIWindow(windowScene: windowScene)
        window?.rootViewController = CAPBridgeViewController()
        window?.makeKeyAndVisible()
    }

    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        for context in URLContexts {
            var options: [UIApplication.OpenURLOptionsKey: Any] = [.openInPlace: context.options.openInPlace]
            options[.sourceApplication] = context.options.sourceApplication
            options[.annotation] = context.options.annotation
            _ = ApplicationDelegateProxy.shared.application(.shared, open: context.url, options: options)
        }
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        _ = ApplicationDelegateProxy.shared.application(.shared, continue: userActivity) { _ in }
    }

}

import AppKit
import UserNotifications

/// The daemon API token is read only by DaemonClient, never attached to a notification.
final class Notifications: NSObject, UNUserNotificationCenterDelegate {
    static let shared = Notifications()
    weak var model: AppModel?
    private let center = UNUserNotificationCenter.current()

    func configure() {
        center.delegate = self
        let approve = UNNotificationAction(identifier: "approve", title: "Setujui", options: [.authenticationRequired])
        let reject = UNNotificationAction(identifier: "reject", title: "Tolak", options: [.destructive])
        let note = UNTextInputNotificationAction(identifier: "approve-note", title: "Setujui dengan catatan",
                                                options: [.authenticationRequired], textInputButtonTitle: "Setujui",
                                                textInputPlaceholder: "Catatan keputusanmu")
        center.setNotificationCategories([UNNotificationCategory(identifier: "APPROVAL", actions: [approve, reject, note],
                                                                 intentIdentifiers: [], options: [.customDismissAction])])
        center.requestAuthorization(options: [.alert, .sound, .badge]) { _, _ in }
    }

    func approval(_ approval: PendingApproval) async {
        let content = UNMutableNotificationContent()
        content.title = String(approval.action.prefix(200))
        content.body = String(approval.personaId.prefix(200))
        content.categoryIdentifier = "APPROVAL"
        content.userInfo = ["approvalID": approval.id]
        content.sound = .default
        await deliver(id: "approval-\(approval.id)", content: content)
    }

    func missionFinished(id: Int, persona: String) async {
        guard UserDefaults.standard.bool(forKey: "notifyMissionFinished") else { return }
        let content = UNMutableNotificationContent()
        content.title = "Misi selesai"
        content.body = String(persona.prefix(200))
        await deliver(id: "mission-\(id)", content: content)
    }

    func fromWeb(title: String, body: String) async {
        let content = UNMutableNotificationContent()
        content.title = title
        content.body = body
        await deliver(id: UUID().uuidString, content: content)
    }

    func updateResult(title: String, body: String, openSettings: Bool) async {
        let content = UNMutableNotificationContent()
        content.title = String(title.prefix(200))
        content.body = String(body.prefix(500))
        if openSettings { content.categoryIdentifier = "UPDATE" }
        await deliver(id: "update-check", content: content)
    }

    func removeApproval(_ id: Int) {
        center.removeDeliveredNotifications(withIdentifiers: ["approval-\(id)"])
    }

    private func deliver(id: String, content: UNNotificationContent) async {
        do { try await center.add(UNNotificationRequest(identifier: id, content: content, trigger: nil)) }
        catch {
            await MainActor.run { model?.errorMessage = "Notifikasi belum diizinkan. Keputusan tetap tersedia di Claudia." }
        }
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification,
                                withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        completionHandler([.banner, .list, .sound])
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
                                withCompletionHandler completionHandler: @escaping () -> Void) {
        let category = response.notification.request.content.categoryIdentifier
        if category == "UPDATE" {
            Task { @MainActor in
                if response.actionIdentifier == UNNotificationDefaultActionIdentifier {
                    model?.openMain("/pengaturan#pembaruan")
                }
                completionHandler()
            }
            return
        }
        guard category == "APPROVAL",
              let id = response.notification.request.content.userInfo["approvalID"] as? Int, id > 0 else {
            completionHandler(); return
        }
        let action = response.actionIdentifier
        guard action != UNNotificationDismissActionIdentifier else { completionHandler(); return }
        let note = (response as? UNTextInputNotificationResponse)?.userText
        Task { @MainActor in
            defer { completionHandler() }
            if action == UNNotificationDefaultActionIdentifier { model?.openMain("/keputusan/\(id)"); return }
            guard ["approve", "reject", "approve-note"].contains(action) else { return }
            var body: [String: Any] = ["decision": action == "reject" ? "rejected" : "approved", "by": "mac-notification"]
            if let note { body["note"] = String(note.prefix(2000)) }
            do {
                try await DaemonClient.post("api/approvals/\(id)/decide", body: body)
                removeApproval(id)
                try? await model?.refresh()
            } catch {
                model?.errorMessage = "Keputusan belum terkirim. Buka Claudia untuk mencoba lagi."
                model?.openMain("/keputusan/\(id)")
            }
        }
    }
}

import Capacitor
import Foundation
import Security

@objc(SecureCredentialsPlugin)
public class SecureCredentialsPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "SecureCredentialsPlugin"
    public let jsName = "SecureCredentials"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "set", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "get", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "remove", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "clear", returnType: CAPPluginReturnPromise)
    ]

    private let keychain: [String: Any] = [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: "com.stellatalk.app.credentials.v1",
        kSecAttrSynchronizable as String: false
    ]

    private func item(for call: CAPPluginCall) -> [String: Any]? {
        guard let ref = call.getString("ref"), !ref.isEmpty, ref.utf16.count <= 200 else {
            return nil
        }
        var query = keychain
        query[kSecAttrAccount as String] = ref
        return query
    }

    @objc public func set(_ call: CAPPluginCall) {
        let message = "本机凭据保存失败，请重新输入 Key 后重试。"
        guard var query = item(for: call), let value = call.getString("value"),
              !value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
              value.utf16.count <= 16_384 else {
            call.reject(message)
            return
        }

        let data = Data(value.utf8)
        let attributes = [kSecValueData as String: data] as CFDictionary
        let item = query as CFDictionary
        var status = SecItemUpdate(item, attributes)
        if status == errSecItemNotFound {
            query[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
            query[kSecValueData as String] = data
            status = SecItemAdd(query as CFDictionary, nil)
            if status == errSecDuplicateItem {
                status = SecItemUpdate(item, attributes)
            }
        }

        if status == errSecSuccess {
            call.resolve()
        } else {
            call.reject(message)
        }
    }

    @objc public func get(_ call: CAPPluginCall) {
        let message = "本机凭据无法恢复，请重新输入一次 API Key。"
        guard var query = item(for: call) else {
            call.reject(message)
            return
        }

        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        if status == errSecItemNotFound {
            call.resolve([:])
            return
        }

        guard status == errSecSuccess, let data = result as? Data,
              let value = String(data: data, encoding: .utf8),
              !value.isEmpty, value.utf16.count <= 16_384 else {
            call.reject(message)
            return
        }
        call.resolve(["value": value])
    }

    @objc public func remove(_ call: CAPPluginCall) {
        let message = "本机凭据删除失败，请重试。"
        guard let query = item(for: call) else {
            call.reject(message)
            return
        }
        delete(query, call: call, message: message)
    }

    @objc public func clear(_ call: CAPPluginCall) {
        delete(keychain, call: call, message: "本机凭据清除失败，请重试。")
    }

    private func delete(_ query: [String: Any], call: CAPPluginCall, message: String) {
        let status = SecItemDelete(query as CFDictionary)
        if status == errSecSuccess || status == errSecItemNotFound {
            call.resolve()
        } else {
            call.reject(message)
        }
    }
}

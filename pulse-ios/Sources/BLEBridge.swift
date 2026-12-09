import CoreBluetooth
import UIKit
import WebKit

/// Ponte entre o navigator.bluetooth da página (ble-polyfill.js) e o CoreBluetooth.
/// Só executa o que a página pede (os comandos de leitura da H59 ficam no código web);
/// aqui não existe nenhum comando próprio para a pulseira.
final class BLEBridge: NSObject, WKScriptMessageHandler, CBCentralManagerDelegate, CBPeripheralDelegate {
    weak var webView: WKWebView?
    weak var presenter: UIViewController?

    private var central: CBCentralManager!
    private var peripherals: [String: CBPeripheral] = [:]
    private var whenPoweredOn: [(Error?) -> Void] = []

    // Esperas por resposta (id da mensagem JS).
    private var connectWaiters: [String: [Int]] = [:]
    private var serviceWaiters: [String: [(Int, CBUUID)]] = [:]
    private var discoveringServices: Set<String> = []
    private var charWaiters: [ObjectIdentifier: [(Int, CBUUID)]] = [:]
    private var discoveringChars: Set<ObjectIdentifier> = []
    private var readWaiters: [ObjectIdentifier: [Int]] = [:]
    private var writeWaiters: [ObjectIdentifier: [Int]] = [:]
    private var notifyWaiters: [ObjectIdentifier: [Int]] = [:]
    private var notifyKeys: [ObjectIdentifier: String] = [:]

    // Busca de aparelhos.
    private var scanFound: [String: (CBPeripheral, String)] = [:]
    private var scanTimer: Timer?

    private let lastBandKey = "pulse.lastBand"
    private static let bandServices = [
        CBUUID(string: "6e40fff0-b5a3-f393-e0a9-e50e24dcca9e"),
        CBUUID(string: "de5bf728-d711-4e47-af26-65e3012a5dc7"),
    ]

    override init() {
        super.init()
        central = CBCentralManager(delegate: self, queue: .main)
    }

    // MARK: - JS <-> nativo

    func userContentController(_ uc: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let m = message.body as? [String: Any], let id = m["id"] as? Int, let op = m["op"] as? String else { return }
        let dev = m["device"] as? String ?? ""
        switch op {
        case "availability":
            resolve(id, central.state == .poweredOn)
        case "requestDevice":
            withPower(id) { self.requestDevice(id, prefixes: m["namePrefixes"] as? [String] ?? [], acceptAll: m["acceptAll"] as? Bool ?? false) }
        case "connect":
            withPower(id) { self.connect(id, dev) }
        case "disconnect":
            if let p = peripherals[dev] { central.cancelPeripheralConnection(p) }
        case "getService":
            getService(id, dev, CBUUID(string: m["service"] as? String ?? ""))
        case "getCharacteristic":
            getCharacteristic(id, dev, CBUUID(string: m["service"] as? String ?? ""), CBUUID(string: m["characteristic"] as? String ?? ""))
        case "read", "write", "notify":
            guard let c = characteristic(dev, m["service"] as? String, m["characteristic"] as? String), let p = peripherals[dev] else {
                return reject(id, "NotFoundError", "Característica não encontrada.")
            }
            let k = ObjectIdentifier(c)
            if op == "read" {
                readWaiters[k, default: []].append(id)
                p.readValue(for: c)
            } else if op == "write" {
                let data = Data(base64Encoded: m["data"] as? String ?? "") ?? Data()
                let wantResponse = (m["withResponse"] as? Bool ?? true) || !c.properties.contains(.writeWithoutResponse)
                if wantResponse {
                    writeWaiters[k, default: []].append(id)
                    p.writeValue(data, for: c, type: .withResponse)
                } else {
                    p.writeValue(data, for: c, type: .withoutResponse)
                    resolve(id, nil)
                }
            } else {
                notifyKeys[k] = m["key"] as? String
                notifyWaiters[k, default: []].append(id)
                p.setNotifyValue(true, for: c)
            }
        default:
            reject(id, "NotSupportedError", "Operação não suportada: \(op)")
        }
    }

    private func js(_ v: Any?) -> String {
        guard let v = v else { return "null" }
        if let d = try? JSONSerialization.data(withJSONObject: [v]), let s = String(data: d, encoding: .utf8) {
            return String(s.dropFirst().dropLast())
        }
        return "null"
    }
    private func eval(_ s: String) { webView?.evaluateJavaScript(s, completionHandler: nil) }
    private func resolve(_ id: Int, _ v: Any?) { eval("window.__pulseBle && window.__pulseBle.resolve(\(id), \(js(v)))") }
    private func reject(_ id: Int, _ name: String, _ msg: String) { eval("window.__pulseBle && window.__pulseBle.reject(\(id), \(js(name)), \(js(msg)))") }

    // MARK: - Ligar o Bluetooth

    private func withPower(_ id: Int, _ run: @escaping () -> Void) {
        switch central.state {
        case .poweredOn: run()
        case .unauthorized: reject(id, "NotAllowedError", "O Pulse AI não tem permissão de Bluetooth. Ative em Ajustes → Pulse AI → Bluetooth.")
        case .poweredOff: reject(id, "NotFoundError", "O Bluetooth do iPhone está desligado.")
        case .unsupported: reject(id, "NotSupportedError", "Este aparelho não tem Bluetooth de baixo consumo.")
        default:
            whenPoweredOn.append { err in if err == nil { run() } else { self.reject(id, "NotFoundError", "Bluetooth indisponível.") } }
        }
    }

    func centralManagerDidUpdateState(_ c: CBCentralManager) {
        guard c.state != .unknown && c.state != .resetting else { return }
        let ws = whenPoweredOn
        whenPoweredOn = []
        ws.forEach { $0(c.state == .poweredOn ? nil : NSError(domain: "ble", code: 1)) }
    }

    // MARK: - Escolher a pulseira

    private func matches(_ name: String?, _ prefixes: [String], _ acceptAll: Bool) -> Bool {
        if acceptAll { return true }
        guard let n = name else { return false }
        return prefixes.isEmpty || prefixes.contains { n.hasPrefix($0) }
    }

    private func requestDevice(_ id: Int, prefixes: [String], acceptAll: Bool) {
        // 1) A pulseira usada da última vez (reconecta sem perguntar).
        if !acceptAll, let saved = UserDefaults.standard.string(forKey: lastBandKey), let uuid = UUID(uuidString: saved),
           let p = central.retrievePeripherals(withIdentifiers: [uuid]).first {
            peripherals[p.identifier.uuidString] = p
            return resolve(id, ["id": p.identifier.uuidString, "name": p.name ?? "H59"])
        }
        // 2) Pulseira já conectada ao iPhone (ela some da busca enquanto está conectada).
        scanFound = [:]
        for p in central.retrieveConnectedPeripherals(withServices: BLEBridge.bandServices) where matches(p.name, prefixes, acceptAll) {
            scanFound[p.identifier.uuidString] = (p, p.name ?? "Pulseira conectada")
        }
        // 3) Busca por alguns segundos.
        scanPrefixes = prefixes
        scanAcceptAll = acceptAll
        central.scanForPeripherals(withServices: nil, options: [CBCentralManagerScanOptionAllowDuplicatesKey: false])
        scanTimer?.invalidate()
        scanTimer = Timer.scheduledTimer(withTimeInterval: 6, repeats: false) { [weak self] _ in
            self?.finishScan(id, prefixes: prefixes, acceptAll: acceptAll)
        }
    }
    private var scanPrefixes: [String] = []
    private var scanAcceptAll = false

    func centralManager(_ c: CBCentralManager, didDiscover p: CBPeripheral, advertisementData ad: [String: Any], rssi: NSNumber) {
        let name = (ad[CBAdvertisementDataLocalNameKey] as? String) ?? p.name
        guard matches(name, scanPrefixes, scanAcceptAll) else { return }
        scanFound[p.identifier.uuidString] = (p, name ?? "Sem nome")
    }

    private func finishScan(_ id: Int, prefixes: [String], acceptAll: Bool) {
        central.stopScan()
        let found = scanFound.values.sorted { $0.1 < $1.1 }
        if found.isEmpty {
            return reject(id, "NotFoundError", "Nenhuma pulseira encontrada. Deixe a pulseira perto do iPhone, com a tela acesa.")
        }
        let choose: (CBPeripheral, String) -> Void = { p, name in
            self.peripherals[p.identifier.uuidString] = p
            UserDefaults.standard.set(p.identifier.uuidString, forKey: self.lastBandKey)
            self.resolve(id, ["id": p.identifier.uuidString, "name": name])
        }
        if found.count == 1 && !acceptAll { return choose(found[0].0, found[0].1) }
        guard let vc = presenter else { return choose(found[0].0, found[0].1) }
        let sheet = UIAlertController(title: "Escolha a pulseira", message: nil, preferredStyle: .actionSheet)
        for (p, name) in found.prefix(20) {
            sheet.addAction(UIAlertAction(title: name, style: .default) { _ in choose(p, name) })
        }
        sheet.addAction(UIAlertAction(title: "Cancelar", style: .cancel) { _ in
            self.reject(id, "NotFoundError", "User cancelled the requestDevice() chooser.")
        })
        sheet.popoverPresentationController?.sourceView = vc.view
        vc.present(sheet, animated: true)
    }

    // MARK: - Conexão

    private func connect(_ id: Int, _ dev: String) {
        guard let p = peripherals[dev] else { return reject(id, "NotFoundError", "Pulseira não encontrada.") }
        p.delegate = self
        if p.state == .connected { return resolve(id, true) }
        connectWaiters[dev, default: []].append(id)
        central.connect(p, options: nil)
        // O iOS não desiste sozinho de conectar: limite de 20 s.
        DispatchQueue.main.asyncAfter(deadline: .now() + 20) { [weak self] in
            guard let self = self, let ws = self.connectWaiters[dev], ws.contains(id) else { return }
            self.connectWaiters[dev] = nil
            self.central.cancelPeripheralConnection(p)
            ws.forEach { self.reject($0, "NetworkError", "A pulseira não respondeu. Ela pode estar longe ou conectada a outro aparelho (notebook).") }
            UserDefaults.standard.removeObject(forKey: self.lastBandKey)
        }
    }

    func centralManager(_ c: CBCentralManager, didConnect p: CBPeripheral) {
        let dev = p.identifier.uuidString
        let ws = connectWaiters[dev] ?? []
        connectWaiters[dev] = nil
        ws.forEach { resolve($0, true) }
    }

    func centralManager(_ c: CBCentralManager, didFailToConnect p: CBPeripheral, error: Error?) {
        let dev = p.identifier.uuidString
        let ws = connectWaiters[dev] ?? []
        connectWaiters[dev] = nil
        ws.forEach { reject($0, "NetworkError", error?.localizedDescription ?? "Falha ao conectar.") }
    }

    func centralManager(_ c: CBCentralManager, didDisconnectPeripheral p: CBPeripheral, error: Error?) {
        let dev = p.identifier.uuidString
        discoveringServices.remove(dev)
        eval("window.__pulseBle && window.__pulseBle.disconnected(\(js(dev)))")
    }

    // MARK: - Serviços e características

    private func getService(_ id: Int, _ dev: String, _ uuid: CBUUID) {
        guard let p = peripherals[dev], p.state == .connected else { return reject(id, "NetworkError", "Pulseira desconectada.") }
        if let services = p.services, !discoveringServices.contains(dev) {
            return services.contains(where: { $0.uuid == uuid }) ? resolve(id, true) : reject(id, "NotFoundError", "Serviço ausente.")
        }
        serviceWaiters[dev, default: []].append((id, uuid))
        if !discoveringServices.contains(dev) {
            discoveringServices.insert(dev)
            p.discoverServices(nil)
        }
    }

    func peripheral(_ p: CBPeripheral, didDiscoverServices error: Error?) {
        let dev = p.identifier.uuidString
        discoveringServices.remove(dev)
        let ws = serviceWaiters[dev] ?? []
        serviceWaiters[dev] = nil
        for (id, uuid) in ws {
            if p.services?.contains(where: { $0.uuid == uuid }) == true { resolve(id, true) } else { reject(id, "NotFoundError", "Serviço ausente.") }
        }
    }

    private func service(_ p: CBPeripheral, _ uuid: CBUUID) -> CBService? { p.services?.first { $0.uuid == uuid } }

    private func characteristic(_ dev: String, _ s: String?, _ c: String?) -> CBCharacteristic? {
        guard let p = peripherals[dev], let s = s, let c = c, let svc = service(p, CBUUID(string: s)) else { return nil }
        let cu = CBUUID(string: c)
        return svc.characteristics?.first { $0.uuid == cu }
    }

    private func getCharacteristic(_ id: Int, _ dev: String, _ s: CBUUID, _ c: CBUUID) {
        guard let p = peripherals[dev], let svc = service(p, s) else { return reject(id, "NotFoundError", "Serviço ausente.") }
        let k = ObjectIdentifier(svc)
        if let chars = svc.characteristics, !discoveringChars.contains(k) {
            return chars.contains(where: { $0.uuid == c }) ? resolve(id, true) : reject(id, "NotFoundError", "Característica ausente.")
        }
        charWaiters[k, default: []].append((id, c))
        if !discoveringChars.contains(k) {
            discoveringChars.insert(k)
            p.discoverCharacteristics(nil, for: svc)
        }
    }

    func peripheral(_ p: CBPeripheral, didDiscoverCharacteristicsFor svc: CBService, error: Error?) {
        let k = ObjectIdentifier(svc)
        discoveringChars.remove(k)
        let ws = charWaiters[k] ?? []
        charWaiters[k] = nil
        for (id, uuid) in ws {
            if svc.characteristics?.contains(where: { $0.uuid == uuid }) == true { resolve(id, true) } else { reject(id, "NotFoundError", "Característica ausente.") }
        }
    }

    // MARK: - Leitura, escrita e notificações

    func peripheral(_ p: CBPeripheral, didUpdateValueFor c: CBCharacteristic, error: Error?) {
        let k = ObjectIdentifier(c)
        let b64 = (c.value ?? Data()).base64EncodedString()
        if let ws = readWaiters[k], !ws.isEmpty {
            readWaiters[k] = nil
            ws.forEach { error == nil ? resolve($0, b64) : reject($0, "NetworkError", error!.localizedDescription) }
        }
        if error == nil, let key = notifyKeys[k] {
            eval("window.__pulseBle && window.__pulseBle.notify(\(js(key)), \(js(b64)))")
        }
    }

    func peripheral(_ p: CBPeripheral, didWriteValueFor c: CBCharacteristic, error: Error?) {
        let k = ObjectIdentifier(c)
        guard var ws = writeWaiters[k], !ws.isEmpty else { return }
        let id = ws.removeFirst()
        writeWaiters[k] = ws
        error == nil ? resolve(id, nil) : reject(id, "NetworkError", error!.localizedDescription)
    }

    func peripheral(_ p: CBPeripheral, didUpdateNotificationStateFor c: CBCharacteristic, error: Error?) {
        let k = ObjectIdentifier(c)
        let ws = notifyWaiters[k] ?? []
        notifyWaiters[k] = nil
        ws.forEach { error == nil ? resolve($0, nil) : reject($0, "NetworkError", error!.localizedDescription) }
    }
}

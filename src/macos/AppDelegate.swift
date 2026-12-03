import Cocoa
import WebKit
import CoreAudio
import CoreBluetooth

// =============================================================================
// Native macOS CoreAudio Output Device Manager (Speakers, AirPods, Earphones)
// =============================================================================
struct AudioOutputDeviceInfo: Codable {
    let id: UInt32
    let name: String
    let type: String // "airpods" | "bluetooth" | "headphones" | "usb" | "speaker"
    let isDefault: Bool
}

class CoreAudioManager {
    static func defaultOutputDeviceID() -> AudioDeviceID {
        var deviceID = AudioDeviceID(0)
        var size = UInt32(MemoryLayout<AudioDeviceID>.size)
        var address = AudioObjectPropertyAddress(
            mSelector: kAudioHardwarePropertyDefaultOutputDevice,
            mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMain
        )
        AudioObjectGetPropertyData(AudioObjectID(kAudioObjectSystemObject), &address, 0, nil, &size, &deviceID)
        return deviceID
    }

    static func hasOutputStreams(_ deviceID: AudioDeviceID) -> Bool {
        var address = AudioObjectPropertyAddress(
            mSelector: kAudioDevicePropertyStreamConfiguration,
            mScope: kAudioDevicePropertyScopeOutput,
            mElement: kAudioObjectPropertyElementMain
        )
        var size: UInt32 = 0
        guard AudioObjectGetPropertyDataSize(deviceID, &address, 0, nil, &size) == noErr, size > 0 else {
            return false
        }
        let raw = UnsafeMutableRawPointer.allocate(byteCount: Int(size), alignment: MemoryLayout<AudioBufferList>.alignment)
        defer { raw.deallocate() }
        let abl = raw.bindMemory(to: AudioBufferList.self, capacity: 1)
        guard AudioObjectGetPropertyData(deviceID, &address, 0, nil, &size, abl) == noErr else {
            return false
        }
        let buffers = UnsafeMutableAudioBufferListPointer(abl)
        var channels: UInt32 = 0
        for buf in buffers {
            channels += buf.mNumberChannels
        }
        return channels > 0
    }

    static func deviceName(_ deviceID: AudioDeviceID) -> String {
        var address = AudioObjectPropertyAddress(
            mSelector: kAudioDevicePropertyDeviceNameCFString,
            mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMain
        )
        var name: Unmanaged<CFString>?
        var size = UInt32(MemoryLayout<Unmanaged<CFString>?>.size)
        let status = AudioObjectGetPropertyData(deviceID, &address, 0, nil, &size, &name)
        if status == noErr, let cf = name?.takeRetainedValue() {
            return cf as String
        }
        return "Audio Output \(deviceID)"
    }

    static func deviceTransport(_ deviceID: AudioDeviceID, name: String) -> String {
        let lower = name.lowercased()
        if lower.contains("airpod") || lower.contains("buds") || lower.contains("earbud") {
            return "airpods"
        }
        if lower.contains("headphone") || lower.contains("earphone") || lower.contains("headset") {
            return "headphones"
        }
        var transport: UInt32 = 0
        var size = UInt32(MemoryLayout<UInt32>.size)
        var address = AudioObjectPropertyAddress(
            mSelector: kAudioDevicePropertyTransportType,
            mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMain
        )
        if AudioObjectGetPropertyData(deviceID, &address, 0, nil, &size, &transport) == noErr {
            if transport == kAudioDeviceTransportTypeBluetooth || transport == kAudioDeviceTransportTypeBluetoothLE {
                return "bluetooth"
            }
            if transport == kAudioDeviceTransportTypeUSB {
                return "usb"
            }
        }
        return "speaker"
    }

    static func listOutputDevices() -> [AudioOutputDeviceInfo] {
        var address = AudioObjectPropertyAddress(
            mSelector: kAudioHardwarePropertyDevices,
            mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMain
        )
        var size: UInt32 = 0
        guard AudioObjectGetPropertyDataSize(AudioObjectID(kAudioObjectSystemObject), &address, 0, nil, &size) == noErr, size > 0 else {
            return []
        }
        let count = Int(size) / MemoryLayout<AudioDeviceID>.size
        var ids = [AudioDeviceID](repeating: 0, count: count)
        guard AudioObjectGetPropertyData(AudioObjectID(kAudioObjectSystemObject), &address, 0, nil, &size, &ids) == noErr else {
            return []
        }
        let currentDefault = defaultOutputDeviceID()
        var results: [AudioOutputDeviceInfo] = []
        for id in ids {
            guard hasOutputStreams(id) else { continue }
            let name = deviceName(id)
            // Skip virtual/null aggregate probes if unnamed
            if name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { continue }
            let type = deviceTransport(id, name: name)
            results.append(AudioOutputDeviceInfo(id: id, name: name, type: type, isDefault: id == currentDefault))
        }
        return results
    }

    static func setDefaultOutputDevice(_ deviceID: AudioDeviceID) -> Bool {
        var id = deviceID
        let size = UInt32(MemoryLayout<AudioDeviceID>.size)
        var address = AudioObjectPropertyAddress(
            mSelector: kAudioHardwarePropertyDefaultOutputDevice,
            mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMain
        )
        let status = AudioObjectSetPropertyData(AudioObjectID(kAudioObjectSystemObject), &address, 0, nil, size, &id)
        return status == noErr
    }
}

// =============================================================================
// Native macOS CoreBluetooth Peripheral for QELORA Connect (Phone <-> Mac BLE)
// =============================================================================
class QeloraBlePeripheral: NSObject, CBPeripheralManagerDelegate {
    static let serviceUUID = CBUUID(string: "6E400001-B5A3-F393-E0A9-E50E24DCCA9E")
    static let infoCharUUID = CBUUID(string: "6E400002-B5A3-F393-E0A9-E50E24DCCA9E")
    static let cmdCharUUID = CBUUID(string: "6E400003-B5A3-F393-E0A9-E50E24DCCA9E")

    private var peripheral: CBPeripheralManager?
    private var infoChar: CBMutableCharacteristic?
    private var cmdChar: CBMutableCharacteristic?
    private var serviceAdded = false
    var pairPayload: Data = "{}".data(using: .utf8)!
    var onCommand: ((String) -> Void)?
    var onStatusChanged: ((String) -> Void)?
    private(set) var statusLabel: String = "initializing"

    func start() {
        if peripheral == nil {
            peripheral = CBPeripheralManager(delegate: self, queue: DispatchQueue(label: "com.qelora.ble"))
        }
    }

    func updatePairInfo(_ json: String) {
        if let d = json.data(using: .utf8) {
            pairPayload = d
        }
    }

    func peripheralManagerDidUpdateState(_ peripheral: CBPeripheralManager) {
        switch peripheral.state {
        case .poweredOn:
            statusLabel = "advertising"
            if !serviceAdded {
                let info = CBMutableCharacteristic(
                    type: QeloraBlePeripheral.infoCharUUID,
                    properties: [.read],
                    value: nil,
                    permissions: [.readable]
                )
                let cmd = CBMutableCharacteristic(
                    type: QeloraBlePeripheral.cmdCharUUID,
                    properties: [.write, .writeWithoutResponse],
                    value: nil,
                    permissions: [.writeable]
                )
                self.infoChar = info
                self.cmdChar = cmd
                let service = CBMutableService(type: QeloraBlePeripheral.serviceUUID, primary: true)
                service.characteristics = [info, cmd]
                peripheral.add(service)
                serviceAdded = true
            }
            let host = Host.current().localizedName ?? "Mac"
            let advName = "QELORA \(host)".prefix(20)
            peripheral.startAdvertising([
                CBAdvertisementDataServiceUUIDsKey: [QeloraBlePeripheral.serviceUUID],
                CBAdvertisementDataLocalNameKey: String(advName)
            ])
        case .unauthorized:
            statusLabel = "unauthorized"
        case .poweredOff:
            statusLabel = "poweredOff"
        default:
            statusLabel = "unavailable"
        }
        DispatchQueue.main.async {
            self.onStatusChanged?(self.statusLabel)
        }
    }

    func peripheralManager(_ peripheral: CBPeripheralManager, didReceiveRead request: CBATTRequest) {
        if request.characteristic.uuid == QeloraBlePeripheral.infoCharUUID {
            if request.offset <= pairPayload.count {
                request.value = pairPayload.subdata(in: request.offset..<pairPayload.count)
                peripheral.respond(to: request, withResult: .success)
            } else {
                peripheral.respond(to: request, withResult: .invalidOffset)
            }
        } else {
            peripheral.respond(to: request, withResult: .attributeNotFound)
        }
    }

    func peripheralManager(_ peripheral: CBPeripheralManager, didReceiveWrite requests: [CBATTRequest]) {
        for req in requests {
            if req.characteristic.uuid == QeloraBlePeripheral.cmdCharUUID,
               let val = req.value,
               let text = String(data: val, encoding: .utf8) {
                DispatchQueue.main.async {
                    self.onCommand?(text)
                }
            }
            peripheral.respond(to: req, withResult: .success)
        }
    }
}

// =============================================================================
// Draggable Borderless Titlebar Window & Main QELORA AppDelegate
// =============================================================================
class DraggableWindow: NSWindow {
    override func sendEvent(_ event: NSEvent) {
        if event.type == .leftMouseDown {
            let loc = event.locationInWindow
            let topBarHeight: CGFloat = 52
            let isTopBar = loc.y >= (self.frame.height - topBarHeight)
            let rightEdge = self.frame.width
            let centerX = rightEdge / 2.0
            let isInCenterSearch = abs(loc.x - centerX) <= 220
            let isDragRegion = isTopBar && !isInCenterSearch && (loc.x >= 82 && loc.x <= (rightEdge - 110))

            if isDragRegion {
                if event.clickCount == 2 {
                    self.zoom(nil)
                    return
                }
                self.performDrag(with: event)
                return
            }
        }
        super.sendEvent(event)
    }
}

class AppDelegate: NSObject, NSApplicationDelegate, NSWindowDelegate, WKNavigationDelegate, WKScriptMessageHandler {
    var window: NSWindow!
    var webView: WKWebView!
    var statusItem: NSStatusItem?
    var serverProcess: Process?
    var appearanceObserver: NSKeyValueObservation?
    var lightIcon: NSImage?
    var darkIcon: NSImage?
    var currentEffectiveTheme: String = "light"
    let serverPort = 54321
    var retryCount = 0
    private var blePeripheral: QeloraBlePeripheral?
    private var cachedBlePairPayload: String = ""
    private var appActivity: NSObjectProtocol?
    private var playbackSyncTimer: Timer?
    let beatGlowController = BeatGlowController()
    lazy var beatGlowWindow = BeatGlowSettingsWindow(controller: beatGlowController)
    let lyricsController = LyricsController()
    lazy var lyricsStageWindow = LyricsStageWindow(controller: lyricsController)

    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.setActivationPolicy(.regular)

        // Prevent macOS App Nap from throttling WKWebView audio timers while Playful Lyrics or Beat Glow runs
        appActivity = ProcessInfo.processInfo.beginActivity(
            options: [.userInitiatedAllowingIdleSystemSleep, .latencyCritical],
            reason: "QELORA real-time audio playback, Beat Glow, and synced lyrics"
        )

        beatGlowController.onStateChangedForWeb = { [weak self] stateDict in
            DispatchQueue.main.async {
                self?.pushBeatGlowStateToWebView(stateDict)
            }
        }
        lyricsController.beatStrengthProvider = { [weak self] in
            self?.beatGlowController.currentBeatStrength() ?? 0
        }
        lyricsController.onTransportAction = { [weak self] cmd in
            DispatchQueue.main.async {
                if cmd == "toggle" { self?.togglePlayback() }
                else if cmd == "next" { self?.nextTrack() }
                else if cmd == "prev" { self?.prevTrack() }
            }
        }

        loadAdaptiveIcons()
        startServerIfNeeded()
        setupWindow()
        setupMenu()
        setupStatusBarItem()
        observeSystemAppearance()
        setupCoreAudioWatcher()
        startPlaybackSyncPoller()
        // NOTE: Do NOT start CoreBluetooth on launch so macOS never prompts for Bluetooth permission until user chooses Connect -> Bluetooth!
        loadApp()

        NSApp.activate(ignoringOtherApps: true)
    }

    /// Active 10 Hz bridge poll keeping Playful Lyrics & Beat Glow (Music + Shorts!) locked in real time.
    private var pollTickCount: Int = 0
    private func startPlaybackSyncPoller() {
        playbackSyncTimer?.invalidate()
        let t = Timer(timeInterval: 0.10, repeats: true) { [weak self] _ in
            guard let self = self else { return }
            self.pollTickCount += 1
            let stageOpen = self.lyricsStageWindow.isVisible
            let glowOn = self.beatGlowController.beatGlow
            // Poll at 10 Hz when Lyrics or Beat Glow Music mode is active; 2 Hz when Steady
            if stageOpen || (glowOn && (self.beatGlowController.motion == .music ? (self.pollTickCount % 2 == 0) : (self.pollTickCount % 5 == 0))) {
                self.pollPlaybackSnapshotOnce()
            }
        }
        RunLoop.main.add(t, forMode: .common)
        playbackSyncTimer = t
    }

    private func pollPlaybackSnapshotOnce() {
        guard let wv = self.webView else { return }
        wv.evaluateJavaScript("window.__qeloraPlaybackSnapshot && window.__qeloraPlaybackSnapshot()") { [weak self] result, _ in
            guard let self = self,
                  let jsonStr = result as? String,
                  let data = jsonStr.data(using: .utf8),
                  let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
                return
            }
            let playing = obj["isPlaying"] as? Bool ?? false
            let mediaKind = (obj["mediaKind"] as? String) ?? "song"
            let mediaId = (obj["mediaId"] as? String) ?? (obj["trackId"] as? String ?? "")
            let pos = (obj["position"] as? NSNumber)?.doubleValue ?? 0
            let muted = obj["muted"] as? Bool ?? false

            // Update Beat Glow for BOTH Music songs AND Short videos!
            self.beatGlowController.updatePlaybackState(
                playing: playing,
                trackId: mediaId,
                kind: mediaKind,
                position: pos,
                muted: muted
            )

            // Sync Playful Lyrics strictly for songs
            if mediaKind != "short" {
                let trackId = obj["trackId"] as? String ?? ""
                let synced = (obj["syncedLyrics"] as? String) ?? ""
                let plain = (obj["plainLyrics"] as? String) ?? ""
                let lyricsLoaded = obj["lyricsLoaded"] as? Bool ?? false

                self.lyricsController.updatePlaybackClock(position: pos, isPlaying: playing)

                let trackChanged = !trackId.isEmpty && trackId != self.lyricsController.currentTrackId
                let gainedSynced = !synced.isEmpty && !self.lyricsController.hasSyncedLyrics
                let gainedPlain = !plain.isEmpty && !self.lyricsController.hasLoadedLyrics
                let resolvedNotFound = lyricsLoaded && self.lyricsController.status == .loading && !self.lyricsController.hasLoadedLyrics

                if trackChanged || gainedSynced || gainedPlain || resolvedNotFound {
                    let title = obj["title"] as? String ?? ""
                    let artist = obj["artist"] as? String ?? ""
                    let artwork = obj["artwork"] as? String
                    let dur = (obj["duration"] as? NSNumber)?.doubleValue ?? 210
                    self.lyricsController.updateTrack(
                        trackId: trackId,
                        title: title,
                        artist: artist,
                        artworkURL: artwork,
                        duration: dur,
                        syncedLyrics: synced,
                        plainLyrics: plain,
                        lyricsLoaded: lyricsLoaded,
                        position: pos,
                        isPlaying: playing
                    )
                }
            }
        }
    }

    func pushBeatGlowStateToWebView(_ stateDict: [String: Any]? = nil) {
        guard let wv = self.webView else { return }
        let payload = stateDict ?? beatGlowController.exportWebState()
        if let jsonData = try? JSONSerialization.data(withJSONObject: payload),
           let jsonStr = String(data: jsonData, encoding: .utf8) {
            wv.evaluateJavaScript("window.onNativeBeatGlowState && window.onNativeBeatGlowState(\(jsonStr));", completionHandler: nil)
        }
    }

    @objc func openBeatGlowSettings() {
        beatGlowWindow.show(appearance: window?.appearance)
    }

    @objc func toggleBeatGlowFromMenu() {
        beatGlowController.beatGlow.toggle()
    }

    @objc func previewBeatGlowFromMenu() {
        beatGlowController.previewBeatGlow()
    }

    @objc func openPlayfulLyricsStage() {
        lyricsStageWindow.show(appearance: window?.appearance)
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.08) { [weak self] in
            self?.pollPlaybackSnapshotOnce()
        }
    }

    func setupStatusBarItem() {
        let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
        if let btn = item.button {
            if let img = NSImage(systemSymbolName: "music.note", accessibilityDescription: "QELORA") {
                img.isTemplate = true
                btn.image = img
            } else {
                btn.title = "♫"
            }
            btn.toolTip = "QELORA — Playing in Background"
        }
        let menu = NSMenu()
        menu.addItem(withTitle: "Show QELORA", action: #selector(showMainWindow), keyEquivalent: "")
        menu.addItem(NSMenuItem.separator())
        menu.addItem(withTitle: "Play / Pause", action: #selector(togglePlayback), keyEquivalent: "")
        menu.addItem(withTitle: "Next Track", action: #selector(nextTrack), keyEquivalent: "")
        menu.addItem(withTitle: "Previous Track", action: #selector(prevTrack), keyEquivalent: "")
        menu.addItem(NSMenuItem.separator())
        menu.addItem(withTitle: "Toggle Beat Glow", action: #selector(toggleBeatGlowFromMenu), keyEquivalent: "")
        menu.addItem(withTitle: "Beat Glow Controls…", action: #selector(openBeatGlowSettings), keyEquivalent: "")
        menu.addItem(withTitle: "Playful Lyrics Stage…", action: #selector(openPlayfulLyricsStage), keyEquivalent: "")
        menu.addItem(NSMenuItem.separator())
        menu.addItem(withTitle: "Quit QELORA", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        item.menu = menu
        self.statusItem = item
    }

    @objc func showMainWindow() {
        NSApp.activate(ignoringOtherApps: true)
        window?.makeKeyAndOrderFront(nil)
    }

    func startBleConnectLazily() {
        if blePeripheral == nil {
            let ble = QeloraBlePeripheral()
            ble.onCommand = { [weak self] rawCmd in
                guard let self = self, let wv = self.webView else { return }
                let escaped = rawCmd.replacingOccurrences(of: "\\", with: "\\\\")
                    .replacingOccurrences(of: "'", with: "\\'")
                    .replacingOccurrences(of: "\n", with: "")
                wv.evaluateJavaScript("window.onBluetoothRemoteCommand && window.onBluetoothRemoteCommand('\(escaped)');", completionHandler: nil)
            }
            ble.onStatusChanged = { [weak self] status in
                guard let self = self, let wv = self.webView else { return }
                wv.evaluateJavaScript("window.onNativeBleStatus && window.onNativeBleStatus('\(status)');", completionHandler: nil)
            }
            if !cachedBlePairPayload.isEmpty {
                ble.updatePairInfo(cachedBlePairPayload)
            }
            blePeripheral = ble
            ble.start()
        }
        refreshBlePairPayload()
    }

    func refreshBlePairPayload() {
        guard let url = URL(string: "http://127.0.0.1:\(serverPort)/api/remote/info") else { return }
        URLSession.shared.dataTask(with: url) { [weak self] data, _, _ in
            if let data = data, let text = String(data: data, encoding: .utf8) {
                self?.cachedBlePairPayload = text
                self?.blePeripheral?.updatePairInfo(text)
            }
        }.resume()
    }

    func setupCoreAudioWatcher() {
        let notifyJS: () -> Void = { [weak self] in
            DispatchQueue.main.async {
                self?.pushAudioDevicesToWebView()
            }
        }
        var addrDevices = AudioObjectPropertyAddress(
            mSelector: kAudioHardwarePropertyDevices,
            mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMain
        )
        var addrDefault = AudioObjectPropertyAddress(
            mSelector: kAudioHardwarePropertyDefaultOutputDevice,
            mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMain
        )
        AudioObjectAddPropertyListenerBlock(AudioObjectID(kAudioObjectSystemObject), &addrDevices, DispatchQueue.main) { _, _ in
            notifyJS()
        }
        AudioObjectAddPropertyListenerBlock(AudioObjectID(kAudioObjectSystemObject), &addrDefault, DispatchQueue.main) { _, _ in
            notifyJS()
        }
    }

    func pushAudioDevicesToWebView() {
        guard let wv = self.webView else { return }
        let devices = CoreAudioManager.listOutputDevices()
        if let jsonData = try? JSONEncoder().encode(devices),
           let jsonStr = String(data: jsonData, encoding: .utf8) {
            wv.evaluateJavaScript("window.onNativeAudioDevices && window.onNativeAudioDevices(\(jsonStr));", completionHandler: nil)
        }
    }

    func loadAdaptiveIcons() {
        if let resPath = Bundle.main.resourcePath {
            let lightPath = (resPath as NSString).appendingPathComponent("AppIconLight.png")
            let darkPath = (resPath as NSString).appendingPathComponent("AppIconDark.png")
            if FileManager.default.fileExists(atPath: lightPath) {
                lightIcon = NSImage(contentsOfFile: lightPath)
            }
            if FileManager.default.fileExists(atPath: darkPath) {
                darkIcon = NSImage(contentsOfFile: darkPath)
            }
        }
    }

    func isSystemDarkMode() -> Bool {
        let appearance = NSApp.effectiveAppearance
        return appearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua
    }

    func applyAdaptiveAppearance(mode: String) {
        let isDark = (mode == "dark")
        currentEffectiveTheme = isDark ? "dark" : "light"

        if isDark, let icon = darkIcon {
            NSApp.applicationIconImage = icon
        } else if !isDark, let icon = lightIcon {
            NSApp.applicationIconImage = icon
        }

        if let win = window {
            win.appearance = NSAppearance(named: isDark ? .darkAqua : .aqua)
            beatGlowWindow.updateAppearance(win.appearance)
            lyricsStageWindow.updateAppearance(win.appearance)
            win.backgroundColor = isDark
                ? NSColor(red: 14/255.0, green: 14/255.0, blue: 17/255.0, alpha: 1.0)
                : NSColor(red: 255/255.0, green: 255/255.0, blue: 255/255.0, alpha: 1.0)
        }
    }

    func observeSystemAppearance() {
        applyAdaptiveAppearance(mode: isSystemDarkMode() ? "dark" : "light")

        appearanceObserver = NSApp.observe(\.effectiveAppearance, options: [.new]) { [weak self] _, _ in
            guard let self = self else { return }
            let sysMode = self.isSystemDarkMode() ? "dark" : "light"
            DispatchQueue.main.async {
                if let wv = self.webView {
                    wv.evaluateJavaScript("window.onMacSystemAppearanceChanged && window.onMacSystemAppearanceChanged('\(sysMode)');", completionHandler: nil)
                }
            }
        }
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        if message.name == "spotytubeTheme", let mode = message.body as? String {
            DispatchQueue.main.async {
                self.applyAdaptiveAppearance(mode: mode)
            }
            return
        }
        if message.name == "qeloraAudio", let dict = message.body as? [String: Any] {
            let action = dict["action"] as? String ?? "list"
            if action == "select", let idNum = dict["id"] as? NSNumber {
                _ = CoreAudioManager.setDefaultOutputDevice(AudioDeviceID(idNum.uint32Value))
            }
            DispatchQueue.main.async {
                self.pushAudioDevicesToWebView()
            }
            return
        }
        if message.name == "qeloraBluetooth", let dict = message.body as? [String: Any] {
            let action = dict["action"] as? String ?? "status"
            if action == "updateInfo", let infoJson = dict["payload"] as? String {
                cachedBlePairPayload = infoJson
                blePeripheral?.updatePairInfo(infoJson)
            } else if action == "start" || action == "enable" {
                DispatchQueue.main.async {
                    self.startBleConnectLazily()
                }
            }
            let status = blePeripheral?.statusLabel ?? "standby"
            DispatchQueue.main.async {
                self.webView?.evaluateJavaScript("window.onNativeBleStatus && window.onNativeBleStatus('\(status)');", completionHandler: nil)
            }
            return
        }
        if message.name == "qeloraBeatGlow", let dict = message.body as? [String: Any] {
            DispatchQueue.main.async {
                let action = dict["action"] as? String ?? ""
                if action == "openSettings" {
                    self.openBeatGlowSettings()
                } else if action == "playback" {
                    let playing = dict["isPlaying"] as? Bool ?? false
                    let mediaId = dict["mediaId"] as? String ?? ""
                    let mediaKind = dict["mediaKind"] as? String ?? "song"
                    let pos = (dict["position"] as? NSNumber)?.doubleValue ?? 0
                    let muted = dict["muted"] as? Bool ?? false
                    self.beatGlowController.updatePlaybackState(
                        playing: playing,
                        trackId: mediaId,
                        kind: mediaKind,
                        position: pos,
                        muted: muted
                    )
                } else if action == "nowPlaying" {
                    self.beatGlowController.updateNowPlaying(
                        artworkURL: dict["artwork"] as? String,
                        fallbackHex: dict["hex"] as? String
                    )
                } else if action == "getState" {
                    self.pushBeatGlowStateToWebView()
                } else {
                    self.beatGlowController.applyWebAction(dict)
                }
            }
            return
        }
        if message.name == "qeloraLyrics", let dict = message.body as? [String: Any] {
            DispatchQueue.main.async {
                let action = dict["action"] as? String ?? ""
                if action == "open" {
                    self.openPlayfulLyricsStage()
                } else if action == "clock" {
                    let pos = (dict["position"] as? NSNumber)?.doubleValue ?? 0
                    let playing = dict["isPlaying"] as? Bool ?? false
                    self.beatGlowController.setPlaybackPlaying(playing)
                    self.lyricsController.updatePlaybackClock(position: pos, isPlaying: playing)
                } else if action == "track" {
                    let trackId = dict["trackId"] as? String ?? ""
                    let title = dict["title"] as? String ?? ""
                    let artist = dict["artist"] as? String ?? ""
                    let art = dict["artwork"] as? String
                    let dur = (dict["duration"] as? NSNumber)?.doubleValue ?? 210
                    let synced = dict["syncedLyrics"] as? String
                    let plain = dict["plainLyrics"] as? String
                    let lyricsLoaded = dict["lyricsLoaded"] as? Bool ?? false
                    let pos = (dict["position"] as? NSNumber)?.doubleValue
                    let playing = dict["isPlaying"] as? Bool
                    if let p = playing {
                        self.beatGlowController.setPlaybackPlaying(p)
                    }
                    self.lyricsController.updateTrack(
                        trackId: trackId,
                        title: title,
                        artist: artist,
                        artworkURL: art,
                        duration: dur,
                        syncedLyrics: synced,
                        plainLyrics: plain,
                        lyricsLoaded: lyricsLoaded,
                        position: pos,
                        isPlaying: playing
                    )
                }
            }
        }
    }

    func setupWindow() {
        let screenRect = NSScreen.main?.visibleFrame ?? NSRect(x: 100, y: 100, width: 1380, height: 920)
        let width: CGFloat = min(1380, screenRect.width * 0.92)
        let height: CGFloat = min(920, screenRect.height * 0.92)
        let windowRect = NSRect(x: (screenRect.width - width) / 2 + screenRect.origin.x,
                               y: (screenRect.height - height) / 2 + screenRect.origin.y,
                               width: width,
                               height: height)

        window = DraggableWindow(contentRect: windowRect,
                                 styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
                                 backing: .buffered,
                                 defer: false)

        window.minSize = NSSize(width: 960, height: 640)
        window.title = "QELORA"
        window.delegate = self
        window.titlebarAppearsTransparent = true
        window.titleVisibility = .hidden
        window.isMovableByWindowBackground = false

        let initialDark = isSystemDarkMode()
        window.appearance = NSAppearance(named: initialDark ? .darkAqua : .aqua)
        window.backgroundColor = initialDark
            ? NSColor(red: 14/255.0, green: 14/255.0, blue: 17/255.0, alpha: 1.0)
            : NSColor(red: 255/255.0, green: 255/255.0, blue: 255/255.0, alpha: 1.0)

        let config = WKWebViewConfiguration()
        config.mediaTypesRequiringUserActionForPlayback = []
        let userContent = WKUserContentController()
        userContent.add(self, name: "spotytubeTheme")
        userContent.add(self, name: "qeloraAudio")
        userContent.add(self, name: "qeloraBluetooth")
        userContent.add(self, name: "qeloraBeatGlow")
        userContent.add(self, name: "qeloraLyrics")
        config.userContentController = userContent

        webView = WKWebView(frame: window.contentView!.bounds, configuration: config)
        webView.autoresizingMask = [.width, .height]
        webView.navigationDelegate = self
        webView.setValue(false, forKey: "drawsBackground")

        window.contentView?.addSubview(webView)
        window.makeKeyAndOrderFront(nil)
    }

    func bundledBinDir() -> String? {
        if let resourcePath = Bundle.main.resourcePath {
            let dir = (resourcePath as NSString).appendingPathComponent("bin")
            if FileManager.default.fileExists(atPath: dir) {
                return dir
            }
        }
        let devVendorBin = (FileManager.default.currentDirectoryPath as NSString).appendingPathComponent("vendor/bin")
        if FileManager.default.fileExists(atPath: devVendorBin) {
            return devVendorBin
        }
        return nil
    }

    func findNodeExecutable() -> String? {
        if let binDir = bundledBinDir() {
            let bundledNode = (binDir as NSString).appendingPathComponent("node")
            if FileManager.default.isExecutableFile(atPath: bundledNode) {
                return bundledNode
            }
        }
        for path in ["/opt/homebrew/bin/node", "/usr/local/bin/node", "/usr/bin/node"] {
            if FileManager.default.isExecutableFile(atPath: path) { return path }
        }
        return nil
    }

    func startServerIfNeeded() {
        var serverScriptPath: String?
        if let resourcePath = Bundle.main.resourcePath {
            let bundledServer = (resourcePath as NSString).appendingPathComponent("server/server.js")
            if FileManager.default.fileExists(atPath: bundledServer) {
                serverScriptPath = bundledServer
            }
        }
        if serverScriptPath == nil {
            let devServer = (FileManager.default.currentDirectoryPath as NSString).appendingPathComponent("src/server/server.js")
            if FileManager.default.fileExists(atPath: devServer) {
                serverScriptPath = devServer
            }
        }

        let expectedVersion = (Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String) ?? "2.7.0"
        let statusUrl = URL(string: "http://127.0.0.1:\(serverPort)/api/status")!
        var request = URLRequest(url: statusUrl, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 0.6)
        request.timeoutInterval = 0.6

        let semaphore = DispatchSemaphore(value: 0)
        var serverRunning = false
        var serverMatchesBundle = false

        URLSession.shared.dataTask(with: request) { data, response, _ in
            if let httpResponse = response as? HTTPURLResponse, httpResponse.statusCode == 200 {
                serverRunning = true
                if let data = data,
                   let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
                    let ver = json["version"] as? String ?? ""
                    let runningScript = json["scriptPath"] as? String ?? ""
                    let versionOK = (ver == expectedVersion)
                    let pathOK = (serverScriptPath == nil) || (runningScript == serverScriptPath)
                    if versionOK && pathOK {
                        serverMatchesBundle = true
                    }
                }
            }
            semaphore.signal()
        }.resume()

        _ = semaphore.wait(timeout: .now() + 0.7)
        if serverRunning && serverMatchesBundle { return }

        // Stale server from an older bundle/version is holding port 54321 — replace it cleanly!
        if serverRunning && !serverMatchesBundle {
            let killer = Process()
            killer.executableURL = URL(fileURLWithPath: "/usr/bin/pkill")
            killer.arguments = ["-f", "server/server.js"]
            try? killer.run()
            killer.waitUntilExit()
            Thread.sleep(forTimeInterval: 0.35)
        }

        guard let script = serverScriptPath, let node = findNodeExecutable() else { return }

        let process = Process()
        process.executableURL = URL(fileURLWithPath: node)
        process.arguments = ["--max-http-header-size=131072", script]

        var env = ProcessInfo.processInfo.environment
        env["PORT"] = "\(serverPort)"
        if let binDir = bundledBinDir() {
            env["SPOTYTUBE_BIN_DIR"] = binDir
            env["PATH"] = "\(binDir):/usr/bin:/bin:/usr/sbin:/sbin"
        } else {
            env["PATH"] = "/usr/bin:/bin:/usr/sbin:/sbin"
        }
        process.environment = env

        do {
            try process.run()
            self.serverProcess = process
        } catch {
            print("Failed to spawn QELORA backend: \(error)")
        }
    }

    func loadApp() {
        guard let url = URL(string: "http://127.0.0.1:\(serverPort)/") else { return }
        // Clear disk/memory HTTP caches only (never localStorage) so updated UI always loads fresh
        let cacheTypes: Set<String> = [WKWebsiteDataTypeDiskCache, WKWebsiteDataTypeMemoryCache]
        WKWebsiteDataStore.default().removeData(ofTypes: cacheTypes, modifiedSince: Date.distantPast) { [weak self] in
            var req = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 10)
            req.cachePolicy = .reloadIgnoringLocalCacheData
            self?.webView?.load(req)
        }
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        pushAudioDevicesToWebView()
        pushBeatGlowStateToWebView()
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        if retryCount < 12 {
            retryCount += 1
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.45) {
                self.loadApp()
            }
        }
    }

    func setupMenu() {
        let mainMenu = NSMenu()
        let appMenuItem = NSMenuItem()
        mainMenu.addItem(appMenuItem)
        let appMenu = NSMenu()
        appMenuItem.submenu = appMenu

        let appName = "QELORA"
        appMenu.addItem(withTitle: "About \(appName)", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        appMenu.addItem(NSMenuItem.separator())
        appMenu.addItem(withTitle: "Hide \(appName)", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        let hideOthers = NSMenuItem(title: "Hide Others", action: #selector(NSApplication.hideOtherApplications(_:)), keyEquivalent: "h")
        hideOthers.keyEquivalentModifierMask = [.command, .option]
        appMenu.addItem(hideOthers)
        appMenu.addItem(withTitle: "Show All", action: #selector(NSApplication.unhideAllApplications(_:)), keyEquivalent: "")
        appMenu.addItem(NSMenuItem.separator())
        appMenu.addItem(withTitle: "Quit \(appName)", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")

        let editMenuItem = NSMenuItem()
        mainMenu.addItem(editMenuItem)
        let editMenu = NSMenu(title: "Edit")
        editMenuItem.submenu = editMenu
        editMenu.addItem(withTitle: "Undo", action: #selector(UndoManager.undo), keyEquivalent: "z")
        editMenu.addItem(withTitle: "Redo", action: #selector(UndoManager.redo), keyEquivalent: "Z")
        editMenu.addItem(NSMenuItem.separator())
        editMenu.addItem(withTitle: "Cut", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        editMenu.addItem(withTitle: "Copy", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        editMenu.addItem(withTitle: "Paste", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        editMenu.addItem(withTitle: "Select All", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")

        let controlsMenuItem = NSMenuItem()
        mainMenu.addItem(controlsMenuItem)
        let controlsMenu = NSMenu(title: "Playback")
        controlsMenuItem.submenu = controlsMenu
        controlsMenu.addItem(withTitle: "Play / Pause", action: #selector(togglePlayback), keyEquivalent: " ")
        controlsMenu.addItem(withTitle: "Next Track", action: #selector(nextTrack), keyEquivalent: "\u{F703}")
        controlsMenu.addItem(withTitle: "Previous Track", action: #selector(prevTrack), keyEquivalent: "\u{F702}")

        let viewMenuItem = NSMenuItem()
        mainMenu.addItem(viewMenuItem)
        let viewMenu = NSMenu(title: "View")
        viewMenuItem.submenu = viewMenu
        viewMenu.addItem(withTitle: "Toggle Dark/Light Theme", action: #selector(toggleThemeAction), keyEquivalent: "t")
        viewMenu.addItem(withTitle: "Beat Glow Controls…", action: #selector(openBeatGlowSettings), keyEquivalent: "b")
        viewMenu.addItem(withTitle: "Preview Beat Glow", action: #selector(previewBeatGlowFromMenu), keyEquivalent: "")
        viewMenu.addItem(withTitle: "Playful Lyrics Stage…", action: #selector(openPlayfulLyricsStage), keyEquivalent: "l")
        viewMenu.addItem(withTitle: "Reload", action: #selector(reloadWebView), keyEquivalent: "r")
        viewMenu.addItem(withTitle: "Toggle Full Screen", action: #selector(NSWindow.toggleFullScreen(_:)), keyEquivalent: "f")

        let windowMenuItem = NSMenuItem()
        mainMenu.addItem(windowMenuItem)
        let windowMenu = NSMenu(title: "Window")
        windowMenuItem.submenu = windowMenu
        windowMenu.addItem(withTitle: "Minimize", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        windowMenu.addItem(withTitle: "Zoom", action: #selector(NSWindow.performZoom(_:)), keyEquivalent: "")

        NSApp.mainMenu = mainMenu
    }

    @objc func togglePlayback() { webView.evaluateJavaScript("togglePlayPause()", completionHandler: nil) }
    @objc func nextTrack() { webView.evaluateJavaScript("playNextTrack()", completionHandler: nil) }
    @objc func prevTrack() { webView.evaluateJavaScript("playPrevTrack()", completionHandler: nil) }
    @objc func reloadWebView() { webView.reload() }
    @objc func toggleThemeAction() { webView.evaluateJavaScript("toggleTheme()", completionHandler: nil) }

    // Keep QELORA playing cleanly in the background when clicking the red Close button (⌘Q quits fully)
    func windowShouldClose(_ sender: NSWindow) -> Bool {
        sender.orderOut(nil)
        return false
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        return false
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        if !flag {
            showMainWindow()
        }
        return true
    }

    func applicationWillTerminate(_ notification: Notification) {
        playbackSyncTimer?.invalidate()
        if let act = appActivity { ProcessInfo.processInfo.endActivity(act) }
        beatGlowController.shutdown()
        if let proc = serverProcess, proc.isRunning { proc.terminate() }
    }
}

@main
enum QeloraMain {
    static func main() {
        let app = NSApplication.shared
        let delegate = AppDelegate()
        app.delegate = delegate
        app.run()
    }
}

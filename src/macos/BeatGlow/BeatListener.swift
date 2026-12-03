import Foundation
import CoreAudio

// =============================================================================
// BeatGlowStatus — System Audio Recording Permission & Capture Health
// =============================================================================
public struct BeatGlowStatus: Equatable {
    public var running: Bool = false
    public var deaf: Bool = false
    public var permissionNeeded: Bool = false
    public var lastError: String? = nil

    public init(running: Bool = false, deaf: Bool = false, permissionNeeded: Bool = false, lastError: String? = nil) {
        self.running = running
        self.deaf = deaf
        self.permissionNeeded = permissionNeeded
        self.lastError = lastError
    }
}

// =============================================================================
// BeatListener — macOS 14.2+ CoreAudio Process Tap System Audio & Beat Analyzer
// Captures system audio output without microphone or virtual audio driver.
// =============================================================================
public final class BeatListener {
    public struct Levels {
        public var bass: Float = 0
        public var mid: Float = 0
        public var treble: Float = 0
        public var beats: UInt64 = 0
        public var beatStrength: Float = 0
        public var silentFor: TimeInterval = 0
    }

    // 2nd-order RBJ biquad filter (direct form II transposed)
    private struct Biquad {
        var b0: Float = 1, b1: Float = 0, b2: Float = 0
        var a1: Float = 0, a2: Float = 0
        var z1: Float = 0, z2: Float = 0

        mutating func configureLowpass(sampleRate: Float, freq: Float, q: Float = 0.707) {
            let fc = max(20, min(sampleRate * 0.45, freq))
            let w0 = 2.0 * Float.pi * fc / sampleRate
            let cosW = cos(w0)
            let sinW = sin(w0)
            let alpha = sinW / (2.0 * max(0.25, q))
            let a0 = 1.0 + alpha
            b0 = ((1.0 - cosW) * 0.5) / a0
            b1 = (1.0 - cosW) / a0
            b2 = b0
            a1 = (-2.0 * cosW) / a0
            a2 = (1.0 - alpha) / a0
        }

        mutating func configureBandpass(sampleRate: Float, freq: Float, q: Float = 0.85) {
            let fc = max(30, min(sampleRate * 0.45, freq))
            let w0 = 2.0 * Float.pi * fc / sampleRate
            let cosW = cos(w0)
            let sinW = sin(w0)
            let alpha = sinW / (2.0 * max(0.25, q))
            let a0 = 1.0 + alpha
            b0 = alpha / a0
            b1 = 0
            b2 = -b0
            a1 = (-2.0 * cosW) / a0
            a2 = (1.0 - alpha) / a0
        }

        mutating func configureHighpass(sampleRate: Float, freq: Float, q: Float = 0.707) {
            let fc = max(30, min(sampleRate * 0.45, freq))
            let w0 = 2.0 * Float.pi * fc / sampleRate
            let cosW = cos(w0)
            let sinW = sin(w0)
            let alpha = sinW / (2.0 * max(0.25, q))
            let a0 = 1.0 + alpha
            b0 = ((1.0 + cosW) * 0.5) / a0
            b1 = -(1.0 + cosW) / a0
            b2 = b0
            a1 = (-2.0 * cosW) / a0
            a2 = (1.0 - alpha) / a0
        }

        mutating func process(_ x: Float) -> Float {
            let y = b0 * x + z1
            z1 = b1 * x - a1 * y + z2
            z2 = b2 * x - a2 * y
            return y
        }
    }

    private let lock = NSLock()
    private let audioQueue = DispatchQueue(label: "com.qelora.beatglow.listener", qos: .userInteractive)

    private var _levels = Levels()
    private var _status = BeatGlowStatus()
    public var onStatusChange: ((BeatGlowStatus) -> Void)?

    // CoreAudio Process Tap handles
    private var tapID: AudioObjectID = AudioObjectID(kAudioObjectUnknown)
    private var aggregateDeviceID: AudioDeviceID = AudioDeviceID(kAudioObjectUnknown)
    private var ioProcID: AudioDeviceIOProcID?
    private var isStarted = false
    private var currentSampleRate: Float = 48000

    // Real-time DSP state (accessed exclusively on audioQueue / IO proc)
    private var bassFilter = Biquad()
    private var midFilter = Biquad()
    private var trebleFilter = Biquad()
    private var rollingPeak: Float = 0.08
    private var rollingBassAvg: Float = 0.02
    private var prevBassEnergy: Float = 0
    private var lastBeatTime: CFAbsoluteTime = 0
    private var lastNonZeroAudioTime: CFAbsoluteTime = CFAbsoluteTimeGetCurrent()
    private var startTimestamp: CFAbsoluteTime = 0
    private var zeroBufferStreak: Int = 0
    private var everHeardAudio: Bool = false

    public init() {
        configureFilters(sampleRate: 48000)
    }

    deinit {
        stop()
    }

    private func configureFilters(sampleRate: Float) {
        currentSampleRate = sampleRate
        bassFilter.configureLowpass(sampleRate: sampleRate, freq: 155, q: 0.78)
        midFilter.configureBandpass(sampleRate: sampleRate, freq: 880, q: 0.82)
        trebleFilter.configureHighpass(sampleRate: sampleRate, freq: 3200, q: 0.707)
    }

    public func readLevels() -> Levels {
        lock.lock()
        let copy = _levels
        lock.unlock()
        return copy
    }

    public func readStatus() -> BeatGlowStatus {
        lock.lock()
        let copy = _status
        lock.unlock()
        return copy
    }

    private func publishStatus(_ next: BeatGlowStatus) {
        lock.lock()
        let changed = (_status != next)
        _status = next
        lock.unlock()
        if changed {
            DispatchQueue.main.async { [weak self] in
                self?.onStatusChange?(next)
            }
        }
    }

    public func start() {
        audioQueue.async { [weak self] in
            self?.startOnAudioQueue()
        }
    }

    public func stop() {
        audioQueue.async { [weak self] in
            self?.stopOnAudioQueue()
        }
    }

    private func startOnAudioQueue() {
        if isStarted { return }
        startTimestamp = CFAbsoluteTimeGetCurrent()
        lastNonZeroAudioTime = startTimestamp
        zeroBufferStreak = 0
        everHeardAudio = false

        guard #available(macOS 14.2, *) else {
            publishStatus(BeatGlowStatus(running: false, deaf: true, permissionNeeded: false,
                                         lastError: "System Audio Capture requires macOS 14.2 or later."))
            return
        }

        // 1. Create global stereo process tap (captures all system audio, unmuted)
        let tapDesc = CATapDescription(stereoGlobalTapButExcludeProcesses: [])
        tapDesc.name = "QELORA Beat Glow Tap"
        tapDesc.isPrivate = true
        tapDesc.muteBehavior = .unmuted

        var newTapID: AudioObjectID = AudioObjectID(kAudioObjectUnknown)
        let tapStatus = AudioHardwareCreateProcessTap(tapDesc, &newTapID)
        guard tapStatus == noErr, newTapID != AudioObjectID(kAudioObjectUnknown) else {
            publishStatus(BeatGlowStatus(
                running: false,
                deaf: true,
                permissionNeeded: true,
                lastError: "System Audio Recording permission required (OSStatus \(tapStatus))."
            ))
            return
        }
        self.tapID = newTapID

        // 2. Read Tap UID so we can attach it to a private aggregate device
        guard let tapUID = readTapUID(tapID: newTapID) else {
            cleanupCoreAudioHandles()
            publishStatus(BeatGlowStatus(running: false, deaf: true, permissionNeeded: true,
                                         lastError: "Could not inspect CoreAudio Process Tap UID."))
            return
        }

        // 3. Build private aggregate device hosting the tap
        let aggUID = "com.qelora.beatglow.agg.\(UUID().uuidString)"
        let tapEntry: [String: Any] = [
            kAudioSubTapUIDKey as String: tapUID,
            kAudioSubTapDriftCompensationKey as String: true
        ]
        let aggDesc: [String: Any] = [
            kAudioAggregateDeviceNameKey as String: "QELORA Beat Glow Aggregate",
            kAudioAggregateDeviceUIDKey as String: aggUID,
            kAudioAggregateDeviceIsPrivateKey as String: true,
            kAudioAggregateDeviceIsStackedKey as String: false,
            kAudioAggregateDeviceTapAutoStartKey as String: true,
            kAudioAggregateDeviceTapListKey as String: [tapEntry]
        ]

        var aggID: AudioDeviceID = AudioDeviceID(kAudioObjectUnknown)
        let aggStatus = AudioHardwareCreateAggregateDevice(aggDesc as CFDictionary, &aggID)
        guard aggStatus == noErr, aggID != AudioDeviceID(kAudioObjectUnknown) else {
            cleanupCoreAudioHandles()
            publishStatus(BeatGlowStatus(
                running: false,
                deaf: true,
                permissionNeeded: true,
                lastError: "Could not create audio tap aggregate device (OSStatus \(aggStatus))."
            ))
            return
        }
        self.aggregateDeviceID = aggID

        // Query aggregate sample rate for accurate biquad coefficients
        let sr = readNominalSampleRate(deviceID: aggID)
        if sr >= 8000 && sr <= 192000 {
            configureFilters(sampleRate: Float(sr))
        }

        // 4. Attach CoreAudio IO Proc block to process incoming PCM buffers directly
        var procID: AudioDeviceIOProcID?
        let ioStatus = AudioDeviceCreateIOProcIDWithBlock(&procID, aggID, audioQueue) { [weak self] _, inInputData, _, _, _ in
            self?.processAudioBufferList(inInputData)
        }
        guard ioStatus == noErr, let validProcID = procID else {
            cleanupCoreAudioHandles()
            publishStatus(BeatGlowStatus(
                running: false,
                deaf: true,
                permissionNeeded: true,
                lastError: "Could not attach CoreAudio IO proc (OSStatus \(ioStatus))."
            ))
            return
        }
        self.ioProcID = validProcID

        let startStatus = AudioDeviceStart(aggID, validProcID)
        guard startStatus == noErr else {
            cleanupCoreAudioHandles()
            publishStatus(BeatGlowStatus(
                running: false,
                deaf: true,
                permissionNeeded: true,
                lastError: "AudioDeviceStart failed (OSStatus \(startStatus))."
            ))
            return
        }

        isStarted = true
        publishStatus(BeatGlowStatus(running: true, deaf: false, permissionNeeded: false, lastError: nil))
    }

    private func stopOnAudioQueue() {
        isStarted = false
        cleanupCoreAudioHandles()
        lock.lock()
        _levels = Levels()
        lock.unlock()
        publishStatus(BeatGlowStatus(running: false, deaf: false, permissionNeeded: false, lastError: nil))
    }

    private func cleanupCoreAudioHandles() {
        if let proc = ioProcID, aggregateDeviceID != AudioDeviceID(kAudioObjectUnknown) {
            AudioDeviceStop(aggregateDeviceID, proc)
            AudioDeviceDestroyIOProcID(aggregateDeviceID, proc)
        }
        ioProcID = nil

        if aggregateDeviceID != AudioDeviceID(kAudioObjectUnknown) {
            AudioHardwareDestroyAggregateDevice(aggregateDeviceID)
            aggregateDeviceID = AudioDeviceID(kAudioObjectUnknown)
        }

        if #available(macOS 14.2, *), tapID != AudioObjectID(kAudioObjectUnknown) {
            AudioHardwareDestroyProcessTap(tapID)
            tapID = AudioObjectID(kAudioObjectUnknown)
        }
    }

    private func readTapUID(tapID: AudioObjectID) -> String? {
        guard #available(macOS 14.2, *) else { return nil }
        var addr = AudioObjectPropertyAddress(
            mSelector: kAudioTapPropertyUID,
            mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMain
        )
        var uid: Unmanaged<CFString>?
        var size = UInt32(MemoryLayout<Unmanaged<CFString>?>.size)
        let status = AudioObjectGetPropertyData(tapID, &addr, 0, nil, &size, &uid)
        guard status == noErr, let cf = uid?.takeRetainedValue() else { return nil }
        return cf as String
    }

    private func readNominalSampleRate(deviceID: AudioDeviceID) -> Double {
        var addr = AudioObjectPropertyAddress(
            mSelector: kAudioDevicePropertyNominalSampleRate,
            mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMain
        )
        var rate: Float64 = 48000
        var size = UInt32(MemoryLayout<Float64>.size)
        if AudioObjectGetPropertyData(deviceID, &addr, 0, nil, &size, &rate) == noErr {
            return rate
        }
        return 48000
    }

    // =========================================================================
    // Real-Time PCM Analysis: 3-Band Biquad Energy + Adaptive Beat Onset
    // =========================================================================
    private func processAudioBufferList(_ ablPtr: UnsafePointer<AudioBufferList>) {
        let now = CFAbsoluteTimeGetCurrent()
        let buffers = UnsafeMutableAudioBufferListPointer(UnsafeMutablePointer(mutating: ablPtr))

        var bassSum: Float = 0
        var midSum: Float = 0
        var trebleSum: Float = 0
        var maxSample: Float = 0
        var frameCount: Int = 0

        for buf in buffers {
            guard let mData = buf.mData, buf.mDataByteSize >= 4 else { continue }
            let channels = max(1, Int(buf.mNumberChannels))
            let totalFloats = Int(buf.mDataByteSize) / MemoryLayout<Float>.size
            let samples = mData.assumingMemoryBound(to: Float.self)
            let frames = totalFloats / channels
            if frames <= 0 { continue }

            for f in 0..<frames {
                var mono: Float = 0
                for ch in 0..<channels {
                    mono += samples[f * channels + ch]
                }
                mono /= Float(channels)
                if !mono.isFinite { continue }

                let absM = abs(mono)
                if absM > maxSample { maxSample = absM }

                let b = bassFilter.process(mono)
                let m = midFilter.process(mono)
                let tr = trebleFilter.process(mono)

                bassSum += b * b
                midSum += m * m
                trebleSum += tr * tr
                frameCount += 1
            }
        }

        guard frameCount > 0 else { return }

        let invN = 1.0 / Float(frameCount)
        let bassRms = sqrt(bassSum * invN)
        let midRms = sqrt(midSum * invN)
        let trebleRms = sqrt(trebleSum * invN)
        let overallRms = bassRms * 0.52 + midRms * 0.33 + trebleRms * 0.15

        // Track silence & detect System Audio Recording denial (all-zero tap stream)
        if maxSample > 0.00025 {
            everHeardAudio = true
            zeroBufferStreak = 0
            lastNonZeroAudioTime = now
            if readStatus().deaf {
                publishStatus(BeatGlowStatus(running: true, deaf: false, permissionNeeded: false, lastError: nil))
            }
        } else {
            zeroBufferStreak += 1
            // If tap runs for > 4s with strictly zero samples and never heard audio while system might be denied:
            if !everHeardAudio && (now - startTimestamp) > 4.0 && zeroBufferStreak > 160 {
                // Only flag deaf if user has audio playing (or gentle permission hint when strictly 0.0)
                if maxSample == 0.0 {
                    publishStatus(BeatGlowStatus(
                        running: true,
                        deaf: true,
                        permissionNeeded: true,
                        lastError: "No system audio detected — check Screen & System Audio Recording permission."
                    ))
                }
            }
        }

        let silentFor = max(0, now - lastNonZeroAudioTime)

        // Adaptive peak & average normalization so both quiet lo-fi and loud EDM animate smoothly!
        rollingPeak = max(overallRms, rollingPeak * 0.9965)
        let normFloor: Float = 0.014
        let normDenom = max(normFloor, rollingPeak * 0.95)

        let normBass = min(1.0, (bassRms * 1.45) / normDenom)
        let normMid = min(1.0, (midRms * 1.35) / normDenom)
        let normTreble = min(1.0, (trebleRms * 1.65) / normDenom)

        // Beat transient detector (spectral bass flux above adaptive moving average)
        rollingBassAvg = rollingBassAvg * 0.93 + bassRms * 0.07
        let bassFlux = max(0, bassRms - prevBassEnergy)
        prevBassEnergy = bassRms

        var triggeredBeat = false
        var punch: Float = 0
        let threshold = max(0.008, rollingBassAvg * 1.32)
        if bassRms > threshold && bassFlux > (rollingBassAvg * 0.18) && (now - lastBeatTime) > 0.17 {
            triggeredBeat = true
            lastBeatTime = now
            punch = min(1.0, max(0.28, (bassRms / max(0.01, rollingBassAvg * 2.15))))
        }

        lock.lock()
        // Smooth rise, musical release
        _levels.bass = normBass > _levels.bass
            ? (_levels.bass * 0.35 + normBass * 0.65)
            : (_levels.bass * 0.84 + normBass * 0.16)
        _levels.mid = normMid > _levels.mid
            ? (_levels.mid * 0.40 + normMid * 0.60)
            : (_levels.mid * 0.85 + normMid * 0.15)
        _levels.treble = normTreble > _levels.treble
            ? (_levels.treble * 0.42 + normTreble * 0.58)
            : (_levels.treble * 0.86 + normTreble * 0.14)

        if triggeredBeat {
            _levels.beats &+= 1
            _levels.beatStrength = max(_levels.beatStrength, punch)
        } else {
            _levels.beatStrength *= 0.89
            if _levels.beatStrength < 0.004 { _levels.beatStrength = 0 }
        }
        _levels.silentFor = silentFor
        lock.unlock()
    }
}

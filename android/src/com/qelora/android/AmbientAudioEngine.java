package com.qelora.android;

import android.media.AudioAttributes;
import android.media.AudioFormat;
import android.media.AudioTrack;

import java.util.Random;

/**
 * 100% Self-Contained Studio-Grade Native Android Ambient Soundscape Synthesizer (v2.5).
 * Runs at full 44.1 kHz Stereo PCM with:
 * - Dual uncorrelated L/R Paul Kellet 7-pole Pink Noise generators (-3 dB/oct natural spectrum)
 * - 2nd-order Audio EQ Biquad Lowpass & Bandpass resonant filters (zero harsh static fizz)
 * - Physically modeled decaying envelopes for water drops, cedar hearth crackles & vinyl dust
 * - Independent stereo L/R spatial swells & gusts + warm tanh soft-clipping master bus
 * - Smooth per-channel click-free fade-in / fade-out ramping
 */
public class AmbientAudioEngine {
    public static final int COUNT = 8;
    public static final String[] IDS = {
        "rain", "ocean", "fireplace", "forest", "cafe", "wind", "brown", "vinyl"
    };
    public static final String[] TITLES = {
        "Gentle Rain", "Ocean Waves", "Fireplace", "Night Forest",
        "Cozy Cafe", "Soft Wind", "Brown Noise", "Lo-Fi Vinyl"
    };
    public static final String[] DESCS = {
        "Warm stereo rainfall & soft window droplets", "Deep rolling ocean tide & misty seafoam",
        "Glowing hearth embers & cedar wood crackle", "Twilight mountain breeze & distant crickets",
        "Warm coffeehouse acoustic murmur", "Silky alpine wind swells",
        "Velvet double-filtered deep brown noise", "Authentic warm turntable dust & hiss"
    };

    private final boolean[] active = new boolean[COUNT];
    private final float[] levels = { 0.65f, 0.60f, 0.58f, 0.50f, 0.50f, 0.52f, 0.58f, 0.46f };
    private volatile float masterVolume = 0.72f;
    private volatile boolean running = false;
    private Thread synthThread;
    private AudioTrack track;

    // 7-pole Paul Kellet pink noise state (independent per channel for lush true stereo width)
    private static final class PinkGen {
        float b0, b1, b2, b3, b4, b5, b6;
        float next(float white) {
            b0 = 0.99886f * b0 + white * 0.0555179f;
            b1 = 0.99332f * b1 + white * 0.0750759f;
            b2 = 0.96900f * b2 + white * 0.1538520f;
            b3 = 0.86650f * b3 + white * 0.3104856f;
            b4 = 0.55000f * b4 + white * 0.5329522f;
            b5 = -0.7616f * b5 - white * 0.0168980f;
            float out = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362f) * 0.078f;
            b6 = white * 0.115926f;
            return out;
        }
    }

    // 2nd-order RBJ Audio EQ Biquad Filter (Direct Form II Transposed)
    private static final class Biquad {
        float b0, b1, b2, a1, a2;
        float z1, z2;

        void setLowpass(float sr, float freq, float q) {
            float fc = Math.max(25f, Math.min(sr * 0.45f, freq));
            double w0 = 2.0 * Math.PI * fc / sr;
            double cosW = Math.cos(w0);
            double sinW = Math.sin(w0);
            double alpha = sinW / (2.0 * Math.max(0.25f, q));
            double a0 = 1.0 + alpha;
            b0 = (float) (((1.0 - cosW) * 0.5) / a0);
            b1 = (float) ((1.0 - cosW) / a0);
            b2 = b0;
            a1 = (float) ((-2.0 * cosW) / a0);
            a2 = (float) ((1.0 - alpha) / a0);
        }

        void setBandpass(float sr, float freq, float q) {
            float fc = Math.max(40f, Math.min(sr * 0.45f, freq));
            double w0 = 2.0 * Math.PI * fc / sr;
            double cosW = Math.cos(w0);
            double sinW = Math.sin(w0);
            double alpha = sinW / (2.0 * Math.max(0.25f, q));
            double a0 = 1.0 + alpha;
            b0 = (float) (alpha / a0);
            b1 = 0f;
            b2 = -b0;
            a1 = (float) ((-2.0 * cosW) / a0);
            a2 = (float) ((1.0 - alpha) / a0);
        }

        float process(float x) {
            float y = b0 * x + z1;
            z1 = b1 * x - a1 * y + z2;
            z2 = b2 * x - a2 * y;
            return y;
        }
    }

    public boolean isActive(int idx) { return idx >= 0 && idx < COUNT && active[idx]; }
    public float getLevel(int idx) { return (idx >= 0 && idx < COUNT) ? levels[idx] : 0.5f; }
    public float getMasterVolume() { return masterVolume; }

    public boolean hasAnyActive() {
        for (boolean b : active) if (b) return true;
        return false;
    }

    public synchronized void toggle(int idx) {
        if (idx < 0 || idx >= COUNT) return;
        active[idx] = !active[idx];
        syncPlaybackThread();
    }

    public synchronized void setLevel(int idx, float val) {
        if (idx < 0 || idx < COUNT) {
            if (idx >= 0 && idx < COUNT) levels[idx] = Math.max(0f, Math.min(1f, val));
        }
    }

    public synchronized void setMasterVolume(float val) {
        masterVolume = Math.max(0f, Math.min(1f, val));
    }

    public synchronized void muteAll() {
        for (int i = 0; i < COUNT; i++) active[i] = false;
        syncPlaybackThread();
    }

    public synchronized void applyPreset(String preset) {
        for (int i = 0; i < COUNT; i++) active[i] = false;
        if ("rainy_study".equals(preset)) {
            active[0] = true; levels[0] = 0.68f;
            active[7] = true; levels[7] = 0.36f;
        } else if ("cozy_night".equals(preset)) {
            active[2] = true; levels[2] = 0.65f;
            active[0] = true; levels[0] = 0.42f;
        } else if ("ocean_breeze".equals(preset)) {
            active[1] = true; levels[1] = 0.68f;
            active[5] = true; levels[5] = 0.40f;
        } else if ("cafe_focus".equals(preset)) {
            active[4] = true; levels[4] = 0.60f;
            active[0] = true; levels[0] = 0.34f;
            active[7] = true; levels[7] = 0.30f;
        }
        syncPlaybackThread();
    }

    private synchronized void syncPlaybackThread() {
        if (hasAnyActive()) {
            if (!running) startThread();
        } else {
            stop();
        }
    }

    private void startThread() {
        running = true;
        synthThread = new Thread(this::runLoop, "QELORA-Studio-Ambient");
        synthThread.setPriority(Thread.MAX_PRIORITY - 2);
        synthThread.setDaemon(true);
        synthThread.start();
    }

    public synchronized void stop() {
        running = false;
        if (track != null) {
            try { track.pause(); track.flush(); track.release(); } catch (Throwable ignored) {}
            track = null;
        }
    }

    private static float fastTanh(float x) {
        if (x < -3f) return -1f;
        if (x > 3f) return 1f;
        float x2 = x * x;
        return x * (27f + x2) / (27f + 9f * x2);
    }

    private void runLoop() {
        final int sampleRate = 44100;
        int minBuf = AudioTrack.getMinBufferSize(sampleRate, AudioFormat.CHANNEL_OUT_STEREO, AudioFormat.ENCODING_PCM_16BIT);
        int bufBytes = Math.max(minBuf * 2, 16384);

        try {
            AudioAttributes attrs = new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_MEDIA)
                .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                .build();
            AudioFormat fmt = new AudioFormat.Builder()
                .setSampleRate(sampleRate)
                .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                .setChannelMask(AudioFormat.CHANNEL_OUT_STEREO)
                .build();
            track = new AudioTrack.Builder()
                .setAudioAttributes(attrs)
                .setAudioFormat(fmt)
                .setBufferSizeInBytes(bufBytes)
                .setTransferMode(AudioTrack.MODE_STREAM)
                .build();
            track.play();
        } catch (Throwable e) {
            running = false;
            return;
        }

        final int frames = 1024;
        short[] pcm = new short[frames * 2];
        Random rng = new Random();

        // Dual uncorrelated Pink Noise generators
        PinkGen pinkL = new PinkGen();
        PinkGen pinkR = new PinkGen();

        // Studio Biquad Filters (L/R stereo pairs)
        Biquad rainLpL = new Biquad(); rainLpL.setLowpass(sampleRate, 2150f, 0.58f);
        Biquad rainLpR = new Biquad(); rainLpR.setLowpass(sampleRate, 2050f, 0.58f);
        Biquad oceanLpL = new Biquad(); oceanLpL.setLowpass(sampleRate, 320f, 0.72f);
        Biquad oceanLpR = new Biquad(); oceanLpR.setLowpass(sampleRate, 300f, 0.72f);
        Biquad foamBpL = new Biquad(); foamBpL.setBandpass(sampleRate, 960f, 0.65f);
        Biquad foamBpR = new Biquad(); foamBpR.setBandpass(sampleRate, 1040f, 0.65f);
        Biquad fireLpL = new Biquad(); fireLpL.setLowpass(sampleRate, 195f, 0.70f);
        Biquad fireLpR = new Biquad(); fireLpR.setLowpass(sampleRate, 185f, 0.70f);
        Biquad forestLpL = new Biquad(); forestLpL.setLowpass(sampleRate, 720f, 0.65f);
        Biquad forestLpR = new Biquad(); forestLpR.setLowpass(sampleRate, 680f, 0.65f);
        Biquad cafeBpL = new Biquad(); cafeBpL.setBandpass(sampleRate, 510f, 0.72f);
        Biquad cafeBpR = new Biquad(); cafeBpR.setBandpass(sampleRate, 540f, 0.72f);
        Biquad cafeWarmL = new Biquad(); cafeWarmL.setLowpass(sampleRate, 240f, 0.6f);
        Biquad cafeWarmR = new Biquad(); cafeWarmR.setLowpass(sampleRate, 240f, 0.6f);
        Biquad windBpL = new Biquad(); windBpL.setBandpass(sampleRate, 380f, 1.85f);
        Biquad windBpR = new Biquad(); windBpR.setBandpass(sampleRate, 410f, 1.85f);
        Biquad brownLpL = new Biquad(); brownLpL.setLowpass(sampleRate, 290f, 0.55f);
        Biquad brownLpR = new Biquad(); brownLpR.setLowpass(sampleRate, 280f, 0.55f);
        Biquad vinylBpL = new Biquad(); vinylBpL.setBandpass(sampleRate, 1650f, 0.75f);
        Biquad vinylBpR = new Biquad(); vinylBpR.setBandpass(sampleRate, 1550f, 0.75f);

        // Master warm smoothing LP (removes ultrasonic harshness)
        Biquad masterLpL = new Biquad(); masterLpL.setLowpass(sampleRate, 8400f, 0.65f);
        Biquad masterLpR = new Biquad(); masterLpR.setLowpass(sampleRate, 8400f, 0.65f);

        // Smooth per-channel gain ramping (zero click on toggle or level drag!)
        float[] smoothGains = new float[COUNT];

        // Double-integrated stereo Brownian states
        float br1L = 0f, br2L = 0f, br1R = 0f, br2R = 0f;

        // Physically modeled transient envelopes (water drops, wood embers, vinyl micro-dust)
        float dropEnv = 0f, dropPhase = 0f, dropFreq = 1800f, dropPan = 0.5f;
        float woodEnv = 0f, woodLp = 0f, woodPan = 0.5f;
        float dustEnv = 0f, dustPan = 0.5f;

        double t = 0.0;
        final double dt = 1.0 / sampleRate;
        int modCounter = 0;

        while (running && hasAnyActive()) {
            float master = masterVolume * 0.58f;
            for (int i = 0; i < frames; i++) {
                t += dt;
                float wL = rng.nextFloat() * 2f - 1f;
                float wR = rng.nextFloat() * 2f - 1f;
                float pL = pinkL.next(wL);
                float pR = pinkR.next(wR);

                // Smooth double-integrated stereo Brownian source
                br1L = (br1L + 0.014f * wL) * 0.993f;
                br2L = br2L * 0.91f + br1L * 0.09f;
                br1R = (br1R + 0.014f * wR) * 0.993f;
                br2R = br2R * 0.91f + br1R * 0.09f;
                float brownL = br2L * 4.2f;
                float brownR = br2R * 4.2f;

                // Update slowly drifting resonant filter frequencies every 256 samples (~5.8 ms)
                if ((++modCounter & 255) == 0) {
                    if (active[1]) {
                        float tideFreqL = 220f + 190f * (float) (0.5 + 0.5 * Math.sin(t * 0.52));
                        float tideFreqR = 220f + 190f * (float) (0.5 + 0.5 * Math.sin(t * 0.49 + 0.55));
                        oceanLpL.setLowpass(sampleRate, tideFreqL, 0.72f);
                        oceanLpR.setLowpass(sampleRate, tideFreqR, 0.72f);
                    }
                    if (active[5]) {
                        float wFreqL = 310f + 170f * (float) (0.5 + 0.5 * Math.sin(t * 0.41));
                        float wFreqR = 325f + 165f * (float) (0.5 + 0.5 * Math.sin(t * 0.37 + 0.9));
                        windBpL.setBandpass(sampleRate, wFreqL, 1.85f);
                        windBpR.setBandpass(sampleRate, wFreqR, 1.85f);
                    }
                }

                float outL = 0f, outR = 0f;

                // Smooth gain interpolation per channel
                for (int c = 0; c < COUNT; c++) {
                    float target = active[c] ? levels[c] : 0f;
                    smoothGains[c] += (target - smoothGains[c]) * 0.0008f;
                }

                // 0: Gentle Rain (silky resonant pink curtain + physically modeled water droplets)
                if (smoothGains[0] > 0.001f) {
                    float rL = rainLpL.process(pL);
                    float rR = rainLpR.process(pR);
                    if (dropEnv < 0.002f && rng.nextFloat() < 0.00045f) {
                        dropEnv = 0.14f + rng.nextFloat() * 0.24f;
                        dropFreq = 1350f + rng.nextFloat() * 1900f;
                        dropPan = rng.nextFloat();
                        dropPhase = 0f;
                    }
                    float dropSig = 0f;
                    if (dropEnv > 0.001f) {
                        dropPhase += (float) (2.0 * Math.PI * dropFreq * dt);
                        dropSig = ((float) Math.sin(dropPhase) * 0.55f + wL * 0.45f) * dropEnv;
                        dropEnv *= 0.992f;
                    }
                    float rainBreath = 0.90f + 0.10f * (float) Math.sin(t * 0.35);
                    float g = smoothGains[0] * 1.15f * rainBreath;
                    outL += (rL + dropSig * (1f - dropPan)) * g;
                    outR += (rR + dropSig * dropPan) * g;
                }

                // 1: Ocean Waves (wide stereo rolling tide + receding shoreline seafoam)
                if (smoothGains[1] > 0.001f) {
                    float swellL = 0.34f + 0.66f * (float) (0.5 + 0.5 * Math.sin(t * 0.52));
                    float swellR = 0.34f + 0.66f * (float) (0.5 + 0.5 * Math.sin(t * 0.49 + 0.55));
                    float foamEnvL = (float) Math.pow(Math.max(0.0, Math.sin(t * 0.52 - 0.5)), 2.0) * 0.45f;
                    float foamEnvR = (float) Math.pow(Math.max(0.0, Math.sin(t * 0.49 + 0.05)), 2.0) * 0.45f;
                    float g = smoothGains[1] * 1.15f;
                    outL += (oceanLpL.process(brownL) * swellL + foamBpL.process(pL) * foamEnvL) * g;
                    outR += (oceanLpR.process(brownR) * swellR + foamBpR.process(pR) * foamEnvR) * g;
                }

                // 2: Fireplace (warm glowing hearth rumble + decaying organic wood-fiber snaps)
                if (smoothGains[2] > 0.001f) {
                    float flameMod = 0.80f + 0.20f * (float) Math.sin(t * 1.85 + Math.sin(t * 0.7));
                    float hearthL = fireLpL.process(brownL) * 1.25f * flameMod;
                    float hearthR = fireLpR.process(brownR) * 1.25f * flameMod;
                    if (woodEnv < 0.003f && rng.nextFloat() < 0.00038f) {
                        woodEnv = 0.24f + rng.nextFloat() * 0.48f;
                        woodPan = 0.15f + rng.nextFloat() * 0.70f;
                    }
                    float snap = 0f;
                    if (woodEnv > 0.001f) {
                        woodLp = woodLp * 0.58f + wR * 0.42f;
                        snap = woodLp * woodEnv;
                        woodEnv *= 0.986f;
                    }
                    float g = smoothGains[2] * 1.10f;
                    outL += (hearthL + snap * (1f - woodPan)) * g;
                    outR += (hearthR + snap * woodPan) * g;
                }

                // 3: Night Forest (mellow twilight breeze + gentle distant dual-harmonic cricket chorus)
                if (smoothGains[3] > 0.001f) {
                    float bMod = 0.65f + 0.35f * (float) (0.5 + 0.5 * Math.sin(t * 0.29));
                    float breezeL = forestLpL.process(pL) * 0.95f * bMod;
                    float breezeR = forestLpR.process(pR) * 0.95f * bMod;
                    // Smooth natural cricket trill envelope (no harsh 4150 Hz alarm tone!)
                    double phrase = Math.sin(t * 1.45);
                    float env = phrase > 0.35 ? (float) Math.pow(Math.max(0.0, Math.sin(t * 24.0)), 2.0) * (float) ((phrase - 0.35) / 0.65) : 0f;
                    float cricket = ((float) Math.sin(t * 2.0 * Math.PI * 3650.0) * 0.7f
                        + (float) Math.sin(t * 2.0 * Math.PI * 3685.0) * 0.3f) * env * 0.022f;
                    float g = smoothGains[3] * 1.05f;
                    outL += (breezeL + cricket * 0.85f) * g;
                    outR += (breezeR + cricket * 0.45f) * g;
                }

                // 4: Cozy Cafe (warm low-mid room murmur + gentle undulating ambient presence)
                if (smoothGains[4] > 0.001f) {
                    float mL = 0.78f + 0.22f * (float) Math.sin(t * 0.92 + Math.sin(t * 0.31));
                    float mR = 0.78f + 0.22f * (float) Math.sin(t * 0.83 + 1.1 + Math.sin(t * 0.27));
                    float g = smoothGains[4] * 1.25f;
                    outL += (cafeBpL.process(pL) * 0.95f * mL + cafeWarmL.process(brownL) * 0.45f) * g;
                    outR += (cafeBpR.process(pR) * 0.95f * mR + cafeWarmR.process(brownR) * 0.45f) * g;
                }

                // 5: Soft Wind (drifting stereo bandpass alpine breeze)
                if (smoothGains[5] > 0.001f) {
                    float gustL = 0.46f + 0.54f * (float) (0.5 + 0.5 * Math.sin(t * 0.33));
                    float gustR = 0.46f + 0.54f * (float) (0.5 + 0.5 * Math.sin(t * 0.29 + 1.2));
                    float g = smoothGains[5] * 1.45f;
                    outL += windBpL.process(pL) * gustL * g;
                    outR += windBpR.process(pR) * gustR * g;
                }

                // 6: Deep Brown Noise (silky double-filtered velvet stereo warmth)
                if (smoothGains[6] > 0.001f) {
                    float g = smoothGains[6] * 1.28f;
                    outL += brownLpL.process(brownL) * g;
                    outR += brownLpR.process(brownR) * g;
                }

                // 7: Lo-Fi Vinyl (subtle warm turntable floor + delicate decaying dust micro-ticks)
                if (smoothGains[7] > 0.001f) {
                    if (dustEnv < 0.002f && rng.nextFloat() < 0.00030f) {
                        dustEnv = 0.14f + rng.nextFloat() * 0.30f;
                        dustPan = 0.2f + rng.nextFloat() * 0.6f;
                    }
                    float dust = 0f;
                    if (dustEnv > 0.001f) {
                        dust = wL * dustEnv;
                        dustEnv *= 0.935f;
                    }
                    float g = smoothGains[7] * 1.05f;
                    outL += (vinylBpL.process(pL) * 0.28f + brownL * 0.09f + dust * (1f - dustPan)) * g;
                    outR += (vinylBpR.process(pR) * 0.28f + brownR * 0.09f + dust * dustPan) * g;
                }

                // Studio master lowpass warmth + tanh soft-limiter (zero digital harshness or clipping!)
                float sL = fastTanh(masterLpL.process(outL * master));
                float sR = fastTanh(masterLpR.process(outR * master));
                pcm[i * 2] = (short) (sL * 32000f);
                pcm[i * 2 + 1] = (short) (sR * 32000f);
            }
            try {
                if (track != null && running) {
                    track.write(pcm, 0, pcm.length);
                }
            } catch (Throwable ignored) {
                break;
            }
        }
        stop();
    }
}

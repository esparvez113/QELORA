package com.qelora.android;

import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;

import androidx.media3.common.AudioAttributes;
import androidx.media3.common.C;
import androidx.media3.common.MediaItem;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.exoplayer.ExoPlayer;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Random;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * 100% Pure Native Android MediaPlayer Audio Controller.
 * Zero WebView dependency — streams directly via Android MediaPlayer against
 * offline .m4a files, SSD cache, or local unthrottled 512KB HTTP 206 proxy,
 * proactively preloads the next 2 tracks in queue for uninterrupted slow-network playback,
 * builds vibe-matched radio queues, and syncs MusicService MediaSession + QELORA Connect.
 */
public class NativeMediaController {
    public interface Listener {
        void onStateChanged();
        void onProgress(int currentSec, int durationSec);
        void onLyricsLoaded(String trackId, JSONObject lyrics);
        void onToast(String msg);
    }

    private final Context ctx;
    private final LocalMusicServer engine;
    private final Handler ui = new Handler(Looper.getMainLooper());
    private final ExecutorService io = Executors.newCachedThreadPool();
    private Listener listener;

    private ExoPlayer exo;
    private volatile boolean prepared = false;
    private volatile boolean playing = false;
    private volatile boolean buffering = false;
    private volatile int playToken = 0;

    private final List<JSONObject> queue = new ArrayList<>();
    private final Set<String> playedIds = new HashSet<>();
    private int queueIndex = -1;
    private JSONObject currentTrack = null;
    private String sourceLabel = "DAILY MIX";
    private String quality = "low"; // "low" | "high"
    private int shuffleMode = 0; // 0 = Off, 1 = Shuffle, 2 = Smart Shuffle ✨
    private volatile boolean smartShuffleLoading = false;
    private int repeatMode = 0; // 0 = off, 1 = all, 2 = one
    private boolean autoDownloadLiked = true;
    private float volume = 0.85f;
    private int lastKnownDurSec = 0;
    private int lastKnownPosSec = 0;

    // Remote Target Mode (controlling another QELORA device over LAN or BLE)
    private String remoteMode = null; // "lan" | "ble" | null
    private String remoteDeviceName = "";
    private String remoteBaseUrl = "";
    private String remoteToken = "";
    private RemoteBleSender bleSender;

    public interface RemoteBleSender {
        void send(String payload);
        void disconnect();
    }

    private final Runnable progressTick = new Runnable() {
        @Override
        public void run() {
            if (remoteMode != null && "lan".equals(remoteMode)) {
                pollLanRemoteState();
            } else if (exo != null && prepared) {
                try {
                    long posMs = exo.getCurrentPosition();
                    long durMs = exo.getDuration();
                    int pos = (int) (Math.max(0L, posMs) / 1000L);
                    int dur = durMs > 0 && durMs != C.TIME_UNSET ? (int) (durMs / 1000L) : 0;
                    if (dur <= 0 && currentTrack != null) dur = currentTrack.optInt("duration", 0);
                    lastKnownPosSec = Math.max(0, pos);
                    lastKnownDurSec = Math.max(0, dur);
                    if (listener != null) listener.onProgress(lastKnownPosSec, lastKnownDurSec);
                    syncRemoteHostState();
                } catch (Throwable ignored) {}
            }
            ui.postDelayed(this, 500);
        }
    };

    public NativeMediaController(Context ctx, LocalMusicServer engine) {
        this.ctx = ctx.getApplicationContext();
        this.engine = engine;
        ui.postDelayed(progressTick, 600);
    }

    public void setListener(Listener l) { this.listener = l; }
    public void setBleSender(RemoteBleSender s) { this.bleSender = s; }

    public JSONObject getCurrentTrack() { return currentTrack; }
    public List<JSONObject> getQueue() { return queue; }
    public int getQueueIndex() { return queueIndex; }
    public boolean isPlaying() { return playing; }
    public boolean isBuffering() { return buffering; }
    public boolean isShuffle() { return shuffleMode > 0; }
    public int getShuffleMode() { return shuffleMode; }
    public boolean isSmartShuffle() { return shuffleMode == 2; }
    public int getRepeatMode() { return repeatMode; }
    public String getQuality() { return quality; }
    public void setQuality(String q) { this.quality = "high".equalsIgnoreCase(q) ? "high" : "low"; }
    public boolean isAutoDownloadLiked() { return autoDownloadLiked; }
    public void setAutoDownloadLiked(boolean v) { this.autoDownloadLiked = v; }
    public int getPositionSec() { return lastKnownPosSec; }
    public int getDurationSec() { return lastKnownDurSec; }
    public String getSourceLabel() { return sourceLabel; }
    public boolean isControllingRemote() { return remoteMode != null; }
    public String getRemoteBannerText() {
        if (remoteMode == null) return "";
        return "Controlling " + remoteDeviceName + ("ble".equals(remoteMode) ? " (Bluetooth)" : " (Wi-Fi)");
    }

    public void setVolume(float v) {
        volume = Math.max(0f, Math.min(1f, v));
        if (exo != null) {
            try { exo.setVolume(volume); } catch (Throwable ignored) {}
        }
    }

    private static String songFingerprint(String title) {
        if (title == null) return "";
        return title.toLowerCase(Locale.US)
            .replaceAll("[\\(\\[\\{].*?[\\)\\]\\}]", " ")
            .replaceAll("[^a-z0-9\\s]", " ")
            .replaceAll("\\b(official|video|audio|lyrics?|lyric|song|music|full|hd|4k|mv|remastered|version|feat|ft)\\b", " ")
            .replaceAll("\\s+", " ").trim();
    }

    private static boolean isSameSongTitle(String a, String b) {
        String ka = songFingerprint(a);
        String kb = songFingerprint(b);
        if (ka.isEmpty() || kb.isEmpty()) return false;
        if (ka.equals(kb)) return true;
        if (ka.length() >= 8 && kb.length() >= 8 && (ka.contains(kb) || kb.contains(ka))) return true;
        Set<String> wa = new HashSet<>();
        for (String w : ka.split("\\s+")) if (w.length() >= 2) wa.add(w);
        Set<String> wb = new HashSet<>();
        for (String w : kb.split("\\s+")) if (w.length() >= 2) wb.add(w);
        if (wa.isEmpty() || wb.isEmpty()) return false;
        int overlap = 0;
        for (String w : wa) if (wb.contains(w)) overlap++;
        return ((double) overlap / Math.min(wa.size(), wb.size())) >= 0.72;
    }

    private static List<JSONObject> dedupeTracks(List<JSONObject> raw, JSONObject preserveTrack) {
        Set<String> seenIds = new HashSet<>();
        List<String> seenTitles = new ArrayList<>();
        List<JSONObject> out = new ArrayList<>();
        String keepId = preserveTrack != null ? preserveTrack.optString("id", "") : "";
        boolean hasKeepInRaw = false;
        if (raw != null && !keepId.isEmpty()) {
            for (JSONObject t : raw) {
                if (t != null && keepId.equals(t.optString("id", ""))) { hasKeepInRaw = true; break; }
            }
        }
        if (preserveTrack != null && !keepId.isEmpty() && !hasKeepInRaw) {
            seenIds.add(keepId);
            String pt = preserveTrack.optString("title", "");
            if (!pt.isEmpty()) seenTitles.add(pt);
            out.add(preserveTrack);
        }
        if (raw != null) {
            for (JSONObject t : raw) {
                if (t == null) continue;
                String id = t.optString("id", "");
                String title = t.optString("title", "");
                if (id.isEmpty() || seenIds.contains(id)) continue;
                boolean dupTitle = false;
                for (String prev : seenTitles) {
                    if (isSameSongTitle(prev, title)) { dupTitle = true; break; }
                }
                if (dupTitle) continue;
                seenIds.add(id);
                if (!title.isEmpty()) seenTitles.add(title);
                out.add(t);
            }
        }
        return out;
    }

    public void toggleShuffle() {
        shuffleMode = (shuffleMode + 1) % 3;
        if (shuffleMode == 1) {
            notifyState();
            toast("Shuffle: On");
        } else if (shuffleMode == 2) {
            notifyState();
            toast("Smart Shuffle ✨ · Matching your vibe...");
            if (currentTrack != null) injectSmartShufflePicks(currentTrack, false);
        } else {
            // Strip unplayed smart-pick tracks cleanly when disabling Smart Shuffle
            if (currentTrack != null && !queue.isEmpty()) {
                List<JSONObject> kept = new ArrayList<>();
                for (int i = 0; i < queue.size(); i++) {
                    JSONObject item = queue.get(i);
                    if (i <= queueIndex || !item.optBoolean("smartPick", false)) kept.add(item);
                }
                List<JSONObject> clean = dedupeTracks(kept, currentTrack);
                queue.clear();
                queue.addAll(clean);
                queueIndex = findTrackIndex(currentTrack.optString("id", ""));
            }
            notifyState();
            toast("Shuffle: Off");
        }
    }

    private int findTrackIndex(String id) {
        if (id == null || id.isEmpty()) return 0;
        for (int i = 0; i < queue.size(); i++) {
            if (id.equals(queue.get(i).optString("id", ""))) return i;
        }
        return queue.isEmpty() ? -1 : 0;
    }

    private void injectSmartShufflePicks(final JSONObject seed, final boolean silent) {
        if (seed == null || smartShuffleLoading) return;
        smartShuffleLoading = true;
        final String seedId = seed.optString("id", "");
        final Set<String> exclIds = new HashSet<>(playedIds);
        final List<String> exclTitles = new ArrayList<>();
        if (!seedId.isEmpty()) exclIds.add(seedId);
        String st = seed.optString("title", "");
        if (!st.isEmpty()) exclTitles.add(st);
        for (JSONObject qItem : queue) {
            if (qItem == null) continue;
            String qid = qItem.optString("id", "");
            if (!qid.isEmpty()) exclIds.add(qid);
            String qt = qItem.optString("title", "");
            if (!qt.isEmpty()) exclTitles.add(qt);
        }
        io.execute(() -> {
            try {
                JSONObject resp = engine.fetchSmartShuffleDirect(
                    seedId, seed.optString("title", ""), seed.optString("artist", ""),
                    exclIds, exclTitles, 10
                );
                JSONArray arr = resp.optJSONArray("tracks");
                String vibe = resp.optString("vibeLabel", "Vibe Match");
                List<JSONObject> picks = new ArrayList<>();
                if (arr != null) {
                    for (int i = 0; i < arr.length(); i++) {
                        JSONObject t = arr.optJSONObject(i);
                        if (t != null) picks.add(t);
                    }
                }
                ui.post(() -> {
                    smartShuffleLoading = false;
                    if (shuffleMode != 2 || picks.isEmpty()) return;
                    int curIdx = Math.max(0, Math.min(queueIndex, queue.size() - 1));
                    List<JSONObject> before = new ArrayList<>();
                    for (int i = 0; i <= curIdx && i < queue.size(); i++) before.add(queue.get(i));
                    List<JSONObject> upcoming = new ArrayList<>();
                    for (int i = curIdx + 1; i < queue.size(); i++) {
                        JSONObject u = queue.get(i);
                        if (u != null && !u.optBoolean("smartPick", false)) upcoming.add(u);
                    }
                    // Interleave unique Smart Picks every 2 slots
                    List<JSONObject> merged = new ArrayList<>(before);
                    int u = 0, p = 0;
                    int addedCount = 0;
                    while (u < upcoming.size() || p < picks.size()) {
                        if (p < picks.size() && (addedCount == 0 || addedCount % 2 == 1 || u >= upcoming.size())) {
                            merged.add(picks.get(p++));
                        } else if (u < upcoming.size()) {
                            merged.add(upcoming.get(u++));
                        } else break;
                        addedCount++;
                    }
                    List<JSONObject> deduped = dedupeTracks(merged, currentTrack);
                    queue.clear();
                    queue.addAll(deduped);
                    queueIndex = findTrackIndex(currentTrack != null ? currentTrack.optString("id", "") : seedId);
                    sourceLabel = "SMART SHUFFLE · " + vibe.toUpperCase(Locale.US);
                    preloadNextTwoInQueue();
                    notifyState();
                    if (!silent) toast("Smart Shuffle ✨ · " + vibe);
                });
            } catch (Throwable ignored) {
                ui.post(() -> smartShuffleLoading = false);
            }
        });
    }

    public void cycleRepeat() {
        repeatMode = (repeatMode + 1) % 3;
        notifyState();
        toast(repeatMode == 0 ? "Repeat: Off" : (repeatMode == 1 ? "Repeat: All" : "Repeat: One"));
    }

    public void playWithSmartShuffle(List<JSONObject> list, String label) {
        if (list == null || list.isEmpty()) return;
        List<JSONObject> shuffled = new ArrayList<>(dedupeTracks(list, null));
        if (shuffled.isEmpty()) return;
        java.util.Collections.shuffle(shuffled);
        shuffleMode = 2;
        playTrack(shuffled.get(0), shuffled, "SMART SHUFFLE · " + (label != null ? label : "LIKED SONGS"), false, "");
        injectSmartShufflePicks(shuffled.get(0), false);
    }

    public void playTrack(final JSONObject track, List<JSONObject> newQueue, String label, boolean buildVibeQueue, String searchQuery) {
        if (track == null) return;
        String id = track.optString("id", "");
        if (id.isEmpty()) return;

        if (remoteMode != null) {
            sendRemoteCmd("playTrack", track);
            return;
        }

        if (label != null && !label.isEmpty()) sourceLabel = label;
        currentTrack = track;
        playedIds.add(id);
        lastKnownPosSec = 0;
        lastKnownDurSec = track.optInt("duration", 0);

        // Strict zero-duplicate queue setup (by ID AND normalized song title!)
        if (newQueue != null && !newQueue.isEmpty()) {
            List<JSONObject> clean = dedupeTracks(newQueue, track);
            queue.clear();
            queue.addAll(clean);
            queueIndex = findTrackIndex(id);
        } else {
            int foundIdx = -1;
            String tTitle = track.optString("title", "");
            for (int i = 0; i < queue.size(); i++) {
                JSONObject qItem = queue.get(i);
                if (id.equals(qItem.optString("id", "")) || isSameSongTitle(qItem.optString("title", ""), tTitle)) {
                    foundIdx = i;
                    break;
                }
            }
            if (foundIdx >= 0) {
                queue.set(foundIdx, track);
                queueIndex = foundIdx;
            } else {
                queue.add(0, track);
                queueIndex = 0;
            }
            List<JSONObject> clean = dedupeTracks(queue, track);
            queue.clear();
            queue.addAll(clean);
            queueIndex = findTrackIndex(id);
        }

        final int token = ++playToken;
        buffering = true;
        playing = false;
        notifyState();
        updateMusicService();

        // Record history & fetch lyrics in background
        io.execute(() -> {
            engine.recordHistoryDirect(track);
            JSONObject lyr = engine.fetchLyricsDirect(track.optString("title", ""), track.optString("artist", ""));
            ui.post(() -> { if (listener != null) listener.onLyricsLoaded(id, lyr); });
        });

        // Build vibe-matched queue on Search play or keep Smart Shuffle stocked
        if (buildVibeQueue) {
            final Set<String> exclIds = new HashSet<>(playedIds);
            exclIds.add(id);
            final List<String> exclTitles = new ArrayList<>();
            exclTitles.add(track.optString("title", ""));
            io.execute(() -> {
                JSONObject sim = engine.fetchSimilarDirect(id, track.optString("title", ""), track.optString("artist", ""), searchQuery, exclIds, exclTitles);
                JSONArray arr = sim.optJSONArray("tracks");
                if (arr != null && arr.length() > 0 && token == playToken) {
                    List<JSONObject> raw = new ArrayList<>();
                    raw.add(track);
                    for (int i = 0; i < arr.length(); i++) {
                        JSONObject t = arr.optJSONObject(i);
                        if (t != null) raw.add(t);
                    }
                    final List<JSONObject> rebuilt = dedupeTracks(raw, track);
                    ui.post(() -> {
                        if (token != playToken) return;
                        queue.clear();
                        queue.addAll(rebuilt);
                        queueIndex = 0;
                        preloadNextTwoInQueue();
                        notifyState();
                        if (shuffleMode == 2) injectSmartShufflePicks(track, true);
                    });
                }
            });
        } else {
            if (shuffleMode == 2) {
                int smartAhead = 0;
                for (int i = queueIndex + 1; i < queue.size(); i++) {
                    if (queue.get(i).optBoolean("smartPick", false)) smartAhead++;
                }
                if (smartAhead < 2) injectSmartShufflePicks(track, true);
            }
            preloadNextTwoInQueue();
        }

        // Start native MediaPlayer asynchronously
        io.execute(() -> {
            // Ensure direct stream is resolved before MediaPlayer hits local proxy
            if (!engine.isTrackDownloadedPublic(id)) {
                engine.resolveDirectStream(id, quality, false);
            }
            final String dataSource = engine.getTrackPlaybackDataSource(id, quality);
            ui.post(() -> startNativeMediaPlayer(token, dataSource));
        });
    }

    private ExoPlayer ensureExoPlayer() {
        if (exo != null) return exo;
        AudioAttributes attrs = new AudioAttributes.Builder()
            .setUsage(C.USAGE_MEDIA)
            .setContentType(C.AUDIO_CONTENT_TYPE_MUSIC)
            .build();
        exo = new ExoPlayer.Builder(ctx)
            .setAudioAttributes(attrs, false)
            .setHandleAudioBecomingNoisy(true)
            .build();
        exo.addListener(new Player.Listener() {
            @Override
            public void onPlaybackStateChanged(int playbackState) {
                if (playbackState == Player.STATE_READY) {
                    prepared = true;
                    buffering = false;
                    playing = exo != null && exo.getPlayWhenReady();
                    long durMs = exo != null ? exo.getDuration() : C.TIME_UNSET;
                    if (durMs > 0 && durMs != C.TIME_UNSET) lastKnownDurSec = (int) (durMs / 1000L);
                    updateMusicService();
                    notifyState();
                    preloadNextTwoInQueue();
                } else if (playbackState == Player.STATE_BUFFERING) {
                    buffering = true;
                    notifyState();
                } else if (playbackState == Player.STATE_ENDED) {
                    if (repeatMode == 2 && currentTrack != null && exo != null) {
                        exo.seekTo(0);
                        exo.play();
                    } else {
                        playNext();
                    }
                }
            }

            @Override
            public void onIsPlayingChanged(boolean isPlaying) {
                playing = isPlaying;
                if (isPlaying) buffering = false;
                updateMusicService();
                notifyState();
            }

            @Override
            public void onPlayerError(PlaybackException error) {
                buffering = false;
                playing = false;
                notifyState();
                toast("Stream interrupted — tap Play to retry");
            }
        });
        return exo;
    }

    private void startNativeMediaPlayer(final int token, final String dataSource) {
        if (token != playToken) return;
        try {
            ExoPlayer player = ensureExoPlayer();
            prepared = false;
            buffering = true;
            Uri uri = (dataSource.startsWith("http://") || dataSource.startsWith("https://"))
                ? Uri.parse(dataSource)
                : Uri.fromFile(new File(dataSource));
            player.setVolume(volume);
            player.setMediaItem(MediaItem.fromUri(uri));
            player.prepare();
            player.setPlayWhenReady(true);
        } catch (Throwable e) {
            buffering = false;
            playing = false;
            notifyState();
            toast("Could not start audio");
        }
    }

    private void preloadNextTwoInQueue() {
        if (queue.isEmpty() || queueIndex < 0) return;
        List<String> nextIds = new ArrayList<>();
        for (int off = 1; off <= 2; off++) {
            int idx = queueIndex + off;
            if (idx >= 0 && idx < queue.size()) {
                String nid = queue.get(idx).optString("id", "");
                if (nid.length() == 11) nextIds.add(nid);
            }
        }
        if (!nextIds.isEmpty()) {
            engine.preloadTracksAsync(nextIds, quality);
        }
    }

    public void pauseLocalForShorts() {
        if (exo != null && playing) {
            try { exo.pause(); } catch (Throwable ignored) {}
            playing = false;
            updateMusicService();
            notifyState();
        }
    }

    public void togglePlayPause() {
        if (remoteMode != null) {
            sendRemoteCmd("toggle", null);
            return;
        }
        if (currentTrack == null) {
            if (!queue.isEmpty()) playTrack(queue.get(0), queue, sourceLabel, false, "");
            return;
        }
        if (exo == null || !prepared) {
            playTrack(currentTrack, queue, sourceLabel, false, "");
            return;
        }
        try {
            if (exo.isPlaying()) {
                exo.pause();
                playing = false;
            } else {
                exo.play();
                playing = true;
            }
        } catch (Throwable ignored) {}
        updateMusicService();
        notifyState();
    }

    public void playNext() {
        if (remoteMode != null) {
            sendRemoteCmd("next", null);
            return;
        }
        if (queue.isEmpty()) return;

        // Smart Shuffle Mode (2): advance through interleaved unique Smart Picks & top up automatically
        if (shuffleMode == 2) {
            if (queueIndex + 1 < queue.size()) {
                queueIndex++;
                playTrack(queue.get(queueIndex), null, sourceLabel, false, "");
                return;
            }
            if (currentTrack != null) {
                injectSmartShufflePicks(currentTrack, true);
            }
        }

        // Standard Shuffle Mode (1): pick strictly from UNPLAYED tracks (zero repeats!)
        if (shuffleMode == 1 && queue.size() > 1) {
            List<Integer> unplayed = new ArrayList<>();
            for (int i = 0; i < queue.size(); i++) {
                if (i != queueIndex && !playedIds.contains(queue.get(i).optString("id", ""))) {
                    unplayed.add(i);
                }
            }
            if (!unplayed.isEmpty()) {
                queueIndex = unplayed.get(new Random().nextInt(unplayed.size()));
                playTrack(queue.get(queueIndex), null, sourceLabel, false, "");
                return;
            }
        }

        if (queueIndex + 1 < queue.size()) {
            queueIndex++;
            playTrack(queue.get(queueIndex), null, sourceLabel, false, "");
        } else if (repeatMode == 1) {
            queueIndex = 0;
            playTrack(queue.get(0), null, sourceLabel, false, "");
        } else if (currentTrack != null) {
            // Auto-fetch unique similar/smart tracks seamlessly at end of queue (ZERO duplicates!)
            final JSONObject seed = currentTrack;
            final Set<String> exclIds = new HashSet<>(playedIds);
            final List<String> exclTitles = new ArrayList<>();
            for (JSONObject qItem : queue) {
                if (qItem == null) continue;
                String qid = qItem.optString("id", "");
                if (!qid.isEmpty()) exclIds.add(qid);
                String qt = qItem.optString("title", "");
                if (!qt.isEmpty()) exclTitles.add(qt);
            }
            io.execute(() -> {
                JSONObject sim = (shuffleMode == 2)
                    ? engine.fetchSmartShuffleDirect(seed.optString("id", ""), seed.optString("title", ""), seed.optString("artist", ""), exclIds, exclTitles, 12)
                    : engine.fetchSimilarDirect(seed.optString("id", ""), seed.optString("title", ""), seed.optString("artist", ""), "", exclIds, exclTitles);
                JSONArray arr = sim.optJSONArray("tracks");
                if (arr != null && arr.length() > 0) {
                    ui.post(() -> {
                        List<JSONObject> merged = new ArrayList<>(queue);
                        for (int i = 0; i < arr.length(); i++) {
                            JSONObject t = arr.optJSONObject(i);
                            if (t != null) merged.add(t);
                        }
                        List<JSONObject> deduped = dedupeTracks(merged, currentTrack);
                        int prevSize = queue.size();
                        queue.clear();
                        queue.addAll(deduped);
                        queueIndex = findTrackIndex(seed.optString("id", ""));
                        if (queue.size() > prevSize && queueIndex + 1 < queue.size()) {
                            queueIndex++;
                            playTrack(queue.get(queueIndex), null, sourceLabel, false, "");
                        }
                    });
                }
            });
        }
    }

    public void playPrev() {
        if (remoteMode != null) {
            sendRemoteCmd("prev", null);
            return;
        }
        if (lastKnownPosSec > 3) {
            seekToSec(0);
            return;
        }
        if (queueIndex > 0 && queueIndex - 1 < queue.size()) {
            queueIndex--;
            playTrack(queue.get(queueIndex), null, sourceLabel, false, "");
        } else {
            seekToSec(0);
        }
    }

    public void seekToSec(int sec) {
        int clamped = Math.max(0, sec);
        if (remoteMode != null) {
            sendRemoteCmd("seek", clamped);
            return;
        }
        if (exo != null && prepared) {
            try {
                exo.seekTo(clamped * 1000L);
                lastKnownPosSec = clamped;
                if (listener != null) listener.onProgress(lastKnownPosSec, lastKnownDurSec);
            } catch (Throwable ignored) {}
        }
    }

    // =========================================================================
    // QELORA Connect — Host Command Handling & Remote Target Control
    // =========================================================================
    public void handleIncomingRemoteCommand(JSONObject cmd) {
        if (cmd == null) return;
        String type = cmd.optString("type", "");
        ui.post(() -> {
            switch (type) {
                case "toggle": togglePlayPause(); break;
                case "next": playNext(); break;
                case "prev": playPrev(); break;
                case "seek": seekToSec(cmd.optInt("value", 0)); break;
                case "volume": setVolume((float) cmd.optDouble("value", 0.8)); break;
                case "playTrack":
                    JSONObject t = cmd.optJSONObject("track");
                    if (t != null) playTrack(t, null, "REMOTE", false, "");
                    break;
            }
        });
    }

    public void connectLanRemote(String deviceName, String baseUrl, String token) {
        pauseLocalForShorts();
        remoteMode = "lan";
        remoteDeviceName = deviceName == null || deviceName.isEmpty() ? baseUrl : deviceName;
        remoteBaseUrl = baseUrl;
        remoteToken = token == null ? "" : token;
        notifyState();
        toast("Connected to " + remoteDeviceName);
    }

    public void connectBleRemote(String deviceName) {
        pauseLocalForShorts();
        remoteMode = "ble";
        remoteDeviceName = deviceName == null || deviceName.isEmpty() ? "Bluetooth QELORA" : deviceName;
        notifyState();
        toast("Connected via Bluetooth to " + remoteDeviceName);
    }

    public void disconnectRemote() {
        if (remoteMode == null) return;
        String prevName = remoteDeviceName;
        if ("ble".equals(remoteMode) && bleSender != null) bleSender.disconnect();
        remoteMode = null;
        remoteDeviceName = "";
        remoteBaseUrl = "";
        remoteToken = "";
        notifyState();
        toast("Disconnected from " + prevName);
    }

    private void sendRemoteCmd(String type, Object val) {
        if ("ble".equals(remoteMode) && bleSender != null) {
            bleSender.send(type);
        } else if ("lan".equals(remoteMode) && !remoteBaseUrl.isEmpty()) {
            io.execute(() -> engine.sendLanRemoteCommand(remoteBaseUrl, remoteToken, type, val));
        }
    }

    private void pollLanRemoteState() {
        if (!"lan".equals(remoteMode) || remoteBaseUrl.isEmpty()) return;
        io.execute(() -> {
            JSONObject st = engine.fetchLanRemoteState(remoteBaseUrl);
            if (st != null) {
                ui.post(() -> {
                    JSONObject t = st.optJSONObject("track");
                    if (t != null) currentTrack = t;
                    playing = st.optBoolean("isPlaying", false);
                    lastKnownPosSec = st.optInt("currentTime", 0);
                    lastKnownDurSec = st.optInt("duration", t != null ? t.optInt("duration", 0) : 0);
                    if (listener != null) {
                        listener.onProgress(lastKnownPosSec, lastKnownDurSec);
                        listener.onStateChanged();
                    }
                });
            }
        });
    }

    private void syncRemoteHostState() {
        if (remoteMode != null) return;
        try {
            JSONObject st = new JSONObject();
            if (currentTrack != null) st.put("track", currentTrack);
            st.put("isPlaying", playing);
            st.put("currentTime", lastKnownPosSec);
            st.put("duration", lastKnownDurSec);
            st.put("volume", volume);
            engine.syncHostRemoteStateDirect(st);
        } catch (Throwable ignored) {}
    }

    private void updateMusicService() {
        try {
            Intent svc = new Intent(ctx, MusicService.class);
            svc.setAction(MusicService.ACTION_UPDATE_STATE);
            svc.putExtra(MusicService.EXTRA_TITLE, currentTrack != null ? currentTrack.optString("title", "QELORA") : "QELORA");
            svc.putExtra(MusicService.EXTRA_ARTIST, currentTrack != null ? currentTrack.optString("artist", "") : "");
            svc.putExtra(MusicService.EXTRA_PLAYING, playing);
            ctx.startService(svc);
        } catch (Throwable ignored) {}
    }

    private void releaseMediaPlayer() {
        prepared = false;
        if (exo != null) {
            try { exo.stop(); } catch (Throwable ignored) {}
            try { exo.release(); } catch (Throwable ignored) {}
            exo = null;
        }
    }

    private void notifyState() {
        if (listener != null) ui.post(() -> listener.onStateChanged());
    }

    private void toast(String msg) {
        if (listener != null) ui.post(() -> listener.onToast(msg));
    }

    public void destroy() {
        ui.removeCallbacks(progressTick);
        releaseMediaPlayer();
        io.shutdownNow();
    }
}

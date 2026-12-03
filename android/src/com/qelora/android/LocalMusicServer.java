package com.qelora.android;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.RandomAccessFile;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.HttpURLConnection;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.NetworkInterface;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.net.URLDecoder;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collection;
import java.util.Collections;
import java.util.Enumeration;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Random;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.regex.Pattern;

/**
 * 100% Self-Contained Embedded QELORA Music Engine & HTTP Server for Android.
 * Zero external dependencies: pure Java HTTPS YouTube InnerTube search & audio/Shorts video extraction,
 * RFC 7233 HTTP 206 byte-range seeking proxy, offline M4A downloads, followed artists library & shuffle,
 * Short Songs vertical video feed, lyrics, QELORA Connect LAN QR/UDP remote control, and static UI serving.
 */
public class LocalMusicServer {
    public static final int PORT = 54721;
    public static final int DISCOVERY_PORT = 54322;

    private static final String VISIONOS_UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 15_7_3) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15";
    private static final String IOS_UA = "com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)";
    private static final String WEB_UA = "Mozilla/5.0 (Linux; Android 15; Redmi Turbo 4 Pro) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";

    private volatile String cachedVisitorId = "";
    private volatile long cachedVisitorTime = 0;

    public interface AssetProvider {
        InputStream open(String assetPath) throws IOException;
    }

    public interface ColorExtractor {
        int[] extractVibrantRgb(byte[] imageBytes);
    }

    private final File dataDir;
    private final File downloadsDir;
    private final File cacheDir;
    private final AssetProvider assetProvider;
    private final ColorExtractor colorExtractor;

    private final File favoritesFile;
    private final File historyFile;
    private final File downloadsFile;
    private final File dislikedFile;
    private final File settingsFile;
    private final File accountFile;
    private final File artistsFile;

    private volatile String deviceName = "QELORA Android";
    private final String remoteToken;
    private final String remotePairCode;
    private volatile JSONObject remotePlaybackState = new JSONObject();
    public interface RemoteCommandListener {
        void onRemoteCommand(JSONObject cmd);
    }

    private volatile RemoteCommandListener remoteCommandListener;
    private final CopyOnWriteArrayList<OutputStream> remoteSseClients = new CopyOnWriteArrayList<>();

    public void setRemoteCommandListener(RemoteCommandListener listener) {
        this.remoteCommandListener = listener;
    }

    private volatile boolean running = false;
    private volatile int boundPort = PORT;
    private ServerSocket serverSocket;
    private DatagramSocket discoverySocket;
    private ExecutorService pool;

    // Caches
    private static class CacheEntry<T> {
        final T value;
        final long time;
        CacheEntry(T value) { this.value = value; this.time = System.currentTimeMillis(); }
    }

    private static class ShortMediaInfo {
        final String hlsManifestUrl;
        volatile String hlsPlaylistText;
        final int width;
        final int height;
        final String videoUrl;
        final long videoLen;
        final String videoMime;
        final String audioUrl;
        final long audioLen;
        final String audioMime;
        ShortMediaInfo(String hlsManifestUrl, int width, int height, String videoUrl, long videoLen, String videoMime, String audioUrl, long audioLen, String audioMime) {
            this.hlsManifestUrl = hlsManifestUrl;
            this.hlsPlaylistText = "";
            this.width = width;
            this.height = height;
            this.videoUrl = videoUrl;
            this.videoLen = videoLen;
            this.videoMime = videoMime;
            this.audioUrl = audioUrl;
            this.audioLen = audioLen;
            this.audioMime = audioMime;
        }
    }

    private static class StreamInfo {
        final String url;
        final String mimeType;
        final String userAgent;
        final long contentLength;
        final int bitrate;
        StreamInfo(String url, String mimeType, String userAgent, long contentLength, int bitrate) {
            this.url = url;
            this.mimeType = mimeType;
            this.userAgent = userAgent;
            this.contentLength = contentLength;
            this.bitrate = bitrate;
        }
    }

    private final Map<String, CacheEntry<JSONArray>> searchCache = new ConcurrentHashMap<>();
    private final Map<String, CacheEntry<StreamInfo>> streamUrlCache = new ConcurrentHashMap<>();
    private final Map<String, CacheEntry<ShortMediaInfo>> shortMediaCache = new ConcurrentHashMap<>();
    private final Map<String, CacheEntry<JSONArray>> shortsFeedCache = new ConcurrentHashMap<>();
    private final Map<String, JSONObject> lyricsCache = new ConcurrentHashMap<>();
    private final Map<String, JSONObject> colorCache = new ConcurrentHashMap<>();
    private final Set<String> activeDownloads = Collections.newSetFromMap(new ConcurrentHashMap<>());
    private final Object jsonLock = new Object();

    // Vibe & Language Personalization Rules (matching macOS server.js)
    private static class Rule {
        final String key;
        final String label;
        final Pattern pattern;
        final String queryWords;
        Rule(String key, String label, String regex, String queryWords) {
            this.key = key;
            this.label = label;
            this.pattern = Pattern.compile(regex, Pattern.CASE_INSENSITIVE);
            this.queryWords = queryWords;
        }
    }

    private static final Pattern GENERIC_ARTIST_RE = Pattern.compile(
        "^(unknown artist|test|subscribe now|various artists|topic|official|lyrics|music|songs|playlist|billboard.*|trending hits.*|tiktok songs.*|revive music|cool vibes)$",
        Pattern.CASE_INSENSITIVE
    );

    private static final List<Rule> LANGUAGE_RULES = Arrays.asList(
        new Rule("hindi", "Hindi", "\\b(hindi|bollywood|arijit|atif|jubin|pritam|shreya|arman|darshan|vishal|anuv|dil|pyar|ishq|mohabbat|raat|tere|mera|sanam|tum|hum|kesariya|judaiyaan|aashiqui|kabir singh|prateek)\\b", "hindi"),
        new Rule("bangla", "Bangla", "\\b(bangla|bengali|tahsan|habib|arnob|artcell|warfaze|shironamhin|james|minar|bhalobasha|valobasha|mon|gaan|dhaka|kolkata|rabindra)\\b", "bangla"),
        new Rule("punjabi", "Punjabi", "\\b(punjabi|diljit|ap dhillon|karan aujla|sidhu|shubh|gurinder|talwiinder|bhangra)\\b", "punjabi"),
        new Rule("urdu", "Urdu", "\\b(urdu|pakistani|coke studio|rahat|nusrat|ali zafar|kaifi|ghazal|qawwali)\\b", "urdu"),
        new Rule("arabic", "Arabic", "\\b(arabic|nasheed|habibi|amr diab|nancy ajram)\\b", "arabic"),
        new Rule("korean", "K-Pop", "\\b(kpop|k-pop|korean|bts|blackpink|newjeans|jungkook|stray kids|twice)\\b", "korean"),
        new Rule("spanish", "Latin", "\\b(spanish|latin|reggaeton|bad bunny|karol g|feid|daddy yankee|despacito)\\b", "spanish")
    );

    private static final List<Rule> VIBE_RULES = Arrays.asList(
        new Rule("quran", "Quran Recitation", "\\b(quran|quraan|surah|tilawat|recitation|ayah|sheikh|mishary|alafasy|sudais|abdul basit|yasser al dosari)\\b", "peaceful quran recitation"),
        new Rule("lofi", "Lo-Fi Chill", "\\b(lofi|lo-fi|lo fi|chillhop|study beats|chill beats|relaxing beats)\\b", "lofi chill beats"),
        new Rule("slowed", "Slowed & Reverb", "\\b(slowed|reverb|slow \\+ reverb|aesthetic|late night|midnight)\\b", "slowed and reverb aesthetic songs"),
        new Rule("mashup", "Mashup & Remix", "\\b(mashup|nonstop|non-stop|non stop|remix|jukebox|dj mix|party mix)\\b", "romantic chill mashup songs"),
        new Rule("romantic", "Romantic", "\\b(love|romantic|heartbreak|sad|emotional|broken|soul|feelings|nostalgic)\\b", "romantic soulful chill songs"),
        new Rule("acoustic", "Acoustic", "\\b(acoustic|unplugged|guitar|piano|soft|mellow|coffeehouse|calm|peaceful)\\b", "acoustic mellow soft songs"),
        new Rule("indie", "Indie & Alt", "\\b(indie|folk|dream pop|alternative|coldplay|cigarettes after sex|arctic monkeys|radiohead|lana del rey|the 1975|tame impala|bon iver|keane)\\b", "indie alternative chill songs"),
        new Rule("electronic", "Electronic", "\\b(electronic|edm|synthwave|house|techno|ambient|chillout|night drive|daft punk|kygo|avicii|alan walker|marshmello|odesza)\\b", "melodic electronic chill music"),
        new Rule("hiphop", "Hip-Hop & R&B", "\\b(rap|hip hop|hip-hop|trap|r&b|rnb|drake|weeknd|travis scott|kendrick|eminem|sza|frank ocean|post malone|future)\\b", "chill hip hop r&b songs"),
        new Rule("rock", "Rock", "\\b(rock|metal|punk|grunge|linkin park|queen|nirvana|pink floyd|metallica|green day|imagine dragons)\\b", "classic alternative rock songs"),
        new Rule("workout", "Workout & Phonk", "\\b(workout|gym|phonk|bass boosted|hype|motivation|running|energy)\\b", "energetic workout hype music"),
        new Rule("pop", "Modern Pop", "\\b(pop|taylor swift|billie eilish|dua lipa|ed sheeran|bruno mars|shawn mendes|justin bieber|ariana|rihanna|olivia rodrigo|sabrina)\\b", "modern pop hit songs")
    );

    public LocalMusicServer(File filesDir, File cacheRoot, AssetProvider assetProvider, ColorExtractor colorExtractor) {
        this.dataDir = new File(filesDir, "data");
        this.downloadsDir = new File(filesDir, "downloads");
        this.cacheDir = new File(cacheRoot, "tracks");
        this.assetProvider = assetProvider;
        this.colorExtractor = colorExtractor;

        this.dataDir.mkdirs();
        this.downloadsDir.mkdirs();
        this.cacheDir.mkdirs();

        this.favoritesFile = new File(dataDir, "favorites.json");
        this.historyFile = new File(dataDir, "history.json");
        this.downloadsFile = new File(dataDir, "downloads.json");
        this.dislikedFile = new File(dataDir, "disliked.json");
        this.settingsFile = new File(dataDir, "settings.json");
        this.accountFile = new File(dataDir, "account.json");
        this.artistsFile = new File(dataDir, "artists.json");

        SecureRandom sr = new SecureRandom();
        byte[] tokBytes = new byte[6];
        sr.nextBytes(tokBytes);
        StringBuilder sb = new StringBuilder();
        for (byte b : tokBytes) sb.append(String.format(Locale.US, "%02x", b & 0xFF));
        this.remoteToken = sb.toString();
        this.remotePairCode = String.valueOf(100000 + sr.nextInt(900000));
    }

    public void setDeviceName(String name) {
        if (name != null && !name.trim().isEmpty()) {
            this.deviceName = name.trim();
        }
    }

    public int getPort() {
        return boundPort;
    }

    private static boolean isPortListening(int port) {
        if (port <= 0) return false;
        try (Socket probe = new Socket()) {
            probe.connect(new InetSocketAddress("127.0.0.1", port), 80);
            return true;
        } catch (Throwable e) {
            return false;
        }
    }

    public synchronized void start() throws IOException {
        if (running && serverSocket != null && !serverSocket.isClosed()) return;
        ServerSocket ss = null;
        int[] candidatePorts = new int[]{ PORT, 54723, 54725, 0 };
        String[] candidateHosts = new String[]{ "0.0.0.0", "127.0.0.1" };
        IOException lastErr = null;
        outer:
        for (String host : candidateHosts) {
            for (int p : candidatePorts) {
                if (p > 0 && isPortListening(p)) continue;
                try {
                    ServerSocket cand = new ServerSocket();
                    cand.setReuseAddress(true);
                    cand.bind(new InetSocketAddress(InetAddress.getByName(host), p), 64);
                    ss = cand;
                    break outer;
                } catch (IOException e) {
                    lastErr = e;
                }
            }
        }
        if (ss == null) {
            throw lastErr != null ? lastErr : new IOException("Failed to bind QELORA local engine port");
        }
        serverSocket = ss;
        boundPort = ss.getLocalPort();
        pool = Executors.newCachedThreadPool();
        running = true;

        final CountDownLatch readyLatch = new CountDownLatch(1);
        Thread acceptThread = new Thread(() -> {
            readyLatch.countDown();
            while (running) {
                try {
                    final Socket client = serverSocket.accept();
                    client.setSoTimeout(30000);
                    pool.execute(() -> handleClient(client));
                } catch (IOException e) {
                    if (running) {
                        try { Thread.sleep(100); } catch (InterruptedException ignored) {}
                    }
                }
            }
        }, "QELORA-HTTP-Accept");
        acceptThread.setDaemon(true);
        acceptThread.start();
        try { readyLatch.await(1500, TimeUnit.MILLISECONDS); } catch (InterruptedException ignored) {}

        startUdpDiscoveryResponder();
    }

    private void startUdpDiscoveryResponder() {
        Thread udpThread = new Thread(() -> {
            try {
                DatagramSocket ds = new DatagramSocket(null);
                ds.setReuseAddress(true);
                ds.bind(new InetSocketAddress(InetAddress.getByName("0.0.0.0"), DISCOVERY_PORT));
                ds.setBroadcast(true);
                discoverySocket = ds;
                byte[] buf = new byte[512];
                while (running && discoverySocket != null && !discoverySocket.isClosed()) {
                    try {
                        DatagramPacket pkt = new DatagramPacket(buf, buf.length);
                        discoverySocket.receive(pkt);
                        String msg = new String(pkt.getData(), 0, pkt.getLength(), StandardCharsets.UTF_8).trim();
                        if (msg.startsWith("QELORA_DISCOVER")) {
                            String ip = getLanIpAddress();
                            JSONObject reply = new JSONObject();
                            reply.put("app", "QELORA");
                            reply.put("deviceName", deviceName);
                            reply.put("platform", "android");
                            reply.put("ip", ip);
                            reply.put("port", boundPort);
                            reply.put("token", remoteToken);
                            reply.put("pairCode", remotePairCode);
                            reply.put("baseUrl", "http://" + ip + ":" + boundPort);
                            byte[] outBytes = reply.toString().getBytes(StandardCharsets.UTF_8);
                            DatagramPacket resp = new DatagramPacket(outBytes, outBytes.length, pkt.getAddress(), pkt.getPort());
                            discoverySocket.send(resp);
                        }
                    } catch (Throwable ignored) {}
                }
            } catch (Throwable ignored) {}
        }, "QELORA-UDP-Discovery");
        udpThread.setDaemon(true);
        udpThread.start();
    }

    public synchronized void stop() {
        running = false;
        if (discoverySocket != null) {
            try { discoverySocket.close(); } catch (Throwable ignored) {}
            discoverySocket = null;
        }
        if (serverSocket != null) {
            try { serverSocket.close(); } catch (IOException ignored) {}
            serverSocket = null;
        }
        remoteSseClients.clear();
        if (pool != null) {
            pool.shutdownNow();
            pool = null;
        }
    }

    public boolean isRunning() {
        return running;
    }

    // =========================================================================
    // HTTP Request Parser & Router
    // =========================================================================
    private void handleClient(Socket socket) {
        try (Socket s = socket) {
            InputStream rawIn = new BufferedInputStream(s.getInputStream(), 16384);
            OutputStream rawOut = new BufferedOutputStream(s.getOutputStream(), 32768);

            String requestLine = readLine(rawIn);
            if (requestLine == null || requestLine.isEmpty()) return;

            String[] parts = requestLine.split(" ");
            if (parts.length < 2) return;
            String method = parts[0].toUpperCase(Locale.US);
            String fullTarget = parts[1];

            Map<String, String> headers = new HashMap<>();
            String line;
            while ((line = readLine(rawIn)) != null && !line.isEmpty()) {
                int idx = line.indexOf(':');
                if (idx > 0) {
                    headers.put(line.substring(0, idx).trim().toLowerCase(Locale.US),
                                line.substring(idx + 1).trim());
                }
            }

            String bodyStr = "";
            String clHeader = headers.get("content-length");
            if (clHeader != null) {
                int contentLength = 0;
                try { contentLength = Integer.parseInt(clHeader); } catch (NumberFormatException ignored) {}
                if (contentLength > 0 && contentLength < 2 * 1024 * 1024) {
                    byte[] buf = new byte[contentLength];
                    int read = 0;
                    while (read < contentLength) {
                        int n = rawIn.read(buf, read, contentLength - read);
                        if (n < 0) break;
                        read += n;
                    }
                    bodyStr = new String(buf, 0, read, StandardCharsets.UTF_8);
                }
            }

            String pathname = fullTarget;
            String rawQuery = "";
            int qIdx = fullTarget.indexOf('?');
            if (qIdx >= 0) {
                pathname = fullTarget.substring(0, qIdx);
                rawQuery = fullTarget.substring(qIdx + 1);
            }
            Map<String, String> query = parseQuery(rawQuery);

            if ("OPTIONS".equals(method)) {
                sendText(rawOut, 204, "No Content", "text/plain", "");
                return;
            }

            route(method, pathname, query, headers, bodyStr, rawOut, s);
        } catch (Throwable ignored) {
        }
    }

    private void route(String method, String pathname, Map<String, String> query,
                       Map<String, String> headers, String bodyStr, OutputStream out, Socket clientSocket) throws Exception {
        // 1. Static UI Assets (including /remote standalone mobile controller)
        if ("/remote".equals(pathname) || "/remote/".equals(pathname)) {
            serveStaticAsset("/remote.html", out);
            return;
        }
        if (!pathname.startsWith("/api/") && !pathname.startsWith("/stream")) {
            serveStaticAsset(pathname, out);
            return;
        }

        // 2. Status
        if ("/api/status".equals(pathname)) {
            JSONObject obj = new JSONObject();
            obj.put("app", "QELORA");
            obj.put("status", "ok");
            obj.put("platform", "android");
            obj.put("deviceName", deviceName);
            obj.put("selfContained", true);
            obj.put("version", "2.5.0");
            sendJson(out, 200, obj.toString());
            return;
        }

        // 3. Search
        if ("/api/search".equals(pathname)) {
            String q = trim(query.get("q"));
            int limit = parseInt(query.get("limit"), 20);
            JSONObject res = new JSONObject();
            res.put("query", q);
            res.put("results", q.isEmpty() ? new JSONArray() : searchYouTube(q, limit, false));
            sendJson(out, 200, res.toString());
            return;
        }

        // 4. Personalized Home Recommendations
        if ("/api/recommendations".equals(pathname)) {
            handleRecommendations(query, out);
            return;
        }

        // 5. Vibe & Genre Matched Similar Songs Queue + Spotify-Like Smart Shuffle
        if ("/api/similar".equals(pathname)) {
            handleSimilar(query, out);
            return;
        }
        if ("/api/smart-shuffle".equals(pathname)) {
            handleSmartShuffle(query, out);
            return;
        }

        // 6. Artist Discography & Liked Songs
        if ("/api/artist".equals(pathname)) {
            handleArtist(query, out);
            return;
        }

        // 7. Optimal Playback URL Resolver
        if ("/api/play-url".equals(pathname)) {
            handlePlayUrl(query, out);
            return;
        }

        // 8. Audio Streamer & HTTP 206 Byte-Range Proxy (Offline + Direct AAC M4A)
        if ("/api/stream".equals(pathname) || "/stream".equals(pathname)) {
            handleStream(method, query, headers, out);
            return;
        }

        // 9. Favourites (GET / POST / DELETE)
        if ("/api/favorites".equals(pathname)) {
            handleFavorites(method, query, bodyStr, out);
            return;
        }

        // 10. History (GET / POST)
        if ("/api/history".equals(pathname)) {
            handleHistory(method, bodyStr, out);
            return;
        }

        // 11. Downloads (GET list / POST download / DELETE remove / GET status)
        if ("/api/downloads".equals(pathname)) {
            sendJson(out, 200, getDownloadedTracks().toString());
            return;
        }
        if ("/api/download/status".equals(pathname)) {
            String id = trim(query.get("id"));
            JSONObject obj = new JSONObject();
            obj.put("id", id);
            obj.put("isDownloaded", isTrackDownloaded(id));
            obj.put("isDownloading", activeDownloads.contains(id));
            sendJson(out, 200, obj.toString());
            return;
        }
        if ("/api/download".equals(pathname)) {
            handleDownload(method, query, bodyStr, out);
            return;
        }

        // 12. Disliked / Hidden Songs
        if ("/api/disliked".equals(pathname)) {
            handleDisliked(method, query, bodyStr, out);
            return;
        }

        // 13. Settings
        if ("/api/settings".equals(pathname)) {
            handleSettings(method, bodyStr, out);
            return;
        }

        // 14. Account & Taste Preferences (YouTube)
        if ("/api/account".equals(pathname)) {
            handleAccount(method, bodyStr, out);
            return;
        }
        if ("/api/account/preferences".equals(pathname) && "POST".equals(method)) {
            JSONObject prefs = safeJsonObj(bodyStr);
            JSONObject acc = readJsonObject(accountFile);
            JSONObject curPrefs = acc.optJSONObject("preferences");
            if (curPrefs == null) curPrefs = new JSONObject();
            JSONArray keys = prefs.names();
            if (keys != null) {
                for (int i = 0; i < keys.length(); i++) {
                    String k = keys.getString(i);
                    curPrefs.put(k, prefs.get(k));
                }
            }
            acc.put("preferences", curPrefs);
            writeJson(accountFile, acc.toString());
            JSONObject res = new JSONObject();
            res.put("success", true);
            res.put("preferences", curPrefs);
            sendJson(out, 200, res.toString());
            return;
        }

        // 15. Cache Info & Clear
        if ("/api/cache".equals(pathname)) {
            File[] files = cacheDir.listFiles();
            int count = 0;
            long bytes = 0;
            if (files != null) {
                for (File f : files) {
                    if (f.isFile()) { count++; bytes += f.length(); }
                }
            }
            JSONObject res = new JSONObject();
            res.put("filesCount", count);
            res.put("count", count);
            res.put("totalBytes", bytes);
            res.put("sizeMb", Math.round((bytes / (1024.0 * 1024.0)) * 10.0) / 10.0);
            sendJson(out, 200, res.toString());
            return;
        }
        if ("/api/clear-cache".equals(pathname)) {
            int removed = 0;
            File[] files = cacheDir.listFiles();
            if (files != null) {
                for (File f : files) {
                    if (f.isFile() && f.delete()) removed++;
                }
            }
            streamUrlCache.clear();
            searchCache.clear();
            JSONObject res = new JSONObject();
            res.put("success", true);
            res.put("removedCount", removed);
            sendJson(out, 200, res.toString());
            return;
        }

        // 16. Synced Lyrics (LRCLIB)
        if ("/api/lyrics".equals(pathname)) {
            handleLyrics(query, out);
            return;
        }

        // 17. Dominant Color & Thumbnail Proxy
        if ("/api/color".equals(pathname)) {
            handleColor(query, out);
            return;
        }
        if ("/api/thumbnail".equals(pathname)) {
            handleThumbnail(query, out);
            return;
        }

        // 18. Followed Artists Library & Shuffle
        if ("/api/artists".equals(pathname)) {
            handleFollowedArtists(method, query, bodyStr, out);
            return;
        }
        if ("/api/artists/shuffle".equals(pathname)) {
            handleFollowedArtistsShuffle(out);
            return;
        }

        // 19. Short Songs Vertical Video Feed (Single-Stream Native HLS + Infinite Curation)
        if ("/api/shorts".equals(pathname)) {
            handleShortsFeed(query, out);
            return;
        }
        if ("/api/short-hls".equals(pathname) || "/api/short-hls.m3u8".equals(pathname)) {
            handleShortHls(query, out);
            return;
        }
        if ("/api/preload".equals(pathname)) {
            String rawIds = trim(query.get("ids"));
            if (rawIds.isEmpty()) rawIds = trim(query.get("id"));
            String q = trim(query.get("quality"));
            if (q.isEmpty()) q = "low";
            if (!rawIds.isEmpty()) {
                preloadTracksAsync(Arrays.asList(rawIds.split(",")), q);
            }
            sendJson(out, 200, "{\"ok\":true}");
            return;
        }
        if ("/api/short-video".equals(pathname)) {
            handleShortMediaProxy(method, query, headers, true, out);
            return;
        }
        if ("/api/short-audio".equals(pathname)) {
            handleShortMediaProxy(method, query, headers, false, out);
            return;
        }

        // 20. QELORA Connect Remote Control (QR + LAN Wi-Fi Discovery + SSE)
        if ("/api/remote/info".equals(pathname)) {
            handleRemoteInfo(out);
            return;
        }
        if ("/api/remote/discover".equals(pathname)) {
            handleRemoteDiscover(out);
            return;
        }
        if ("/api/remote/state".equals(pathname)) {
            sendJson(out, 200, remotePlaybackState.toString());
            return;
        }
        if ("/api/remote/sync".equals(pathname) && "POST".equals(method)) {
            handleRemoteSync(bodyStr, out);
            return;
        }
        if ("/api/remote/command".equals(pathname) && "POST".equals(method)) {
            handleRemoteCommand(bodyStr, out);
            return;
        }
        if ("/api/remote/events".equals(pathname)) {
            handleRemoteEvents(clientSocket, out);
            return;
        }

        sendText(out, 404, "Not Found", "text/plain", "Not Found");
    }

    // =========================================================================
    // Static UI Asset Server (from Android APK assets/ui/)
    // =========================================================================
    private void serveStaticAsset(String pathname, OutputStream out) throws IOException {
        String rel = "/".equals(pathname) ? "index.html" : pathname.replaceFirst("^/+", "");
        if (rel.contains("..")) {
            sendText(out, 403, "Forbidden", "text/plain", "Forbidden");
            return;
        }
        if (assetProvider == null) {
            sendText(out, 404, "Not Found", "text/plain", "No UI assets");
            return;
        }
        try (InputStream is = assetProvider.open("ui/" + rel)) {
            byte[] data = readAllBytes(is);
            String mime = guessMime(rel);
            String header = "HTTP/1.1 200 OK\r\n" +
                "Content-Type: " + mime + "\r\n" +
                "Content-Length: " + data.length + "\r\n" +
                "Cache-Control: no-cache\r\n" +
                "Connection: close\r\n\r\n";
            out.write(header.getBytes(StandardCharsets.US_ASCII));
            out.write(data);
            out.flush();
        } catch (IOException e) {
            sendText(out, 404, "Not Found", "text/plain", "Asset not found: " + rel);
        }
    }

    // =========================================================================
    // Pure-HTTP YouTube InnerTube Search Engine
    // =========================================================================
    public JSONArray searchYouTube(String query, int limit, boolean bypassCache) {
        String cacheKey = query.toLowerCase(Locale.US).trim() + "_" + limit;
        if (!bypassCache) {
            CacheEntry<JSONArray> cached = searchCache.get(cacheKey);
            if (cached != null && System.currentTimeMillis() - cached.time < 15L * 60L * 1000L) {
                return cached.value;
            }
        }

        Set<String> dislikedIds = getIdSet(readJsonArray(dislikedFile));
        JSONArray results = new JSONArray();
        try {
            JSONObject payload = new JSONObject();
            JSONObject ctx = new JSONObject();
            JSONObject client = new JSONObject();
            client.put("clientName", "WEB");
            client.put("clientVersion", "2.20250501.00.00");
            client.put("hl", "en");
            client.put("gl", "US");
            ctx.put("client", client);
            payload.put("context", ctx);
            payload.put("query", query);

            String response = httpPostJson("https://www.youtube.com/youtubei/v1/search?prettyPrint=false",
                payload.toString(), WEB_UA, null);
            if (response != null && !response.isEmpty()) {
                JSONObject root = new JSONObject(response);
                Set<String> seen = new HashSet<>();
                walkSearchNodes(root, results, seen, dislikedIds, limit);
            }
        } catch (Exception ignored) {}

        if (results.length() > 0) {
            searchCache.put(cacheKey, new CacheEntry<>(results));
        }
        return results;
    }

    private void walkSearchNodes(Object node, JSONArray out, Set<String> seen, Set<String> dislikedIds, int limit) {
        if (node == null || out.length() >= limit) return;
        if (node instanceof JSONObject) {
            JSONObject obj = (JSONObject) node;
            if (obj.has("videoRenderer")) {
                JSONObject vr = obj.optJSONObject("videoRenderer");
                if (vr != null) {
                    String id = vr.optString("videoId", "");
                    if (!id.isEmpty() && !seen.contains(id) && !dislikedIds.contains(id)) {
                        String rawTitle = extractRunsText(vr.optJSONObject("title"));
                        String uploader = extractRunsText(vr.optJSONObject("ownerText"));
                        if (uploader.isEmpty()) uploader = extractRunsText(vr.optJSONObject("longBylineText"));
                        String durText = extractRunsText(vr.optJSONObject("lengthText"));
                        int duration = parseDurationSec(durText);
                        if (!rawTitle.isEmpty() && duration > 25) {
                            seen.add(id);
                            out.put(buildTrackJson(id, rawTitle, uploader, duration));
                        }
                    }
                }
                return;
            }
            JSONArray names = obj.names();
            if (names != null) {
                for (int i = 0; i < names.length() && out.length() < limit; i++) {
                    walkSearchNodes(obj.opt(names.optString(i)), out, seen, dislikedIds, limit);
                }
            }
        } else if (node instanceof JSONArray) {
            JSONArray arr = (JSONArray) node;
            for (int i = 0; i < arr.length() && out.length() < limit; i++) {
                walkSearchNodes(arr.opt(i), out, seen, dislikedIds, limit);
            }
        }
    }

    private JSONObject buildTrackJson(String id, String rawTitle, String uploader, int duration) {
        String[] cleaned = cleanTrackInfo(rawTitle, uploader);
        JSONObject track = new JSONObject();
        try {
            track.put("id", id);
            track.put("title", cleaned[0]);
            track.put("rawTitle", rawTitle);
            track.put("artist", cleaned[1]);
            track.put("duration", duration);
            track.put("durationStr", formatDuration(duration));
            track.put("thumbnail", "https://i.ytimg.com/vi/" + id + "/hqdefault.jpg");
            track.put("url", "https://www.youtube.com/watch?v=" + id);
        } catch (Exception ignored) {}
        return track;
    }

    private synchronized String getVisitorId(boolean forceRefresh) {
        if (!forceRefresh && !cachedVisitorId.isEmpty() && System.currentTimeMillis() - cachedVisitorTime < 2L * 60L * 60L * 1000L) {
            return cachedVisitorId;
        }
        try {
            byte[] data = httpGetBytes("https://www.youtube.com/sw.js_data", VISIONOS_UA, 6000);
            if (data != null && data.length > 0) {
                String text = new String(data, StandardCharsets.UTF_8);
                java.util.regex.Matcher m = Pattern.compile("\"(Cg[A-Za-z0-9_%-]{20,})\"").matcher(text);
                if (m.find()) {
                    cachedVisitorId = m.group(1);
                    cachedVisitorTime = System.currentTimeMillis();
                    return cachedVisitorId;
                }
            }
        } catch (Exception ignored) {}
        return cachedVisitorId;
    }

    // =========================================================================
    // Pure-HTTP YouTube InnerTube Direct Audio Stream Extractor (Zero yt-dlp!)
    // =========================================================================
    public StreamInfo resolveDirectStream(String videoId, String quality, boolean bypassCache) {
        boolean wantLow = "low".equalsIgnoreCase(quality) || "64k".equalsIgnoreCase(quality) || "fast".equalsIgnoreCase(quality);
        String qKey = wantLow ? "low" : "high";
        String cacheKey = videoId + "_" + qKey;

        if (!bypassCache) {
            CacheEntry<StreamInfo> cached = streamUrlCache.get(cacheKey);
            if (cached != null && System.currentTimeMillis() - cached.time < 90L * 60L * 1000L) {
                return cached.value;
            }
        }

        // Primary client: VISIONOS 1.02 with fresh visitorData — unrestricted full-file HTTP 206 Range seeking & fast offline downloads!
        StreamInfo info = fetchInnerTubePlayerStream(videoId, wantLow, "VISIONOS", bypassCache);
        if (info == null) {
            info = fetchInnerTubePlayerStream(videoId, wantLow, "VISIONOS", true);
        }
        if (info == null) {
            info = fetchInnerTubePlayerStream(videoId, wantLow, "IOS", false);
        }
        if (info != null) {
            streamUrlCache.put(cacheKey, new CacheEntry<>(info));
        }
        return info;
    }

    private StreamInfo fetchInnerTubePlayerStream(String videoId, boolean wantLow, String clientMode, boolean refreshVisitor) {
        try {
            JSONObject payload = new JSONObject();
            payload.put("videoId", videoId);
            payload.put("contentCheckOk", true);
            payload.put("racyCheckOk", true);

            JSONObject ctx = new JSONObject();
            JSONObject client = new JSONObject();
            Map<String, String> extraHeaders = new HashMap<>();
            String ua;

            if ("VISIONOS".equals(clientMode)) {
                String visitorId = getVisitorId(refreshVisitor);
                client.put("clientName", "VISIONOS");
                client.put("clientVersion", "1.02");
                client.put("deviceMake", "Apple");
                client.put("deviceModel", "RealityDevice17,1");
                client.put("userAgent", VISIONOS_UA);
                client.put("osName", "visionOS");
                client.put("osVersion", "26.5.23O471");
                client.put("hl", "en");
                client.put("timeZone", "UTC");
                client.put("utcOffsetMinutes", 0);
                if (!visitorId.isEmpty()) client.put("visitorData", visitorId);
                ua = VISIONOS_UA;
                extraHeaders.put("X-Youtube-Client-Name", "101");
                extraHeaders.put("X-Youtube-Client-Version", "1.02");
                extraHeaders.put("Origin", "https://www.youtube.com");
                if (!visitorId.isEmpty()) extraHeaders.put("X-Goog-Visitor-Id", visitorId);
            } else {
                client.put("clientName", "IOS");
                client.put("clientVersion", "20.10.4");
                client.put("deviceMake", "Apple");
                client.put("deviceModel", "iPhone16,2");
                client.put("osName", "iPhone");
                client.put("osVersion", "18.3.2.22D82");
                client.put("hl", "en");
                client.put("gl", "US");
                ua = IOS_UA;
                extraHeaders.put("X-YouTube-Client-Name", "5");
                extraHeaders.put("X-YouTube-Client-Version", "20.10.4");
            }
            ctx.put("client", client);
            payload.put("context", ctx);

            String resp = httpPostJson("https://www.youtube.com/youtubei/v1/player?prettyPrint=false",
                payload.toString(), ua, extraHeaders);
            if (resp == null || resp.isEmpty()) return null;

            JSONObject root = new JSONObject(resp);
            JSONObject sd = root.optJSONObject("streamingData");
            if (sd == null) return null;

            JSONArray adaptive = sd.optJSONArray("adaptiveFormats");
            JSONArray formats = sd.optJSONArray("formats");

            List<JSONObject> audioMp4 = new ArrayList<>();
            List<JSONObject> audioAny = new ArrayList<>();

            if (adaptive != null) {
                for (int i = 0; i < adaptive.length(); i++) {
                    JSONObject f = adaptive.optJSONObject(i);
                    if (f == null) continue;
                    String url = f.optString("url", "");
                    String mime = f.optString("mimeType", "");
                    if (url.isEmpty() || !mime.startsWith("audio/")) continue;
                    if (mime.startsWith("audio/mp4")) audioMp4.add(f);
                    audioAny.add(f);
                }
            }

            // Pick optimal hardware-decodable AAC MP4 format (itag 139 for Fast Start, 140 for High)
            List<JSONObject> pool = !audioMp4.isEmpty() ? audioMp4 : audioAny;
            JSONObject chosen = null;

            if (!pool.isEmpty()) {
                int preferredItag = wantLow ? 139 : 140;
                for (JSONObject f : pool) {
                    if (f.optInt("itag", -1) == preferredItag) {
                        chosen = f;
                        break;
                    }
                }
                if (chosen == null) {
                    pool.sort((a, b) -> Integer.compare(a.optInt("bitrate", 0), b.optInt("bitrate", 0)));
                    chosen = wantLow ? pool.get(0) : pool.get(pool.size() - 1);
                }
            } else if (formats != null && formats.length() > 0) {
                for (int i = 0; i < formats.length(); i++) {
                    JSONObject f = formats.optJSONObject(i);
                    if (f != null && !f.optString("url", "").isEmpty()) {
                        chosen = f;
                        break;
                    }
                }
            }

            if (chosen == null) return null;
            String url = chosen.optString("url", "");
            String mimeRaw = chosen.optString("mimeType", "audio/mp4");
            String mime = mimeRaw.contains(";") ? mimeRaw.substring(0, mimeRaw.indexOf(';')).trim() : mimeRaw;
            long contentLen = 0;
            try { contentLen = Long.parseLong(chosen.optString("contentLength", "0")); } catch (NumberFormatException ignored) {}
            return new StreamInfo(url, mime, ua, contentLen, chosen.optInt("bitrate", 0));
        } catch (Exception e) {
            return null;
        }
    }

    // =========================================================================
    // Playback Resolver & HTTP 206 Byte-Range Audio Streamer
    // =========================================================================
    private void handlePlayUrl(Map<String, String> query, OutputStream out) throws Exception {
        String id = trim(query.get("id"));
        String quality = trim(query.get("quality"));
        if (quality.isEmpty()) quality = "low";
        if (id.isEmpty()) {
            sendJson(out, 400, "{\"error\":\"Missing id\"}");
            return;
        }

        JSONObject res = new JSONObject();
        res.put("id", id);
        res.put("quality", quality);
        res.put("mode", "file");

        File dlFile = getDownloadFile(id);
        if (dlFile.exists() && dlFile.length() > 10000) {
            res.put("source", "offline-download");
            res.put("url", "/api/stream?id=" + URLEncoder.encode(id, "UTF-8") + "&source=download");
            sendJson(out, 200, res.toString());
            return;
        }

        File cacheFile = new File(cacheDir, id + ".m4a");
        if (cacheFile.exists() && cacheFile.length() > 10000) {
            res.put("source", "disk-cache");
            res.put("url", "/api/stream?id=" + URLEncoder.encode(id, "UTF-8") + "&source=cache");
            sendJson(out, 200, res.toString());
            return;
        }

        // Pre-warm direct URL resolution immediately so /api/stream responds in <50ms!
        final String fId = id;
        final String fQuality = quality;
        if (pool != null) {
            pool.execute(() -> resolveDirectStream(fId, fQuality, false));
        }

        res.put("source", "direct-stream");
        res.put("url", "/api/stream?id=" + URLEncoder.encode(id, "UTF-8") + "&quality=" + URLEncoder.encode(quality, "UTF-8"));
        sendJson(out, 200, res.toString());
    }

    private void handleStream(String method, Map<String, String> query, Map<String, String> headers, OutputStream out) throws Exception {
        String id = trim(query.get("id"));
        String quality = trim(query.get("quality"));
        if (quality.isEmpty()) quality = "low";
        String source = trim(query.get("source"));
        if (id.isEmpty()) {
            sendText(out, 400, "Bad Request", "text/plain", "Missing id");
            return;
        }

        // 1. Offline Downloaded File
        File dlFile = getDownloadFile(id);
        if ("download".equals(source) || (source.isEmpty() && dlFile.exists() && dlFile.length() > 10000)) {
            if (dlFile.exists() && dlFile.length() > 10000) {
                serveFileWithRange(method, headers, dlFile, "audio/mp4", out);
                return;
            }
        }

        // 2. Local Cached File
        File cacheFile = new File(cacheDir, id + ".m4a");
        if ("cache".equals(source) || (source.isEmpty() && cacheFile.exists() && cacheFile.length() > 10000)) {
            if (cacheFile.exists() && cacheFile.length() > 10000) {
                serveFileWithRange(method, headers, cacheFile, "audio/mp4", out);
                return;
            }
        }

        // 3. Direct YouTube Audio Stream with Unthrottled 512KB Bounded HTTP 206 Proxying
        //    Bounding open-ended "bytes=START-" ranges to 512KB chunks avoids YouTube's single-stream throttle
        //    so startup and mid-song seeking buffer at full speed (~100-250ms per chunk!).
        String rangeHeader = headers.get("range");
        for (int attempt = 0; attempt < 2; attempt++) {
            StreamInfo info = resolveDirectStream(id, quality, attempt > 0);
            if (info == null) break;

            String effectiveRange = rangeHeader;
            if (!"HEAD".equals(method) && info.contentLength > 0) {
                final long maxChunk = 524288L; // 512 KB unthrottled burst chunk (~30-80s of audio!)
                if (effectiveRange != null && effectiveRange.startsWith("bytes=")) {
                    String spec = effectiveRange.substring(6).trim();
                    int dash = spec.indexOf('-');
                    if (dash > 0) {
                        String p0 = spec.substring(0, dash).trim();
                        String p1 = spec.substring(dash + 1).trim();
                        try {
                            long start = Long.parseLong(p0);
                            if (p1.isEmpty()) {
                                long end = Math.min(info.contentLength - 1, start + maxChunk - 1);
                                effectiveRange = "bytes=" + start + "-" + end;
                            } else {
                                long reqEnd = Long.parseLong(p1);
                                if (reqEnd - start + 1 > maxChunk * 2) {
                                    long end = Math.min(info.contentLength - 1, start + maxChunk - 1);
                                    effectiveRange = "bytes=" + start + "-" + end;
                                }
                            }
                        } catch (NumberFormatException ignored) {}
                    }
                } else {
                    long end = Math.min(info.contentLength - 1, maxChunk - 1);
                    effectiveRange = "bytes=0-" + end;
                }
            }

            HttpURLConnection conn = null;
            try {
                conn = (HttpURLConnection) new URL(info.url).openConnection();
                conn.setRequestMethod("HEAD".equals(method) ? "HEAD" : "GET");
                conn.setConnectTimeout(12000);
                conn.setReadTimeout(25000);
                conn.setInstanceFollowRedirects(true);
                conn.setRequestProperty("User-Agent", info.userAgent);
                conn.setRequestProperty("Accept", "*/*");
                if (effectiveRange != null && !effectiveRange.isEmpty()) {
                    conn.setRequestProperty("Range", effectiveRange);
                }

                int code = conn.getResponseCode();
                if ((code == 403 || code == 410) && attempt == 0) {
                    conn.disconnect();
                    continue; // Refresh expired YouTube signature URL once
                }
                if (code < 200 || code >= 300) {
                    conn.disconnect();
                    sendText(out, 502, "Bad Gateway", "text/plain", "Upstream audio status " + code);
                    return;
                }

                String contentType = conn.getContentType();
                if (contentType == null || contentType.isEmpty()) contentType = info.mimeType;
                String contentLength = conn.getHeaderField("Content-Length");
                String contentRange = conn.getHeaderField("Content-Range");

                String statusText = (code == 206) ? "Partial Content" : "OK";
                StringBuilder sb = new StringBuilder();
                sb.append("HTTP/1.1 ").append(code).append(' ').append(statusText).append("\r\n");
                sb.append("Content-Type: ").append(contentType).append("\r\n");
                sb.append("Accept-Ranges: bytes\r\n");
                sb.append("Access-Control-Allow-Origin: *\r\n");
                sb.append("Cache-Control: no-store\r\n");
                if (contentRange != null && !contentRange.isEmpty()) {
                    sb.append("Content-Range: ").append(contentRange).append("\r\n");
                }
                if (contentLength != null && !contentLength.isEmpty()) {
                    sb.append("Content-Length: ").append(contentLength).append("\r\n");
                }
                sb.append("Connection: close\r\n\r\n");
                out.write(sb.toString().getBytes(StandardCharsets.US_ASCII));
                out.flush();

                if (!"HEAD".equals(method)) {
                    try (InputStream up = conn.getInputStream()) {
                        byte[] buf = new byte[16384];
                        int n;
                        while ((n = up.read(buf)) != -1) {
                            out.write(buf, 0, n);
                        }
                        out.flush();
                    }
                }
                return;
            } catch (IOException e) {
                return; // Client disconnected during scrub or track skip
            } finally {
                if (conn != null) conn.disconnect();
            }
        }
        sendText(out, 502, "Bad Gateway", "text/plain", "Unable to resolve audio stream");
    }

    private void serveFileWithRange(String method, Map<String, String> headers, File file, String contentType, OutputStream out) throws IOException {
        long total = file.length();
        String range = headers.get("range");
        long start = 0;
        long end = total - 1;
        boolean partial = false;

        if (range != null && range.startsWith("bytes=")) {
            String spec = range.substring(6).trim();
            int dash = spec.indexOf('-');
            if (dash >= 0) {
                String p0 = spec.substring(0, dash).trim();
                String p1 = spec.substring(dash + 1).trim();
                try {
                    if (p0.isEmpty() && !p1.isEmpty()) {
                        long suffix = Long.parseLong(p1);
                        start = Math.max(0, total - suffix);
                        end = total - 1;
                    } else {
                        start = Long.parseLong(p0);
                        end = p1.isEmpty() ? total - 1 : Math.min(Long.parseLong(p1), total - 1);
                    }
                    partial = true;
                } catch (NumberFormatException ignored) {}
            }
        }

        if (start < 0 || start >= total || start > end) {
            String resp = "HTTP/1.1 416 Range Not Satisfiable\r\nContent-Range: bytes */" + total + "\r\nConnection: close\r\n\r\n";
            out.write(resp.getBytes(StandardCharsets.US_ASCII));
            out.flush();
            return;
        }

        long len = (end - start) + 1;
        StringBuilder sb = new StringBuilder();
        sb.append(partial ? "HTTP/1.1 206 Partial Content\r\n" : "HTTP/1.1 200 OK\r\n");
        sb.append("Content-Type: ").append(contentType).append("\r\n");
        sb.append("Accept-Ranges: bytes\r\n");
        sb.append("Content-Length: ").append(len).append("\r\n");
        if (partial) {
            sb.append("Content-Range: bytes ").append(start).append('-').append(end).append('/').append(total).append("\r\n");
        }
        sb.append("Connection: close\r\n\r\n");
        out.write(sb.toString().getBytes(StandardCharsets.US_ASCII));
        out.flush();

        if ("HEAD".equals(method)) return;

        try (RandomAccessFile raf = new RandomAccessFile(file, "r")) {
            raf.seek(start);
            byte[] buf = new byte[16384];
            long remaining = len;
            while (remaining > 0) {
                int n = raf.read(buf, 0, (int) Math.min(buf.length, remaining));
                if (n < 0) break;
                out.write(buf, 0, n);
                remaining -= n;
            }
            out.flush();
        }
    }

    // =========================================================================
    // Personalized Recommendations, Vibe Radio Queue & Artist Discography
    // =========================================================================
    private void handleRecommendations(Map<String, String> query, OutputStream out) throws Exception {
        String mood = trim(query.get("mood"));
        if (mood.isEmpty()) mood = "made_for_you";
        boolean bypass = "1".equals(query.get("refresh")) || "true".equalsIgnoreCase(query.get("refresh"));
        boolean isPersonal = "all".equals(mood) || "made_for_you".equals(mood);

        JSONArray history = readJsonArray(historyFile);
        JSONArray favorites = readJsonArray(favoritesFile);
        JSONArray downloads = getDownloadedTracks();
        JSONArray followedArtists = readJsonArray(artistsFile);
        JSONObject account = readJsonObject(accountFile);
        Set<String> dislikedIds = getIdSet(readJsonArray(dislikedFile));

        List<String> queries = new ArrayList<>();
        String title = "Made for You";
        String subtitle = "Fresh daily picks tailored to your listening";
        String topVibeLabel = "For You";

        if (isPersonal) {
            String[] planMeta = buildPersonalizedQueries(history, favorites, downloads, followedArtists, account, queries);
            subtitle = planMeta[0];
            topVibeLabel = planMeta[1];
        } else {
            switch (mood) {
                case "trending":
                    title = "Trending Songs";
                    subtitle = "Hottest songs trending worldwide right now";
                    topVibeLabel = "Trending";
                    queries.addAll(Arrays.asList("trending hit songs 2026 official audio", "top viral pop songs official audio", "most popular songs 2026 audio"));
                    break;
                case "lofi_hindi":
                    title = "Lofi Hindi";
                    subtitle = "Aesthetic Hindi lo-fi beats and mellow acoustic";
                    topVibeLabel = "Hindi Lo-Fi";
                    queries.addAll(Arrays.asList("hindi slowed reverb song lyrics", "arijit singh slowed reverb lofi song", "bollywood aesthetic lofi song"));
                    break;
                case "lofi_bangla":
                    title = "Lofi Bangla";
                    subtitle = "Soothing Bangla lo-fi melodies and acoustic";
                    topVibeLabel = "Bangla Lo-Fi";
                    queries.addAll(Arrays.asList("bangla slowed reverb song", "bengali acoustic romantic song official", "bangla aesthetic chill song"));
                    break;
                case "lofi_english":
                    title = "Lofi English";
                    subtitle = "English lo-fi, mellow indie and late night chill";
                    topVibeLabel = "English Lo-Fi";
                    queries.addAll(Arrays.asList("english slowed reverb aesthetic song", "chill indie pop english song official audio", "soft late night english song lyrics"));
                    break;
                case "quran":
                    title = "Quran Recitation";
                    subtitle = "Heart-touching and peaceful Quran recitations";
                    topVibeLabel = "Quran Recitation";
                    queries.addAll(Arrays.asList("surah ar rahman mishary rashid alafasy", "emotional quran recitation short surah peaceful", "surah mulk beautiful recitation"));
                    break;
                default:
                    queries.addAll(Arrays.asList("indie chill acoustic songs", "melodic lo-fi chill beats"));
            }
        }

        List<JSONArray> sets = new ArrayList<>();
        int maxQ = Math.min(3, queries.size());
        if (pool != null && maxQ > 1) {
            List<java.util.concurrent.Future<JSONArray>> futures = new ArrayList<>();
            for (int i = 0; i < maxQ; i++) {
                final String qStr = queries.get(i);
                futures.add(pool.submit(() -> searchYouTube(qStr, 10, bypass)));
            }
            for (java.util.concurrent.Future<JSONArray> f : futures) {
                try { sets.add(f.get(10, java.util.concurrent.TimeUnit.SECONDS)); }
                catch (Exception ignored) { sets.add(new JSONArray()); }
            }
        } else {
            for (int i = 0; i < maxQ; i++) {
                sets.add(searchYouTube(queries.get(i), 10, bypass));
            }
        }

        Set<String> seenIds = new HashSet<>();
        Set<String> recentTop = new HashSet<>();
        for (int i = 0; i < Math.min(3, history.length()); i++) {
            JSONObject h = history.optJSONObject(i);
            if (h != null) recentTop.add(h.optString("id", ""));
        }

        List<JSONObject> freshPool = new ArrayList<>();
        List<JSONObject> recentPool = new ArrayList<>();
        List<JSONObject> longFallback = new ArrayList<>();
        List<String> seenTitles = new ArrayList<>();

        int maxLen = 0;
        for (JSONArray set : sets) maxLen = Math.max(maxLen, set.length());
        for (int i = 0; i < maxLen; i++) {
            for (JSONArray set : sets) {
                if (i >= set.length()) continue;
                JSONObject t = set.optJSONObject(i);
                if (t == null) continue;
                String id = t.optString("id", "");
                int dur = t.optInt("duration", 0);
                String tTitle = t.optString("title", "");
                if (id.isEmpty() || seenIds.contains(id) || dislikedIds.contains(id)) continue;
                if (tTitle.toLowerCase(Locale.US).contains("24/7")) continue;
                if (hasSameSongTitle(seenTitles, tTitle)) continue;
                seenIds.add(id);
                seenTitles.add(tTitle);
                if (dur > 1500) {
                    longFallback.add(t);
                    continue;
                }
                if (recentTop.contains(id)) recentPool.add(t);
                else freshPool.add(t);
            }
        }

        if (isPersonal) {
            final Set<String> followedNames = new HashSet<>();
            for (int i = 0; i < followedArtists.length(); i++) {
                JSONObject fa = followedArtists.optJSONObject(i);
                if (fa != null) {
                    String fn = cleanArtistName(fa.optString("name", "")).toLowerCase(Locale.US);
                    if (fn.length() >= 2) followedNames.add(fn);
                }
            }
            Collections.shuffle(freshPool);
            freshPool.sort((a, b) -> Integer.compare(
                tastePriorityScore(b, followedNames),
                tastePriorityScore(a, followedNames)
            ));
        } else {
            Collections.shuffle(freshPool);
        }
        Collections.shuffle(recentPool);
        List<JSONObject> ordered = new ArrayList<>();
        ordered.addAll(freshPool);
        ordered.addAll(recentPool);
        if (ordered.size() < 14) {
            ordered.addAll(longFallback);
        }

        JSONArray trackArr = new JSONArray();
        for (int i = 0; i < Math.min(18, ordered.size()); i++) trackArr.put(ordered.get(i));

        JSONArray sections = new JSONArray();
        if (trackArr.length() > 0) {
            JSONObject sec = new JSONObject();
            sec.put("title", title);
            sec.put("subtitle", subtitle);
            sec.put("tracks", trackArr);
            sections.put(sec);
        }

        JSONObject resp = new JSONObject();
        resp.put("mood", mood);
        resp.put("title", title);
        resp.put("subtitle", subtitle);
        resp.put("topVibeLabel", topVibeLabel);
        resp.put("sections", sections);
        sendJson(out, 200, resp.toString());
    }

    private static final Pattern TASTE_BOOST_RE = Pattern.compile(
        "\\b(lyrics?|lyric\\s*mix|lo-?fi|slowed|reverb|mashup|aesthetic|acoustic|unplugged)\\b",
        Pattern.CASE_INSENSITIVE
    );

    private static int tastePriorityScore(JSONObject track, Set<String> followedLower) {
        if (track == null) return 0;
        int score = 0;
        String t = track.optString("title", "");
        String a = track.optString("artist", "");
        String text = t + " " + a;
        if (TASTE_BOOST_RE.matcher(text).find()) score += 5;
        String lowerA = a.toLowerCase(Locale.US);
        String lowerT = t.toLowerCase(Locale.US);
        for (String fn : followedLower) {
            if (lowerA.contains(fn) || lowerT.contains(fn)) {
                score += 7;
                break;
            }
        }
        return score;
    }

    private String[] buildPersonalizedQueries(JSONArray history, JSONArray favorites, JSONArray downloads,
                                              JSONArray followedArtists, JSONObject account, List<String> outQueries) {
        Map<String, Integer> langScores = new HashMap<>();
        Map<String, Integer> vibeScores = new HashMap<>();
        Map<String, Integer> artistScores = new HashMap<>();

        scoreTrackArray(history, 18, 4, langScores, vibeScores, artistScores);
        scoreTrackArray(favorites, 18, 4, langScores, vibeScores, artistScores);
        scoreTrackArray(downloads, 12, 2, langScores, vibeScores, artistScores);

        List<String> followedNames = new ArrayList<>();
        if (followedArtists != null) {
            for (int i = 0; i < followedArtists.length(); i++) {
                JSONObject fa = followedArtists.optJSONObject(i);
                if (fa != null) {
                    String fn = trim(fa.optString("name", "")).replaceAll("(?i)\\s*-\\s*Topic$", "").trim();
                    if (!fn.isEmpty()) {
                        followedNames.add(fn);
                        artistScores.put(fn, artistScores.getOrDefault(fn, 0) + 12);
                    }
                }
            }
        }

        JSONObject prefs = account.optJSONObject("preferences");
        if (prefs != null) {
            JSONArray favArtists = prefs.optJSONArray("favoriteArtists");
            if (favArtists != null) {
                for (int i = 0; i < favArtists.length(); i++) {
                    String a = trim(favArtists.optString(i, ""));
                    if (!a.isEmpty()) artistScores.put(a, artistScores.getOrDefault(a, 0) + 8);
                }
            }
        }

        Rule topLang = pickTopRule(langScores, LANGUAGE_RULES);
        Rule topVibe = pickTopRule(vibeScores, VIBE_RULES);
        String topArtist = pickTopKey(artistScores);

        List<String> candidates = new ArrayList<>();
        List<String> labelBits = new ArrayList<>();
        Random rng = new Random();

        // 1. Followed Artist + Lyrics / Lo-Fi priority
        if (!followedNames.isEmpty()) {
            String pickedFollowed = followedNames.get(rng.nextInt(followedNames.size()));
            String[] fTemplates = {
                pickedFollowed + " lyrics song official audio",
                pickedFollowed + " lofi slowed reverb song",
                pickedFollowed + " best songs lyric mix"
            };
            candidates.add(fTemplates[rng.nextInt(fTemplates.length)]);
            labelBits.add(pickedFollowed);
        }

        // 2. User Taste: Lyrics, Lyric Mix, Lo-Fi & Detected Language/Vibe
        if (topVibe != null && "quran".equals(topVibe.key)) {
            candidates.add("beautiful peaceful quran recitation");
            candidates.add("emotional quran tilawat relaxing");
            labelBits.add("Quran Recitation");
        } else {
            if (topLang != null && topVibe != null) {
                List<String> combos = Arrays.asList(
                    topLang.key + " " + topVibe.queryWords + " lyrics",
                    topLang.key + " lofi slowed reverb lyric mix song",
                    "best " + topLang.key + " " + topVibe.label.toLowerCase(Locale.US) + " songs lyrics"
                );
                Collections.shuffle(combos, rng);
                candidates.add(combos.get(0));
                candidates.add(combos.get(1));
                if (labelBits.size() < 2) labelBits.add(topLang.label + " " + topVibe.label);
            } else if (topVibe != null) {
                candidates.add(topVibe.queryWords + " lyrics lofi mix");
                candidates.add("best " + topVibe.label.toLowerCase(Locale.US) + " chill lyrics songs");
                if (labelBits.size() < 2) labelBits.add(topVibe.label);
            } else if (topLang != null) {
                candidates.add(topLang.key + " lofi slowed reverb song lyrics");
                candidates.add("best " + topLang.key + " lyric mix acoustic songs");
                if (labelBits.size() < 2) labelBits.add(topLang.label);
            } else {
                candidates.add("chill lofi slowed reverb songs lyrics");
                candidates.add("aesthetic lyric mix songs official audio");
            }
        }

        if (topArtist != null && !topArtist.isEmpty() && !followedNames.contains(topArtist)) {
            String[] templates = {
                topArtist + " lyrics song official audio",
                topArtist + " lofi slowed reverb mix",
                "songs like " + topArtist + " lyrics"
            };
            candidates.add(templates[rng.nextInt(templates.length)]);
            if (labelBits.size() < 2) labelBits.add(topArtist);
        }

        if (candidates.size() < 3) {
            List<String> defaults = new ArrayList<>(Arrays.asList(
                "chill lofi slowed reverb songs lyrics",
                "hindi aesthetic lofi lyric mix song",
                "english indie acoustic lyrics song official",
                "late night lofi lyric mix songs",
                "romantic acoustic lyrics song audio"
            ));
            Collections.shuffle(defaults, rng);
            candidates.addAll(defaults.subList(0, 3));
        }

        Set<String> dedup = new HashSet<>();
        for (String q : candidates) {
            if (dedup.add(q.trim()) && outQueries.size() < 3) outQueries.add(q.trim());
        }

        String topVibeLabel = labelBits.isEmpty() ? "Lyrics & Lo-Fi" : labelBits.get(0);
        String subtitle = labelBits.isEmpty()
            ? "Prioritizing lyrics, lyric mixes & lo-fi for you"
            : "Tailored with " + String.join(" & ", labelBits.subList(0, Math.min(2, labelBits.size()))) + " · Lyrics & Lo-Fi";
        return new String[]{ subtitle, topVibeLabel };
    }

    private void handleSimilar(Map<String, String> query, OutputStream out) throws Exception {
        String seedId = trim(query.get("id"));
        String seedTitle = trim(query.get("title"));
        String seedArtist = trim(query.get("artist"));
        String seedSearch = trim(query.get("query"));
        int limit = Math.min(25, parseInt(query.get("limit"), 15));

        String combined = seedTitle + " " + seedArtist + " " + seedSearch;
        Rule lang = findFirstMatch(combined, LANGUAGE_RULES);
        Rule vibe = findFirstMatch(combined, VIBE_RULES);
        String cleanArtist = cleanArtistName(seedArtist);

        JSONArray followedArtists = readJsonArray(artistsFile);
        Set<String> followedLower = new HashSet<>();
        for (int i = 0; i < followedArtists.length(); i++) {
            JSONObject fa = followedArtists.optJSONObject(i);
            if (fa != null) {
                String fn = cleanArtistName(fa.optString("name", "")).toLowerCase(Locale.US);
                if (fn.length() >= 2) followedLower.add(fn);
            }
        }

        List<String> queries = new ArrayList<>();
        String vibeLabel = "Similar Vibes";
        if (vibe != null && "quran".equals(vibe.key)) {
            vibeLabel = "Quran Recitation";
            queries.add(cleanArtist.isEmpty() ? "peaceful emotional quran recitation" : cleanArtist + " quran recitation");
            queries.add("beautiful relaxing surah tilawat quran");
        } else if (lang != null && vibe != null) {
            vibeLabel = lang.label + " " + vibe.label;
            queries.add(lang.key + " " + vibe.queryWords + " lyrics");
            queries.add(cleanArtist.isEmpty() ? lang.key + " lofi slowed reverb lyric mix" : "songs like " + cleanArtist + " " + lang.key + " lyrics");
        } else if (!cleanArtist.isEmpty() && vibe != null) {
            vibeLabel = cleanArtist + " · " + vibe.label;
            queries.add("songs like " + cleanArtist + " lyrics");
            queries.add(vibe.queryWords + " " + cleanArtist + " lofi mix");
        } else if (!cleanArtist.isEmpty()) {
            vibeLabel = "Similar to " + cleanArtist;
            queries.add(cleanArtist + " lyrics lofi songs");
            queries.add("songs similar to " + cleanArtist + " lyric mix");
        } else if (vibe != null) {
            vibeLabel = vibe.label;
            queries.add(vibe.queryWords + " lyrics lofi");
            queries.add("best " + vibe.label.toLowerCase(Locale.US) + " lyric mix songs");
        } else {
            vibeLabel = seedSearch.isEmpty() ? "Lyrics & Lo-Fi Vibe" : seedSearch + " Vibe";
            queries.add(seedSearch.isEmpty() ? "chill lofi aesthetic lyric mix songs" : seedSearch + " lyrics lofi songs");
            queries.add("slowed reverb chill lyrics songs");
        }

        Set<String> dislikedIds = getIdSet(readJsonArray(dislikedFile));
        Set<String> seenIds = new HashSet<>();
        if (!seedId.isEmpty()) seenIds.add(seedId);
        String exIdsRaw = trim(query.get("exclude"));
        if (!exIdsRaw.isEmpty()) {
            for (String s : exIdsRaw.split(",")) {
                String t = s.trim();
                if (!t.isEmpty()) seenIds.add(t);
            }
        }
        List<String> seenTitles = new ArrayList<>();
        if (!seedTitle.isEmpty()) seenTitles.add(seedTitle);
        String exTitlesRaw = trim(query.get("excludeTitles"));
        if (!exTitlesRaw.isEmpty()) {
            for (String s : exTitlesRaw.split("\\|\\|")) {
                String t = s.trim();
                if (!t.isEmpty()) seenTitles.add(t);
            }
        }

        List<JSONArray> sets = new ArrayList<>();
        for (String q : queries) sets.add(searchYouTube(q, 14, false));

        List<JSONObject> picked = new ArrayList<>();
        int maxLen = 0;
        for (JSONArray set : sets) maxLen = Math.max(maxLen, set.length());
        for (int i = 0; i < maxLen && picked.size() < limit * 2; i++) {
            for (JSONArray set : sets) {
                if (i >= set.length()) continue;
                JSONObject t = set.optJSONObject(i);
                if (t == null) continue;
                String id = t.optString("id", "");
                String tTitle = t.optString("title", "");
                if (id.isEmpty() || seenIds.contains(id) || dislikedIds.contains(id)) continue;
                if (hasSameSongTitle(seenTitles, tTitle)) continue;
                seenIds.add(id);
                seenTitles.add(tTitle);
                picked.add(t);
            }
        }

        picked.sort((a, b) -> Integer.compare(
            tastePriorityScore(b, followedLower),
            tastePriorityScore(a, followedLower)
        ));

        JSONArray tracks = new JSONArray();
        for (int i = 0; i < Math.min(limit, picked.size()); i++) tracks.put(picked.get(i));

        JSONObject resp = new JSONObject();
        resp.put("vibeLabel", vibeLabel);
        resp.put("tracks", tracks);
        sendJson(out, 200, resp.toString());
    }

    private void handleSmartShuffle(Map<String, String> query, OutputStream out) throws Exception {
        String seedId = trim(query.get("id"));
        String seedTitle = trim(query.get("title"));
        String seedArtist = trim(query.get("artist"));
        int limit = Math.min(20, parseInt(query.get("limit"), 10));

        JSONArray history = readJsonArray(historyFile);
        JSONArray followedArtists = readJsonArray(artistsFile);
        Set<String> dislikedIds = getIdSet(readJsonArray(dislikedFile));

        Set<String> followedLower = new HashSet<>();
        List<String> followedNames = new ArrayList<>();
        for (int i = 0; i < followedArtists.length(); i++) {
            JSONObject fa = followedArtists.optJSONObject(i);
            if (fa != null) {
                String fn = trim(fa.optString("name", "")).replaceAll("(?i)\\s*-\\s*Topic$", "").trim();
                if (!fn.isEmpty()) {
                    followedNames.add(fn);
                    String cl = cleanArtistName(fn).toLowerCase(Locale.US);
                    if (cl.length() >= 2) followedLower.add(cl);
                }
            }
        }

        StringBuilder vibeSample = new StringBuilder(seedTitle).append(" ").append(seedArtist);
        for (int i = 0; i < Math.min(4, history.length()); i++) {
            JSONObject h = history.optJSONObject(i);
            if (h != null) vibeSample.append(" ").append(h.optString("title", "")).append(" ").append(h.optString("artist", ""));
        }
        String sampleText = vibeSample.toString();
        Rule lang = findFirstMatch(sampleText, LANGUAGE_RULES);
        Rule vibe = findFirstMatch(sampleText, VIBE_RULES);
        String cleanArtist = cleanArtistName(seedArtist);

        List<String> queries = new ArrayList<>();
        String vibeLabel;
        if (vibe != null && "quran".equals(vibe.key)) {
            vibeLabel = "Peaceful Quran Vibe";
            queries.add("peaceful emotional quran recitation");
            queries.add("beautiful surah tilawat calming");
        } else {
            String langWord = lang != null ? lang.key + " " : "";
            String vibeWord = vibe != null ? vibe.queryWords : "lofi slowed reverb chill";
            vibeLabel = (lang != null ? lang.label + " " : "") + (vibe != null ? vibe.label : "Lyrics & Lo-Fi");

            if (!cleanArtist.isEmpty()) {
                queries.add(cleanArtist + " lyrics lofi song");
                queries.add("songs like " + cleanArtist + " " + langWord + "lyric mix");
            } else {
                queries.add((langWord + vibeWord + " lyrics song").trim());
            }
            queries.add((langWord + "lofi slowed reverb lyric mix aesthetic song").trim());
            if (!followedNames.isEmpty()) {
                String fa = followedNames.get(new Random().nextInt(followedNames.size()));
                if (!fa.equalsIgnoreCase(cleanArtist)) {
                    queries.add(fa + " lyrics lofi song official audio");
                }
            }
        }

        Set<String> seenIds = new HashSet<>();
        if (!seedId.isEmpty()) seenIds.add(seedId);
        String exIdsRaw = trim(query.get("exclude"));
        if (!exIdsRaw.isEmpty()) {
            for (String s : exIdsRaw.split(",")) {
                String t = s.trim();
                if (!t.isEmpty()) seenIds.add(t);
            }
        }
        List<String> seenTitles = new ArrayList<>();
        if (!seedTitle.isEmpty()) seenTitles.add(seedTitle);
        String exTitlesRaw = trim(query.get("excludeTitles"));
        if (!exTitlesRaw.isEmpty()) {
            for (String s : exTitlesRaw.split("\\|\\|")) {
                String t = s.trim();
                if (!t.isEmpty()) seenTitles.add(t);
            }
        }

        List<JSONArray> sets = new ArrayList<>();
        int maxQ = Math.min(3, queries.size());
        if (pool != null && maxQ > 1) {
            List<Future<JSONArray>> futures = new ArrayList<>();
            for (int i = 0; i < maxQ; i++) {
                final String qs = queries.get(i);
                futures.add(pool.submit(() -> searchYouTube(qs, 12, false)));
            }
            for (Future<JSONArray> f : futures) {
                try { sets.add(f.get(8, TimeUnit.SECONDS)); }
                catch (Exception ignored) { sets.add(new JSONArray()); }
            }
        } else {
            for (int i = 0; i < maxQ; i++) sets.add(searchYouTube(queries.get(i), 12, false));
        }

        List<JSONObject> picked = new ArrayList<>();
        int maxLen = 0;
        for (JSONArray set : sets) maxLen = Math.max(maxLen, set.length());
        for (int i = 0; i < maxLen && picked.size() < limit * 2; i++) {
            for (JSONArray set : sets) {
                if (i >= set.length()) continue;
                JSONObject t = set.optJSONObject(i);
                if (t == null) continue;
                String id = t.optString("id", "");
                String tTitle = t.optString("title", "");
                if (id.isEmpty() || seenIds.contains(id) || dislikedIds.contains(id)) continue;
                if (hasSameSongTitle(seenTitles, tTitle)) continue;
                seenIds.add(id);
                seenTitles.add(tTitle);
                JSONObject copy = new JSONObject(t.toString());
                copy.put("smartPick", true);
                picked.add(copy);
            }
        }

        picked.sort((a, b) -> Integer.compare(
            tastePriorityScore(b, followedLower),
            tastePriorityScore(a, followedLower)
        ));

        JSONArray tracks = new JSONArray();
        for (int i = 0; i < Math.min(limit, picked.size()); i++) tracks.put(picked.get(i));

        JSONObject resp = new JSONObject();
        resp.put("vibeLabel", vibeLabel);
        resp.put("tracks", tracks);
        sendJson(out, 200, resp.toString());
    }

    private static final Pattern ARTIST_JUNK_RE = Pattern.compile(
        "\\b(reaction|interview|podcast|tutorial|karaoke|instrumental\\s*only|ringtone|status|whatsapp|shorts|#shorts|jukebox\\s*1\\s*hour|nonstop\\s*jukebox|news|biography|net\\s*worth|concert\\s*vlog)\\b",
        Pattern.CASE_INSENSITIVE
    );

    private static boolean strictMatchesArtist(JSONObject t, String normClean, String normTarget) {
        if (t == null) return false;
        String rawTitle = t.optString("title", "");
        if (ARTIST_JUNK_RE.matcher(rawTitle).find()) return false;
        String a = t.optString("artist", "").toLowerCase(Locale.US)
            .replaceAll("[^\\p{L}\\p{N}\\s]", " ").replaceAll("\\s+", " ").trim();
        String ti = rawTitle.toLowerCase(Locale.US)
            .replaceAll("[^\\p{L}\\p{N}\\s]", " ").replaceAll("\\s+", " ").trim();
        String target = (normClean.length() >= 2 ? normClean : normTarget)
            .replaceAll("[^\\p{L}\\p{N}\\s]", " ").replaceAll("\\s+", " ").trim();
        if (target.length() < 2) return false;

        if (a.contains(target) || ti.contains(target)) return true;

        // Multi-word artist check: require ALL core words (>= 3 chars) to appear in artist or title
        String[] parts = target.split("\\s+");
        List<String> core = new ArrayList<>();
        for (String p : parts) if (p.length() >= 3) core.add(p);
        if (core.size() >= 2) {
            boolean allInArtist = true;
            boolean allInTitle = true;
            for (String w : core) {
                if (!a.contains(w)) allInArtist = false;
                if (!ti.contains(w)) allInTitle = false;
            }
            if (allInArtist || allInTitle) return true;
        }
        return false;
    }

    private void handleArtist(Map<String, String> query, OutputStream out) throws Exception {
        String rawName = trim(query.get("name"));
        if (rawName.isEmpty()) {
            sendJson(out, 400, "{\"error\":\"Missing artist name\",\"tracks\":[]}");
            return;
        }
        String displayName = rawName.replaceAll("(?i)\\s*-\\s*Topic$", "").trim();
        String cleaned = cleanArtistName(displayName);
        if (cleaned.isEmpty()) cleaned = displayName;
        final String normClean = cleaned.toLowerCase(Locale.US);
        final String normTarget = displayName.toLowerCase(Locale.US);

        JSONArray favorites = readJsonArray(favoritesFile);
        Set<String> dislikedIds = getIdSet(readJsonArray(dislikedFile));

        JSONArray likedByArtist = new JSONArray();
        List<JSONObject> strictlyMatched = new ArrayList<>();

        for (int i = 0; i < favorites.length(); i++) {
            JSONObject t = favorites.optJSONObject(i);
            if (t == null || dislikedIds.contains(t.optString("id", ""))) continue;
            if (strictMatchesArtist(t, normClean, normTarget)) {
                likedByArtist.put(t);
                strictlyMatched.add(t);
            }
        }

        // Run 3 focused queries in parallel so we get plenty of genuine songs ONLY by this artist
        String[] artistQueries = new String[]{
            cleaned + " official song audio",
            cleaned + " lyrics lofi slowed song",
            cleaned + " best songs"
        };
        List<JSONArray> sets = new ArrayList<>();
        if (pool != null) {
            List<Future<JSONArray>> futures = new ArrayList<>();
            for (final String aq : artistQueries) {
                futures.add(pool.submit(() -> searchYouTube(aq, 16, false)));
            }
            for (Future<JSONArray> f : futures) {
                try { sets.add(f.get(9, TimeUnit.SECONDS)); }
                catch (Exception ignored) { sets.add(new JSONArray()); }
            }
        } else {
            for (String aq : artistQueries) sets.add(searchYouTube(aq, 16, false));
        }

        for (JSONArray set : sets) {
            for (int i = 0; i < set.length(); i++) {
                JSONObject t = set.optJSONObject(i);
                if (t == null || dislikedIds.contains(t.optString("id", ""))) continue;
                if (strictMatchesArtist(t, normClean, normTarget)) {
                    strictlyMatched.add(t);
                }
            }
        }

        // Score direct artist-field matches + lyrics/lo-fi higher; NEVER append unrelated songs
        strictlyMatched.sort((a, b) -> {
            int sa = scoreArtistTrack(a, normClean);
            int sb = scoreArtistTrack(b, normClean);
            return Integer.compare(sb, sa);
        });

        Set<String> seenIds = new HashSet<>();
        List<String> seenTitles = new ArrayList<>();
        JSONArray tracks = new JSONArray();
        for (JSONObject t : strictlyMatched) {
            String id = t.optString("id", "");
            String tTitle = t.optString("title", "");
            if (id.isEmpty() || seenIds.contains(id)) continue;
            if (hasSameSongTitle(seenTitles, tTitle)) continue;
            seenIds.add(id);
            seenTitles.add(tTitle);
            tracks.put(t);
            if (tracks.length() >= 30) break;
        }

        String avatar = "";
        if (likedByArtist.length() > 0) avatar = likedByArtist.optJSONObject(0).optString("thumbnail", "");
        else if (tracks.length() > 0) avatar = tracks.optJSONObject(0).optString("thumbnail", "");

        JSONObject resp = new JSONObject();
        resp.put("artist", displayName);
        resp.put("avatar", avatar);
        resp.put("likedByArtist", likedByArtist);
        resp.put("tracks", tracks);
        sendJson(out, 200, resp.toString());
    }

    private static int scoreArtistTrack(JSONObject t, String normClean) {
        if (t == null) return 0;
        int score = 0;
        String a = t.optString("artist", "").toLowerCase(Locale.US);
        String ti = t.optString("title", "").toLowerCase(Locale.US);
        if (a.equals(normClean) || a.startsWith(normClean + " ")) score += 10;
        else if (a.contains(normClean)) score += 6;
        if (TASTE_BOOST_RE.matcher(ti).find()) score += 3;
        int dur = t.optInt("duration", 0);
        if (dur >= 90 && dur <= 480) score += 2;
        return score;
    }

    // =========================================================================
    // Library Endpoints: Favorites, History, Offline Downloads, Disliked, Settings
    // =========================================================================
    private void handleFavorites(String method, Map<String, String> query, String bodyStr, OutputStream out) throws Exception {
        synchronized (jsonLock) {
            JSONArray list = readJsonArray(favoritesFile);
            if ("GET".equals(method)) {
                sendJson(out, 200, list.toString());
                return;
            }
            if ("POST".equals(method)) {
                JSONObject track = safeJsonObj(bodyStr);
                String id = track.optString("id", "");
                if (!id.isEmpty()) {
                    JSONArray next = new JSONArray();
                    next.put(track);
                    for (int i = 0; i < list.length(); i++) {
                        JSONObject item = list.optJSONObject(i);
                        if (item != null && !id.equals(item.optString("id", ""))) next.put(item);
                    }
                    writeJson(favoritesFile, next.toString());
                }
                sendJson(out, 200, "{\"success\":true}");
                return;
            }
            if ("DELETE".equals(method)) {
                String id = trim(query.get("id"));
                JSONArray next = new JSONArray();
                for (int i = 0; i < list.length(); i++) {
                    JSONObject item = list.optJSONObject(i);
                    if (item != null && !id.equals(item.optString("id", ""))) next.put(item);
                }
                writeJson(favoritesFile, next.toString());
                sendJson(out, 200, "{\"success\":true}");
                return;
            }
        }
        sendJson(out, 405, "{\"error\":\"Method not allowed\"}");
    }

    private void handleHistory(String method, String bodyStr, OutputStream out) throws Exception {
        synchronized (jsonLock) {
            JSONArray list = readJsonArray(historyFile);
            if ("GET".equals(method)) {
                sendJson(out, 200, list.toString());
                return;
            }
            if ("POST".equals(method)) {
                JSONObject track = safeJsonObj(bodyStr);
                String id = track.optString("id", "");
                if (!id.isEmpty()) {
                    track.put("playedAt", System.currentTimeMillis());
                    JSONArray next = new JSONArray();
                    next.put(track);
                    for (int i = 0; i < list.length() && next.length() < 50; i++) {
                        JSONObject item = list.optJSONObject(i);
                        if (item != null && !id.equals(item.optString("id", ""))) next.put(item);
                    }
                    writeJson(historyFile, next.toString());
                }
                sendJson(out, 200, "{\"success\":true}");
                return;
            }
        }
        sendJson(out, 405, "{\"error\":\"Method not allowed\"}");
    }

    private File getDownloadFile(String videoId) {
        return new File(downloadsDir, videoId.replaceAll("[^a-zA-Z0-9_-]", "") + ".m4a");
    }

    private boolean isTrackDownloaded(String videoId) {
        if (videoId == null || videoId.isEmpty()) return false;
        File f = getDownloadFile(videoId);
        return f.exists() && f.length() > 10000;
    }

    private JSONArray getDownloadedTracks() {
        JSONArray list = readJsonArray(downloadsFile);
        JSONArray valid = new JSONArray();
        for (int i = 0; i < list.length(); i++) {
            JSONObject t = list.optJSONObject(i);
            if (t != null && isTrackDownloaded(t.optString("id", ""))) {
                valid.put(t);
            }
        }
        return valid;
    }

    private void handleDownload(String method, Map<String, String> query, String bodyStr, OutputStream out) throws Exception {
        if ("DELETE".equals(method)) {
            String id = trim(query.get("id"));
            if (!id.isEmpty()) {
                File f = getDownloadFile(id);
                if (f.exists()) f.delete();
                synchronized (jsonLock) {
                    JSONArray list = readJsonArray(downloadsFile);
                    JSONArray next = new JSONArray();
                    for (int i = 0; i < list.length(); i++) {
                        JSONObject item = list.optJSONObject(i);
                        if (item != null && !id.equals(item.optString("id", ""))) next.put(item);
                    }
                    writeJson(downloadsFile, next.toString());
                }
            }
            sendJson(out, 200, "{\"success\":true}");
            return;
        }

        if ("POST".equals(method)) {
            JSONObject body = safeJsonObj(bodyStr);
            JSONObject track = body.optJSONObject("track");
            if (track == null) track = body;
            String id = track.optString("id", "");
            if (id.isEmpty()) {
                sendJson(out, 400, "{\"success\":false,\"error\":\"Missing track id\"}");
                return;
            }

            if (isTrackDownloaded(id)) {
                sendJson(out, 200, "{\"success\":true,\"alreadyDownloaded\":true}");
                return;
            }

            if (!activeDownloads.contains(id) && pool != null) {
                activeDownloads.add(id);
                final JSONObject trackCopy = new JSONObject(track.toString());
                pool.execute(() -> performOfflineDownload(id, trackCopy));
            }
            sendJson(out, 200, "{\"success\":true,\"downloading\":true}");
            return;
        }
        sendJson(out, 405, "{\"error\":\"Method not allowed\"}");
    }

    private void performOfflineDownload(String id, JSONObject track) {
        File dest = getDownloadFile(id);
        File tmp = new File(downloadsDir, id + ".downloading.m4a");
        try {
            StreamInfo info = resolveDirectStream(id, "128k", false);
            if (info == null) return;
            long totalLen = info.contentLength;
            final long chunkSize = 1024L * 1024L; // 1 MB range chunks avoid YouTube single-stream throttling!

            try (FileOutputStream fos = new FileOutputStream(tmp)) {
                if (totalLen > 0) {
                    long offset = 0;
                    while (offset < totalLen) {
                        long end = Math.min(totalLen - 1, offset + chunkSize - 1);
                        HttpURLConnection conn = (HttpURLConnection) new URL(info.url).openConnection();
                        conn.setConnectTimeout(15000);
                        conn.setReadTimeout(20000);
                        conn.setRequestProperty("User-Agent", info.userAgent);
                        conn.setRequestProperty("Range", "bytes=" + offset + "-" + end);
                        int code = conn.getResponseCode();
                        if (code != 200 && code != 206) {
                            conn.disconnect();
                            throw new IOException("Chunk HTTP " + code);
                        }
                        try (InputStream is = conn.getInputStream()) {
                            byte[] buf = new byte[32768];
                            int n;
                            while ((n = is.read(buf)) != -1) fos.write(buf, 0, n);
                        }
                        conn.disconnect();
                        offset = end + 1;
                    }
                } else {
                    HttpURLConnection conn = (HttpURLConnection) new URL(info.url).openConnection();
                    conn.setConnectTimeout(15000);
                    conn.setReadTimeout(30000);
                    conn.setRequestProperty("User-Agent", info.userAgent);
                    if (conn.getResponseCode() >= 200 && conn.getResponseCode() < 300) {
                        try (InputStream is = conn.getInputStream()) {
                            byte[] buf = new byte[32768];
                            int n;
                            while ((n = is.read(buf)) != -1) fos.write(buf, 0, n);
                        }
                    }
                    conn.disconnect();
                }
            }

            if (tmp.exists() && tmp.length() > 15000) {
                if (dest.exists()) dest.delete();
                if (tmp.renameTo(dest)) {
                    synchronized (jsonLock) {
                        JSONArray list = readJsonArray(downloadsFile);
                        JSONArray next = new JSONArray();
                        track.put("fileSize", dest.length());
                        track.put("downloadedAt", System.currentTimeMillis());
                        next.put(track);
                        for (int i = 0; i < list.length(); i++) {
                            JSONObject item = list.optJSONObject(i);
                            if (item != null && !id.equals(item.optString("id", ""))) next.put(item);
                        }
                        writeJson(downloadsFile, next.toString());
                    }
                }
            } else {
                tmp.delete();
            }
        } catch (Exception ignored) {
            if (tmp.exists()) tmp.delete();
        } finally {
            activeDownloads.remove(id);
        }
    }

    private void handleDisliked(String method, Map<String, String> query, String bodyStr, OutputStream out) throws Exception {
        synchronized (jsonLock) {
            JSONArray list = readJsonArray(dislikedFile);
            if ("GET".equals(method)) {
                sendJson(out, 200, list.toString());
                return;
            }
            if ("POST".equals(method)) {
                JSONObject track = safeJsonObj(bodyStr);
                String id = track.optString("id", "");
                if (!id.isEmpty()) {
                    JSONArray next = new JSONArray();
                    next.put(track);
                    for (int i = 0; i < list.length(); i++) {
                        JSONObject item = list.optJSONObject(i);
                        if (item != null && !id.equals(item.optString("id", ""))) next.put(item);
                    }
                    writeJson(dislikedFile, next.toString());
                }
                sendJson(out, 200, "{\"success\":true}");
                return;
            }
            if ("DELETE".equals(method)) {
                String id = trim(query.get("id"));
                JSONArray next = new JSONArray();
                for (int i = 0; i < list.length(); i++) {
                    JSONObject item = list.optJSONObject(i);
                    if (item != null && !id.equals(item.optString("id", ""))) next.put(item);
                }
                writeJson(dislikedFile, next.toString());
                sendJson(out, 200, "{\"success\":true}");
                return;
            }
        }
        sendJson(out, 405, "{\"error\":\"Method not allowed\"}");
    }

    private void handleSettings(String method, String bodyStr, OutputStream out) throws Exception {
        synchronized (jsonLock) {
            JSONObject cur = readJsonObject(settingsFile);
            if ("GET".equals(method)) {
                if (!cur.has("theme")) cur.put("theme", "system");
                sendJson(out, 200, cur.toString());
                return;
            }
            if ("POST".equals(method)) {
                JSONObject updates = safeJsonObj(bodyStr);
                JSONArray names = updates.names();
                if (names != null) {
                    for (int i = 0; i < names.length(); i++) {
                        String k = names.getString(i);
                        cur.put(k, updates.get(k));
                    }
                }
                writeJson(settingsFile, cur.toString());
                sendJson(out, 200, cur.toString());
                return;
            }
        }
        sendJson(out, 405, "{\"error\":\"Method not allowed\"}");
    }

    private void handleAccount(String method, String bodyStr, OutputStream out) throws Exception {
        synchronized (jsonLock) {
            JSONObject cur = readJsonObject(accountFile);
            if ("GET".equals(method)) {
                sendJson(out, 200, cur.toString());
                return;
            }
            if ("POST".equals(method)) {
                JSONObject body = safeJsonObj(bodyStr);
                String handle = trim(body.optString("handle", body.optString("channelUrl", "")));
                if (handle.isEmpty()) {
                    sendJson(out, 400, "{\"success\":false,\"error\":\"Please enter a handle\"}");
                    return;
                }
                String cleanName = handle.replace("https://www.youtube.com/", "").replaceFirst("^@", "");
                cur.put("connected", true);
                cur.put("channelName", cleanName);
                cur.put("channelHandle", handle.startsWith("@") ? handle : "@" + cleanName);
                cur.put("connectedAt", System.currentTimeMillis());
                writeJson(accountFile, cur.toString());
                JSONObject res = new JSONObject();
                res.put("success", true);
                res.put("account", cur);
                sendJson(out, 200, res.toString());
                return;
            }
            if ("DELETE".equals(method)) {
                cur.put("connected", false);
                cur.put("channelName", "");
                cur.put("channelHandle", "");
                cur.put("avatar", "");
                writeJson(accountFile, cur.toString());
                JSONObject res = new JSONObject();
                res.put("success", true);
                res.put("account", cur);
                sendJson(out, 200, res.toString());
                return;
            }
        }
        sendJson(out, 405, "{\"error\":\"Method not allowed\"}");
    }

    // =========================================================================
    private void handleLyrics(Map<String, String> query, OutputStream out) throws Exception {
        String title = trim(query.get("title"));
        String artist = trim(query.get("artist"));
        if (title.isEmpty()) {
            sendJson(out, 200, "{\"found\":false}");
            return;
        }
        String cleanT = title.replaceAll("\\(.*?\\)|\\[.*?\\]", "").replaceAll("(?i)(ft\\..*|feat\\..*)", "").trim();
        String cleanA = artist.replaceAll("\\(.*?\\)|\\[.*?\\]", "").trim();
        String key = (cleanT + "_" + cleanA).toLowerCase(Locale.US);
        if (lyricsCache.containsKey(key)) {
            sendJson(out, 200, lyricsCache.get(key).toString());
            return;
        }

        JSONObject result = new JSONObject();
        result.put("found", false);
        try {
            String[] queries = cleanA.isEmpty()
                ? new String[]{ cleanT }
                : new String[]{ cleanT + " " + cleanA, cleanT };
            for (String qStr : queries) {
                if (qStr.trim().isEmpty()) continue;
                String url = "https://lrclib.net/api/search?q=" + URLEncoder.encode(qStr.trim(), "UTF-8");
                byte[] data = httpGetBytes(url, "QELORA/2.1 (Android Music Player)", 4500);
                if (data != null && data.length > 2) {
                    JSONArray arr = new JSONArray(new String(data, StandardCharsets.UTF_8));
                    if (arr.length() > 0) {
                        JSONObject chosen = null;
                        for (int i = 0; i < arr.length(); i++) {
                            JSONObject cand = arr.optJSONObject(i);
                            if (cand != null && !cand.isNull("syncedLyrics") && !cand.optString("syncedLyrics", "").trim().isEmpty()) {
                                chosen = cand;
                                break;
                            }
                        }
                        if (chosen == null) {
                            for (int i = 0; i < arr.length(); i++) {
                                JSONObject cand = arr.optJSONObject(i);
                                if (cand != null && !cand.isNull("plainLyrics") && !cand.optString("plainLyrics", "").trim().isEmpty()) {
                                    chosen = cand;
                                    break;
                                }
                            }
                        }
                        if (chosen != null) {
                            result.put("found", true);
                            if (!chosen.isNull("syncedLyrics")) result.put("syncedLyrics", chosen.optString("syncedLyrics"));
                            if (!chosen.isNull("plainLyrics")) result.put("plainLyrics", chosen.optString("plainLyrics"));
                            result.put("trackName", chosen.optString("trackName", title));
                            result.put("artistName", chosen.optString("artistName", artist));
                            lyricsCache.put(key, result);
                            break;
                        }
                    }
                }
            }
        } catch (Exception ignored) {}
        sendJson(out, 200, result.toString());
    }

    private void handleColor(Map<String, String> query, OutputStream out) throws Exception {
        String id = trim(query.get("id"));
        String url = trim(query.get("url"));
        if (id.isEmpty()) {
            sendJson(out, 200, hashColorJson("spotytube").toString());
            return;
        }
        if (colorCache.containsKey(id)) {
            sendJson(out, 200, colorCache.get(id).toString());
            return;
        }

        int[] rgb = null;
        if (colorExtractor != null) {
            String imgUrl = url.isEmpty() ? ("https://i.ytimg.com/vi/" + id + "/hqdefault.jpg") : url;
            byte[] bytes = httpGetBytes(imgUrl, WEB_UA, 4000);
            if (bytes != null && bytes.length > 100) {
                try { rgb = colorExtractor.extractVibrantRgb(bytes); } catch (Throwable ignored) {}
            }
        }

        JSONObject res = (rgb != null && rgb.length == 3)
            ? rgbToColorJson(rgb[0], rgb[1], rgb[2])
            : hashColorJson(id);
        colorCache.put(id, res);
        sendJson(out, 200, res.toString());
    }

    private void handleThumbnail(Map<String, String> query, OutputStream out) throws Exception {
        String id = trim(query.get("id"));
        if (id.isEmpty()) {
            sendText(out, 404, "Not Found", "text/plain", "Missing id");
            return;
        }
        byte[] bytes = httpGetBytes("https://i.ytimg.com/vi/" + id + "/hqdefault.jpg", WEB_UA, 5000);
        if (bytes == null) {
            sendText(out, 404, "Not Found", "text/plain", "Not found");
            return;
        }
        String hdr = "HTTP/1.1 200 OK\r\nContent-Type: image/jpeg\r\nContent-Length: " + bytes.length + "\r\nCache-Control: public, max-age=86400\r\nConnection: close\r\n\r\n";
        out.write(hdr.getBytes(StandardCharsets.US_ASCII));
        out.write(bytes);
        out.flush();
    }

    // =========================================================================
    // Helpers (HTTP, JSON, Personalization, Strings)
    // =========================================================================
    private String httpPostJson(String urlStr, String jsonBody, String ua, Map<String, String> extraHeaders) {
        HttpURLConnection conn = null;
        try {
            conn = (HttpURLConnection) new URL(urlStr).openConnection();
            conn.setRequestMethod("POST");
            conn.setDoOutput(true);
            conn.setConnectTimeout(10000);
            conn.setReadTimeout(12000);
            conn.setRequestProperty("Content-Type", "application/json");
            conn.setRequestProperty("User-Agent", ua);
            if (extraHeaders != null) {
                for (Map.Entry<String, String> e : extraHeaders.entrySet()) {
                    conn.setRequestProperty(e.getKey(), e.getValue());
                }
            }
            byte[] payload = jsonBody.getBytes(StandardCharsets.UTF_8);
            conn.setFixedLengthStreamingMode(payload.length);
            try (OutputStream os = conn.getOutputStream()) {
                os.write(payload);
            }
            int code = conn.getResponseCode();
            InputStream is = (code >= 200 && code < 300) ? conn.getInputStream() : conn.getErrorStream();
            if (is == null) return null;
            return new String(readAllBytes(is), StandardCharsets.UTF_8);
        } catch (Exception e) {
            return null;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private byte[] httpGetBytes(String urlStr, String ua, int timeoutMs) {
        HttpURLConnection conn = null;
        try {
            conn = (HttpURLConnection) new URL(urlStr).openConnection();
            conn.setRequestMethod("GET");
            conn.setConnectTimeout(timeoutMs);
            conn.setReadTimeout(timeoutMs);
            conn.setRequestProperty("User-Agent", ua);
            if (conn.getResponseCode() >= 200 && conn.getResponseCode() < 300) {
                try (InputStream is = conn.getInputStream()) {
                    return readAllBytes(is);
                }
            }
        } catch (Exception ignored) {
        } finally {
            if (conn != null) conn.disconnect();
        }
        return null;
    }

    private static byte[] readAllBytes(InputStream is) throws IOException {
        ByteArrayOutputStream baos = new ByteArrayOutputStream();
        byte[] buf = new byte[16384];
        int n;
        while ((n = is.read(buf)) != -1) baos.write(buf, 0, n);
        return baos.toByteArray();
    }

    private static String readLine(InputStream is) throws IOException {
        ByteArrayOutputStream baos = new ByteArrayOutputStream();
        int b;
        while ((b = is.read()) != -1) {
            if (b == '\n') break;
            if (b != '\r') baos.write(b);
        }
        if (b == -1 && baos.size() == 0) return null;
        return baos.toString("UTF-8");
    }

    private static Map<String, String> parseQuery(String raw) {
        Map<String, String> map = new LinkedHashMap<>();
        if (raw == null || raw.isEmpty()) return map;
        for (String pair : raw.split("&")) {
            int eq = pair.indexOf('=');
            try {
                if (eq > 0) {
                    map.put(URLDecoder.decode(pair.substring(0, eq), "UTF-8"),
                            URLDecoder.decode(pair.substring(eq + 1), "UTF-8"));
                } else if (!pair.isEmpty()) {
                    map.put(URLDecoder.decode(pair, "UTF-8"), "");
                }
            } catch (Exception ignored) {}
        }
        return map;
    }

    private static void sendJson(OutputStream out, int code, String json) throws IOException {
        sendText(out, code, code == 200 ? "OK" : "Error", "application/json; charset=utf-8", json);
    }

    private static void sendText(OutputStream out, int code, String status, String mime, String body) throws IOException {
        byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
        String header = "HTTP/1.1 " + code + " " + status + "\r\n" +
            "Content-Type: " + mime + "\r\n" +
            "Content-Length: " + bytes.length + "\r\n" +
            "Access-Control-Allow-Origin: *\r\n" +
            "Access-Control-Allow-Methods: GET, POST, OPTIONS, DELETE\r\n" +
            "Access-Control-Allow-Headers: Content-Type, Range\r\n" +
            "Cache-Control: no-store\r\n" +
            "Connection: close\r\n\r\n";
        out.write(header.getBytes(StandardCharsets.US_ASCII));
        if (bytes.length > 0) out.write(bytes);
        out.flush();
    }

    private static String extractRunsText(JSONObject obj) {
        if (obj == null) return "";
        if (obj.has("simpleText")) return obj.optString("simpleText", "");
        JSONArray runs = obj.optJSONArray("runs");
        if (runs == null) return "";
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < runs.length(); i++) {
            JSONObject r = runs.optJSONObject(i);
            if (r != null) sb.append(r.optString("text", ""));
        }
        return sb.toString().trim();
    }

    private static int parseDurationSec(String text) {
        if (text == null || text.isEmpty()) return 0;
        String[] parts = text.trim().split(":");
        try {
            if (parts.length == 3) return Integer.parseInt(parts[0]) * 3600 + Integer.parseInt(parts[1]) * 60 + Integer.parseInt(parts[2]);
            if (parts.length == 2) return Integer.parseInt(parts[0]) * 60 + Integer.parseInt(parts[1]);
            return Integer.parseInt(parts[0]);
        } catch (NumberFormatException e) {
            return 0;
        }
    }

    private static String formatDuration(int sec) {
        if (sec <= 0) return "0:00";
        int h = sec / 3600;
        int m = (sec % 3600) / 60;
        int s = sec % 60;
        if (h > 0) return String.format(Locale.US, "%d:%02d:%02d", h, m, s);
        return String.format(Locale.US, "%d:%02d", m, s);
    }

    private static String[] cleanTrackInfo(String rawTitle, String uploader) {
        String title = rawTitle == null ? "Unknown Track" : rawTitle;
        String artist = (uploader == null || uploader.isEmpty()) ? "Unknown Artist" : uploader;

        title = title
            .replaceAll("(?i)\\(Official\\s*(Music\\s*)?Video\\)", "")
            .replaceAll("(?i)\\[Official\\s*(Music\\s*)?Video\\]", "")
            .replaceAll("(?i)\\(Official\\s*Audio\\)", "")
            .replaceAll("(?i)\\[Official\\s*Audio\\]", "")
            .replaceAll("(?i)\\(Lyric\\s*Video\\)", "")
            .replaceAll("(?i)\\[Lyric\\s*Video\\]", "")
            .replaceAll("(?i)\\(Lyrics\\)", "")
            .replaceAll("(?i)\\[Lyrics\\]", "")
            .replaceAll("(?i)\\s*\\|\\s*(Official\\s*(Music\\s*|Lyric\\s*)?Video|Official\\s*Audio|Lyrical\\s*Video|Full\\s*(Song|Video|Audio)|HD|4K).*$", "")
            .trim();

        if (title.contains(" - ")) {
            String[] p = title.split(" - ", 2);
            if (p.length == 2 && !p[0].trim().isEmpty() && !p[1].trim().isEmpty()) {
                artist = p[0].trim();
                title = p[1].trim();
            }
        }

        title = title.replaceAll("\\s+", " ").trim();
        artist = artist.replaceAll("(?i)\\s*-\\s*Topic$", "").trim();
        return new String[]{ title, artist };
    }

    private static String cleanArtistName(String raw) {
        if (raw == null) return "";
        String a = raw
            .replaceAll("(?i)\\s*-\\s*Topic$", "")
            .replaceAll("(?i)\\b(Official|VEVO|Music|Channel|Records|Entertainment|Lyrics|Audio)\\b", "")
            .replaceAll("[|•·\\[\\]()]", " ")
            .replaceAll("\\s+", " ")
            .trim();
        if (a.length() < 2 || a.length() > 36 || GENERIC_ARTIST_RE.matcher(a).matches() || a.matches(".*\\d{4}.*")) {
            return "";
        }
        return a;
    }

    private static void scoreTrackArray(JSONArray arr, int max, int weight,
                                        Map<String, Integer> langScores, Map<String, Integer> vibeScores, Map<String, Integer> artistScores) {
        for (int i = 0; i < Math.min(max, arr.length()); i++) {
            JSONObject t = arr.optJSONObject(i);
            if (t == null) continue;
            String text = t.optString("title", "") + " " + t.optString("artist", "");
            for (Rule r : LANGUAGE_RULES) {
                if (r.pattern.matcher(text).find()) langScores.put(r.key, langScores.getOrDefault(r.key, 0) + weight);
            }
            for (Rule r : VIBE_RULES) {
                if (r.pattern.matcher(text).find()) vibeScores.put(r.key, vibeScores.getOrDefault(r.key, 0) + weight);
            }
            String artist = cleanArtistName(t.optString("artist", ""));
            if (!artist.isEmpty()) artistScores.put(artist, artistScores.getOrDefault(artist, 0) + weight);
        }
    }

    private static Rule pickTopRule(Map<String, Integer> scores, List<Rule> rules) {
        String bestKey = pickTopKey(scores);
        if (bestKey == null) return null;
        for (Rule r : rules) if (r.key.equals(bestKey)) return r;
        return null;
    }

    private static String pickTopKey(Map<String, Integer> scores) {
        String best = null;
        int max = 0;
        for (Map.Entry<String, Integer> e : scores.entrySet()) {
            if (e.getValue() > max) { max = e.getValue(); best = e.getKey(); }
        }
        return best;
    }

    private static Rule findFirstMatch(String text, List<Rule> rules) {
        for (Rule r : rules) {
            if (r.pattern.matcher(text).find()) return r;
        }
        return null;
    }

    private static boolean matchesArtist(JSONObject t, String normClean, String normTarget) {
        String a = t.optString("artist", "").toLowerCase(Locale.US);
        String ti = t.optString("title", "").toLowerCase(Locale.US);
        return (normClean.length() >= 2 && (a.contains(normClean) || ti.contains(normClean)))
            || (normTarget.length() >= 2 && a.contains(normTarget));
    }

    private static boolean hasSameSongTitle(List<String> existing, String candidate) {
        Set<String> cToks = titleTokens(candidate);
        if (cToks.isEmpty()) return false;
        for (String prev : existing) {
            Set<String> pToks = titleTokens(prev);
            if (pToks.isEmpty()) continue;
            int overlap = 0;
            for (String w : cToks) if (pToks.contains(w)) overlap++;
            double ratio = (double) overlap / Math.min(cToks.size(), pToks.size());
            if (ratio >= 0.72) return true;
        }
        return false;
    }

    private static Set<String> titleTokens(String title) {
        Set<String> out = new HashSet<>();
        if (title == null) return out;
        String norm = title.toLowerCase(Locale.US).replaceAll("[\\(\\[\\{].*?[\\)\\]\\}]", " ").replaceAll("[^a-z0-9\\s]", " ");
        for (String w : norm.split("\\s+")) {
            if (w.length() >= 2 && !w.equals("official") && !w.equals("video") && !w.equals("audio") && !w.equals("lyrics") && !w.equals("song")) {
                out.add(w);
            }
        }
        return out;
    }

    private static JSONObject rgbToColorJson(int r, int g, int b) {
        JSONObject obj = new JSONObject();
        try {
            obj.put("r", r);
            obj.put("g", g);
            obj.put("b", b);
            obj.put("hex", String.format(Locale.US, "#%02x%02x%02x", r, g, b));
            obj.put("rgb", r + ", " + g + ", " + b);
        } catch (Exception ignored) {}
        return obj;
    }

    private static JSONObject hashColorJson(String s) {
        int h = s.hashCode();
        int r = 60 + ((h >> 16) & 0x7F);
        int g = 60 + ((h >> 8) & 0x7F);
        int b = 60 + (h & 0x7F);
        return rgbToColorJson(r, g, b);
    }

    private JSONArray readJsonArray(File file) {
        try {
            if (!file.exists()) return new JSONArray();
            try (FileInputStream fis = new FileInputStream(file)) {
                return new JSONArray(new String(readAllBytes(fis), StandardCharsets.UTF_8));
            }
        } catch (Exception e) {
            return new JSONArray();
        }
    }

    private JSONObject readJsonObject(File file) {
        try {
            if (!file.exists()) return new JSONObject();
            try (FileInputStream fis = new FileInputStream(file)) {
                return new JSONObject(new String(readAllBytes(fis), StandardCharsets.UTF_8));
            }
        } catch (Exception e) {
            return new JSONObject();
        }
    }

    private void writeJson(File file, String content) {
        try (FileOutputStream fos = new FileOutputStream(file)) {
            fos.write(content.getBytes(StandardCharsets.UTF_8));
        } catch (IOException ignored) {}
    }

    private static JSONObject safeJsonObj(String str) {
        try { return new JSONObject(str == null || str.isEmpty() ? "{}" : str); }
        catch (Exception e) { return new JSONObject(); }
    }

    private static Set<String> getIdSet(JSONArray arr) {
        Set<String> set = new HashSet<>();
        for (int i = 0; i < arr.length(); i++) {
            JSONObject o = arr.optJSONObject(i);
            if (o != null && o.has("id")) set.add(o.optString("id", ""));
        }
        return set;
    }

    private static String guessMime(String path) {
        String p = path.toLowerCase(Locale.US);
        if (p.endsWith(".html")) return "text/html; charset=utf-8";
        if (p.endsWith(".css")) return "text/css; charset=utf-8";
        if (p.endsWith(".js")) return "application/javascript; charset=utf-8";
        if (p.endsWith(".json")) return "application/json; charset=utf-8";
        if (p.endsWith(".svg")) return "image/svg+xml";
        if (p.endsWith(".png")) return "image/png";
        if (p.endsWith(".jpg") || p.endsWith(".jpeg")) return "image/jpeg";
        if (p.endsWith(".ico")) return "image/x-icon";
        return "application/octet-stream";
    }

    // =========================================================================
    // Followed Artists Library & Shuffle Followed Mode
    // =========================================================================
    private void handleFollowedArtists(String method, Map<String, String> query, String bodyStr, OutputStream out) throws Exception {
        synchronized (jsonLock) {
            JSONArray list = readJsonArray(artistsFile);
            if ("GET".equals(method)) {
                sendJson(out, 200, list.toString());
                return;
            }
            if ("POST".equals(method)) {
                JSONObject body = safeJsonObj(bodyStr);
                String name = trim(body.optString("name", "")).replaceAll("(?i)\\s*-\\s*Topic$", "").trim();
                if (name.isEmpty()) {
                    sendJson(out, 400, "{\"success\":false,\"error\":\"Missing artist name\"}");
                    return;
                }
                String avatar = trim(body.optString("avatar", ""));
                if (avatar.isEmpty()) {
                    try {
                        JSONArray found = searchYouTube(name + " top song official audio", 3, false);
                        if (found.length() > 0) {
                            avatar = found.getJSONObject(0).optString("thumbnail", "");
                        }
                    } catch (Exception ignored) {}
                }
                JSONObject entry = new JSONObject();
                entry.put("name", name);
                entry.put("avatar", avatar);
                entry.put("followedAt", System.currentTimeMillis());

                JSONArray next = new JSONArray();
                next.put(entry);
                for (int i = 0; i < list.length(); i++) {
                    JSONObject item = list.optJSONObject(i);
                    if (item != null && !name.equalsIgnoreCase(trim(item.optString("name", "")))) {
                        next.put(item);
                    }
                }
                writeJson(artistsFile, next.toString());
                JSONObject res = new JSONObject();
                res.put("success", true);
                res.put("artists", next);
                sendJson(out, 200, res.toString());
                return;
            }
            if ("DELETE".equals(method)) {
                String name = trim(query.get("name"));
                JSONArray next = new JSONArray();
                for (int i = 0; i < list.length(); i++) {
                    JSONObject item = list.optJSONObject(i);
                    if (item != null && !name.equalsIgnoreCase(trim(item.optString("name", "")))) {
                        next.put(item);
                    }
                }
                writeJson(artistsFile, next.toString());
                JSONObject res = new JSONObject();
                res.put("success", true);
                res.put("artists", next);
                sendJson(out, 200, res.toString());
                return;
            }
        }
        sendJson(out, 405, "{\"error\":\"Method not allowed\"}");
    }

    private void handleFollowedArtistsShuffle(OutputStream out) throws Exception {
        JSONArray artists;
        synchronized (jsonLock) {
            artists = readJsonArray(artistsFile);
        }
        List<String> names = new ArrayList<>();
        for (int i = 0; i < artists.length(); i++) {
            JSONObject a = artists.optJSONObject(i);
            if (a != null) {
                String n = trim(a.optString("name", ""));
                if (!n.isEmpty()) names.add(n);
            }
        }
        if (names.isEmpty()) {
            sendJson(out, 200, "{\"tracks\":[]}");
            return;
        }
        Collections.shuffle(names);
        List<String> selected = names.subList(0, Math.min(5, names.size()));
        List<Future<JSONArray>> futures = new ArrayList<>();
        for (final String artistName : selected) {
            futures.add(pool.submit(() -> searchYouTube(artistName + " official audio lyrics song", 10, false)));
        }
        List<JSONObject> merged = new ArrayList<>();
        Set<String> seenIds = new HashSet<>();
        List<String> seenTitles = new ArrayList<>();
        Set<String> dislikedIds = getIdSet(readJsonArray(dislikedFile));
        for (int idx = 0; idx < futures.size(); idx++) {
            final String targetName = selected.get(idx);
            final String normClean = cleanArtistName(targetName).toLowerCase(Locale.US);
            final String normTarget = targetName.toLowerCase(Locale.US);
            try {
                JSONArray arr = futures.get(idx).get();
                if (arr != null) {
                    for (int i = 0; i < arr.length(); i++) {
                        JSONObject t = arr.optJSONObject(i);
                        if (t != null) {
                            String id = t.optString("id", "");
                            String tTitle = t.optString("title", "");
                            if (!id.isEmpty() && !seenIds.contains(id) && !dislikedIds.contains(id)
                                && strictMatchesArtist(t, normClean, normTarget)
                                && !hasSameSongTitle(seenTitles, tTitle)) {
                                seenIds.add(id);
                                seenTitles.add(tTitle);
                                merged.add(t);
                            }
                        }
                    }
                }
            } catch (Exception ignored) {}
        }
        Collections.shuffle(merged);
        JSONArray tracksArr = new JSONArray();
        for (int i = 0; i < Math.min(30, merged.size()); i++) tracksArr.put(merged.get(i));
        JSONObject res = new JSONObject();
        res.put("tracks", tracksArr);
        sendJson(out, 200, res.toString());
    }

    // =========================================================================
    // Short Songs Vertical Video Feed (Popular/Aesthetic + Unlimited + Native HLS)
    // =========================================================================
    private static final Pattern SPAM_SHORT_RE = Pattern.compile(
        "\\b(gameplay|minecraft|fortnite|free fire|pubg|bgmi|prank|comedy|roast|podcast|interview|news|reaction|unboxing|tutorial|coding|makeup|cooking|recipe|mukbang|football skills|cricket highlights|mrbeast)\\b",
        Pattern.CASE_INSENSITIVE
    );
    private static final Pattern AESTHETIC_MUSIC_RE = Pattern.compile(
        "\\b(song|songs|music|lyrics|lyric|aesthetic|edit|reels|reel|viral|trending|best part|slowed|reverb|cover|vocal|singing|chorus|melody|vibe|vibes|acoustic|mashup|status|lofi|lo-fi|soundtrack|bgm)\\b",
        Pattern.CASE_INSENSITIVE
    );
    private static final List<String> CURATED_VIRAL_SHORT_QUERIES = Arrays.asList(
        "viral instagram reels aesthetic song lyrics #shorts",
        "most popular aesthetic song best part edit #shorts",
        "trending instagram reels music aesthetic lyrics #shorts",
        "viral slowed reverb aesthetic song edit #shorts",
        "best part of viral song aesthetic lyrics #shorts",
        "popular hindi aesthetic song reels lyrics #shorts",
        "trending english aesthetic song edit reels #shorts",
        "night drive aesthetic song best part #shorts",
        "goosebumps live vocal singing best part #shorts",
        "viral indie aesthetic song lyrics edit #shorts",
        "bollywood iconic song best part aesthetic reels #shorts",
        "most viewed song highlight lyrics edit #shorts",
        "viral acoustic cover best part singing #shorts",
        "cinematic aesthetic music edit trending reels #shorts",
        "romantic aesthetic song chorus lyrics reels #shorts",
        "trending phonk electronic aesthetic edit #shorts",
        "iconic pop chorus best part aesthetic #shorts",
        "late night chill aesthetic song lyrics reels #shorts",
        "viral r&b soul song best part edit #shorts",
        "popular bangla aesthetic song lyrics reels #shorts",
        "lofi aesthetic song lyrics rain vibe #shorts",
        "sad emotional lyric mix song best part #shorts",
        "dreamy bedroom pop song lyrics aesthetic #shorts",
        "hindi lofi slowed reverb song chorus #shorts",
        "melodic guitar solo song highlight aesthetic #shorts",
        "trending kpop aesthetic vocal best part #shorts",
        "chill sunset drive song lyrics reels #shorts",
        "soulful piano ballad best part singing #shorts",
        "vintage classic song slowed reverb edit #shorts",
        "aesthetic anime lofi song lyrics edit #shorts",
        "punjabi chill aesthetic song lyrics reels #shorts",
        "late night headphones aesthetic lyrics song #shorts"
    );

    public static String normalizeShortTitleKey(String raw) {
        if (raw == null) return "";
        String cleaned = raw.toLowerCase(Locale.US)
            .replaceAll("[^\\p{L}\\p{N}\\s]", " ")
            .replaceAll("\\b(shorts?|reels?|aesthetic|lyrics?|lyric|edit|edits|viral|trending|status|whatsapp|slowed|reverb|lofi|lo-fi|song|songs|music|best|part|full|hd|4k|video|audio|official|instagram|yt|youtube|mix|mashup|vibe|vibes)\\b", " ")
            .replaceAll("\\s+", " ").trim();
        return cleaned.length() > 48 ? cleaned.substring(0, 48) : cleaned;
    }

    public static boolean isFuzzyDuplicateShort(String candidateTitleKey, Set<String> seenKeys) {
        if (candidateTitleKey == null || candidateTitleKey.length() < 4 || seenKeys == null || seenKeys.isEmpty()) return false;
        if (seenKeys.contains(candidateTitleKey)) return true;
        Set<String> candWords = new HashSet<>();
        for (String w : candidateTitleKey.split("\\s+")) {
            if (w.length() >= 3) candWords.add(w);
        }
        if (candWords.isEmpty()) return false;
        for (String existing : seenKeys) {
            if (existing == null || existing.length() < 4) continue;
            if (candidateTitleKey.length() >= 8 && existing.length() >= 8
                && (candidateTitleKey.contains(existing) || existing.contains(candidateTitleKey))) {
                return true;
            }
            Set<String> exWords = new HashSet<>();
            for (String w : existing.split("\\s+")) {
                if (w.length() >= 3) exWords.add(w);
            }
            if (exWords.isEmpty()) continue;
            int overlap = 0;
            for (String w : candWords) if (exWords.contains(w)) overlap++;
            int denom = Math.min(candWords.size(), exWords.size());
            if (denom >= 2 && ((double) overlap / denom) >= 0.6) return true;
        }
        return false;
    }

    public JSONArray fetchShortsPage(String customQ, int page, Set<String> excludeIds) {
        return fetchShortsPage(customQ, page, 0, excludeIds, null);
    }

    public JSONArray fetchShortsPage(String customQ, int page, int seed, Set<String> excludeIds, Set<String> excludeTitles) {
        String cleanQ = trim(customQ);
        int safePage = Math.max(0, page);
        int safeSeed = Math.max(0, seed);
        List<String> queries = new ArrayList<>();
        if (!cleanQ.isEmpty()) {
            String[] suffixes = new String[]{
                "aesthetic song best part reels #shorts",
                "viral song lyrics edit #shorts",
                "most popular song highlight #shorts",
                "slowed reverb aesthetic edit #shorts"
            };
            queries.add(cleanQ + " " + suffixes[(safePage + safeSeed) % suffixes.length]);
            queries.add(cleanQ + " " + suffixes[(safePage + safeSeed + 1) % suffixes.length]);
        } else {
            List<String> qPool = new ArrayList<>(CURATED_VIRAL_SHORT_QUERIES);
            try {
                JSONArray artists = readJsonArray(artistsFile);
                if (artists.length() > 0) {
                    String topArtist = trim(artists.getJSONObject((safePage + safeSeed) % artists.length()).optString("name", ""));
                    if (!topArtist.isEmpty()) qPool.add(0, topArtist + " best part aesthetic lyrics song #shorts");
                }
            } catch (Exception ignored) {}
            int offset = ((safePage * 3) + (safeSeed * 5)) % qPool.size();
            queries.add(qPool.get(offset));
            queries.add(qPool.get((offset + 1) % qPool.size()));
            queries.add(qPool.get((offset + 7) % qPool.size()));
        }

        List<Future<JSONArray>> futures = new ArrayList<>();
        for (final String qStr : queries) {
            if (pool != null) {
                futures.add(pool.submit(() -> searchYouTubeShorts(qStr, 22)));
            }
        }

        List<JSONObject> merged = new ArrayList<>();
        Set<String> seen = new HashSet<>();
        if (excludeIds != null) seen.addAll(excludeIds);
        Set<String> seenTitles = new HashSet<>();
        if (excludeTitles != null) {
            for (String et : excludeTitles) {
                String k = normalizeShortTitleKey(et);
                if (k.length() >= 4) seenTitles.add(k);
            }
        }
        Set<String> dislikedIds = getIdSet(readJsonArray(dislikedFile));
        for (Future<JSONArray> f : futures) {
            try {
                JSONArray arr = f.get(10, TimeUnit.SECONDS);
                if (arr != null) {
                    for (int i = 0; i < arr.length(); i++) {
                        JSONObject item = arr.optJSONObject(i);
                        if (item != null) {
                            String id = item.optString("id", "");
                            String tk = normalizeShortTitleKey(item.optString("title", ""));
                            if (!id.isEmpty() && !seen.contains(id) && !dislikedIds.contains(id)
                                && !isFuzzyDuplicateShort(tk, seenTitles)) {
                                seen.add(id);
                                if (tk.length() >= 4) seenTitles.add(tk);
                                merged.add(item);
                            }
                        }
                    }
                }
            } catch (Exception ignored) {}
        }
        merged.sort((a, b) -> Long.compare(b.optLong("score", 0), a.optLong("score", 0)));
        JSONArray resultArr = new JSONArray();
        for (int i = 0; i < Math.min(20, merged.size()); i++) resultArr.put(merged.get(i));

        // Pre-warm HLS manifests for first 4 clips so instant playback feels like Instagram/YouTube!
        if (pool != null) {
            for (int i = 0; i < Math.min(4, resultArr.length()); i++) {
                final String warmId = resultArr.optJSONObject(i) != null ? resultArr.optJSONObject(i).optString("id", "") : "";
                if (!warmId.isEmpty()) pool.execute(() -> fetchFilteredShortHlsMaster(warmId, false));
            }
        }
        return resultArr;
    }

    private void handleShortsFeed(Map<String, String> query, OutputStream out) throws Exception {
        String customQ = trim(query.get("q"));
        int page = parseInt(query.get("page"), 0);
        int seed = parseInt(query.get("seed"), 0);
        String excludeRaw = trim(query.get("exclude"));
        Set<String> excludeSet = new HashSet<>();
        if (!excludeRaw.isEmpty()) {
            for (String s : excludeRaw.split(",")) {
                String t = s.trim();
                if (!t.isEmpty()) excludeSet.add(t);
            }
        }
        String excludeTitlesRaw = trim(query.get("excludeTitles"));
        Set<String> excludeTitleSet = new HashSet<>();
        if (!excludeTitlesRaw.isEmpty()) {
            for (String s : excludeTitlesRaw.split("\\|\\|")) {
                String t = s.trim();
                if (!t.isEmpty()) excludeTitleSet.add(t);
            }
        }
        JSONArray resultArr = fetchShortsPage(customQ, page, seed, excludeSet, excludeTitleSet);
        JSONObject res = new JSONObject();
        res.put("shorts", resultArr);
        res.put("page", page);
        res.put("hasMore", true);
        sendJson(out, 200, res.toString());
    }

    private static long parseViewCountText(String raw) {
        if (raw == null || raw.isEmpty()) return 0;
        String lower = raw.toLowerCase(Locale.US).replace(",", "");
        java.util.regex.Matcher m = Pattern.compile("(\\d+(?:\\.\\d+)?)\\s*([kmb])?\\s*view").matcher(lower);
        if (!m.find()) return 0;
        try {
            double num = Double.parseDouble(m.group(1));
            String suf = m.group(2);
            if ("k".equals(suf)) num *= 1e3;
            else if ("m".equals(suf)) num *= 1e6;
            else if ("b".equals(suf)) num *= 1e9;
            return Math.round(num);
        } catch (Exception e) {
            return 0;
        }
    }

    private JSONArray searchYouTubeShorts(String query, int limit) {
        List<JSONObject> list = new ArrayList<>();
        try {
            JSONObject payload = new JSONObject();
            JSONObject ctx = new JSONObject();
            JSONObject client = new JSONObject();
            client.put("clientName", "WEB");
            client.put("clientVersion", "2.20250501.00.00");
            client.put("hl", "en");
            client.put("gl", "US");
            ctx.put("client", client);
            payload.put("context", ctx);
            payload.put("query", query);

            String resp = httpPostJson("https://www.youtube.com/youtubei/v1/search?prettyPrint=false",
                payload.toString(), WEB_UA, null);
            if (resp != null && !resp.isEmpty()) {
                JSONObject root = new JSONObject(resp);
                Set<String> seen = new HashSet<>();
                walkShortsNodes(root, list, seen, limit * 2);
            }
        } catch (Exception ignored) {}
        list.sort((a, b) -> Long.compare(b.optLong("score", 0), a.optLong("score", 0)));
        JSONArray clips = new JSONArray();
        for (int i = 0; i < Math.min(limit, list.size()); i++) clips.put(list.get(i));
        return clips;
    }

    private static String cleanShortTitle(String raw) {
        if (raw == null) return "";
        String cleaned = raw.replaceAll("#[a-zA-Z0-9_]+", "")
            .replaceAll("\\s*\\|\\s*$", "")
            .replaceAll("\\s+", " ")
            .trim();
        return cleaned.isEmpty() ? raw.trim() : cleaned;
    }

    private void walkShortsNodes(Object node, List<JSONObject> out, Set<String> seen, int limit) {
        if (node == null || out.size() >= limit) return;
        if (node instanceof JSONObject) {
            JSONObject obj = (JSONObject) node;
            if (obj.has("shortsLockupViewModel")) {
                JSONObject s = obj.optJSONObject("shortsLockupViewModel");
                if (s != null) {
                    String id = "";
                    JSONObject onTap = s.optJSONObject("onTap");
                    if (onTap != null) {
                        JSONObject ic = onTap.optJSONObject("innertubeCommand");
                        if (ic != null) {
                            JSONObject rwe = ic.optJSONObject("reelWatchEndpoint");
                            if (rwe != null) id = rwe.optString("videoId", "");
                        }
                    }
                    if (id.isEmpty()) {
                        id = s.optString("entityId", "").replaceFirst("^shorts-shelf-item-", "");
                    }
                    String orig = "";
                    String viewsText = "";
                    JSONObject om = s.optJSONObject("overlayMetadata");
                    if (om != null) {
                        JSONObject pt = om.optJSONObject("primaryText");
                        if (pt != null) orig = pt.optString("content", "");
                        JSONObject st = om.optJSONObject("secondaryText");
                        if (st != null) viewsText = st.optString("content", "");
                    }
                    if (orig.isEmpty()) orig = s.optString("accessibilityText", "");
                    if (viewsText.isEmpty()) viewsText = s.optString("accessibilityText", "");
                    addCuratedShortClip(out, seen, id, orig, "", 35, viewsText, true);
                }
                return;
            }
            if (obj.has("reelItemRenderer")) {
                JSONObject r = obj.optJSONObject("reelItemRenderer");
                if (r != null) {
                    String id = r.optString("videoId", "");
                    String orig = extractRunsText(r.optJSONObject("headline"));
                    String viewsText = extractRunsText(r.optJSONObject("viewCountText"));
                    addCuratedShortClip(out, seen, id, orig, "", 35, viewsText, true);
                }
                return;
            }
            if (obj.has("videoRenderer")) {
                JSONObject vr = obj.optJSONObject("videoRenderer");
                if (vr != null) {
                    String id = vr.optString("videoId", "");
                    int sec = parseDurationSec(extractRunsText(vr.optJSONObject("lengthText")));
                    if (sec >= 12 && sec <= 75) {
                        String orig = extractRunsText(vr.optJSONObject("title"));
                        String uploader = extractRunsText(vr.optJSONObject("ownerText"));
                        String viewsText = extractRunsText(vr.optJSONObject("viewCountText"));
                        if (viewsText.isEmpty()) viewsText = extractRunsText(vr.optJSONObject("shortViewCountText"));
                        addCuratedShortClip(out, seen, id, orig, uploader, sec, viewsText, false);
                    }
                }
                return;
            }
            JSONArray names = obj.names();
            if (names != null) {
                for (int i = 0; i < names.length() && out.size() < limit; i++) {
                    walkShortsNodes(obj.opt(names.optString(i)), out, seen, limit);
                }
            }
        } else if (node instanceof JSONArray) {
            JSONArray arr = (JSONArray) node;
            for (int i = 0; i < arr.length() && out.size() < limit; i++) {
                walkShortsNodes(arr.opt(i), out, seen, limit);
            }
        }
    }

    private void addCuratedShortClip(List<JSONObject> out, Set<String> seen, String id, String orig, String uploader, int sec, String viewsText, boolean isNativeShort) {
        if (id == null || id.length() != 11 || seen.contains(id)) return;
        if (orig == null || orig.trim().isEmpty() || SPAM_SHORT_RE.matcher(orig).find()) return;
        String rawTitle = cleanShortTitle(orig);
        if (rawTitle.isEmpty()) return;
        seen.add(id);
        try {
            long views = parseViewCountText(viewsText);
            long aestheticBoost = AESTHETIC_MUSIC_RE.matcher(orig).find() ? 250000L : 0L;
            long verticalBoost = isNativeShort ? 300000L : 0L;
            String viewsLabel = views >= 1_000_000L
                ? String.format(Locale.US, "%.1fM", views / 1_000_000.0)
                : (views >= 1_000L ? (Math.round(views / 1000.0) + "K") : "");

            String[] cleaned = cleanTrackInfo(rawTitle, uploader);
            String title = cleaned[0].isEmpty() ? rawTitle : cleaned[0];
            String artist = (cleaned[1].isEmpty() || "Unknown Artist".equalsIgnoreCase(cleaned[1])) ? "Aesthetic Cut" : cleaned[1];
            JSONObject clip = new JSONObject();
            clip.put("id", id);
            clip.put("title", title);
            clip.put("artist", artist);
            clip.put("duration", sec);
            clip.put("durationStr", formatDuration(sec));
            clip.put("thumbnail", "https://i.ytimg.com/vi/" + id + "/hqdefault.jpg");
            clip.put("views", views);
            clip.put("viewsLabel", viewsLabel);
            clip.put("score", views + aestheticBoost + verticalBoost);
            clip.put("isVertical", isNativeShort);
            clip.put("isShort", true);
            out.add(clip);
        } catch (Exception ignored) {}
    }

    public String fetchFilteredShortHlsMaster(String videoId, boolean forceRefresh) {
        ShortMediaInfo media = resolveShortMedia(videoId, forceRefresh);
        if (media == null || media.hlsManifestUrl == null || media.hlsManifestUrl.isEmpty()) return null;
        if (!forceRefresh && media.hlsPlaylistText != null && !media.hlsPlaylistText.isEmpty()) {
            return media.hlsPlaylistText;
        }
        try {
            byte[] bytes = httpGetBytes(media.hlsManifestUrl, VISIONOS_UA, 8000);
            if (bytes == null || bytes.length < 20) return null;
            String raw = new String(bytes, StandardCharsets.UTF_8);
            String[] lines = raw.split("\\r?\\n");
            StringBuilder out = new StringBuilder();
            boolean skipNextUri = false;
            Pattern resPat = Pattern.compile("RESOLUTION=(\\d+)x(\\d+)", Pattern.CASE_INSENSITIVE);
            for (String line : lines) {
                if (line.startsWith("#EXT-X-STREAM-INF:")) {
                    boolean isAvc = line.toLowerCase(Locale.US).contains("avc1.");
                    java.util.regex.Matcher m = resPat.matcher(line);
                    int minDim = 480;
                    if (m.find()) {
                        minDim = Math.min(Integer.parseInt(m.group(1)), Integer.parseInt(m.group(2)));
                    }
                    if (!isAvc || minDim < 240 || minDim > 1080) {
                        skipNextUri = true;
                        continue;
                    }
                    skipNextUri = false;
                    out.append(line).append('\n');
                } else if (skipNextUri) {
                    skipNextUri = false;
                } else {
                    out.append(line).append('\n');
                }
            }
            String filtered = out.toString();
            media.hlsPlaylistText = filtered.contains("#EXT-X-STREAM-INF:") ? filtered : raw;
            return media.hlsPlaylistText;
        } catch (Exception e) {
            return null;
        }
    }

    private void handleShortHls(Map<String, String> query, OutputStream out) throws Exception {
        String videoId = trim(query.get("id"));
        if (videoId.length() != 11) {
            sendText(out, 400, "Bad Request", "text/plain", "Invalid short id");
            return;
        }
        String prewarm = trim(query.get("prewarm"));
        if (!prewarm.isEmpty() && pool != null) {
            int cnt = 0;
            for (String nid : prewarm.split(",")) {
                final String t = nid.trim();
                if (t.length() == 11 && cnt++ < 3) {
                    pool.execute(() -> fetchFilteredShortHlsMaster(t, false));
                }
            }
        }
        boolean forceRef = "1".equals(trim(query.get("refresh"))) || "true".equalsIgnoreCase(trim(query.get("refresh")));
        String manifest = fetchFilteredShortHlsMaster(videoId, forceRef);
        if (manifest == null) manifest = fetchFilteredShortHlsMaster(videoId, true);
        if (manifest == null) {
            sendText(out, 502, "Bad Gateway", "text/plain", "Short HLS unavailable");
            return;
        }
        sendText(out, 200, "OK", "application/vnd.apple.mpegurl", manifest);
    }

    public String getShortHlsLocalUrl(String videoId, List<String> nextIds) {
        StringBuilder sb = new StringBuilder("http://127.0.0.1:").append(boundPort).append("/api/short-hls.m3u8?id=").append(videoId);
        if (nextIds != null && !nextIds.isEmpty()) {
            sb.append("&prewarm=");
            for (int i = 0; i < Math.min(2, nextIds.size()); i++) {
                if (i > 0) sb.append(',');
                sb.append(nextIds.get(i));
            }
        }
        return sb.toString();
    }

    private ShortMediaInfo resolveShortMedia(String videoId, boolean forceRefresh) {
        if (!forceRefresh) {
            CacheEntry<ShortMediaInfo> cached = shortMediaCache.get(videoId);
            if (cached != null && System.currentTimeMillis() - cached.time < 45L * 60L * 1000L) {
                return cached.value;
            }
        }
        try {
            String visitorId = getVisitorId(forceRefresh);
            JSONObject payload = new JSONObject();
            payload.put("videoId", videoId);
            payload.put("contentCheckOk", true);
            payload.put("racyCheckOk", true);

            JSONObject ctx = new JSONObject();
            JSONObject client = new JSONObject();
            client.put("clientName", "VISIONOS");
            client.put("clientVersion", "1.02");
            client.put("deviceMake", "Apple");
            client.put("deviceModel", "RealityDevice17,1");
            client.put("userAgent", VISIONOS_UA);
            client.put("osName", "visionOS");
            client.put("osVersion", "26.5.23O471");
            client.put("hl", "en");
            client.put("timeZone", "UTC");
            client.put("utcOffsetMinutes", 0);
            if (!visitorId.isEmpty()) client.put("visitorData", visitorId);
            ctx.put("client", client);
            payload.put("context", ctx);

            Map<String, String> extraHeaders = new HashMap<>();
            extraHeaders.put("X-Youtube-Client-Name", "101");
            extraHeaders.put("X-Youtube-Client-Version", "1.02");
            extraHeaders.put("Origin", "https://www.youtube.com");
            if (!visitorId.isEmpty()) extraHeaders.put("X-Goog-Visitor-Id", visitorId);

            String resp = httpPostJson("https://www.youtube.com/youtubei/v1/player?prettyPrint=false",
                payload.toString(), VISIONOS_UA, extraHeaders);
            if (resp == null || resp.isEmpty()) return null;

            JSONObject root = new JSONObject(resp);
            JSONObject sd = root.optJSONObject("streamingData");
            if (sd == null) return null;

            String hlsManifestUrl = sd.optString("hlsManifestUrl", "");
            JSONArray adaptive = sd.optJSONArray("adaptiveFormats");
            JSONArray formats = sd.optJSONArray("formats");

            List<JSONObject> avcVids = new ArrayList<>();
            List<JSONObject> mp4Vids = new ArrayList<>();
            List<JSONObject> mp4Auds = new ArrayList<>();
            if (adaptive != null) {
                for (int i = 0; i < adaptive.length(); i++) {
                    JSONObject f = adaptive.optJSONObject(i);
                    if (f == null || f.optString("url", "").isEmpty()) continue;
                    String mime = f.optString("mimeType", "");
                    if (mime.startsWith("video/mp4")) {
                        mp4Vids.add(f);
                        if (mime.contains("avc1")) avcVids.add(f);
                    } else if (mime.startsWith("audio/mp4")) {
                        mp4Auds.add(f);
                    }
                }
            }

            List<JSONObject> vidPool = !avcVids.isEmpty() ? avcVids : mp4Vids;
            JSONObject chosenVid = pickByItag(vidPool, new int[]{ 135, 134, 136, 298 });
            if (chosenVid == null && !vidPool.isEmpty()) {
                vidPool.sort((a, b) -> Integer.compare(a.optInt("height", 9999), b.optInt("height", 9999)));
                chosenVid = vidPool.get(0);
            }
            if (chosenVid == null && formats != null) {
                for (int i = 0; i < formats.length(); i++) {
                    JSONObject f = formats.optJSONObject(i);
                    if (f != null && !f.optString("url", "").isEmpty()) { chosenVid = f; break; }
                }
            }
            if (chosenVid == null && hlsManifestUrl.isEmpty()) return null;

            JSONObject chosenAud = pickByItag(mp4Auds, new int[]{ 140, 139 });
            if (chosenAud == null && !mp4Auds.isEmpty()) chosenAud = mp4Auds.get(0);
            if (chosenAud == null) chosenAud = chosenVid;

            String vMimeRaw = chosenVid != null ? chosenVid.optString("mimeType", "video/mp4") : "video/mp4";
            String vMime = vMimeRaw.contains(";") ? vMimeRaw.substring(0, vMimeRaw.indexOf(';')).trim() : vMimeRaw;
            long vLen = 0;
            if (chosenVid != null) try { vLen = Long.parseLong(chosenVid.optString("contentLength", "0")); } catch (NumberFormatException ignored) {}

            String aMimeRaw = chosenAud != null ? chosenAud.optString("mimeType", "audio/mp4") : "audio/mp4";
            String aMime = aMimeRaw.contains(";") ? aMimeRaw.substring(0, aMimeRaw.indexOf(';')).trim() : aMimeRaw;
            long aLen = 0;
            if (chosenAud != null) try { aLen = Long.parseLong(chosenAud.optString("contentLength", "0")); } catch (NumberFormatException ignored) {}

            int w = chosenVid != null ? chosenVid.optInt("width", 0) : 0;
            int h = chosenVid != null ? chosenVid.optInt("height", 0) : 0;
            ShortMediaInfo info = new ShortMediaInfo(
                hlsManifestUrl, w, h,
                chosenVid != null ? chosenVid.optString("url", "") : "", vLen, vMime,
                chosenAud != null ? chosenAud.optString("url", "") : "", aLen, aMime
            );
            shortMediaCache.put(videoId, new CacheEntry<>(info));
            return info;
        } catch (Exception e) {
            return null;
        }
    }

    private static JSONObject pickByItag(List<JSONObject> list, int[] preferred) {
        for (int itag : preferred) {
            for (JSONObject f : list) {
                if (f.optInt("itag", -1) == itag) return f;
            }
        }
        return null;
    }

    private void handleShortMediaProxy(String method, Map<String, String> query, Map<String, String> headers, boolean isVideo, OutputStream out) throws Exception {
        String id = trim(query.get("id"));
        if (id.isEmpty()) {
            sendText(out, 400, "Bad Request", "text/plain", "Missing id");
            return;
        }
        String rangeHeader = headers.get("range");
        for (int attempt = 0; attempt < 2; attempt++) {
            ShortMediaInfo media = resolveShortMedia(id, attempt > 0);
            if (media == null) break;
            String targetUrl = isVideo ? media.videoUrl : media.audioUrl;
            long contentLen = isVideo ? media.videoLen : media.audioLen;
            String defaultMime = isVideo ? media.videoMime : media.audioMime;

            String effectiveRange = rangeHeader;
            if (!"HEAD".equals(method) && contentLen > 0) {
                final long maxChunk = 512L * 1024L;
                if (effectiveRange != null && effectiveRange.startsWith("bytes=")) {
                    String spec = effectiveRange.substring(6).trim();
                    int dash = spec.indexOf('-');
                    if (dash >= 0) {
                        try {
                            long start = Long.parseLong(spec.substring(0, dash).trim());
                            String endPart = spec.substring(dash + 1).trim();
                            if (endPart.isEmpty()) {
                                long end = Math.min(contentLen - 1, start + maxChunk - 1);
                                effectiveRange = "bytes=" + start + "-" + end;
                            } else {
                                long reqEnd = Long.parseLong(endPart);
                                if (reqEnd - start + 1 > maxChunk * 2) {
                                    long end = Math.min(contentLen - 1, start + maxChunk - 1);
                                    effectiveRange = "bytes=" + start + "-" + end;
                                }
                            }
                        } catch (NumberFormatException ignored) {}
                    }
                } else {
                    long end = Math.min(contentLen - 1, maxChunk - 1);
                    effectiveRange = "bytes=0-" + end;
                }
            }

            HttpURLConnection conn = null;
            try {
                conn = (HttpURLConnection) new URL(targetUrl).openConnection();
                conn.setRequestMethod("HEAD".equals(method) ? "HEAD" : "GET");
                conn.setConnectTimeout(12000);
                conn.setReadTimeout(20000);
                conn.setInstanceFollowRedirects(true);
                conn.setRequestProperty("User-Agent", VISIONOS_UA);
                if (effectiveRange != null && !effectiveRange.isEmpty()) {
                    conn.setRequestProperty("Range", effectiveRange);
                }
                int code = conn.getResponseCode();
                if ((code == 403 || code == 410) && attempt == 0) {
                    shortMediaCache.remove(id);
                    conn.disconnect();
                    continue;
                }
                String cType = conn.getContentType();
                if (cType == null || cType.isEmpty()) cType = defaultMime;
                String cRange = conn.getHeaderField("Content-Range");
                long respLen = conn.getContentLengthLong();

                StringBuilder hdr = new StringBuilder();
                hdr.append("HTTP/1.1 ").append(code).append(code == 206 ? " Partial Content\r\n" : " OK\r\n");
                hdr.append("Content-Type: ").append(cType).append("\r\n");
                hdr.append("Accept-Ranges: bytes\r\n");
                hdr.append("Access-Control-Allow-Origin: *\r\n");
                hdr.append("Cache-Control: no-store\r\n");
                if (cRange != null) hdr.append("Content-Range: ").append(cRange).append("\r\n");
                if (respLen >= 0) hdr.append("Content-Length: ").append(respLen).append("\r\n");
                hdr.append("Connection: close\r\n\r\n");
                out.write(hdr.toString().getBytes(StandardCharsets.US_ASCII));
                if (!"HEAD".equals(method) && code >= 200 && code < 300) {
                    try (InputStream is = conn.getInputStream()) {
                        byte[] buf = new byte[32768];
                        int n;
                        while ((n = is.read(buf)) != -1) out.write(buf, 0, n);
                    }
                }
                out.flush();
                conn.disconnect();
                return;
            } catch (IOException e) {
                if (conn != null) conn.disconnect();
                return;
            }
        }
        sendText(out, 502, "Bad Gateway", "text/plain", "Short media unavailable");
    }

    // =========================================================================
    // QELORA Connect Remote Control (LAN IP, QR Pair Info, UDP Discovery, SSE)
    // =========================================================================
    private static String getLanIpAddress() {
        try {
            Enumeration<NetworkInterface> ifaces = NetworkInterface.getNetworkInterfaces();
            String fallback = null;
            while (ifaces != null && ifaces.hasMoreElements()) {
                NetworkInterface nif = ifaces.nextElement();
                if (!nif.isUp() || nif.isLoopback() || nif.isVirtual()) continue;
                Enumeration<InetAddress> addrs = nif.getInetAddresses();
                while (addrs.hasMoreElements()) {
                    InetAddress addr = addrs.nextElement();
                    if (addr instanceof Inet4Address && !addr.isLoopbackAddress()) {
                        String host = addr.getHostAddress();
                        if (host != null && (host.startsWith("192.168.") || host.startsWith("10.") || host.startsWith("172."))) {
                            return host;
                        }
                        if (fallback == null && host != null) fallback = host;
                    }
                }
            }
            if (fallback != null) return fallback;
        } catch (Throwable ignored) {}
        return "127.0.0.1";
    }

    private void handleRemoteInfo(OutputStream out) throws Exception {
        String ip = getLanIpAddress();
        String baseUrl = "http://" + ip + ":" + boundPort;
        JSONObject info = new JSONObject();
        info.put("app", "QELORA");
        info.put("deviceName", deviceName);
        info.put("platform", "android");
        info.put("ip", ip);
        info.put("port", boundPort);
        info.put("token", remoteToken);
        info.put("pairCode", remotePairCode);
        info.put("pairUrl", "qelora://connect?host=" + ip + ":" + boundPort + "&token=" + remoteToken);
        info.put("baseUrl", baseUrl);
        info.put("activeRemotes", remoteSseClients.size());
        sendJson(out, 200, info.toString());
    }

    private void handleRemoteDiscover(OutputStream out) throws Exception {
        JSONArray devices = new JSONArray();
        Set<String> seen = new HashSet<>();
        String myIp = getLanIpAddress();
        DatagramSocket sock = null;
        try {
            sock = new DatagramSocket();
            sock.setBroadcast(true);
            sock.setSoTimeout(300);
            byte[] probe = "QELORA_DISCOVER".getBytes(StandardCharsets.UTF_8);
            DatagramPacket pkt = new DatagramPacket(probe, probe.length, InetAddress.getByName("255.255.255.255"), DISCOVERY_PORT);
            sock.send(pkt);

            long deadline = System.currentTimeMillis() + 900;
            byte[] buf = new byte[2048];
            while (System.currentTimeMillis() < deadline) {
                try {
                    DatagramPacket resp = new DatagramPacket(buf, buf.length);
                    sock.receive(resp);
                    String str = new String(resp.getData(), 0, resp.getLength(), StandardCharsets.UTF_8).trim();
                    JSONObject dev = new JSONObject(str);
                    String ip = dev.optString("ip", resp.getAddress().getHostAddress());
                    if (ip.equals(myIp) && remoteToken.equals(dev.optString("token", ""))) continue;
                    String key = ip + ":" + dev.optInt("port", PORT);
                    if (!seen.contains(key)) {
                        seen.add(key);
                        dev.put("ip", ip);
                        if (!dev.has("baseUrl")) dev.put("baseUrl", "http://" + ip + ":" + dev.optInt("port", PORT));
                        devices.put(dev);
                    }
                } catch (SocketTimeoutException ignored) {
                } catch (Throwable ignored) {}
            }
        } catch (Throwable ignored) {
        } finally {
            if (sock != null) try { sock.close(); } catch (Throwable ignored) {}
        }
        JSONObject res = new JSONObject();
        res.put("devices", devices);
        sendJson(out, 200, res.toString());
    }

    private void handleRemoteSync(String bodyStr, OutputStream out) throws Exception {
        JSONObject next = safeJsonObj(bodyStr);
        next.put("updatedAt", System.currentTimeMillis());
        remotePlaybackState = next;
        sendJson(out, 200, "{\"success\":true}");
    }

    private void handleRemoteCommand(String bodyStr, OutputStream out) throws Exception {
        JSONObject cmd = safeJsonObj(bodyStr);
        String token = trim(cmd.optString("token", ""));
        String code = trim(cmd.optString("pairCode", ""));
        boolean authorized = token.equals(remoteToken) || token.equals(remotePairCode) || code.equals(remotePairCode);
        if (!authorized) {
            sendJson(out, 403, "{\"success\":false,\"error\":\"Invalid pairing token or code\"}");
            return;
        }
        RemoteCommandListener listener = remoteCommandListener;
        if (listener != null) {
            try { listener.onRemoteCommand(cmd); } catch (Throwable ignored) {}
        }
        String eventPayload = "event: command\ndata: " + cmd.toString() + "\n\n";
        byte[] bytes = eventPayload.getBytes(StandardCharsets.UTF_8);
        for (OutputStream clientOut : remoteSseClients) {
            try {
                synchronized (clientOut) {
                    clientOut.write(bytes);
                    clientOut.flush();
                }
            } catch (Throwable e) {
                remoteSseClients.remove(clientOut);
            }
        }
        sendJson(out, 200, "{\"success\":true}");
    }

    // =========================================================================
    // Direct In-Process Java API for 100% Pure Native Zero-WebView Android UI
    // =========================================================================
    private final Set<String> activePreloads = Collections.newSetFromMap(new ConcurrentHashMap<>());

    public void preloadTracksAsync(List<String> ids, final String quality) {
        if (ids == null || pool == null) return;
        int count = 0;
        for (String raw : ids) {
            final String id = trim(raw);
            if (id.length() != 11 || count >= 2) continue;
            count++;
            File dl = getDownloadFile(id);
            File cf = new File(cacheDir, id + ".m4a");
            if ((dl.exists() && dl.length() > 10000) || (cf.exists() && cf.length() > 10000)) continue;
            if (!activePreloads.add(id)) continue;
            pool.execute(() -> {
                File tmp = new File(cacheDir, id + ".preloading.m4a");
                try {
                    StreamInfo info = resolveDirectStream(id, quality == null || quality.isEmpty() ? "low" : quality, false);
                    if (info == null || info.contentLength <= 0 || info.contentLength > 12L * 1024L * 1024L) return;
                    // Download cleanly in unthrottled 512KB burst chunks onto SSD cache for instant gapless transition!
                    long offset = 0;
                    final long chunk = 512L * 1024L;
                    try (FileOutputStream fos = new FileOutputStream(tmp)) {
                        while (offset < info.contentLength) {
                            long end = Math.min(info.contentLength - 1, offset + chunk - 1);
                            HttpURLConnection conn = (HttpURLConnection) new URL(info.url).openConnection();
                            conn.setConnectTimeout(10000);
                            conn.setReadTimeout(15000);
                            conn.setRequestProperty("User-Agent", info.userAgent);
                            conn.setRequestProperty("Range", "bytes=" + offset + "-" + end);
                            int code = conn.getResponseCode();
                            if (code != 200 && code != 206) { conn.disconnect(); throw new IOException("HTTP " + code); }
                            try (InputStream is = conn.getInputStream()) {
                                byte[] buf = new byte[32768];
                                int n;
                                while ((n = is.read(buf)) != -1) fos.write(buf, 0, n);
                            }
                            conn.disconnect();
                            offset = end + 1;
                        }
                    }
                    if (tmp.exists() && tmp.length() > 15000) {
                        if (cf.exists()) cf.delete();
                        tmp.renameTo(cf);
                    } else {
                        tmp.delete();
                    }
                } catch (Throwable ignored) {
                    if (tmp.exists()) tmp.delete();
                } finally {
                    activePreloads.remove(id);
                }
            });
        }
    }

    public String getTrackPlaybackDataSource(String id, String quality) {
        File dl = getDownloadFile(id);
        if (dl.exists() && dl.length() > 10000) return dl.getAbsolutePath();
        File cf = new File(cacheDir, id + ".m4a");
        if (cf.exists() && cf.length() > 10000) return cf.getAbsolutePath();
        String q = (quality == null || quality.isEmpty()) ? "low" : quality;
        return "http://127.0.0.1:" + boundPort + "/api/stream?id=" + id + "&quality=" + q;
    }

    public JSONObject fetchRecommendationsDirect(String mood, boolean forceRefresh) {
        try {
            ByteArrayOutputStream baos = new ByteArrayOutputStream();
            Map<String, String> q = new HashMap<>();
            q.put("mood", mood == null ? "made_for_you" : mood);
            if (forceRefresh) q.put("refresh", "1");
            handleRecommendations(q, baos);
            return parseHttpJsonBody(baos.toString("UTF-8"));
        } catch (Exception e) {
            return new JSONObject();
        }
    }

    public JSONObject fetchSimilarDirect(String id, String title, String artist, String searchQuery) {
        return fetchSimilarDirect(id, title, artist, searchQuery, null, null);
    }

    public JSONObject fetchSimilarDirect(String id, String title, String artist, String searchQuery,
                                         Collection<String> excludeIds, Collection<String> excludeTitles) {
        try {
            ByteArrayOutputStream baos = new ByteArrayOutputStream();
            Map<String, String> q = new HashMap<>();
            q.put("id", trim(id));
            q.put("title", trim(title));
            q.put("artist", trim(artist));
            q.put("query", trim(searchQuery));
            q.put("limit", "15");
            if (excludeIds != null && !excludeIds.isEmpty()) {
                q.put("exclude", String.join(",", excludeIds));
            }
            if (excludeTitles != null && !excludeTitles.isEmpty()) {
                q.put("excludeTitles", String.join("||", excludeTitles));
            }
            handleSimilar(q, baos);
            return parseHttpJsonBody(baos.toString("UTF-8"));
        } catch (Exception e) {
            return new JSONObject();
        }
    }

    public JSONObject fetchSmartShuffleDirect(String id, String title, String artist,
                                              Collection<String> excludeIds, Collection<String> excludeTitles, int limit) {
        try {
            ByteArrayOutputStream baos = new ByteArrayOutputStream();
            Map<String, String> q = new HashMap<>();
            q.put("id", trim(id));
            q.put("title", trim(title));
            q.put("artist", trim(artist));
            q.put("limit", String.valueOf(Math.max(4, Math.min(20, limit))));
            if (excludeIds != null && !excludeIds.isEmpty()) {
                q.put("exclude", String.join(",", excludeIds));
            }
            if (excludeTitles != null && !excludeTitles.isEmpty()) {
                q.put("excludeTitles", String.join("||", excludeTitles));
            }
            handleSmartShuffle(q, baos);
            return parseHttpJsonBody(baos.toString("UTF-8"));
        } catch (Exception e) {
            return new JSONObject();
        }
    }

    public JSONObject getAccountDirect() {
        synchronized (jsonLock) {
            return readJsonObject(accountFile);
        }
    }

    public JSONObject connectYouTubeDirect(String handle) {
        try {
            ByteArrayOutputStream baos = new ByteArrayOutputStream();
            JSONObject body = new JSONObject();
            body.put("handle", trim(handle));
            handleAccount("POST", body.toString(), baos);
            return parseHttpJsonBody(baos.toString("UTF-8"));
        } catch (Exception e) {
            return new JSONObject();
        }
    }

    public JSONObject disconnectYouTubeDirect() {
        try {
            ByteArrayOutputStream baos = new ByteArrayOutputStream();
            handleAccount("DELETE", "", baos);
            return parseHttpJsonBody(baos.toString("UTF-8"));
        } catch (Exception e) {
            return new JSONObject();
        }
    }

    public JSONObject fetchArtistDirect(String artistName) {
        try {
            ByteArrayOutputStream baos = new ByteArrayOutputStream();
            Map<String, String> q = new HashMap<>();
            q.put("name", trim(artistName));
            handleArtist(q, baos);
            return parseHttpJsonBody(baos.toString("UTF-8"));
        } catch (Exception e) {
            return new JSONObject();
        }
    }

    public JSONObject fetchLyricsDirect(String title, String artist) {
        try {
            ByteArrayOutputStream baos = new ByteArrayOutputStream();
            Map<String, String> q = new HashMap<>();
            q.put("title", trim(title));
            q.put("artist", trim(artist));
            handleLyrics(q, baos);
            return parseHttpJsonBody(baos.toString("UTF-8"));
        } catch (Exception e) {
            return new JSONObject();
        }
    }

    public JSONArray getFavoritesList() { synchronized (jsonLock) { return readJsonArray(favoritesFile); } }
    public JSONArray getHistoryList() { synchronized (jsonLock) { return readJsonArray(historyFile); } }
    public JSONArray getDownloadsList() { return getDownloadedTracks(); }
    public JSONArray getFollowedArtistsList() { synchronized (jsonLock) { return readJsonArray(artistsFile); } }

    public boolean isTrackLiked(String id) {
        if (id == null || id.isEmpty()) return false;
        JSONArray list = getFavoritesList();
        for (int i = 0; i < list.length(); i++) {
            JSONObject o = list.optJSONObject(i);
            if (o != null && id.equals(o.optString("id", ""))) return true;
        }
        return false;
    }

    public boolean toggleFavoriteDirect(JSONObject track) {
        if (track == null) return false;
        String id = track.optString("id", "");
        if (id.isEmpty()) return false;
        synchronized (jsonLock) {
            JSONArray list = readJsonArray(favoritesFile);
            boolean existed = false;
            JSONArray next = new JSONArray();
            for (int i = 0; i < list.length(); i++) {
                JSONObject item = list.optJSONObject(i);
                if (item != null && id.equals(item.optString("id", ""))) {
                    existed = true;
                } else if (item != null) {
                    next.put(item);
                }
            }
            if (!existed) {
                try {
                    JSONObject copy = new JSONObject(track.toString());
                    copy.put("addedAt", System.currentTimeMillis());
                    JSONArray prepended = new JSONArray();
                    prepended.put(copy);
                    for (int i = 0; i < next.length(); i++) prepended.put(next.get(i));
                    writeJson(favoritesFile, prepended.toString());
                    return true;
                } catch (Exception ignored) {}
            } else {
                writeJson(favoritesFile, next.toString());
                return false;
            }
        }
        return false;
    }

    public void recordHistoryDirect(JSONObject track) {
        if (track == null) return;
        String id = track.optString("id", "");
        if (id.isEmpty()) return;
        synchronized (jsonLock) {
            try {
                JSONArray list = readJsonArray(historyFile);
                JSONObject copy = new JSONObject(track.toString());
                copy.put("playedAt", System.currentTimeMillis());
                JSONArray next = new JSONArray();
                next.put(copy);
                for (int i = 0; i < list.length() && next.length() < 60; i++) {
                    JSONObject item = list.optJSONObject(i);
                    if (item != null && !id.equals(item.optString("id", ""))) next.put(item);
                }
                writeJson(historyFile, next.toString());
            } catch (Exception ignored) {}
        }
    }

    public boolean isTrackDownloadedPublic(String id) {
        return isTrackDownloaded(id);
    }

    public void startDownloadDirect(final JSONObject track, final Runnable onComplete) {
        if (track == null) return;
        final String id = track.optString("id", "");
        if (id.isEmpty() || isTrackDownloaded(id)) {
            if (onComplete != null) onComplete.run();
            return;
        }
        if (activeDownloads.add(id) && pool != null) {
            pool.execute(() -> {
                try {
                    performOfflineDownload(id, new JSONObject(track.toString()));
                } catch (Exception ignored) {}
                if (onComplete != null) onComplete.run();
            });
        }
    }

    public void removeDownloadDirect(String id) {
        if (id == null || id.isEmpty()) return;
        File f = getDownloadFile(id);
        if (f.exists()) f.delete();
        synchronized (jsonLock) {
            JSONArray list = readJsonArray(downloadsFile);
            JSONArray next = new JSONArray();
            for (int i = 0; i < list.length(); i++) {
                JSONObject item = list.optJSONObject(i);
                if (item != null && !id.equals(item.optString("id", ""))) next.put(item);
            }
            writeJson(downloadsFile, next.toString());
        }
    }

    public boolean isArtistFollowed(String artistName) {
        String clean = trim(artistName).replaceAll("(?i)\\s*-\\s*Topic$", "").trim();
        if (clean.isEmpty()) return false;
        JSONArray list = getFollowedArtistsList();
        for (int i = 0; i < list.length(); i++) {
            JSONObject a = list.optJSONObject(i);
            if (a != null && clean.equalsIgnoreCase(trim(a.optString("name", "")))) return true;
        }
        return false;
    }

    public JSONArray followArtistDirect(String name, String avatar) {
        try {
            ByteArrayOutputStream baos = new ByteArrayOutputStream();
            JSONObject body = new JSONObject();
            body.put("name", trim(name));
            body.put("avatar", trim(avatar));
            handleFollowedArtists("POST", Collections.emptyMap(), body.toString(), baos);
            JSONObject resp = parseHttpJsonBody(baos.toString("UTF-8"));
            JSONArray arr = resp.optJSONArray("artists");
            return arr != null ? arr : getFollowedArtistsList();
        } catch (Exception e) {
            return getFollowedArtistsList();
        }
    }

    public JSONArray unfollowArtistDirect(String name) {
        try {
            ByteArrayOutputStream baos = new ByteArrayOutputStream();
            Map<String, String> q = new HashMap<>();
            q.put("name", trim(name));
            handleFollowedArtists("DELETE", q, "", baos);
            JSONObject resp = parseHttpJsonBody(baos.toString("UTF-8"));
            JSONArray arr = resp.optJSONArray("artists");
            return arr != null ? arr : getFollowedArtistsList();
        } catch (Exception e) {
            return getFollowedArtistsList();
        }
    }

    public JSONArray shuffleFollowedArtistsDirect() {
        try {
            ByteArrayOutputStream baos = new ByteArrayOutputStream();
            handleFollowedArtistsShuffle(baos);
            JSONObject resp = parseHttpJsonBody(baos.toString("UTF-8"));
            JSONArray arr = resp.optJSONArray("tracks");
            return arr != null ? arr : new JSONArray();
        } catch (Exception e) {
            return new JSONArray();
        }
    }

    public JSONObject getRemoteInfoDirect() {
        try {
            ByteArrayOutputStream baos = new ByteArrayOutputStream();
            handleRemoteInfo(baos);
            return parseHttpJsonBody(baos.toString("UTF-8"));
        } catch (Exception e) {
            return new JSONObject();
        }
    }

    public JSONArray discoverLanDevicesDirect() {
        try {
            ByteArrayOutputStream baos = new ByteArrayOutputStream();
            handleRemoteDiscover(baos);
            JSONObject resp = parseHttpJsonBody(baos.toString("UTF-8"));
            JSONArray arr = resp.optJSONArray("devices");
            return arr != null ? arr : new JSONArray();
        } catch (Exception e) {
            return new JSONArray();
        }
    }

    public void syncHostRemoteStateDirect(JSONObject stateObj) {
        if (stateObj == null) return;
        try { stateObj.put("updatedAt", System.currentTimeMillis()); } catch (Exception ignored) {}
        remotePlaybackState = stateObj;
    }

    public boolean sendLanRemoteCommand(String baseUrl, String token, String type, Object value) {
        try {
            JSONObject body = new JSONObject();
            body.put("token", token == null ? "" : token);
            body.put("type", type);
            if (value != null) body.put("value", value);
            String resp = httpPostJson(baseUrl + "/api/remote/command", body.toString(), "QELORA/2.1", null);
            return resp != null && resp.contains("true");
        } catch (Exception e) {
            return false;
        }
    }

    public JSONObject fetchLanRemoteState(String baseUrl) {
        try {
            byte[] data = httpGetBytes(baseUrl + "/api/remote/state", "QELORA/2.1", 3000);
            if (data != null && data.length > 2) return new JSONObject(new String(data, StandardCharsets.UTF_8));
        } catch (Exception ignored) {}
        return null;
    }

    public double getCacheSizeMb() {
        long bytes = 0;
        File[] files = cacheDir.listFiles();
        if (files != null) {
            for (File f : files) if (f.isFile()) bytes += f.length();
        }
        return Math.round((bytes / (1024.0 * 1024.0)) * 10.0) / 10.0;
    }

    public int clearCacheDirect() {
        int removed = 0;
        File[] files = cacheDir.listFiles();
        if (files != null) {
            for (File f : files) if (f.isFile() && f.delete()) removed++;
        }
        streamUrlCache.clear();
        searchCache.clear();
        return removed;
    }

    private static JSONObject parseHttpJsonBody(String rawHttp) {
        if (rawHttp == null) return new JSONObject();
        int idx = rawHttp.indexOf("\r\n\r\n");
        String body = idx >= 0 ? rawHttp.substring(idx + 4) : rawHttp;
        try { return new JSONObject(body.trim()); } catch (Exception e) { return new JSONObject(); }
    }

    private void handleRemoteEvents(Socket clientSocket, OutputStream out) throws Exception {
        try { clientSocket.setSoTimeout(0); } catch (Throwable ignored) {}
        String hdr = "HTTP/1.1 200 OK\r\n" +
            "Content-Type: text/event-stream; charset=utf-8\r\n" +
            "Cache-Control: no-cache\r\n" +
            "Connection: keep-alive\r\n" +
            "Access-Control-Allow-Origin: *\r\n\r\n" +
            ": connected\n\n";
        out.write(hdr.getBytes(StandardCharsets.UTF_8));
        out.flush();
        remoteSseClients.add(out);
        try {
            byte[] ping = ": keepalive\n\n".getBytes(StandardCharsets.UTF_8);
            while (running && !clientSocket.isClosed()) {
                Thread.sleep(15000);
                synchronized (out) {
                    out.write(ping);
                    out.flush();
                }
            }
        } catch (Throwable ignored) {
        } finally {
            remoteSseClients.remove(out);
        }
    }

    private static String trim(String s) {
        return s == null ? "" : s.trim();
    }

    private static int parseInt(String s, int def) {
        try { return Integer.parseInt(s); } catch (Exception e) { return def; }
    }
}

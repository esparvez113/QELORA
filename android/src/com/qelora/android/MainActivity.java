package com.qelora.android;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.ActivityManager;
import android.app.Dialog;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothGatt;
import android.bluetooth.BluetoothGattCallback;
import android.bluetooth.BluetoothGattCharacteristic;
import android.bluetooth.BluetoothGattService;
import android.bluetooth.BluetoothManager;
import android.bluetooth.BluetoothProfile;
import android.bluetooth.le.BluetoothLeScanner;
import android.bluetooth.le.ScanCallback;
import android.bluetooth.le.ScanFilter;
import android.bluetooth.le.ScanResult;
import android.bluetooth.le.ScanSettings;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.res.ColorStateList;
import android.content.res.Configuration;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Color;
import android.graphics.Insets;
import android.graphics.Matrix;
import android.graphics.SurfaceTexture;
import android.graphics.Typeface;
import android.graphics.drawable.ClipDrawable;
import android.graphics.drawable.Drawable;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.LayerDrawable;
import android.graphics.drawable.RippleDrawable;
import android.media.AudioDeviceCallback;
import android.media.AudioDeviceInfo;
import android.media.AudioManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.ParcelUuid;
import android.text.Editable;
import android.text.TextUtils;
import android.text.TextWatcher;
import android.transition.TransitionManager;
import android.util.LruCache;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.TextureView;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.animation.DecelerateInterpolator;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputMethodManager;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.HorizontalScrollView;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.SeekBar;
import android.widget.TextView;
import android.widget.Toast;
import android.window.OnBackInvokedCallback;
import android.window.OnBackInvokedDispatcher;

import androidx.media3.common.AudioAttributes;
import androidx.media3.common.C;
import androidx.media3.common.MediaItem;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.common.VideoSize;
import androidx.media3.datasource.DefaultHttpDataSource;
import androidx.media3.exoplayer.DefaultLoadControl;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.hls.HlsMediaSource;
import androidx.media3.exoplayer.upstream.DefaultLoadErrorHandlingPolicy;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * 100% Pure Native Zero-WebView QELORA Android App.
 * Runs completely independently with ZERO WebView, ZERO Chrome, and ZERO external browser dependency.
 * Native MediaPlayer + TextureView (single-stream HLS Shorts & gapless preloaded audio),
 * native AudioTrack ambient synthesizer, glassy full-capsule accent-free navbar with Apple SF icons,
 * top-middle glassy search bar, merged Heart library (Liked + Downloaded), AudioManager device picker,
 * and Bluetooth LE / LAN / QR QELORA Connect.
 */
public class MainActivity extends Activity implements NativeMediaController.Listener {
    private static final UUID QELORA_SERVICE_UUID = UUID.fromString("6E400001-B5A3-F393-E0A9-E50E24DCCA9E");
    private static final UUID QELORA_INFO_CHAR_UUID = UUID.fromString("6E400002-B5A3-F393-E0A9-E50E24DCCA9E");
    private static final UUID QELORA_CMD_CHAR_UUID = UUID.fromString("6E400003-B5A3-F393-E0A9-E50E24DCCA9E");
    private static final int REQ_NOTIFICATIONS = 101;
    private static final int REQ_BLE_PERMS = 102;
    private static final int REQ_CAMERA_PERMS = 103;

    // Theme Palette
    private boolean isDark = true;
    private String themePref = "system"; // "system" | "light" | "dark"
    private int cBg, cSurface, cCard, cText, cSub, cBorder, cAccent;
    private int cGlassBg, cGlassBorder, cGlassPill, cNavInactive;

    // Core Engines
    private LocalMusicServer engine;
    private NativeMediaController player;
    private AmbientAudioEngine ambientEngine;
    private AudioManager audioManager;
    private AudioDeviceCallback audioDeviceCallback;
    private SharedPreferences prefs;
    private final Handler ui = new Handler(Looper.getMainLooper());
    private final ExecutorService io = Executors.newCachedThreadPool();
    private final LruCache<String, Bitmap> imageCache = new LruCache<>(160);
    private boolean receiverRegistered = false;
    private Object backCallbackObj;

    // Navigation State
    private String activeTab = "home"; // home | search | shorts | artists | artist_detail | library | effects | settings
    private String prevTabBeforeSearch = "home";
    private String librarySubTab = "liked"; // liked | downloads
    private String activeBrowseMood = "made_for_you";
    private String activeArtistName = "";

    // Data Cache
    private List<JSONObject> homeTracks = new ArrayList<>();
    private List<JSONObject> browseTracks = new ArrayList<>();
    private List<JSONObject> searchTracks = new ArrayList<>();
    private JSONObject currentLyrics = new JSONObject();
    private String currentLyricsTrackId = "";

    // Shorts Native HLS Engine (Dual Google Media3 ExoPlayer Preload Pool + Pull-to-Refresh + 120Hz Swipe)
    private final List<JSONObject> shortsList = new ArrayList<>();
    private final LinkedHashSet<String> seenShortIds = new LinkedHashSet<>();
    private final Set<String> seenShortTitleKeys = new HashSet<>();
    private int shortsIndex = 0;
    private int shortsPage = 0;
    private int shortsRefreshSeed = 0;
    private boolean shortsLoadingMore = false;
    private boolean shortsMuted = false;
    private boolean shortsAutoScroll = true;
    private String shortsCustomQuery = "";
    private ExoPlayer shortsExo;
    private ExoPlayer shortsNextExo;
    private String shortsNextPreloadedId = "";
    private FrameLayout shortsCardFrame;
    private FrameLayout shortsPullBadge;
    private TextureView shortsTextureView;
    private volatile int shortsPlayToken = 0;
    private int shortsVideoW = 0, shortsVideoH = 0;
    private TextView shortsTitleTv, shortsArtistTv, shortsViewsTv, shortsLoadingTv;
    private ImageView shortsLikeIv, shortsMuteIv, shortsAutoIv, shortsTapIv;
    private ProgressBar shortsProgressBar;

    // In-place smooth UI containers (eliminates choppy full-view rebuilds!)
    private LinearLayout browseGridHost;
    private final Map<String, TextView> browseMoodPills = new LinkedHashMap<>();
    private boolean pendingQrScanAfterPerm = false;
    private Dialog activeConnectDialog;
    private final Runnable shortsProgressTick = new Runnable() {
        @Override
        public void run() {
            if ("shorts".equals(activeTab) && shortsExo != null && shortsProgressBar != null) {
                try {
                    if (shortsExo.isPlaying()) {
                        long d = shortsExo.getDuration();
                        long p = shortsExo.getCurrentPosition();
                        if (d > 0 && d != C.TIME_UNSET) shortsProgressBar.setProgress((int) ((p * 1000L) / d));
                    }
                } catch (Throwable ignored) {}
            }
            ui.postDelayed(this, 220);
        }
    };

    // Root Shell Views
    private FrameLayout rootShell;
    private View bottomChromeScrim;
    private LinearLayout topBar;
    private EditText topSearchEt;
    private TextView topSearchClearBtn;
    private ImageView topThemeBtn, topConnectBtn, topOutputBtn;
    private LinearLayout remoteBanner;
    private TextView remoteBannerTv;
    private FrameLayout contentHost;
    private LinearLayout miniPlayerBar;
    private ImageView miniCoverIv, miniLikeIv, miniPlayIv, miniPrevIv, miniNextIv;
    private TextView miniTitleTv, miniArtistTv;
    private ProgressBar miniProgressBar;
    private LinearLayout glassNavbar;
    private final Map<String, FrameLayout> navTabHolders = new LinkedHashMap<>();
    private final Map<String, ImageView> navTabIcons = new LinkedHashMap<>();
    private View effectsLiveDot;

    // Now Playing Dialog live refs
    private Dialog nowPlayingDialog;
    private ImageView npPlayIv, npLikeIv, npDownloadIv, npShuffleIv, npRepeatIv, npCoverIv;
    private TextView npTitleTv, npArtistTv, npCurTimeTv, npTotTimeTv, npLyricsTv;
    private SeekBar npSeekBar;
    private boolean npSeeking = false;

    // Audio Output + Bluetooth LE State
    private int manualSelectedAudioId = -1;
    private BluetoothLeScanner bleScanner;
    private ScanCallback bleScanCallback;
    private boolean isBleScanning = false;
    private boolean pendingBleScanAfterPerm = false;
    private BluetoothGatt activeGatt;
    private BluetoothGattCharacteristic cmdCharacteristic;
    private final Map<String, JSONObject> discoveredBle = new LinkedHashMap<>();
    private Runnable bleRefreshUiCallback;

    // Search debounce
    private Runnable searchDebounceRun;

    private final BroadcastReceiver mediaControlReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            if (intent == null || player == null) return;
            String cmd = intent.getStringExtra(MusicService.EXTRA_CMD);
            if (MusicService.CMD_PLAY_PAUSE.equals(cmd)) player.togglePlayPause();
            else if (MusicService.CMD_NEXT.equals(cmd)) player.playNext();
            else if (MusicService.CMD_PREV.equals(cmd)) player.playPrev();
        }
    };

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setVolumeControlStream(AudioManager.STREAM_MUSIC);
        prefs = getSharedPreferences("qelora_prefs", MODE_PRIVATE);
        audioManager = (AudioManager) getSystemService(Context.AUDIO_SERVICE);

        // 1. Boot self-contained local engine + native MediaPlayer + native AudioTrack ambient engine
        engine = MusicService.ensureServerStarted(this);
        player = new NativeMediaController(this, engine);
        player.setListener(this);
        player.setQuality(prefs.getString("quality", "low"));
        player.setAutoDownloadLiked(prefs.getBoolean("auto_dl_liked", true));
        shortsAutoScroll = prefs.getBoolean("shorts_autoscroll", true);
        shortsRefreshSeed = new java.util.Random().nextInt(32);
        String savedSeenShorts = prefs.getString("seen_short_ids", "");
        if (!savedSeenShorts.isEmpty()) {
            for (String s : savedSeenShorts.split(",")) {
                if (s.trim().length() == 11) seenShortIds.add(s.trim());
            }
        }
        String savedSeenTitles = prefs.getString("seen_short_titles", "");
        if (!savedSeenTitles.isEmpty()) {
            for (String s : savedSeenTitles.split("\\|\\|")) {
                if (s.trim().length() >= 4) seenShortTitleKeys.add(s.trim());
            }
        }
        ambientEngine = new AmbientAudioEngine();

        engine.setRemoteCommandListener(cmd -> player.handleIncomingRemoteCommand(cmd));
        player.setBleSender(new NativeMediaController.RemoteBleSender() {
            @Override public void send(String payload) { sendBleCommandInternal(payload); }
            @Override public void disconnect() { disconnectBleInternal(); }
        });

        try { startService(new Intent(this, MusicService.class)); } catch (Throwable ignored) {}

        if (Build.VERSION.SDK_INT >= 33) {
            if (checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, REQ_NOTIFICATIONS);
            }
        }

        // 2. Hydrate theme (System / Light / Dark + Android 12+ Material You theme color!)
        themePref = prefs.getString("theme", "system");
        resolveThemePalette();
        applySystemBarsTheme();

        // 3. Build 100% Native Android UI Shell (ZERO WebView!)
        buildNativeShell();
        setContentView(rootShell);

        // 4. Audio device watcher & Media controls & Back gesture
        if (audioManager != null) {
            audioDeviceCallback = new AudioDeviceCallback() {
                @Override public void onAudioDevicesAdded(AudioDeviceInfo[] addedDevices) {}
                @Override public void onAudioDevicesRemoved(AudioDeviceInfo[] removedDevices) {}
            };
            try { audioManager.registerAudioDeviceCallback(audioDeviceCallback, ui); } catch (Throwable ignored) {}
        }
        IntentFilter filter = new IntentFilter(MusicService.ACTION_MEDIA_CONTROL);
        if (Build.VERSION.SDK_INT >= 33) registerReceiver(mediaControlReceiver, filter, Context.RECEIVER_NOT_EXPORTED);
        else registerReceiver(mediaControlReceiver, filter);
        receiverRegistered = true;

        if (Build.VERSION.SDK_INT >= 33) {
            OnBackInvokedCallback cb = this::handleBackAction;
            backCallbackObj = cb;
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT, cb);
        }

        handleDeepLinkIntent(getIntent());
        ui.postDelayed(shortsProgressTick, 300);

        // 5. Render Home immediately & load personalized Daily Mix + Browse!
        switchTab("home");
        loadHomeAndBrowse("made_for_you", true);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleDeepLinkIntent(intent);
    }

    private void handleDeepLinkIntent(Intent intent) {
        if (intent == null) return;
        Uri data = intent.getData();
        if (data != null) {
            handleQrOrDeepLink(data.toString());
        }
    }

    private boolean handleQrOrDeepLink(String rawText) {
        if (rawText == null || rawText.trim().isEmpty()) return false;
        try {
            Uri uri = Uri.parse(rawText.trim());
            String scheme = uri.getScheme() != null ? uri.getScheme().toLowerCase(Locale.US) : "";
            String hostPort = null;
            String token = "";
            String name = "";
            if ("qelora".equals(scheme)) {
                hostPort = uri.getQueryParameter("host");
                token = uri.getQueryParameter("token") != null ? uri.getQueryParameter("token") : "";
                name = uri.getQueryParameter("name") != null ? uri.getQueryParameter("name") : "";
            } else if ("http".equals(scheme) || "https".equals(scheme)) {
                String h = uri.getHost();
                int p = uri.getPort();
                if (h != null && !h.isEmpty()) {
                    hostPort = p > 0 ? (h + ":" + p) : (h + ":54321");
                    token = uri.getQueryParameter("token") != null ? uri.getQueryParameter("token") : "";
                    name = uri.getQueryParameter("name") != null ? uri.getQueryParameter("name") : "";
                }
            }
            if (hostPort != null && !hostPort.isEmpty()) {
                String baseUrl = hostPort.startsWith("http") ? hostPort : ("http://" + hostPort);
                String label = !name.isEmpty() ? name : hostPort;
                player.connectLanRemote(label, baseUrl, token);
                if (activeConnectDialog != null && activeConnectDialog.isShowing()) {
                    try { activeConnectDialog.dismiss(); } catch (Throwable ignored) {}
                }
                return true;
            }
        } catch (Throwable ignored) {}
        return false;
    }

    // =========================================================================
    // Theme & Palette (Borderless Apple Tonal Layers + Dynamic Material You Accent)
    // =========================================================================
    private void resolveThemePalette() {
        boolean sysNight = (getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
        isDark = "dark".equals(themePref) || ("system".equals(themePref) && sysNight);

        int sysAccent = 0xFF28CD41;
        if (Build.VERSION.SDK_INT >= 31) {
            try { sysAccent = getResources().getColor(android.R.color.system_accent1_500, getTheme()); } catch (Throwable ignored) {}
        }
        cAccent = sysAccent;

        if (isDark) {
            cBg = 0xFF0C0C0F;
            cSurface = 0xFF1A1A20;
            cCard = 0xFF16161C;
            cText = 0xFFF5F5F7;
            cSub = 0xFF9E9EA8;
            cBorder = 0x00000000;      // Borderless clean tonal hierarchy (zero unnecessary stroke color!)
            cGlassBg = 0xD41D1D24;
            cGlassBorder = 0x00000000;
            cGlassPill = 0x26FFFFFF;
            cNavInactive = 0x8AF5F5F7;
        } else {
            cBg = 0xFFFFFFFF;
            cSurface = 0xFFF2F2F7;
            cCard = 0xFFF5F5F9;
            cText = 0xFF111114;
            cSub = 0xFF6E6E73;
            cBorder = 0x00000000;      // Borderless clean tonal hierarchy (zero unnecessary stroke color!)
            cGlassBg = 0xE6F4F4F9;
            cGlassBorder = 0x00000000;
            cGlassPill = 0xFFFFFFFF;
            cNavInactive = 0x80111114;
        }
    }

    private void applySystemBarsTheme() {
        Window win = getWindow();
        if (win != null) {
            win.setStatusBarColor(cBg);
            win.setNavigationBarColor(cBg);
            try { win.getDecorView().setBackgroundColor(cBg); } catch (Throwable ignored) {}
            if (Build.VERSION.SDK_INT >= 30) {
                WindowInsetsController ctrl = win.getInsetsController();
                if (ctrl != null) {
                    int mask = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
                    ctrl.setSystemBarsAppearance(isDark ? 0 : mask, mask);
                }
            }
        }
        try {
            if (Build.VERSION.SDK_INT >= 33) {
                setTaskDescription(new ActivityManager.TaskDescription.Builder().setLabel("QELORA").setPrimaryColor(cBg).build());
            }
        } catch (Throwable ignored) {}
    }

    private void setThemePreference(String newPref) {
        themePref = newPref;
        prefs.edit().putString("theme", newPref).apply();
        resolveThemePalette();
        applySystemBarsTheme();
        rebuildFullShellKeepingState();
    }

    private void rebuildFullShellKeepingState() {
        String curTab = activeTab;
        buildNativeShell();
        setContentView(rootShell);
        switchTab(curTab);
        onStateChanged();
    }

    // =========================================================================
    // Native UI Shell Builder (Top Glass Search + Content + Mini-Player + Glass Navbar)
    // =========================================================================
    private void buildNativeShell() {
        rootShell = new FrameLayout(this);
        rootShell.setBackgroundColor(cBg);
        rootShell.setOnApplyWindowInsetsListener((v, insets) -> {
            int l = 0, t = 0, r = 0, b = 0;
            if (Build.VERSION.SDK_INT >= 30) {
                Insets sys = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                l = sys.left; t = sys.top; r = sys.right; b = sys.bottom;
            } else {
                l = insets.getSystemWindowInsetLeft();
                t = insets.getSystemWindowInsetTop();
                r = insets.getSystemWindowInsetRight();
                b = insets.getSystemWindowInsetBottom();
            }
            v.setPadding(l, t, r, b);
            return insets;
        });

        // Main vertical stack: Top Bar + Remote Banner + Content Host
        LinearLayout mainCol = new LinearLayout(this);
        mainCol.setOrientation(LinearLayout.VERTICAL);
        rootShell.addView(mainCol, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        // 1. Top Bar with Centered Glassy Search Bar & Compact Right Action Icons
        topBar = new LinearLayout(this);
        topBar.setOrientation(LinearLayout.HORIZONTAL);
        topBar.setGravity(Gravity.CENTER_VERTICAL);
        topBar.setPadding(dp(14), dp(10), dp(12), dp(8));
        mainCol.addView(topBar, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        // Glassy Pill Search Bar (Top Middle!)
        LinearLayout glassSearch = new LinearLayout(this);
        glassSearch.setOrientation(LinearLayout.HORIZONTAL);
        glassSearch.setGravity(Gravity.CENTER_VERTICAL);
        glassSearch.setPadding(dp(12), 0, dp(8), 0);
        glassSearch.setBackground(roundRect(cGlassBg, dp(22), cGlassBorder, dp(1)));
        glassSearch.setElevation(dp(4));

        ImageView searchIv = new ImageView(this);
        searchIv.setImageDrawable(SfIcons.create(getResources(), "search", dp(16), cSub));
        glassSearch.addView(searchIv, new LinearLayout.LayoutParams(dp(16), dp(16)));

        topSearchEt = new EditText(this);
        topSearchEt.setHint("Search songs, artists...");
        topSearchEt.setHintTextColor(cSub);
        topSearchEt.setTextColor(cText);
        topSearchEt.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        topSearchEt.setBackground(null);
        topSearchEt.setSingleLine(true);
        topSearchEt.setImeOptions(EditorInfo.IME_ACTION_SEARCH);
        topSearchEt.setPadding(dp(8), dp(8), dp(6), dp(8));
        LinearLayout.LayoutParams etLp = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        glassSearch.addView(topSearchEt, etLp);

        topSearchClearBtn = new TextView(this);
        topSearchClearBtn.setText("✕");
        topSearchClearBtn.setTextColor(cSub);
        topSearchClearBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        topSearchClearBtn.setGravity(Gravity.CENTER);
        topSearchClearBtn.setVisibility(View.GONE);
        topSearchClearBtn.setOnClickListener(v -> {
            topSearchEt.setText("");
            hideKeyboard();
            if ("search".equals(activeTab)) switchTab(prevTabBeforeSearch);
        });
        glassSearch.addView(topSearchClearBtn, new LinearLayout.LayoutParams(dp(26), dp(26)));

        topSearchEt.setOnFocusChangeListener((v, hasFocus) -> {
            if (hasFocus && !"search".equals(activeTab)) {
                prevTabBeforeSearch = activeTab;
                switchTab("search");
            }
        });
        topSearchEt.setOnEditorActionListener((v, actionId, ev) -> {
            if (actionId == EditorInfo.IME_ACTION_SEARCH) {
                String q = topSearchEt.getText().toString().trim();
                if (!q.isEmpty()) {
                    hideKeyboard();
                    runSearch(q);
                }
                return true;
            }
            return false;
        });
        topSearchEt.addTextChangedListener(new TextWatcher() {
            @Override public void beforeTextChanged(CharSequence s, int start, int count, int after) {}
            @Override public void onTextChanged(CharSequence s, int start, int before, int count) {}
            @Override public void afterTextChanged(Editable s) {
                String q = s.toString().trim();
                topSearchClearBtn.setVisibility(q.isEmpty() ? View.GONE : View.VISIBLE);
                if (searchDebounceRun != null) ui.removeCallbacks(searchDebounceRun);
                if (q.isEmpty()) return;
                if (!"search".equals(activeTab)) {
                    prevTabBeforeSearch = activeTab;
                    switchTab("search");
                }
                searchDebounceRun = () -> runSearch(q);
                ui.postDelayed(searchDebounceRun, 380);
            }
        });

        topConnectBtn = makeCircleIconBtn("connect", dp(36), dp(17), v -> showConnectDialog());
        topOutputBtn = makeCircleIconBtn("headphones", dp(36), dp(17), v -> showAudioOutputDialog());
        topThemeBtn = makeCircleIconBtn(isDark ? "sun" : "moon", dp(34), dp(16), v -> setThemePreference(isDark ? "light" : "dark"));

        // Symmetrical Top Bar: [Connect]  [Centered Glassy Search Bar]  [Audio Output]
        addWithMargin(topBar, topConnectBtn, 0, 0, dp(8), 0);
        LinearLayout.LayoutParams searchLp = new LinearLayout.LayoutParams(0, dp(40), 1f);
        searchLp.rightMargin = dp(8);
        topBar.addView(glassSearch, searchLp);
        topBar.addView(topOutputBtn);

        // 2. Active Remote Control Banner (hidden until controlling another device)
        remoteBanner = new LinearLayout(this);
        remoteBanner.setOrientation(LinearLayout.HORIZONTAL);
        remoteBanner.setGravity(Gravity.CENTER_VERTICAL);
        remoteBanner.setPadding(dp(14), dp(8), dp(14), dp(8));
        remoteBanner.setBackgroundColor(cSurface);
        remoteBanner.setVisibility(View.GONE);
        remoteBannerTv = makeText("", 12.5f, true, cText);
        remoteBanner.addView(remoteBannerTv, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        TextView discBtn = makePillButton("Disconnect", cGlassPill, cText, v -> player.disconnectRemote());
        remoteBanner.addView(discBtn);
        mainCol.addView(remoteBanner, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        // 3. Main Content Viewport
        contentHost = new FrameLayout(this);
        mainCol.addView(contentHost, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));

        // 3.5 Smooth Bottom Fade Scrim behind Floating Mini-Player + Glassy Navbar
        bottomChromeScrim = new View(this);
        int bgRgb = cBg & 0x00FFFFFF;
        bottomChromeScrim.setBackground(new GradientDrawable(
            GradientDrawable.Orientation.TOP_BOTTOM,
            new int[]{ bgRgb, (0xCC << 24) | bgRgb, (0xFA << 24) | bgRgb }));
        FrameLayout.LayoutParams scrimLp = new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(164));
        scrimLp.gravity = Gravity.BOTTOM;
        rootShell.addView(bottomChromeScrim, scrimLp);

        // 4. Floating Mini-Player Bar (Hidden automatically on Shorts!)
        miniPlayerBar = new LinearLayout(this);
        miniPlayerBar.setOrientation(LinearLayout.VERTICAL);
        miniPlayerBar.setBackground(roundRect(cSurface, dp(20), cBorder, dp(1)));
        miniPlayerBar.setElevation(dp(8));
        miniPlayerBar.setClipToPadding(false);

        LinearLayout miniRow = new LinearLayout(this);
        miniRow.setOrientation(LinearLayout.HORIZONTAL);
        miniRow.setGravity(Gravity.CENTER_VERTICAL);
        miniRow.setPadding(dp(10), dp(8), dp(10), dp(6));
        miniPlayerBar.addView(miniRow, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        miniCoverIv = new ImageView(this);
        miniCoverIv.setScaleType(ImageView.ScaleType.CENTER_CROP);
        miniCoverIv.setBackground(roundRect(cCard, dp(10), 0, 0));
        miniCoverIv.setClipToOutline(true);
        miniRow.addView(miniCoverIv, new LinearLayout.LayoutParams(dp(44), dp(44)));

        LinearLayout miniMeta = new LinearLayout(this);
        miniMeta.setOrientation(LinearLayout.VERTICAL);
        miniMeta.setPadding(dp(10), 0, dp(8), 0);
        miniTitleTv = makeText("No track playing", 13.5f, true, cText);
        miniTitleTv.setSingleLine(true);
        miniTitleTv.setEllipsize(TextUtils.TruncateAt.END);
        miniArtistTv = makeText("QELORA", 11.5f, false, cSub);
        miniArtistTv.setSingleLine(true);
        miniArtistTv.setEllipsize(TextUtils.TruncateAt.END);
        miniMeta.addView(miniTitleTv);
        miniMeta.addView(miniArtistTv);
        miniMeta.setOnClickListener(v -> showNowPlayingDialog());
        miniCoverIv.setOnClickListener(v -> showNowPlayingDialog());
        miniRow.addView(miniMeta, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

        miniLikeIv = makePlainIconBtn("heart_outline", dp(34), dp(18), cSub, v -> {
            JSONObject t = player.getCurrentTrack();
            if (t != null) toggleLikeTrack(t);
        });
        miniPrevIv = makePlainIconBtn("prev", dp(32), dp(17), cText, v -> player.playPrev());
        miniPlayIv = new ImageView(this);
        miniPlayIv.setScaleType(ImageView.ScaleType.CENTER);
        miniPlayIv.setBackground(roundRect(cText, dp(20), 0, 0));
        miniPlayIv.setImageDrawable(SfIcons.create(getResources(), "play", dp(18), cBg));
        miniPlayIv.setOnClickListener(v -> player.togglePlayPause());
        miniNextIv = makePlainIconBtn("next", dp(32), dp(17), cText, v -> player.playNext());

        miniRow.addView(miniLikeIv);
        miniRow.addView(miniPrevIv);
        LinearLayout.LayoutParams playLp = new LinearLayout.LayoutParams(dp(38), dp(38));
        playLp.leftMargin = dp(4);
        playLp.rightMargin = dp(4);
        miniRow.addView(miniPlayIv, playLp);
        miniRow.addView(miniNextIv);

        miniProgressBar = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        miniProgressBar.setMax(1000);
        miniProgressBar.setProgress(0);
        miniProgressBar.setProgressDrawable(makeSleekProgressDrawable(cBorder, cText, dp(2)));
        LinearLayout.LayoutParams mpLp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(3));
        mpLp.setMargins(dp(14), 0, dp(14), dp(6));
        miniPlayerBar.addView(miniProgressBar, mpLp);

        FrameLayout.LayoutParams miniLp = new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        miniLp.gravity = Gravity.BOTTOM;
        miniLp.setMargins(dp(12), 0, dp(12), dp(80));
        rootShell.addView(miniPlayerBar, miniLp);

        // 5. Glassy Full-Capsule Rounded Accent-Free Floating Bottom Navbar (6 Apple SF Icons)
        glassNavbar = new LinearLayout(this);
        glassNavbar.setOrientation(LinearLayout.HORIZONTAL);
        glassNavbar.setGravity(Gravity.CENTER_VERTICAL);
        glassNavbar.setPadding(dp(8), dp(6), dp(8), dp(6));
        glassNavbar.setBackground(roundRect(cGlassBg, dp(999), cGlassBorder, dp(1)));
        glassNavbar.setElevation(dp(12));

        navTabHolders.clear();
        navTabIcons.clear();
        String[][] tabs = {
            {"home", "home"},
            {"shorts", "shorts"},
            {"artists", "artists"},
            {"library", "heart"},
            {"effects", "effects"},
            {"settings", "settings"}
        };
        for (int i = 0; i < tabs.length; i++) {
            if (i == 5) {
                View div = new View(this);
                div.setBackgroundColor(cBorder);
                LinearLayout.LayoutParams dlp = new LinearLayout.LayoutParams(dp(1), dp(22));
                dlp.leftMargin = dp(2);
                dlp.rightMargin = dp(2);
                glassNavbar.addView(div, dlp);
            }
            final String tabKey = tabs[i][0];
            final String iconKey = tabs[i][1];
            FrameLayout holder = new FrameLayout(this);
            ImageView iv = new ImageView(this);
            iv.setScaleType(ImageView.ScaleType.CENTER);
            iv.setImageDrawable(SfIcons.create(getResources(), iconKey, dp(20), cNavInactive));
            holder.addView(iv, new FrameLayout.LayoutParams(dp(24), dp(24), Gravity.CENTER));
            if ("effects".equals(tabKey)) {
                effectsLiveDot = new View(this);
                effectsLiveDot.setBackground(roundRect(cText, dp(4), 0, 0));
                effectsLiveDot.setVisibility(ambientEngine.hasAnyActive() ? View.VISIBLE : View.GONE);
                FrameLayout.LayoutParams dotLp = new FrameLayout.LayoutParams(dp(6), dp(6), Gravity.TOP | Gravity.END);
                dotLp.setMargins(0, dp(8), dp(12), 0);
                holder.addView(effectsLiveDot, dotLp);
            }
            holder.setOnClickListener(v -> {
                v.animate().scaleX(0.88f).scaleY(0.88f).setDuration(80).withEndAction(() ->
                    v.animate().scaleX(1f).scaleY(1f).setDuration(180).start()).start();
                switchTab(tabKey);
            });
            navTabHolders.put(tabKey, holder);
            navTabIcons.put(tabKey, iv);
            glassNavbar.addView(holder, new LinearLayout.LayoutParams(0, dp(46), 1f));
        }

        FrameLayout.LayoutParams navLp = new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(58));
        navLp.gravity = Gravity.BOTTOM;
        navLp.setMargins(dp(12), 0, dp(12), dp(12));
        rootShell.addView(glassNavbar, navLp);
    }

    private void updateNavbarVisuals() {
        String highlight = "artist_detail".equals(activeTab) ? "artists" : activeTab;
        for (Map.Entry<String, FrameLayout> entry : navTabHolders.entrySet()) {
            String key = entry.getKey();
            boolean active = key.equals(highlight);
            FrameLayout holder = entry.getValue();
            ImageView iv = navTabIcons.get(key);
            // Zero accent color on navbar — pure neutral monochrome frosted glass active pill!
            holder.setBackground(active ? roundRect(cGlassPill, dp(999), cGlassBorder, dp(1)) : null);
            String iconKey = "library".equals(key) ? "heart" : key;
            if (iv != null) {
                iv.setImageDrawable(SfIcons.create(getResources(), iconKey, dp(20), active ? cText : cNavInactive));
            }
        }
        if (effectsLiveDot != null) {
            effectsLiveDot.setVisibility(ambientEngine.hasAnyActive() ? View.VISIBLE : View.GONE);
        }
        // Hide bottom music play bar & scrim completely when viewing Shorts!
        boolean isShorts = "shorts".equals(activeTab);
        if (miniPlayerBar != null) {
            miniPlayerBar.setVisibility(isShorts ? View.GONE : View.VISIBLE);
        }
        if (bottomChromeScrim != null) {
            bottomChromeScrim.setVisibility(isShorts ? View.GONE : View.VISIBLE);
        }
    }

    // =========================================================================
    // View Router
    // =========================================================================
    private void switchTab(String tab) {
        if ("shorts".equals(activeTab) && !"shorts".equals(tab)) {
            pauseShortsPlayer();
        }
        boolean changed = !tab.equals(activeTab);
        activeTab = tab;
        updateNavbarVisuals();
        contentHost.removeAllViews();

        switch (tab) {
            case "home": renderHomeView(); break;
            case "search": renderSearchView(); break;
            case "shorts": renderShortsView(); break;
            case "artists": renderArtistsView(); break;
            case "artist_detail": renderArtistDetailView(activeArtistName); break;
            case "library": renderMergedLibraryView(); break;
            case "effects": renderEffectsView(); break;
            case "settings": renderSettingsView(); break;
        }
        if (changed && contentHost.getChildCount() > 0) {
            View child = contentHost.getChildAt(0);
            child.setAlpha(0f);
            child.setTranslationY(dp(10));
            child.animate()
                .alpha(1f)
                .translationY(0f)
                .setDuration(175)
                .setInterpolator(new DecelerateInterpolator(1.8f))
                .withLayer()
                .start();
        }
    }

    // =========================================================================
    // VIEW 1: HOME (Dynamic Daily Mix Hero + Made for you + Recently Played + Browse)
    // =========================================================================
    private void loadHomeAndBrowse(final String mood, final boolean forceRefresh) {
        loadHomeAndBrowse(mood, forceRefresh, false);
    }

    private void loadHomeAndBrowse(final String mood, final boolean forceRefresh, final boolean browseOnly) {
        activeBrowseMood = mood;
        io.execute(() -> {
            JSONObject resp = engine.fetchRecommendationsDirect(mood, forceRefresh);
            JSONArray secs = resp.optJSONArray("sections");
            List<JSONObject> fetched = new ArrayList<>();
            if (secs != null && secs.length() > 0) {
                JSONObject firstSec = secs.optJSONObject(0);
                JSONArray tracks = firstSec != null ? firstSec.optJSONArray("tracks") : null;
                if (tracks != null) {
                    for (int i = 0; i < tracks.length(); i++) {
                        JSONObject t = tracks.optJSONObject(i);
                        if (t != null) fetched.add(t);
                    }
                }
            }
            ui.post(() -> {
                if (!browseOnly && ("made_for_you".equals(mood) || homeTracks.isEmpty())) {
                    homeTracks = new ArrayList<>(fetched);
                    browseTracks = fetched.size() > 5 ? new ArrayList<>(fetched.subList(5, fetched.size())) : new ArrayList<>(fetched);
                    if ("home".equals(activeTab)) renderHomeView();
                } else {
                    browseTracks = new ArrayList<>(fetched);
                    if ("home".equals(activeTab)) {
                        if (browseGridHost != null && browseGridHost.isAttachedToWindow()) {
                            updateBrowseGridInPlace();
                        } else {
                            renderHomeView();
                        }
                    }
                }
            });
        });
    }

    private void updateBrowseGridInPlace() {
        if (browseGridHost == null) return;
        for (Map.Entry<String, TextView> e : browseMoodPills.entrySet()) {
            boolean sel = e.getKey().equals(activeBrowseMood);
            e.getValue().setBackground(rippleRoundRect(sel ? cText : cSurface, dp(999)));
            e.getValue().setTextColor(sel ? cBg : cText);
        }
        browseGridHost.removeAllViews();
        if (browseTracks.isEmpty()) {
            browseGridHost.addView(makeText("Loading " + activeBrowseMood.replace('_', ' ') + "...", 13f, false, cSub));
        } else {
            View grid = buildTwoColumnTrackGrid(browseTracks, "BROWSE");
            grid.setAlpha(0f);
            browseGridHost.addView(grid);
            grid.animate().alpha(1f).setDuration(180).withLayer().start();
        }
    }

    private void renderHomeView() {
        ScrollView sv = makeScrollContainer();
        LinearLayout col = makePageColumn();
        sv.addView(col);

        // Clean Header (Dark/Light Mode lives cleanly inside Settings)
        LinearLayout hdr = new LinearLayout(this);
        hdr.setOrientation(LinearLayout.HORIZONTAL);
        hdr.setGravity(Gravity.CENTER_VERTICAL);
        hdr.addView(makeTitle("Home"), new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        hdr.addView(makePillButton("Refresh", cSurface, cText, v -> {
            showToast("Refreshing your mix...");
            loadHomeAndBrowse("made_for_you", true, false);
        }));
        col.addView(hdr);

        // Dynamic Daily Mix Hero Banner
        JSONObject heroTrack = homeTracks.isEmpty() ? null : homeTracks.get(0);
        FrameLayout heroCard = new FrameLayout(this);
        heroCard.setBackground(roundRect(cCard, dp(22), cBorder, dp(1)));
        heroCard.setClipToOutline(true);
        ImageView heroBg = new ImageView(this);
        heroBg.setScaleType(ImageView.ScaleType.CENTER_CROP);
        if (heroTrack != null) loadImage(heroTrack.optString("thumbnail", ""), heroBg);
        heroCard.addView(heroBg, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(186)));

        View scrim = new View(this);
        scrim.setBackground(new GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM, new int[]{0x55000000, 0xCC0A0A0E}));
        heroCard.addView(scrim, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(186)));

        LinearLayout heroTextCol = new LinearLayout(this);
        heroTextCol.setOrientation(LinearLayout.VERTICAL);
        heroTextCol.setGravity(Gravity.BOTTOM);
        heroTextCol.setPadding(dp(18), dp(16), dp(18), dp(16));
        heroTextCol.addView(makeText("DAILY MIX · FOR YOU", 10.5f, true, 0xCCFFFFFF));
        TextView heroTitle = makeText(heroTrack != null ? heroTrack.optString("title", "Your Daily Mix") : "Loading Your Mix...", 20f, true, Color.WHITE);
        heroTitle.setMaxLines(2);
        heroTitle.setEllipsize(TextUtils.TruncateAt.END);
        heroTextCol.addView(heroTitle);
        TextView heroSub = makeText(heroTrack != null ? heroTrack.optString("artist", "QELORA") : "Tailored to your vibe", 12.5f, false, 0xD0FFFFFF);
        heroTextCol.addView(heroSub);
        TextView playMixBtn = makePillButton("▶  Play mix", cAccent, accentFg(), v -> {
            if (!homeTracks.isEmpty()) player.playTrack(homeTracks.get(0), homeTracks, "DAILY MIX", false, "");
        });
        LinearLayout.LayoutParams pmLp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        pmLp.topMargin = dp(10);
        heroTextCol.addView(playMixBtn, pmLp);
        heroCard.addView(heroTextCol, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(186)));
        heroCard.setOnClickListener(v -> {
            if (!homeTracks.isEmpty()) player.playTrack(homeTracks.get(0), homeTracks, "DAILY MIX", false, "");
        });
        addFullWidth(col, heroCard, 0, dp(12), 0, dp(20));

        // Made For You Horizontal Row
        col.addView(makeSectionHeading("Made for you"));
        HorizontalScrollView hScroll = new HorizontalScrollView(this);
        hScroll.setHorizontalScrollBarEnabled(false);
        LinearLayout hRow = new LinearLayout(this);
        hRow.setOrientation(LinearLayout.HORIZONTAL);
        hScroll.addView(hRow);
        if (homeTracks.isEmpty()) {
            hRow.addView(makeText("Loading songs for you...", 13f, false, cSub));
        } else {
            int max = Math.min(8, homeTracks.size());
            for (int i = 0; i < max; i++) {
                hRow.addView(buildSquareTrackCard(homeTracks.get(i), homeTracks, "DAILY MIX", dp(142)));
            }
        }
        addFullWidth(col, hScroll, 0, dp(10), 0, dp(20));

        // Recently Played (if any)
        JSONArray hist = engine.getHistoryList();
        if (hist.length() > 0) {
            col.addView(makeSectionHeading("Recently played"));
            List<JSONObject> histList = toList(hist);
            HorizontalScrollView rScroll = new HorizontalScrollView(this);
            rScroll.setHorizontalScrollBarEnabled(false);
            LinearLayout rRow = new LinearLayout(this);
            rRow.setOrientation(LinearLayout.HORIZONTAL);
            rScroll.addView(rRow);
            for (int i = 0; i < Math.min(8, histList.size()); i++) {
                rRow.addView(buildSquareTrackCard(histList.get(i), histList, "RECENTLY PLAYED", dp(126)));
            }
            addFullWidth(col, rScroll, 0, dp(10), 0, dp(20));
        }

        // Browse by Mood (FIXED — Always loads 12-18 tracks reliably!)
        col.addView(makeSectionHeading("Browse"));
        HorizontalScrollView moodScroll = new HorizontalScrollView(this);
        moodScroll.setHorizontalScrollBarEnabled(false);
        LinearLayout moodRow = new LinearLayout(this);
        moodRow.setOrientation(LinearLayout.HORIZONTAL);
        moodScroll.addView(moodRow);
        String[][] moods = {
            {"made_for_you", "For You"},
            {"trending", "Trending"},
            {"lofi_hindi", "Lofi Hindi"},
            {"lofi_bangla", "Lofi Bangla"},
            {"lofi_english", "Lofi English"},
            {"quran", "Quran"}
        };
        browseMoodPills.clear();
        for (String[] m : moods) {
            final String mKey = m[0];
            boolean sel = mKey.equals(activeBrowseMood);
            TextView pill = makePillButton(m[1], sel ? cText : cSurface, sel ? cBg : cText, v -> {
                activeBrowseMood = mKey;
                browseTracks = new ArrayList<>();
                updateBrowseGridInPlace();
                loadHomeAndBrowse(mKey, false, true);
            });
            browseMoodPills.put(mKey, pill);
            addWithMargin(moodRow, pill, 0, 0, dp(8), 0);
        }
        addFullWidth(col, moodScroll, 0, dp(10), 0, dp(12));

        browseGridHost = new LinearLayout(this);
        browseGridHost.setOrientation(LinearLayout.VERTICAL);
        addFullWidth(col, browseGridHost, 0, 0, 0, 0);
        updateBrowseGridInPlace();

        contentHost.removeAllViews();
        contentHost.addView(sv, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
    }

    // =========================================================================
    // VIEW 2: SEARCH (Driven by Top-Middle Glassy Search Bar!)
    // =========================================================================
    private void runSearch(final String query) {
        saveRecentSearch(query);
        io.execute(() -> {
            JSONArray res = engine.searchYouTube(query, 20, false);
            List<JSONObject> list = toList(res);
            ui.post(() -> {
                searchTracks = list;
                if ("search".equals(activeTab)) renderSearchView();
            });
        });
    }

    private void saveRecentSearch(String q) {
        String existing = prefs.getString("recent_searches", "Arijit Singh|The Weeknd|Slowed Reverb|Lofi Chill");
        List<String> items = new ArrayList<>();
        items.add(q);
        for (String s : existing.split("\\|")) {
            if (!s.trim().isEmpty() && !s.equalsIgnoreCase(q) && items.size() < 6) items.add(s.trim());
        }
        prefs.edit().putString("recent_searches", TextUtils.join("|", items)).apply();
    }

    private void renderSearchView() {
        ScrollView sv = makeScrollContainer();
        LinearLayout col = makePageColumn();
        sv.addView(col);

        col.addView(makeTitle("Search"));
        String curQ = topSearchEt != null ? topSearchEt.getText().toString().trim() : "";

        // Recent Search Pills
        HorizontalScrollView pScroll = new HorizontalScrollView(this);
        pScroll.setHorizontalScrollBarEnabled(false);
        LinearLayout pRow = new LinearLayout(this);
        pRow.setOrientation(LinearLayout.HORIZONTAL);
        pScroll.addView(pRow);
        String saved = prefs.getString("recent_searches", "Arijit Singh|The Weeknd|Slowed Reverb|Lofi Chill");
        for (String term : saved.split("\\|")) {
            final String t = term.trim();
            if (t.isEmpty()) continue;
            TextView chip = makePillButton(t, cSurface, cText, v -> {
                if (topSearchEt != null) {
                    topSearchEt.setText(t);
                    topSearchEt.setSelection(t.length());
                }
                hideKeyboard();
                runSearch(t);
            });
            addWithMargin(pRow, chip, 0, 0, dp(8), 0);
        }
        addWithMargin(col, pScroll, 0, dp(10), 0, dp(16));

        if (curQ.isEmpty()) {
            col.addView(makeText("Type in the glassy search bar above to find any song or artist.", 13.5f, false, cSub));
        } else if (searchTracks.isEmpty()) {
            col.addView(makeText("Searching for \"" + curQ + "\"...", 13.5f, false, cSub));
        } else {
            for (JSONObject track : searchTracks) {
                col.addView(buildTrackRow(track, searchTracks, "SEARCH", true, curQ));
            }
        }
        contentHost.removeAllViews();
        contentHost.addView(sv, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
    }

    // =========================================================================
    // VIEW 3: SHORTS (Dual-ExoPlayer Preload Pool, Icon-Only SF Rail,
    // Pull-to-Refresh, 120Hz Interactive Swipe Physics & Full-Clip HLS Playback)
    // =========================================================================
    private void renderShortsView() {
        player.pauseLocalForShorts();

        FrameLayout stage = new FrameLayout(this);
        stage.setBackgroundColor(cBg);
        stage.setPadding(dp(12), dp(2), dp(12), dp(78)); // Bottom play bar hidden; space cleanly above glassy navbar!

        // Vertical 9:16 Borderless Rounded Video Card
        shortsCardFrame = new FrameLayout(this);
        shortsCardFrame.setBackground(roundRect(0xFF0A0A0D, dp(26), 0, 0));
        shortsCardFrame.setClipToOutline(true);
        shortsCardFrame.setElevation(dp(8));

        shortsTextureView = new TextureView(this);
        shortsTextureView.addOnLayoutChangeListener((v, l, t, r, b, ol, ot, or, ob) -> applyShortVideoScaling());
        shortsTextureView.setSurfaceTextureListener(new TextureView.SurfaceTextureListener() {
            @Override
            public void onSurfaceTextureAvailable(SurfaceTexture st, int w, int h) {
                if (shortsExo != null) {
                    try { shortsExo.setVideoTextureView(shortsTextureView); } catch (Throwable ignored) {}
                }
                applyShortVideoScaling();
                if (shortsList.isEmpty()) loadShortsBatch("", 0, true, false);
                else playShortIndex(shortsIndex, 0);
            }
            @Override
            public void onSurfaceTextureSizeChanged(SurfaceTexture st, int w, int h) { applyShortVideoScaling(); }
            @Override
            public boolean onSurfaceTextureDestroyed(SurfaceTexture st) {
                releaseShortsPlayer();
                return true;
            }
            @Override public void onSurfaceTextureUpdated(SurfaceTexture st) {}
        });
        shortsCardFrame.addView(shortsTextureView, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        // Sleek Pull-to-Refresh Frosted Circular Spinner (Drag top-to-bottom like YouTube & Instagram!)
        shortsPullBadge = new FrameLayout(this);
        shortsPullBadge.setBackground(roundRect(0xBB16161B, dp(22), 0, 0));
        shortsPullBadge.setElevation(dp(8));
        shortsPullBadge.setAlpha(0f);
        shortsPullBadge.setScaleX(0.75f);
        shortsPullBadge.setScaleY(0.75f);
        ProgressBar pullSpin = new ProgressBar(this);
        pullSpin.setIndeterminateTintList(ColorStateList.valueOf(Color.WHITE));
        shortsPullBadge.addView(pullSpin, new FrameLayout.LayoutParams(dp(22), dp(22), Gravity.CENTER));
        FrameLayout.LayoutParams pullLp = new FrameLayout.LayoutParams(dp(44), dp(44), Gravity.TOP | Gravity.CENTER_HORIZONTAL);
        pullLp.topMargin = dp(18);

        // Loading badge
        shortsLoadingTv = makeText("Loading...", 12f, true, Color.WHITE);
        shortsLoadingTv.setBackground(roundRect(0x88000000, dp(999), 0, 0));
        shortsLoadingTv.setPadding(dp(14), dp(6), dp(14), dp(6));
        shortsCardFrame.addView(shortsLoadingTv, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER));

        // Tap Play/Pause center icon feedback
        shortsTapIv = new ImageView(this);
        shortsTapIv.setScaleType(ImageView.ScaleType.CENTER);
        shortsTapIv.setBackground(roundRect(0x88000000, dp(32), 0, 0));
        shortsTapIv.setAlpha(0f);
        shortsCardFrame.addView(shortsTapIv, new FrameLayout.LayoutParams(dp(64), dp(64), Gravity.CENTER));

        // Premium Borderless SF Icon-Only Vertical Right Action Rail (Zero Labels, Zero Counter!)
        LinearLayout rail = new LinearLayout(this);
        rail.setOrientation(LinearLayout.VERTICAL);
        rail.setGravity(Gravity.CENTER_HORIZONTAL);
        rail.setPadding(dp(4), 0, dp(12), dp(82));

        shortsLikeIv = addShortIconAction(rail, "heart", 0x6E121216, Color.WHITE, dp(12), v -> {
            JSONObject clip = getCurrentShort();
            if (clip != null) {
                boolean liked = toggleLikeTrack(clip);
                shortsLikeIv.setBackground(roundRect(liked ? 0x44FF2D55 : 0x6E121216, dp(23), 0, 0));
                shortsLikeIv.setImageDrawable(SfIcons.create(getResources(), "heart", dp(22), liked ? 0xFFFF2D55 : Color.WHITE));
                animateIconPop(shortsLikeIv);
            }
        });
        shortsMuteIv = addShortIconAction(rail, shortsMuted ? "mute" : "speaker", 0x6E121216, Color.WHITE, dp(12), v -> {
            shortsMuted = !shortsMuted;
            if (shortsExo != null) {
                try { shortsExo.setVolume(shortsMuted ? 0f : 1f); } catch (Throwable ignored) {}
            }
            shortsMuteIv.setImageDrawable(SfIcons.create(getResources(), shortsMuted ? "mute" : "speaker", dp(22), Color.WHITE));
            animateIconPop(shortsMuteIv);
        });
        shortsAutoIv = addShortIconAction(rail, shortsAutoScroll ? "autoscroll" : "autoscroll_loop",
            shortsAutoScroll ? 0x42FFFFFF : 0x6E121216, Color.WHITE, dp(12), v -> {
                shortsAutoScroll = !shortsAutoScroll;
                prefs.edit().putBoolean("shorts_autoscroll", shortsAutoScroll).apply();
                if (shortsExo != null) {
                    try { shortsExo.setRepeatMode(shortsAutoScroll ? Player.REPEAT_MODE_OFF : Player.REPEAT_MODE_ONE); } catch (Throwable ignored) {}
                }
                shortsAutoIv.setBackground(roundRect(shortsAutoScroll ? 0x42FFFFFF : 0x6E121216, dp(23), 0, 0));
                shortsAutoIv.setImageDrawable(SfIcons.create(getResources(), shortsAutoScroll ? "autoscroll" : "autoscroll_loop", dp(22), Color.WHITE));
                animateIconPop(shortsAutoIv);
                showToast(shortsAutoScroll ? "Auto-scroll: On" : "Auto-scroll: Off (Loop)");
            });
        addShortIconAction(rail, "music_note", 0x6E121216, Color.WHITE, dp(12), v -> {
            JSONObject clip = getCurrentShort();
            if (clip == null) return;
            animateIconPop(v);
            pauseShortsPlayer();
            String q = clip.optString("title", "") + " " + clip.optString("artist", "") + " full song";
            showToast("Finding full song...");
            io.execute(() -> {
                JSONArray found = engine.searchYouTube(q.trim(), 10, false);
                List<JSONObject> list = toList(found);
                if (!list.isEmpty()) {
                    ui.post(() -> {
                        switchTab("home");
                        player.playTrack(list.get(0), list, "FROM SHORTS", true, q);
                    });
                }
            });
        });
        addShortIconAction(rail, "artist_circle", 0x6E121216, Color.WHITE, dp(16), v -> {
            JSONObject clip = getCurrentShort();
            if (clip == null) return;
            animateIconPop(v);
            String artist = clip.optString("artist", "");
            if (artist.isEmpty() || "Aesthetic Cut".equalsIgnoreCase(artist)) artist = clip.optString("title", "").split("\\|")[0].trim();
            pauseShortsPlayer();
            openArtistPage(artist);
        });
        // Minimal Up / Down quick arrows (No #1 counter!)
        addShortIconAction(rail, "chevron_up", 0x55121216, Color.WHITE, dp(8), v -> {
            animateIconPop(v);
            if (shortsIndex > 0) animateAndSwitchShort(shortsIndex - 1, -1);
            else triggerShortsPullRefresh();
        });
        addShortIconAction(rail, "chevron_down", 0x55121216, Color.WHITE, 0, v -> {
            animateIconPop(v);
            advanceToNextShort();
        });

        shortsCardFrame.addView(rail, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM | Gravity.END));

        // Bottom Scrim Metadata + Progress Bar
        LinearLayout bottomScrim = new LinearLayout(this);
        bottomScrim.setOrientation(LinearLayout.VERTICAL);
        bottomScrim.setPadding(dp(16), dp(28), dp(76), dp(14));
        bottomScrim.setBackground(new GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM, new int[]{0x00000000, 0xCC000000}));

        shortsTitleTv = makeText("Loading curated Shorts...", 15.5f, true, Color.WHITE);
        shortsTitleTv.setMaxLines(2);
        shortsTitleTv.setEllipsize(TextUtils.TruncateAt.END);
        bottomScrim.addView(shortsTitleTv);

        LinearLayout subRow = new LinearLayout(this);
        subRow.setOrientation(LinearLayout.HORIZONTAL);
        subRow.setGravity(Gravity.CENTER_VERTICAL);
        shortsArtistTv = makeText("", 13f, false, 0xD9FFFFFF);
        subRow.addView(shortsArtistTv);
        shortsViewsTv = makeText("", 10.5f, true, 0xEEFFFFFF);
        shortsViewsTv.setBackground(roundRect(0x33FFFFFF, dp(999), 0, 0));
        shortsViewsTv.setPadding(dp(8), dp(2), dp(8), dp(2));
        shortsViewsTv.setVisibility(View.GONE);
        addWithMargin(subRow, shortsViewsTv, dp(8), 0, 0, 0);
        addWithMargin(bottomScrim, subRow, 0, dp(4), 0, dp(10));

        shortsProgressBar = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        shortsProgressBar.setMax(1000);
        shortsProgressBar.setProgressDrawable(makeSleekProgressDrawable(0x44FFFFFF, 0xFF28CD41, dp(2)));
        bottomScrim.addView(shortsProgressBar, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(3)));

        shortsCardFrame.addView(bottomScrim, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM));

        // Interactive 120Hz YouTube/Instagram Vertical Swipe + Pull-to-Refresh Gesture Physics!
        final float[] downRawY = {0f};
        final long[] downTime = {0L};
        final boolean[] dragging = {false};
        shortsTextureView.setOnTouchListener((v, ev) -> {
            int act = ev.getActionMasked();
            if (act == MotionEvent.ACTION_DOWN) {
                downRawY[0] = ev.getRawY();
                downTime[0] = System.currentTimeMillis();
                dragging[0] = false;
                shortsCardFrame.animate().cancel();
                return true;
            } else if (act == MotionEvent.ACTION_MOVE) {
                float dy = ev.getRawY() - downRawY[0];
                if (Math.abs(dy) > dp(8)) dragging[0] = true;
                if (dragging[0]) {
                    float damped = (dy > 0 && shortsIndex == 0) ? (dy * 0.42f) : (dy * 0.62f);
                    float maxD = dp(180);
                    damped = Math.max(-maxD, Math.min(maxD, damped));
                    shortsCardFrame.setTranslationY(damped);
                    float ratio = Math.min(1f, Math.abs(damped) / dp(240));
                    float sc = 1f - ratio * 0.035f;
                    shortsCardFrame.setScaleX(sc);
                    shortsCardFrame.setScaleY(sc);
                    // Pull-to-refresh circular frosted spinner smoothly reveals when pulling down at top!
                    if (dy > dp(16) && shortsIndex == 0 && shortsPullBadge != null) {
                        float p = Math.min(1f, (dy - dp(16)) / dp(72));
                        shortsPullBadge.setAlpha(p);
                        shortsPullBadge.setScaleX(0.75f + 0.25f * p);
                        shortsPullBadge.setScaleY(0.75f + 0.25f * p);
                        shortsPullBadge.setTranslationY(p * dp(18));
                    }
                }
                return true;
            } else if (act == MotionEvent.ACTION_UP || act == MotionEvent.ACTION_CANCEL) {
                float dy = ev.getRawY() - downRawY[0];
                if (dragging[0]) {
                    if (dy > dp(74) && shortsIndex == 0) {
                        // Pull-to-Refresh triggered!
                        shortsCardFrame.animate().translationY(0f).scaleX(1f).scaleY(1f).setDuration(240).setInterpolator(new DecelerateInterpolator(2f)).start();
                        triggerShortsPullRefresh();
                    } else if (dy < -dp(56)) {
                        // Swipe UP -> smooth Instagram/YouTube slide to next Short
                        advanceToNextShort();
                    } else if (dy > dp(56) && shortsIndex > 0) {
                        // Swipe DOWN -> smooth slide to previous Short
                        animateAndSwitchShort(shortsIndex - 1, -1);
                    } else {
                        // Spring cleanly back into place
                        shortsCardFrame.animate().translationY(0f).scaleX(1f).scaleY(1f).setDuration(220).setInterpolator(new DecelerateInterpolator(2f)).start();
                        if (shortsPullBadge != null) shortsPullBadge.animate().alpha(0f).translationY(0f).setDuration(180).start();
                    }
                } else if (System.currentTimeMillis() - downTime[0] < 320) {
                    toggleShortPause();
                }
                return true;
            }
            return false;
        });

        stage.addView(shortsCardFrame, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        stage.addView(shortsPullBadge, pullLp);
        contentHost.removeAllViews();
        contentHost.addView(stage, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
    }

    private ImageView addShortIconAction(LinearLayout rail, String icon, int bgColor, int fgColor, int bottomMarginPx, View.OnClickListener onClick) {
        ImageView iv = new ImageView(this);
        iv.setScaleType(ImageView.ScaleType.CENTER);
        iv.setBackground(roundRect(bgColor, dp(23), 0, 0));
        iv.setElevation(dp(4));
        iv.setImageDrawable(SfIcons.create(getResources(), icon, dp(22), fgColor));
        iv.setOnClickListener(onClick);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(dp(46), dp(46));
        lp.bottomMargin = bottomMarginPx;
        rail.addView(iv, lp);
        return iv;
    }

    private void animateIconPop(View v) {
        if (v == null) return;
        v.animate().scaleX(0.84f).scaleY(0.84f).setDuration(75).withEndAction(() ->
            v.animate().scaleX(1.06f).scaleY(1.06f).setDuration(120).withEndAction(() ->
                v.animate().scaleX(1f).scaleY(1f).setDuration(90).start()).start()).start();
    }

    private void rememberShortWatched(JSONObject clip) {
        if (clip == null) return;
        String id = clip.optString("id", "");
        if (id.length() == 11) {
            seenShortIds.add(id);
            while (seenShortIds.size() > 500) {
                java.util.Iterator<String> it = seenShortIds.iterator();
                if (it.hasNext()) { it.next(); it.remove(); }
            }
            StringBuilder sb = new StringBuilder();
            for (String s : seenShortIds) {
                if (sb.length() > 0) sb.append(',');
                sb.append(s);
            }
            prefs.edit().putString("seen_short_ids", sb.toString()).apply();
        }
        String tk = LocalMusicServer.normalizeShortTitleKey(clip.optString("title", ""));
        if (tk.length() >= 4) {
            seenShortTitleKeys.add(tk);
            if (seenShortTitleKeys.size() > 260) {
                List<String> keep = new ArrayList<>(seenShortTitleKeys);
                seenShortTitleKeys.clear();
                seenShortTitleKeys.addAll(keep.subList(Math.max(0, keep.size() - 220), keep.size()));
            }
            StringBuilder tsb = new StringBuilder();
            for (String s : seenShortTitleKeys) {
                if (tsb.length() > 0) tsb.append("||");
                tsb.append(s);
            }
            prefs.edit().putString("seen_short_titles", tsb.toString()).apply();
        }
    }

    private void triggerShortsPullRefresh() {
        shortsRefreshSeed = (shortsRefreshSeed + 5) % 32;
        if (shortsPullBadge != null) {
            shortsPullBadge.animate().alpha(1f).scaleX(1f).scaleY(1f).translationY(dp(18)).setDuration(160).start();
        }
        loadShortsBatch("", 0, true, true);
    }

    private JSONObject getCurrentShort() {
        return (shortsIndex >= 0 && shortsIndex < shortsList.size()) ? shortsList.get(shortsIndex) : null;
    }

    private void loadShortsBatch(final String customQ, final int page, final boolean replace, final boolean isPullRefresh) {
        if (shortsLoadingMore && !replace) return;
        shortsLoadingMore = true;
        if (replace && !isPullRefresh && shortsLoadingTv != null) shortsLoadingTv.setVisibility(View.VISIBLE);
        final Set<String> excludeIds = new HashSet<>(seenShortIds);
        final Set<String> excludeTitles = new HashSet<>(seenShortTitleKeys);
        for (JSONObject s : shortsList) {
            String sid = s.optString("id", "");
            if (!sid.isEmpty()) excludeIds.add(sid);
            String stk = LocalMusicServer.normalizeShortTitleKey(s.optString("title", ""));
            if (stk.length() >= 4) excludeTitles.add(stk);
        }
        final int seedNow = shortsRefreshSeed;
        io.execute(() -> {
            JSONArray arr = engine.fetchShortsPage(customQ, page, seedNow, excludeIds, excludeTitles);
            List<JSONObject> raw = toList(arr);
            List<JSONObject> fresh = new ArrayList<>();
            Set<String> localIds = new HashSet<>(excludeIds);
            Set<String> localTitles = new HashSet<>(excludeTitles);
            for (JSONObject item : raw) {
                String sid = item.optString("id", "");
                String stk = LocalMusicServer.normalizeShortTitleKey(item.optString("title", ""));
                if (sid.isEmpty() || localIds.contains(sid)) continue;
                if (LocalMusicServer.isFuzzyDuplicateShort(stk, localTitles)) continue;
                localIds.add(sid);
                if (stk.length() >= 4) localTitles.add(stk);
                fresh.add(item);
            }
            // If watch history exhausted nearly all queries, recycle oldest half cleanly while still blocking recent clips
            if (fresh.size() < 4 && seenShortIds.size() > 60) {
                List<String> keep = new ArrayList<>(seenShortIds);
                seenShortIds.clear();
                seenShortIds.addAll(keep.subList(Math.max(0, keep.size() - 60), keep.size()));
                seenShortTitleKeys.clear();
                fresh = toList(engine.fetchShortsPage(customQ, page, (seedNow + 3) % 32, new HashSet<>(seenShortIds), null));
            }
            final List<JSONObject> finalFresh = fresh;
            ui.post(() -> {
                shortsLoadingMore = false;
                if (shortsPullBadge != null) {
                    shortsPullBadge.animate().alpha(0f).scaleX(0.75f).scaleY(0.75f).translationY(0f).setDuration(200).start();
                }
                if (replace) {
                    releasePreloadedNextShort();
                    shortsList.clear();
                    shortsList.addAll(finalFresh);
                    shortsIndex = 0;
                    shortsPage = 0;
                    if (!shortsList.isEmpty() && "shorts".equals(activeTab)) {
                        playShortIndex(0, isPullRefresh ? -1 : 0);
                    } else if (shortsTitleTv != null) {
                        shortsTitleTv.setText("Pull down to load fresh Shorts");
                    }
                } else if (!finalFresh.isEmpty()) {
                    shortsPage = page;
                    shortsList.addAll(finalFresh);
                    preloadNextShortExo(shortsIndex);
                }
            });
        });
    }

    private void animateAndSwitchShort(final int targetIdx, final int dir) {
        if (shortsCardFrame == null) {
            playShortIndex(targetIdx, dir);
            return;
        }
        float outY = dir > 0 ? -dp(135) : dp(135);
        shortsCardFrame.animate()
            .translationY(outY)
            .alpha(0.18f)
            .scaleX(0.95f)
            .scaleY(0.95f)
            .setDuration(155)
            .setInterpolator(new DecelerateInterpolator(1.6f))
            .withLayer()
            .withEndAction(() -> {
                playShortIndex(targetIdx, dir);
                shortsCardFrame.setTranslationY(-outY * 0.72f);
                shortsCardFrame.setAlpha(0.25f);
                shortsCardFrame.setScaleX(0.97f);
                shortsCardFrame.setScaleY(0.97f);
                shortsCardFrame.animate()
                    .translationY(0f)
                    .alpha(1f)
                    .scaleX(1f)
                    .scaleY(1f)
                    .setDuration(240)
                    .setInterpolator(new DecelerateInterpolator(2.1f))
                    .withLayer()
                    .start();
            })
            .start();
    }

    private void advanceToNextShort() {
        if (shortsIndex + 1 < shortsList.size()) {
            animateAndSwitchShort(shortsIndex + 1, 1);
        } else {
            loadShortsBatch("", shortsPage + 1, false, false);
        }
    }

    private ExoPlayer buildResilientShortExo() {
        AudioAttributes attrs = new AudioAttributes.Builder()
            .setUsage(C.USAGE_MEDIA)
            .setContentType(C.AUDIO_CONTENT_TYPE_MOVIE)
            .build();
        DefaultLoadControl loadControl = new DefaultLoadControl.Builder()
            .setBufferDurationsMs(15000, 60000, 500, 1200)
            .build();
        return new ExoPlayer.Builder(this)
            .setAudioAttributes(attrs, false)
            .setLoadControl(loadControl)
            .build();
    }

    private HlsMediaSource buildShortHlsSource(String hlsUrl) {
        DefaultHttpDataSource.Factory httpFactory = new DefaultHttpDataSource.Factory()
            .setAllowCrossProtocolRedirects(true)
            .setConnectTimeoutMs(12000)
            .setReadTimeoutMs(18000);
        // Full chunk preparation (chunkless=false) + 4 load retries ensures Shorts ALWAYS play 100% fully!
        return new HlsMediaSource.Factory(httpFactory)
            .setAllowChunklessPreparation(false)
            .setLoadErrorHandlingPolicy(new DefaultLoadErrorHandlingPolicy(4))
            .createMediaSource(MediaItem.fromUri(hlsUrl));
    }

    private void releasePreloadedNextShort() {
        shortsNextPreloadedId = "";
        if (shortsNextExo != null) {
            try { shortsNextExo.stop(); } catch (Throwable ignored) {}
            try { shortsNextExo.release(); } catch (Throwable ignored) {}
            shortsNextExo = null;
        }
    }

    private void preloadNextShortExo(int currentIdx) {
        if (currentIdx + 1 >= shortsList.size()) return;
        final JSONObject nextClip = shortsList.get(currentIdx + 1);
        final String nextId = nextClip.optString("id", "");
        if (nextId.length() != 11 || nextId.equals(shortsNextPreloadedId)) return;

        final List<String> extraWarm = new ArrayList<>();
        for (int off = 2; off <= 4; off++) {
            if (currentIdx + off < shortsList.size()) {
                String wid = shortsList.get(currentIdx + off).optString("id", "");
                if (wid.length() == 11) extraWarm.add(wid);
            }
        }
        io.execute(() -> {
            engine.fetchFilteredShortHlsMaster(nextId, false);
            for (String wid : extraWarm) engine.fetchFilteredShortHlsMaster(wid, false);
            final String nextHls = engine.getShortHlsLocalUrl(nextId, extraWarm);
            ui.post(() -> {
                if (!"shorts".equals(activeTab)) return;
                if (shortsIndex + 1 >= shortsList.size() || !nextId.equals(shortsList.get(shortsIndex + 1).optString("id", ""))) return;
                releasePreloadedNextShort();
                try {
                    ExoPlayer pre = buildResilientShortExo();
                    pre.setVolume(0f);
                    pre.setPlayWhenReady(false);
                    pre.setMediaSource(buildShortHlsSource(nextHls));
                    pre.prepare();
                    shortsNextExo = pre;
                    shortsNextPreloadedId = nextId;
                } catch (Throwable ignored) {}
            });
        });
    }

    private void playShortIndex(int idx, int slideDir) {
        if (shortsList.isEmpty()) return;
        int safe = Math.max(0, Math.min(idx, shortsList.size() - 1));
        shortsIndex = safe;
        final JSONObject clip = shortsList.get(safe);
        final String id = clip.optString("id", "");
        final int token = ++shortsPlayToken;
        rememberShortWatched(clip);

        // Unlimited infinite feed: proactively fetch next curated page well before the end!
        if (safe >= shortsList.size() - 6) {
            loadShortsBatch("", shortsPage + 1, false, false);
        }

        if (shortsTitleTv != null) shortsTitleTv.setText(clip.optString("title", "Short Clip"));
        if (shortsArtistTv != null) shortsArtistTv.setText(clip.optString("artist", "Aesthetic Cut"));
        String vl = clip.optString("viewsLabel", "");
        if (shortsViewsTv != null) {
            if (!vl.isEmpty()) { shortsViewsTv.setText(vl + " views"); shortsViewsTv.setVisibility(View.VISIBLE); }
            else shortsViewsTv.setVisibility(View.GONE);
        }
        if (shortsProgressBar != null) shortsProgressBar.setProgress(0);
        if (shortsLikeIv != null) {
            boolean liked = engine.isTrackLiked(id);
            shortsLikeIv.setBackground(roundRect(liked ? 0x44FF2D55 : 0x6E121216, dp(23), 0, 0));
            shortsLikeIv.setImageDrawable(SfIcons.create(getResources(), "heart", dp(22), liked ? 0xFFFF2D55 : Color.WHITE));
        }

        // Instant swap if Dual-ExoPlayer preload pool ALREADY buffered this clip!
        if (shortsNextExo != null && id.equals(shortsNextPreloadedId)) {
            ExoPlayer readyExo = shortsNextExo;
            shortsNextExo = null;
            shortsNextPreloadedId = "";
            releaseActiveShortExoOnly();
            attachAndStartShortExo(readyExo, token, id, false);
            preloadNextShortExo(safe);
            return;
        }

        if (shortsLoadingTv != null) shortsLoadingTv.setVisibility(View.VISIBLE);
        final List<String> prewarm = new ArrayList<>();
        for (int off = 1; off <= 3; off++) {
            if (safe + off < shortsList.size()) {
                String nid = shortsList.get(safe + off).optString("id", "");
                if (nid.length() == 11) prewarm.add(nid);
            }
        }

        releaseActiveShortExoOnly();
        io.execute(() -> {
            engine.fetchFilteredShortHlsMaster(id, false);
            final String hlsUrl = engine.getShortHlsLocalUrl(id, prewarm);
            ui.post(() -> {
                if (token != shortsPlayToken || !"shorts".equals(activeTab)) return;
                ExoPlayer exo = buildResilientShortExo();
                exo.setMediaSource(buildShortHlsSource(hlsUrl));
                exo.prepare();
                attachAndStartShortExo(exo, token, id, false);
                preloadNextShortExo(safe);
            });
        });
    }

    private void attachAndStartShortExo(final ExoPlayer exo, final int token, final String videoId, final boolean isRetry) {
        if (token != shortsPlayToken || !"shorts".equals(activeTab)) {
            try { exo.release(); } catch (Throwable ignored) {}
            return;
        }
        try {
            exo.setRepeatMode(shortsAutoScroll ? Player.REPEAT_MODE_OFF : Player.REPEAT_MODE_ONE);
            exo.setVolume(shortsMuted ? 0f : 1f);
            if (shortsTextureView != null) {
                exo.setVideoTextureView(shortsTextureView);
            }
            VideoSize vs = exo.getVideoSize();
            if (vs != null && vs.width > 0 && vs.height > 0) {
                shortsVideoW = vs.width;
                shortsVideoH = vs.height;
                applyShortVideoScaling();
            }
            if (exo.getPlaybackState() == Player.STATE_READY && shortsLoadingTv != null) {
                shortsLoadingTv.setVisibility(View.GONE);
            }
            exo.addListener(new Player.Listener() {
                @Override
                public void onVideoSizeChanged(VideoSize videoSize) {
                    if (token != shortsPlayToken) return;
                    if (videoSize.width > 0 && videoSize.height > 0) {
                        shortsVideoW = videoSize.width;
                        shortsVideoH = videoSize.height;
                        applyShortVideoScaling();
                    }
                }

                @Override
                public void onPlaybackStateChanged(int playbackState) {
                    if (token != shortsPlayToken || !"shorts".equals(activeTab)) return;
                    if (playbackState == Player.STATE_READY) {
                        if (shortsLoadingTv != null) shortsLoadingTv.setVisibility(View.GONE);
                    } else if (playbackState == Player.STATE_BUFFERING) {
                        if (shortsLoadingTv != null) shortsLoadingTv.setVisibility(View.VISIBLE);
                    } else if (playbackState == Player.STATE_ENDED) {
                        if (shortsAutoScroll) advanceToNextShort();
                    }
                }

                @Override
                public void onRenderedFirstFrame() {
                    if (token != shortsPlayToken) return;
                    if (shortsLoadingTv != null) shortsLoadingTv.setVisibility(View.GONE);
                    applyShortVideoScaling();
                }

                @Override
                public void onPlayerError(PlaybackException error) {
                    if (token != shortsPlayToken || !"shorts".equals(activeTab)) return;
                    // Retry ONCE with fresh HLS manifest at exact timestamp so Shorts ALWAYS play fully!
                    if (!isRetry) {
                        final long resumeMs = Math.max(0L, exo.getCurrentPosition());
                        io.execute(() -> {
                            engine.fetchFilteredShortHlsMaster(videoId, true);
                            final String freshUrl = engine.getShortHlsLocalUrl(videoId, null) + "&refresh=1";
                            ui.post(() -> {
                                if (token != shortsPlayToken || !"shorts".equals(activeTab)) return;
                                releaseActiveShortExoOnly();
                                ExoPlayer retryExo = buildResilientShortExo();
                                retryExo.setMediaSource(buildShortHlsSource(freshUrl));
                                if (resumeMs > 500) retryExo.seekTo(resumeMs);
                                retryExo.prepare();
                                attachAndStartShortExo(retryExo, token, videoId, true);
                            });
                        });
                        return;
                    }
                    if (shortsLoadingTv != null) shortsLoadingTv.setVisibility(View.GONE);
                    if (shortsAutoScroll && shortsIndex + 1 < shortsList.size()) {
                        ui.postDelayed(() -> {
                            if (token == shortsPlayToken && "shorts".equals(activeTab)) advanceToNextShort();
                        }, 450);
                    }
                }
            });
            shortsExo = exo;
            exo.setPlayWhenReady(true);
        } catch (Throwable ignored) {}
    }

    private void releaseActiveShortExoOnly() {
        if (shortsExo != null) {
            try { shortsExo.stop(); } catch (Throwable ignored) {}
            try { shortsExo.clearVideoTextureView(shortsTextureView); } catch (Throwable ignored) {}
            try { shortsExo.release(); } catch (Throwable ignored) {}
            shortsExo = null;
        }
    }

    private void applyShortVideoScaling() {
        if (shortsTextureView == null || shortsVideoW <= 0 || shortsVideoH <= 0) return;
        float viewW = shortsTextureView.getWidth();
        float viewH = shortsTextureView.getHeight();
        if (viewW <= 0 || viewH <= 0) return;
        Matrix m = new Matrix();
        float videoRatio = (float) shortsVideoW / shortsVideoH;
        float viewRatio = viewW / viewH;
        boolean isVertical = shortsVideoH >= shortsVideoW;
        float scaleX = 1f, scaleY = 1f;
        if (isVertical) {
            if (videoRatio > viewRatio) scaleX = videoRatio / viewRatio;
            else scaleY = viewRatio / videoRatio;
        } else {
            if (videoRatio > viewRatio) scaleY = viewRatio / videoRatio;
            else scaleX = videoRatio / viewRatio;
        }
        m.setScale(scaleX, scaleY, viewW / 2f, viewH / 2f);
        shortsTextureView.setTransform(m);
    }

    private void toggleShortPause() {
        if (shortsExo == null) return;
        try {
            boolean willPlay = !shortsExo.isPlaying();
            if (willPlay) shortsExo.play();
            else shortsExo.pause();
            if (shortsTapIv != null) {
                shortsTapIv.setImageDrawable(SfIcons.create(getResources(), willPlay ? "play" : "pause", dp(26), Color.WHITE));
                shortsTapIv.setAlpha(1f);
                shortsTapIv.animate().alpha(0f).setDuration(480).start();
            }
        } catch (Throwable ignored) {}
    }

    private void pauseShortsPlayer() {
        if (shortsExo != null) {
            try { if (shortsExo.isPlaying()) shortsExo.pause(); } catch (Throwable ignored) {}
        }
    }

    private void releaseShortsPlayer() {
        releaseActiveShortExoOnly();
        releasePreloadedNextShort();
    }

    // =========================================================================
    // VIEW 4: FOLLOWED ARTISTS LIBRARY + SHUFFLE FOLLOWED + ARTIST PAGE
    // =========================================================================
    private void renderArtistsView() {
        ScrollView sv = makeScrollContainer();
        LinearLayout col = makePageColumn();
        sv.addView(col);

        LinearLayout hdr = new LinearLayout(this);
        hdr.setOrientation(LinearLayout.HORIZONTAL);
        hdr.setGravity(Gravity.CENTER_VERTICAL);
        hdr.addView(makeTitle("Artists"), new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        hdr.addView(makePillButton("⇄  Shuffle followed", cAccent, accentFg(), v -> {
            if (engine.getFollowedArtistsList().length() == 0) {
                showToast("Follow at least one artist first");
                return;
            }
            showToast("Shuffling followed artists...");
            io.execute(() -> {
                List<JSONObject> tracks = toList(engine.shuffleFollowedArtistsDirect());
                ui.post(() -> {
                    if (tracks.isEmpty()) showToast("No tracks found");
                    else player.playTrack(tracks.get(0), tracks, "FOLLOWED ARTISTS", false, "");
                });
            });
        }));
        col.addView(hdr);

        // Quick Follow Input
        LinearLayout addRow = new LinearLayout(this);
        addRow.setOrientation(LinearLayout.HORIZONTAL);
        addRow.setGravity(Gravity.CENTER_VERTICAL);
        EditText artistEt = new EditText(this);
        artistEt.setHint("Follow artist (e.g. Arijit Singh, The Weeknd)");
        artistEt.setHintTextColor(cSub);
        artistEt.setTextColor(cText);
        artistEt.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13.5f);
        artistEt.setSingleLine(true);
        artistEt.setBackground(roundRect(cSurface, dp(14), cBorder, dp(1)));
        artistEt.setPadding(dp(12), dp(10), dp(12), dp(10));
        LinearLayout.LayoutParams aLp = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        aLp.rightMargin = dp(8);
        addRow.addView(artistEt, aLp);
        addRow.addView(makePillButton("Follow", cSurface, cText, v -> {
            String name = artistEt.getText().toString().trim();
            if (name.isEmpty()) return;
            hideKeyboard();
            artistEt.setText("");
            showToast("Following " + name + "...");
            io.execute(() -> {
                engine.followArtistDirect(name, "");
                ui.post(() -> { if ("artists".equals(activeTab)) renderArtistsView(); });
            });
        }));
        addFullWidth(col, addRow, 0, dp(12), 0, dp(18));

        List<JSONObject> artists = toList(engine.getFollowedArtistsList());
        if (artists.isEmpty()) {
            col.addView(makeText("No followed artists yet. Follow your favorites above or tap any artist name on a song.", 13.5f, false, cSub));
        } else {
            for (int i = 0; i < artists.size(); i += 2) {
                LinearLayout row = new LinearLayout(this);
                row.setOrientation(LinearLayout.HORIZONTAL);
                row.addView(buildArtistCard(artists.get(i)), new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
                View gap = new View(this);
                row.addView(gap, new LinearLayout.LayoutParams(dp(12), 1));
                if (i + 1 < artists.size()) {
                    row.addView(buildArtistCard(artists.get(i + 1)), new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
                } else {
                    row.addView(new View(this), new LinearLayout.LayoutParams(0, 1, 1f));
                }
                addFullWidth(col, row, 0, 0, 0, dp(12));
            }
        }
        contentHost.removeAllViews();
        contentHost.addView(sv, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
    }

    private View buildArtistCard(final JSONObject artist) {
        final String name = artist.optString("name", "Artist");
        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setGravity(Gravity.CENTER_HORIZONTAL);
        card.setPadding(dp(12), dp(16), dp(12), dp(14));
        card.setBackground(roundRect(cCard, dp(18), cBorder, dp(1)));

        ImageView av = new ImageView(this);
        av.setScaleType(ImageView.ScaleType.CENTER_CROP);
        av.setBackground(roundRect(cSurface, dp(46), 0, 0));
        av.setClipToOutline(true);
        loadImage(artist.optString("avatar", ""), av);
        card.addView(av, new LinearLayout.LayoutParams(dp(92), dp(92)));

        TextView tv = makeText(name, 14f, true, cText);
        tv.setSingleLine(true);
        tv.setEllipsize(TextUtils.TruncateAt.END);
        addWithMargin(card, tv, 0, dp(10), 0, 0);

        card.setOnClickListener(v -> openArtistPage(name));
        return card;
    }

    private void openArtistPage(String artistName) {
        if (artistName == null || artistName.trim().isEmpty()) return;
        activeArtistName = artistName.trim();
        switchTab("artist_detail");
    }

    private void renderArtistDetailView(final String artistName) {
        ScrollView sv = makeScrollContainer();
        LinearLayout col = makePageColumn();
        sv.addView(col);

        LinearLayout topRow = new LinearLayout(this);
        topRow.setOrientation(LinearLayout.HORIZONTAL);
        topRow.setGravity(Gravity.CENTER_VERTICAL);
        topRow.addView(makePillButton("← Back", cSurface, cText, v -> switchTab("artists")));
        View sp = new View(this);
        topRow.addView(sp, new LinearLayout.LayoutParams(0, 1, 1f));
        final boolean[] following = {engine.isArtistFollowed(artistName)};
        final TextView followBtn = makePillButton(following[0] ? "Following" : "Follow", following[0] ? cAccent : cSurface, following[0] ? Color.BLACK : cText, null);
        followBtn.setOnClickListener(v -> {
            io.execute(() -> {
                if (following[0]) engine.unfollowArtistDirect(artistName);
                else engine.followArtistDirect(artistName, "");
                following[0] = !following[0];
                ui.post(() -> {
                    followBtn.setText(following[0] ? "Following" : "Follow");
                    followBtn.setBackground(roundRect(following[0] ? cAccent : cSurface, dp(18), cBorder, dp(1)));
                    followBtn.setTextColor(following[0] ? Color.BLACK : cText);
                });
            });
        });
        topRow.addView(followBtn);
        col.addView(topRow);
        addWithMargin(col, makeTitle(artistName), 0, dp(12), 0, dp(12));

        final LinearLayout listBox = new LinearLayout(this);
        listBox.setOrientation(LinearLayout.VERTICAL);
        listBox.addView(makeText("Loading songs by " + artistName + "...", 13.5f, false, cSub));
        col.addView(listBox);

        contentHost.removeAllViews();
        contentHost.addView(sv, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        io.execute(() -> {
            JSONObject data = engine.fetchArtistDirect(artistName);
            List<JSONObject> tracks = toList(data.optJSONArray("tracks"));
            ui.post(() -> {
                if (!"artist_detail".equals(activeTab)) return;
                listBox.removeAllViews();
                if (tracks.isEmpty()) {
                    listBox.addView(makeText("No songs found for " + artistName, 13.5f, false, cSub));
                } else {
                    TextView playAll = makePillButton("▶  Play all", cAccent, Color.BLACK, v ->
                        player.playTrack(tracks.get(0), tracks, artistName.toUpperCase(Locale.US), false, ""));
                    addWithMargin(listBox, playAll, 0, 0, 0, dp(12));
                    for (JSONObject t : tracks) listBox.addView(buildTrackRow(t, tracks, artistName.toUpperCase(Locale.US), false, ""));
                }
            });
        });
    }

    // =========================================================================
    // VIEW 5: MERGED HEART LIBRARY (LIKED SONGS + DOWNLOADED OFFLINE IN ONE!)
    // =========================================================================
    private void renderMergedLibraryView() {
        ScrollView sv = makeScrollContainer();
        LinearLayout col = makePageColumn();
        sv.addView(col);

        List<JSONObject> liked = toList(engine.getFavoritesList());
        List<JSONObject> downloaded = toList(engine.getDownloadsList());

        LinearLayout hdr = new LinearLayout(this);
        hdr.setOrientation(LinearLayout.HORIZONTAL);
        hdr.setGravity(Gravity.CENTER_VERTICAL);
        hdr.addView(makeTitle("Library"), new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

        // Sleek Apple Segmented Control: Liked | Downloaded
        LinearLayout seg = new LinearLayout(this);
        seg.setOrientation(LinearLayout.HORIZONTAL);
        seg.setPadding(dp(4), dp(4), dp(4), dp(4));
        seg.setBackground(roundRect(cSurface, dp(999), cBorder, dp(1)));
        boolean isLikedTab = "liked".equals(librarySubTab);
        TextView segLiked = makePillButton("Liked (" + liked.size() + ")", isLikedTab ? cBg : Color.TRANSPARENT, isLikedTab ? cText : cSub, v -> {
            librarySubTab = "liked";
            renderMergedLibraryView();
        });
        TextView segDl = makePillButton("Downloaded (" + downloaded.size() + ")", !isLikedTab ? cBg : Color.TRANSPARENT, !isLikedTab ? cText : cSub, v -> {
            librarySubTab = "downloads";
            renderMergedLibraryView();
        });
        seg.addView(segLiked);
        seg.addView(segDl);
        hdr.addView(seg);
        col.addView(hdr);

        List<JSONObject> activeList = isLikedTab ? liked : downloaded;
        if (!activeList.isEmpty()) {
            LinearLayout actRow = new LinearLayout(this);
            actRow.setOrientation(LinearLayout.HORIZONTAL);
            actRow.setGravity(Gravity.CENTER_VERTICAL);
            TextView playAll = makePillButton(isLikedTab ? "▶  Play Liked" : "▶  Play Offline", cAccent, accentFg(), v ->
                player.playTrack(activeList.get(0), activeList, isLikedTab ? "LIKED SONGS" : "DOWNLOADS", false, ""));
            actRow.addView(playAll);
            if (isLikedTab) {
                TextView smartBtn = makePillButton("✦  Smart Shuffle", cSurface, cAccent, v ->
                    player.playWithSmartShuffle(activeList, "LIKED SONGS"));
                addWithMargin(actRow, smartBtn, dp(10), 0, 0, 0);
            }
            addWithMargin(col, actRow, 0, dp(12), 0, dp(14));
            for (JSONObject t : activeList) {
                col.addView(buildTrackRow(t, activeList, isLikedTab ? "LIKED SONGS" : "DOWNLOADS", false, ""));
            }
        } else {
            addWithMargin(col, makeText(isLikedTab
                ? "Songs you like with the Heart button appear here."
                : "Downloaded offline songs appear here and play with zero internet.", 13.5f, false, cSub), 0, dp(24), 0, 0);
        }

        contentHost.removeAllViews();
        contentHost.addView(sv, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
    }

    // =========================================================================
    // VIEW 6: AMBIENT EFFECTS (100% Native AudioTrack Real-Time Soundscapes!)
    // =========================================================================
    private void renderEffectsView() {
        ScrollView sv = makeScrollContainer();
        LinearLayout col = makePageColumn();
        sv.addView(col);

        LinearLayout hdr = new LinearLayout(this);
        hdr.setOrientation(LinearLayout.HORIZONTAL);
        hdr.setGravity(Gravity.CENTER_VERTICAL);
        hdr.addView(makeTitle("Effects"), new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        hdr.addView(makePillButton("Mute all", cSurface, cText, v -> {
            ambientEngine.muteAll();
            updateNavbarVisuals();
            renderEffectsView();
        }));
        col.addView(hdr);

        // Quick Presets Row
        HorizontalScrollView pScroll = new HorizontalScrollView(this);
        pScroll.setHorizontalScrollBarEnabled(false);
        LinearLayout pRow = new LinearLayout(this);
        pRow.setOrientation(LinearLayout.HORIZONTAL);
        pScroll.addView(pRow);
        String[][] presets = {
            {"rainy_study", "Rainy Study"},
            {"cozy_night", "Cozy Night"},
            {"ocean_breeze", "Ocean Breeze"},
            {"cafe_focus", "Cafe Focus"}
        };
        for (String[] pr : presets) {
            TextView btn = makePillButton(pr[1], cSurface, cText, v -> {
                ambientEngine.applyPreset(pr[0]);
                updateNavbarVisuals();
                renderEffectsView();
            });
            addWithMargin(pRow, btn, 0, 0, dp(8), 0);
        }
        addFullWidth(col, pScroll, 0, dp(10), 0, dp(14));

        // Master Volume Row
        LinearLayout masterCard = new LinearLayout(this);
        masterCard.setOrientation(LinearLayout.VERTICAL);
        masterCard.setPadding(dp(16), dp(14), dp(16), dp(14));
        masterCard.setBackground(roundRect(cCard, dp(18), cBorder, dp(1)));
        masterCard.addView(makeText("Master Ambient Mix", 13.5f, true, cText));
        SeekBar masterSb = new SeekBar(this);
        masterSb.setMax(100);
        masterSb.setProgress((int) (ambientEngine.getMasterVolume() * 100));
        masterSb.setOnSeekBarChangeListener(new SimpleSeekListener(p -> ambientEngine.setMasterVolume(p / 100f)));
        addFullWidth(masterCard, masterSb, 0, dp(6), 0, 0);
        addFullWidth(col, masterCard, 0, 0, 0, dp(14));

        // 8 Native Soundscape Cards (Smooth In-Place Toggle via TransitionManager — ZERO Scroll Reset!)
        final LinearLayout[] cardRefs = new LinearLayout[AmbientAudioEngine.COUNT];
        final TextView[] pillRefs = new TextView[AmbientAudioEngine.COUNT];
        final SeekBar[] seekRefs = new SeekBar[AmbientAudioEngine.COUNT];

        Runnable syncAllEffectCards = () -> {
            try { TransitionManager.beginDelayedTransition(col); } catch (Throwable ignored) {}
            for (int k = 0; k < AmbientAudioEngine.COUNT; k++) {
                boolean active = ambientEngine.isActive(k);
                if (cardRefs[k] != null) cardRefs[k].setBackground(roundRect(active ? cSurface : cCard, dp(18), 0, 0));
                if (pillRefs[k] != null) {
                    pillRefs[k].setText(active ? "On" : "Off");
                    pillRefs[k].setBackground(rippleRoundRect(active ? cAccent : cBg, dp(999)));
                    pillRefs[k].setTextColor(active ? accentFg() : cSub);
                }
                if (seekRefs[k] != null) {
                    seekRefs[k].setProgress((int) (ambientEngine.getLevel(k) * 100));
                    seekRefs[k].setVisibility(active ? View.VISIBLE : View.GONE);
                }
            }
            updateNavbarVisuals();
        };

        // Rewire Mute All & Presets to update in-place cleanly without recreating the ScrollView!
        ((TextView) hdr.getChildAt(1)).setOnClickListener(v -> {
            ambientEngine.muteAll();
            syncAllEffectCards.run();
        });
        for (int pIdx = 0; pIdx < presets.length; pIdx++) {
            final String presetKey = presets[pIdx][0];
            pRow.getChildAt(pIdx).setOnClickListener(v -> {
                ambientEngine.applyPreset(presetKey);
                syncAllEffectCards.run();
            });
        }

        for (int i = 0; i < AmbientAudioEngine.COUNT; i++) {
            final int idx = i;
            boolean on = ambientEngine.isActive(idx);
            LinearLayout card = new LinearLayout(this);
            card.setOrientation(LinearLayout.VERTICAL);
            card.setPadding(dp(16), dp(14), dp(16), dp(14));
            card.setBackground(roundRect(on ? cSurface : cCard, dp(18), 0, 0));
            cardRefs[idx] = card;

            LinearLayout row = new LinearLayout(this);
            row.setOrientation(LinearLayout.HORIZONTAL);
            row.setGravity(Gravity.CENTER_VERTICAL);
            LinearLayout meta = new LinearLayout(this);
            meta.setOrientation(LinearLayout.VERTICAL);
            meta.addView(makeText(AmbientAudioEngine.TITLES[idx], 15f, true, cText));
            meta.addView(makeText(AmbientAudioEngine.DESCS[idx], 12.5f, false, cSub));
            row.addView(meta, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
            TextView statePill = makePillButton(on ? "On" : "Off", on ? cAccent : cBg, on ? accentFg() : cSub, v -> {
                ambientEngine.toggle(idx);
                syncAllEffectCards.run();
            });
            pillRefs[idx] = statePill;
            row.addView(statePill);
            card.addView(row, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

            SeekBar sb = new SeekBar(this);
            sb.setMax(100);
            sb.setProgress((int) (ambientEngine.getLevel(idx) * 100));
            sb.setVisibility(on ? View.VISIBLE : View.GONE);
            sb.setOnSeekBarChangeListener(new SimpleSeekListener(p -> ambientEngine.setLevel(idx, p / 100f)));
            seekRefs[idx] = sb;
            addFullWidth(card, sb, 0, dp(8), 0, 0);

            card.setOnClickListener(v -> {
                ambientEngine.toggle(idx);
                syncAllEffectCards.run();
            });
            addFullWidth(col, card, 0, 0, 0, dp(10));
        }

        contentHost.removeAllViews();
        contentHost.addView(sv, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
    }

    // =========================================================================
    // VIEW 7: SETTINGS
    // =========================================================================
    private void renderSettingsView() {
        ScrollView sv = makeScrollContainer();
        LinearLayout col = makePageColumn();
        sv.addView(col);
        col.addView(makeTitle("Settings"));

        // Appearance
        col.addView(makeSectionHeading("Appearance"));
        LinearLayout themeRow = new LinearLayout(this);
        themeRow.setOrientation(LinearLayout.HORIZONTAL);
        for (String[] opt : new String[][]{{"system", "System"}, {"light", "Light"}, {"dark", "Dark"}}) {
            boolean sel = opt[0].equals(themePref);
            TextView b = makePillButton(opt[1], sel ? cText : cSurface, sel ? cBg : cText, v -> setThemePreference(opt[0]));
            addWithMargin(themeRow, b, 0, 0, dp(8), 0);
        }
        addWithMargin(col, themeRow, 0, dp(8), 0, dp(18));

        // Audio Quality
        col.addView(makeSectionHeading("Streaming Quality"));
        LinearLayout qRow = new LinearLayout(this);
        qRow.setOrientation(LinearLayout.HORIZONTAL);
        boolean isLow = "low".equals(player.getQuality());
        addWithMargin(qRow, makePillButton("Fast Start (64k)", isLow ? cText : cSurface, isLow ? cBg : cText, v -> {
            player.setQuality("low");
            prefs.edit().putString("quality", "low").apply();
            renderSettingsView();
        }), 0, 0, dp(8), 0);
        qRow.addView(makePillButton("High (128k)", !isLow ? cText : cSurface, !isLow ? cBg : cText, v -> {
            player.setQuality("high");
            prefs.edit().putString("quality", "high").apply();
            renderSettingsView();
        }));
        addWithMargin(col, qRow, 0, dp(8), 0, dp(18));

        // Auto-Download Liked Songs
        LinearLayout dlRow = new LinearLayout(this);
        dlRow.setOrientation(LinearLayout.HORIZONTAL);
        dlRow.setGravity(Gravity.CENTER_VERTICAL);
        dlRow.setPadding(dp(14), dp(12), dp(14), dp(12));
        dlRow.setBackground(roundRect(cCard, dp(16), cBorder, dp(1)));
        dlRow.addView(makeText("Auto-download Liked Songs", 14f, true, cText), new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        boolean autoDl = player.isAutoDownloadLiked();
        dlRow.addView(makePillButton(autoDl ? "On" : "Off", autoDl ? cAccent : cSurface, autoDl ? accentFg() : cSub, v -> {
            boolean next = !player.isAutoDownloadLiked();
            player.setAutoDownloadLiked(next);
            prefs.edit().putBoolean("auto_dl_liked", next).apply();
            renderSettingsView();
        }));
        addFullWidth(col, dlRow, 0, 0, 0, dp(12));

        // Cache + Storage
        LinearLayout cacheRow = new LinearLayout(this);
        cacheRow.setOrientation(LinearLayout.HORIZONTAL);
        cacheRow.setGravity(Gravity.CENTER_VERTICAL);
        cacheRow.setPadding(dp(14), dp(12), dp(14), dp(12));
        cacheRow.setBackground(roundRect(cCard, dp(16), cBorder, dp(1)));
        cacheRow.addView(makeText("Preload Cache · " + engine.getCacheSizeMb() + " MB", 14f, true, cText), new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        cacheRow.addView(makePillButton("Clear", cSurface, cText, v -> {
            int n = engine.clearCacheDirect();
            showToast("Cleared " + n + " cached files");
            renderSettingsView();
        }));
        addFullWidth(col, cacheRow, 0, 0, 0, dp(12));

        // Account (YouTube — Native In-App Connect, Zero Browser)
        col.addView(makeSectionHeading("Account"));
        JSONObject acc = engine.getAccountDirect();
        boolean ytConnected = acc.optBoolean("connected", false);
        String ytHandle = acc.optString("channelHandle", "");
        String ytName = acc.optString("channelName", "");

        // YouTube Account Card
        LinearLayout ytCard = new LinearLayout(this);
        ytCard.setOrientation(LinearLayout.VERTICAL);
        ytCard.setPadding(dp(14), dp(12), dp(14), dp(12));
        ytCard.setBackground(roundRect(cCard, dp(16), 0, 0));
        LinearLayout ytTop = new LinearLayout(this);
        ytTop.setOrientation(LinearLayout.HORIZONTAL);
        ytTop.setGravity(Gravity.CENTER_VERTICAL);
        ImageView ytIcon = new ImageView(this);
        ytIcon.setScaleType(ImageView.ScaleType.CENTER);
        ytIcon.setBackground(roundRect(0x26FF3B30, dp(18), 0, 0));
        ytIcon.setImageDrawable(SfIcons.create(getResources(), "youtube", dp(18), 0xFFFF3B30));
        ytTop.addView(ytIcon, new LinearLayout.LayoutParams(dp(36), dp(36)));
        LinearLayout ytInfo = new LinearLayout(this);
        ytInfo.setOrientation(LinearLayout.VERTICAL);
        ytInfo.addView(makeText(ytConnected ? (ytName.isEmpty() ? "YouTube Connected" : ytName) : "YouTube Account", 14f, true, cText));
        ytInfo.addView(makeText(ytConnected ? ytHandle : "Connect @handle to personalize taste", 11.5f, false, cSub));
        LinearLayout.LayoutParams ytInfoLp = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        ytInfoLp.leftMargin = dp(10);
        ytTop.addView(ytInfo, ytInfoLp);
        if (ytConnected) {
            ytTop.addView(makePillButton("Disconnect", cSurface, cText, v -> {
                engine.disconnectYouTubeDirect();
                showToast("Disconnected YouTube");
                renderSettingsView();
            }));
        }
        ytCard.addView(ytTop);
        if (!ytConnected) {
            LinearLayout ytInputRow = new LinearLayout(this);
            ytInputRow.setOrientation(LinearLayout.HORIZONTAL);
            ytInputRow.setGravity(Gravity.CENTER_VERTICAL);
            final EditText ytEt = new EditText(this);
            ytEt.setHint("YouTube @handle");
            ytEt.setHintTextColor(cSub);
            ytEt.setTextColor(cText);
            ytEt.setTextSize(13.5f);
            ytEt.setSingleLine(true);
            ytEt.setPadding(dp(12), dp(8), dp(12), dp(8));
            ytEt.setBackground(roundRect(cSurface, dp(12), 0, 0));
            LinearLayout.LayoutParams ytEtLp = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
            ytEtLp.rightMargin = dp(8);
            ytInputRow.addView(ytEt, ytEtLp);
            ytInputRow.addView(makePillButton("Connect", cAccent, accentFg(), v -> {
                String h = ytEt.getText().toString().trim();
                if (h.isEmpty()) { showToast("Enter a YouTube @handle"); return; }
                engine.connectYouTubeDirect(h);
                showToast("Connected YouTube: " + (h.startsWith("@") ? h : "@" + h));
                renderSettingsView();
            }));
            addWithMargin(ytCard, ytInputRow, 0, dp(10), 0, 0);
        }
        addFullWidth(col, ytCard, 0, dp(8), 0, dp(16));

        // QELORA Connect Shortcut
        LinearLayout connRow = new LinearLayout(this);
        connRow.setOrientation(LinearLayout.HORIZONTAL);
        connRow.setGravity(Gravity.CENTER_VERTICAL);
        connRow.setPadding(dp(14), dp(12), dp(14), dp(12));
        connRow.setBackground(roundRect(cCard, dp(16), 0, 0));
        connRow.addView(makeText("QELORA Connect (QR, Wi-Fi & Bluetooth)", 14f, true, cText), new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        connRow.addView(makePillButton("Open", cSurface, cText, v -> showConnectDialog()));
        addFullWidth(col, connRow, 0, 0, 0, dp(16));

        col.addView(makeText("QELORA Native Engine v2.5 · Media3 ExoPlayer + HLS · Studio Stereo FX", 12f, false, cSub));
        contentHost.removeAllViews();
        contentHost.addView(sv, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
    }

    // =========================================================================
    // FULL-SCREEN NOW PLAYING + LIVE SYNCED LYRICS + QUEUE SHEET
    // =========================================================================
    private void showNowPlayingDialog() {
        JSONObject track = player.getCurrentTrack();
        if (track == null) { showToast("Pick a song to start playing"); return; }

        if (nowPlayingDialog != null && nowPlayingDialog.isShowing()) nowPlayingDialog.dismiss();
        Dialog dlg = new Dialog(this, android.R.style.Theme_DeviceDefault_NoActionBar);
        nowPlayingDialog = dlg;

        ScrollView sv = new ScrollView(this);
        sv.setBackgroundColor(cBg);
        sv.setOnApplyWindowInsetsListener((v, insets) -> {
            int l = 0, t = 0, r = 0, b = 0;
            if (Build.VERSION.SDK_INT >= 30) {
                Insets sys = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
                l = sys.left; t = sys.top; r = sys.right; b = sys.bottom;
            } else {
                l = insets.getSystemWindowInsetLeft();
                t = insets.getSystemWindowInsetTop();
                r = insets.getSystemWindowInsetRight();
                b = insets.getSystemWindowInsetBottom();
            }
            v.setPadding(l, t, r, b);
            return insets;
        });
        LinearLayout col = new LinearLayout(this);
        col.setOrientation(LinearLayout.VERTICAL);
        col.setGravity(Gravity.CENTER_HORIZONTAL);
        col.setPadding(dp(22), dp(14), dp(22), dp(36));
        sv.addView(col);

        // Top Bar
        LinearLayout top = new LinearLayout(this);
        top.setOrientation(LinearLayout.HORIZONTAL);
        top.setGravity(Gravity.CENTER_VERTICAL);
        top.addView(makePillButton("↓ Close", cSurface, cText, v -> dlg.dismiss()));
        TextView srcTv = makeText(player.getSourceLabel(), 11f, true, cSub);
        srcTv.setGravity(Gravity.CENTER);
        top.addView(srcTv, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        top.addView(makeCircleIconBtn("headphones", dp(36), dp(17), v -> showAudioOutputDialog()));
        col.addView(top, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        // Large Artwork
        npCoverIv = new ImageView(this);
        npCoverIv.setScaleType(ImageView.ScaleType.CENTER_CROP);
        npCoverIv.setBackground(roundRect(cCard, dp(22), cBorder, dp(1)));
        npCoverIv.setClipToOutline(true);
        loadImage(track.optString("thumbnail", ""), npCoverIv);
        addWithMargin(col, npCoverIv, 0, dp(18), 0, dp(18));
        npCoverIv.getLayoutParams().width = dp(280);
        npCoverIv.getLayoutParams().height = dp(280);

        // Title & Clickable Artist
        npTitleTv = makeText(track.optString("title", ""), 20f, true, cText);
        npTitleTv.setGravity(Gravity.CENTER);
        npTitleTv.setMaxLines(2);
        col.addView(npTitleTv);

        npArtistTv = makeText(track.optString("artist", ""), 14.5f, false, cSub);
        npArtistTv.setGravity(Gravity.CENTER);
        npArtistTv.setOnClickListener(v -> {
            String a = player.getCurrentTrack() != null ? player.getCurrentTrack().optString("artist", "") : "";
            if (!a.isEmpty()) { dlg.dismiss(); openArtistPage(a); }
        });
        addWithMargin(col, npArtistTv, 0, dp(4), 0, dp(16));

        // Scrubber
        npSeekBar = new SeekBar(this);
        npSeekBar.setMax(Math.max(1, player.getDurationSec()));
        npSeekBar.setProgress(player.getPositionSec());
        npSeekBar.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener() {
            @Override public void onProgressChanged(SeekBar sb, int p, boolean fromUser) {
                if (fromUser && npCurTimeTv != null) npCurTimeTv.setText(fmtTime(p));
            }
            @Override public void onStartTrackingTouch(SeekBar sb) { npSeeking = true; }
            @Override public void onStopTrackingTouch(SeekBar sb) {
                npSeeking = false;
                player.seekToSec(sb.getProgress());
            }
        });
        col.addView(npSeekBar, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        LinearLayout times = new LinearLayout(this);
        times.setOrientation(LinearLayout.HORIZONTAL);
        npCurTimeTv = makeText(fmtTime(player.getPositionSec()), 11.5f, false, cSub);
        npTotTimeTv = makeText(fmtTime(player.getDurationSec()), 11.5f, false, cSub);
        times.addView(npCurTimeTv, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        times.addView(npTotTimeTv);
        addFullWidth(col, times, dp(4), dp(2), dp(4), dp(14));

        // Transport Controls Row
        LinearLayout transport = new LinearLayout(this);
        transport.setOrientation(LinearLayout.HORIZONTAL);
        transport.setGravity(Gravity.CENTER);
        npShuffleIv = makePlainIconBtn(player.isSmartShuffle() ? "smart_shuffle" : "shuffle", dp(42), dp(20), player.isShuffle() ? cAccent : cSub, v -> player.toggleShuffle());
        ImageView prevIv = makePlainIconBtn("prev", dp(48), dp(24), cText, v -> player.playPrev());
        npPlayIv = new ImageView(this);
        npPlayIv.setScaleType(ImageView.ScaleType.CENTER);
        npPlayIv.setBackground(roundRect(cText, dp(32), 0, 0));
        npPlayIv.setImageDrawable(SfIcons.create(getResources(), player.isPlaying() ? "pause" : "play", dp(26), cBg));
        npPlayIv.setOnClickListener(v -> player.togglePlayPause());
        ImageView nextIv = makePlainIconBtn("next", dp(48), dp(24), cText, v -> player.playNext());
        npRepeatIv = makePlainIconBtn("repeat", dp(42), dp(20), player.getRepeatMode() > 0 ? cAccent : cSub, v -> player.cycleRepeat());

        transport.addView(npShuffleIv);
        addWithMargin(transport, prevIv, dp(8), 0, dp(8), 0);
        LinearLayout.LayoutParams pLp = new LinearLayout.LayoutParams(dp(64), dp(64));
        pLp.leftMargin = dp(8); pLp.rightMargin = dp(8);
        transport.addView(npPlayIv, pLp);
        addWithMargin(transport, nextIv, dp(8), 0, dp(8), 0);
        transport.addView(npRepeatIv);
        col.addView(transport);

        // Quick Actions Row (Like, Download Offline, Output)
        LinearLayout actRow = new LinearLayout(this);
        actRow.setOrientation(LinearLayout.HORIZONTAL);
        actRow.setGravity(Gravity.CENTER);
        boolean liked = engine.isTrackLiked(track.optString("id", ""));
        boolean dl = engine.isTrackDownloadedPublic(track.optString("id", ""));
        npLikeIv = makePlainIconBtn(liked ? "heart" : "heart_outline", dp(44), dp(22), liked ? 0xFFFF2D55 : cText, v -> {
            if (player.getCurrentTrack() != null) toggleLikeTrack(player.getCurrentTrack());
        });
        npDownloadIv = makePlainIconBtn(dl ? "check" : "download", dp(44), dp(22), dl ? cAccent : cText, v -> {
            JSONObject ct = player.getCurrentTrack();
            if (ct != null) downloadTrack(ct);
        });
        actRow.addView(npLikeIv);
        addWithMargin(actRow, npDownloadIv, dp(24), 0, 0, 0);
        addWithMargin(col, actRow, 0, dp(14), 0, dp(16));

        // Live Lyrics Panel
        LinearLayout lyricsCard = new LinearLayout(this);
        lyricsCard.setOrientation(LinearLayout.VERTICAL);
        lyricsCard.setPadding(dp(16), dp(14), dp(16), dp(14));
        lyricsCard.setBackground(roundRect(cCard, dp(18), cBorder, dp(1)));
        lyricsCard.addView(makeText("LYRICS", 11f, true, cSub));
        npLyricsTv = makeText(formatLyricsText(currentLyrics), 15f, false, cText);
        npLyricsTv.setLineSpacing(dp(4), 1f);
        addWithMargin(lyricsCard, npLyricsTv, 0, dp(8), 0, 0);
        addFullWidth(col, lyricsCard, 0, 0, 0, dp(16));

        // Up Next Queue
        LinearLayout qCard = new LinearLayout(this);
        qCard.setOrientation(LinearLayout.VERTICAL);
        qCard.setPadding(dp(14), dp(12), dp(14), dp(12));
        qCard.setBackground(roundRect(cCard, dp(18), 0, 0));
        qCard.addView(makeText(player.isSmartShuffle() ? "UP NEXT · ✦ SMART SHUFFLE" : "UP NEXT (PRELOADED)", 11f, true, player.isSmartShuffle() ? cAccent : cSub));
        List<JSONObject> q = player.getQueue();
        int curIdx = player.getQueueIndex();
        for (int i = Math.max(0, curIdx + 1); i < Math.min(q.size(), curIdx + 10); i++) {
            final JSONObject qt = q.get(i);
            qCard.addView(buildTrackRow(qt, q, player.getSourceLabel(), false, ""));
        }
        col.addView(qCard, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        dlg.setContentView(sv);
        if (dlg.getWindow() != null) {
            Window dwin = dlg.getWindow();
            dwin.setStatusBarColor(cBg);
            dwin.setNavigationBarColor(cBg);
            try { dwin.getDecorView().setBackgroundColor(cBg); } catch (Throwable ignored) {}
            if (Build.VERSION.SDK_INT >= 30) {
                WindowInsetsController ctrl = dwin.getInsetsController();
                if (ctrl != null) {
                    int mask = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
                    ctrl.setSystemBarsAppearance(isDark ? 0 : mask, mask);
                }
            }
        }
        dlg.show();
    }

    private String formatLyricsText(JSONObject lyr) {
        if (lyr == null || !lyr.optBoolean("found", false)) return "No lyrics found for this song yet.";
        String synced = lyr.optString("syncedLyrics", "");
        if (!synced.isEmpty()) {
            return synced.replaceAll("\\[\\d{2}:\\d{2}\\.\\d{2,3}\\]\\s*", "").trim();
        }
        String plain = lyr.optString("plainLyrics", "");
        return plain.isEmpty() ? "No lyrics found for this song yet." : plain.trim();
    }

    // =========================================================================
    // AUDIO OUTPUT DEVICE PICKER DIALOG (AirPods, Bluetooth, Earphones, Speakers)
    // =========================================================================
    @SuppressWarnings("deprecation")
    private void showAudioOutputDialog() {
        Dialog dlg = new Dialog(this);
        dlg.requestWindowFeature(Window.FEATURE_NO_TITLE);
        LinearLayout col = new LinearLayout(this);
        col.setOrientation(LinearLayout.VERTICAL);
        col.setPadding(dp(18), dp(16), dp(18), dp(16));
        col.setBackground(roundRect(cSurface, dp(22), cBorder, dp(1)));

        col.addView(makeText("Audio Output", 17f, true, cText));
        addWithMargin(col, makeText("Choose speaker, AirPods, Bluetooth, or earphones", 12f, false, cSub), 0, dp(2), 0, dp(12));

        List<JSONObject> devices = getAudioOutputDevices();
        for (JSONObject dev : devices) {
            final int id = dev.optInt("id", -1);
            final String name = dev.optString("name", "Speaker");
            final String type = dev.optString("type", "speaker");
            boolean active = dev.optBoolean("isDefault", false);

            LinearLayout row = new LinearLayout(this);
            row.setOrientation(LinearLayout.HORIZONTAL);
            row.setGravity(Gravity.CENTER_VERTICAL);
            row.setPadding(dp(12), dp(11), dp(12), dp(11));
            row.setBackground(roundRect(active ? cGlassPill : cCard, dp(14), active ? cText : cBorder, dp(1)));

            ImageView iv = new ImageView(this);
            iv.setImageDrawable(SfIcons.create(getResources(), "speaker".equals(type) ? "speaker" : "headphones", dp(18), cText));
            row.addView(iv, new LinearLayout.LayoutParams(dp(20), dp(20)));
            addWithMargin(row, makeText(name, 14f, active, cText), dp(10), 0, 0, 0);
            ((LinearLayout.LayoutParams) row.getChildAt(1).getLayoutParams()).weight = 1f;
            if (active) row.addView(makeText("✓", 14f, true, cAccent));

            row.setOnClickListener(v -> {
                selectAudioDeviceInternal(id);
                showToast("Output: " + name);
                dlg.dismiss();
            });
            addWithMargin(col, row, 0, 0, 0, dp(8));
        }

        dlg.setContentView(col);
        if (dlg.getWindow() != null) {
            dlg.getWindow().setBackgroundDrawableResource(android.R.color.transparent);
            dlg.getWindow().setLayout(dp(320), ViewGroup.LayoutParams.WRAP_CONTENT);
        }
        dlg.show();
    }

    @SuppressWarnings("deprecation")
    private List<JSONObject> getAudioOutputDevices() {
        List<JSONObject> out = new ArrayList<>();
        if (audioManager == null) return out;
        try {
            AudioDeviceInfo[] devs = audioManager.getDevices(AudioManager.GET_DEVICES_OUTPUTS);
            int commId = -1;
            if (Build.VERSION.SDK_INT >= 31) {
                try { AudioDeviceInfo c = audioManager.getCommunicationDevice(); if (c != null) commId = c.getId(); } catch (Throwable ignored) {}
            }
            boolean btActive = audioManager.isBluetoothA2dpOn() || audioManager.isBluetoothScoOn();
            boolean wiredActive = audioManager.isWiredHeadsetOn();
            Set<String> seen = new HashSet<>();
            int winner = -1;
            for (AudioDeviceInfo d : devs) {
                int t = d.getType();
                boolean ok = t == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER || t == AudioDeviceInfo.TYPE_WIRED_HEADSET
                    || t == AudioDeviceInfo.TYPE_WIRED_HEADPHONES || t == AudioDeviceInfo.TYPE_USB_HEADSET
                    || t == AudioDeviceInfo.TYPE_USB_DEVICE || t == AudioDeviceInfo.TYPE_BLUETOOTH_A2DP
                    || t == AudioDeviceInfo.TYPE_BLUETOOTH_SCO || t == AudioDeviceInfo.TYPE_HEARING_AID
                    || (Build.VERSION.SDK_INT >= 31 && (t == AudioDeviceInfo.TYPE_BLE_HEADSET || t == AudioDeviceInfo.TYPE_BLE_SPEAKER));
                if (!ok) continue;
                CharSequence p = d.getProductName();
                String name = t == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER ? "Phone Speaker"
                    : (p != null && !p.toString().trim().isEmpty() && !p.toString().equalsIgnoreCase(Build.MODEL) ? p.toString().trim()
                    : (t == AudioDeviceInfo.TYPE_BLUETOOTH_A2DP || t == AudioDeviceInfo.TYPE_BLUETOOTH_SCO ? "Bluetooth Audio" : "Wired Earphones"));
                String kind = t == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER ? "speaker" : "headphones";
                if (!seen.add(kind + ":" + name.toLowerCase(Locale.US))) continue;
                boolean isDef = (manualSelectedAudioId > 0 && d.getId() == manualSelectedAudioId)
                    || (commId > 0 && d.getId() == commId)
                    || (manualSelectedAudioId <= 0 && commId <= 0 && ((btActive && t == AudioDeviceInfo.TYPE_BLUETOOTH_A2DP) || (!btActive && wiredActive && (t == AudioDeviceInfo.TYPE_WIRED_HEADSET || t == AudioDeviceInfo.TYPE_WIRED_HEADPHONES)) || (!btActive && !wiredActive && t == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER)));
                JSONObject o = new JSONObject();
                o.put("id", d.getId()); o.put("name", name); o.put("type", kind); o.put("isDefault", isDef);
                if (isDef && winner < 0) winner = out.size();
                out.add(o);
            }
            if (!out.isEmpty()) {
                if (winner < 0) winner = 0;
                for (int i = 0; i < out.size(); i++) out.get(i).put("isDefault", i == winner);
            }
        } catch (Throwable ignored) {}
        return out;
    }

    @SuppressWarnings("deprecation")
    private void selectAudioDeviceInternal(int deviceId) {
        if (audioManager == null) return;
        manualSelectedAudioId = deviceId;
        try {
            AudioDeviceInfo target = null;
            for (AudioDeviceInfo d : audioManager.getDevices(AudioManager.GET_DEVICES_OUTPUTS)) {
                if (d.getId() == deviceId) { target = d; break; }
            }
            if (target == null) return;
            if (Build.VERSION.SDK_INT >= 31) {
                for (AudioDeviceInfo c : audioManager.getAvailableCommunicationDevices()) {
                    if (c.getId() == deviceId || c.getType() == target.getType()) {
                        audioManager.setCommunicationDevice(c);
                        return;
                    }
                }
                audioManager.clearCommunicationDevice();
            } else {
                audioManager.setSpeakerphoneOn(target.getType() == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER);
            }
        } catch (Throwable ignored) {}
    }

    // =========================================================================
    // QELORA CONNECT DIALOG (Offline QR Bitmap + 6-Digit Pair Code + LAN + BLE)
    // =========================================================================
    private void showConnectDialog() {
        Dialog dlg = new Dialog(this);
        activeConnectDialog = dlg;
        dlg.requestWindowFeature(Window.FEATURE_NO_TITLE);
        ScrollView sv = new ScrollView(this);
        sv.setBackground(roundRect(cSurface, dp(24), 0, 0));
        LinearLayout col = new LinearLayout(this);
        col.setOrientation(LinearLayout.VERTICAL);
        col.setPadding(dp(18), dp(16), dp(18), dp(18));
        sv.addView(col);

        LinearLayout hdr = new LinearLayout(this);
        hdr.setOrientation(LinearLayout.HORIZONTAL);
        hdr.setGravity(Gravity.CENTER_VERTICAL);
        hdr.addView(makeText("QELORA Connect", 18f, true, cText), new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        hdr.addView(makePillButton("✕", cCard, cText, v -> dlg.dismiss()));
        col.addView(hdr);

        // Built-in In-App QR Code Scanner Button (100% Native Camera2 + ZXing — ZERO Browser!)
        LinearLayout scanQrBtn = new LinearLayout(this);
        scanQrBtn.setOrientation(LinearLayout.HORIZONTAL);
        scanQrBtn.setGravity(Gravity.CENTER);
        scanQrBtn.setPadding(dp(16), dp(12), dp(16), dp(12));
        scanQrBtn.setBackground(rippleRoundRect(cAccent, dp(16)));
        ImageView scanQrIv = new ImageView(this);
        scanQrIv.setImageDrawable(SfIcons.create(getResources(), "qr_scan", dp(19), accentFg()));
        scanQrBtn.addView(scanQrIv, new LinearLayout.LayoutParams(dp(20), dp(20)));
        addWithMargin(scanQrBtn, makeText("Scan Mac QR Code (In-App)", 14f, true, accentFg()), dp(8), 0, 0, 0);
        scanQrBtn.setOnClickListener(v -> openNativeQrScanner());
        addFullWidth(col, scanQrBtn, 0, dp(12), 0, dp(12));

        // Host QR Code + 6-digit Pair Code
        JSONObject info = engine.getRemoteInfoDirect();
        String pairUrl = info.optString("pairUrl", "");
        String pairCode = info.optString("pairCode", "------");

        LinearLayout qrCard = new LinearLayout(this);
        qrCard.setOrientation(LinearLayout.HORIZONTAL);
        qrCard.setGravity(Gravity.CENTER_VERTICAL);
        qrCard.setPadding(dp(12), dp(12), dp(12), dp(12));
        qrCard.setBackground(roundRect(cCard, dp(18), 0, 0));
        ImageView qrIv = new ImageView(this);
        qrIv.setBackground(roundRect(Color.WHITE, dp(12), 0, 0));
        qrIv.setPadding(dp(6), dp(6), dp(6), dp(6));
        if (!pairUrl.isEmpty()) qrIv.setImageBitmap(NativeQrHelper.generateQrBitmap(pairUrl, dp(112)));
        qrCard.addView(qrIv, new LinearLayout.LayoutParams(dp(118), dp(118)));

        LinearLayout qrMeta = new LinearLayout(this);
        qrMeta.setOrientation(LinearLayout.VERTICAL);
        qrMeta.setPadding(dp(12), 0, 0, 0);
        qrMeta.addView(makeText("PAIR CODE", 10.5f, true, cSub));
        qrMeta.addView(makeText(pairCode, 22f, true, cText));
        qrMeta.addView(makeText(info.optString("ip", "") + ":" + info.optInt("port", LocalMusicServer.PORT), 11.5f, false, cSub));
        qrCard.addView(qrMeta, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        addFullWidth(col, qrCard, 0, 0, 0, dp(16));

        // Control Another Device (Wi-Fi + Bluetooth Scan + 6-Digit Code)
        LinearLayout scanHdr = new LinearLayout(this);
        scanHdr.setOrientation(LinearLayout.HORIZONTAL);
        scanHdr.setGravity(Gravity.CENTER_VERTICAL);
        scanHdr.addView(makeText("NEARBY DEVICES", 11f, true, cSub), new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        final LinearLayout devListBox = new LinearLayout(this);
        devListBox.setOrientation(LinearLayout.VERTICAL);

        Runnable doScan = () -> {
            devListBox.removeAllViews();
            devListBox.addView(makeText("Scanning Wi-Fi & Bluetooth...", 12.5f, false, cSub));
            startBleScanInternal();
            io.execute(() -> {
                List<JSONObject> lanDevs = toList(engine.discoverLanDevicesDirect());
                ui.post(() -> renderNearbyRemoteDevices(devListBox, lanDevs, dlg));
            });
        };
        bleRefreshUiCallback = () -> {
            io.execute(() -> {
                List<JSONObject> lanDevs = toList(engine.discoverLanDevicesDirect());
                ui.post(() -> renderNearbyRemoteDevices(devListBox, lanDevs, dlg));
            });
        };
        scanHdr.addView(makePillButton("Scan", cCard, cText, v -> doScan.run()));
        col.addView(scanHdr);
        addFullWidth(col, devListBox, 0, dp(8), 0, dp(14));
        doScan.run();

        // Instant 6-Digit Pair Code or IP Connect
        col.addView(makeText("CONNECT BY 6-DIGIT CODE OR IP", 11f, true, cSub));
        LinearLayout manRow = new LinearLayout(this);
        manRow.setOrientation(LinearLayout.HORIZONTAL);
        EditText codeOrIpEt = new EditText(this);
        codeOrIpEt.setHint("6-digit code or 192.168.1.x");
        codeOrIpEt.setHintTextColor(cSub);
        codeOrIpEt.setTextColor(cText);
        codeOrIpEt.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f);
        codeOrIpEt.setSingleLine(true);
        codeOrIpEt.setBackground(roundRect(cCard, dp(12), cBorder, dp(1)));
        codeOrIpEt.setPadding(dp(10), dp(9), dp(10), dp(9));
        LinearLayout.LayoutParams cLp = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        cLp.rightMargin = dp(8);
        manRow.addView(codeOrIpEt, cLp);
        manRow.addView(makePillButton("Pair", cAccent, accentFg(), v -> {
            String input = codeOrIpEt.getText().toString().trim();
            if (input.isEmpty()) return;
            hideKeyboard();
            if (input.matches("^\\d{6}$")) {
                showToast("Finding device with code " + input + "...");
                io.execute(() -> {
                    List<JSONObject> found = toList(engine.discoverLanDevicesDirect());
                    for (JSONObject d : found) {
                        if (input.equals(d.optString("pairCode", ""))) {
                            String base = d.optString("baseUrl", "http://" + d.optString("ip", "") + ":" + d.optInt("port", 54321));
                            ui.post(() -> {
                                player.connectLanRemote(d.optString("deviceName", "QELORA"), base, d.optString("token", input));
                                dlg.dismiss();
                            });
                            return;
                        }
                    }
                    ui.post(() -> showToast("No QELORA host found with code " + input));
                });
            } else {
                String base = input.startsWith("http") ? input : ("http://" + (input.contains(":") ? input : input + ":54321"));
                player.connectLanRemote(input, base, "");
                dlg.dismiss();
            }
        }));
        addFullWidth(col, manRow, 0, dp(8), 0, 0);

        dlg.setContentView(sv);
        if (dlg.getWindow() != null) {
            dlg.getWindow().setBackgroundDrawableResource(android.R.color.transparent);
            dlg.getWindow().setLayout(dp(336), ViewGroup.LayoutParams.WRAP_CONTENT);
        }
        dlg.show();
    }

    private void renderNearbyRemoteDevices(LinearLayout box, List<JSONObject> lanDevs, Dialog dlg) {
        box.removeAllViews();
        List<JSONObject> all = new ArrayList<>(lanDevs);
        all.addAll(discoveredBle.values());
        if (all.isEmpty()) {
            box.addView(makeText("No QELORA devices detected nearby yet.", 12.5f, false, cSub));
            return;
        }
        for (JSONObject d : all) {
            final boolean isBle = d.has("bleAddress") && !d.has("ip");
            final String name = d.optString("deviceName", "QELORA Device");
            LinearLayout row = new LinearLayout(this);
            row.setOrientation(LinearLayout.HORIZONTAL);
            row.setGravity(Gravity.CENTER_VERTICAL);
            row.setPadding(dp(12), dp(10), dp(12), dp(10));
            row.setBackground(roundRect(cCard, dp(14), cBorder, dp(1)));
            LinearLayout m = new LinearLayout(this);
            m.setOrientation(LinearLayout.VERTICAL);
            m.addView(makeText(name, 13.5f, true, cText));
            m.addView(makeText(isBle ? "Bluetooth LE" : ("Wi-Fi · " + d.optString("ip", "")), 11.5f, false, cSub));
            row.addView(m, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
            row.addView(makePillButton("Connect", cAccent, Color.BLACK, v -> {
                if (isBle) {
                    connectBleDeviceInternal(d.optString("bleAddress", ""));
                    player.connectBleRemote(name);
                } else {
                    String base = d.optString("baseUrl", "http://" + d.optString("ip", "") + ":" + d.optInt("port", 54321));
                    player.connectLanRemote(name, base, d.optString("token", ""));
                }
                dlg.dismiss();
            }));
            addWithMargin(box, row, 0, 0, 0, dp(8));
        }
    }

    // =========================================================================
    // Bluetooth LE Scanner & GATT Remote Control
    // =========================================================================
    private boolean hasBlePermissions() {
        if (Build.VERSION.SDK_INT >= 31) {
            return checkSelfPermission(Manifest.permission.BLUETOOTH_SCAN) == PackageManager.PERMISSION_GRANTED
                && checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) == PackageManager.PERMISSION_GRANTED;
        }
        return checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }

    @SuppressLint("MissingPermission")
    private void startBleScanInternal() {
        if (!hasBlePermissions()) {
            pendingBleScanAfterPerm = true;
            if (Build.VERSION.SDK_INT >= 31) {
                requestPermissions(new String[]{Manifest.permission.BLUETOOTH_SCAN, Manifest.permission.BLUETOOTH_CONNECT}, REQ_BLE_PERMS);
            } else {
                requestPermissions(new String[]{Manifest.permission.ACCESS_FINE_LOCATION}, REQ_BLE_PERMS);
            }
            return;
        }
        try {
            BluetoothManager bm = (BluetoothManager) getSystemService(Context.BLUETOOTH_SERVICE);
            BluetoothAdapter adapter = bm != null ? bm.getAdapter() : null;
            if (adapter == null || !adapter.isEnabled()) return;
            bleScanner = adapter.getBluetoothLeScanner();
            if (bleScanner == null) return;
            stopBleScanInternal();
            bleScanCallback = new ScanCallback() {
                @Override
                public void onScanResult(int callbackType, ScanResult result) {
                    if (result == null || result.getDevice() == null) return;
                    String addr = result.getDevice().getAddress();
                    if (addr == null || addr.isEmpty()) return;
                    String name = null;
                    try { name = result.getDevice().getName(); } catch (Throwable ignored) {}
                    if ((name == null || name.isEmpty()) && result.getScanRecord() != null) name = result.getScanRecord().getDeviceName();
                    if (name == null || name.isEmpty()) name = "QELORA Host";
                    try {
                        JSONObject o = new JSONObject();
                        o.put("bleAddress", addr);
                        o.put("deviceName", name);
                        discoveredBle.put(addr, o);
                        if (bleRefreshUiCallback != null) ui.post(bleRefreshUiCallback);
                    } catch (Throwable ignored) {}
                }
            };
            ScanFilter f = new ScanFilter.Builder().setServiceUuid(new ParcelUuid(QELORA_SERVICE_UUID)).build();
            bleScanner.startScan(Collections.singletonList(f), new ScanSettings.Builder().setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY).build(), bleScanCallback);
            isBleScanning = true;
            ui.postDelayed(this::stopBleScanInternal, 7000);
        } catch (Throwable ignored) {}
    }

    @SuppressLint("MissingPermission")
    private void stopBleScanInternal() {
        if (isBleScanning && bleScanner != null && bleScanCallback != null) {
            try { bleScanner.stopScan(bleScanCallback); } catch (Throwable ignored) {}
        }
        isBleScanning = false;
    }

    @SuppressLint("MissingPermission")
    private void connectBleDeviceInternal(String address) {
        if (address == null || address.isEmpty() || !hasBlePermissions()) return;
        stopBleScanInternal();
        disconnectBleInternal();
        try {
            BluetoothManager bm = (BluetoothManager) getSystemService(Context.BLUETOOTH_SERVICE);
            BluetoothAdapter adapter = bm != null ? bm.getAdapter() : null;
            if (adapter == null) return;
            BluetoothDevice dev = adapter.getRemoteDevice(address);
            activeGatt = dev.connectGatt(this, false, new BluetoothGattCallback() {
                @Override public void onConnectionStateChange(BluetoothGatt gatt, int status, int newState) {
                    if (newState == BluetoothProfile.STATE_CONNECTED) try { gatt.discoverServices(); } catch (Throwable ignored) {}
                    else if (newState == BluetoothProfile.STATE_DISCONNECTED) cmdCharacteristic = null;
                }
                @Override public void onServicesDiscovered(BluetoothGatt gatt, int status) {
                    if (status != BluetoothGatt.GATT_SUCCESS) return;
                    BluetoothGattService svc = gatt.getService(QELORA_SERVICE_UUID);
                    if (svc != null) cmdCharacteristic = svc.getCharacteristic(QELORA_CMD_CHAR_UUID);
                }
            }, BluetoothDevice.TRANSPORT_LE);
        } catch (Throwable ignored) {}
    }

    @SuppressLint("MissingPermission")
    @SuppressWarnings("deprecation")
    private void sendBleCommandInternal(String cmd) {
        if (activeGatt == null || cmdCharacteristic == null || cmd == null) return;
        try {
            byte[] data = cmd.getBytes(StandardCharsets.UTF_8);
            if (Build.VERSION.SDK_INT >= 33) activeGatt.writeCharacteristic(cmdCharacteristic, data, BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT);
            else { cmdCharacteristic.setValue(data); activeGatt.writeCharacteristic(cmdCharacteristic); }
        } catch (Throwable ignored) {}
    }

    @SuppressLint("MissingPermission")
    private void disconnectBleInternal() {
        cmdCharacteristic = null;
        if (activeGatt != null) {
            try { activeGatt.disconnect(); } catch (Throwable ignored) {}
            try { activeGatt.close(); } catch (Throwable ignored) {}
            activeGatt = null;
        }
    }

    // =========================================================================
    // NativeMediaController.Listener Callbacks
    // =========================================================================
    @Override
    public void onStateChanged() {
        JSONObject t = player.getCurrentTrack();
        if (remoteBanner != null) {
            boolean rem = player.isControllingRemote();
            remoteBanner.setVisibility(rem ? View.VISIBLE : View.GONE);
            if (rem && remoteBannerTv != null) remoteBannerTv.setText(player.getRemoteBannerText());
        }
        if (t != null) {
            if (miniTitleTv != null) miniTitleTv.setText(t.optString("title", "QELORA"));
            if (miniArtistTv != null) miniArtistTv.setText(player.isBuffering() ? "Loading..." : t.optString("artist", "QELORA"));
            if (miniCoverIv != null) loadImage(t.optString("thumbnail", ""), miniCoverIv);
            boolean liked = engine.isTrackLiked(t.optString("id", ""));
            if (miniLikeIv != null) miniLikeIv.setImageDrawable(SfIcons.create(getResources(), liked ? "heart" : "heart_outline", dp(18), liked ? 0xFFFF2D55 : cSub));
        }
        if (miniPlayIv != null) {
            miniPlayIv.setImageDrawable(SfIcons.create(getResources(), player.isPlaying() ? "pause" : "play", dp(18), cBg));
        }
        if (nowPlayingDialog != null && nowPlayingDialog.isShowing() && t != null) {
            if (npTitleTv != null) npTitleTv.setText(t.optString("title", ""));
            if (npArtistTv != null) npArtistTv.setText(t.optString("artist", ""));
            if (npCoverIv != null) loadImage(t.optString("thumbnail", ""), npCoverIv);
            if (npPlayIv != null) npPlayIv.setImageDrawable(SfIcons.create(getResources(), player.isPlaying() ? "pause" : "play", dp(26), cBg));
            if (npShuffleIv != null) npShuffleIv.setImageDrawable(SfIcons.create(getResources(), player.isSmartShuffle() ? "smart_shuffle" : "shuffle", dp(20), player.isShuffle() ? cAccent : cSub));
            if (npRepeatIv != null) npRepeatIv.setImageDrawable(SfIcons.create(getResources(), "repeat", dp(20), player.getRepeatMode() > 0 ? cAccent : cSub));
            boolean liked = engine.isTrackLiked(t.optString("id", ""));
            boolean dl = engine.isTrackDownloadedPublic(t.optString("id", ""));
            if (npLikeIv != null) npLikeIv.setImageDrawable(SfIcons.create(getResources(), liked ? "heart" : "heart_outline", dp(22), liked ? 0xFFFF2D55 : cText));
            if (npDownloadIv != null) npDownloadIv.setImageDrawable(SfIcons.create(getResources(), dl ? "check" : "download", dp(22), dl ? cAccent : cText));
        }
    }

    @Override
    public void onProgress(int curSec, int durSec) {
        if (miniProgressBar != null && durSec > 0) {
            miniProgressBar.setProgress((int) ((curSec * 1000L) / durSec));
        }
        if (nowPlayingDialog != null && nowPlayingDialog.isShowing() && !npSeeking) {
            if (npSeekBar != null) {
                npSeekBar.setMax(Math.max(1, durSec));
                npSeekBar.setProgress(curSec);
            }
            if (npCurTimeTv != null) npCurTimeTv.setText(fmtTime(curSec));
            if (npTotTimeTv != null) npTotTimeTv.setText(fmtTime(durSec));
        }
    }

    @Override
    public void onLyricsLoaded(String trackId, JSONObject lyrics) {
        currentLyricsTrackId = trackId;
        currentLyrics = lyrics != null ? lyrics : new JSONObject();
        if (nowPlayingDialog != null && nowPlayingDialog.isShowing() && npLyricsTv != null) {
            npLyricsTv.setText(formatLyricsText(currentLyrics));
        }
    }

    @Override
    public void onToast(String msg) {
        showToast(msg);
    }

    // =========================================================================
    // Reusable Native Track Cards & Rows
    // =========================================================================
    private View buildSquareTrackCard(final JSONObject track, final List<JSONObject> queue, final String src, int sizePx) {
        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(sizePx, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.rightMargin = dp(12);
        card.setLayoutParams(lp);

        ImageView art = new ImageView(this);
        art.setScaleType(ImageView.ScaleType.CENTER_CROP);
        art.setBackground(roundRect(cCard, dp(16), cBorder, dp(1)));
        art.setClipToOutline(true);
        loadImage(track.optString("thumbnail", ""), art);
        card.addView(art, new LinearLayout.LayoutParams(sizePx, sizePx));

        TextView tTv = makeText(track.optString("title", ""), 13f, true, cText);
        tTv.setSingleLine(true);
        tTv.setEllipsize(TextUtils.TruncateAt.END);
        addWithMargin(card, tTv, dp(2), dp(7), dp(2), 0);

        TextView aTv = makeText(track.optString("artist", ""), 11.5f, false, cSub);
        aTv.setSingleLine(true);
        aTv.setEllipsize(TextUtils.TruncateAt.END);
        aTv.setOnClickListener(v -> openArtistPage(track.optString("artist", "")));
        addWithMargin(card, aTv, dp(2), dp(1), dp(2), 0);

        card.setOnClickListener(v -> player.playTrack(track, queue, src, false, ""));
        return card;
    }

    private View buildTwoColumnTrackGrid(List<JSONObject> tracks, String src) {
        LinearLayout grid = new LinearLayout(this);
        grid.setOrientation(LinearLayout.VERTICAL);
        int colW = (getResources().getDisplayMetrics().widthPixels - dp(44)) / 2;
        for (int i = 0; i < tracks.size(); i += 2) {
            LinearLayout row = new LinearLayout(this);
            row.setOrientation(LinearLayout.HORIZONTAL);
            View left = buildSquareTrackCard(tracks.get(i), tracks, src, colW);
            ((LinearLayout.LayoutParams) left.getLayoutParams()).rightMargin = dp(12);
            row.addView(left);
            if (i + 1 < tracks.size()) {
                View right = buildSquareTrackCard(tracks.get(i + 1), tracks, src, colW);
                ((LinearLayout.LayoutParams) right.getLayoutParams()).rightMargin = 0;
                row.addView(right);
            }
            addWithMargin(grid, row, 0, 0, 0, dp(14));
        }
        return grid;
    }

    private View buildTrackRow(final JSONObject track, final List<JSONObject> queue, final String src, final boolean buildVibe, final String searchQ) {
        final String id = track.optString("id", "");
        LinearLayout row = new LinearLayout(this);
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setGravity(Gravity.CENTER_VERTICAL);
        row.setPadding(dp(8), dp(8), dp(8), dp(8));
        row.setBackground(roundRect(cCard, dp(14), 0, 0));

        ImageView art = new ImageView(this);
        art.setScaleType(ImageView.ScaleType.CENTER_CROP);
        art.setBackground(roundRect(cSurface, dp(10), 0, 0));
        art.setClipToOutline(true);
        loadImage(track.optString("thumbnail", ""), art);
        row.addView(art, new LinearLayout.LayoutParams(dp(46), dp(46)));

        LinearLayout meta = new LinearLayout(this);
        meta.setOrientation(LinearLayout.VERTICAL);
        meta.setPadding(dp(10), 0, dp(6), 0);
        TextView tTv = makeText(track.optString("title", ""), 14f, true, cText);
        tTv.setSingleLine(true);
        tTv.setEllipsize(TextUtils.TruncateAt.END);
        String artistDisplay = (track.optBoolean("smartPick", false) ? "✦ Smart · " : "") + track.optString("artist", "") + " · " + track.optString("durationStr", "");
        TextView aTv = makeText(artistDisplay, 12f, false, track.optBoolean("smartPick", false) ? cAccent : cSub);
        aTv.setSingleLine(true);
        aTv.setEllipsize(TextUtils.TruncateAt.END);
        aTv.setOnClickListener(v -> openArtistPage(track.optString("artist", "")));
        meta.addView(tTv);
        meta.addView(aTv);
        row.addView(meta, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

        boolean liked = engine.isTrackLiked(id);
        final ImageView heartBtn = makePlainIconBtn(liked ? "heart" : "heart_outline", dp(34), dp(18), liked ? 0xFFFF2D55 : cSub, null);
        heartBtn.setOnClickListener(v -> {
            boolean nowLiked = toggleLikeTrack(track);
            heartBtn.setImageDrawable(SfIcons.create(getResources(), nowLiked ? "heart" : "heart_outline", dp(18), nowLiked ? 0xFFFF2D55 : cSub));
        });
        row.addView(heartBtn);

        boolean dl = engine.isTrackDownloadedPublic(id);
        final ImageView dlBtn = makePlainIconBtn(dl ? "check" : "download", dp(34), dp(17), dl ? cAccent : cSub, null);
        dlBtn.setOnClickListener(v -> {
            if (engine.isTrackDownloadedPublic(id)) {
                engine.removeDownloadDirect(id);
                showToast("Removed offline download");
                dlBtn.setImageDrawable(SfIcons.create(getResources(), "download", dp(17), cSub));
                if ("library".equals(activeTab)) renderMergedLibraryView();
            } else {
                downloadTrack(track);
                dlBtn.setImageDrawable(SfIcons.create(getResources(), "check", dp(17), cAccent));
            }
        });
        row.addView(dlBtn);

        row.setOnClickListener(v -> {
            hideKeyboard();
            player.playTrack(track, queue, src, buildVibe, searchQ);
        });
        LinearLayout.LayoutParams rlp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        rlp.bottomMargin = dp(8);
        row.setLayoutParams(rlp);
        return row;
    }

    private boolean toggleLikeTrack(JSONObject track) {
        boolean nowLiked = engine.toggleFavoriteDirect(track);
        showToast(nowLiked ? "Saved to Library" : "Removed from Library");
        if (nowLiked && player.isAutoDownloadLiked() && !engine.isTrackDownloadedPublic(track.optString("id", ""))) {
            downloadTrack(track);
        }
        onStateChanged();
        if ("library".equals(activeTab)) renderMergedLibraryView();
        return nowLiked;
    }

    private void downloadTrack(JSONObject track) {
        showToast("Downloading for offline playback...");
        engine.startDownloadDirect(track, () -> ui.post(() -> {
            showToast("Saved offline: " + track.optString("title", "Track"));
            onStateChanged();
            if ("library".equals(activeTab)) renderMergedLibraryView();
        }));
    }

    // =========================================================================
    // Back Navigation, Permissions & Lifecycle
    // =========================================================================
    private void handleBackAction() {
        if (nowPlayingDialog != null && nowPlayingDialog.isShowing()) { nowPlayingDialog.dismiss(); return; }
        if ("artist_detail".equals(activeTab)) { switchTab("artists"); return; }
        if ("search".equals(activeTab)) { switchTab(prevTabBeforeSearch); return; }
        if (!"home".equals(activeTab)) { switchTab("home"); return; }
        moveTaskToBack(true);
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() { handleBackAction(); }

    @Override
    public void onConfigurationChanged(Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        if ("system".equals(themePref)) {
            resolveThemePalette();
            applySystemBarsTheme();
            rebuildFullShellKeepingState();
        }
    }

    private void openNativeQrScanner() {
        if (checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
            pendingQrScanAfterPerm = true;
            requestPermissions(new String[]{Manifest.permission.CAMERA}, REQ_CAMERA_PERMS);
            return;
        }
        new NativeQrScannerDialog(this, rawText -> {
            if (!handleQrOrDeepLink(rawText)) {
                showToast("Not a valid QELORA QR code");
            }
        }).show();
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == REQ_BLE_PERMS && pendingBleScanAfterPerm) {
            pendingBleScanAfterPerm = false;
            if (grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED) startBleScanInternal();
        } else if (requestCode == REQ_CAMERA_PERMS && pendingQrScanAfterPerm) {
            pendingQrScanAfterPerm = false;
            if (grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED) openNativeQrScanner();
            else showToast("Camera permission needed to scan QR code");
        }
    }

    @Override
    protected void onDestroy() {
        ui.removeCallbacks(shortsProgressTick);
        releaseShortsPlayer();
        stopBleScanInternal();
        disconnectBleInternal();
        if (ambientEngine != null) ambientEngine.stop();
        if (player != null) player.destroy();
        if (audioManager != null && audioDeviceCallback != null) {
            try { audioManager.unregisterAudioDeviceCallback(audioDeviceCallback); } catch (Throwable ignored) {}
        }
        if (receiverRegistered) {
            try { unregisterReceiver(mediaControlReceiver); } catch (Throwable ignored) {}
            receiverRegistered = false;
        }
        if (Build.VERSION.SDK_INT >= 33 && backCallbackObj instanceof OnBackInvokedCallback) {
            try { getOnBackInvokedDispatcher().unregisterOnBackInvokedCallback((OnBackInvokedCallback) backCallbackObj); } catch (Throwable ignored) {}
        }
        io.shutdownNow();
        super.onDestroy();
    }

    // =========================================================================
    // Native UI Micro-Helpers
    // =========================================================================
    private int dp(int v) { return Math.round(v * getResources().getDisplayMetrics().density); }

    private GradientDrawable roundRect(int fillColor, int radiusPx, int strokeColor, int strokePx) {
        GradientDrawable d = new GradientDrawable();
        d.setColor(fillColor);
        d.setCornerRadius(radiusPx);
        return d;
    }

    private Drawable rippleRoundRect(int fillColor, int radiusPx) {
        GradientDrawable content = roundRect(fillColor, radiusPx, 0, 0);
        int rippleColor = isDark ? 0x26FFFFFF : 0x1A000000;
        return new RippleDrawable(ColorStateList.valueOf(rippleColor), content, content);
    }

    private TextView makeText(String s, float sp, boolean bold, int color) {
        TextView tv = new TextView(this);
        tv.setText(s);
        tv.setTextSize(TypedValue.COMPLEX_UNIT_SP, sp);
        tv.setTextColor(color);
        if (bold) tv.setTypeface(Typeface.DEFAULT_BOLD);
        return tv;
    }

    private TextView makeTitle(String s) { return makeText(s, 26f, true, cText); }
    private TextView makeSectionHeading(String s) { return makeText(s, 17f, true, cText); }

    private TextView makePillButton(String label, int bg, int fg, View.OnClickListener click) {
        TextView tv = makeText(label, 12.5f, true, fg);
        tv.setBackground(bg == Color.TRANSPARENT ? roundRect(bg, dp(999), 0, 0) : rippleRoundRect(bg, dp(999)));
        tv.setPadding(dp(14), dp(8), dp(14), dp(8));
        tv.setGravity(Gravity.CENTER);
        if (click != null) tv.setOnClickListener(click);
        return tv;
    }

    private ImageView makeCircleIconBtn(String icon, int sizePx, int iconPx, View.OnClickListener click) {
        ImageView iv = new ImageView(this);
        iv.setScaleType(ImageView.ScaleType.CENTER);
        iv.setBackground(rippleRoundRect(cGlassBg, dp(999)));
        iv.setImageDrawable(SfIcons.create(getResources(), icon, iconPx, cText));
        iv.setLayoutParams(new LinearLayout.LayoutParams(sizePx, sizePx));
        iv.setOnClickListener(click);
        return iv;
    }

    private ImageView makePlainIconBtn(String icon, int boxPx, int iconPx, int color, View.OnClickListener click) {
        ImageView iv = new ImageView(this);
        iv.setScaleType(ImageView.ScaleType.CENTER);
        iv.setImageDrawable(SfIcons.create(getResources(), icon, iconPx, color));
        iv.setLayoutParams(new LinearLayout.LayoutParams(boxPx, boxPx));
        if (click != null) iv.setOnClickListener(click);
        return iv;
    }

    private ScrollView makeScrollContainer() {
        ScrollView sv = new ScrollView(this);
        sv.setVerticalScrollBarEnabled(false);
        sv.setOverScrollMode(View.OVER_SCROLL_NEVER);
        return sv;
    }

    private LinearLayout makePageColumn() {
        LinearLayout col = new LinearLayout(this);
        col.setOrientation(LinearLayout.VERTICAL);
        col.setPadding(dp(16), dp(6), dp(16), dp(165)); // Breathing room above floating mini-player + glassy navbar!
        return col;
    }

    private int accentFg() {
        int r = (cAccent >> 16) & 0xFF;
        int g = (cAccent >> 8) & 0xFF;
        int b = cAccent & 0xFF;
        double lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255.0;
        return lum > 0.58 ? 0xFF111114 : Color.WHITE;
    }

    private Drawable makeSleekProgressDrawable(int trackColor, int fillColor, int radiusPx) {
        GradientDrawable bg = roundRect(trackColor, radiusPx, 0, 0);
        GradientDrawable fill = roundRect(fillColor, radiusPx, 0, 0);
        ClipDrawable clip = new ClipDrawable(fill, Gravity.START, ClipDrawable.HORIZONTAL);
        LayerDrawable ld = new LayerDrawable(new Drawable[]{ bg, clip });
        ld.setId(0, android.R.id.background);
        ld.setId(1, android.R.id.progress);
        return ld;
    }

    private void addFullWidth(LinearLayout parent, View child, int l, int t, int r, int b) {
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.setMargins(l, t, r, b);
        parent.addView(child, lp);
    }

    private void addWithMargin(ViewGroup parent, View child, int l, int t, int r, int b) {
        ViewGroup.LayoutParams existing = child.getLayoutParams();
        LinearLayout.LayoutParams lp = existing instanceof LinearLayout.LayoutParams
            ? (LinearLayout.LayoutParams) existing
            : new LinearLayout.LayoutParams(
                existing != null ? existing.width : ViewGroup.LayoutParams.WRAP_CONTENT,
                existing != null ? existing.height : ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.setMargins(l, t, r, b);
        parent.addView(child, lp);
    }

    private static Bitmap trimYouTubeLetterbox(Bitmap src) {
        if (src == null) return null;
        int w = src.getWidth(), h = src.getHeight();
        if (w < 80 || h < 80) return src;
        // Fast bulk row/col scan (avoids slow per-pixel JNI calls and GC stutter)
        int[] rowBuf = new int[w];
        int top = 0, maxTrimY = (int) (h * 0.22f);
        int stepX = Math.max(1, w / 16);
        while (top < maxTrimY) {
            src.getPixels(rowBuf, 0, w, 0, top, w, 1);
            long sum = 0; int cnt = 0;
            for (int x = stepX; x < w - stepX; x += stepX) {
                int px = rowBuf[x];
                sum += ((px >> 16) & 0xFF) + ((px >> 8) & 0xFF) + (px & 0xFF);
                cnt++;
            }
            if (cnt > 0 && sum / (cnt * 3) > 18) break;
            top++;
        }
        int bottom = h - 1;
        while (bottom > h - maxTrimY) {
            src.getPixels(rowBuf, 0, w, 0, bottom, w, 1);
            long sum = 0; int cnt = 0;
            for (int x = stepX; x < w - stepX; x += stepX) {
                int px = rowBuf[x];
                sum += ((px >> 16) & 0xFF) + ((px >> 8) & 0xFF) + (px & 0xFF);
                cnt++;
            }
            if (cnt > 0 && sum / (cnt * 3) > 18) break;
            bottom--;
        }
        int colH = Math.max(1, bottom - top + 1);
        int[] colBuf = new int[colH];
        int stepY = Math.max(1, colH / 16);
        int left = 0, maxTrimX = (int) (w * 0.22f);
        while (left < maxTrimX) {
            src.getPixels(colBuf, 0, 1, left, top, 1, colH);
            long sum = 0; int cnt = 0;
            for (int y = stepY; y < colH - stepY; y += stepY) {
                int px = colBuf[y];
                sum += ((px >> 16) & 0xFF) + ((px >> 8) & 0xFF) + (px & 0xFF);
                cnt++;
            }
            if (cnt > 0 && sum / (cnt * 3) > 18) break;
            left++;
        }
        int right = w - 1;
        while (right > w - maxTrimX) {
            src.getPixels(colBuf, 0, 1, right, top, 1, colH);
            long sum = 0; int cnt = 0;
            for (int y = stepY; y < colH - stepY; y += stepY) {
                int px = colBuf[y];
                sum += ((px >> 16) & 0xFF) + ((px >> 8) & 0xFF) + (px & 0xFF);
                cnt++;
            }
            if (cnt > 0 && sum / (cnt * 3) > 18) break;
            right--;
        }
        int nw = right - left + 1;
        int nh = bottom - top + 1;
        if (nw >= w / 2 && nh >= h / 2 && (top > 4 || h - 1 - bottom > 4 || left > 4 || w - 1 - right > 4)) {
            try {
                Bitmap cropped = Bitmap.createBitmap(src, left, top, nw, nh);
                if (cropped != src) src.recycle();
                return cropped;
            } catch (Throwable ignored) {}
        }
        return src;
    }

    private void loadImage(final String url, final ImageView target) {
        if (url == null || url.isEmpty() || target == null) return;
        target.setTag(url);
        Bitmap cached = imageCache.get(url);
        if (cached != null) {
            target.setAlpha(1f);
            target.setImageBitmap(cached);
            return;
        }
        io.execute(() -> {
            HttpURLConnection conn = null;
            try {
                conn = (HttpURLConnection) new URL(url).openConnection();
                conn.setConnectTimeout(6000);
                conn.setReadTimeout(8000);
                conn.setRequestProperty("User-Agent", "QELORA/2.4");
                if (conn.getResponseCode() >= 200 && conn.getResponseCode() < 300) {
                    try (InputStream is = conn.getInputStream()) {
                        Bitmap bmp = trimYouTubeLetterbox(BitmapFactory.decodeStream(is));
                        if (bmp != null) {
                            imageCache.put(url, bmp);
                            ui.post(() -> {
                                if (url.equals(target.getTag())) {
                                    target.setAlpha(0f);
                                    target.setImageBitmap(bmp);
                                    target.animate().alpha(1f).setDuration(160).withLayer().start();
                                }
                            });
                        }
                    }
                }
            } catch (Throwable ignored) {
            } finally {
                if (conn != null) conn.disconnect();
            }
        });
    }

    private void hideKeyboard() {
        try {
            InputMethodManager imm = (InputMethodManager) getSystemService(Context.INPUT_METHOD_SERVICE);
            View f = getCurrentFocus();
            if (imm != null && f != null) imm.hideSoftInputFromWindow(f.getWindowToken(), 0);
        } catch (Throwable ignored) {}
    }

    private void showToast(String msg) {
        ui.post(() -> Toast.makeText(MainActivity.this, msg, Toast.LENGTH_SHORT).show());
    }

    private static List<JSONObject> toList(JSONArray arr) {
        List<JSONObject> out = new ArrayList<>();
        if (arr == null) return out;
        for (int i = 0; i < arr.length(); i++) {
            JSONObject o = arr.optJSONObject(i);
            if (o != null) out.add(o);
        }
        return out;
    }

    private static String fmtTime(int sec) {
        if (sec < 0) sec = 0;
        int m = sec / 60;
        int s = sec % 60;
        return m + ":" + (s < 10 ? "0" : "") + s;
    }

    private static class SimpleSeekListener implements SeekBar.OnSeekBarChangeListener {
        interface OnChange { void onValue(int p); }
        private final OnChange cb;
        SimpleSeekListener(OnChange cb) { this.cb = cb; }
        @Override public void onProgressChanged(SeekBar sb, int p, boolean fromUser) { if (fromUser) cb.onValue(p); }
        @Override public void onStartTrackingTouch(SeekBar sb) {}
        @Override public void onStopTrackingTouch(SeekBar sb) {}
    }
}

package com.qelora.android;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.media.MediaMetadata;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;

import java.io.IOException;

/**
 * Foreground Media Playback Service for QELORA Android.
 * Owns the embedded pure-Java LocalMusicServer on 0.0.0.0:54321,
 * maintains MediaSession lockscreen/notification controls, and keeps audio
 * playing smoothly when the screen is off or the app is in the background.
 */
public class MusicService extends Service {
    public static final String CHANNEL_ID = "qelora_playback";
    public static final int NOTIF_ID = 1001;

    public static final String ACTION_UPDATE_STATE = "com.qelora.android.UPDATE_STATE";
    public static final String ACTION_MEDIA_CONTROL = "com.qelora.android.MEDIA_CONTROL";
    public static final String EXTRA_CMD = "cmd";
    public static final String EXTRA_TITLE = "title";
    public static final String EXTRA_ARTIST = "artist";
    public static final String EXTRA_PLAYING = "playing";

    public static final String CMD_PLAY_PAUSE = "toggle";
    public static final String CMD_NEXT = "next";
    public static final String CMD_PREV = "prev";

    private static final Object SERVER_LOCK = new Object();
    private static LocalMusicServer sharedServer;

    private MediaSession mediaSession;
    private PowerManager.WakeLock wakeLock;
    private WifiManager.WifiLock wifiLock;
    private AudioManager audioManager;
    private AudioFocusRequest audioFocusRequest;
    private String currentTitle = "QELORA";
    private String currentArtist = "Ready to play";
    private boolean isPlaying = false;

    public static LocalMusicServer ensureServerStarted(Context ctx) {
        synchronized (SERVER_LOCK) {
            if (sharedServer == null) {
                final Context appCtx = ctx.getApplicationContext();
                LocalMusicServer.AssetProvider assets = path -> appCtx.getAssets().open(path);
                LocalMusicServer.ColorExtractor colorExtractor = MusicService::extractDominantRgb;
                sharedServer = new LocalMusicServer(appCtx.getFilesDir(), appCtx.getCacheDir(), assets, colorExtractor);
                String model = Build.MODEL != null && !Build.MODEL.trim().isEmpty() ? Build.MODEL.trim() : "QELORA Android";
                sharedServer.setDeviceName(model);
            }
            if (!sharedServer.isRunning()) {
                final LocalMusicServer srv = sharedServer;
                final java.util.concurrent.CountDownLatch latch = new java.util.concurrent.CountDownLatch(1);
                Thread starter = new Thread(() -> {
                    try {
                        srv.start();
                    } catch (Throwable ignored) {
                    } finally {
                        latch.countDown();
                    }
                }, "QELORA-Server-Boot");
                starter.setDaemon(true);
                starter.start();
                try {
                    latch.await(2000, java.util.concurrent.TimeUnit.MILLISECONDS);
                } catch (InterruptedException ignored) {}
            }
            return sharedServer;
        }
    }

    private static int[] extractDominantRgb(byte[] imageBytes) {
        if (imageBytes == null || imageBytes.length == 0) return null;
        BitmapFactory.Options opts = new BitmapFactory.Options();
        opts.inSampleSize = 4;
        Bitmap bmp = BitmapFactory.decodeByteArray(imageBytes, 0, imageBytes.length, opts);
        if (bmp == null) return null;
        Bitmap scaled = Bitmap.createScaledBitmap(bmp, 8, 8, true);
        if (scaled != bmp) bmp.recycle();

        int bestR = 0, bestG = 0, bestB = 0;
        double maxScore = -1;
        long rSum = 0, gSum = 0, bSum = 0;
        int count = 0;

        for (int y = 0; y < scaled.getHeight(); y++) {
            for (int x = 0; x < scaled.getWidth(); x++) {
                int px = scaled.getPixel(x, y);
                int r = (px >> 16) & 0xFF;
                int g = (px >> 8) & 0xFF;
                int b = px & 0xFF;
                rSum += r; gSum += g; bSum += b; count++;

                int max = Math.max(r, Math.max(g, b));
                int min = Math.min(r, Math.min(g, b));
                double lum = (max + min) / 2.0;
                if (lum > 25 && lum < 235) {
                    double sat = (max == min) ? 0.0 : (max - min) / (lum > 127 ? (510.0 - max - min) : (max + min));
                    double score = sat * 2.2 + (lum / 255.0);
                    if (score > maxScore) {
                        maxScore = score;
                        bestR = r; bestG = g; bestB = b;
                    }
                }
            }
        }
        scaled.recycle();
        if (maxScore >= 0) return new int[]{ bestR, bestG, bestB };
        if (count > 0) return new int[]{ (int)(rSum / count), (int)(gSum / count), (int)(bSum / count) };
        return null;
    }

    @Override
    public void onCreate() {
        super.onCreate();
        ensureServerStarted(this);
        createNotificationChannel();
        setupMediaSession();

        PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
        if (pm != null) {
            wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "QELORA:PlaybackWakeLock");
            wakeLock.setReferenceCounted(false);
        }
        try {
            WifiManager wm = (WifiManager) getApplicationContext().getSystemService(Context.WIFI_SERVICE);
            if (wm != null) {
                int mode = Build.VERSION.SDK_INT >= 29
                    ? WifiManager.WIFI_MODE_FULL_LOW_LATENCY
                    : WifiManager.WIFI_MODE_FULL_HIGH_PERF;
                wifiLock = wm.createWifiLock(mode, "QELORA:WifiLock");
                wifiLock.setReferenceCounted(false);
            }
        } catch (Throwable ignored) {}
        audioManager = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
        if (audioManager != null) {
            AudioAttributes attrs = new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_MEDIA)
                .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                .build();
            audioFocusRequest = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
                .setAudioAttributes(attrs)
                .setAcceptsDelayedFocusGain(true)
                .setOnAudioFocusChangeListener(focusChange -> {
                    if (focusChange == AudioManager.AUDIOFOCUS_LOSS || focusChange == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT) {
                        if (isPlaying) dispatchMediaCommand(CMD_PLAY_PAUSE);
                    }
                })
                .build();
        }
    }

    private void setupMediaSession() {
        mediaSession = new MediaSession(this, "QeloraSession");
        mediaSession.setCallback(new MediaSession.Callback() {
            @Override
            public void onPlay() { dispatchMediaCommand(CMD_PLAY_PAUSE); }
            @Override
            public void onPause() { dispatchMediaCommand(CMD_PLAY_PAUSE); }
            @Override
            public void onSkipToNext() { dispatchMediaCommand(CMD_NEXT); }
            @Override
            public void onSkipToPrevious() { dispatchMediaCommand(CMD_PREV); }
        });
        mediaSession.setActive(true);
    }

    private void dispatchMediaCommand(String cmd) {
        Intent broadcast = new Intent(ACTION_MEDIA_CONTROL);
        broadcast.setPackage(getPackageName());
        broadcast.putExtra(EXTRA_CMD, cmd);
        sendBroadcast(broadcast);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        ensureServerStarted(this);

        if (intent != null) {
            String action = intent.getAction();
            if (ACTION_MEDIA_CONTROL.equals(action)) {
                String cmd = intent.getStringExtra(EXTRA_CMD);
                if (cmd != null) dispatchMediaCommand(cmd);
                return START_STICKY;
            }
            if (ACTION_UPDATE_STATE.equals(action)) {
                String t = intent.getStringExtra(EXTRA_TITLE);
                String a = intent.getStringExtra(EXTRA_ARTIST);
                if (t != null && !t.isEmpty()) currentTitle = t;
                if (a != null) currentArtist = a;
                isPlaying = intent.getBooleanExtra(EXTRA_PLAYING, false);
                updateWakeLock();
                updateMediaSessionMetadata();
                promoteToForeground(buildNotification());
                return START_STICKY;
            }
        }

        updateMediaSessionMetadata();
        promoteToForeground(buildNotification());
        return START_STICKY;
    }

    private void updateWakeLock() {
        try {
            if (wakeLock != null) {
                if (isPlaying && !wakeLock.isHeld()) {
                    wakeLock.acquire(4L * 60L * 60L * 1000L);
                } else if (!isPlaying && wakeLock.isHeld()) {
                    wakeLock.release();
                }
            }
            if (wifiLock != null) {
                if (isPlaying && !wifiLock.isHeld()) {
                    wifiLock.acquire();
                } else if (!isPlaying && wifiLock.isHeld()) {
                    wifiLock.release();
                }
            }
            if (audioManager != null && audioFocusRequest != null) {
                if (isPlaying) {
                    audioManager.requestAudioFocus(audioFocusRequest);
                } else {
                    audioManager.abandonAudioFocusRequest(audioFocusRequest);
                }
            }
        } catch (Throwable ignored) {}
    }

    private void updateMediaSessionMetadata() {
        if (mediaSession == null) return;
        try {
            MediaMetadata.Builder mb = new MediaMetadata.Builder()
                .putString(MediaMetadata.METADATA_KEY_TITLE, currentTitle)
                .putString(MediaMetadata.METADATA_KEY_ARTIST, currentArtist);
            mediaSession.setMetadata(mb.build());

            long actions = PlaybackState.ACTION_PLAY | PlaybackState.ACTION_PAUSE |
                PlaybackState.ACTION_PLAY_PAUSE | PlaybackState.ACTION_SKIP_TO_NEXT |
                PlaybackState.ACTION_SKIP_TO_PREVIOUS;
            int state = isPlaying ? PlaybackState.STATE_PLAYING : PlaybackState.STATE_PAUSED;
            PlaybackState ps = new PlaybackState.Builder()
                .setActions(actions)
                .setState(state, PlaybackState.PLAYBACK_POSITION_UNKNOWN, isPlaying ? 1.0f : 0.0f)
                .build();
            mediaSession.setPlaybackState(ps);
        } catch (Throwable ignored) {}
    }

    private void promoteToForeground(Notification notif) {
        try {
            if (Build.VERSION.SDK_INT >= 29) {
                startForeground(NOTIF_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
            } else {
                startForeground(NOTIF_ID, notif);
            }
        } catch (Throwable ignored) {
            try {
                NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
                if (nm != null) nm.notify(NOTIF_ID, notif);
            } catch (Throwable ignored2) {}
        }
    }

    private Notification buildNotification() {
        int piFlags = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;

        Intent openIntent = new Intent(this, MainActivity.class);
        openIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent contentPi = PendingIntent.getActivity(this, 0, openIntent, piFlags);

        PendingIntent prevPi = makeActionPendingIntent(1, CMD_PREV, piFlags);
        PendingIntent togglePi = makeActionPendingIntent(2, CMD_PLAY_PAUSE, piFlags);
        PendingIntent nextPi = makeActionPendingIntent(3, CMD_NEXT, piFlags);

        Notification.MediaStyle style = new Notification.MediaStyle()
            .setShowActionsInCompactView(0, 1, 2);
        if (mediaSession != null) {
            style.setMediaSession(mediaSession.getSessionToken());
        }

        Notification.Builder builder = new Notification.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_music_note)
            .setContentTitle(currentTitle)
            .setContentText(currentArtist.isEmpty() ? "QELORA" : currentArtist)
            .setContentIntent(contentPi)
            .setOngoing(isPlaying)
            .setOnlyAlertOnce(true)
            .setVisibility(Notification.VISIBILITY_PUBLIC)
            .setStyle(style)
            .addAction(new Notification.Action.Builder(
                android.R.drawable.ic_media_previous, "Previous", prevPi).build())
            .addAction(new Notification.Action.Builder(
                isPlaying ? android.R.drawable.ic_media_pause : android.R.drawable.ic_media_play,
                isPlaying ? "Pause" : "Play", togglePi).build())
            .addAction(new Notification.Action.Builder(
                android.R.drawable.ic_media_next, "Next", nextPi).build());

        return builder.build();
    }

    private PendingIntent makeActionPendingIntent(int reqCode, String cmd, int flags) {
        Intent i = new Intent(this, MusicService.class);
        i.setAction(ACTION_MEDIA_CONTROL);
        i.putExtra(EXTRA_CMD, cmd);
        return PendingIntent.getService(this, reqCode, i, flags);
    }

    private void createNotificationChannel() {
        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        if (nm == null) return;
        NotificationChannel ch = new NotificationChannel(
            CHANNEL_ID,
            "QELORA Playback",
            NotificationManager.IMPORTANCE_LOW
        );
        ch.setDescription("Background music playback and media controls");
        ch.setShowBadge(false);
        nm.createNotificationChannel(ch);
    }

    @Override
    public void onDestroy() {
        if (wakeLock != null && wakeLock.isHeld()) {
            try { wakeLock.release(); } catch (Throwable ignored) {}
        }
        if (wifiLock != null && wifiLock.isHeld()) {
            try { wifiLock.release(); } catch (Throwable ignored) {}
        }
        if (audioManager != null && audioFocusRequest != null) {
            try { audioManager.abandonAudioFocusRequest(audioFocusRequest); } catch (Throwable ignored) {}
        }
        if (mediaSession != null) {
            mediaSession.setActive(false);
            mediaSession.release();
        }
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}

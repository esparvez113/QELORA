package com.qelora.android;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.Dialog;
import android.content.Context;
import android.graphics.Color;
import android.graphics.ImageFormat;
import android.graphics.SurfaceTexture;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.hardware.camera2.CameraCaptureSession;
import android.hardware.camera2.CameraCharacteristics;
import android.hardware.camera2.CameraDevice;
import android.hardware.camera2.CameraManager;
import android.hardware.camera2.CaptureRequest;
import android.media.Image;
import android.media.ImageReader;
import android.os.Build;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.Looper;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.Surface;
import android.view.TextureView;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowInsets;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

import com.google.zxing.BarcodeFormat;
import com.google.zxing.BinaryBitmap;
import com.google.zxing.DecodeHintType;
import com.google.zxing.MultiFormatReader;
import com.google.zxing.PlanarYUVLuminanceSource;
import com.google.zxing.Result;
import com.google.zxing.common.HybridBinarizer;

import java.nio.ByteBuffer;
import java.util.Arrays;
import java.util.Collections;
import java.util.EnumMap;
import java.util.Map;

/**
 * 100% Native In-App Camera2 + ZXing QR Code Scanner for QELORA Connect.
 * Zero browser, zero Google Play Services, zero external QR app needed!
 */
public class NativeQrScannerDialog {
    public interface OnQrScannedListener {
        void onQrScanned(String rawText);
    }

    private final Activity activity;
    private final OnQrScannedListener listener;
    private final Handler ui = new Handler(Looper.getMainLooper());
    private Dialog dialog;
    private TextureView previewView;
    private CameraDevice cameraDevice;
    private CameraCaptureSession captureSession;
    private ImageReader imageReader;
    private HandlerThread bgThread;
    private Handler bgHandler;
    private MultiFormatReader qrReader;
    private volatile boolean scanned = false;
    private long lastDecodeAt = 0;

    public NativeQrScannerDialog(Activity activity, OnQrScannedListener listener) {
        this.activity = activity;
        this.listener = listener;
        this.qrReader = new MultiFormatReader();
        Map<DecodeHintType, Object> hints = new EnumMap<>(DecodeHintType.class);
        hints.put(DecodeHintType.POSSIBLE_FORMATS, Collections.singletonList(BarcodeFormat.QR_CODE));
        hints.put(DecodeHintType.TRY_HARDER, Boolean.TRUE);
        qrReader.setHints(hints);
    }

    public void show() {
        dialog = new Dialog(activity, android.R.style.Theme_DeviceDefault_NoActionBar);
        FrameLayout root = new FrameLayout(activity);
        root.setBackgroundColor(Color.BLACK);

        previewView = new TextureView(activity);
        root.addView(previewView, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        // Sleek frosted dark overlay with centered rounded viewfinder frame
        FrameLayout overlay = new FrameLayout(activity);
        overlay.setOnApplyWindowInsetsListener((v, insets) -> {
            int t = Build.VERSION.SDK_INT >= 30 ? insets.getInsets(WindowInsets.Type.systemBars()).top : insets.getSystemWindowInsetTop();
            int b = Build.VERSION.SDK_INT >= 30 ? insets.getInsets(WindowInsets.Type.systemBars()).bottom : insets.getSystemWindowInsetBottom();
            v.setPadding(0, t, 0, b);
            return insets;
        });

        // Top close button
        LinearLayout topBar = new LinearLayout(activity);
        topBar.setOrientation(LinearLayout.HORIZONTAL);
        topBar.setGravity(Gravity.CENTER_VERTICAL);
        topBar.setPadding(dp(18), dp(14), dp(18), dp(14));
        TextView title = new TextView(activity);
        title.setText("Scan QELORA QR");
        title.setTextColor(Color.WHITE);
        title.setTextSize(TypedValue.COMPLEX_UNIT_SP, 18f);
        title.setTypeface(Typeface.DEFAULT_BOLD);
        topBar.addView(title, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

        TextView closeBtn = new TextView(activity);
        closeBtn.setText("Close");
        closeBtn.setTextColor(Color.WHITE);
        closeBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13.5f);
        closeBtn.setTypeface(Typeface.DEFAULT_BOLD);
        closeBtn.setPadding(dp(16), dp(8), dp(16), dp(8));
        GradientDrawable closeBg = new GradientDrawable();
        closeBg.setColor(0x66000000);
        closeBg.setCornerRadius(dp(999));
        closeBtn.setBackground(closeBg);
        closeBtn.setOnClickListener(v -> dismiss());
        topBar.addView(closeBtn);
        overlay.addView(topBar, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.TOP));

        // Center Finder Box
        View finder = new View(activity);
        GradientDrawable finderBg = new GradientDrawable();
        finderBg.setColor(0x14FFFFFF);
        finderBg.setCornerRadius(dp(26));
        finderBg.setStroke(dp(2), 0xCCFFFFFF);
        finder.setBackground(finderBg);
        overlay.addView(finder, new FrameLayout.LayoutParams(dp(248), dp(248), Gravity.CENTER));

        // Bottom hint pill
        TextView hint = new TextView(activity);
        hint.setText("Point your camera at the QR code on QELORA Mac");
        hint.setTextColor(0xEEFFFFFF);
        hint.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f);
        hint.setPadding(dp(16), dp(10), dp(16), dp(10));
        GradientDrawable hintBg = new GradientDrawable();
        hintBg.setColor(0x88000000);
        hintBg.setCornerRadius(dp(999));
        hint.setBackground(hintBg);
        FrameLayout.LayoutParams hLp = new FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL);
        hLp.bottomMargin = dp(48);
        overlay.addView(hint, hLp);

        root.addView(overlay, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        previewView.setSurfaceTextureListener(new TextureView.SurfaceTextureListener() {
            @Override public void onSurfaceTextureAvailable(SurfaceTexture st, int w, int h) { startCamera(); }
            @Override public void onSurfaceTextureSizeChanged(SurfaceTexture st, int w, int h) {}
            @Override public boolean onSurfaceTextureDestroyed(SurfaceTexture st) { stopCamera(); return true; }
            @Override public void onSurfaceTextureUpdated(SurfaceTexture st) {}
        });

        dialog.setOnDismissListener(d -> stopCamera());
        dialog.setContentView(root);
        Window w = dialog.getWindow();
        if (w != null) {
            w.setStatusBarColor(Color.BLACK);
            w.setNavigationBarColor(Color.BLACK);
        }
        dialog.show();
    }

    public void dismiss() {
        stopCamera();
        if (dialog != null && dialog.isShowing()) {
            try { dialog.dismiss(); } catch (Throwable ignored) {}
        }
    }

    @SuppressLint("MissingPermission")
    private void startCamera() {
        try {
            bgThread = new HandlerThread("QELORA-QR-Cam");
            bgThread.start();
            bgHandler = new Handler(bgThread.getLooper());

            CameraManager cm = (CameraManager) activity.getSystemService(Context.CAMERA_SERVICE);
            if (cm == null) return;
            String backId = null;
            for (String id : cm.getCameraIdList()) {
                CameraCharacteristics cc = cm.getCameraCharacteristics(id);
                Integer facing = cc.get(CameraCharacteristics.LENS_FACING);
                if (facing != null && facing == CameraCharacteristics.LENS_FACING_BACK) { backId = id; break; }
                if (backId == null) backId = id;
            }
            if (backId == null) return;

            imageReader = ImageReader.newInstance(640, 480, ImageFormat.YUV_420_888, 2);
            imageReader.setOnImageAvailableListener(reader -> {
                Image img = null;
                try {
                    img = reader.acquireLatestImage();
                    if (img == null || scanned) return;
                    long now = System.currentTimeMillis();
                    if (now - lastDecodeAt < 180) return;
                    lastDecodeAt = now;
                    decodeImage(img);
                } catch (Throwable ignored) {
                } finally {
                    if (img != null) img.close();
                }
            }, bgHandler);

            cm.openCamera(backId, new CameraDevice.StateCallback() {
                @Override
                public void onOpened(CameraDevice cam) {
                    cameraDevice = cam;
                    createPreviewSession();
                }
                @Override public void onDisconnected(CameraDevice cam) { stopCamera(); }
                @Override public void onError(CameraDevice cam, int error) { stopCamera(); }
            }, bgHandler);
        } catch (Throwable ignored) {}
    }

    @SuppressWarnings("deprecation")
    private void createPreviewSession() {
        if (cameraDevice == null || previewView == null || !previewView.isAvailable() || imageReader == null) return;
        try {
            SurfaceTexture st = previewView.getSurfaceTexture();
            st.setDefaultBufferSize(1280, 720);
            Surface previewSurface = new Surface(st);
            Surface readerSurface = imageReader.getSurface();

            CaptureRequest.Builder builder = cameraDevice.createCaptureRequest(CameraDevice.TEMPLATE_PREVIEW);
            builder.addTarget(previewSurface);
            builder.addTarget(readerSurface);
            builder.set(CaptureRequest.CONTROL_AF_MODE, CaptureRequest.CONTROL_AF_MODE_CONTINUOUS_PICTURE);

            cameraDevice.createCaptureSession(Arrays.asList(previewSurface, readerSurface), new CameraCaptureSession.StateCallback() {
                @Override
                public void onConfigured(CameraCaptureSession session) {
                    captureSession = session;
                    try { session.setRepeatingRequest(builder.build(), null, bgHandler); } catch (Throwable ignored) {}
                }
                @Override public void onConfigureFailed(CameraCaptureSession session) {}
            }, bgHandler);
        } catch (Throwable ignored) {}
    }

    private void decodeImage(Image img) {
        int w = img.getWidth();
        int h = img.getHeight();
        Image.Plane yPlane = img.getPlanes()[0];
        ByteBuffer buf = yPlane.getBuffer();
        int rowStride = yPlane.getRowStride();
        byte[] data = new byte[w * h];
        if (rowStride == w) {
            buf.get(data);
        } else {
            byte[] row = new byte[rowStride];
            for (int r = 0; r < h; r++) {
                int remaining = buf.remaining();
                int toRead = Math.min(rowStride, remaining);
                buf.get(row, 0, toRead);
                System.arraycopy(row, 0, data, r * w, Math.min(w, toRead));
            }
        }
        try {
            PlanarYUVLuminanceSource src = new PlanarYUVLuminanceSource(data, w, h, 0, 0, w, h, false);
            Result res = qrReader.decodeWithState(new BinaryBitmap(new HybridBinarizer(src)));
            if (res != null && res.getText() != null && !res.getText().trim().isEmpty()) {
                scanned = true;
                final String text = res.getText().trim();
                ui.post(() -> {
                    dismiss();
                    if (listener != null) listener.onQrScanned(text);
                });
            }
        } catch (Throwable ignored) {
        } finally {
            qrReader.reset();
        }
    }

    private void stopCamera() {
        try { if (captureSession != null) { captureSession.close(); captureSession = null; } } catch (Throwable ignored) {}
        try { if (cameraDevice != null) { cameraDevice.close(); cameraDevice = null; } } catch (Throwable ignored) {}
        try { if (imageReader != null) { imageReader.close(); imageReader = null; } } catch (Throwable ignored) {}
        try { if (bgThread != null) { bgThread.quitSafely(); bgThread = null; } } catch (Throwable ignored) {}
    }

    private int dp(int v) {
        return Math.round(v * activity.getResources().getDisplayMetrics().density);
    }
}

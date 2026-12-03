package com.qelora.android;

import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;

import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;

/**
 * Zero-Dependency Pure-Java ISO QR Code Generator (Versions 2-4, ECC-L).
 * Generates crisp scannable QR Bitmaps offline for QELORA Connect.
 */
public class NativeQrHelper {
    private static final int[] GF_EXP = new int[512];
    private static final int[] GF_LOG = new int[256];

    static {
        int x = 1;
        for (int i = 0; i < 255; i++) {
            GF_EXP[i] = x;
            GF_LOG[x] = i;
            x <<= 1;
            if ((x & 0x100) != 0) x ^= 0x11d;
        }
        for (int i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
    }

    private static int gfMul(int a, int b) {
        return (a == 0 || b == 0) ? 0 : GF_EXP[GF_LOG[a] + GF_LOG[b]];
    }

    private static int[] rsPoly(int deg) {
        int[] p = { 1 };
        for (int i = 0; i < deg; i++) {
            int[] next = new int[p.length + 1];
            int factor = GF_EXP[i];
            for (int j = 0; j < p.length; j++) {
                next[j] ^= p[j];
                next[j + 1] ^= gfMul(p[j], factor);
            }
            p = next;
        }
        return p;
    }

    private static int[] rsRemainder(int[] data, int ecLen) {
        int[] gen = rsPoly(ecLen);
        int[] rem = new int[data.length + ecLen];
        System.arraycopy(data, 0, rem, 0, data.length);
        for (int i = 0; i < data.length; i++) {
            int coef = rem[i];
            if (coef != 0) {
                for (int j = 0; j < gen.length; j++) {
                    rem[i + j] ^= gfMul(gen[j], coef);
                }
            }
        }
        int[] out = new int[ecLen];
        System.arraycopy(rem, data.length, out, 0, ecLen);
        return out;
    }

    public static Bitmap generateQrBitmap(String text, int pixelSize) {
        byte[] bytes = (text == null ? "" : text).getBytes(StandardCharsets.UTF_8);
        int ver, size, dataCw, ecCw, alignPos;
        if (bytes.length <= 32) { ver = 2; size = 25; dataCw = 34; ecCw = 10; alignPos = 18; }
        else if (bytes.length <= 53) { ver = 3; size = 29; dataCw = 55; ecCw = 15; alignPos = 22; }
        else { ver = 4; size = 33; dataCw = 80; ecCw = 20; alignPos = 26; }

        int maxBytes = Math.min(bytes.length, dataCw - 2);
        List<Integer> bits = new ArrayList<>();
        pushBits(bits, 0b0100, 4);
        pushBits(bits, maxBytes, 8);
        for (int i = 0; i < maxBytes; i++) pushBits(bits, bytes[i] & 0xFF, 8);
        for (int i = 0; i < 4 && bits.size() < dataCw * 8; i++) bits.add(0);
        while (bits.size() % 8 != 0) bits.add(0);

        int[] codewords = new int[dataCw];
        int cwIdx = 0;
        for (int i = 0; i < bits.size() && cwIdx < dataCw; i += 8) {
            int v = 0;
            for (int b = 0; b < 8; b++) v = (v << 1) | bits.get(i + b);
            codewords[cwIdx++] = v;
        }
        int[] pad = { 0xEC, 0x11 };
        int pi = 0;
        while (cwIdx < dataCw) codewords[cwIdx++] = pad[pi++ & 1];

        int[] ec = rsRemainder(codewords, ecCw);
        int[] full = new int[dataCw + ecCw];
        System.arraycopy(codewords, 0, full, 0, dataCw);
        System.arraycopy(ec, 0, full, dataCw, ecCw);

        int[][] mat = new int[size][size];
        boolean[][] used = new boolean[size][size];

        placeFinder(mat, used, size, 0, 0);
        placeFinder(mat, used, size, 0, size - 7);
        placeFinder(mat, used, size, size - 7, 0);

        // Alignment pattern
        for (int dr = -2; dr <= 2; dr++) {
            for (int dc = -2; dc <= 2; dc++) {
                int r = alignPos + dr, c = alignPos + dc;
                used[r][c] = true;
                mat[r][c] = (Math.max(Math.abs(dr), Math.abs(dc)) == 1) ? 0 : 1;
            }
        }
        // Timing patterns
        for (int i = 8; i < size - 8; i++) {
            used[6][i] = true; mat[6][i] = ((i & 1) == 0) ? 1 : 0;
            used[i][6] = true; mat[i][6] = ((i & 1) == 0) ? 1 : 0;
        }
        // Reserve format info + dark module
        for (int i = 0; i < 9; i++) { used[8][i] = true; used[i][8] = true; }
        for (int i = 0; i < 8; i++) { used[8][size - 1 - i] = true; used[size - 1 - i][8] = true; }
        used[4 * ver + 9][8] = true;
        mat[4 * ver + 9][8] = 1;

        // Place data bits with Mask-0 ((r + c) % 2 == 0)
        int bitIdx = 0;
        boolean upward = true;
        for (int right = size - 1; right >= 1; right -= 2) {
            if (right == 6) right = 5;
            for (int step = 0; step < size; step++) {
                int r = upward ? (size - 1 - step) : step;
                for (int d = 0; d < 2; d++) {
                    int c = right - d;
                    if (used[r][c]) continue;
                    int b = (bitIdx < full.length * 8) ? ((full[bitIdx >> 3] >> (7 - (bitIdx & 7))) & 1) : 0;
                    bitIdx++;
                    mat[r][c] = b ^ ((((r + c) & 1) == 0) ? 1 : 0);
                }
            }
            upward = !upward;
        }

        // Write ECC-L Mask-0 Format Info (0b111011111000100)
        int fmt = 0b111011111000100;
        for (int i = 0; i <= 5; i++) mat[8][i] = (fmt >> (14 - i)) & 1;
        mat[8][7] = (fmt >> 8) & 1;
        mat[8][8] = (fmt >> 7) & 1;
        mat[7][8] = (fmt >> 6) & 1;
        for (int i = 0; i <= 5; i++) mat[5 - i][8] = (fmt >> (5 - i)) & 1;
        for (int i = 0; i <= 6; i++) mat[size - 1 - i][8] = (fmt >> (14 - i)) & 1;
        for (int i = 0; i <= 7; i++) mat[8][size - 8 + i] = (fmt >> (7 - i)) & 1;

        int totalMods = size + 8;
        Bitmap bmp = Bitmap.createBitmap(pixelSize, pixelSize, Bitmap.Config.ARGB_8888);
        Canvas canvas = new Canvas(bmp);
        canvas.drawColor(Color.WHITE);
        Paint p = new Paint();
        p.setColor(0xFF111114);
        p.setStyle(Paint.Style.FILL);
        float cell = (float) pixelSize / totalMods;
        for (int r = 0; r < size; r++) {
            for (int c = 0; c < size; c++) {
                if (mat[r][c] == 1) {
                    canvas.drawRect((c + 4) * cell, (r + 4) * cell, (c + 5) * cell + 0.5f, (r + 5) * cell + 0.5f, p);
                }
            }
        }
        return bmp;
    }

    private static void pushBits(List<Integer> bits, int val, int count) {
        for (int i = count - 1; i >= 0; i--) bits.add((val >> i) & 1);
    }

    private static void placeFinder(int[][] mat, boolean[][] used, int size, int r0, int c0) {
        for (int dr = -1; dr <= 7; dr++) {
            for (int dc = -1; dc <= 7; dc++) {
                int r = r0 + dr, c = c0 + dc;
                if (r < 0 || c < 0 || r >= size || c >= size) continue;
                used[r][c] = true;
                boolean dark = (dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6) &&
                    (dr == 0 || dr == 6 || dc == 0 || dc == 6 || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4));
                mat[r][c] = dark ? 1 : 0;
            }
        }
    }
}

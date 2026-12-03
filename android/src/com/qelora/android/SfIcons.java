package com.qelora.android;

import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.RectF;
import android.graphics.drawable.BitmapDrawable;
import android.graphics.drawable.Drawable;
import android.content.res.Resources;

/**
 * Crisp Apple SF Symbols–inspired programmatic vector icon renderer for native Android Views.
 * Draws exact pixel-sharp icons at device DPI with zero external icon fonts or WebView SVG.
 */
public class SfIcons {

    public static Drawable create(Resources res, String name, int px, int color) {
        Bitmap bmp = Bitmap.createBitmap(px, px, Bitmap.Config.ARGB_8888);
        Canvas c = new Canvas(bmp);
        float s = px / 24f;
        c.scale(s, s);

        Paint fill = new Paint(Paint.ANTI_ALIAS_FLAG);
        fill.setColor(color);
        fill.setStyle(Paint.Style.FILL);

        Paint stroke = new Paint(Paint.ANTI_ALIAS_FLAG);
        stroke.setColor(color);
        stroke.setStyle(Paint.Style.STROKE);
        stroke.setStrokeWidth(2.0f);
        stroke.setStrokeCap(Paint.Cap.ROUND);
        stroke.setStrokeJoin(Paint.Join.ROUND);

        switch (name) {
            case "home": {
                // SF house.fill
                Path p = new Path();
                p.moveTo(12f, 3f);
                p.lineTo(20.6f, 10.2f);
                p.lineTo(19.2f, 11.4f);
                p.lineTo(18.6f, 10.9f);
                p.lineTo(18.6f, 19.2f);
                p.quadTo(18.6f, 21f, 16.8f, 21f);
                p.lineTo(14.2f, 21f);
                p.lineTo(14.2f, 15.8f);
                p.quadTo(14.2f, 14.3f, 12f, 14.3f);
                p.quadTo(9.8f, 14.3f, 9.8f, 15.8f);
                p.lineTo(9.8f, 21f);
                p.lineTo(7.2f, 21f);
                p.quadTo(5.4f, 21f, 5.4f, 19.2f);
                p.lineTo(5.4f, 10.9f);
                p.lineTo(4.8f, 11.4f);
                p.lineTo(3.4f, 10.2f);
                p.close();
                c.drawPath(p, fill);
                break;
            }
            case "shorts": {
                // SF play.rectangle.on.rectangle.fill (Apple layered Shorts/Reels card)
                Paint back = new Paint(fill);
                back.setAlpha((int) (255 * 0.44f));
                c.drawRoundRect(new RectF(2.2f, 3.2f, 17.6f, 16.2f), 3.4f, 3.4f, back);
                c.drawRoundRect(new RectF(6.4f, 7.6f, 21.8f, 21.2f), 3.2f, 3.2f, fill);
                // Cutout play triangle
                Paint cut = new Paint(Paint.ANTI_ALIAS_FLAG);
                cut.setColor(0x00000000);
                cut.setXfermode(new android.graphics.PorterDuffXfermode(android.graphics.PorterDuff.Mode.CLEAR));
                Path tri = new Path();
                tri.moveTo(12.2f, 11.5f);
                tri.lineTo(17.1f, 14.4f);
                tri.lineTo(12.2f, 17.3f);
                tri.close();
                c.drawPath(tri, cut);
                break;
            }
            case "artists": {
                // SF music.mic (Apple Music Artists stage microphone)
                c.drawCircle(12f, 6.8f, 4.1f, fill);
                Path handle = new Path();
                handle.moveTo(8.8f, 12.1f);
                handle.lineTo(15.2f, 12.1f);
                handle.lineTo(13.8f, 20.6f);
                handle.quadTo(12f, 21.8f, 10.2f, 20.6f);
                handle.close();
                c.drawPath(handle, fill);
                break;
            }
            case "heart": {
                // SF heart.fill
                Path h = new Path();
                h.moveTo(12f, 20.5f);
                h.cubicTo(6.5f, 16.2f, 2.5f, 12.8f, 2.5f, 8.8f);
                h.cubicTo(2.5f, 5.7f, 4.9f, 3.5f, 7.6f, 3.5f);
                h.cubicTo(9.5f, 3.5f, 11.1f, 4.5f, 12f, 6.0f);
                h.cubicTo(12.9f, 4.5f, 14.5f, 3.5f, 16.4f, 3.5f);
                h.cubicTo(19.1f, 3.5f, 21.5f, 5.7f, 21.5f, 8.8f);
                h.cubicTo(21.5f, 12.8f, 17.5f, 16.2f, 12f, 20.5f);
                h.close();
                c.drawPath(h, fill);
                break;
            }
            case "heart_outline": {
                Path h = new Path();
                h.moveTo(12f, 20.2f);
                h.cubicTo(6.8f, 16.1f, 3.0f, 12.8f, 3.0f, 8.9f);
                h.cubicTo(3.0f, 6.1f, 5.1f, 4.1f, 7.7f, 4.1f);
                h.cubicTo(9.5f, 4.1f, 11.1f, 5.1f, 12f, 6.5f);
                h.cubicTo(12.9f, 5.1f, 14.5f, 4.1f, 16.3f, 4.1f);
                h.cubicTo(18.9f, 4.1f, 21.0f, 6.1f, 21.0f, 8.9f);
                h.cubicTo(21.0f, 12.8f, 17.2f, 16.1f, 12f, 20.2f);
                h.close();
                c.drawPath(h, stroke);
                break;
            }
            case "effects": {
                // SF waveform (5 balanced vertical Apple bars)
                c.drawRoundRect(new RectF(3.0f, 9.5f, 5.2f, 14.5f), 1.1f, 1.1f, fill);
                c.drawRoundRect(new RectF(7.0f, 6.0f, 9.2f, 18.0f), 1.1f, 1.1f, fill);
                c.drawRoundRect(new RectF(10.9f, 3.0f, 13.1f, 21.0f), 1.1f, 1.1f, fill);
                c.drawRoundRect(new RectF(14.8f, 6.5f, 17.0f, 17.5f), 1.1f, 1.1f, fill);
                c.drawRoundRect(new RectF(18.8f, 9.5f, 21.0f, 14.5f), 1.1f, 1.1f, fill);
                break;
            }
            case "settings": {
                // SF gearshape.fill
                for (int i = 0; i < 8; i++) {
                    c.save();
                    c.rotate(i * 45f, 12f, 12f);
                    c.drawRoundRect(new RectF(10.4f, 2.2f, 13.6f, 6.6f), 1.2f, 1.2f, fill);
                    c.restore();
                }
                c.drawCircle(12f, 12f, 7.2f, fill);
                Paint cut = new Paint(Paint.ANTI_ALIAS_FLAG);
                cut.setXfermode(new android.graphics.PorterDuffXfermode(android.graphics.PorterDuff.Mode.CLEAR));
                c.drawCircle(12f, 12f, 3.2f, cut);
                break;
            }
            case "search": {
                c.drawCircle(10.6f, 10.6f, 6.5f, stroke);
                c.drawLine(15.6f, 15.6f, 20.4f, 20.4f, stroke);
                break;
            }
            case "play": {
                // Crisp Apple-rounded solid filled play glyph (zero stroke)
                Path p = new Path();
                p.moveTo(7.2f, 5.4f);
                p.quadTo(7.2f, 4.1f, 8.4f, 4.8f);
                p.lineTo(18.8f, 11.1f);
                p.quadTo(19.9f, 11.8f, 18.8f, 12.6f);
                p.lineTo(8.4f, 19.2f);
                p.quadTo(7.2f, 19.9f, 7.2f, 18.6f);
                p.close();
                c.drawPath(p, fill);
                break;
            }
            case "pause": {
                c.drawRoundRect(new RectF(6.0f, 4.6f, 10.2f, 19.4f), 1.5f, 1.5f, fill);
                c.drawRoundRect(new RectF(13.8f, 4.6f, 18.0f, 19.4f), 1.5f, 1.5f, fill);
                break;
            }
            case "next": {
                Path p1 = new Path();
                p1.moveTo(4.2f, 6.0f); p1.lineTo(12.2f, 12f); p1.lineTo(4.2f, 18.0f); p1.close();
                Path p2 = new Path();
                p2.moveTo(12.2f, 6.0f); p2.lineTo(20.2f, 12f); p2.lineTo(12.2f, 18.0f); p2.close();
                c.drawPath(p1, fill); c.drawPath(p2, fill);
                break;
            }
            case "prev": {
                Path p1 = new Path();
                p1.moveTo(19.8f, 6.0f); p1.lineTo(11.8f, 12f); p1.lineTo(19.8f, 18.0f); p1.close();
                Path p2 = new Path();
                p2.moveTo(11.8f, 6.0f); p2.lineTo(3.8f, 12f); p2.lineTo(11.8f, 18.0f); p2.close();
                c.drawPath(p1, fill); c.drawPath(p2, fill);
                break;
            }
            case "connect": {
                c.drawRoundRect(new RectF(2.5f, 4.5f, 15.5f, 14.5f), 2.0f, 2.0f, stroke);
                c.drawLine(6.2f, 18.2f, 12.0f, 18.2f, stroke);
                c.drawRoundRect(new RectF(16.0f, 10.0f, 21.8f, 20.0f), 1.6f, 1.6f, stroke);
                break;
            }
            case "headphones": {
                c.drawArc(new RectF(3.5f, 4.0f, 20.5f, 21.0f), 180f, 180f, false, stroke);
                c.drawRoundRect(new RectF(3.0f, 13.0f, 7.0f, 20.0f), 2.0f, 2.0f, fill);
                c.drawRoundRect(new RectF(17.0f, 13.0f, 21.0f, 20.0f), 2.0f, 2.0f, fill);
                break;
            }
            case "lyrics": {
                c.drawRoundRect(new RectF(9.0f, 2.5f, 15.0f, 13.5f), 3.0f, 3.0f, stroke);
                c.drawArc(new RectF(5.5f, 6.5f, 18.5f, 17.5f), 0f, 180f, false, stroke);
                c.drawLine(12f, 17.5f, 12f, 21.5f, stroke);
                c.drawLine(8.5f, 21.5f, 15.5f, 21.5f, stroke);
                break;
            }
            case "sun": {
                c.drawCircle(12f, 12f, 4.4f, stroke);
                for (int i = 0; i < 8; i++) {
                    double a = i * Math.PI / 4.0;
                    c.drawLine((float)(12 + 7.2 * Math.cos(a)), (float)(12 + 7.2 * Math.sin(a)),
                               (float)(12 + 9.5 * Math.cos(a)), (float)(12 + 9.5 * Math.sin(a)), stroke);
                }
                break;
            }
            case "moon": {
                Path m = new Path();
                m.addCircle(12.2f, 12.2f, 7.6f, Path.Direction.CW);
                c.drawPath(m, fill);
                Paint cut = new Paint(Paint.ANTI_ALIAS_FLAG);
                cut.setXfermode(new android.graphics.PorterDuffXfermode(android.graphics.PorterDuff.Mode.CLEAR));
                c.drawCircle(15.6f, 8.8f, 6.4f, cut);
                break;
            }
            case "speaker": {
                // Premium SF speaker.wave.2.fill
                Path sp = new Path();
                sp.moveTo(2.8f, 9.6f);
                sp.quadTo(2.8f, 8.4f, 4.0f, 8.4f);
                sp.lineTo(6.9f, 8.4f);
                sp.lineTo(11.6f, 4.4f);
                sp.quadTo(12.8f, 3.5f, 12.8f, 5.1f);
                sp.lineTo(12.8f, 18.9f);
                sp.quadTo(12.8f, 20.5f, 11.6f, 19.6f);
                sp.lineTo(6.9f, 15.6f);
                sp.lineTo(4.0f, 15.6f);
                sp.quadTo(2.8f, 15.6f, 2.8f, 14.4f);
                sp.close();
                c.drawPath(sp, fill);
                Paint w = new Paint(stroke);
                w.setStrokeWidth(2.15f);
                c.drawArc(new RectF(13.2f, 8.0f, 17.8f, 16.0f), -46f, 92f, false, w);
                c.drawArc(new RectF(14.8f, 5.0f, 21.4f, 19.0f), -48f, 96f, false, w);
                break;
            }
            case "mute": {
                // Premium SF speaker.slash.fill
                Path sp = new Path();
                sp.moveTo(2.8f, 9.6f);
                sp.quadTo(2.8f, 8.4f, 4.0f, 8.4f);
                sp.lineTo(6.9f, 8.4f);
                sp.lineTo(11.6f, 4.4f);
                sp.quadTo(12.8f, 3.5f, 12.8f, 5.1f);
                sp.lineTo(12.8f, 18.9f);
                sp.quadTo(12.8f, 20.5f, 11.6f, 19.6f);
                sp.lineTo(6.9f, 15.6f);
                sp.lineTo(4.0f, 15.6f);
                sp.quadTo(2.8f, 15.6f, 2.8f, 14.4f);
                sp.close();
                c.drawPath(sp, fill);
                Paint x = new Paint(stroke);
                x.setStrokeWidth(2.2f);
                c.drawLine(15.6f, 9.0f, 21.2f, 14.8f, x);
                c.drawLine(21.2f, 9.0f, 15.6f, 14.8f, x);
                break;
            }
            case "autoscroll": {
                // Crisp Apple Music Infinity (∞) Auto-Scroll ON (unmistakable, never looks like Download)
                Paint inf = new Paint(stroke);
                inf.setStrokeWidth(2.35f);
                Path p = new Path();
                p.moveTo(12f, 12f);
                p.cubicTo(10.2f, 8.6f, 8.2f, 7.6f, 6.4f, 7.6f);
                p.cubicTo(4.0f, 7.6f, 2.5f, 9.5f, 2.5f, 12f);
                p.cubicTo(2.5f, 14.5f, 4.0f, 16.4f, 6.4f, 16.4f);
                p.cubicTo(8.2f, 16.4f, 10.2f, 15.4f, 12f, 12f);
                p.cubicTo(13.8f, 8.6f, 15.8f, 7.6f, 17.6f, 7.6f);
                p.cubicTo(20.0f, 7.6f, 21.5f, 9.5f, 21.5f, 12f);
                p.cubicTo(21.5f, 14.5f, 20.0f, 16.4f, 17.6f, 16.4f);
                p.cubicTo(15.8f, 16.4f, 13.8f, 15.4f, 12f, 12f);
                c.drawPath(p, inf);
                break;
            }
            case "autoscroll_loop": {
                // Crisp Repeat-1 (Loop Current Short when Auto-Scroll OFF)
                Paint rp = new Paint(stroke);
                rp.setStrokeWidth(2.1f);
                c.drawArc(new RectF(4.2f, 4.2f, 19.8f, 19.8f), 205f, 138f, false, rp);
                c.drawArc(new RectF(4.2f, 4.2f, 19.8f, 19.8f), 25f, 138f, false, rp);
                Path a1 = new Path();
                a1.moveTo(18.8f, 4.4f); a1.lineTo(19.8f, 9.2f); a1.lineTo(15.0f, 8.4f); a1.close();
                Path a2 = new Path();
                a2.moveTo(5.2f, 19.6f); a2.lineTo(4.2f, 14.8f); a2.lineTo(9.0f, 15.6f); a2.close();
                c.drawPath(a1, fill);
                c.drawPath(a2, fill);
                // Crisp filled '1' badge in center
                c.drawRoundRect(new RectF(11.1f, 8.7f, 13.0f, 15.4f), 0.9f, 0.9f, fill);
                Path topOne = new Path();
                topOne.moveTo(9.6f, 10.6f); topOne.lineTo(12.2f, 8.7f); topOne.lineTo(12.2f, 10.6f); topOne.close();
                c.drawPath(topOne, fill);
                break;
            }
            case "music_note": {
                // Premium SF music.quarternote.3 / Apple Music bold filled double-eighth note
                Path beam = new Path();
                beam.moveTo(8.8f, 5.4f);
                beam.lineTo(19.4f, 3.2f);
                beam.lineTo(19.4f, 6.8f);
                beam.lineTo(8.8f, 9.0f);
                beam.close();
                c.drawPath(beam, fill);
                c.drawRect(8.8f, 5.6f, 11.1f, 17.6f, fill);
                c.drawRect(17.1f, 3.6f, 19.4f, 15.6f, fill);
                c.drawOval(new RectF(4.3f, 15.0f, 11.1f, 20.4f), fill);
                c.drawOval(new RectF(12.6f, 13.0f, 19.4f, 18.4f), fill);
                break;
            }
            case "artist_circle": {
                // Premium SF person.crop.circle.fill
                c.drawCircle(12f, 12f, 9.6f, fill);
                Paint cut = new Paint(Paint.ANTI_ALIAS_FLAG);
                cut.setStyle(Paint.Style.FILL);
                cut.setXfermode(new android.graphics.PorterDuffXfermode(android.graphics.PorterDuff.Mode.CLEAR));
                c.drawCircle(12f, 9.4f, 3.1f, cut);
                c.drawOval(new RectF(6.2f, 14.4f, 17.8f, 22.4f), cut);
                break;
            }
            case "qr_scan": {
                // Premium SF qrcode.viewfinder
                Paint q = new Paint(stroke);
                q.setStrokeWidth(2.15f);
                c.drawArc(new RectF(3f, 3f, 9f, 9f), 180f, 90f, false, q);
                c.drawArc(new RectF(15f, 3f, 21f, 9f), 270f, 90f, false, q);
                c.drawArc(new RectF(3f, 15f, 9f, 21f), 90f, 90f, false, q);
                c.drawArc(new RectF(15f, 15f, 21f, 21f), 0f, 90f, false, q);
                c.drawRoundRect(new RectF(7.2f, 7.2f, 11.0f, 11.0f), 0.9f, 0.9f, fill);
                c.drawRoundRect(new RectF(13.0f, 7.2f, 16.8f, 11.0f), 0.9f, 0.9f, fill);
                c.drawRoundRect(new RectF(7.2f, 13.0f, 11.0f, 16.8f), 0.9f, 0.9f, fill);
                c.drawRoundRect(new RectF(13.6f, 13.6f, 16.8f, 16.8f), 0.9f, 0.9f, fill);
                break;
            }
            case "download": {
                c.drawLine(12f, 4f, 12f, 14.8f, stroke);
                c.drawLine(7.6f, 10.6f, 12f, 15.2f, stroke);
                c.drawLine(16.4f, 10.6f, 12f, 15.2f, stroke);
                c.drawLine(5.0f, 19.5f, 19.0f, 19.5f, stroke);
                break;
            }
            case "check": {
                c.drawLine(5.0f, 12.5f, 10.0f, 17.5f, stroke);
                c.drawLine(10.0f, 17.5f, 19.2f, 6.8f, stroke);
                break;
            }
            case "shuffle": {
                c.drawLine(4f, 18f, 19.5f, 5.5f, stroke);
                c.drawLine(15.5f, 5.2f, 19.8f, 5.2f, stroke);
                c.drawLine(19.8f, 5.2f, 19.8f, 9.5f, stroke);
                c.drawLine(4f, 6f, 9.5f, 10.5f, stroke);
                c.drawLine(14.5f, 14.5f, 19.5f, 18.5f, stroke);
                c.drawLine(15.5f, 18.8f, 19.8f, 18.8f, stroke);
                c.drawLine(19.8f, 14.5f, 19.8f, 18.8f, stroke);
                break;
            }
            case "repeat": {
                c.drawRoundRect(new RectF(4.0f, 6.0f, 20.0f, 18.0f), 4.0f, 4.0f, stroke);
                break;
            }
            case "queue": {
                c.drawLine(3.5f, 6.5f, 20.5f, 6.5f, stroke);
                c.drawLine(3.5f, 12.0f, 20.5f, 12.0f, stroke);
                c.drawLine(3.5f, 17.5f, 15.0f, 17.5f, stroke);
                break;
            }
            case "smart_shuffle": {
                // Shuffle + Crisp 4-point Sparkle Star (✦) for Spotify-like Smart Shuffle
                c.drawLine(3.5f, 18.2f, 18.0f, 6.4f, stroke);
                c.drawLine(14.2f, 6.0f, 18.2f, 6.0f, stroke);
                c.drawLine(18.2f, 6.0f, 18.2f, 10.0f, stroke);
                c.drawLine(3.5f, 6.8f, 8.6f, 11.0f, stroke);
                c.drawLine(13.2f, 14.8f, 18.0f, 18.6f, stroke);
                c.drawLine(14.2f, 18.9f, 18.2f, 18.9f, stroke);
                c.drawLine(18.2f, 14.9f, 18.2f, 18.9f, stroke);
                // Crisp 4-point sparkle star top-left
                Path star = new Path();
                star.moveTo(7.2f, 1.0f);
                star.lineTo(8.1f, 3.2f);
                star.lineTo(10.3f, 4.1f);
                star.lineTo(8.1f, 5.0f);
                star.lineTo(7.2f, 7.2f);
                star.lineTo(6.3f, 5.0f);
                star.lineTo(4.1f, 4.1f);
                star.lineTo(6.3f, 3.2f);
                star.close();
                c.drawPath(star, fill);
                break;
            }
            case "youtube": {
                // Crisp filled YouTube play pill
                c.drawRoundRect(new RectF(2.2f, 5.2f, 21.8f, 18.8f), 4.4f, 4.4f, fill);
                Paint cut = new Paint(Paint.ANTI_ALIAS_FLAG);
                cut.setXfermode(new android.graphics.PorterDuffXfermode(android.graphics.PorterDuff.Mode.CLEAR));
                Path tri = new Path();
                tri.moveTo(10.0f, 8.8f);
                tri.lineTo(15.6f, 12.0f);
                tri.lineTo(10.0f, 15.2f);
                tri.close();
                c.drawPath(tri, cut);
                break;
            }
            case "instagram": {
                // Crisp rounded camera frame + lens + dot
                Paint ig = new Paint(stroke);
                ig.setStrokeWidth(2.15f);
                c.drawRoundRect(new RectF(3.2f, 3.2f, 20.8f, 20.8f), 5.2f, 5.2f, ig);
                c.drawCircle(12f, 12f, 3.9f, ig);
                c.drawCircle(17.1f, 6.9f, 1.25f, fill);
                break;
            }
            case "chevron_up": {
                // Borderless solid filled rounded chevron up (zero stroke)
                Path p = new Path();
                p.moveTo(12.0f, 7.6f);
                p.lineTo(18.6f, 14.2f);
                p.quadTo(19.2f, 14.9f, 18.5f, 15.6f);
                p.lineTo(17.6f, 16.4f);
                p.quadTo(17.0f, 17.0f, 16.3f, 16.3f);
                p.lineTo(12.0f, 12.0f);
                p.lineTo(7.7f, 16.3f);
                p.quadTo(7.0f, 17.0f, 6.4f, 16.4f);
                p.lineTo(5.5f, 15.6f);
                p.quadTo(4.8f, 14.9f, 5.4f, 14.2f);
                p.close();
                c.drawPath(p, fill);
                break;
            }
            case "chevron_down": {
                // Borderless solid filled rounded chevron down (zero stroke)
                Path p = new Path();
                p.moveTo(12.0f, 16.4f);
                p.lineTo(18.6f, 9.8f);
                p.quadTo(19.2f, 9.1f, 18.5f, 8.4f);
                p.lineTo(17.6f, 7.6f);
                p.quadTo(17.0f, 7.0f, 16.3f, 7.7f);
                p.lineTo(12.0f, 12.0f);
                p.lineTo(7.7f, 7.7f);
                p.quadTo(7.0f, 7.0f, 6.4f, 7.6f);
                p.lineTo(5.5f, 8.4f);
                p.quadTo(4.8f, 9.1f, 5.4f, 9.8f);
                p.close();
                c.drawPath(p, fill);
                break;
            }
            case "back": {
                c.drawLine(15f, 5f, 8f, 12f, stroke);
                c.drawLine(8f, 12f, 15f, 19f, stroke);
                break;
            }
            default: {
                c.drawCircle(12f, 12f, 6f, stroke);
                break;
            }
        }
        return new BitmapDrawable(res, bmp);
    }
}

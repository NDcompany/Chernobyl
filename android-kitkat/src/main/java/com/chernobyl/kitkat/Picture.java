package com.chernobyl.kitkat;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Matrix;
import android.graphics.Paint;
import android.media.ExifInterface;
import android.net.Uri;
import android.util.Base64;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;

/** ADR-029: the profile picture, a small square JPEG in base64. Only this copy is kept and sent. */
final class Picture {
    /** The size other phones send, and the protocol's limit in base64 characters. */
    static final int EDGE = 192, DATA_MAX = 60_000;
    private static final long FILE_MAX = 64L << 20;

    private Picture() { }

    /** The middle square of a chosen picture; null when it cannot be opened. Slow: never on the main thread. */
    static String square(Context c, Uri from) {
        File copy = new File(c.getCacheDir(), "picked");
        try {
            copy(c, from, copy); // Android 4.4 reads a photo's turn only from a file
            BitmapFactory.Options o = new BitmapFactory.Options();
            o.inJustDecodeBounds = true;
            BitmapFactory.decodeFile(copy.getPath(), o);
            if (o.outWidth <= 0 || o.outHeight <= 0) return null;
            o.inJustDecodeBounds = false;
            o.inSampleSize = 1;
            while (Math.min(o.outWidth, o.outHeight) / (o.inSampleSize * 2) >= EDGE) o.inSampleSize *= 2;
            Bitmap b = BitmapFactory.decodeFile(copy.getPath(), o);
            if (b == null) return null;
            int turn = !"image/jpeg".equals(o.outMimeType) ? 0
                    : new ExifInterface(copy.getPath()).getAttributeInt(ExifInterface.TAG_ORIENTATION, 0);
            Matrix m = new Matrix();
            m.postTranslate(-b.getWidth() / 2f, -b.getHeight() / 2f);
            m.postRotate(turn == ExifInterface.ORIENTATION_ROTATE_90 ? 90 : turn == ExifInterface.ORIENTATION_ROTATE_180 ? 180
                    : turn == ExifInterface.ORIENTATION_ROTATE_270 ? 270 : 0);
            float scale = EDGE / (float) Math.min(b.getWidth(), b.getHeight());
            m.postScale(scale, scale);
            m.postTranslate(EDGE / 2f, EDGE / 2f);
            final Bitmap out = Bitmap.createBitmap(EDGE, EDGE, Bitmap.Config.ARGB_8888);
            Canvas canvas = new Canvas(out);
            canvas.drawColor(Color.WHITE); // a JPEG has no see-through parts
            canvas.drawBitmap(b, m, new Paint(Paint.FILTER_BITMAP_FLAG));
            return Composer.fitImage(new Composer.Encoder() {
                @Override
                public String jpegBase64(int quality) {
                    ByteArrayOutputStream jpeg = new ByteArrayOutputStream();
                    return out.compress(Bitmap.CompressFormat.JPEG, quality, jpeg) ? Base64.encodeToString(jpeg.toByteArray(), Base64.NO_WRAP) : null;
                }
            }, DATA_MAX);
        } catch (Exception e) {
            return null; // another app's file: gone, not allowed or no picture
        } catch (OutOfMemoryError e) {
            return null;
        } finally {
            copy.delete();
        }
    }

    private static void copy(Context c, Uri from, File to) throws IOException {
        InputStream in = c.getContentResolver().openInputStream(from);
        if (in == null) throw new IOException("no such file");
        try {
            OutputStream out = new FileOutputStream(to);
            try {
                byte[] buf = new byte[16384];
                long all = 0;
                for (int n; (n = in.read(buf)) > 0; out.write(buf, 0, n)) if ((all += n) > FILE_MAX) throw new IOException("too large");
            } finally {
                out.close();
            }
        } finally {
            in.close();
        }
    }

    /** For the screen; null when it is not a picture after all. Its measures come from another device: decoded no larger than needed. */
    static Bitmap decode(String base64) {
        try {
            byte[] raw = Base64.decode(base64, Base64.DEFAULT);
            BitmapFactory.Options o = new BitmapFactory.Options();
            o.inJustDecodeBounds = true;
            BitmapFactory.decodeByteArray(raw, 0, raw.length, o);
            o.inJustDecodeBounds = false;
            o.inSampleSize = Composer.sampleSize(o.outWidth, o.outHeight, EDGE);
            return BitmapFactory.decodeByteArray(raw, 0, raw.length, o);
        } catch (IllegalArgumentException e) {
            return null;
        }
    }
}

package com.kaoyan.math;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ClipData;
import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Intent;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.net.Uri;
import android.os.Bundle;
import android.os.ParcelFileDescriptor;
import android.provider.MediaStore;
import android.provider.OpenableColumns;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileNotFoundException;
import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayDeque;
import java.util.HashSet;
import java.util.Set;
import java.util.UUID;

/** User-initiated, offline image acquisition for the bundled QR decoder. */
public final class QrSync {
    private static final String BRIDGE = "AndroidQrSync";
    private static final String ASSET = "file:///android_asset/index.html";
    private static final String AUTHORITY_SUFFIX = ".qr-capture";
    private static final String CAMERA_DIR = "qr-capture";
    private static final int PICK = 0x4B51;
    private static final int CAPTURE = 0x4B52;
    private static final int URI_GRANTS = Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION;
    private static final int MAX_IMAGES = 64;
    private static final int MAX_PIXELS_SIDE = 2048;
    private static final int MAX_JPEG = 2 * 1024 * 1024;
    private static final int JS_CHUNK = 32 * 1024;

    private final Activity activity;
    private final WebView web;
    private final ArrayDeque<Source> pending = new ArrayDeque<Source>();
    // Request state is only touched on the activity's main thread.
    private String activeId;
    private int externalRequest;
    private boolean reading, waitingForAck, disposed;
    private File photo;
    private Uri cameraUri;

    public QrSync(Activity activity, WebView web) {
        this.activity = activity;
        this.web = web;
    }

    @SuppressLint("AddJavascriptInterface")
    public QrSync install() {
        web.addJavascriptInterface(new Bridge(), BRIDGE);
        return this;
    }

    public void dispose() {
        disposed = true;
        web.removeJavascriptInterface(BRIDGE);
        clearRequest();
        releaseCameraFile();
    }

    public final class Bridge {
        @JavascriptInterface public void pickImages(final String id) {
            activity.runOnUiThread(new Runnable() {
                @Override public void run() { launch(id, PICK); }
            });
        }
        @JavascriptInterface public void capturePhoto(final String id) {
            activity.runOnUiThread(new Runnable() {
                @Override public void run() { launch(id, CAPTURE); }
            });
        }
        @JavascriptInterface public void next(final String id) {
            activity.runOnUiThread(new Runnable() {
                @Override public void run() {
                    if (validId(id) && id.equals(activeId) && waitingForAck) {
                        waitingForAck = false;
                        deliverNext();
                    }
                }
            });
        }
        @JavascriptInterface public void cancel(final String id) {
            activity.runOnUiThread(new Runnable() {
                @Override public void run() {
                    if (validId(id) && id.equals(activeId)) clearRequest();
                }
            });
        }
    }

    private static boolean validId(String id) {
        return id != null && id.length() <= 40 && id.matches("q[0-9a-z]+-[0-9a-z]+");
    }

    private void launch(String id, int kind) {
        if (!validId(id) || !atAssetPage()) return;
        if (activeId != null || externalRequest != 0) {
            // A duplicate bridge call must not mark the in-flight request done.
            if (!id.equals(activeId)) {
                dispatch(id, "notice", "已有图片操作正在进行，请稍后重试。");
                dispatch(id, "done", "");
            }
            return;
        }
        activeId = id;
        try {
            Intent intent;
            if (kind == PICK) {
                intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                intent.setType("image/*");
                intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            } else {
                File dir = new File(activity.getCacheDir(), CAMERA_DIR);
                if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("Cannot create camera cache");
                pruneOldPhotos(dir);
                File file = new File(dir, UUID.randomUUID().toString() + ".jpg");
                if (!file.createNewFile()) throw new IOException("Cannot create camera file");
                photo = file;
                cameraUri = new Uri.Builder().scheme("content")
                    .authority(activity.getPackageName() + AUTHORITY_SUFFIX).appendPath(file.getName()).build();
                intent = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
                intent.putExtra(MediaStore.EXTRA_OUTPUT, cameraUri);
                intent.setClipData(ClipData.newRawUri("QR photo", cameraUri));
                intent.addFlags(URI_GRANTS);
            }
            externalRequest = kind;
            activity.startActivityForResult(intent, kind);
        } catch (Exception failure) {
            externalRequest = 0;
            releaseCameraFile();
            dispatch(id, "notice", kind == PICK ? "无法打开系统选图，请检查设备上的文档应用。" : "无法打开系统相机，请先拍照，再从相册选图。");
            finish();
        }
    }

    /** Forward MainActivity.onActivityResult here; true means this request was handled. */
    public boolean onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode != PICK && requestCode != CAPTURE) return false;
        if (requestCode != externalRequest) return true;
        externalRequest = 0;
        if (cameraUri != null) {
            try { activity.revokeUriPermission(cameraUri, URI_GRANTS); } catch (RuntimeException ignored) { }
            cameraUri = null;
        }
        if (activeId == null || disposed) {
            releaseCameraFile();
            return true;
        }
        if (resultCode != Activity.RESULT_OK) {
            dispatch(activeId, "notice", "已取消，先前收集的分片仍保留。");
            finish();
            return true;
        }
        try {
            if (requestCode == PICK) collectUris(data);
            else if (photo != null && photo.length() > 0) pending.add(new Source(photo, null, null));
            else if (data != null) {
                Uri uri = data.getData();
                if (isContent(uri)) pending.add(new Source(null, uri, null));
                else {
                    Bundle extras = data.getExtras();
                    Object thumbnail = extras == null ? null : extras.get("data");
                    if (thumbnail instanceof Bitmap) pending.add(new Source(null, null, (Bitmap) thumbnail));
                }
            }
        } catch (RuntimeException ignored) { /* Unusable result is handled below. */ }
        if (pending.isEmpty()) dispatch(activeId, "notice", "没有收到可读取的图片，请重试。");
        deliverNext();
        return true;
    }

    private static boolean isContent(Uri uri) { return uri != null && "content".equals(uri.getScheme()); }

    private void collectUris(Intent data) {
        if (data == null) return;
        Set<Uri> seen = new HashSet<Uri>();
        ClipData clip = data.getClipData();
        if (clip != null) {
            int count = Math.min(clip.getItemCount(), MAX_IMAGES);
            for (int i = 0; i < count; i++) addUri(clip.getItemAt(i).getUri(), seen);
            if (clip.getItemCount() > MAX_IMAGES) dispatch(activeId, "notice", "本次最多读取 64 张，请稍后选择剩余图片。");
        }
        if (pending.size() < MAX_IMAGES) addUri(data.getData(), seen);
    }

    private void addUri(Uri uri, Set<Uri> seen) {
        if (isContent(uri) && seen.add(uri)) pending.add(new Source(null, uri, null));
    }

    private void deliverNext() {
        if (activeId == null || disposed || reading || waitingForAck || externalRequest != 0) return;
        final Source source = pending.poll();
        if (source == null) { finish(); return; }
        final String id = activeId;
        reading = true;
        new Thread(new Runnable() {
            @Override public void run() {
                String b64 = null;
                try { b64 = imageData(source); }
                catch (IOException | RuntimeException | OutOfMemoryError ignored) { }
                final String image = b64;
                activity.runOnUiThread(new Runnable() {
                    @Override public void run() {
                        if (!id.equals(activeId) || disposed) return;
                        reading = false;
                        releaseCameraFile();
                        if (!atAssetPage()) { finish(); return; }
                        waitingForAck = true;
                        if (image == null) {
                            dispatch(id, "skip", "无法读取其中一张图片，请换一张重试。");
                        } else {
                            dispatch(id, "start", "");
                            for (int i = 0; i < image.length(); i += JS_CHUNK) {
                                dispatch(id, "chunk", image.substring(i, Math.min(i + JS_CHUNK, image.length())));
                            }
                            dispatch(id, "image", "");
                        }
                    }
                });
            }
        }, "local-qr-image").start();
    }

    private String imageData(Source source) throws IOException {
        Bitmap bmp = source.thumbnail;
        if (bmp == null) {
            BitmapFactory.Options bounds = new BitmapFactory.Options();
            bounds.inJustDecodeBounds = true;
            try (InputStream in = open(source)) { BitmapFactory.decodeStream(in, null, bounds); }
            if (bounds.outWidth <= 0 || bounds.outHeight <= 0) throw new IOException("Not an image");
            int longest = Math.max(bounds.outWidth, bounds.outHeight);
            BitmapFactory.Options opts = new BitmapFactory.Options();
            opts.inSampleSize = 1;
            while ((longest + (long) opts.inSampleSize - 1) / opts.inSampleSize > MAX_PIXELS_SIDE) opts.inSampleSize *= 2;
            try (InputStream in = open(source)) { bmp = BitmapFactory.decodeStream(in, null, opts); }
        }
        if (bmp == null) throw new IOException("Unsupported image");
        try {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            if (!bmp.compress(Bitmap.CompressFormat.JPEG, 91, out)) throw new IOException("JPEG conversion failed");
            if (out.size() > MAX_JPEG) {
                out.reset();
                if (!bmp.compress(Bitmap.CompressFormat.JPEG, 72, out)) throw new IOException("JPEG conversion failed");
            }
            if (out.size() > MAX_JPEG) throw new IOException("Image transfer limit exceeded");
            return Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP);
        } finally {
            bmp.recycle();
        }
    }

    private InputStream open(Source source) throws IOException {
        InputStream in = source.file != null ? new FileInputStream(source.file) : activity.getContentResolver().openInputStream(source.uri);
        if (in == null) throw new IOException("No image stream");
        return in;
    }

    private static final class Source {
        final File file;
        final Uri uri;
        final Bitmap thumbnail;
        Source(File file, Uri uri, Bitmap thumbnail) { this.file = file; this.uri = uri; this.thumbnail = thumbnail; }
    }

    private void finish() {
        String id = activeId;
        clearRequest();
        if (id != null) dispatch(id, "done", "");
    }

    private void clearRequest() {
        activeId = null;
        for (Source source : pending) if (source.thumbnail != null) source.thumbnail.recycle();
        pending.clear();
        reading = false;
        waitingForAck = false;
        if (externalRequest == 0) releaseCameraFile();
    }

    private void releaseCameraFile() {
        if (cameraUri != null) {
            try { activity.revokeUriPermission(cameraUri, URI_GRANTS); } catch (RuntimeException ignored) { }
            cameraUri = null;
        }
        if (photo != null) { photo.delete(); photo = null; }
    }

    private static void pruneOldPhotos(File dir) {
        long oldest = System.currentTimeMillis() - 24L * 60 * 60 * 1000;
        File[] files = dir.listFiles();
        if (files != null) for (File file : files) {
            if (cameraFileName(file.getName()) && file.lastModified() < oldest) file.delete();
        }
    }

    private boolean atAssetPage() {
        if (disposed || activity.isDestroyed()) return false;
        String url = web.getUrl();
        return url != null && (url.equals(ASSET) || url.startsWith(ASSET + "#"));
    }

    private static String quote(String value) {
        return JSONObject.quote(value).replace("\u2028", "\\u2028").replace("\u2029", "\\u2029");
    }

    private void dispatch(String id, String event, String value) {
        if (!atAssetPage()) return;
        web.evaluateJavascript("window.MathQrSync&&window.MathQrSync.nativeEvent(" + quote(id) + "," + quote(event) + "," + quote(value) + ")", null);
    }

    private static boolean cameraFileName(String s) {
        return s != null && s.length() == 40 && s.matches("[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\\.jpg");
    }

    /** Manifest: non-exported provider with URI grants, authority applicationId + .qr-capture. */
    public static final class CaptureProvider extends ContentProvider {
        @Override public boolean onCreate() { return true; }
        private File resolve(Uri uri) throws FileNotFoundException {
            if (uri == null || !"content".equals(uri.getScheme()) || uri.getPathSegments().size() != 1 ||
                !cameraFileName(uri.getLastPathSegment())) throw new FileNotFoundException("Unknown camera URI");
            File file = new File(new File(getContext().getCacheDir(), CAMERA_DIR), uri.getLastPathSegment());
            if (!file.isFile()) throw new FileNotFoundException("Unknown camera file");
            return file;
        }
        @Override public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
            return ParcelFileDescriptor.open(resolve(uri), ParcelFileDescriptor.parseMode(mode));
        }
        @Override public String getType(Uri uri) {
            try { resolve(uri); return "image/jpeg"; }
            catch (FileNotFoundException e) { return null; }
        }
        @Override public Cursor query(Uri uri, String[] projection, String selection, String[] selectionArgs, String order) {
            String[] columns = projection == null ? new String[] {OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE} : projection;
            MatrixCursor cursor = new MatrixCursor(columns, 1);
            try {
                File file = resolve(uri);
                Object[] row = new Object[columns.length];
                for (int i = 0; i < columns.length; i++) {
                    if (OpenableColumns.DISPLAY_NAME.equals(columns[i])) row[i] = file.getName();
                    if (OpenableColumns.SIZE.equals(columns[i])) row[i] = file.length();
                }
                cursor.addRow(row);
            } catch (FileNotFoundException ignored) { }
            return cursor;
        }
        @Override public Uri insert(Uri uri, ContentValues values) { throw new UnsupportedOperationException(); }
        @Override public int update(Uri uri, ContentValues values, String selection, String[] args) { throw new UnsupportedOperationException(); }
        @Override public int delete(Uri uri, String selection, String[] args) { throw new UnsupportedOperationException(); }
    }
}

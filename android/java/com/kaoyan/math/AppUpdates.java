package com.kaoyan.math;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.DialogInterface;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.Build;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;
import android.provider.Settings;
import android.widget.Toast;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileNotFoundException;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.Locale;

import javax.net.ssl.HttpsURLConnection;

final class AppUpdates {
    private static final String REPOSITORY = "https://github.com/victcal256/shuyan-android";
    private static final String APK = "shuyan-workbench.apk";
    private static final String MIME = "application/vnd.android.package-archive";
    private static final int INSTALL_SETTINGS = 4108;
    private static final long MAX_APK_BYTES = 128L * 1024 * 1024;

    private final Activity activity;
    private boolean busy;
    private Release pending;

    AppUpdates(Activity activity) { this.activity = activity; }

    private static long versionCode(PackageInfo info) {
        return Build.VERSION.SDK_INT >= 28 ? info.getLongVersionCode() : info.versionCode;
    }

    void check() {
        if (busy) return;
        busy = true;
        message("正在检查更新…");
        new Thread(new Runnable() { @Override public void run() {
            try {
                PackageInfo installed = activity.getPackageManager().getPackageInfo(activity.getPackageName(), 0);
                ByteArrayOutputStream data = new ByteArrayOutputStream();
                transfer(REPOSITORY + "/releases/latest/download/update.json", data, 32768, null);
                Release release = new Release(new JSONObject(data.toString(StandardCharsets.UTF_8.name())));
                finish(new Runnable() { @Override public void run() {
                    if (release.code <= versionCode(installed)) { message("当前已是最新版"); return; }
                    new AlertDialog.Builder(activity).setTitle("发现新版本 v" + release.version)
                        .setMessage("当前版本 v" + installed.versionName + "。下载完成后，请在安卓安装界面确认更新。")
                        .setNegativeButton("取消", null)
                        .setPositiveButton("下载更新", new DialogInterface.OnClickListener() {
                            @Override public void onClick(DialogInterface dialog, int button) { download(release); }
                        }).show();
                }});
            } catch (FileNotFoundException unavailable) {
                failure("暂未发布可用的更新");
            } catch (Exception error) {
                failure("无法检查更新，请稍后重试");
            }
        }}, "update-check").start();
    }

    private void download(Release release) {
        if (busy) return;
        busy = true;
        message("正在下载更新…");
        new Thread(new Runnable() { @Override public void run() {
            File temporary = null;
            try {
                temporary = File.createTempFile("update-", ".apk", activity.getCacheDir());
                MessageDigest digest = MessageDigest.getInstance("SHA-256");
                long size;
                try (OutputStream out = new FileOutputStream(temporary)) {
                    size = transfer(REPOSITORY + "/releases/download/v" + release.version + "/" + APK,
                        out, release.size, digest);
                }
                if (size != release.size || !hex(digest.digest()).equals(release.hash)) {
                    throw new IOException("Update checksum mismatch");
                }
                verify(temporary, release);
                File destination = new File(activity.getCacheDir(), APK);
                if (!temporary.renameTo(destination)) throw new IOException("Cannot stage APK");
                finish(new Runnable() { @Override public void run() { install(release); } });
            } catch (Exception error) {
                failure("下载或校验更新失败，请重试");
            } finally {
                if (temporary != null) temporary.delete();
            }
        }}, "update-download").start();
    }

    @SuppressWarnings("deprecation")
    private void verify(File file, Release release) throws PackageManager.NameNotFoundException, IOException {
        PackageManager pm = activity.getPackageManager();
        PackageInfo installed = pm.getPackageInfo(activity.getPackageName(), PackageManager.GET_SIGNATURES);
        PackageInfo apk = pm.getPackageArchiveInfo(file.getAbsolutePath(), PackageManager.GET_SIGNATURES);
        if (apk == null || !installed.packageName.equals(apk.packageName) ||
                versionCode(apk) != release.code || versionCode(apk) <= versionCode(installed) ||
                !release.version.equals(apk.versionName) || installed.signatures == null ||
                !Arrays.equals(installed.signatures, apk.signatures)) {
            throw new IOException("Update package identity mismatch");
        }
    }

    private void install(Release release) {
        try {
            verify(new File(activity.getCacheDir(), APK), release);
            if (Build.VERSION.SDK_INT >= 26 && !activity.getPackageManager().canRequestPackageInstalls()) {
                new AlertDialog.Builder(activity).setTitle("授权安装更新")
                    .setMessage("请在系统设置中允许数研工坊安装应用，返回后继续安装。")
                    .setNegativeButton("取消", null)
                    .setPositiveButton("打开设置", new DialogInterface.OnClickListener() {
                        @Override public void onClick(DialogInterface dialog, int button) { openInstallSettings(release); }
                    }).show();
                return;
            }
            Uri uri = Uri.parse("content://" + activity.getPackageName() + ".updates/" + APK);
            Intent intent = new Intent(Intent.ACTION_VIEW).setDataAndType(uri, MIME)
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            activity.startActivity(intent);
        } catch (Exception error) {
            message("无法打开安装程序，请重新检查更新");
        }
    }

    private void openInstallSettings(Release release) {
        try {
            pending = release;
            activity.startActivityForResult(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                Uri.parse("package:" + activity.getPackageName())), INSTALL_SETTINGS);
        } catch (Exception error) {
            pending = null;
            message("无法打开安装授权设置");
        }
    }

    boolean onActivityResult(int requestCode) {
        if (requestCode != INSTALL_SETTINGS) return false;
        Release release = pending;
        pending = null;
        if (release != null && Build.VERSION.SDK_INT >= 26 && activity.getPackageManager().canRequestPackageInstalls()) {
            install(release);
        }
        return true;
    }

    private void finish(Runnable action) {
        activity.runOnUiThread(new Runnable() { @Override public void run() {
            busy = false;
            if (!activity.isFinishing() && !activity.isDestroyed()) action.run();
        }});
    }

    private void failure(String text) {
        finish(new Runnable() { @Override public void run() { message(text); } });
    }

    private void message(String text) { Toast.makeText(activity, text, Toast.LENGTH_SHORT).show(); }

    private static long transfer(String url, OutputStream out, long max, MessageDigest digest) throws IOException {
        URL next = new URL(url);
        for (int redirects = 0; redirects <= 5; redirects++) {
            String host = next.getHost().toLowerCase(Locale.ROOT);
            if (!"https".equals(next.getProtocol()) || next.getUserInfo() != null ||
                    (next.getPort() != -1 && next.getPort() != 443) ||
                    !(host.equals("github.com") || host.equals("release-assets.githubusercontent.com")
                        || host.equals("objects.githubusercontent.com"))) throw new IOException("Untrusted update host");
            HttpsURLConnection connection = (HttpsURLConnection) next.openConnection();
            connection.setInstanceFollowRedirects(false);
            connection.setConnectTimeout(12000);
            connection.setReadTimeout(15000);
            connection.setRequestProperty("Accept-Encoding", "identity");
            try {
                int status = connection.getResponseCode();
                if (status == 301 || status == 302 || status == 303 || status == 307 || status == 308) {
                    String location = connection.getHeaderField("Location");
                    if (location == null) throw new IOException("Missing redirect");
                    next = new URL(next, location);
                    continue;
                }
                if (status == 404) throw new FileNotFoundException("Update not published");
                if (status != 200 || connection.getContentLength() > max) throw new IOException("Invalid update response");
                try (InputStream in = connection.getInputStream()) {
                    byte[] buffer = new byte[32768];
                    long total = 0;
                    int count;
                    while ((count = in.read(buffer)) != -1) {
                        total += count;
                        if (total > max) throw new IOException("Update exceeds expected size");
                        out.write(buffer, 0, count);
                        if (digest != null) digest.update(buffer, 0, count);
                    }
                    return total;
                }
            } finally {
                connection.disconnect();
            }
        }
        throw new IOException("Too many update redirects");
    }

    private static String hex(byte[] bytes) {
        StringBuilder out = new StringBuilder(bytes.length * 2);
        for (byte b : bytes) out.append(String.format(Locale.ROOT, "%02x", b & 255));
        return out.toString();
    }

    private static final class Release {
        final long code, size;
        final String version, hash;

        Release(JSONObject json) throws Exception {
            code = json.getLong("versionCode");
            size = json.getLong("size");
            version = json.getString("versionName");
            hash = json.getString("sha256");
            if (code <= 0 || size <= 0 || size > MAX_APK_BYTES || !version.matches("[0-9]{1,5}(\\.[0-9]{1,5}){2}") ||
                    !hash.matches("[a-f0-9]{64}")) throw new IOException("Invalid update metadata");
        }
    }

    public static final class ApkProvider extends ContentProvider {
        @Override public boolean onCreate() { return true; }
        @Override public String getType(Uri uri) { return MIME; }

        private File file(Uri uri) {
            if (!("/" + APK).equals(uri.getPath())) throw new IllegalArgumentException("Unknown APK URI");
            return new File(getContext().getCacheDir(), APK);
        }

        @Override public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
            if (!"r".equals(mode)) throw new FileNotFoundException("Read only");
            return ParcelFileDescriptor.open(file(uri), ParcelFileDescriptor.MODE_READ_ONLY);
        }

        @Override public Cursor query(Uri uri, String[] projection, String selection, String[] args, String order) {
            File apk = file(uri);
            String[] columns = projection != null ? projection : new String[] { OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE };
            MatrixCursor cursor = new MatrixCursor(columns);
            MatrixCursor.RowBuilder row = cursor.newRow();
            for (String column : columns) row.add(OpenableColumns.DISPLAY_NAME.equals(column) ? APK :
                OpenableColumns.SIZE.equals(column) ? apk.length() : null);
            return cursor;
        }

        @Override public Uri insert(Uri uri, ContentValues values) { throw new UnsupportedOperationException(); }
        @Override public int update(Uri uri, ContentValues values, String selection, String[] args) { throw new UnsupportedOperationException(); }
        @Override public int delete(Uri uri, String selection, String[] args) { throw new UnsupportedOperationException(); }
    }
}

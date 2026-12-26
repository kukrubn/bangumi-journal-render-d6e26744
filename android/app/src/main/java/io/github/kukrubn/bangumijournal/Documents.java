package io.github.kukrubn.bangumijournal;

import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.util.Base64;
import android.webkit.CookieManager;
import android.webkit.ValueCallback;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.URL;
import java.time.LocalDate;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import javax.net.ssl.HttpsURLConnection;

final class Documents {
    private static final int OPEN_JSON = 21, SAVE_BACKUP = 22, SAVE_LOCAL = 23;
    private final MainActivity activity;
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private ValueCallback<Uri[]> upload;
    private String pendingFormat;
    private ByteArrayOutputStream localBytes;
    private int localSize;
    private String localFormat;
    private boolean localPickerOpen;

    Documents(MainActivity activity) { this.activity = activity; }

    void pickFile(ValueCallback<Uri[]> callback, boolean image) {
        if (upload != null) upload.onReceiveValue(null);
        upload = callback;
        Intent picker = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
            .setType(image ? "image/*" : "*/*").putExtra(Intent.EXTRA_MIME_TYPES, image ?
                new String[] { "image/jpeg", "image/png", "image/webp" } : new String[] {
                "application/json", "text/json", "text/plain", "application/octet-stream"
            });
        try {
            activity.startActivityForResult(picker, OPEN_JSON);
        } catch (ActivityNotFoundException e) {
            finishUpload(null);
            activity.tell("未找到系统文件选择器");
        }
    }

    boolean offerBackup(Uri uri) {
        if (!MainActivity.isSite(uri) || !"/api/backup".equals(uri.getEncodedPath())) return false;
        String format = uri.getQueryParameter("format");
        if (format == null) format = "json";
        if (!validFormat(format)) return false;
        if (pendingFormat != null) return true;
        pendingFormat = format;
        if (!chooseOutput(format, SAVE_BACKUP)) pendingFormat = null;
        return true;
    }

    private boolean chooseOutput(String format, int code) {
        Intent create = new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
            .setType(mime(format)).putExtra(Intent.EXTRA_TITLE, "bangumi-journal-" + LocalDate.now() + "." + format);
        try {
            activity.startActivityForResult(create, code);
        } catch (ActivityNotFoundException e) {
            activity.tell("未找到系统文件选择器");
            return false;
        }
        return true;
    }

    // Only called by the verified guest settings document. No cookies or network involved.
    boolean localExport(String action, String value) {
        if (localPickerOpen || value == null) return false;
        switch (action) {
            case "begin":
                String[] parts = value.split(":", -1);
                if (parts.length != 2 || !validFormat(parts[0])) return false;
                try { localSize = Integer.parseInt(parts[1]); }
                catch (NumberFormatException badSize) { return false; }
                if (localSize <= 0 || localSize > 32 * 1024 * 1024) return false;
                localFormat = parts[0];
                localBytes = new ByteArrayOutputStream(localSize);
                return true;
            case "append":
                if (localBytes == null || value.length() > 32 * 1024) return false;
                try {
                    byte[] chunk = Base64.decode(value, Base64.NO_WRAP);
                    if (chunk.length > localSize - localBytes.size()) return false;
                    localBytes.write(chunk, 0, chunk.length);
                    return true;
                } catch (IllegalArgumentException invalidChunk) { return false; }
            case "save":
                if (localBytes == null || localBytes.size() != localSize) return false;
                localPickerOpen = chooseOutput(localFormat, SAVE_LOCAL);
                if (!localPickerOpen) localBytes = null;
                return localPickerOpen;
            case "cancel":
                localBytes = null;
                return true;
            default:
                return false;
        }
    }

    void result(int code, Uri selected) {
        Uri uri = selected != null && "content".equals(selected.getScheme()) ? selected : null;
        if (code == OPEN_JSON) {
            if (upload == null && uri != null) activity.tell("请重新选择文件");
            finishUpload(uri);
        } else if (code == SAVE_LOCAL) {
            ByteArrayOutputStream ready = localBytes;
            localPickerOpen = false;
            localBytes = null;
            if (uri == null) return;
            if (ready == null) { activity.tell("请重新导出本机备份"); return; }
            io.execute(() -> {
                try (OutputStream out = activity.getContentResolver().openOutputStream(uri, "wt")) {
                    if (out == null) throw new IOException("无法写入");
                    ready.writeTo(out);
                } catch (IOException | SecurityException error) {
                    notifyUser("保存失败，请检查保存位置后重试");
                    return;
                }
                notifyUser("本机备份已保存");
            });
        } else if (code == SAVE_BACKUP) {
            String format = pendingFormat;
            pendingFormat = null;
            if (uri == null || !validFormat(format)) return;
            String url = MainActivity.ORIGIN + "/api/backup?format=" + format;
            String cookies = CookieManager.getInstance().getCookie(url);
            io.execute(() -> export(uri, url, cookies, format));
        }
    }

    private void finishUpload(Uri uri) {
        if (upload == null) return;
        ValueCallback<Uri[]> callback = upload;
        upload = null;
        callback.onReceiveValue(uri == null ? null : new Uri[] { uri });
    }

    private static boolean validFormat(String format) {
        return "json".equals(format) || "csv".equals(format) || "zip".equals(format);
    }
    private static String mime(String format) {
        if ("csv".equals(format)) return "text/csv";
        if ("zip".equals(format)) return "application/zip";
        return "application/json";
    }

    private void export(Uri target, String url, String cookies, String format) {
        HttpsURLConnection connection = null;
        File staged = null;
        try {
            connection = (HttpsURLConnection) new URL(url).openConnection();
            connection.setInstanceFollowRedirects(false);
            connection.setUseCaches(false);
            connection.setConnectTimeout(30000);
            connection.setReadTimeout(90000);
            if (cookies != null) connection.setRequestProperty("Cookie", cookies);
            int status = connection.getResponseCode();
            if (status == 401 || status == 403) {
                notifyUser("请重新登录后导出备份");
                return;
            }
            String type = connection.getContentType();
            String disposition = connection.getHeaderField("Content-Disposition");
            if (status != 200 || type == null || !mime(format).equalsIgnoreCase(type.split(";")[0].trim())
                || disposition == null || !disposition.startsWith("attachment;")) {
                notifyUser("服务端未返回备份，请稍后重试");
                return;
            }
            // Finish the network transfer before opening the destination on the user's drive.
            staged = File.createTempFile("journal-export-", ".tmp", activity.getCacheDir());
            long bytes;
            try (InputStream from = connection.getInputStream(); OutputStream into = new FileOutputStream(staged)) {
                bytes = copy(from, into);
            }
            long expected = connection.getContentLengthLong();
            if (bytes == 0 || (expected >= 0 && bytes != expected)) {
                notifyUser("备份下载不完整，请重新导出");
                return;
            }
            try (InputStream from = new FileInputStream(staged);
                 OutputStream into = activity.getContentResolver().openOutputStream(target, "wt")) {
                if (into == null) throw new IOException("无法写入选择的位置");
                copy(from, into);
            }
            notifyUser("备份已保存");
        } catch (IOException | SecurityException e) {
            notifyUser("保存失败，请检查网络和保存位置后重试");
        } finally {
            if (connection != null) connection.disconnect();
            if (staged != null) staged.delete();
        }
    }

    private static long copy(InputStream from, OutputStream into) throws IOException {
        byte[] buffer = new byte[16 * 1024];
        int count;
        long total = 0;
        while ((count = from.read(buffer)) != -1) {
            into.write(buffer, 0, count);
            total += count;
        }
        return total;
    }

    private void notifyUser(String message) {
        activity.runOnUiThread(() -> activity.tell(message));
    }
    void save(Bundle out) { out.putString("backupFormat", pendingFormat); }
    void restore(Bundle saved) {
        String format = saved.getString("backupFormat");
        pendingFormat = validFormat(format) ? format : null;
    }
    void close() {
        finishUpload(null);
        io.shutdown();
    }
}

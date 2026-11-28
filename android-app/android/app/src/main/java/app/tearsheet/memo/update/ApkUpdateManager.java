package app.tearsheet.memo.update;

import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import androidx.core.content.FileProvider;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

import app.tearsheet.memo.plugins.TearSheetNativePlugin;

/**
 * Handles background APK downloading with throttled progress events, system package installer
 * handoff (including Android 8+ unknown-sources permission resume), and automatic APK cleanup.
 */
public final class ApkUpdateManager {

    private static final ExecutorService executor = Executors.newSingleThreadExecutor();
    private static final AtomicBoolean downloading = new AtomicBoolean(false);
    private static final AtomicBoolean cancelRequested = new AtomicBoolean(false);
    private static volatile File readyApkFile = null;
    private static volatile String readyVersion = "";
    private static volatile boolean awaitingInstallPermission = false;

    private ApkUpdateManager() {}

    public static File getUpdatesDir(Context context) {
        File dir = new File(context.getApplicationContext().getCacheDir(), "updates");
        if (!dir.exists()) {
            //noinspection ResultOfMethodCallIgnored
            dir.mkdirs();
        }
        return dir;
    }

    public static boolean isBusyOrAwaitingInstall() {
        return downloading.get() || awaitingInstallPermission;
    }

    public static long cleanupUpdateFiles(Context context) {
        awaitingInstallPermission = false;
        readyApkFile = null;
        File dir = new File(context.getApplicationContext().getCacheDir(), "updates");
        if (!dir.exists()) return 0L;
        long freed = 0L;
        File[] files = dir.listFiles();
        if (files != null) {
            for (File f : files) {
                if (f != null && f.isFile()) {
                    long len = f.length();
                    if (f.delete()) {
                        freed += len;
                    }
                }
            }
        }
        return freed;
    }

    public static void cleanupCompletedIfIdle(Context context) {
        if (!isBusyOrAwaitingInstall()) {
            cleanupUpdateFiles(context);
        }
    }

    public static void cancelDownload(Context context) {
        cancelRequested.set(true);
        if (!downloading.get()) {
            cleanupUpdateFiles(context);
            TearSheetNativePlugin.onApkUpdateProgress("cancelled", 0, 0L, 0L, readyVersion, "已取消更新包下载");
        }
    }

    public static void onHostResume(Context context) {
        if (!awaitingInstallPermission) return;
        File target = readyApkFile;
        if (target == null || !target.exists()) {
            awaitingInstallPermission = false;
            return;
        }
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O || context.getPackageManager().canRequestPackageInstalls()) {
            awaitingInstallPermission = false;
            launchPackageInstaller(context.getApplicationContext(), target, readyVersion);
        }
    }

    public static boolean installPendingApk(Context context) {
        File target = readyApkFile;
        if (target == null || !target.exists()) {
            return false;
        }
        return triggerInstallOrPermission(context.getApplicationContext(), target, readyVersion);
    }

    public static void startDownloadAndInstall(Context context, String apkUrl, String version) {
        final Context appCtx = context.getApplicationContext();
        if (downloading.get()) {
            return;
        }
        cancelRequested.set(false);
        downloading.set(true);
        readyVersion = version != null ? version : "";

        executor.execute(() -> {
            cleanupUpdateFiles(appCtx);
            readyVersion = version != null ? version : "";
            File dir = getUpdatesDir(appCtx);
            File partFile = new File(dir, "TearSheet-update.apk.part");
            File finalFile = new File(dir, "TearSheet-update.apk");

            TearSheetNativePlugin.onApkUpdateProgress("downloading", 0, 0L, 0L, readyVersion, "正在连接下载服务器…");

            HttpURLConnection conn = null;
            try {
                conn = openFollowingRedirects(apkUrl);
                int status = conn.getResponseCode();
                if (status < 200 || status >= 300) {
                    throw new RuntimeException("下载请求返回 HTTP " + status);
                }

                long totalBytes = conn.getContentLengthLong();
                long downloaded = 0L;
                long lastEmitMs = 0L;
                int lastPercent = -1;

                try (InputStream in = conn.getInputStream();
                     FileOutputStream out = new FileOutputStream(partFile)) {
                    byte[] buf = new byte[65536];
                    int read;
                    while ((read = in.read(buf)) != -1) {
                        if (cancelRequested.get()) {
                            out.close();
                            //noinspection ResultOfMethodCallIgnored
                            partFile.delete();
                            downloading.set(false);
                            TearSheetNativePlugin.onApkUpdateProgress("cancelled", 0, 0L, totalBytes, readyVersion, "已取消更新下载");
                            return;
                        }
                        out.write(buf, 0, read);
                        downloaded += read;

                        int pct = totalBytes > 0
                            ? (int) Math.min(99L, (downloaded * 100L) / totalBytes)
                            : -1;
                        long now = System.currentTimeMillis();
                        if ((now - lastEmitMs >= 140L && pct != lastPercent) || (now - lastEmitMs >= 400L)) {
                            lastEmitMs = now;
                            lastPercent = pct;
                            TearSheetNativePlugin.onApkUpdateProgress(
                                "downloading",
                                Math.max(0, pct),
                                downloaded,
                                totalBytes,
                                readyVersion,
                                "正在后台下载更新包…"
                            );
                        }
                    }
                    out.flush();
                }

                if (finalFile.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    finalFile.delete();
                }
                if (!partFile.renameTo(finalFile)) {
                    throw new RuntimeException("无法保存更新安装包文件");
                }

                readyApkFile = finalFile;
                downloading.set(false);
                TearSheetNativePlugin.onApkUpdateProgress(
                    "downloaded",
                    100,
                    downloaded,
                    downloaded,
                    readyVersion,
                    "下载完成，正在调起安装…"
                );

                triggerInstallOrPermission(appCtx, finalFile, readyVersion);
            } catch (Exception e) {
                //noinspection ResultOfMethodCallIgnored
                partFile.delete();
                downloading.set(false);
                String msg = e.getMessage() != null ? e.getMessage() : "网络连接中断";
                TearSheetNativePlugin.onApkUpdateProgress("error", 0, 0L, 0L, readyVersion, "下载失败：" + msg);
            } finally {
                if (conn != null) {
                    conn.disconnect();
                }
            }
        });
    }

    private static HttpURLConnection openFollowingRedirects(String rawUrl) throws Exception {
        String current = rawUrl;
        for (int hops = 0; hops < 6; hops++) {
            HttpURLConnection conn = (HttpURLConnection) new URL(current).openConnection();
            conn.setInstanceFollowRedirects(true);
            conn.setConnectTimeout(15000);
            conn.setReadTimeout(30000);
            conn.setRequestProperty("User-Agent", "TearSheet-Android-Updater");
            conn.setRequestProperty("Accept", "application/octet-stream, */*");
            int code = conn.getResponseCode();
            if (code == HttpURLConnection.HTTP_MOVED_TEMP
                || code == HttpURLConnection.HTTP_MOVED_PERM
                || code == HttpURLConnection.HTTP_SEE_OTHER
                || code == 307
                || code == 308) {
                String loc = conn.getHeaderField("Location");
                conn.disconnect();
                if (loc == null || loc.isEmpty()) {
                    throw new RuntimeException("下载重定向地址为空");
                }
                current = new URL(new URL(current), loc).toString();
                continue;
            }
            return conn;
        }
        throw new RuntimeException("下载重定向次数过多");
    }

    private static boolean triggerInstallOrPermission(Context appCtx, File apkFile, String version) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !appCtx.getPackageManager().canRequestPackageInstalls()) {
            awaitingInstallPermission = true;
            TearSheetNativePlugin.onApkUpdateProgress(
                "awaiting_permission",
                100,
                apkFile.length(),
                apkFile.length(),
                version,
                "请允许「安装未知应用」权限，返回后将自动弹出安装"
            );
            try {
                Intent permIntent = new Intent(
                    Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + appCtx.getPackageName())
                );
                permIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                appCtx.startActivity(permIntent);
            } catch (Exception ignored) {}
            return false;
        }
        return launchPackageInstaller(appCtx, apkFile, version);
    }

    private static boolean launchPackageInstaller(Context appCtx, File apkFile, String version) {
        try {
            Uri apkUri = FileProvider.getUriForFile(
                appCtx,
                appCtx.getPackageName() + ".fileprovider",
                apkFile
            );
            Intent installIntent = new Intent(Intent.ACTION_VIEW);
            installIntent.setDataAndType(apkUri, "application/vnd.android.package-archive");
            installIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            appCtx.startActivity(installIntent);
            TearSheetNativePlugin.onApkUpdateProgress(
                "installing",
                100,
                apkFile.length(),
                apkFile.length(),
                version,
                "已打开系统安装界面（安装完成后将自动清理安装包）"
            );
            return true;
        } catch (Exception e) {
            TearSheetNativePlugin.onApkUpdateProgress(
                "error",
                100,
                apkFile.length(),
                apkFile.length(),
                version,
                "调起安装界面失败：" + e.getMessage()
            );
            return false;
        }
    }
}

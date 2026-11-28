package app.tearsheet.memo.plugins;

import android.Manifest;
import android.app.Activity;
import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.widget.RemoteViews;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import com.google.mlkit.vision.common.InputImage;
import com.google.mlkit.vision.text.Text;
import com.google.mlkit.vision.text.TextRecognition;
import com.google.mlkit.vision.text.TextRecognizer;
import com.google.mlkit.vision.text.chinese.ChineseTextRecognizerOptions;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;

import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.FileProvider;

import app.tearsheet.memo.alarm.AlarmRingManager;
import app.tearsheet.memo.update.ApkUpdateManager;
import app.tearsheet.memo.widget.TearSheetWidgetProvider;
import app.tearsheet.memo.widget.WidgetSheetStore;

/**
 * TearSheet Custom Native Plugin:
 * 1) Android System Share Intent (`ACTION_SEND` text & image) silent ingestion;
 * 2) Bundled GMS-free Offline Chinese ML Kit Text Recognition (`com.google.mlkit:text-recognition-chinese`);
 * 3) Bidirectional Home-Screen AppWidget state bridge (`WidgetSheetStore`) + launcher pin request;
 * 4) MediaStore / Scoped-Storage local gallery PNG saver with legacy storage permission support;
 * 5) Android Heads-Up Ongoing Alarm Notification & synchronized chime control (`AlarmRingManager`).
 */
@CapacitorPlugin(
    name = "TearSheetNative",
    permissions = {
        @Permission(
            strings = { Manifest.permission.POST_NOTIFICATIONS },
            alias = "notifications"
        ),
        @Permission(
            strings = { Manifest.permission.WRITE_EXTERNAL_STORAGE },
            alias = "storage"
        )
    }
)
public class TearSheetNativePlugin extends Plugin {

    private static volatile JSObject pendingSharePayload = null;
    private static volatile JSObject pendingAlarmAction = null;
    private static volatile TearSheetNativePlugin activeInstance = null;

    @Override
    public void load() {
        super.load();
        activeInstance = this;
    }

    @Override
    protected void handleOnDestroy() {
        if (activeInstance == this) {
            activeInstance = null;
        }
        super.handleOnDestroy();
    }

    public static void captureIncomingShareIntent(Context context, Intent intent) {
        if (intent == null) return;
        String action = intent.getAction();
        String type = intent.getType();
        if (!Intent.ACTION_SEND.equals(action) || type == null) return;

        JSObject payload = new JSObject();
        payload.put("hasShare", true);
        payload.put("mimeType", type);

        if (type.startsWith("text/")) {
            String sharedText = intent.getStringExtra(Intent.EXTRA_TEXT);
            if (sharedText != null && !sharedText.trim().isEmpty()) {
                payload.put("text", sharedText.trim());
            } else {
                return;
            }
        } else if (type.startsWith("image/")) {
            @SuppressWarnings("deprecation")
            Uri imageUri = intent.getParcelableExtra(Intent.EXTRA_STREAM);
            if (imageUri == null) return;
            String dataUrl = readUriAsScaledJpegDataUrl(context.getApplicationContext(), imageUri);
            if (dataUrl == null) return;
            payload.put("imageDataUrl", dataUrl);
            String extraText = intent.getStringExtra(Intent.EXTRA_TEXT);
            if (extraText != null && !extraText.trim().isEmpty()) {
                payload.put("text", extraText.trim());
            }
        } else {
            return;
        }

        // Clear action so configuration changes don't re-trigger duplicate ingestion
        intent.setAction(Intent.ACTION_MAIN);

        TearSheetNativePlugin inst = activeInstance;
        if (inst != null && inst.hasListeners("shareIntentReceived")) {
            inst.notifyListeners("shareIntentReceived", payload);
        } else {
            pendingSharePayload = payload;
        }
    }

    private static String readUriAsScaledJpegDataUrl(Context context, Uri uri) {
        ContentResolver resolver = context.getContentResolver();
        try (InputStream in = resolver.openInputStream(uri)) {
            if (in == null) return null;
            Bitmap decoded = BitmapFactory.decodeStream(in);
            if (decoded == null) return null;

            int w = decoded.getWidth();
            int h = decoded.getHeight();
            int maxDim = Math.max(w, h);
            Bitmap target = decoded;
            if (maxDim > 1280) {
                float scale = 1280f / maxDim;
                target = Bitmap.createScaledBitmap(
                    decoded,
                    Math.max(1, Math.round(w * scale)),
                    Math.max(1, Math.round(h * scale)),
                    true
                );
            }

            ByteArrayOutputStream bos = new ByteArrayOutputStream();
            // Compressing via Bitmap strips original EXIF tags natively on Android as well
            target.compress(Bitmap.CompressFormat.JPEG, 86, bos);
            String b64 = Base64.encodeToString(bos.toByteArray(), Base64.NO_WRAP);
            return "data:image/jpeg;base64," + b64;
        } catch (Exception e) {
            return null;
        }
    }

    @PluginMethod
    public void consumePendingShare(PluginCall call) {
        JSObject item = pendingSharePayload;
        pendingSharePayload = null;
        if (item == null) {
            JSObject empty = new JSObject();
            empty.put("hasShare", false);
            call.resolve(empty);
            return;
        }
        call.resolve(item);
    }

    @PluginMethod
    public void recognizeTextOffline(PluginCall call) {
        String dataUrl = call.getString("imageDataUrl", "");
        if (dataUrl == null || dataUrl.isEmpty()) {
            call.reject("imageDataUrl is required");
            return;
        }
        int comma = dataUrl.indexOf(',');
        String b64 = comma >= 0 ? dataUrl.substring(comma + 1) : dataUrl;

        try {
            byte[] raw = Base64.decode(b64, Base64.DEFAULT);
            Bitmap bmp = BitmapFactory.decodeByteArray(raw, 0, raw.length);
            if (bmp == null) {
                call.reject("failed to decode bitmap for offline OCR");
                return;
            }

            InputImage image = InputImage.fromBitmap(bmp, 0);
            TextRecognizer recognizer = TextRecognition.getClient(
                new ChineseTextRecognizerOptions.Builder().build()
            );

            recognizer.process(image)
                .addOnSuccessListener(visionText -> {
                    JSObject res = new JSObject();
                    res.put("text", visionText.getText());
                    JSArray blocks = new JSArray();
                    for (Text.TextBlock tb : visionText.getTextBlocks()) {
                        JSObject b = new JSObject();
                        b.put("text", tb.getText());
                        blocks.put(b);
                    }
                    res.put("blocks", blocks);
                    recognizer.close();
                    call.resolve(res);
                })
                .addOnFailureListener(err -> {
                    recognizer.close();
                    call.reject("offline Chinese OCR failed: " + err.getMessage());
                });
        } catch (Exception e) {
            call.reject("offline OCR exception: " + e.getMessage());
        }
    }

    public static void onWidgetPinned() {
        JSObject payload = new JSObject();
        payload.put("pinned", true);
        TearSheetNativePlugin inst = activeInstance;
        if (inst != null && inst.hasListeners("widgetPinned")) {
            inst.notifyListeners("widgetPinned", payload);
        }
    }

    private void requestLauncherPinWidget(Context ctx, PluginCall call, int placedCount, boolean synced) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            JSObject out = new JSObject();
            out.put("synced", synced);
            out.put("placedCount", placedCount);
            out.put("pinSupported", false);
            out.put("pinRequested", false);
            call.resolve(out);
            return;
        }

        final AppWidgetManager mgr = AppWidgetManager.getInstance(ctx);
        final ComponentName cn = new ComponentName(ctx, TearSheetWidgetProvider.class);
        final boolean supported = mgr.isRequestPinAppWidgetSupported();
        if (!supported) {
            JSObject out = new JSObject();
            out.put("synced", synced);
            out.put("placedCount", placedCount);
            out.put("pinSupported", false);
            out.put("pinRequested", false);
            call.resolve(out);
            return;
        }

        Runnable triggerPin = () -> {
            boolean requested = false;
            try {
                Intent pinnedIntent = new Intent(ctx, TearSheetWidgetProvider.class);
                pinnedIntent.setAction(TearSheetWidgetProvider.ACTION_WIDGET_PINNED);
                int cbFlags = PendingIntent.FLAG_UPDATE_CURRENT
                    | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S ? PendingIntent.FLAG_MUTABLE : 0);
                PendingIntent successCallback = PendingIntent.getBroadcast(ctx, 8842, pinnedIntent, cbFlags);

                Bundle extras = new Bundle();
                RemoteViews preview = TearSheetWidgetProvider.buildPreviewRemoteViews(ctx);
                extras.putParcelable(AppWidgetManager.EXTRA_APPWIDGET_PREVIEW, preview);

                try {
                    requested = mgr.requestPinAppWidget(cn, extras, successCallback);
                } catch (Exception previewErr) {
                    requested = mgr.requestPinAppWidget(cn, null, successCallback);
                }
            } catch (Exception e) {
                requested = false;
            }
            JSObject out = new JSObject();
            out.put("synced", synced);
            out.put("placedCount", placedCount);
            out.put("pinSupported", true);
            out.put("pinRequested", requested);
            call.resolve(out);
        };

        Activity act = getActivity();
        if (act != null && !act.isFinishing()) {
            act.runOnUiThread(triggerPin);
        } else {
            triggerPin.run();
        }
    }

    @PluginMethod
    public void syncPinnedWidgetSheet(PluginCall call) {
        String sheetJson = call.getString("sheetJson", "");
        String serverBaseUrl = call.getString("serverBaseUrl", "");
        Boolean requestPinObj = call.getBoolean("requestPin", false);
        boolean requestPin = requestPinObj != null && requestPinObj;
        Boolean forcePinObj = call.getBoolean("forceRequestPin", false);
        boolean forceRequestPin = forcePinObj != null && forcePinObj;

        Context ctx = getContext();
        if (sheetJson == null || sheetJson.isEmpty()) {
            WidgetSheetStore.clearPinnedSheet(ctx);
            TearSheetWidgetProvider.refreshAllWidgets(ctx);
            JSObject cleared = new JSObject();
            cleared.put("synced", true);
            cleared.put("pinSupported", Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                && AppWidgetManager.getInstance(ctx).isRequestPinAppWidgetSupported());
            cleared.put("pinRequested", false);
            call.resolve(cleared);
            return;
        }

        WidgetSheetStore.savePinnedSheet(ctx, sheetJson, serverBaseUrl);
        TearSheetWidgetProvider.refreshAllWidgets(ctx);

        AppWidgetManager mgr = AppWidgetManager.getInstance(ctx);
        ComponentName cn = new ComponentName(ctx, TearSheetWidgetProvider.class);
        int[] existingIds = mgr.getAppWidgetIds(cn);
        int placedCount = existingIds != null ? existingIds.length : 0;

        if (forceRequestPin || (requestPin && placedCount == 0)) {
            requestLauncherPinWidget(ctx, call, placedCount, true);
            return;
        }

        JSObject out = new JSObject();
        out.put("synced", true);
        out.put("placedCount", placedCount);
        out.put("pinSupported", Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
            && mgr.isRequestPinAppWidgetSupported());
        out.put("pinRequested", false);
        call.resolve(out);
    }

    @PluginMethod
    public void requestPinHomeWidget(PluginCall call) {
        Context ctx = getContext();
        AppWidgetManager mgr = AppWidgetManager.getInstance(ctx);
        ComponentName cn = new ComponentName(ctx, TearSheetWidgetProvider.class);
        int[] existingIds = mgr.getAppWidgetIds(cn);
        int placedCount = existingIds != null ? existingIds.length : 0;
        requestLauncherPinWidget(ctx, call, placedCount, true);
    }

    @PluginMethod
    public void saveImageToGallery(PluginCall call) {
        String dataUrl = call.getString("imageDataUrl", "");
        if (dataUrl == null || dataUrl.isEmpty()) {
            call.reject("imageDataUrl is required");
            return;
        }
        if (Build.VERSION.SDK_INT <= Build.VERSION_CODES.P) {
            if (getPermissionState("storage") != PermissionState.GRANTED) {
                requestPermissionForAlias("storage", call, "storagePermCallback");
                return;
            }
        }
        writeImageBytesToGallery(call);
    }

    @PermissionCallback
    private void storagePermCallback(PluginCall call) {
        if (getPermissionState("storage") == PermissionState.GRANTED) {
            writeImageBytesToGallery(call);
        } else {
            JSObject denied = new JSObject();
            denied.put("saved", false);
            denied.put("permissionDenied", true);
            denied.put("error", "未授予本地存储权限，无法保存长图到相册");
            call.resolve(denied);
        }
    }

    private void writeImageBytesToGallery(PluginCall call) {
        String dataUrl = call.getString("imageDataUrl", "");
        String fileName = call.getString("fileName", "tearsheet_" + System.currentTimeMillis() + ".png");
        int comma = dataUrl.indexOf(',');
        String b64 = comma >= 0 ? dataUrl.substring(comma + 1) : dataUrl;
        String safeName = fileName.replaceAll("[^a-zA-Z0-9._\\-\\u4e00-\\u9fa5]", "_");
        if (!safeName.toLowerCase().endsWith(".png")) {
            safeName = safeName + ".png";
        }

        try {
            byte[] raw = Base64.decode(b64, Base64.DEFAULT);
            Context ctx = getContext();

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                ContentResolver resolver = ctx.getContentResolver();
                ContentValues values = new ContentValues();
                values.put(MediaStore.Images.Media.DISPLAY_NAME, safeName);
                values.put(MediaStore.Images.Media.MIME_TYPE, "image/png");
                values.put(MediaStore.Images.Media.RELATIVE_PATH, Environment.DIRECTORY_PICTURES + "/TearSheet");
                values.put(MediaStore.Images.Media.IS_PENDING, 1);

                Uri itemUri = resolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values);
                if (itemUri == null) {
                    call.reject("MediaStore insert returned null");
                    return;
                }
                try (OutputStream os = resolver.openOutputStream(itemUri)) {
                    if (os == null) {
                        resolver.delete(itemUri, null, null);
                        call.reject("Failed to open MediaStore OutputStream");
                        return;
                    }
                    os.write(raw);
                    os.flush();
                }
                ContentValues doneValues = new ContentValues();
                doneValues.put(MediaStore.Images.Media.IS_PENDING, 0);
                resolver.update(itemUri, doneValues, null, null);

                JSObject res = new JSObject();
                res.put("saved", true);
                res.put("path", "Pictures/TearSheet/" + safeName);
                call.resolve(res);
            } else {
                File picturesDir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_PICTURES);
                File albumDir = new File(picturesDir, "TearSheet");
                if (!albumDir.exists() && !albumDir.mkdirs()) {
                    call.reject("Failed to create Pictures/TearSheet directory");
                    return;
                }
                File outFile = new File(albumDir, safeName);
                try (FileOutputStream fos = new FileOutputStream(outFile)) {
                    fos.write(raw);
                    fos.flush();
                }
                MediaScannerConnection.scanFile(
                    ctx,
                    new String[] { outFile.getAbsolutePath() },
                    new String[] { "image/png" },
                    null
                );

                JSObject res = new JSObject();
                res.put("saved", true);
                res.put("path", outFile.getAbsolutePath());
                call.resolve(res);
            }
        } catch (Exception e) {
            JSObject errOut = new JSObject();
            errOut.put("saved", false);
            errOut.put("error", "保存长图失败：" + e.getMessage());
            call.resolve(errOut);
        }
    }

    @PluginMethod
    public void consumeWidgetLocalDeltas(PluginCall call) {
        JSONArray drained = WidgetSheetStore.drainLocalWebviewDeltas(getContext());
        JSArray arr = new JSArray();
        for (int i = 0; i < drained.length(); i++) {
            JSONObject obj = drained.optJSONObject(i);
            if (obj != null) {
                JSObject item = new JSObject();
                item.put("opId", obj.optString("opId"));
                item.put("sheetId", obj.optString("sheetId"));
                item.put("blockId", obj.optString("blockId"));
                item.put("checked", obj.optBoolean("checked", false));
                item.put("at", obj.optLong("at", 0L));
                arr.put(item);
            }
        }
        JSObject res = new JSObject();
        res.put("deltas", arr);
        call.resolve(res);
    }

    @PluginMethod
    public void shareExportedImage(PluginCall call) {
        String dataUrl = call.getString("imageDataUrl", "");
        String fileName = call.getString("fileName", "tearsheet.png");
        String title = call.getString("title", "分享落纸长图");
        if (dataUrl == null || dataUrl.isEmpty()) {
            call.reject("imageDataUrl is required");
            return;
        }

        int comma = dataUrl.indexOf(',');
        String b64 = comma >= 0 ? dataUrl.substring(comma + 1) : dataUrl;
        String safeName = fileName.replaceAll("[^a-zA-Z0-9._\\-\\u4e00-\\u9fa5]", "_");
        if (!safeName.toLowerCase().endsWith(".png")) {
            safeName = safeName + ".png";
        }

        try {
            byte[] raw = Base64.decode(b64, Base64.DEFAULT);
            Context ctx = getContext();
            File outFile = new File(ctx.getCacheDir(), safeName);
            try (FileOutputStream fos = new FileOutputStream(outFile)) {
                fos.write(raw);
                fos.flush();
            }

            Uri contentUri = FileProvider.getUriForFile(
                ctx,
                ctx.getPackageName() + ".fileprovider",
                outFile
            );

            Intent sendIntent = new Intent(Intent.ACTION_SEND);
            sendIntent.setType("image/png");
            sendIntent.putExtra(Intent.EXTRA_STREAM, contentUri);
            sendIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);

            Intent chooser = Intent.createChooser(sendIntent, title);
            chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(chooser);

            JSObject out = new JSObject();
            out.put("shared", true);
            call.resolve(out);
        } catch (Exception e) {
            call.reject("shareExportedImage failed: " + e.getMessage());
        }
    }

    public static void onNativeAlarmEvent(String action, String alarmKey, String sheetId) {
        JSObject payload = new JSObject();
        payload.put("hasAction", true);
        payload.put("action", action);
        payload.put("alarmKey", alarmKey != null ? alarmKey : "");
        payload.put("sheetId", sheetId != null ? sheetId : "");

        TearSheetNativePlugin inst = activeInstance;
        if (inst != null && inst.hasListeners("alarmNotificationAction")) {
            inst.notifyListeners("alarmNotificationAction", payload);
        } else {
            pendingAlarmAction = payload;
        }
    }

    @PluginMethod
    public void ensureNotificationPermission(PluginCall call) {
        AlarmRingManager.ensureChannel(getContext());
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
            JSObject res = new JSObject();
            res.put("granted", NotificationManagerCompat.from(getContext()).areNotificationsEnabled());
            call.resolve(res);
            return;
        }
        if (getPermissionState("notifications") == PermissionState.GRANTED) {
            JSObject res = new JSObject();
            res.put("granted", true);
            call.resolve(res);
            return;
        }
        requestPermissionForAlias("notifications", call, "notificationsPermCallback");
    }

    @PermissionCallback
    private void notificationsPermCallback(PluginCall call) {
        JSObject res = new JSObject();
        res.put("granted", getPermissionState("notifications") == PermissionState.GRANTED);
        call.resolve(res);
    }

    @PluginMethod
    public void startAlarmNotification(PluginCall call) {
        String alarmKey = call.getString("alarmKey", "");
        String sheetId = call.getString("sheetId", "");
        String title = call.getString("title", "落纸 · 到期闹铃响铃中");
        String body = call.getString("body", "您有一条便签待办即将截止");
        Long timeoutObj = call.getLong("timeoutMs", 60000L);
        long timeoutMs = timeoutObj != null ? timeoutObj : 60000L;

        boolean inForeground = getActivity() != null && !getActivity().isFinishing();
        boolean posted = AlarmRingManager.startAlarm(
            getContext(),
            alarmKey,
            sheetId,
            title,
            body,
            timeoutMs,
            inForeground
        );

        JSObject out = new JSObject();
        out.put("posted", posted);
        out.put("notificationsEnabled", NotificationManagerCompat.from(getContext()).areNotificationsEnabled());
        call.resolve(out);
    }

    @PluginMethod
    public void stopAlarmNotification(PluginCall call) {
        AlarmRingManager.stopAlarm(getContext(), true);
        JSObject out = new JSObject();
        out.put("stopped", true);
        call.resolve(out);
    }

    @PluginMethod
    public void consumePendingAlarmAction(PluginCall call) {
        JSObject item = pendingAlarmAction;
        pendingAlarmAction = null;
        if (item == null) {
            JSObject empty = new JSObject();
            empty.put("hasAction", false);
            call.resolve(empty);
            return;
        }
        call.resolve(item);
    }

    public static void onApkUpdateProgress(
        String status,
        int percent,
        long downloadedBytes,
        long totalBytes,
        String version,
        String message
    ) {
        JSObject payload = new JSObject();
        payload.put("status", status);
        payload.put("percent", percent);
        payload.put("downloadedBytes", downloadedBytes);
        payload.put("totalBytes", totalBytes);
        payload.put("version", version != null ? version : "");
        payload.put("message", message != null ? message : "");

        TearSheetNativePlugin inst = activeInstance;
        if (inst != null && inst.hasListeners("apkUpdateProgress")) {
            inst.notifyListeners("apkUpdateProgress", payload);
        }
    }

    @PluginMethod
    public void startApkUpdateDownload(PluginCall call) {
        String apkUrl = call.getString("apkUrl", "");
        String version = call.getString("version", "");
        if (apkUrl == null || apkUrl.trim().isEmpty()) {
            call.reject("apkUrl is required");
            return;
        }
        ApkUpdateManager.startDownloadAndInstall(getContext(), apkUrl.trim(), version);
        JSObject res = new JSObject();
        res.put("started", true);
        call.resolve(res);
    }

    @PluginMethod
    public void cancelApkUpdateDownload(PluginCall call) {
        ApkUpdateManager.cancelDownload(getContext());
        JSObject res = new JSObject();
        res.put("cancelled", true);
        call.resolve(res);
    }

    @PluginMethod
    public void installPendingUpdateApk(PluginCall call) {
        boolean launched = ApkUpdateManager.installPendingApk(getContext());
        JSObject res = new JSObject();
        res.put("launched", launched);
        call.resolve(res);
    }

    @PluginMethod
    public void cleanupUpdateApks(PluginCall call) {
        long freedBytes = ApkUpdateManager.cleanupUpdateFiles(getContext());
        JSObject res = new JSObject();
        res.put("freedBytes", freedBytes);
        call.resolve(res);
    }
}

package app.tearsheet.memo.plugins;

import android.Manifest;
import android.app.Activity;
import android.app.AppOpsManager;
import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Color;
import android.graphics.ImageDecoder;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.os.Process;
import android.provider.MediaStore;
import android.provider.Settings;
import android.util.Base64;
import android.view.Window;
import android.widget.RemoteViews;

import androidx.activity.result.ActivityResult;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsControllerCompat;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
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
import java.lang.reflect.Method;
import java.nio.ByteBuffer;
import java.util.Locale;

import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.FileProvider;

import app.tearsheet.memo.MainActivity;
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

    private static volatile long lastWidgetPinnedAt = 0L;

    public static void onWidgetPinned() {
        lastWidgetPinnedAt = System.currentTimeMillis();
        JSObject payload = new JSObject();
        payload.put("pinned", true);
        TearSheetNativePlugin inst = activeInstance;
        if (inst != null && inst.hasListeners("widgetPinned")) {
            inst.notifyListeners("widgetPinned", payload);
        }
    }

    private static String getSystemProperty(String key) {
        try {
            Class<?> sp = Class.forName("android.os.SystemProperties");
            Method get = sp.getMethod("get", String.class, String.class);
            Object val = get.invoke(null, key, "");
            return val != null ? String.valueOf(val).trim() : "";
        } catch (Exception e) {
            return "";
        }
    }

    private static boolean isXiaomiOrHyperOsDevice() {
        String mfr = Build.MANUFACTURER != null ? Build.MANUFACTURER.toLowerCase(Locale.ROOT) : "";
        String brand = Build.BRAND != null ? Build.BRAND.toLowerCase(Locale.ROOT) : "";
        if (mfr.contains("xiaomi") || brand.contains("xiaomi") || brand.contains("redmi") || brand.contains("poco") || brand.contains("blackshark")) {
            return true;
        }
        return !getSystemProperty("ro.mi.os.version.name").isEmpty()
            || !getSystemProperty("ro.miui.ui.version.name").isEmpty();
    }

    /**
     * Checks Xiaomi MIUI / HyperOS AppOps OP_INSTALL_SHORTCUT (10017).
     * Returns 0 (ALLOWED), 1 (IGNORED/DENIED), 2 (ERRORED), 5 (ASK), or -1 if unavailable.
     */
    private static int checkMiuiShortcutOpMode(Context ctx) {
        try {
            AppOpsManager ops = (AppOpsManager) ctx.getSystemService(Context.APP_OPS_SERVICE);
            if (ops == null) return -1;
            Method checkOp = AppOpsManager.class.getMethod("checkOpNoThrow", int.class, int.class, String.class);
            Object res = checkOp.invoke(ops, 10017, Process.myUid(), ctx.getPackageName());
            if (res instanceof Integer) {
                return (Integer) res;
            }
        } catch (Exception ignored) {
            // Hidden API restricted on some builds; window-focus delta check below still catches silent drop
        }
        return -1;
    }

    private void requestLauncherPinWidget(Context ctx, PluginCall call, int placedCount, boolean synced) {
        final boolean xiaomi = isXiaomiOrHyperOsDevice();
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            JSObject out = new JSObject();
            out.put("synced", synced);
            out.put("placedCount", placedCount);
            out.put("pinSupported", false);
            out.put("pinRequested", false);
            out.put("isXiaomi", xiaomi);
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
            out.put("isXiaomi", xiaomi);
            call.resolve(out);
            return;
        }

        Runnable triggerPin = () -> {
            final long beforeFocusLost = MainActivity.getLastWindowFocusLostAt();
            final long requestStartedAt = System.currentTimeMillis();
            final int miuiOpMode = xiaomi ? checkMiuiShortcutOpMode(ctx) : -1;
            boolean requested = false;

            try {
                Intent pinnedIntent = new Intent(ctx, TearSheetWidgetProvider.class);
                pinnedIntent.setComponent(cn);
                pinnedIntent.setPackage(ctx.getPackageName());
                pinnedIntent.setAction(TearSheetWidgetProvider.ACTION_WIDGET_PINNED);
                int cbFlags = PendingIntent.FLAG_UPDATE_CURRENT
                    | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S ? PendingIntent.FLAG_MUTABLE : 0);
                PendingIntent successCallback = PendingIntent.getBroadcast(ctx, 8842, pinnedIntent, cbFlags);

                if (xiaomi) {
                    // Xiaomi com.miui.home (MIUI / HyperOS 1-3) reads previewImage/targetCell* from
                    // AppWidgetProviderInfo XML and often aborts when given custom RemoteViews extras.
                    requested = mgr.requestPinAppWidget(cn, null, successCallback);
                } else {
                    Bundle extras = new Bundle();
                    RemoteViews preview = TearSheetWidgetProvider.buildPreviewRemoteViews(ctx);
                    extras.putParcelable(AppWidgetManager.EXTRA_APPWIDGET_PREVIEW, preview);
                    try {
                        requested = mgr.requestPinAppWidget(cn, extras, successCallback);
                    } catch (Exception previewErr) {
                        requested = mgr.requestPinAppWidget(cn, null, successCallback);
                    }
                }
            } catch (Exception e) {
                requested = false;
            }

            if (!xiaomi) {
                JSObject out = new JSObject();
                out.put("synced", synced);
                out.put("placedCount", placedCount);
                out.put("pinSupported", true);
                out.put("pinRequested", requested);
                out.put("isXiaomi", false);
                call.resolve(out);
                return;
            }

            if (!requested) {
                JSObject out = new JSObject();
                out.put("synced", synced);
                out.put("placedCount", placedCount);
                out.put("pinSupported", true);
                out.put("pinRequested", false);
                out.put("miuiSilentBlocked", true);
                out.put("isXiaomi", true);
                call.resolve(out);
                return;
            }

            // On MIUI / HyperOS 3, requestPinAppWidget returns true even when SecurityCenter
            // silently drops the dialog because OP_INSTALL_SHORTCUT (10017, "桌面快捷方式") is off.
            // Verify within 700ms whether a system sheet took focus or widget count increased.
            int waitMs = (miuiOpMode == AppOpsManager.MODE_IGNORED || miuiOpMode == AppOpsManager.MODE_ERRORED) ? 380 : 700;
            new Handler(Looper.getMainLooper()).postDelayed(() -> {
                boolean focusChanged = MainActivity.getLastWindowFocusLostAt() > beforeFocusLost;
                boolean callbackFired = lastWidgetPinnedAt >= requestStartedAt;
                int[] nowIds = mgr.getAppWidgetIds(cn);
                int nowCount = nowIds != null ? nowIds.length : 0;
                boolean countGrew = nowCount > placedCount;
                boolean actuallyLaunchedOrPlaced = focusChanged || callbackFired || countGrew;

                JSObject out = new JSObject();
                out.put("synced", synced);
                out.put("placedCount", nowCount);
                out.put("pinSupported", true);
                out.put("pinRequested", actuallyLaunchedOrPlaced);
                out.put("miuiSilentBlocked", !actuallyLaunchedOrPlaced);
                out.put("isXiaomi", true);
                call.resolve(out);
            }, waitMs);
        };

        Activity act = getActivity();
        if (act != null && !act.isFinishing()) {
            act.runOnUiThread(triggerPin);
        } else {
            triggerPin.run();
        }
    }

    @PluginMethod
    public void openWidgetPermissionSettings(PluginCall call) {
        Context ctx = getContext();
        String pkg = ctx.getPackageName();
        boolean opened = false;

        if (isXiaomiOrHyperOsDevice()) {
            String[] permActivities = new String[] {
                "com.miui.permcenter.permissions.PermissionsEditorActivity",
                "com.miui.permcenter.permissions.AppPermissionsEditorActivity"
            };
            for (String cls : permActivities) {
                try {
                    Intent miuiIntent = new Intent("miui.intent.action.APP_PERM_EDITOR");
                    miuiIntent.setClassName("com.miui.securitycenter", cls);
                    miuiIntent.putExtra("extra_pkgname", pkg);
                    miuiIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    ctx.startActivity(miuiIntent);
                    opened = true;
                    break;
                } catch (Exception ignored) {}
            }
            if (!opened) {
                try {
                    Intent implicitMiui = new Intent("miui.intent.action.APP_PERM_EDITOR");
                    implicitMiui.putExtra("extra_pkgname", pkg);
                    implicitMiui.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    ctx.startActivity(implicitMiui);
                    opened = true;
                } catch (Exception ignored) {}
            }
        }

        if (!opened) {
            try {
                Intent appDetails = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
                appDetails.setData(Uri.fromParts("package", pkg, null));
                appDetails.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(appDetails);
                opened = true;
            } catch (Exception ignored) {}
        }

        JSObject res = new JSObject();
        res.put("opened", opened);
        call.resolve(res);
    }

    private static JSObject bitmapToSanitizedResult(Bitmap decoded, int maxEdge, boolean preserveAlpha) {
        int w = decoded.getWidth();
        int h = decoded.getHeight();
        int maxDim = Math.max(w, h);
        Bitmap target = decoded;
        if (maxDim > maxEdge && maxEdge > 0) {
            float scale = (float) maxEdge / maxDim;
            target = Bitmap.createScaledBitmap(
                decoded,
                Math.max(1, Math.round(w * scale)),
                Math.max(1, Math.round(h * scale)),
                true
            );
        }

        int maxChars = preserveAlpha ? 330000 : 1800000;
        int[] qualities = new int[] { 86, 72, 56 };
        String outDataUrl = null;

        for (int q : qualities) {
            ByteArrayOutputStream bos = new ByteArrayOutputStream();
            Bitmap.CompressFormat fmt;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                fmt = Bitmap.CompressFormat.WEBP_LOSSY;
            } else {
                @SuppressWarnings("deprecation")
                Bitmap.CompressFormat legacyWebp = Bitmap.CompressFormat.WEBP;
                fmt = legacyWebp;
            }
            target.compress(fmt, q, bos);
            String b64 = Base64.encodeToString(bos.toByteArray(), Base64.NO_WRAP);
            outDataUrl = "data:image/webp;base64," + b64;
            if (outDataUrl.length() <= maxChars) {
                break;
            }
        }

        JSObject res = new JSObject();
        res.put("picked", true);
        res.put("dataUrl", outDataUrl);
        res.put("width", target.getWidth());
        res.put("height", target.getHeight());
        return res;
    }

    private static Bitmap decodeUriBitmap(Context ctx, Uri uri, int maxEdge) throws Exception {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            ImageDecoder.Source src = ImageDecoder.createSource(ctx.getContentResolver(), uri);
            return ImageDecoder.decodeBitmap(src, (decoder, info, source) -> {
                decoder.setAllocator(ImageDecoder.ALLOCATOR_SOFTWARE);
                int ow = info.getSize().getWidth();
                int oh = info.getSize().getHeight();
                int md = Math.max(ow, oh);
                if (maxEdge > 0 && md > maxEdge) {
                    float sc = (float) maxEdge / md;
                    decoder.setTargetSize(
                        Math.max(1, Math.round(ow * sc)),
                        Math.max(1, Math.round(oh * sc))
                    );
                }
            });
        }
        try (InputStream in = ctx.getContentResolver().openInputStream(uri)) {
            if (in == null) return null;
            return BitmapFactory.decodeStream(in);
        }
    }

    @PluginMethod
    public void pickImageForApp(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_GET_CONTENT);
        intent.setType("image/*");
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        intent.putExtra(Intent.EXTRA_MIME_TYPES, new String[] {
            "image/jpeg",
            "image/png",
            "image/webp",
            "image/gif",
            "image/bmp",
            "image/heic",
            "image/heif",
            "image/avif"
        });
        startActivityForResult(call, Intent.createChooser(intent, "选择图片"), "handlePickedImage");
    }

    @ActivityCallback
    private void handlePickedImage(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Intent data = result.getData();
        if (result.getResultCode() != Activity.RESULT_OK || data == null || data.getData() == null) {
            JSObject cancelled = new JSObject();
            cancelled.put("picked", false);
            cancelled.put("cancelled", true);
            call.resolve(cancelled);
            return;
        }
        Uri uri = data.getData();
        Integer maxEdgeObj = call.getInt("maxEdge", 1280);
        int maxEdge = maxEdgeObj != null ? maxEdgeObj : 1280;
        Boolean alphaObj = call.getBoolean("preserveAlpha", true);
        boolean preserveAlpha = alphaObj == null || alphaObj;

        try {
            Bitmap bmp = decodeUriBitmap(getContext(), uri, maxEdge);
            if (bmp == null) {
                JSObject failed = new JSObject();
                failed.put("picked", false);
                failed.put("error", "无法解析所选图片，请确认文件已下载到本地");
                call.resolve(failed);
                return;
            }
            call.resolve(bitmapToSanitizedResult(bmp, maxEdge, preserveAlpha));
        } catch (Exception e) {
            JSObject failed = new JSObject();
            failed.put("picked", false);
            failed.put("error", "读取图片失败：" + e.getMessage());
            call.resolve(failed);
        }
    }

    @PluginMethod
    public void decodeImageBase64Natively(PluginCall call) {
        String rawInput = call.getString("base64Data", "");
        Integer maxEdgeObj = call.getInt("maxEdge", 1280);
        int maxEdge = maxEdgeObj != null ? maxEdgeObj : 1280;
        Boolean alphaObj = call.getBoolean("preserveAlpha", true);
        boolean preserveAlpha = alphaObj == null || alphaObj;

        if (rawInput == null || rawInput.isEmpty()) {
            JSObject empty = new JSObject();
            empty.put("picked", false);
            call.resolve(empty);
            return;
        }
        int comma = rawInput.indexOf(',');
        String b64 = comma >= 0 ? rawInput.substring(comma + 1) : rawInput;
        try {
            byte[] raw = Base64.decode(b64, Base64.DEFAULT);
            Bitmap bmp = null;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                ImageDecoder.Source src = ImageDecoder.createSource(ByteBuffer.wrap(raw));
                bmp = ImageDecoder.decodeBitmap(src, (decoder, info, source) -> {
                    decoder.setAllocator(ImageDecoder.ALLOCATOR_SOFTWARE);
                    int ow = info.getSize().getWidth();
                    int oh = info.getSize().getHeight();
                    int md = Math.max(ow, oh);
                    if (maxEdge > 0 && md > maxEdge) {
                        float sc = (float) maxEdge / md;
                        decoder.setTargetSize(
                            Math.max(1, Math.round(ow * sc)),
                            Math.max(1, Math.round(oh * sc))
                        );
                    }
                });
            }
            if (bmp == null) {
                bmp = BitmapFactory.decodeByteArray(raw, 0, raw.length);
            }
            if (bmp == null) {
                JSObject failed = new JSObject();
                failed.put("picked", false);
                call.resolve(failed);
                return;
            }
            call.resolve(bitmapToSanitizedResult(bmp, maxEdge, preserveAlpha));
        } catch (Exception e) {
            JSObject failed = new JSObject();
            failed.put("picked", false);
            failed.put("error", e.getMessage());
            call.resolve(failed);
        }
    }

    @PluginMethod
    public void setSystemBarStyle(PluginCall call) {
        String colorHex = call.getString("statusBarColor", "#A8C8BB");
        Boolean lightObj = call.getBoolean("lightStatusBars", true);
        boolean lightBars = lightObj == null || lightObj;
        Activity act = getActivity();
        if (act != null && !act.isFinishing()) {
            act.runOnUiThread(() -> {
                try {
                    Window window = act.getWindow();
                    if (window != null) {
                        window.setStatusBarColor(Color.parseColor(colorHex));
                        WindowInsetsControllerCompat controller =
                            WindowCompat.getInsetsController(window, window.getDecorView());
                        if (controller != null) {
                            controller.setAppearanceLightStatusBars(lightBars);
                        }
                    }
                } catch (Exception ignored) {}
            });
        }
        JSObject res = new JSObject();
        res.put("applied", true);
        call.resolve(res);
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
        out.put("isXiaomi", isXiaomiOrHyperOsDevice());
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

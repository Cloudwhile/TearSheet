package app.tearsheet.memo.widget;

import android.content.Context;

import androidx.annotation.NonNull;
import androidx.work.BackoffPolicy;
import androidx.work.Constraints;
import androidx.work.ExistingWorkPolicy;
import androidx.work.NetworkType;
import androidx.work.OneTimeWorkRequest;
import androidx.work.WorkManager;
import androidx.work.Worker;
import androidx.work.WorkerParameters;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.TimeUnit;

/**
 * Reliable background sync worker managed by Android WorkManager.
 * Prevents BroadcastReceiver process-kill drops and automatically flushes desktop
 * widget checkbox toggles when network connectivity returns.
 */
public class WidgetSyncWorker extends Worker {

    private static final String UNIQUE_WORK_NAME = "tearsheet_widget_cloud_sync";

    public WidgetSyncWorker(@NonNull Context context, @NonNull WorkerParameters params) {
        super(context, params);
    }

    public static void enqueue(Context context) {
        Constraints constraints = new Constraints.Builder()
            .setRequiredNetworkType(NetworkType.CONNECTED)
            .build();

        OneTimeWorkRequest request = new OneTimeWorkRequest.Builder(WidgetSyncWorker.class)
            .setConstraints(constraints)
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 15, TimeUnit.SECONDS)
            .build();

        WorkManager.getInstance(context.getApplicationContext())
            .enqueueUniqueWork(UNIQUE_WORK_NAME, ExistingWorkPolicy.APPEND_OR_REPLACE, request);
    }

    @NonNull
    @Override
    public Result doWork() {
        Context ctx = getApplicationContext();
        String baseUrl = WidgetSheetStore.getServerBaseUrl(ctx);
        if (baseUrl == null || baseUrl.isEmpty() || baseUrl.startsWith("capacitor://") || baseUrl.contains("localhost")) {
            // No remote cloud URL configured for this local-only session
            WidgetSheetStore.replacePendingCloudOps(ctx, new JSONArray());
            return Result.success();
        }

        JSONArray queue = WidgetSheetStore.getPendingCloudOps(ctx);
        if (queue.length() == 0) {
            return Result.success();
        }

        JSONArray remaining = new JSONArray();
        boolean transientFailure = false;

        for (int i = 0; i < queue.length(); i++) {
            JSONObject item = queue.optJSONObject(i);
            if (item == null) continue;

            if (transientFailure) {
                remaining.put(item);
                continue;
            }

            String shortId = item.optString("shortId", "");
            if (shortId.isEmpty()) continue;

            int status = postShareOp(baseUrl, shortId, item);
            if (status >= 200 && status < 300) {
                // Synced and deduplicated via PostgreSQL share_applied_ops(short_id, op_id)
                continue;
            } else if (status == 404 || status == 410 || status == 400) {
                // Share expired or revoked; drop permanently
                continue;
            } else {
                // Network timeout or 5xx; preserve order and retry via WorkManager exponential backoff
                transientFailure = true;
                remaining.put(item);
            }
        }

        WidgetSheetStore.replacePendingCloudOps(ctx, remaining);
        return transientFailure ? Result.retry() : Result.success();
    }

    private int postShareOp(String baseUrl, String shortId, JSONObject item) {
        HttpURLConnection conn = null;
        try {
            String cleanBase = baseUrl.endsWith("/") ? baseUrl.substring(0, baseUrl.length() - 1) : baseUrl;
            URL url = new URL(cleanBase + "/api/v1/shares/" + shortId + "/ops");
            conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod("POST");
            conn.setConnectTimeout(8000);
            conn.setReadTimeout(8000);
            conn.setDoOutput(true);
            conn.setRequestProperty("Content-Type", "application/json; charset=UTF-8");
            String ownerToken = item.optString("ownerToken", "");
            if (!ownerToken.isEmpty()) {
                conn.setRequestProperty("X-Owner-Token", ownerToken);
            }

            JSONObject actor = new JSONObject();
            actor.put("nickname", "桌面小组件");
            actor.put("inkColor", "#2a643e");

            JSONObject payload = new JSONObject();
            payload.put("opId", item.optString("opId"));
            payload.put("type", "toggle_todo");
            payload.put("blockId", item.optString("blockId"));
            payload.put("checked", item.optBoolean("checked", false));
            payload.put("actor", actor);

            byte[] bytes = payload.toString().getBytes(StandardCharsets.UTF_8);
            try (OutputStream os = conn.getOutputStream()) {
                os.write(bytes);
            }
            return conn.getResponseCode();
        } catch (Exception e) {
            return -1;
        } finally {
            if (conn != null) {
                conn.disconnect();
            }
        }
    }
}

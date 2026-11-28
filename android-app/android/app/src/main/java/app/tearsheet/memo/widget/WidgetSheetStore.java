package app.tearsheet.memo.widget;

import android.content.Context;
import android.content.SharedPreferences;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

/**
 * Thread-safe local store shared between Capacitor WebView, AppWidgetProvider,
 * RemoteViewsService, and WorkManager background sync worker.
 */
public final class WidgetSheetStore {
    private static final String PREF_NAME = "tearsheet_widget_prefs";
    private static final String KEY_SHEET_JSON = "pinned_sheet_json";
    private static final String KEY_SERVER_URL = "server_base_url";
    private static final String KEY_PENDING_CLOUD_OPS = "pending_cloud_ops";
    private static final String KEY_LOCAL_DELTAS = "local_webview_deltas";

    public static final class TodoRow {
        public final String blockId;
        public final String text;
        public final boolean checked;
        public final String stampSummary;

        public TodoRow(String blockId, String text, boolean checked, String stampSummary) {
            this.blockId = blockId;
            this.text = text;
            this.checked = checked;
            this.stampSummary = stampSummary;
        }
    }

    private WidgetSheetStore() {}

    private static SharedPreferences prefs(Context ctx) {
        return ctx.getApplicationContext().getSharedPreferences(PREF_NAME, Context.MODE_PRIVATE);
    }

    public static synchronized void savePinnedSheet(Context ctx, String sheetJson, String serverBaseUrl) {
        SharedPreferences.Editor ed = prefs(ctx).edit().putString(KEY_SHEET_JSON, sheetJson);
        if (serverBaseUrl != null && !serverBaseUrl.trim().isEmpty()) {
            ed.putString(KEY_SERVER_URL, serverBaseUrl.trim());
        }
        ed.commit();
    }

    public static synchronized void clearPinnedSheet(Context ctx) {
        prefs(ctx).edit().remove(KEY_SHEET_JSON).commit();
    }

    public static synchronized String getServerBaseUrl(Context ctx) {
        return prefs(ctx).getString(KEY_SERVER_URL, "");
    }

    public static synchronized String getSheetTitle(Context ctx) {
        try {
            String raw = prefs(ctx).getString(KEY_SHEET_JSON, "");
            if (raw == null || raw.isEmpty()) return "落纸 · 钉选活页";
            JSONObject obj = new JSONObject(raw);
            return obj.optString("title", "落纸 · 钉选活页");
        } catch (Exception e) {
            return "落纸 · 钉选活页";
        }
    }

    public static synchronized String getStampBadge(Context ctx) {
        try {
            String raw = prefs(ctx).getString(KEY_SHEET_JSON, "");
            if (raw == null || raw.isEmpty()) return "待办";
            JSONObject obj = new JSONObject(raw);
            JSONObject hs = obj.optJSONObject("headerStamp");
            if (hs != null) {
                return hs.optString("label", "待办");
            }
        } catch (Exception ignored) {}
        return "落纸";
    }

    public static synchronized String getProgressSummary(Context ctx) {
        List<TodoRow> rows = getTodoRows(ctx);
        if (rows.isEmpty()) return "在 App 内点击「钉到桌面」即可同步清单";
        int done = 0;
        for (TodoRow r : rows) {
            if (r.checked) done++;
        }
        return done + "/" + rows.size() + " 已勾选";
    }

    public static synchronized List<TodoRow> getTodoRows(Context ctx) {
        List<TodoRow> list = new ArrayList<>();
        try {
            String raw = prefs(ctx).getString(KEY_SHEET_JSON, "");
            if (raw == null || raw.isEmpty()) return list;
            JSONObject sheet = new JSONObject(raw);
            JSONArray blocks = sheet.optJSONArray("blocks");
            if (blocks == null) return list;

            for (int i = 0; i < blocks.length(); i++) {
                JSONObject b = blocks.optJSONObject(i);
                if (b == null || !"todo".equals(b.optString("type"))) continue;

                StringBuilder sb = new StringBuilder();
                JSONArray spans = b.optJSONArray("spans");
                if (spans != null) {
                    for (int s = 0; s < spans.length(); s++) {
                        JSONObject sp = spans.optJSONObject(s);
                        if (sp == null) continue;
                        if ("redacted".equals(sp.optString("kind")) || sp.optBoolean("masked", false)) {
                            sb.append(" [隐私胶带] ");
                        } else {
                            sb.append(sp.optString("text", ""));
                        }
                    }
                }

                StringBuilder stampSb = new StringBuilder();
                JSONArray stamps = b.optJSONArray("stamps");
                if (stamps != null && stamps.length() > 0) {
                    JSONObject last = stamps.optJSONObject(stamps.length() - 1);
                    if (last != null) {
                        stampSb.append(last.optString("label", ""));
                    }
                }

                list.add(new TodoRow(
                    b.optString("id", ""),
                    sb.toString().trim(),
                    b.optBoolean("checked", false),
                    stampSb.toString()
                ));
            }
        } catch (Exception ignored) {}
        return list;
    }

    /**
     * Atomically flips `checked` on the home-screen widget sheet and queues:
     * 1) `local_webview_deltas` so reopening the App merges the desktop change;
     * 2) `pending_cloud_ops` (if shared via shortId) for reliable WorkManager HTTP sync.
     *
     * @return true if cloud WorkManager sync is required.
     */
    public static synchronized boolean toggleTodoByBlockId(Context ctx, String blockId) {
        if (blockId == null || blockId.isEmpty()) return false;
        SharedPreferences sp = prefs(ctx);
        String raw = sp.getString(KEY_SHEET_JSON, "");
        if (raw == null || raw.isEmpty()) return false;

        try {
            JSONObject sheet = new JSONObject(raw);
            String sheetId = sheet.optString("id", "");
            String stock = sheet.optString("stock", "lined");
            JSONArray blocks = sheet.optJSONArray("blocks");
            if (blocks == null) return false;

            boolean found = false;
            boolean nextChecked = false;
            long now = System.currentTimeMillis();

            for (int i = 0; i < blocks.length(); i++) {
                JSONObject b = blocks.optJSONObject(i);
                if (b != null && blockId.equals(b.optString("id")) && "todo".equals(b.optString("type"))) {
                    nextChecked = !b.optBoolean("checked", false);
                    b.put("checked", nextChecked);
                    found = true;
                    break;
                }
            }
            if (!found) return false;

            String opId = "wop_" + now + "_" + Math.abs(blockId.hashCode() % 10000);

            // Queue local WebView delta
            JSONArray localDeltas = new JSONArray(sp.getString(KEY_LOCAL_DELTAS, "[]"));
            JSONObject delta = new JSONObject();
            delta.put("opId", opId);
            delta.put("sheetId", sheetId);
            delta.put("blockId", blockId);
            delta.put("checked", nextChecked);
            delta.put("at", now);
            localDeltas.put(delta);

            // Queue cloud WorkManager op only if not confidential & has active shortId
            boolean needsCloud = false;
            JSONObject shareMeta = sheet.optJSONObject("shareMeta");
            String shortId = shareMeta != null ? shareMeta.optString("shortId", "") : "";
            String ownerToken = shareMeta != null ? shareMeta.optString("ownerToken", "") : "";
            JSONArray cloudOps = new JSONArray(sp.getString(KEY_PENDING_CLOUD_OPS, "[]"));

            if (!"confidential_kraft".equals(stock) && !shortId.isEmpty()) {
                JSONObject cloudOp = new JSONObject();
                cloudOp.put("opId", opId);
                cloudOp.put("shortId", shortId);
                if (!ownerToken.isEmpty()) {
                    cloudOp.put("ownerToken", ownerToken);
                }
                cloudOp.put("blockId", blockId);
                cloudOp.put("checked", nextChecked);
                cloudOp.put("at", now);
                cloudOps.put(cloudOp);
                needsCloud = true;
            }

            sp.edit()
                .putString(KEY_SHEET_JSON, sheet.toString())
                .putString(KEY_LOCAL_DELTAS, localDeltas.toString())
                .putString(KEY_PENDING_CLOUD_OPS, cloudOps.toString())
                .commit();

            return needsCloud;
        } catch (Exception e) {
            return false;
        }
    }

    public static synchronized JSONArray drainLocalWebviewDeltas(Context ctx) {
        SharedPreferences sp = prefs(ctx);
        String raw = sp.getString(KEY_LOCAL_DELTAS, "[]");
        sp.edit().putString(KEY_LOCAL_DELTAS, "[]").apply();
        try {
            return new JSONArray(raw);
        } catch (Exception e) {
            return new JSONArray();
        }
    }

    public static synchronized JSONArray getPendingCloudOps(Context ctx) {
        try {
            return new JSONArray(prefs(ctx).getString(KEY_PENDING_CLOUD_OPS, "[]"));
        } catch (Exception e) {
            return new JSONArray();
        }
    }

    public static synchronized void replacePendingCloudOps(Context ctx, JSONArray remaining) {
        prefs(ctx).edit().putString(KEY_PENDING_CLOUD_OPS, remaining.toString()).commit();
    }
}

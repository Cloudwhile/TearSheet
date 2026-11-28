package app.tearsheet.memo.widget;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.widget.RemoteViews;

import app.tearsheet.memo.MainActivity;
import app.tearsheet.memo.R;

/**
 * Paper-styled Android Home Screen AppWidgetProvider.
 * Uses `goAsync()` for atomic local SharedPreferences update + instant UI refresh,
 * and delegates cloud network sync to `WidgetSyncWorker` (WorkManager) so Android OS
 * never kills in-flight requests after `onReceive()` returns.
 */
public class TearSheetWidgetProvider extends AppWidgetProvider {

    public static final String ACTION_TOGGLE_TODO = "app.tearsheet.memo.ACTION_TOGGLE_WIDGET_TODO";
    public static final String EXTRA_BLOCK_ID = "extra_block_id";

    @Override
    public void onUpdate(Context context, AppWidgetManager appWidgetManager, int[] appWidgetIds) {
        for (int widgetId : appWidgetIds) {
            updateSingleWidget(context, appWidgetManager, widgetId);
        }
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        super.onReceive(context, intent);
        if (intent != null && ACTION_TOGGLE_TODO.equals(intent.getAction())) {
            final String blockId = intent.getStringExtra(EXTRA_BLOCK_ID);
            final PendingResult pendingResult = goAsync();
            new Thread(() -> {
                try {
                    boolean needsCloudSync = WidgetSheetStore.toggleTodoByBlockId(context, blockId);
                    refreshAllWidgets(context);
                    if (needsCloudSync) {
                        WidgetSyncWorker.enqueue(context);
                    }
                } finally {
                    pendingResult.finish();
                }
            }).start();
        }
    }

    public static void refreshAllWidgets(Context context) {
        Context appCtx = context.getApplicationContext();
        AppWidgetManager mgr = AppWidgetManager.getInstance(appCtx);
        ComponentName cn = new ComponentName(appCtx, TearSheetWidgetProvider.class);
        int[] ids = mgr.getAppWidgetIds(cn);
        if (ids == null || ids.length == 0) return;

        for (int id : ids) {
            updateSingleWidget(appCtx, mgr, id);
        }
        mgr.notifyAppWidgetViewDataChanged(ids, R.id.widget_todo_list);
    }

    private static void updateSingleWidget(Context context, AppWidgetManager mgr, int appWidgetId) {
        String title = WidgetSheetStore.getSheetTitle(context);
        String stamp = WidgetSheetStore.getStampBadge(context);
        String progress = WidgetSheetStore.getProgressSummary(context);

        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_tearsheet);

        views.setTextViewText(R.id.widget_title, title);
        views.setTextViewText(R.id.widget_stamp, stamp);
        views.setTextViewText(R.id.widget_subtitle, progress);

        // Tap header opens MainActivity
        Intent launchIntent = new Intent(context, MainActivity.class);
        int immutableFlags = PendingIntent.FLAG_UPDATE_CURRENT
            | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M ? PendingIntent.FLAG_IMMUTABLE : 0);
        PendingIntent launchPending = PendingIntent.getActivity(context, 0, launchIntent, immutableFlags);
        views.setOnClickPendingIntent(R.id.widget_header_bar, launchPending);

        // Bind scrollable RemoteViewsService checklist
        Intent svcIntent = new Intent(context, TearSheetWidgetService.class);
        svcIntent.putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, appWidgetId);
        svcIntent.setData(Uri.parse(svcIntent.toUri(Intent.URI_INTENT_SCHEME)));
        views.setRemoteAdapter(R.id.widget_todo_list, svcIntent);
        views.setEmptyView(R.id.widget_todo_list, R.id.widget_empty_text);

        // Explicit mutable PendingIntent template required on Android 12-16 for ListView fillInIntent
        Intent toggleTemplate = new Intent(context, TearSheetWidgetProvider.class);
        toggleTemplate.setAction(ACTION_TOGGLE_TODO);
        toggleTemplate.putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, appWidgetId);
        int mutableFlags = PendingIntent.FLAG_UPDATE_CURRENT
            | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S ? PendingIntent.FLAG_MUTABLE : 0);
        PendingIntent togglePending = PendingIntent.getBroadcast(
            context,
            appWidgetId,
            toggleTemplate,
            mutableFlags
        );
        views.setPendingIntentTemplate(R.id.widget_todo_list, togglePending);

        mgr.updateAppWidget(appWidgetId, views);

        // Also issue a lightweight header partial update so Android 15+ LauncherAppWidgetHostView
        // refreshes title/stamp/progress immediately even while a collection adapter is active.
        RemoteViews headerPatch = new RemoteViews(context.getPackageName(), R.layout.widget_tearsheet);
        headerPatch.setTextViewText(R.id.widget_title, title);
        headerPatch.setTextViewText(R.id.widget_stamp, stamp);
        headerPatch.setTextViewText(R.id.widget_subtitle, progress);
        mgr.partiallyUpdateAppWidget(appWidgetId, headerPatch);
    }
}

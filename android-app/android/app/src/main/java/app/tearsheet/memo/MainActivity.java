package app.tearsheet.memo;

import android.content.Intent;
import android.graphics.Color;
import android.graphics.Rect;
import android.os.Build;
import android.os.Bundle;
import android.view.ActionMode;
import android.view.Menu;
import android.view.MenuItem;
import android.view.View;
import android.view.Window;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;

import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsControllerCompat;

import com.getcapacitor.BridgeActivity;

import app.tearsheet.memo.alarm.AlarmRingManager;
import app.tearsheet.memo.plugins.TearSheetNativePlugin;
import app.tearsheet.memo.update.ApkUpdateManager;

public class MainActivity extends BridgeActivity {

    private volatile boolean suppressFloatingTextMenu = false;

    public final class SelectionMenuBridge {
        @JavascriptInterface
        public void setSuppressFloatingMenu(boolean suppress) {
            suppressFloatingTextMenu = suppress;
        }
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(TearSheetNativePlugin.class);
        super.onCreate(savedInstanceState);

        // Harmonize Android system bars with sage linen desk (#A8C8BB)
        Window window = getWindow();
        if (window != null) {
            window.setStatusBarColor(Color.parseColor("#A8C8BB"));
            window.setNavigationBarColor(Color.parseColor("#F8F5EE"));
            WindowInsetsControllerCompat controller =
                WindowCompat.getInsetsController(window, window.getDecorView());
            if (controller != null) {
                controller.setAppearanceLightStatusBars(true);
                controller.setAppearanceLightNavigationBars(true);
            }
        }

        if (getBridge() != null && getBridge().getWebView() != null) {
            WebView webView = getBridge().getWebView();
            webView.setLayerType(View.LAYER_TYPE_HARDWARE, null);
            webView.setOverScrollMode(View.OVER_SCROLL_NEVER);
            webView.setVerticalScrollBarEnabled(false);
            webView.setHorizontalScrollBarEnabled(false);
            webView.addJavascriptInterface(new SelectionMenuBridge(), "__tsSelectionBridge");
        }

        AlarmRingManager.ensureChannel(this);
        ApkUpdateManager.cleanupCompletedIfIdle(this);
        TearSheetNativePlugin.captureIncomingShareIntent(this, getIntent());
        captureAlarmNotificationIntent(getIntent());
    }

    @Override
    public void onResume() {
        super.onResume();
        ApkUpdateManager.onHostResume(this);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        TearSheetNativePlugin.captureIncomingShareIntent(this, intent);
        captureAlarmNotificationIntent(intent);
    }

    private void captureAlarmNotificationIntent(Intent intent) {
        if (intent == null) return;
        if (AlarmRingManager.ACTION_OPEN_ALARM_SHEET.equals(intent.getAction())) {
            String alarmKey = intent.getStringExtra(AlarmRingManager.EXTRA_ALARM_KEY);
            String sheetId = intent.getStringExtra(AlarmRingManager.EXTRA_SHEET_ID);
            intent.setAction(Intent.ACTION_MAIN);
            AlarmRingManager.stopAlarm(this, true);
            TearSheetNativePlugin.onNativeAlarmEvent(
                "open",
                alarmKey != null ? alarmKey : "",
                sheetId != null ? sheetId : ""
            );
        }
    }

    @Override
    public ActionMode startActionMode(ActionMode.Callback callback, int type) {
        if (suppressFloatingTextMenu && Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && type == ActionMode.TYPE_FLOATING) {
            // Suppress Android's floating [Copy / Paste / Share / Web Search] popup when styling
            // non-input sheet spans so the app's own SelectionStyleTooltip is never blocked.
            ActionMode.Callback2 silentCallback = new ActionMode.Callback2() {
                @Override
                public boolean onCreateActionMode(ActionMode mode, Menu menu) {
                    menu.clear();
                    return false;
                }

                @Override
                public boolean onPrepareActionMode(ActionMode mode, Menu menu) {
                    menu.clear();
                    return false;
                }

                @Override
                public boolean onActionItemClicked(ActionMode mode, MenuItem item) {
                    return false;
                }

                @Override
                public void onDestroyActionMode(ActionMode mode) {}

                @Override
                public void onGetContentRect(ActionMode mode, View view, Rect outRect) {
                    outRect.set(0, 0, 0, 0);
                }
            };
            return super.startActionMode(silentCallback, type);
        }
        return super.startActionMode(callback, type);
    }
}

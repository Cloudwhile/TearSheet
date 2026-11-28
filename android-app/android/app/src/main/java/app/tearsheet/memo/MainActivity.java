package app.tearsheet.memo;

import android.content.Intent;
import android.graphics.Color;
import android.os.Bundle;
import android.view.View;
import android.view.Window;
import android.webkit.WebView;

import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsControllerCompat;

import com.getcapacitor.BridgeActivity;

import app.tearsheet.memo.alarm.AlarmRingManager;
import app.tearsheet.memo.plugins.TearSheetNativePlugin;

public class MainActivity extends BridgeActivity {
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
        }

        AlarmRingManager.ensureChannel(this);
        TearSheetNativePlugin.captureIncomingShareIntent(this, getIntent());
        captureAlarmNotificationIntent(getIntent());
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
}

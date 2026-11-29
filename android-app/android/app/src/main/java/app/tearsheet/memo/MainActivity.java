package app.tearsheet.memo;

import android.content.Intent;
import android.graphics.Color;
import android.graphics.Rect;
import android.os.Build;
import android.os.Bundle;
import android.view.ActionMode;
import android.view.KeyEvent;
import android.view.Menu;
import android.view.MenuItem;
import android.view.MotionEvent;
import android.view.View;
import android.view.Window;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;

import androidx.activity.OnBackPressedCallback;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;

import com.getcapacitor.BridgeActivity;

import app.tearsheet.memo.alarm.AlarmRingManager;
import app.tearsheet.memo.plugins.TearSheetNativePlugin;
import app.tearsheet.memo.update.ApkUpdateManager;

public class MainActivity extends BridgeActivity {

    private volatile boolean suppressFloatingTextMenu = false;
    private static volatile long lastWindowFocusLostAt = 0L;
    private OnBackPressedCallback hardwareBackCallback;
    private boolean lastImeVisible = false;

    public static long getLastWindowFocusLostAt() {
        return lastWindowFocusLostAt;
    }

    public final class SelectionMenuBridge {
        @JavascriptInterface
        public void setSuppressFloatingMenu(boolean suppress) {
            suppressFloatingTextMenu = suppress;
        }

        @JavascriptInterface
        public void setCanInterceptBack(boolean canIntercept) {
            runOnUiThread(() -> {
                if (hardwareBackCallback != null && canIntercept) {
                    hardwareBackCallback.setEnabled(true);
                }
            });
        }

        @JavascriptInterface
        public void minimizeAppToBack() {
            runOnUiThread(() -> moveTaskToBack(true));
        }
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(TearSheetNativePlugin.class);
        super.onCreate(savedInstanceState);

        hardwareBackCallback = new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                WebView webView = getBridge() != null ? getBridge().getWebView() : null;
                if (webView == null) {
                    moveTaskToBack(true);
                    return;
                }
                webView.evaluateJavascript(
                    "(function(){ try { return typeof window.__tsHandleHardwareBack === 'function' ? Boolean(window.__tsHandleHardwareBack()) : false; } catch (e) { return false; } })()",
                    result -> {
                        if ("true".equals(result)) {
                            return;
                        }
                        // Root double-back confirmation passed: smoothly background task without
                        // getting trapped in stale WebView history or disabling future back callbacks.
                        moveTaskToBack(true);
                    }
                );
            }
        };
        getOnBackPressedDispatcher().addCallback(this, hardwareBackCallback);

        // Harmonize Android system bars with sage linen desk (#A8C8BB) & track IME dismiss events
        Window window = getWindow();
        if (window != null) {
            window.setStatusBarColor(Color.parseColor("#A8C8BB"));
            window.setNavigationBarColor(Color.parseColor("#F8F5EE"));
            View decorView = window.getDecorView();
            WindowInsetsControllerCompat controller =
                WindowCompat.getInsetsController(window, decorView);
            if (controller != null) {
                controller.setAppearanceLightStatusBars(true);
                controller.setAppearanceLightNavigationBars(true);
            }

            ViewCompat.setOnApplyWindowInsetsListener(decorView, (v, insets) -> {
                boolean imeVisible = insets.isVisible(WindowInsetsCompat.Type.ime());
                if (lastImeVisible && !imeVisible && hasWindowFocus()) {
                    WebView wv = getBridge() != null ? getBridge().getWebView() : null;
                    if (wv != null) {
                        wv.post(() -> wv.evaluateJavascript(
                            "(function(){ try { if (typeof window.__tsOnNativeImeHidden === 'function') window.__tsOnNativeImeHidden(); } catch (e) {} })()",
                            null
                        ));
                    }
                }
                lastImeVisible = imeVisible;
                return ViewCompat.onApplyWindowInsets(v, insets);
            });
        }

        if (getBridge() != null && getBridge().getWebView() != null) {
            WebView webView = getBridge().getWebView();
            webView.setLayerType(View.LAYER_TYPE_HARDWARE, null);
            webView.setOverScrollMode(View.OVER_SCROLL_NEVER);
            webView.setVerticalScrollBarEnabled(false);
            webView.setHorizontalScrollBarEnabled(false);
            lockWebViewZoom(webView);
            webView.addJavascriptInterface(new SelectionMenuBridge(), "__tsSelectionBridge");
        }

        AlarmRingManager.ensureChannel(this);
        ApkUpdateManager.cleanupCompletedIfIdle(this);
        TearSheetNativePlugin.captureIncomingShareIntent(this, getIntent());
        captureAlarmNotificationIntent(getIntent());
    }

    @Override
    public boolean onKeyUp(int keyCode, KeyEvent event) {
        if (keyCode == KeyEvent.KEYCODE_NAVIGATE_PREVIOUS && event != null && !event.isCanceled()) {
            getOnBackPressedDispatcher().onBackPressed();
            return true;
        }
        return super.onKeyUp(keyCode, event);
    }

    @Override
    public boolean onGenericMotionEvent(MotionEvent event) {
        if (event != null
            && event.getActionMasked() == MotionEvent.ACTION_BUTTON_PRESS
            && event.getActionButton() == MotionEvent.BUTTON_BACK) {
            getOnBackPressedDispatcher().onBackPressed();
            return true;
        }
        return super.onGenericMotionEvent(event);
    }

    private void lockWebViewZoom(WebView webView) {
        if (webView == null) return;
        android.webkit.WebSettings ws = webView.getSettings();
        if (ws != null) {
            ws.setSupportZoom(false);
            ws.setBuiltInZoomControls(false);
            ws.setDisplayZoomControls(false);
        }
    }

    @Override
    public void onResume() {
        super.onResume();
        if (hardwareBackCallback != null) {
            hardwareBackCallback.setEnabled(true);
        }
        if (getBridge() != null) {
            lockWebViewZoom(getBridge().getWebView());
        }
        ApkUpdateManager.onHostResume(this);
    }

    @Override
    public void onPause() {
        lastWindowFocusLostAt = System.currentTimeMillis();
        super.onPause();
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (!hasFocus) {
            lastWindowFocusLostAt = System.currentTimeMillis();
        }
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

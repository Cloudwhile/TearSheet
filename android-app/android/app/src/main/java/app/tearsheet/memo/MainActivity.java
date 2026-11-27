package app.tearsheet.memo;

import android.content.Intent;
import android.graphics.Color;
import android.os.Bundle;
import android.view.Window;

import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsControllerCompat;

import com.getcapacitor.BridgeActivity;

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

        TearSheetNativePlugin.captureIncomingShareIntent(this, getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        TearSheetNativePlugin.captureIncomingShareIntent(this, intent);
    }
}

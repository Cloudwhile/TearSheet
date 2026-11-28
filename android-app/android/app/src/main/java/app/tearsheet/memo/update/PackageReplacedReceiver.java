package app.tearsheet.memo.update;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/**
 * Automatically deletes cached update APK files immediately after Android completes
 * upgrading this package (`ACTION_MY_PACKAGE_REPLACED`).
 */
public class PackageReplacedReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null) return;
        if (Intent.ACTION_MY_PACKAGE_REPLACED.equals(intent.getAction())) {
            ApkUpdateManager.cleanupUpdateFiles(context);
        }
    }
}

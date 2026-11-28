package app.tearsheet.memo.alarm;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

import app.tearsheet.memo.plugins.TearSheetNativePlugin;

/**
 * Handles the "停止响铃" action button directly from the Android Notification shade,
 * silencing the chime immediately without requiring the user to unlock/enter the app.
 */
public class AlarmNotificationReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null) return;
        if (AlarmRingManager.ACTION_STOP_ALARM.equals(intent.getAction())) {
            String alarmKey = intent.getStringExtra(AlarmRingManager.EXTRA_ALARM_KEY);
            String sheetId = intent.getStringExtra(AlarmRingManager.EXTRA_SHEET_ID);
            AlarmRingManager.stopAlarm(context, true);
            TearSheetNativePlugin.onNativeAlarmEvent(
                "stop",
                alarmKey != null ? alarmKey : "",
                sheetId != null ? sheetId : ""
            );
        }
    }
}

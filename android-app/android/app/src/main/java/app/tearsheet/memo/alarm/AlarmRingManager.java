package app.tearsheet.memo.alarm;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.media.AudioAttributes;
import android.media.AudioFormat;
import android.media.AudioTrack;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.VibrationEffect;
import android.os.Vibrator;

import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;

import app.tearsheet.memo.MainActivity;
import app.tearsheet.memo.R;
import app.tearsheet.memo.plugins.TearSheetNativePlugin;

/**
 * Owns Android system-bar / heads-up alarm notifications AND synchronized brass desk-bell chimes
 * so the user always sees which TearSheet memo/task is ringing and can silence or open it directly
 * from the Android notification shade.
 */
public final class AlarmRingManager {

    public static final String CHANNEL_ID = "tearsheet_deadline_alarm_v1";
    public static final String ACTION_STOP_ALARM = "app.tearsheet.memo.ACTION_STOP_ALARM";
    public static final String ACTION_OPEN_ALARM_SHEET = "app.tearsheet.memo.ACTION_OPEN_ALARM_SHEET";
    public static final String EXTRA_ALARM_KEY = "alarmKey";
    public static final String EXTRA_SHEET_ID = "sheetId";

    private static final int ALARM_NOTIFICATION_ID = 42088;
    private static final long CHIME_REPEAT_MS = 2400L;

    private static final Handler mainHandler = new Handler(Looper.getMainLooper());
    private static Runnable repeatRunnable = null;
    private static Runnable timeoutRunnable = null;
    private static AudioTrack activeTrack = null;
    private static short[] cachedChimePcm = null;
    private static String currentAlarmKey = "";
    private static String currentSheetId = "";
    private static String currentBody = "";

    private AlarmRingManager() {}

    public static void ensureChannel(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = context.getSystemService(NotificationManager.class);
        if (nm == null) return;
        NotificationChannel existing = nm.getNotificationChannel(CHANNEL_ID);
        if (existing != null) return;

        NotificationChannel ch = new NotificationChannel(
            CHANNEL_ID,
            "到期闹铃提醒",
            NotificationManager.IMPORTANCE_HIGH
        );
        ch.setDescription("当活页便签或待办事项到达提醒时间时，在通知栏持续提示并提供一键停止响铃按钮");
        ch.enableVibration(true);
        // Disable channel's single-shot OS ding because AlarmRingManager drives the synchronized loop
        ch.setSound(null, null);
        ch.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        nm.createNotificationChannel(ch);
    }

    public static synchronized boolean startAlarm(
        Context context,
        String alarmKey,
        String sheetId,
        String title,
        String body,
        long timeoutMs,
        boolean appInForeground
    ) {
        Context appCtx = context.getApplicationContext();
        stopInternal(appCtx, false);
        ensureChannel(appCtx);

        boolean notificationsEnabled = NotificationManagerCompat.from(appCtx).areNotificationsEnabled();
        currentAlarmKey = alarmKey != null ? alarmKey : "";
        currentSheetId = sheetId != null ? sheetId : "";
        currentBody = body != null ? body : "您有一条便签待办即将截止";

        boolean posted = false;
        if (notificationsEnabled) {
            posted = postAlarmNotification(
                appCtx,
                title != null && !title.isEmpty() ? title : "落纸 · 到期闹铃响铃中",
                currentBody,
                currentAlarmKey,
                currentSheetId,
                true
            );
        }

        // Never play disembodied background sound if notifications are disabled and app is not visible
        if (!posted && !appInForeground) {
            return false;
        }

        playSingleChimeBurst(appCtx);

        repeatRunnable = new Runnable() {
            @Override
            public void run() {
                playSingleChimeBurst(appCtx);
                mainHandler.postDelayed(this, CHIME_REPEAT_MS);
            }
        };
        mainHandler.postDelayed(repeatRunnable, CHIME_REPEAT_MS);

        long safeTimeout = Math.max(5_000L, Math.min(180_000L, timeoutMs));
        timeoutRunnable = () -> {
            String keySnap = currentAlarmKey;
            String sheetSnap = currentSheetId;
            String bodySnap = currentBody;
            stopInternal(appCtx, false);
            if (NotificationManagerCompat.from(appCtx).areNotificationsEnabled()) {
                postAlarmNotification(
                    appCtx,
                    "落纸 · 到期提醒（响铃已自动停下）",
                    bodySnap,
                    keySnap,
                    sheetSnap,
                    false
                );
            }
            TearSheetNativePlugin.onNativeAlarmEvent("timeout", keySnap, sheetSnap);
        };
        mainHandler.postDelayed(timeoutRunnable, safeTimeout);
        return posted;
    }

    public static synchronized void stopAlarm(Context context, boolean cancelNotification) {
        stopInternal(context.getApplicationContext(), cancelNotification);
    }

    private static void stopInternal(Context appCtx, boolean cancelNotification) {
        if (repeatRunnable != null) {
            mainHandler.removeCallbacks(repeatRunnable);
            repeatRunnable = null;
        }
        if (timeoutRunnable != null) {
            mainHandler.removeCallbacks(timeoutRunnable);
            timeoutRunnable = null;
        }
        releaseActiveTrack();
        try {
            Vibrator vib = appCtx.getSystemService(Vibrator.class);
            if (vib != null) {
                vib.cancel();
            }
        } catch (Exception ignored) {}

        if (cancelNotification) {
            try {
                NotificationManagerCompat.from(appCtx).cancel(ALARM_NOTIFICATION_ID);
            } catch (Exception ignored) {}
        }
    }

    private static boolean postAlarmNotification(
        Context appCtx,
        String title,
        String body,
        String alarmKey,
        String sheetId,
        boolean ongoingRinging
    ) {
        try {
            Intent openIntent = new Intent(appCtx, MainActivity.class);
            openIntent.setAction(ACTION_OPEN_ALARM_SHEET);
            openIntent.putExtra(EXTRA_ALARM_KEY, alarmKey);
            openIntent.putExtra(EXTRA_SHEET_ID, sheetId);
            openIntent.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);

            PendingIntent openPi = PendingIntent.getActivity(
                appCtx,
                4201,
                openIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
            );

            Intent stopIntent = new Intent(appCtx, AlarmNotificationReceiver.class);
            stopIntent.setAction(ACTION_STOP_ALARM);
            stopIntent.putExtra(EXTRA_ALARM_KEY, alarmKey);
            stopIntent.putExtra(EXTRA_SHEET_ID, sheetId);

            PendingIntent stopPi = PendingIntent.getBroadcast(
                appCtx,
                4202,
                stopIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
            );

            Bitmap largeLogo = BitmapFactory.decodeResource(appCtx.getResources(), R.mipmap.ic_launcher);
            String expandedText = ongoingRinging
                ? body + "\n点击「停止响铃」可立即静音，或点击「查看便签」打开对应活页。"
                : body + "\n响铃满 1 分钟已自动静音，点击可打开对应活页便签。";

            NotificationCompat.Builder builder = new NotificationCompat.Builder(appCtx, CHANNEL_ID)
                .setSmallIcon(R.drawable.ic_stat_alarm)
                .setLargeIcon(largeLogo)
                .setColor(0xFFC2412D)
                .setContentTitle(title)
                .setContentText(body)
                .setSubText("落纸到期闹铃")
                .setStyle(new NotificationCompat.BigTextStyle().bigText(expandedText))
                .setCategory(ongoingRinging ? NotificationCompat.CATEGORY_ALARM : NotificationCompat.CATEGORY_REMINDER)
                .setPriority(ongoingRinging ? NotificationCompat.PRIORITY_HIGH : NotificationCompat.PRIORITY_DEFAULT)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .setOngoing(ongoingRinging)
                .setAutoCancel(!ongoingRinging)
                .setOnlyAlertOnce(!ongoingRinging)
                .setContentIntent(openPi);

            if (ongoingRinging) {
                builder.addAction(0, "停止响铃", stopPi);
                builder.addAction(0, "查看便签", openPi);
            }

            NotificationManagerCompat.from(appCtx).notify(ALARM_NOTIFICATION_ID, builder.build());
            return true;
        } catch (SecurityException se) {
            return false;
        } catch (Exception e) {
            return false;
        }
    }

    private static void playSingleChimeBurst(Context appCtx) {
        releaseActiveTrack();
        try {
            short[] pcm = getOrBuildChimePcm();
            int sampleRate = 24000;
            AudioAttributes attrs = new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_ALARM)
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                .build();
            AudioFormat format = new AudioFormat.Builder()
                .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                .setSampleRate(sampleRate)
                .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                .build();

            AudioTrack track = new AudioTrack(
                attrs,
                format,
                pcm.length * 2,
                AudioTrack.MODE_STATIC,
                AudioManagerSessionHolder.SESSION_ID
            );
            track.write(pcm, 0, pcm.length);
            track.play();
            activeTrack = track;
        } catch (Exception ignored) {}

        try {
            Vibrator vib = appCtx.getSystemService(Vibrator.class);
            if (vib != null && vib.hasVibrator()) {
                long[] pattern = new long[] { 0, 200, 110, 200, 110, 280 };
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    vib.vibrate(VibrationEffect.createWaveform(pattern, -1));
                } else {
                    vib.vibrate(pattern, -1);
                }
            }
        } catch (Exception ignored) {}
    }

    private static void releaseActiveTrack() {
        if (activeTrack != null) {
            try {
                activeTrack.pause();
                activeTrack.flush();
                activeTrack.release();
            } catch (Exception ignored) {}
            activeTrack = null;
        }
    }

    private static short[] getOrBuildChimePcm() {
        if (cachedChimePcm != null) return cachedChimePcm;
        final int sr = 24000;
        final double totalSec = 1.75;
        final int totalSamples = (int) (sr * totalSec);
        short[] buf = new short[totalSamples];
        double[] notes = new double[] { 1046.5, 1318.5, 1567.98, 1318.5, 1567.98 };

        for (int n = 0; n < notes.length; n++) {
            double startSec = n * 0.22;
            int startIdx = (int) (startSec * sr);
            int durSamples = (int) (0.82 * sr);
            double freq = notes[n];
            for (int i = 0; i < durSamples && (startIdx + i) < totalSamples; i++) {
                double t = (double) i / sr;
                double env1 = t < 0.012 ? (t / 0.012) : Math.exp(-t * 5.2);
                double env2 = t < 0.010 ? (t / 0.010) : Math.exp(-t * 11.5);
                double sample =
                    0.26 * env1 * Math.sin(2.0 * Math.PI * freq * t) +
                    0.08 * env2 * Math.sin(2.0 * Math.PI * freq * 2.756 * t);
                int mixed = buf[startIdx + i] + (int) (sample * 32767.0);
                if (mixed > 32767) mixed = 32767;
                if (mixed < -32768) mixed = -32768;
                buf[startIdx + i] = (short) mixed;
            }
        }
        cachedChimePcm = buf;
        return buf;
    }

    private static final class AudioManagerSessionHolder {
        static final int SESSION_ID = android.media.AudioManager.AUDIO_SESSION_ID_GENERATE;
    }
}

package com.seouldashboard.tablet;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.HashSet;
import java.util.Set;

/** Posts ISS / aurora notifications at their due time, also when the dashboard isn't open. */
public class AlertReceiver extends BroadcastReceiver {
    private static final String CHANNEL = "sky";
    private static final String PREFS = "alerts";

    @Override
    public void onReceive(Context ctx, Intent intent) {
        String key = intent.getStringExtra("key");
        SharedPreferences prefs = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        Set<String> shown = new HashSet<String>(prefs.getStringSet("shown", new HashSet<String>()));
        if (key == null || !shown.add(key)) return;
        if (shown.size() > 200) { // old keys never come back
            shown.clear();
            shown.add(key);
        }
        prefs.edit().putStringSet("shown", shown).apply();

        NotificationManager nm = ctx.getSystemService(NotificationManager.class);
        nm.createNotificationChannel(
                new NotificationChannel(CHANNEL, "천문 알림 · Sky alerts", NotificationManager.IMPORTANCE_DEFAULT));
        PendingIntent open = PendingIntent.getActivity(
                ctx, 0, new Intent(ctx, MainActivity.class), PendingIntent.FLAG_IMMUTABLE);
        String body = intent.getStringExtra("body");
        nm.notify(key.hashCode(), new Notification.Builder(ctx, CHANNEL)
                .setSmallIcon(R.drawable.ic_alert)
                .setContentTitle(intent.getStringExtra("title"))
                .setContentText(body)
                .setStyle(new Notification.BigTextStyle().bigText(body))
                .setContentIntent(open)
                .setAutoCancel(true)
                .build());
    }

    /** Replace every pending alert with this list: [{key, at (epoch ms), title, body}]. */
    static synchronized void schedule(Context ctx, String json) throws JSONException {
        JSONArray list = new JSONArray(json);
        AlarmManager am = ctx.getSystemService(AlarmManager.class);
        SharedPreferences prefs = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);

        for (String key : prefs.getStringSet("pending", new HashSet<String>())) {
            PendingIntent old = PendingIntent.getBroadcast(
                    ctx, 0, intentFor(ctx, key), PendingIntent.FLAG_NO_CREATE | PendingIntent.FLAG_IMMUTABLE);
            if (old != null) am.cancel(old);
        }
        Set<String> pending = new HashSet<String>();
        for (int i = 0; i < list.length(); i++) {
            JSONObject a = list.getJSONObject(i);
            String key = a.getString("key");
            Intent it = intentFor(ctx, key).putExtra("title", a.getString("title")).putExtra("body", a.getString("body"));
            am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, a.getLong("at"), PendingIntent.getBroadcast(
                    ctx, 0, it, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));
            pending.add(key);
        }
        prefs.edit().putStringSet("pending", pending).apply();
    }

    private static Intent intentFor(Context ctx, String key) {
        // The data URI makes each alert a distinct PendingIntent.
        return new Intent(ctx, AlertReceiver.class).setData(Uri.fromParts("alert", key, null)).putExtra("key", key);
    }
}

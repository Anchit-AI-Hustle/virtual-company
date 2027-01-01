package com.anchittandon.venturehq;

import android.Manifest;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.webkit.WebView;
import androidx.activity.ComponentActivity;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;
import androidx.webkit.JavaScriptReplyProxy;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import java.util.Collections;
import org.json.JSONException;
import org.json.JSONObject;
import org.unifiedpush.android.connector.UnifiedPush;

/** Alerts for new approvals. HQ's page (hq/public/alerts.js) asks through "HQAlerts", which only HQ itself can see. */
class Alerts {
    private static final String CHANNEL = "approvals", ONE = "default", PAGE = "page";
    private static final Handler MAIN = new Handler(Looper.getMainLooper());
    private static Alerts open; // the screen now waiting for an address, if there is one

    private final ComponentActivity activity;
    private final ActivityResultLauncher<String> permission;
    private JavaScriptReplyProxy reply;
    private String key;

    Alerts(ComponentActivity activity) {
        this.activity = activity;
        permission = activity.registerForActivityResult(new ActivityResultContracts.RequestPermission(), yes -> { if (yes) register(); else answer("blocked"); });
    }

    void attach(WebView web, String home) {
        NotificationChannel channel = new NotificationChannel(CHANNEL, "New approvals", NotificationManager.IMPORTANCE_HIGH);
        activity.getSystemService(NotificationManager.class).createNotificationChannel(channel);
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) return;
        android.net.Uri hq = android.net.Uri.parse(home);
        WebViewCompat.addWebMessageListener(web, "HQAlerts", Collections.singleton(hq.getScheme() + "://" + hq.getAuthority()), (view, message, origin, mainFrame, proxy) -> {
            if (!mainFrame) return;
            reply = proxy;
            try {
                JSONObject ask = new JSONObject(message.getData());
                key = ask.optString("key");
                switch (ask.optString("do")) {
                    case "on": turnOn(); break;
                    case "off":
                        UnifiedPush.unregister(activity, ONE);
                        prefs(activity).edit().clear().apply();
                        answer("off");
                        break;
                    default: state();
                }
            } catch (JSONException e) { answer("failed"); }
        });
    }

    private void turnOn() {
        if (!UnifiedPush.getDistributors(activity).contains(activity.getPackageName())) { answer("none"); return; }
        if (Build.VERSION.SDK_INT >= 33 && ContextCompat.checkSelfPermission(activity, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) permission.launch(Manifest.permission.POST_NOTIFICATIONS);
        else if (!allowed()) answer("blocked");
        else register();
    }

    private void state() {
        if (!UnifiedPush.getDistributors(activity).contains(activity.getPackageName())) { answer("none"); return; }
        String saved = prefs(activity).getString("sub", null);
        if (saved == null) { answer("off"); return; }
        if (!allowed()) { answer("blocked"); return; }
        if (!key.equals(prefs(activity).getString("key", null))) { answer("off"); return; }
        send(saved);
        // Google can change a phone's address. Asking again keeps it fresh; HQ gets a new one on the next visit.
        UnifiedPush.register(activity, ONE, null, key);
    }

    private boolean allowed() { return NotificationManagerCompat.from(activity).areNotificationsEnabled(); }

    private void register() {
        open = this;
        prefs(activity).edit().putString("key", key).apply();
        UnifiedPush.saveDistributor(activity, activity.getPackageName());
        UnifiedPush.register(activity, ONE, null, key);
    }

    private void answer(String is) { raw("{\"is\":\"" + is + "\"}"); }
    private void send(String sub) { raw("{\"sub\":" + sub + "}"); }
    private void raw(String text) { if (reply != null) reply.postMessage(text); }

    static SharedPreferences prefs(Context c) { return c.getSharedPreferences("alerts", Context.MODE_PRIVATE); }

    /** The phone's address for alerts, or null when it could not get one. Called by AlertService. */
    static void address(Context c, String sub) {
        if (sub != null) prefs(c).edit().putString("sub", sub).apply();
        MAIN.post(() -> {
            Alerts waiting = open;
            open = null;
            if (waiting == null) return;
            if (sub != null) waiting.send(sub); else waiting.answer("failed");
        });
    }

    static void show(Context c, String message) {
        String title = "Something new to approve", body = "Tap to review.", url = "";
        try {
            JSONObject m = new JSONObject(message);
            title = m.optString("title", title); body = m.optString("body", body); url = m.optString("url");
        } catch (JSONException e) { /* shown in general words */ }
        Intent tap = new Intent(c, MainActivity.class).putExtra(PAGE, url.equals("/#decisions") ? 2 : 1).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        try {
            NotificationManagerCompat.from(c).notify(1, new NotificationCompat.Builder(c, CHANNEL).setSmallIcon(R.drawable.ic_alert).setColor(0xFF14213D).setContentTitle(title).setContentText(body)
                .setPriority(NotificationCompat.PRIORITY_HIGH).setAutoCancel(true).setContentIntent(PendingIntent.getActivity(c, 0, tap, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE)).build());
        } catch (SecurityException e) { /* notifications were switched off in the phone's settings */ }
    }

    /** Which HQ page a tapped alert opens. Only these two, whatever another app may send. */
    static String pageOf(Intent intent) {
        int page = intent.getIntExtra(PAGE, 0);
        return page == 1 ? "/business#approvals" : page == 2 ? "/#decisions" : null;
    }
}

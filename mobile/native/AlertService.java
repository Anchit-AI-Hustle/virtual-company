package com.anchittandon.venturehq;

import java.nio.charset.StandardCharsets;
import org.json.JSONException;
import org.json.JSONObject;
import org.unifiedpush.android.connector.FailedReason;
import org.unifiedpush.android.connector.PushService;
import org.unifiedpush.android.connector.data.PushEndpoint;
import org.unifiedpush.android.connector.data.PushMessage;

/** Receives alerts, also while the app is closed. */
public class AlertService extends PushService {
    @Override
    public void onNewEndpoint(PushEndpoint e, String instance) {
        if (e.getPubKeySet() == null) { Alerts.address(this, null); return; }
        try {
            Alerts.address(this, new JSONObject().put("endpoint", e.getUrl()).put("p256dh", e.getPubKeySet().getPubKey()).put("auth", e.getPubKeySet().getAuth()).toString());
        } catch (JSONException x) { Alerts.address(this, null); }
    }

    @Override
    public void onMessage(PushMessage message, String instance) {
        if (message.getDecrypted()) Alerts.show(this, new String(message.getContent(), StandardCharsets.UTF_8));
    }

    @Override
    public void onRegistrationFailed(FailedReason reason, String instance) { Alerts.address(this, null); }

    @Override
    public void onUnregistered(String instance) { Alerts.prefs(this).edit().clear().apply(); }
}

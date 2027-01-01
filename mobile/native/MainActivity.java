package com.anchittandon.venturehq;

import android.content.ContentValues;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.provider.MediaStore;
import android.view.View;
import android.webkit.CookieManager;
import android.webkit.URLUtil;
import android.webkit.WebView;
import android.widget.Toast;
import androidx.activity.OnBackPressedCallback;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import com.getcapacitor.BridgeActivity;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;

public class MainActivity extends BridgeActivity {
    private Alerts alerts;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        alerts = new Alerts(this); // asks Android for its permission slot, which must happen first
        super.onCreate(savedInstanceState);
        if (getBridge() == null) return; // the phone has no usable WebView; Capacitor shows its own notice
        WebView web = getBridge().getWebView();

        // Keep the page clear of the status bar, the camera cut-out, the navigation bar and the keyboard.
        View content = findViewById(android.R.id.content);
        content.setBackgroundColor(Color.parseColor("#14213D"));
        ViewCompat.setOnApplyWindowInsetsListener(content, (v, insets) -> {
            Insets i = insets.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout() | WindowInsetsCompat.Type.ime());
            v.setPadding(i.left, i.top, i.right, i.bottom);
            return WindowInsetsCompat.CONSUMED;
        });

        // Back goes to the previous screen, and from the first screen leaves the app running.
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (web.canGoBack()) web.goBack();
                else moveTaskToBack(true);
            }
        });

        alerts.attach(web, getBridge().getServerUrl());
        if (savedInstanceState == null) openFrom(getIntent());

        // Exports are private, so the download carries the sign-in. Only HQ itself ever gets it.
        String home = Uri.parse(getBridge().getServerUrl()).getAuthority();
        web.setDownloadListener((url, agent, disposition, type, length) -> {
            Uri uri = Uri.parse(url);
            if (!"https".equals(uri.getScheme()) || !home.equals(uri.getAuthority())) return;
            String name = URLUtil.guessFileName(url, disposition, type);
            String cookie = CookieManager.getInstance().getCookie(url);
            Toast.makeText(this, "Downloading " + name, Toast.LENGTH_SHORT).show();
            new Thread(() -> {
                String result = save(url, name, type, cookie) ? name + " is in your Downloads" : "The file did not download. Try again.";
                runOnUiThread(() -> Toast.makeText(this, result, Toast.LENGTH_LONG).show());
            }).start();
        });
    }

    // A tapped alert opens the list it is about.
    private void openFrom(Intent intent) {
        String page = intent == null ? null : Alerts.pageOf(intent);
        if (page != null) getBridge().getWebView().loadUrl(Uri.parse(getBridge().getServerUrl()).buildUpon().path("").build() + page);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        if (getBridge() != null) openFrom(intent);
    }

    private boolean save(String url, String name, String type, String cookie) {
        ContentValues row = new ContentValues();
        row.put(MediaStore.Downloads.DISPLAY_NAME, name);
        row.put(MediaStore.Downloads.MIME_TYPE, type);
        row.put(MediaStore.Downloads.IS_PENDING, 1); // hidden until it is complete
        Uri file = null;
        try {
            HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
            c.setInstanceFollowRedirects(false);
            c.setConnectTimeout(20000);
            c.setReadTimeout(60000);
            if (cookie != null) c.setRequestProperty("Cookie", cookie);
            if (c.getResponseCode() != 200) return false;
            file = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, row);
            try (InputStream in = c.getInputStream(); OutputStream out = getContentResolver().openOutputStream(file)) {
                byte[] part = new byte[16384];
                for (int n; (n = in.read(part)) > 0; ) out.write(part, 0, n);
            }
            row.clear();
            row.put(MediaStore.Downloads.IS_PENDING, 0);
            getContentResolver().update(file, row, null, null);
            return true;
        } catch (Exception e) {
            if (file != null) getContentResolver().delete(file, null, null);
            return false;
        }
    }

    // Android writes cookies to disk now and then. Writing them here keeps the owner signed in
    // even when the phone closes the app a moment after signing in.
    @Override
    public void onPause() {
        super.onPause();
        CookieManager.getInstance().flush();
    }
}

package app.pocketmocap;

import android.Manifest;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Bundle;
import android.util.Base64;
import android.util.Log;
import android.os.Build;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.ConsoleMessage;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.Arrays;
import java.util.HashMap;
import java.util.Map;

/**
 * PocketMocap is a web app (assets/web) running in a WebView. This activity:
 *  - serves assets/web on a secure https origin, so the camera, IndexedDB and WebAssembly work;
 *  - grants camera access (asking for the Android permission first) and opens the video picker;
 *  - exposes AndroidBridge to save exported files ("Save to…") or share them to other apps;
 *  - sends the back button to the web app's navigation.
 * Everything (pose detection included) runs on the device; the app makes no network requests.
 */
public class MainActivity extends Activity {
    private static final String TAG = "PocketMocap";
    static final String ORIGIN = "https://appassets.androidplatform.net";
    private static final int REQ_CAMERA = 1, REQ_PICK_VIDEO = 2, REQ_SAVE = 3;

    private static final Map<String, String> TYPES = new HashMap<String, String>();
    static {
        TYPES.put("html", "text/html");
        TYPES.put("js", "text/javascript");
        TYPES.put("mjs", "text/javascript");
        TYPES.put("css", "text/css");
        TYPES.put("json", "application/json");
        TYPES.put("wasm", "application/wasm");
        TYPES.put("task", "application/octet-stream");
        TYPES.put("png", "image/png");
        TYPES.put("svg", "image/svg+xml");
        TYPES.put("jpg", "image/jpeg");
    }

    private WebView web;
    private PermissionRequest pendingCamera;
    private ValueCallback<Uri[]> pendingPicker;

    // Files being sent across the bridge: id → temp file (+ its open stream while chunks arrive).
    private final Map<Integer, File> bridgeFiles = new HashMap<Integer, File>();
    private final Map<Integer, OutputStream> bridgeStreams = new HashMap<Integer, OutputStream>();
    private int nextId = 1;
    private int savingId = -1;

    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        clearShareDir();

        if ((getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0) WebView.setWebContentsDebuggingEnabled(true);
        web = new WebView(this);
        web.setBackgroundColor(0xFF14171F);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(true);
        s.setCacheMode(WebSettings.LOAD_NO_CACHE);

        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest req) {
                return serveAsset(req.getUrl());
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                if (url.startsWith(ORIGIN)) return false;
                Uri u = Uri.parse(url);
                try { startActivity(new Intent(Intent.ACTION_VIEW, u)); } catch (ActivityNotFoundException ignored) { }
                return true;
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onPermissionRequest(final PermissionRequest request) {
                runOnUiThread(new Runnable() { public void run() { handlePermission(request); } });
            }

            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (pendingPicker != null) pendingPicker.onReceiveValue(null);
                pendingPicker = callback;
                Intent i = new Intent(Intent.ACTION_GET_CONTENT);
                i.addCategory(Intent.CATEGORY_OPENABLE);
                i.setType("video/*");
                try {
                    startActivityForResult(Intent.createChooser(i, "Choose a video"), REQ_PICK_VIDEO);
                } catch (ActivityNotFoundException e) {
                    pendingPicker = null;
                    return false;
                }
                return true;
            }

            @Override
            public boolean onConsoleMessage(ConsoleMessage m) {
                Log.i(TAG, m.message() + " (" + m.sourceId() + ":" + m.lineNumber() + ")");
                return true;
            }
        });
        web.addJavascriptInterface(new Bridge(), "AndroidBridge");
        setContentView(web);
        web.loadUrl(ORIGIN + "/index.html");
    }

    // ---- assets/web served on the https origin ----

    private WebResourceResponse serveAsset(Uri url) {
        if (!url.toString().startsWith(ORIGIN + "/")) return null;
        String path = url.getPath();
        if (path == null || path.equals("/") || path.isEmpty()) path = "/index.html";
        if (path.contains("..")) return notFound();
        String ext = path.substring(path.lastIndexOf('.') + 1).toLowerCase();
        String type = TYPES.containsKey(ext) ? TYPES.get(ext) : "application/octet-stream";
        try {
            InputStream in = getAssets().open("web" + path);
            WebResourceResponse r = new WebResourceResponse(type, type.startsWith("text/") ? "utf-8" : null, in);
            Map<String, String> h = new HashMap<String, String>();
            h.put("Cache-Control", "no-cache");
            h.put("Access-Control-Allow-Origin", ORIGIN);
            r.setResponseHeaders(h);
            return r;
        } catch (IOException e) {
            return notFound();
        }
    }

    private static WebResourceResponse notFound() {
        return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found", null, null);
    }

    // ---- camera permission ----

    private void handlePermission(PermissionRequest request) {
        boolean wantsCamera = Arrays.asList(request.getResources()).contains(PermissionRequest.RESOURCE_VIDEO_CAPTURE);
        if (!wantsCamera) { request.deny(); return; }
        if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
            request.grant(new String[] { PermissionRequest.RESOURCE_VIDEO_CAPTURE });
        } else {
            if (pendingCamera != null) pendingCamera.deny();
            pendingCamera = request;
            requestPermissions(new String[] { Manifest.permission.CAMERA }, REQ_CAMERA);
        }
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] perms, int[] results) {
        if (code != REQ_CAMERA || pendingCamera == null) return;
        if (results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED) {
            pendingCamera.grant(new String[] { PermissionRequest.RESOURCE_VIDEO_CAPTURE });
        } else {
            pendingCamera.deny();
        }
        pendingCamera = null;
    }

    // ---- results from the video picker and the "Save to…" picker ----

    @Override
    protected void onActivityResult(int code, int result, Intent data) {
        if (code == REQ_PICK_VIDEO) {
            if (pendingPicker != null) {
                Uri u = (result == RESULT_OK && data != null) ? data.getData() : null;
                pendingPicker.onReceiveValue(u != null ? new Uri[] { u } : null);
                pendingPicker = null;
            }
        } else if (code == REQ_SAVE) {
            final int id = savingId;
            savingId = -1;
            final File src;
            synchronized (bridgeFiles) { src = bridgeFiles.remove(id); }
            if (result != RESULT_OK || data == null || data.getData() == null || src == null) {
                if (src != null) src.delete();
                done(id, false, "Cancelled");
                return;
            }
            final Uri dest = data.getData();
            new Thread(new Runnable() {
                public void run() {
                    try {
                        copy(src, dest);
                        done(id, true, "saved");
                    } catch (IOException e) {
                        done(id, false, e.getMessage());
                    } finally {
                        src.delete();
                    }
                }
            }).start();
        }
    }

    private void copy(File src, Uri dest) throws IOException {
        InputStream in = new FileInputStream(src);
        OutputStream out = getContentResolver().openOutputStream(dest, "w");
        if (out == null) { in.close(); throw new IOException("Couldn't open the destination"); }
        try {
            byte[] buf = new byte[1 << 16];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
        } finally {
            in.close();
            out.close();
        }
    }

    /** Tell the page a save/share finished. */
    private void done(final int id, final boolean ok, final String message) {
        runOnUiThread(new Runnable() {
            public void run() {
                String js = "window.__pmBridgeDone && window.__pmBridgeDone(" + id + "," + ok + "," + JSONObject.quote(message == null ? "" : message) + ")";
                web.evaluateJavascript(js, null);
            }
        });
    }

    private void clearShareDir() {
        File[] old = ShareProvider.dir(this).listFiles();
        if (old != null) for (File f : old) f.delete();
    }

    private static String safeFileName(String name) {
        String n = name == null ? "" : name.replaceAll("[^A-Za-z0-9._ -]", "_").trim();
        while (n.startsWith(".")) n = n.substring(1);
        return n.isEmpty() ? "export" : n;
    }

    /** window.AndroidBridge: begin(name, mime) → id, append(id, base64 chunk), finish(id, "save"|"share"). */
    class Bridge {
        private final Map<Integer, String[]> meta = new HashMap<Integer, String[]>();

        /** The web app's light/dark theme: colour the status and navigation bars to match. */
        @JavascriptInterface
        public void setTheme(final boolean light) {
            runOnUiThread(new Runnable() {
                @Override public void run() {
                    Window w = getWindow();
                    int color = light ? 0xFFF5F5F5 : 0xFF0A0A0A;
                    w.setStatusBarColor(color);
                    w.setNavigationBarColor(color);
                    View d = w.getDecorView();
                    int flags = d.getSystemUiVisibility();
                    // 0x10 = SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR (API 26; this shell compiles against API 23).
                    int lightBars = View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | (Build.VERSION.SDK_INT >= 26 ? 0x10 : 0);
                    d.setSystemUiVisibility(light ? (flags | lightBars) : (flags & ~lightBars));
                    web.setBackgroundColor(color);
                }
            });
        }

        @JavascriptInterface
        public int begin(String name, String mime) {
            synchronized (bridgeFiles) {
                int id = nextId++;
                String fileName = safeFileName(name);
                File dir = new File(ShareProvider.dir(MainActivity.this), "");
                File f = new File(dir, fileName);
                try {
                    bridgeStreams.put(id, new FileOutputStream(f));
                    bridgeFiles.put(id, f);
                    meta.put(id, new String[] { fileName, mime == null ? "application/octet-stream" : mime });
                } catch (IOException e) {
                    Log.e(TAG, "begin", e);
                    return -1;
                }
                return id;
            }
        }

        @JavascriptInterface
        public void append(int id, String base64) {
            OutputStream out;
            synchronized (bridgeFiles) { out = bridgeStreams.get(id); }
            if (out == null) return;
            try {
                out.write(Base64.decode(base64, Base64.DEFAULT));
            } catch (IOException e) {
                Log.e(TAG, "append", e);
            }
        }

        @JavascriptInterface
        public void finish(final int id, final String action) {
            final File f;
            final String[] m;
            synchronized (bridgeFiles) {
                OutputStream out = bridgeStreams.remove(id);
                try { if (out != null) out.close(); } catch (IOException ignored) { }
                f = bridgeFiles.get(id);
                m = meta.remove(id);
            }
            if (f == null || m == null) { done(id, false, "Export failed"); return; }
            runOnUiThread(new Runnable() {
                public void run() {
                    if ("share".equals(action)) share(id, f, m[1]);
                    else save(id, m[0], m[1]);
                }
            });
        }
    }

    private void save(int id, String name, String mime) {
        Intent i = new Intent(Intent.ACTION_CREATE_DOCUMENT);
        i.addCategory(Intent.CATEGORY_OPENABLE);
        i.setType(mime);
        i.putExtra(Intent.EXTRA_TITLE, name);
        savingId = id;
        try {
            startActivityForResult(i, REQ_SAVE);
        } catch (ActivityNotFoundException e) {
            savingId = -1;
            done(id, false, "No app to save files with");
        }
    }

    private void share(int id, File f, String mime) {
        synchronized (bridgeFiles) { bridgeFiles.remove(id); } // stays in the share folder until next launch
        Uri uri = ShareProvider.uriFor(f);
        Intent i = new Intent(Intent.ACTION_SEND);
        i.setType(mime);
        i.putExtra(Intent.EXTRA_STREAM, uri);
        i.putExtra(Intent.EXTRA_TITLE, f.getName());
        i.setClipData(ClipData.newRawUri(f.getName(), uri));
        i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        try {
            startActivity(Intent.createChooser(i, "Share " + f.getName()));
            done(id, true, "shared");
        } catch (ActivityNotFoundException e) {
            done(id, false, "No app to share with");
        }
    }

    // ---- lifecycle and back button ----

    @Override
    public void onBackPressed() {
        web.evaluateJavascript("!!(window.pocketmocap && window.pocketmocap.onBack())", new ValueCallback<String>() {
            public void onReceiveValue(String handled) {
                if (!"true".equals(handled)) MainActivity.super.onBackPressed();
            }
        });
    }

    @Override
    protected void onPause() {
        super.onPause();
        web.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        web.onResume();
    }

    @Override
    protected void onDestroy() {
        web.destroy();
        super.onDestroy();
    }
}

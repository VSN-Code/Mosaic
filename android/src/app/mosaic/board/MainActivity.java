package app.mosaic.board;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.graphics.Color;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.util.Base64;
import android.util.Log;
import android.view.View;
import android.view.WindowInsets;
import android.webkit.ConsoleMessage;
import android.webkit.JavascriptInterface;
import android.webkit.JsResult;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;

/**
 * Mosaic on Android: one screen showing the same window as the PC version (from the app's own files),
 * with boards saved as files in the app's private storage. The app has no internet permission:
 * every request the page makes is answered here, and anything else is refused.
 */
public class MainActivity extends Activity {
    private static final String TAG = "Mosaic";
    private static final String HOST = "appassets.androidplatform.net";
    private static final int PICK = 1;
    private static final int SAVE = 2;
    /** Relative storage path: plain names, no "..", forward slashes (the page checks the same). */
    private static final Pattern SAFE_PATH = Pattern.compile("^[A-Za-z0-9_-][A-Za-z0-9._-]{0,120}(/[A-Za-z0-9_-][A-Za-z0-9._-]{0,120}){0,6}$");
    private static final Pattern ASSET = Pattern.compile("^[a-f0-9]{32}\\.(png|jpe?g|gif|webp|avif|bmp|svg|ico)$");
    private static final Pattern REQUEST_ID = Pattern.compile("^[a-z0-9]{1,20}$");
    private static final Map<String, String> MIME = new HashMap<>();

    static {
        MIME.put("html", "text/html");
        MIME.put("js", "text/javascript");
        MIME.put("mjs", "text/javascript");
        MIME.put("css", "text/css");
        MIME.put("json", "application/json");
        MIME.put("svg", "image/svg+xml");
        MIME.put("png", "image/png");
        MIME.put("jpg", "image/jpeg");
        MIME.put("jpeg", "image/jpeg");
        MIME.put("gif", "image/gif");
        MIME.put("webp", "image/webp");
        MIME.put("avif", "image/avif");
        MIME.put("bmp", "image/bmp");
        MIME.put("ico", "image/x-icon");
        MIME.put("woff", "font/woff");
        MIME.put("woff2", "font/woff2");
        MIME.put("ttf", "font/ttf");
    }

    private WebView web;
    private File root;
    private ValueCallback<Uri[]> pickCallback;
    private String saveId;
    private byte[] saveBytes;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        root = new File(getFilesDir(), "mosaic");
        //noinspection ResultOfMethodCallIgnored
        root.mkdirs();

        FrameLayout frame = new FrameLayout(this);
        frame.setBackgroundColor(Color.rgb(27, 28, 33));
        web = new WebView(this);
        web.setBackgroundColor(Color.rgb(27, 28, 33));
        frame.addView(web, new FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        setContentView(frame);
        if (Build.VERSION.SDK_INT >= 30) {
            // Android 15 draws apps edge to edge: keep Mosaic clear of the status bar, navigation bar and keyboard
            frame.setOnApplyWindowInsetsListener((View v, WindowInsets insets) -> {
                Insets i = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.ime() | WindowInsets.Type.displayCutout());
                v.setPadding(i.left, i.top, i.right, i.bottom);
                return WindowInsets.CONSUMED;
            });
        }

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setSupportMultipleWindows(false);
        s.setGeolocationEnabled(false);
        s.setTextZoom(100);
        s.setSupportZoom(false);
        s.setMediaPlaybackRequiresUserGesture(true);
        if (Build.VERSION.SDK_INT >= 26) s.setSafeBrowsingEnabled(false); // nothing is loaded from the internet
        if ((getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0) WebView.setWebContentsDebuggingEnabled(true);

        web.addJavascriptInterface(new Bridge(), "MosaicAndroid");
        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest req) {
                return serve(req.getUrl());
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                Uri u = req.getUrl();
                if (HOST.equals(u.getHost())) return false;
                openOutside(u);
                return true;
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> cb, FileChooserParams params) {
                if (pickCallback != null) pickCallback.onReceiveValue(null);
                pickCallback = cb;
                boolean images = false;
                for (String t : params.getAcceptTypes()) if (t != null && t.startsWith("image/")) images = true;
                Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                i.addCategory(Intent.CATEGORY_OPENABLE);
                i.setType(images ? "image/*" : "*/*");
                if (params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE) i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                try {
                    startActivityForResult(i, PICK);
                } catch (ActivityNotFoundException e) {
                    pickCallback = null;
                    return false;
                }
                return true;
            }

            @Override
            public boolean onJsConfirm(WebView view, String url, String message, JsResult result) {
                new AlertDialog.Builder(MainActivity.this)
                        .setMessage(message)
                        .setPositiveButton(android.R.string.ok, (d, w) -> result.confirm())
                        .setNegativeButton(android.R.string.cancel, (d, w) -> result.cancel())
                        .setOnCancelListener(d -> result.cancel())
                        .show();
                return true;
            }

            @Override
            public boolean onJsAlert(WebView view, String url, String message, JsResult result) {
                new AlertDialog.Builder(MainActivity.this)
                        .setMessage(message)
                        .setPositiveButton(android.R.string.ok, (d, w) -> result.confirm())
                        .setOnCancelListener(d -> result.confirm())
                        .show();
                return true;
            }

            @Override
            public boolean onConsoleMessage(ConsoleMessage m) {
                Log.i(TAG, m.message());
                return true;
            }
        });
        web.loadUrl("https://" + HOST + "/index.html");
    }

    /** The page's own files come from the app; pictures from the boards' storage; nothing from anywhere else. */
    private WebResourceResponse serve(Uri u) {
        if (!HOST.equals(u.getHost()) || !"https".equals(u.getScheme())) return status(403);
        String path = u.getPath() == null ? "/" : u.getPath();
        try {
            if (path.startsWith("/ws/assets/")) {
                String name = path.substring("/ws/assets/".length());
                if (!ASSET.matcher(name).matches()) return status(404);
                File f = new File(new File(root, "assets"), name);
                if (!f.isFile()) return status(404);
                WebResourceResponse r = new WebResourceResponse(mime(name), null, new FileInputStream(f));
                Map<String, String> h = new HashMap<>();
                h.put("Cache-Control", "max-age=31536000, immutable"); // names come from the picture's content
                r.setResponseHeaders(h);
                return r;
            }
            // the page is one flat folder of files inside the app
            String p = path.equals("/") ? "index.html" : path.substring(1);
            if (p.isEmpty() || p.contains("/") || p.contains("\\") || p.startsWith(".")) return status(404);
            InputStream in = getAssets().open(p);
            return new WebResourceResponse(mime(p), p.endsWith(".html") || p.endsWith(".js") || p.endsWith(".css") ? "utf-8" : null, in);
        } catch (IOException e) {
            return status(404);
        }
    }

    private static WebResourceResponse status(int code) {
        return new WebResourceResponse("text/plain", "utf-8", code, code == 403 ? "Forbidden" : "Not Found", new HashMap<>(),
                new ByteArrayInputStream(new byte[0]));
    }

    private static String mime(String name) {
        int dot = name.lastIndexOf('.');
        String m = dot < 0 ? null : MIME.get(name.substring(dot + 1).toLowerCase());
        return m == null ? "application/octet-stream" : m;
    }

    /** Web links on cards open in the phone's browser. */
    private void openOutside(Uri u) {
        String scheme = u.getScheme();
        if (!"https".equals(scheme) && !"http".equals(scheme) && !"mailto".equals(scheme)) return;
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, u));
        } catch (ActivityNotFoundException ignored) {
            // no browser
        }
    }

    // ---------- files in the app's private storage ----------

    private File file(String rel) throws IOException {
        if (rel == null || !SAFE_PATH.matcher(rel).matches()) throw new IOException("bad path");
        for (String part : rel.split("/")) if (part.equals(".") || part.equals("..")) throw new IOException("bad path");
        File f = new File(root, rel);
        if (!f.getCanonicalPath().startsWith(root.getCanonicalPath() + File.separator)) throw new IOException("outside");
        return f;
    }

    private static byte[] readAll(File f) throws IOException {
        try (FileInputStream in = new FileInputStream(f)) {
            byte[] out = new byte[(int) f.length()];
            int off = 0;
            while (off < out.length) {
                int n = in.read(out, off, out.length - off);
                if (n < 0) break;
                off += n;
            }
            return out;
        }
    }

    /**
     * Crash-safe write: a temp file next to the target is written and flushed to disk, the previous version
     * is kept as .bak (except pictures, which never change), then the temp file replaces the target in one step.
     */
    private void writeAtomic(File f, byte[] data, boolean keepBackup) throws IOException {
        File dir = f.getParentFile();
        if (dir != null && !dir.isDirectory() && !dir.mkdirs()) throw new IOException("mkdir");
        File tmp = new File(dir, f.getName() + "." + Long.toHexString(System.nanoTime()) + ".tmp");
        try (FileOutputStream out = new FileOutputStream(tmp)) {
            out.write(data);
            out.getFD().sync();
        }
        if (keepBackup && f.isFile()) {
            File bak = new File(dir, f.getName() + ".bak");
            try (FileInputStream in = new FileInputStream(f); FileOutputStream out = new FileOutputStream(bak)) {
                byte[] buf = new byte[65536];
                int n;
                while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                out.getFD().sync();
            }
        }
        if (!tmp.renameTo(f)) {
            //noinspection ResultOfMethodCallIgnored
            tmp.delete();
            throw new IOException("rename");
        }
    }

    private class Bridge {
        @JavascriptInterface
        public String version() {
            return "1";
        }

        @JavascriptInterface
        public String readText(String rel) {
            try {
                File f = file(rel);
                return f.isFile() ? new String(readAll(f), StandardCharsets.UTF_8) : null;
            } catch (IOException e) {
                return null;
            }
        }

        @JavascriptInterface
        public boolean writeText(String rel, String text) {
            try {
                writeAtomic(file(rel), text.getBytes(StandardCharsets.UTF_8), !rel.startsWith("assets/"));
                return true;
            } catch (IOException e) {
                Log.e(TAG, "write failed " + rel, e);
                return false;
            }
        }

        @JavascriptInterface
        public String readBase64(String rel) {
            try {
                File f = file(rel);
                return f.isFile() ? Base64.encodeToString(readAll(f), Base64.NO_WRAP) : null;
            } catch (IOException e) {
                return null;
            }
        }

        @JavascriptInterface
        public boolean writeBase64(String rel, String b64) {
            try {
                writeAtomic(file(rel), Base64.decode(b64, Base64.DEFAULT), !rel.startsWith("assets/"));
                return true;
            } catch (IOException | IllegalArgumentException e) {
                Log.e(TAG, "write failed " + rel, e);
                return false;
            }
        }

        @JavascriptInterface
        public String list(String rel) {
            StringBuilder sb = new StringBuilder("[");
            try {
                File[] files = file(rel).listFiles();
                if (files != null) {
                    boolean first = true;
                    for (File f : files) {
                        if (!f.isFile()) continue;
                        if (!first) sb.append(',');
                        first = false;
                        sb.append('"').append(f.getName().replace("\\", "\\\\").replace("\"", "\\\"")).append('"');
                    }
                }
            } catch (IOException ignored) {
                // nothing there
            }
            return sb.append(']').toString();
        }

        @JavascriptInterface
        public boolean exists(String rel) {
            try {
                return file(rel).isFile();
            } catch (IOException e) {
                return false;
            }
        }

        @JavascriptInterface
        public boolean move(String from, String to) {
            try {
                File a = file(from);
                File b = file(to);
                File dir = b.getParentFile();
                if (dir != null && !dir.isDirectory() && !dir.mkdirs()) return false;
                return a.renameTo(b);
            } catch (IOException e) {
                return false;
            }
        }

        /** Only used by Mosaic's own housekeeping (old trash, old versions, a trash entry taken back out). */
        @JavascriptInterface
        public boolean remove(String rel) {
            try {
                File f = file(rel);
                return !f.isFile() || f.delete();
            } catch (IOException e) {
                return false;
            }
        }

        @JavascriptInterface
        public void saveCopy(String id, String name, String mime, String b64) {
            if (!REQUEST_ID.matcher(id).matches()) return;
            byte[] bytes;
            try {
                bytes = Base64.decode(b64, Base64.DEFAULT);
            } catch (IllegalArgumentException e) {
                done(id, false);
                return;
            }
            runOnUiThread(() -> {
                if (saveId != null) done(saveId, false);
                saveId = id;
                saveBytes = bytes;
                Intent i = new Intent(Intent.ACTION_CREATE_DOCUMENT);
                i.addCategory(Intent.CATEGORY_OPENABLE);
                // Mosaic's own file types have no type Android knows: "octet-stream" keeps their name as it is
                i.setType(name.endsWith(".md") ? "text/markdown" : name.endsWith(".zip") ? "application/zip" : "application/octet-stream");
                i.putExtra(Intent.EXTRA_TITLE, name);
                try {
                    startActivityForResult(i, SAVE);
                } catch (ActivityNotFoundException e) {
                    done(id, false);
                    saveId = null;
                    saveBytes = null;
                }
            });
        }
    }

    private void done(String id, boolean ok) {
        web.evaluateJavascript("window.__mosaicDone && window.__mosaicDone('" + id + "', " + ok + ")", null);
    }

    @Override
    protected void onActivityResult(int request, int result, Intent data) {
        if (request == PICK) {
            ValueCallback<Uri[]> cb = pickCallback;
            pickCallback = null;
            if (cb == null) return;
            List<Uri> uris = new ArrayList<>();
            if (result == RESULT_OK && data != null) {
                if (data.getClipData() != null) {
                    for (int k = 0; k < data.getClipData().getItemCount(); k++) uris.add(data.getClipData().getItemAt(k).getUri());
                } else if (data.getData() != null) {
                    uris.add(data.getData());
                }
            }
            cb.onReceiveValue(uris.isEmpty() ? null : uris.toArray(new Uri[0]));
        } else if (request == SAVE) {
            String id = saveId;
            byte[] bytes = saveBytes;
            saveId = null;
            saveBytes = null;
            if (id == null) return;
            boolean ok = false;
            if (result == RESULT_OK && data != null && data.getData() != null && bytes != null) {
                try (OutputStream out = getContentResolver().openOutputStream(data.getData(), "wt")) {
                    if (out != null) {
                        out.write(bytes);
                        ok = true;
                    }
                } catch (IOException | SecurityException e) {
                    Log.e(TAG, "save failed", e);
                }
            }
            done(id, ok);
        } else {
            super.onActivityResult(request, result, data);
        }
    }

    /** Back closes what is open in Mosaic, then goes back a board; with nothing left, the app goes to the background. */
    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        web.evaluateJavascript("window.__mosaicBack ? window.__mosaicBack() : false", (v) -> {
            if (!"true".equals(v)) moveTaskToBack(true);
        });
    }

    @Override
    protected void onPause() {
        // save whatever is still waiting to be saved, before Android may close the app
        web.evaluateJavascript("window.__mosaicFlush && window.__mosaicFlush()", null);
        web.onPause();
        super.onPause();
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

package com.seouldashboard.tablet;

import android.util.Log;
import android.webkit.JavascriptInterface;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Iterator;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** What the page can't do by itself: cross-origin downloads, files, alarms. Exposed as window.Native. */
class Bridge {
    private static final String TAG = "Dashboard";
    private static final long MAX_BYTES = 60L * 1024 * 1024;

    private final MainActivity activity;
    private final File root;
    private final ExecutorService pool = Executors.newFixedThreadPool(6);

    Bridge(MainActivity activity, File root) {
        this.activity = activity;
        this.root = root;
    }

    void close() {
        pool.shutdownNow();
    }

    /** Resolve a page-supplied path, refusing anything outside the app's own data folder. */
    static File resolve(File root, String path) throws IOException {
        File f = new File(root, path).getCanonicalFile();
        String base = root.getCanonicalPath();
        if (!f.getPath().equals(base) && !f.getPath().startsWith(base + File.separator)) {
            throw new IOException("outside data folder: " + path);
        }
        return f;
    }

    /* ---------------- http ---------------- */

    /** GET a URL. The result goes to window.__http(id, status, body, error). With saveTo, the body goes to that file and its size is returned. */
    @JavascriptInterface
    public void http(final int id, final String url, final String headers, final int timeoutMs, final String saveTo) {
        pool.execute(new Runnable() {
            @Override
            public void run() {
                int status = 0;
                String body = "";
                String error = null;
                HttpURLConnection c = null;
                try {
                    if (!url.startsWith("https://")) throw new IOException("https only: " + url);
                    c = (HttpURLConnection) new URL(url).openConnection();
                    c.setConnectTimeout(timeoutMs);
                    c.setReadTimeout(timeoutMs);
                    JSONObject h = new JSONObject(headers);
                    for (Iterator<String> it = h.keys(); it.hasNext();) {
                        String k = it.next();
                        c.setRequestProperty(k, h.getString(k));
                    }
                    status = c.getResponseCode();
                    if (status >= 200 && status < 300) {
                        try (InputStream in = c.getInputStream()) {
                            if (saveTo.isEmpty()) {
                                ByteArrayOutputStream out = new ByteArrayOutputStream();
                                copy(in, out);
                                body = out.toString("UTF-8");
                            } else {
                                File f = resolve(root, saveTo);
                                try (OutputStream out = new FileOutputStream(f)) {
                                    copy(in, out);
                                }
                                body = String.valueOf(f.length());
                            }
                        }
                    }
                } catch (Exception e) {
                    error = e.getClass().getSimpleName() + ": " + e.getMessage();
                } finally {
                    if (c != null) c.disconnect();
                }
                activity.js("window.__http(" + id + "," + status + "," + JSONObject.quote(body) + ","
                        + (error == null ? "null" : JSONObject.quote(error)) + ")");
            }
        });
    }

    private static void copy(InputStream in, OutputStream out) throws IOException {
        byte[] buf = new byte[65536];
        long total = 0;
        for (int n; (n = in.read(buf)) > 0;) {
            total += n;
            if (total > MAX_BYTES) throw new IOException("response too large");
            out.write(buf, 0, n);
        }
    }

    /* ---------------- files (paths relative to the app's data folder) ---------------- */

    @JavascriptInterface
    public boolean exists(String path) {
        try {
            return resolve(root, path).exists();
        } catch (IOException e) {
            return false;
        }
    }

    /** File text, or null when it can't be read. */
    @JavascriptInterface
    public String read(String path) {
        try (InputStream in = new FileInputStream(resolve(root, path))) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            copy(in, out);
            return out.toString("UTF-8");
        } catch (IOException e) {
            return null;
        }
    }

    @JavascriptInterface
    public boolean write(String path, String text) {
        try {
            File f = resolve(root, path);
            File part = new File(f.getPath() + ".tmp");
            try (OutputStream out = new FileOutputStream(part)) {
                out.write(text.getBytes("UTF-8"));
            }
            return part.renameTo(f); // never leaves a half-written file behind
        } catch (IOException e) {
            Log.w(TAG, "write " + path, e);
            return false;
        }
    }

    @JavascriptInterface
    public boolean mkdirs(String path) {
        try {
            File f = resolve(root, path);
            return f.isDirectory() || f.mkdirs();
        } catch (IOException e) {
            return false;
        }
    }

    @JavascriptInterface
    public boolean rename(String from, String to) {
        try {
            return resolve(root, from).renameTo(resolve(root, to));
        } catch (IOException e) {
            return false;
        }
    }

    @JavascriptInterface
    public boolean remove(String path) {
        try {
            return resolve(root, path).delete();
        } catch (IOException e) {
            return false;
        }
    }

    /** JSON array of file names in a folder. */
    @JavascriptInterface
    public String list(String path) {
        try {
            String[] names = resolve(root, path).list();
            return names == null ? "[]" : new JSONArray(names).toString();
        } catch (Exception e) {
            return "[]";
        }
    }

    @JavascriptInterface
    public double mtime(String path) {
        try {
            return resolve(root, path).lastModified();
        } catch (IOException e) {
            return 0;
        }
    }

    /* ---------------- device ---------------- */

    @JavascriptInterface
    public void openUrl(String url) {
        activity.openUrl(url);
    }

    @JavascriptInterface
    public void keepScreenOn(boolean on) {
        activity.keepScreenOn(on);
    }

    @JavascriptInterface
    public void scheduleAlerts(String json) {
        try {
            AlertReceiver.schedule(activity.getApplicationContext(), json);
        } catch (JSONException | RuntimeException e) {
            Log.w(TAG, "scheduleAlerts", e);
        }
    }
}

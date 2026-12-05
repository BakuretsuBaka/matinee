package org.matinee.app;

import android.app.DownloadManager;
import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Environment;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * What the Android app does natively (src/android/native.ts is the JavaScript side):
 * <ul>
 *   <li>play: the full-screen Media3 player (PlayerActivity), for formats the WebView can't play and for
 *       choosing the audio track and subtitles of an uploaded original (MKV);</li>
 *   <li>download / downloadStatus / downloadRemove / readText: offline downloads with Android's
 *       DownloadManager, which keeps going in the background, resumes after dropped connections and shows
 *       progress in the notification shade. Files go to the app's own folder (no storage permission).</li>
 * </ul>
 */
@CapacitorPlugin(name = "MatineeNative")
public class MatineeNativePlugin extends Plugin {

    // ---------- player ----------

    @PluginMethod
    public void play(PluginCall call) {
        String url = call.getString("url");
        if (url == null || url.isEmpty()) {
            call.reject("No video to play.");
            return;
        }
        Intent intent = new Intent(getContext(), PlayerActivity.class);
        intent.putExtra(PlayerActivity.EXTRA_URL, url);
        intent.putExtra(PlayerActivity.EXTRA_TITLE, call.getString("title", ""));
        intent.putExtra(PlayerActivity.EXTRA_START_MS, (long) (call.getDouble("startAt", 0.0) * 1000));
        intent.putExtra(PlayerActivity.EXTRA_AUDIO_LANG, call.getString("audioLang"));
        intent.putExtra(PlayerActivity.EXTRA_SUB_LANG, call.getString("subLang"));
        ArrayList<String> subUrls = new ArrayList<>();
        ArrayList<String> subLangs = new ArrayList<>();
        ArrayList<String> subLabels = new ArrayList<>();
        JSArray subs = call.getArray("subtitles", new JSArray());
        for (int i = 0; i < subs.length(); i++) {
            JSONObject s = subs.optJSONObject(i);
            if (s == null || s.optString("url").isEmpty()) continue;
            subUrls.add(s.optString("url"));
            subLangs.add(s.optString("lang", ""));
            subLabels.add(s.optString("label", ""));
        }
        intent.putStringArrayListExtra(PlayerActivity.EXTRA_SUB_URLS, subUrls);
        intent.putStringArrayListExtra(PlayerActivity.EXTRA_SUB_LANGS, subLangs);
        intent.putStringArrayListExtra(PlayerActivity.EXTRA_SUB_LABELS, subLabels);
        startActivityForResult(call, intent, "playerClosed");
    }

    @ActivityCallback
    private void playerClosed(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Intent data = result.getData();
        JSObject ret = new JSObject();
        ret.put("position", data == null ? 0 : data.getLongExtra(PlayerActivity.RESULT_POSITION_MS, 0) / 1000.0);
        ret.put("duration", data == null ? 0 : data.getLongExtra(PlayerActivity.RESULT_DURATION_MS, 0) / 1000.0);
        ret.put("ended", data != null && data.getBooleanExtra(PlayerActivity.RESULT_ENDED, false));
        String error = data == null ? null : data.getStringExtra(PlayerActivity.RESULT_ERROR);
        if (error != null) ret.put("error", error);
        call.resolve(ret);
    }

    // ---------- downloads ----------

    private DownloadManager manager() {
        return (DownloadManager) getContext().getSystemService(Context.DOWNLOAD_SERVICE);
    }

    private File root() {
        return new File(getContext().getExternalFilesDir(Environment.DIRECTORY_MOVIES), "matinee");
    }

    @PluginMethod
    public void download(PluginCall call) {
        String url = call.getString("url");
        String path = call.getString("path");
        if (url == null || !url.startsWith("https://") || path == null || path.isEmpty() || path.contains("..") || path.startsWith("/")) {
            call.reject("Invalid download.");
            return;
        }
        try {
            File target = new File(root(), path);
            if (target.exists()) target.delete(); // a leftover from an earlier, removed download
            DownloadManager.Request req = new DownloadManager.Request(Uri.parse(url))
                .setTitle(call.getString("title", "Matinee"))
                .setDescription("Matinee")
                .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                .setAllowedOverMetered(true)
                .setAllowedOverRoaming(false)
                .setDestinationInExternalFilesDir(getContext(), Environment.DIRECTORY_MOVIES, "matinee/" + path);
            long id = manager().enqueue(req);
            JSObject ret = new JSObject();
            ret.put("id", String.valueOf(id));
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Couldn't start the download: " + e.getMessage());
        }
    }

    private static long[] ids(PluginCall call) throws JSONException {
        JSArray arr = call.getArray("ids", new JSArray());
        long[] out = new long[arr.length()];
        for (int i = 0; i < arr.length(); i++) out[i] = Long.parseLong(arr.getString(i));
        return out;
    }

    private static String statusName(int s) {
        switch (s) {
            case DownloadManager.STATUS_PENDING: return "queued";
            case DownloadManager.STATUS_RUNNING: return "downloading";
            case DownloadManager.STATUS_PAUSED: return "waiting"; // waiting for a network / retrying
            case DownloadManager.STATUS_SUCCESSFUL: return "done";
            default: return "error";
        }
    }

    @PluginMethod
    public void downloadStatus(PluginCall call) {
        JSArray items = new JSArray();
        try {
            long[] wanted = ids(call);
            if (wanted.length > 0) {
                try (Cursor c = manager().query(new DownloadManager.Query().setFilterById(wanted))) {
                    while (c != null && c.moveToNext()) {
                        JSObject o = new JSObject();
                        o.put("id", String.valueOf(c.getLong(c.getColumnIndexOrThrow(DownloadManager.COLUMN_ID))));
                        o.put("status", statusName(c.getInt(c.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS))));
                        o.put("received", c.getLong(c.getColumnIndexOrThrow(DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR)));
                        o.put("total", c.getLong(c.getColumnIndexOrThrow(DownloadManager.COLUMN_TOTAL_SIZE_BYTES)));
                        o.put("reason", c.getInt(c.getColumnIndexOrThrow(DownloadManager.COLUMN_REASON)));
                        String local = c.getString(c.getColumnIndexOrThrow(DownloadManager.COLUMN_LOCAL_URI));
                        if (local != null) o.put("uri", local);
                        items.put(o);
                    }
                }
            }
        } catch (Exception e) {
            call.reject("Couldn't read the downloads: " + e.getMessage());
            return;
        }
        JSObject ret = new JSObject();
        ret.put("items", items);
        call.resolve(ret);
    }

    @PluginMethod
    public void downloadRemove(PluginCall call) {
        try {
            long[] wanted = ids(call);
            if (wanted.length > 0) manager().remove(wanted); // also deletes the files
            call.resolve();
        } catch (Exception e) {
            call.reject("Couldn't remove the download: " + e.getMessage());
        }
    }

    /** A downloaded subtitle file's text (only files in the downloads folder). */
    @PluginMethod
    public void readText(PluginCall call) {
        try {
            File f = new File(Uri.parse(call.getString("uri", "")).getPath());
            if (!f.getCanonicalPath().startsWith(root().getCanonicalPath() + File.separator)) {
                call.reject("Not a downloaded file.");
                return;
            }
            JSObject ret = new JSObject();
            ret.put("text", new String(Files.readAllBytes(f.toPath()), StandardCharsets.UTF_8));
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Couldn't read the file: " + e.getMessage());
        }
    }
}

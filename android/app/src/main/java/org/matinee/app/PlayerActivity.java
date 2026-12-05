package org.matinee.app;

import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.view.KeyEvent;
import android.view.WindowManager;
import android.widget.Toast;
import androidx.activity.OnBackPressedCallback;
import androidx.annotation.NonNull;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import androidx.media3.common.C;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MediaMetadata;
import androidx.media3.common.MimeTypes;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.common.TrackSelectionParameters;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.ui.PlayerView;
import java.util.ArrayList;
import java.util.List;

/**
 * Full-screen native player (Media3/ExoPlayer). Plays what the WebView can't: MKV, AVI, MPEG-2 (where the
 * phone has a decoder), and lets you pick the audio track and subtitles, embedded (SRT, ASS, PGS, VobSub) or
 * from separate files. Returns where you stopped, so the app can save your place.
 */
public class PlayerActivity extends AppCompatActivity {

    static final String EXTRA_URL = "url";
    static final String EXTRA_TITLE = "title";
    static final String EXTRA_START_MS = "startMs";
    static final String EXTRA_AUDIO_LANG = "audioLang";
    static final String EXTRA_SUB_LANG = "subLang";
    static final String EXTRA_SUB_URLS = "subUrls";
    static final String EXTRA_SUB_LANGS = "subLangs";
    static final String EXTRA_SUB_LABELS = "subLabels";

    static final String RESULT_POSITION_MS = "positionMs";
    static final String RESULT_DURATION_MS = "durationMs";
    static final String RESULT_ENDED = "ended";
    static final String RESULT_ERROR = "error";

    private ExoPlayer player;
    private PlayerView view;
    private boolean ended;
    private String error;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        Intent in = getIntent();

        view = new PlayerView(this);
        view.setKeepScreenOn(true);
        view.setShowSubtitleButton(true);
        view.setControllerShowTimeoutMs(3500);
        view.setBackgroundColor(0xFF000000);
        setContentView(view);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        WindowInsetsControllerCompat bars = WindowCompat.getInsetsController(getWindow(), view);
        bars.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
        bars.hide(WindowInsetsCompat.Type.systemBars());

        player = new ExoPlayer.Builder(this).build();
        // the languages you last picked in Matinee, when the video has them
        TrackSelectionParameters.Builder prefs = player.getTrackSelectionParameters().buildUpon();
        String audioLang = in.getStringExtra(EXTRA_AUDIO_LANG);
        String subLang = in.getStringExtra(EXTRA_SUB_LANG);
        if (audioLang != null && !audioLang.isEmpty()) prefs.setPreferredAudioLanguage(audioLang);
        if (subLang != null && !subLang.isEmpty() && !"off".equals(subLang)) prefs.setPreferredTextLanguage(subLang);
        player.setTrackSelectionParameters(prefs.build());
        view.setPlayer(player);

        List<MediaItem.SubtitleConfiguration> subs = new ArrayList<>();
        ArrayList<String> urls = in.getStringArrayListExtra(EXTRA_SUB_URLS);
        ArrayList<String> langs = in.getStringArrayListExtra(EXTRA_SUB_LANGS);
        ArrayList<String> labels = in.getStringArrayListExtra(EXTRA_SUB_LABELS);
        if (urls != null) {
            for (int i = 0; i < urls.size(); i++) {
                String u = urls.get(i);
                String mime = u.toLowerCase().contains(".vtt") ? MimeTypes.TEXT_VTT : MimeTypes.APPLICATION_SUBRIP;
                MediaItem.SubtitleConfiguration.Builder b = new MediaItem.SubtitleConfiguration.Builder(Uri.parse(u)).setMimeType(mime);
                if (langs != null && i < langs.size() && !langs.get(i).isEmpty()) b.setLanguage(langs.get(i));
                if (labels != null && i < labels.size() && !labels.get(i).isEmpty()) b.setLabel(labels.get(i));
                subs.add(b.build());
            }
        }

        MediaItem item = new MediaItem.Builder()
            .setUri(in.getStringExtra(EXTRA_URL))
            .setMediaMetadata(new MediaMetadata.Builder().setTitle(in.getStringExtra(EXTRA_TITLE)).build())
            .setSubtitleConfigurations(subs)
            .build();
        player.addListener(new Player.Listener() {
            @Override
            public void onPlaybackStateChanged(int state) {
                if (state == Player.STATE_ENDED) {
                    ended = true;
                    close();
                }
            }

            @Override
            public void onPlayerError(@NonNull PlaybackException e) {
                error = e.getErrorCodeName();
                Toast.makeText(PlayerActivity.this, "Can't play this video on this device (" + error + ")", Toast.LENGTH_LONG).show();
                close();
            }
        });
        player.setMediaItem(item, Math.max(0, in.getLongExtra(EXTRA_START_MS, 0)));
        player.prepare();
        player.setPlayWhenReady(true);

        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                close();
            }
        });
    }

    /** TV remotes: OK / play-pause toggle playback when the controls are hidden; any other key shows them. */
    @Override
    public boolean dispatchKeyEvent(KeyEvent event) {
        if (event.getAction() == KeyEvent.ACTION_DOWN && !view.isControllerFullyVisible()) {
            int k = event.getKeyCode();
            if (k == KeyEvent.KEYCODE_DPAD_CENTER || k == KeyEvent.KEYCODE_ENTER || k == KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE) {
                player.setPlayWhenReady(!player.getPlayWhenReady());
                view.showController();
                return true;
            }
        }
        return view.dispatchKeyEvent(event) || super.dispatchKeyEvent(event);
    }

    private void close() {
        if (isFinishing()) return;
        Intent data = new Intent();
        long duration = player.getDuration();
        data.putExtra(RESULT_POSITION_MS, ended ? Math.max(0, duration) : player.getCurrentPosition());
        data.putExtra(RESULT_DURATION_MS, duration == C.TIME_UNSET ? 0 : duration);
        data.putExtra(RESULT_ENDED, ended);
        if (error != null) data.putExtra(RESULT_ERROR, error);
        setResult(RESULT_OK, data);
        finish();
    }

    @Override
    protected void onStop() {
        super.onStop();
        if (player != null) player.pause();
    }

    @Override
    protected void onDestroy() {
        super.onDestroy();
        if (player != null) {
            player.release();
            player = null;
        }
    }
}

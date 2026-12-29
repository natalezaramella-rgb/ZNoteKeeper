package it.zaramella.znotekeeper;

import android.app.RemoteInput;
import android.content.Intent;
import android.os.Bundle;
import android.widget.TextView;

import androidx.wear.input.RemoteInputIntentHelper;

import org.json.JSONObject;

import java.util.Collections;

/** Nuova attività: titolo e dettagli a voce o da tastiera, data, ora e stella, come il «+» del widget. */
public class AddActivity extends Screen {
    private static final int TITLE = 1, NOTES = 2, DATE = 3, TIME = 4;
    private String title = "", notes = "", date, time;
    private boolean star, busy;
    private TextView send;

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        if (!Store.paired(this)) {
            startActivity(new Intent(this, MainActivity.class));
            finish();
            return;
        }
        if (b != null) {
            title = b.getString("title", "");
            notes = b.getString("notes", "");
            date = b.getString("date");
            time = b.getString("time");
            star = b.getBoolean("star");
        } else {
            ask(TITLE, "Titolo");
        }
        paint();
    }

    @Override
    protected void onSaveInstanceState(Bundle b) {
        super.onSaveInstanceState(b);
        b.putString("title", title);
        b.putString("notes", notes);
        b.putString("date", date);
        b.putString("time", time);
        b.putBoolean("star", star);
    }

    private void ask(int what, String label) {
        Intent i = RemoteInputIntentHelper.createActionRemoteInputIntent();
        RemoteInputIntentHelper.putRemoteInputsExtra(i, Collections.singletonList(new RemoteInput.Builder("t").setLabel(label).build()));
        try {
            startActivityForResult(i, what);
        } catch (Exception e) {
            toast("Tastiera non disponibile.");
        }
    }

    private void pick(int what) {
        startActivityForResult(new Intent(this, PickActivity.class).putExtra("time", what == TIME).putExtra("v", what == TIME ? time : date), what);
    }

    @Override
    protected void onActivityResult(int req, int res, Intent data) {
        super.onActivityResult(req, res, data);
        if (res != RESULT_OK || data == null) {
            // Tornando indietro dal primo dettato senza aver scritto nulla si esce.
            if (req == TITLE && title.isEmpty()) finish();
            return;
        }
        if (req == TITLE || req == NOTES) {
            Bundle r = RemoteInput.getResultsFromIntent(data);
            CharSequence s = r != null ? r.getCharSequence("t") : null;
            if (s != null && req == TITLE) title = s.toString().trim();
            if (s != null && req == NOTES) notes = s.toString().trim();
            if (title.isEmpty()) {
                finish();
                return;
            }
        } else if (req == DATE) {
            date = data.getStringExtra("v");
            if (date == null) time = null;
        } else {
            time = data.getStringExtra("v");
        }
        paint();
    }

    private void paint() {
        int y = scroll.getScrollY();
        col.removeAllViews();
        JSONObject cache = Store.cache(this);
        addText(Tasks.title(cache, Tasks.list(this, cache)), 13, Tasks.MUTED, false);
        chip(title.isEmpty() ? "Titolo" : title, false, () -> ask(TITLE, "Titolo"));
        send = chip(busy ? "Aggiungo…" : "Aggiungi", true, this::save);
        chip(date == null ? "Data" : Tasks.dayLabel(date, Sync.today()), false, () -> pick(DATE));
        if (date != null) chip(time == null ? "Ora" : "Ore " + time, false, () -> pick(TIME));
        chip(notes.isEmpty() ? "Dettagli" : notes, false, () -> ask(NOTES, "Dettagli"));
        TextView s = chip(star ? "★ Speciale" : "☆ Speciale", false, () -> {
            star = !star;
            paint();
        });
        if (star) s.setTextColor(Tasks.ACCENT);
        scroll.post(() -> scroll.scrollTo(0, y));
    }

    private void save() {
        if (busy) return;
        if (title.isEmpty()) {
            ask(TITLE, "Titolo");
            return;
        }
        String list = Tasks.list(this, Store.cache(this));
        if (list == null) {
            toast("Nessun elenco: creane uno in ZNoteKeeper.");
            return;
        }
        busy = true;
        send.setText("Aggiungo…");
        IO.execute(() -> {
            String err = Sync.add(getApplicationContext(), list, title, notes, date, time, star);
            runOnUiThread(() -> {
                busy = false;
                if (err != null) {
                    toast(err);
                    paint();
                    return;
                }
                buzz();
                toast("Attività aggiunta");
                finish();
            });
        });
    }
}

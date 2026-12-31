package it.zaramella.znotekeeper;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.os.Build;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;

import org.json.JSONObject;

import java.util.HashSet;
import java.util.List;
import java.util.Set;

/** L'elenco scelto, come nel widget: nome in alto (si tocca per cambiarlo), «+», righe con cerchio, data e stella. */
public class MainActivity extends Screen {
    private final Set<String> doing = new HashSet<>();
    private boolean busy;
    private final BroadcastReceiver changed = new BroadcastReceiver() {
        @Override
        public void onReceive(Context c, Intent i) {
            paint();
        }
    };

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        if (!Store.paired(this)) startActivity(new Intent(this, PairActivity.class));
    }

    @Override
    protected void onResume() {
        super.onResume();
        IntentFilter f = new IntentFilter(Platform.CHANGED);
        if (Build.VERSION.SDK_INT >= 33) registerReceiver(changed, f, Context.RECEIVER_NOT_EXPORTED);
        else registerReceiver(changed, f);
        paint();
        if (Store.paired(this)) {
            RefreshJob.schedule(this);
            if (System.currentTimeMillis() - Store.lastSync(this) > 60000L) refresh(false);
        }
    }

    @Override
    protected void onPause() {
        unregisterReceiver(changed);
        super.onPause();
    }

    private void open(Class<?> a) {
        startActivity(new Intent(this, a));
    }

    private void paint() {
        int y = scroll.getScrollY();
        col.removeAllViews();
        if (!Store.paired(this)) {
            addText("ZNoteKeeper", 17, Tasks.TEXT, true);
            addText("Collega l'orologio alle tue attività.", 14, Tasks.MUTED, false);
            chip("Collega", true, () -> open(PairActivity.class));
            return;
        }
        JSONObject cache = Store.cache(this);
        String list = Tasks.list(this, cache);
        List<Tasks.Row> rows = Tasks.rows(cache, list);
        String err = Store.error(this);

        TextView head = text(Tasks.title(cache, list) + " ▾", 17, Tasks.TEXT, true);
        head.setGravity(Gravity.CENTER);
        head.setMaxLines(1);
        head.setEllipsize(android.text.TextUtils.TruncateAt.MIDDLE);
        head.setPadding(dp(26), dp(6), dp(26), dp(4));
        head.setOnClickListener(v -> open(ListsActivity.class));
        col.addView(head, row(0));

        if (list != null) {
            ImageView add = icon(R.drawable.ic_add, "Nuova attività");
            add.setBackground(pill(Tasks.ACCENT, 20));
            add.setOnClickListener(v -> open(AddActivity.class));
            LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(dp(56), dp(40));
            p.topMargin = dp(4);
            p.bottomMargin = dp(4);
            col.addView(add, p);
        }
        if (err != null) addText(err, 13, Tasks.LATE, false);
        else if (rows.isEmpty()) {
            addText(list != null ? "Nessuna attività da fare" : Store.lastSync(this) == 0 ? "Carico le attività…" : "Nessun elenco: creane uno in ZNoteKeeper.", 14, Tasks.MUTED, false);
        }
        for (Tasks.Row r : rows) col.addView(line(r), row(4));

        View gap = new View(this);
        col.addView(gap, new LinearLayout.LayoutParams(1, dp(8)));
        chip(busy ? "Aggiorno…" : "Aggiorna", false, () -> refresh(true));
        chip("Scollega", false, this::unpair);
        scroll.post(() -> scroll.scrollTo(0, y));
    }

    private ImageView icon(int res, String label) {
        ImageView v = new ImageView(this);
        v.setImageResource(res);
        v.setContentDescription(label);
        v.setPadding(dp(8), dp(8), dp(8), dp(8));
        return v;
    }

    private View line(Tasks.Row r) {
        boolean gone = doing.contains(r.id);
        LinearLayout l = new LinearLayout(this);
        l.setGravity(Gravity.CENTER_VERTICAL);
        l.setMinimumHeight(dp(52));
        l.setBackground(pill(Tasks.CARD, 22));
        l.setPadding(r.sub ? dp(20) : dp(2), 0, dp(12), 0);
        l.setOnClickListener(v -> startActivity(new Intent(this, DetailActivity.class).putExtra("id", r.id)));

        ImageView check = new ImageView(this);
        check.setImageResource(gone ? R.drawable.ic_done : R.drawable.ic_circle);
        check.setPadding(dp(11), dp(13), dp(9), dp(13));
        check.setContentDescription("Fatto: " + r.title);
        check.setOnClickListener(v -> {
            if (!doing.add(r.id)) return;
            check.setImageResource(R.drawable.ic_done);
            l.setAlpha(.5f);
            buzz();
            IO.execute(() -> {
                String err = Sync.complete(getApplicationContext(), r.id);
                runOnUiThread(() -> {
                    doing.remove(r.id);
                    if (err != null) toast(err);
                    paint();
                });
            });
        });
        l.addView(check, new LinearLayout.LayoutParams(dp(44), dp(50)));

        LinearLayout body = new LinearLayout(this);
        body.setOrientation(LinearLayout.VERTICAL);
        body.setPadding(0, dp(7), 0, dp(7));
        TextView t = text(r.title, 15, Tasks.TEXT, false);
        t.setMaxLines(3);
        t.setEllipsize(android.text.TextUtils.TruncateAt.END);
        body.addView(t);
        if (!r.meta.isEmpty()) body.addView(text(r.meta, 12, r.metaColor, false));
        l.addView(body, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
        if (r.star) l.addView(text("★", 14, Tasks.ACCENT, false));
        return l;
    }

    private void refresh(boolean tell) {
        if (busy) return;
        busy = true;
        if (tell) paint();
        IO.execute(() -> {
            String err = Sync.refresh(getApplicationContext());
            runOnUiThread(() -> {
                busy = false;
                if (tell && err != null) toast(err);
                paint();
            });
        });
    }

    private void unpair() {
        new android.app.AlertDialog.Builder(this)
                .setMessage("Scollegare? Le attività e la chiave vengono cancellate dall'orologio.")
                .setNegativeButton("Annulla", null)
                .setPositiveButton("Scollega", (d, w) -> IO.execute(() -> {
                    Sync.unpair(getApplicationContext());
                    runOnUiThread(this::paint);
                })).show();
    }
}

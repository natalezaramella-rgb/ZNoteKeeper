package it.zaramella.znotekeeper;

import android.app.Activity;
import android.content.Intent;
import android.graphics.drawable.GradientDrawable;
import android.os.Bundle;
import android.view.Gravity;
import android.view.HapticFeedbackConstants;
import android.view.InputDevice;
import android.view.MotionEvent;
import android.view.ViewGroup;
import android.widget.LinearLayout;
import android.widget.TextView;

import java.text.SimpleDateFormat;
import java.util.Calendar;
import java.util.Locale;

/**
 * Data o ora con la ghiera: uno scatto = un giorno, un'ora o cinque minuti; − e + fanno lo stesso con il dito.
 * Per l'ora si tocca «ore» o «minuti» per scegliere cosa gira.
 */
public class PickActivity extends Activity {
    private boolean isTime, minutes;
    private Calendar at;
    private TextView a, b, sub;
    private float acc;

    @Override
    protected void onCreate(Bundle st) {
        super.onCreate(st);
        isTime = getIntent().getBooleanExtra("time", false);
        String v = getIntent().getStringExtra("v");
        if (st != null) v = st.getString("v");
        at = Sync.parseDay(!isTime && v != null ? v : Sync.today());
        if (isTime) {
            at.set(Calendar.HOUR_OF_DAY, v != null ? Integer.parseInt(v.substring(0, 2)) : 9);
            at.set(Calendar.MINUTE, v != null ? Integer.parseInt(v.substring(3, 5)) : 0);
        }
        int w = getResources().getDisplayMetrics().widthPixels;
        LinearLayout col = box(LinearLayout.VERTICAL);
        col.setPadding(w / 40, w / 14, w / 40, w / 14);

        sub = label("", 14, Tasks.MUTED);
        col.addView(sub);

        LinearLayout mid = box(LinearLayout.HORIZONTAL);
        mid.addView(button("−", Tasks.CARD, Tasks.TEXT, 42, () -> step(-1)));
        a = label("", isTime ? 34 : 22, Tasks.TEXT);
        a.setMinWidth(dp(isTime ? 46 : 92));
        mid.addView(a);
        if (isTime) {
            mid.addView(label(":", 30, Tasks.MUTED));
            b = label("", 34, Tasks.TEXT);
            b.setMinWidth(dp(46));
            mid.addView(b);
            a.setOnClickListener(x -> field(false));
            b.setOnClickListener(x -> field(true));
        }
        mid.addView(button("+", Tasks.CARD, Tasks.TEXT, 42, () -> step(1)));
        LinearLayout.LayoutParams mp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        mp.topMargin = mp.bottomMargin = dp(10);
        col.addView(mid, mp);

        LinearLayout end = box(LinearLayout.HORIZONTAL);
        end.addView(button(isTime ? "Senza" : "Nessuna", Tasks.CARD, Tasks.TEXT, 0, () -> done(null)));
        end.addView(button("OK", Tasks.ACCENT, Tasks.DARK, 0, () -> done(value())));
        col.addView(end);

        col.setFocusable(true);
        col.setFocusableInTouchMode(true);
        col.setOnGenericMotionListener((x, e) -> rotate(e));
        setContentView(col);
        col.requestFocus();
        paint();
    }

    @Override
    protected void onSaveInstanceState(Bundle st) {
        super.onSaveInstanceState(st);
        st.putString("v", value());
    }

    private boolean rotate(MotionEvent e) {
        if (e.getAction() != MotionEvent.ACTION_SCROLL || !e.isFromSource(InputDevice.SOURCE_ROTARY_ENCODER)) return false;
        // Ghiera fisica: ±1 a scatto. Ghiera al tocco: frazioni, da sommare. In senso orario si va avanti.
        acc -= e.getAxisValue(MotionEvent.AXIS_SCROLL);
        int n = (int) acc;
        if (n != 0) {
            acc -= n;
            step(n);
        }
        return true;
    }

    private void step(int n) {
        if (!isTime) {
            at.add(Calendar.DATE, n);
            // Niente date passate: non si crea un'attività già scaduta.
            Calendar today = Sync.parseDay(Sync.today());
            if (at.before(today)) at = today;
        } else if (minutes) {
            int m = at.get(Calendar.MINUTE) / 5 + n;
            at.set(Calendar.MINUTE, Math.floorMod(m, 12) * 5);
        } else {
            at.set(Calendar.HOUR_OF_DAY, Math.floorMod(at.get(Calendar.HOUR_OF_DAY) + n, 24));
        }
        a.performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK);
        paint();
    }

    private void field(boolean m) {
        minutes = m;
        paint();
    }

    private String value() {
        return new SimpleDateFormat(isTime ? "HH:mm" : "yyyy-MM-dd", Locale.US).format(at.getTime());
    }

    private void paint() {
        if (isTime) {
            a.setText(String.format(Locale.US, "%02d", at.get(Calendar.HOUR_OF_DAY)));
            b.setText(String.format(Locale.US, "%02d", at.get(Calendar.MINUTE)));
            a.setTextColor(minutes ? Tasks.TEXT : Tasks.ACCENT);
            b.setTextColor(minutes ? Tasks.ACCENT : Tasks.TEXT);
            sub.setText(minutes ? "Minuti" : "Ore");
        } else {
            a.setText(new SimpleDateFormat("d MMM", Locale.ITALIAN).format(at.getTime()));
            String today = Sync.today(), l = Tasks.dayLabel(value(), today);
            sub.setText(l.equals("Oggi") || l.equals("Domani") ? l : new SimpleDateFormat("EEEE", Locale.ITALIAN).format(at.getTime()));
        }
    }

    private void done(String v) {
        setResult(RESULT_OK, new Intent().putExtra("v", v));
        finish();
    }

    private int dp(int v) {
        return Math.round(v * getResources().getDisplayMetrics().density);
    }

    private LinearLayout box(int o) {
        LinearLayout l = new LinearLayout(this);
        l.setOrientation(o);
        l.setGravity(Gravity.CENTER);
        return l;
    }

    private TextView label(String s, int sp, int color) {
        TextView t = new TextView(this);
        t.setText(s);
        t.setTextSize(sp);
        t.setTextColor(color);
        t.setGravity(Gravity.CENTER);
        return t;
    }

    private TextView button(String s, int bg, int fg, int size, Runnable tap) {
        TextView t = label(s, size > 0 ? 22 : 14, fg);
        GradientDrawable g = new GradientDrawable();
        g.setCornerRadius(dp(24));
        g.setColor(bg);
        t.setBackground(g);
        t.setOnClickListener(v -> tap.run());
        LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(size > 0 ? dp(size) : dp(76), dp(size > 0 ? size : 44));
        p.setMargins(dp(3), 0, dp(3), 0);
        t.setLayoutParams(p);
        return t;
    }
}

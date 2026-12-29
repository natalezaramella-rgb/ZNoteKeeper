package it.zaramella.znotekeeper;

import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;
import android.os.Build;
import android.os.PersistableBundle;

import org.json.JSONObject;

/** Spunta fatta dal riquadro: il sistema può chiudere subito il riquadro, quindi l'invio al sito lo fa un lavoro a parte. */
public class DoneJob extends JobService {
    static void start(Context c, String id) {
        JSONObject cache = Store.cache(c);
        JSONObject t = Sync.find(cache, "tasks", id);
        // Il sistema può ripetere l'ultimo tocco quando ridisegna il riquadro.
        if (t == null || t.optBoolean("completed")) return;
        try {
            t.put("completed", true);
        } catch (Exception e) {
            return;
        }
        Store.saveCache(c, cache);
        PersistableBundle x = new PersistableBundle();
        x.putString("id", id);
        JobInfo.Builder b = new JobInfo.Builder(1000 + (id.hashCode() & 0xFFFFFF), new ComponentName(c, DoneJob.class))
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY).setExtras(x);
        if (Build.VERSION.SDK_INT >= 31) b.setExpedited(true);
        c.getSystemService(JobScheduler.class).schedule(b.build());
    }

    @Override
    public boolean onStartJob(JobParameters p) {
        String id = p.getExtras().getString("id");
        Screen.IO.execute(() -> {
            Sync.complete(getApplicationContext(), id);
            jobFinished(p, false);
        });
        return true;
    }

    @Override
    public boolean onStopJob(JobParameters p) {
        return true;
    }
}

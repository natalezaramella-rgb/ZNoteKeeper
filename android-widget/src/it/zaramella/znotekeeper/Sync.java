package it.zaramella.znotekeeper;

import android.content.Context;

import org.json.JSONArray;
import org.json.JSONObject;

import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Calendar;
import java.util.Collections;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;
import java.util.TimeZone;
import java.util.UUID;

/**
 * Lettura e scrittura delle attività. La copia sul telefono (cache) ha questa forma:
 * { lists: [{id,title,sort}], tasks: [{id,parent,sort,created,completed,d}] }, dove d sono i dati decifrati.
 */
final class Sync {
    private static final Object LOCK = new Object();

    private Sync() {}

    // ---------- collegamento ----------

    /** Completa il collegamento dal link «znotekeeper://pair?...» creato da ZNoteKeeper › Impostazioni. */
    static void pair(Context c, String rest, String app, String site, String token, byte[] k) throws Exception {
        JSONObject r = Api.call(rest, token, "POST", "widget/claim", new JSONObject());
        JSONObject w = r.getJSONObject("wrapped");
        byte[] mk;
        try {
            mk = Crypto.unwrap(k, w.getString("iv"), w.getString("ct"));
        } catch (Exception e) {
            throw new Exception("Il codice non corrisponde: ripeti il collegamento da ZNoteKeeper.");
        }
        if (mk.length != 32) throw new Exception("Chiave non valida.");
        if (Store.paired(c)) {
            try { unpairRemote(c); } catch (Exception ignored) { }
        }
        Store.savePair(c, rest, app, site, r.optString("name", ""), token, mk);
        refresh(c);
    }

    static void unpairRemote(Context c) throws Exception {
        String tok = Store.token(c);
        if (tok != null) Api.call(Store.rest(c), tok, "DELETE", "widget", null);
    }

    static void unpair(Context c) {
        try { unpairRemote(c); } catch (Exception ignored) { }
        Store.clear(c);
        Platform.changed(c);
    }

    // ---------- lettura ----------

    private static JSONObject call(Context c, String method, String path, JSONObject body) throws Api.Err {
        String tok = Store.token(c);
        if (tok == null) throw new Api.Err("Widget non collegato.", 401, "znk_no_device");
        try {
            return Api.call(Store.rest(c), tok, method, path, body);
        } catch (Api.Err e) {
            if (e.unlinked()) {
                Store.setSynced(c, "Collegamento non più valido: collega di nuovo il widget da ZNoteKeeper › Impostazioni.");
                Store.saveCache(c, new JSONObject());
                Platform.changed(c);
            }
            throw e;
        }
    }

    /** Scarica elenchi e attività e aggiorna i widget. Restituisce null se tutto bene, altrimenti il messaggio d'errore. */
    static String refresh(Context c) {
        synchronized (LOCK) {
            if (!Store.paired(c)) return "Widget non collegato.";
            byte[] mk = Store.mk(c);
            if (mk == null) return "Chiave non disponibile: collega di nuovo il widget.";
            try {
                JSONObject r = call(c, "GET", Platform.FEED, null);
                JSONArray items = r.getJSONArray("items");
                JSONArray lists = new JSONArray();
                JSONArray tasks = new JSONArray();
                JSONArray meetings = new JSONArray();
                JSONArray projects = new JSONArray();
                JSONArray pacts = new JSONArray();
                JSONArray secs = new JSONArray();
                JSONArray appts = new JSONArray();
                JSONArray companies = new JSONArray();
                JSONArray contacts = new JSONArray();
                int bad = 0;
                for (int i = 0; i < items.length(); i++) {
                    JSONObject it = items.getJSONObject(i);
                    String id = it.getString("id");
                    JSONObject d;
                    try {
                        d = new JSONObject(Crypto.decItem(mk, id, it.optString("data", "")));
                    } catch (Exception e) {
                        bad++;
                        continue;
                    }
                    String kind = it.optString("kind");
                    if (car(kind, id, it, d, meetings, projects, pacts, secs)) continue;
                    if (crm(kind, id, d, appts, companies, contacts)) continue;
                    if ("list".equals(kind)) {
                        lists.put(new JSONObject().put("id", id).put("title", d.optString("title", "Senza titolo"))
                                .put("sort", it.optDouble("sort", 0)).put("created", it.optString("created_at", "")));
                    } else {
                        tasks.put(new JSONObject().put("id", id).put("parent", it.optString("parent_id", ""))
                                .put("sort", it.optDouble("sort", 0)).put("created", it.optString("created_at", ""))
                                .put("completed", it.optBoolean("completed", false)).put("d", d));
                    }
                }
                if (bad > 0 && lists.length() == 0 && tasks.length() == 0) {
                    String m = "La chiave delle note è cambiata: collega di nuovo il widget da ZNoteKeeper › Impostazioni.";
                    Store.setSynced(c, m);
                    return m;
                }
                Store.saveCache(c, new JSONObject().put("lists", sorted(lists)).put("tasks", tasks)
                        .put("meetings", meetings).put("projects", projects).put("pacts", pacts).put("secs", sorted(secs))
                        .put("appts", appts).put("companies", companies).put("contacts", contacts));
                Store.setSynced(c, null);
                Platform.synced(c);
                return null;
            } catch (Api.Err e) {
                if (!"offline".equals(e.code) && !e.unlinked()) Store.setSynced(c, e.getMessage());
                Platform.changed(c);
                return e.getMessage();
            } catch (Exception e) {
                return "Dati non leggibili.";
            }
        }
    }

    /** Android Auto: tiene solo i campi che servono in auto (agenda, luogo, azioni, nomi delle sezioni del Diario). */
    private static boolean car(String kind, String id, JSONObject it, JSONObject d, JSONArray meetings, JSONArray projects,
                               JSONArray pacts, JSONArray secs) throws Exception {
        if ("meeting".equals(kind)) {
            JSONArray acts = new JSONArray();
            for (JSONObject a : asList(d.optJSONArray("act"))) {
                acts.put(new JSONObject().put("t", a.optString("t")).put("resp", a.optJSONArray("resp") != null ? a.optJSONArray("resp") : new JSONArray())
                        .put("due", a.optString("due", "")).put("done", a.optBoolean("done")).put("st", a.optString("st", ""))
                        .put("task", a.optString("task", "")));
            }
            meetings.put(new JSONObject().put("id", id).put("title", d.optString("title", "")).put("start", d.optString("start", ""))
                    .put("place", d.optString("place", "")).put("proj", d.optString("proj", "")).put("act", acts));
            return true;
        }
        if ("project".equals(kind)) {
            projects.put(new JSONObject().put("id", id).put("title", d.optString("title", "")).put("status", d.optString("status", "")));
            return true;
        }
        if ("pact".equals(kind)) {
            pacts.put(new JSONObject().put("id", id).put("parent", it.optString("parent_id", "")).put("t", d.optString("t"))
                    .put("resp", d.optJSONArray("resp") != null ? d.optJSONArray("resp") : new JSONArray())
                    .put("due", d.optString("due", "")).put("st", d.optString("st", "todo")));
            return true;
        }
        if ("notebook".equals(kind) || "group".equals(kind) || "section".equals(kind)) {
            secs.put(new JSONObject().put("id", id).put("kind", kind).put("parent", it.optString("parent_id", ""))
                    .put("title", d.optString("title", "")).put("sort", it.optDouble("sort", 0)).put("created", it.optString("created_at", "")));
            return true;
        }
        return false;
    }

    /** CRM: appuntamenti (giro del giorno) con azienda, indirizzo e telefoni per «Naviga» e «Chiama». */
    private static boolean crm(String kind, String id, JSONObject d, JSONArray appts, JSONArray companies, JSONArray contacts) throws Exception {
        if ("appt".equals(kind)) {
            appts.put(new JSONObject().put("id", id).put("co", d.optString("co")).put("ct", d.optString("ct"))
                    .put("title", d.optString("title")).put("type", d.optString("type", "visita")).put("date", d.optString("date"))
                    .put("time", d.optString("time")).put("addr", d.optString("addr")).put("st", d.optString("st", "plan")));
            return true;
        }
        if ("company".equals(kind)) {
            StringBuilder a = new StringBuilder(d.optString("addr").trim());
            String cc = (d.optString("cap").trim() + " " + d.optString("city").trim()).trim();
            if (!cc.isEmpty()) a.append(a.length() > 0 ? ", " : "").append(cc);
            if (!d.optString("prov").trim().isEmpty()) a.append(a.length() > 0 ? ", " : "").append(d.optString("prov").trim());
            companies.put(new JSONObject().put("id", id).put("name", d.optString("name")).put("addr", a.toString()).put("phone", d.optString("phone")));
            return true;
        }
        if ("contact".equals(kind)) {
            contacts.put(new JSONObject().put("id", id).put("name", d.optString("name")).put("phone", d.optString("phone")).put("mobile", d.optString("mobile")));
            return true;
        }
        return false;
    }

    /** Appunto dettato in auto: nuova pagina in fondo alla sezione scelta del Diario. */
    static String addPage(Context c, String sectionId, String title, String md) {
        byte[] mk = Store.mk(c);
        if (mk == null) return "App non collegata.";
        try {
            String id = UUID.randomUUID().toString();
            JSONObject d = new JSONObject().put("title", title).put("md", md);
            JSONArray ops = new JSONArray();
            ops.put(new JSONObject().put("id", id).put("kind", "page").put("parent_id", sectionId)
                    .put("sort", (double) (System.currentTimeMillis() / 1000)).put("data", Crypto.encItem(mk, id, d.toString())));
            return send(c, ops);
        } catch (Exception e) {
            return "Non riuscito.";
        }
    }

    static JSONArray sorted(JSONArray a) {
        List<JSONObject> l = asList(a);
        Collections.sort(l, BY_SORT);
        JSONArray out = new JSONArray();
        for (JSONObject o : l) out.put(o);
        return out;
    }

    static final Comparator<JSONObject> BY_SORT = new Comparator<JSONObject>() {
        @Override
        public int compare(JSONObject a, JSONObject b) {
            int x = Double.compare(a.optDouble("sort", 0), b.optDouble("sort", 0));
            return x != 0 ? x : a.optString("created").compareTo(b.optString("created"));
        }
    };

    static List<JSONObject> asList(JSONArray a) {
        List<JSONObject> l = new ArrayList<>();
        if (a == null) return l;
        for (int i = 0; i < a.length(); i++) {
            JSONObject o = a.optJSONObject(i);
            if (o != null) l.add(o);
        }
        return l;
    }

    static List<JSONObject> children(JSONObject cache, String parent, boolean open) {
        List<JSONObject> out = new ArrayList<>();
        for (JSONObject t : asList(cache.optJSONArray("tasks"))) {
            if (parent.equals(t.optString("parent")) && (!open || !t.optBoolean("completed"))) out.add(t);
        }
        Collections.sort(out, BY_SORT);
        return out;
    }

    static JSONObject find(JSONObject cache, String key, String id) {
        for (JSONObject o : asList(cache.optJSONArray(key))) if (id.equals(o.optString("id"))) return o;
        return null;
    }

    // ---------- scrittura ----------

    /** Spunta un'attività. Se si ripete, crea subito la successiva (come l'app web). */
    static String complete(Context c, String id) {
        byte[] mk = Store.mk(c);
        JSONObject cache = Store.cache(c);
        JSONObject t = find(cache, "tasks", id);
        if (t == null || mk == null) return "Attività non trovata.";
        try {
            t.put("completed", true);
            Store.saveCache(c, cache);
            Platform.changed(c);
            JSONArray ops = new JSONArray();
            ops.put(new JSONObject().put("id", id).put("kind", "task").put("completed", true));
            JSONObject d = t.getJSONObject("d");
            JSONObject rep = d.optJSONObject("repeat");
            boolean isSub = find(cache, "lists", t.optString("parent")) == null;
            if (rep != null && !"none".equals(rep.optString("every", "none")) && !isSub) {
                JSONObject due = d.optJSONObject("due");
                String base = due != null && due.optString("date", "").length() == 10 ? due.getString("date") : today();
                JSONObject nd = new JSONObject(d.toString());
                JSONObject ndue = new JSONObject().put("date", followingDate(base, rep))
                        .put("time", due != null && !due.isNull("time") ? due.opt("time") : JSONObject.NULL);
                nd.put("due", ndue).put("drawings", new JSONArray()).put("mail", JSONObject.NULL).put("g", JSONObject.NULL);
                String nid = UUID.randomUUID().toString();
                String[] pd = plainDue(ndue.getString("date"), ndue.isNull("time") ? null : ndue.optString("time"));
                ops.put(new JSONObject().put("id", nid).put("kind", "task").put("parent_id", t.optString("parent"))
                        .put("sort", t.optDouble("sort", 0) + 0.5).put("data", Crypto.encItem(mk, nid, nd.toString()))
                        .put("due_at", pd[0]).put("remind_at", pd[1]).put("completed", false));
                for (JSONObject s : children(cache, id, false)) {
                    JSONObject sd = new JSONObject(s.getJSONObject("d").toString());
                    sd.put("due", JSONObject.NULL).put("g", JSONObject.NULL);
                    String sid = UUID.randomUUID().toString();
                    ops.put(new JSONObject().put("id", sid).put("kind", "task").put("parent_id", nid)
                            .put("sort", s.optDouble("sort", 0)).put("data", Crypto.encItem(mk, sid, sd.toString()))
                            .put("due_at", JSONObject.NULL).put("remind_at", JSONObject.NULL).put("completed", false));
                }
            }
            String err = send(c, ops);
            if (err != null) {
                t.put("completed", false);
                Store.saveCache(c, cache);
                Platform.changed(c);
                return err;
            }
            refresh(c);
            return null;
        } catch (Exception e) {
            return "Non riuscito.";
        }
    }

    /** Nuova attività in cima all'elenco. */
    static String add(Context c, String listId, String title, String notes, String date, String time, boolean star) {
        byte[] mk = Store.mk(c);
        if (mk == null) return "Widget non collegato.";
        JSONObject cache = Store.cache(c);
        try {
            double sort = 1000;
            List<JSONObject> sib = children(cache, listId, false);
            if (!sib.isEmpty()) sort = sib.get(0).optDouble("sort", 0) - 1000;
            JSONObject due = date != null ? new JSONObject().put("date", date).put("time", time != null ? time : JSONObject.NULL) : null;
            String[] pd = date != null ? plainDue(date, time) : null;
            JSONObject d = new JSONObject().put("title", title).put("notes", notes != null ? notes : "").put("star", star)
                    .put("starredAt", star ? (Object) System.currentTimeMillis() : JSONObject.NULL).put("due", due != null ? due : JSONObject.NULL)
                    .put("repeat", new JSONObject().put("every", "none")).put("tags", new JSONArray());
            String id = UUID.randomUUID().toString();
            JSONArray ops = new JSONArray();
            ops.put(new JSONObject().put("id", id).put("kind", "task").put("parent_id", listId).put("sort", sort)
                    .put("data", Crypto.encItem(mk, id, d.toString())).put("due_at", pd != null ? pd[0] : JSONObject.NULL)
                    .put("remind_at", pd != null ? pd[1] : JSONObject.NULL).put("completed", false));
            String err = send(c, ops);
            if (err != null) return err;
            JSONArray tasks = cache.optJSONArray("tasks");
            if (tasks == null) cache.put("tasks", tasks = new JSONArray());
            tasks.put(new JSONObject().put("id", id).put("parent", listId).put("sort", sort).put("created", "").put("completed", false).put("d", d));
            Store.saveCache(c, cache);
            Platform.changed(c);
            refresh(c);
            return null;
        } catch (Exception e) {
            return "Non riuscito.";
        }
    }

    private static String send(Context c, JSONArray ops) {
        try {
            JSONObject r = call(c, "POST", "widget/items", new JSONObject().put("ops", ops));
            JSONArray res = r.optJSONArray("results");
            if (res != null) {
                for (int i = 0; i < res.length(); i++) {
                    JSONObject o = res.getJSONObject(i);
                    if (o.has("error")) return o.optString("message", "Non riuscito.");
                }
            }
            return null;
        } catch (Api.Err e) {
            return e.getMessage();
        } catch (Exception e) {
            return "Non riuscito.";
        }
    }

    // ---------- date (come tasks.js) ----------

    static String today() {
        return new SimpleDateFormat("yyyy-MM-dd", Locale.US).format(Calendar.getInstance().getTime());
    }

    static Calendar parseDay(String s) {
        Calendar k = Calendar.getInstance();
        k.clear();
        k.set(Integer.parseInt(s.substring(0, 4)), Integer.parseInt(s.substring(5, 7)) - 1, Integer.parseInt(s.substring(8, 10)));
        return k;
    }

    /** Se si sono saltate delle ricorrenze si passa alla prima da oggi in poi (followingDate in tasks.js). */
    static String followingDate(String date, JSONObject rep) {
        String today = today(), next = nextDate(date, rep, 1);
        for (int k = 2; next.compareTo(today) < 0 && k < 20000; k++) next = nextDate(date, rep, k);
        return next;
    }

    static String nextDate(String date, JSONObject rep, int steps) {
        Calendar d = parseDay(date);
        int n = Math.max(1, rep.optInt("n", 1)) * steps;
        String e = rep.optString("every");
        if ("day".equals(e)) d.add(Calendar.DATE, n);
        if ("week".equals(e)) d.add(Calendar.DATE, 7 * n);
        if ("month".equals(e)) {
            int day = d.get(Calendar.DAY_OF_MONTH);
            d.set(Calendar.DAY_OF_MONTH, 1);
            d.add(Calendar.MONTH, n);
            d.set(Calendar.DAY_OF_MONTH, Math.min(day, d.getActualMaximum(Calendar.DAY_OF_MONTH)));
        }
        if ("year".equals(e)) d.add(Calendar.YEAR, n);
        return new SimpleDateFormat("yyyy-MM-dd", Locale.US).format(d.getTime());
    }

    /** Scadenza e promemoria in chiaro (UTC), come plainDue() dell'app web. */
    static String[] plainDue(String date, String time) {
        Calendar at = parseDay(date);
        int hh = 0, mm = 0;
        if (time != null && time.matches("\\d{1,2}:\\d{2}")) {
            String[] p = time.split(":");
            hh = Integer.parseInt(p[0]);
            mm = Integer.parseInt(p[1]);
        }
        at.set(Calendar.HOUR_OF_DAY, hh);
        at.set(Calendar.MINUTE, mm);
        Calendar rem = (Calendar) at.clone();
        if (time == null) {
            rem.set(Calendar.HOUR_OF_DAY, 9);
            rem.set(Calendar.MINUTE, 0);
        }
        SimpleDateFormat f = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US);
        f.setTimeZone(TimeZone.getTimeZone("UTC"));
        return new String[]{f.format(at.getTime()), f.format(rem.getTime())};
    }
}

package com.chernobyl.kitkat;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.io.File;
import java.nio.file.Files;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

/** The repo's protocol fixtures (packages/protocol/fixtures/live) through the reducers and helpers. */
public class ModelTest {
    static final File FIX = new File("../packages/protocol/fixtures/live");

    static String read(String name) throws Exception {
        return new String(Files.readAllBytes(new File(FIX, name).toPath()), "UTF-8");
    }

    static JSONObject fixture(String name) throws Exception {
        return new JSONObject(read(name));
    }

    @Test
    public void helloAckSyncsAndReadsFeatures() throws Exception {
        Model m = new Model();
        assertTrue(m.apply(fixture("hello-ack.json")));
        assertTrue(m.synced);
        assertTrue(m.has("transcript.v1"));
        assertTrue(m.has("workspace.v1"));
    }

    @Test
    public void permissionRequestedIsPendingWithOptionsAndDetail() throws Exception {
        Model m = new Model();
        m.apply(fixture("permission-requested.json"));
        long requested = 1761436800300L;
        List<JSONObject> pending = m.pending(requested + 1);
        assertEquals(1, pending.size());
        JSONObject p = pending.get(0);
        assertEquals("toolu_01", p.optString("toolItemId"));
        assertEquals(4, p.optJSONArray("options").length());
        assertEquals("edit", p.optJSONObject("detail").optString("kind"));
        assertEquals(0, m.pending(p.optLong("expiresAt")).size()); // stale at its deadline
        JSONObject resolved = new JSONObject(p.toString()).put("status", "approved");
        m.apply(new JSONObject().put("type", "permission_resolved").put("permission", resolved));
        assertEquals(0, m.pending(requested + 1).size());
        assertEquals(1, m.permissions.size());
    }

    @Test
    public void snapshotThenOpsFoldLikeTranscriptTs() throws Exception {
        Model.View v = new Model.View();
        JSONObject snap = fixture("transcript-snapshot.json");
        assertFalse(Model.applyTranscript(v, snap));
        assertEquals(3, v.seq);
        assertEquals(4, v.items.size());
        JSONObject ops = fixture("transcript.json");
        assertFalse(Model.applyTranscript(v, ops));
        assertEquals(10, v.seq);
        JSONObject text = v.items.get(v.index.get("msg_01#0"));
        assertEquals("Creating a.txt now.", text.optString("text"));
        JSONObject tool = v.items.get(v.index.get("toolu_01")).optJSONObject("tool");
        assertEquals("Write", tool.optString("name"));
        assertEquals("File created successfully", tool.optString("output"));
        assertEquals("completed", v.turns.get("turn_1").optString("status"));
        // the same batch again is a no-op (duplicates skipped)
        int ver = v.version;
        assertFalse(Model.applyTranscript(v, ops));
        assertEquals(ver, v.version);
    }

    @Test
    public void gapAndEpochChangeAskToResubscribe() throws Exception {
        Model.View v = new Model.View();
        Model.applyTranscript(v, fixture("transcript-snapshot.json"));
        JSONObject ops = fixture("transcript.json");
        JSONObject gapped = new JSONObject(ops.toString());
        JSONArray arr = gapped.getJSONArray("ops");
        arr.remove(0); // seq 5 first: 4 is missing
        assertTrue(Model.applyTranscript(v, gapped));
        assertEquals(3, v.seq);
        JSONObject other = new JSONObject(ops.toString()).put("epoch", "other");
        assertTrue(Model.applyTranscript(v, other));
    }

    @Test
    public void unknownKindsAreKeptButFlagged() throws Exception {
        Model.View v = new Model.View();
        JSONObject snap = fixture("transcript-snapshot.json");
        snap.getJSONArray("items").put(new JSONObject().put("id", "x1").put("ts", 1).put("kind", "hologram"));
        Model.applyTranscript(v, snap);
        JSONObject x = v.items.get(v.index.get("x1"));
        assertEquals("unknown", x.optString("kind"));
        assertEquals("hologram", x.optString("originalKind"));
    }

    @Test
    public void composerTranscriptCarriesImageCountAndModels() throws Exception {
        Model.View v = new Model.View();
        JSONObject c = fixture("composer-transcript.json");
        Model.applyTranscript(v, new JSONObject().put("type", "transcript_snapshot").put("epoch", c.optString("epoch"))
                .put("seq", 0).put("items", new JSONArray()).put("turns", new JSONArray()).put("state", new JSONObject()));
        Model.applyTranscript(v, c);
        assertEquals(2, v.items.get(v.index.get("u_img")).optInt("images"));
        assertNotNull(v.state.optJSONArray("models"));
    }

    @Test
    public void workspaceResultsParse() throws Exception {
        JSONArray all = new JSONArray(read("workspace-results.json"));
        assertEquals(4, all.length());
        JSONObject status = all.getJSONObject(2).getJSONObject("result");
        assertEquals("git_status", status.getString("kind"));
        assertEquals("src/old.ts", status.getJSONArray("staged").getJSONObject(1).getString("origPath"));
        List<Md.DiffLine> d = Md.diff(all.getJSONObject(3).getJSONObject("result").getString("patch"), 200);
        assertEquals(7, d.size());
        assertEquals(Md.META, d.get(0).kind);
        assertEquals(Md.HUNK, d.get(4).kind);
        assertEquals(Md.CTX, d.get(5).kind);
        assertEquals(Md.ADD, d.get(6).kind);
    }

    @Test
    public void validClientMessagesOurBuildersProduceAreInTheFixture() throws Exception {
        // every client message type this app sends appears in the shared valid fixture
        String valid = read("client-valid.json") + read("composer-valid.json");
        String[] sent = {"session_subscribe", "session_unsubscribe", "submit_prompt", "permission_decision",
            "create_session", "fs_list", "fs_read", "git_status", "git_diff", "git_stage", "git_unstage", "git_commit", "git_push",
            "git_pull", "terminal_run", "terminal_stop", "set_model", "rename_session", "set_permission_mode", "session_end",
            "mcp_auth", "mcp_auth_callback", "mcp_reconnect", "device_set",
            "work_read", "profile_set"};
        for (String t : sent) assertTrue(t, valid.contains("\"" + t + "\""));
    }

    @Test
    public void snapshotReducerUpsertsAndOutputCaps() throws Exception {
        Model m = new Model();
        JSONObject s = new JSONObject().put("id", "s1").put("status", "running").put("output", new JSONArray());
        m.apply(new JSONObject().put("type", "session_created").put("session", s));
        JSONArray lines = new JSONArray();
        for (int i = 0; i < 350; i++) lines.put(new JSONObject().put("id", "l" + i).put("text", "x"));
        m.apply(new JSONObject().put("type", "session_output").put("sessionId", "s1").put("lines", lines).put("progress", 40).put("status", "waiting"));
        assertEquals(300, m.session("s1").optJSONArray("output").length());
        assertEquals("waiting", m.session("s1").optString("status"));
        m.apply(new JSONObject().put("type", "session_updated").put("session", new JSONObject().put("id", "s1").put("status", "completed")));
        assertEquals(1, m.sessions.size());
        assertEquals("completed", m.session("s1").optString("status"));
    }

    @Test
    public void markdownSubset() {
        List<Md.Block> b = Md.parse("# Title\n\nSome **bold** and `code` here.\n\n```js\nlet a = 1;\n```\n- one\n- two\n1. first\n---\nSee [docs](https://example.com) or https://x.dev/a.");
        assertEquals(Md.HEADING, b.get(0).type);
        assertEquals(1, b.get(0).level);
        assertEquals(Md.PARA, b.get(1).type);
        assertEquals("[[Some ], B[bold], [ and ], C[code], [ here.]]", b.get(1).runs.toString());
        assertEquals(Md.CODE, b.get(2).type);
        assertEquals("let a = 1;", b.get(2).code);
        assertEquals(Md.BULLET, b.get(3).type);
        assertEquals(Md.BULLET, b.get(4).type);
        assertEquals(Md.NUMBERED, b.get(5).type);
        assertEquals(Md.RULE, b.get(6).type);
        assertEquals("[[See ], L<https://example.com>[docs (https://example.com)], [ or ], L<https://x.dev/a>[https://x.dev/a], [.]]",
                b.get(7).runs.toString());
    }

    @Test
    public void onlyPlainWebLinksBecomeLinks() {
        String[] bad = {"javascript:alert(1)", "intent://x#Intent;scheme=http;end", "file:///sdcard/a", "content://x/y",
                "sms:123?body=hi", "https://example.com/\u202Egpj.exe", "https://exa\u200Bmple.com", "http://a.b/\u2066x",
                "https://a.b/\uFEFF", "https://a.b/\u061C", "ftp://a.b", ""};
        for (String u : bad) {
            assertFalse(u, Md.safeUrl(u));
            for (Md.Run run : Md.inline("[tap](" + u + ")")) assertNull(u, run.url);
        }
        assertFalse(Md.safeUrl(null));
        assertTrue(Md.safeUrl("https://example.com/a?b=1"));
        assertTrue(Md.safeUrl("HTTP://example.com"));
        // a bare URL with a right-to-left override is text, not a link
        for (Md.Run run : Md.inline("see https://example.com/\u202Egpj.exe now")) assertNull(run.url);
        assertEquals("[[see ], L<https://x.dev>[https://x.dev], [ now]]", Md.inline("see https://x.dev now").toString());
    }

    @Test
    public void theTabletSaysItsModel() {
        assertEquals("Samsung SM-T531", Model.deviceName("samsung", "SM-T531"));
        assertEquals("ONEPLUS A6010", Model.deviceName("OnePlus", "ONEPLUS A6010"));
        assertEquals("Tablet", Model.deviceName(null, "  "));
    }

    @Test
    public void onlyWhatIsWorthAnAlert() throws Exception {
        JSONObject running = new JSONObject("{\"status\":\"running\"}"), idle = new JSONObject("{\"status\":\"idle\"}");
        assertTrue("a live turn ends idle, not completed", Model.justFinished(running, idle));
        assertTrue(Model.justFinished(new JSONObject("{\"status\":\"waiting\"}"), new JSONObject("{\"status\":\"completed\"}")));
        assertFalse(Model.justFinished(running, new JSONObject("{\"status\":\"interrupted\"}")));
        assertFalse(Model.justFinished(idle, idle));
        assertFalse(Model.justFinished(null, idle));

        JSONObject p = new JSONObject("{\"supportedDecisions\":[\"approve-once\",\"reject\"]}"), on = new JSONObject("{\"autoApprove\":true}");
        assertTrue(Model.answersItself(p, on));
        assertFalse(Model.answersItself(p, running));
        assertFalse(Model.answersItself(p, null));
        assertFalse(Model.answersItself(new JSONObject("{\"supportedDecisions\":[\"reject\"]}"), on));
        assertFalse(Model.answersItself(new JSONObject(p.toString()).put("detail", new JSONObject("{\"kind\":\"question\"}")), on));
    }

    @Test
    public void whatTheComputerAnswersItselfDoesNotWaitForThePerson() throws Exception {
        Model m = new Model();
        m.apply(new JSONObject("{\"type\":\"state\",\"snapshot\":{\"hosts\":[{\"id\":\"h1\",\"name\":\"DESK\"},{\"id\":\"h2\",\"name\":\"DESK\"}],"
                + "\"sessions\":[{\"id\":\"s1\",\"autoApprove\":true},{\"id\":\"s2\"}],\"permissions\":["
                + "{\"id\":\"p1\",\"sessionId\":\"s1\",\"status\":\"pending\",\"supportedDecisions\":[\"approve-once\"]},"
                + "{\"id\":\"p2\",\"sessionId\":\"s1\",\"status\":\"pending\",\"supportedDecisions\":[\"approve-once\"],\"detail\":{\"kind\":\"plan\"}},"
                + "{\"id\":\"p3\",\"sessionId\":\"s2\",\"status\":\"pending\",\"supportedDecisions\":[\"approve-once\"]}]}}"));
        assertEquals(3, m.pending(1).size());
        assertEquals(2, m.waiting(1));
        // switched off again: the next one is the person's
        m.apply(new JSONObject("{\"type\":\"session_updated\",\"session\":{\"id\":\"s1\"}}"));
        assertEquals(3, m.waiting(1));

        assertEquals("DESK", m.computer("h2"));
        assertEquals("DESK", m.computer(null));
        m.apply(new JSONObject("{\"type\":\"host_updated\",\"host\":{\"id\":\"h3\",\"name\":\"LAPTOP\"}}"));
        assertEquals("your computer", m.computer(null));
        assertEquals("LAPTOP", m.computer("h3"));
        assertEquals("your computer", new Model().computer(null));
    }

    @Test
    public void accountsAreTakenOnlyWhole() throws Exception {
        String good = "{\"agentId\":\"claude\",\"asOf\":1,\"email\":\"a@b.c\",\"limits\":[{\"label\":\"5 hours\",\"usedPercent\":12.5,\"resetsAt\":9}]}";
        assertEquals(2, Model.accounts(new JSONObject("{\"accounts\":[" + good + ",{\"agentId\":\"x\",\"asOf\":1,\"limits\":[]}]}")).size());
        for (String bad : new String[] {"{}", "{\"accounts\":{}}", "{\"accounts\":[1]}", "{\"accounts\":[" + good.replace("\"limits\"", "\"l\"") + "]}",
                "{\"accounts\":[" + good.replace("12.5", "\"12\"") + "]}", "{\"accounts\":[" + good.replace("\"a@b.c\"", "5") + "]}",
                "{\"accounts\":[" + good.replace("\"a@b.c\"", "null") + "]}"}) assertNull(bad, Model.accounts(new JSONObject(bad)));
        String two = good.replace("\"limits\"", "\"signIns\":[{\"id\":\"f0\",\"name\":\"Work\",\"active\":true}],\"limits\"");
        assertEquals(1, Model.accounts(new JSONObject("{\"accounts\":[" + two + "]}")).size());
        assertNull(Model.accounts(new JSONObject("{\"accounts\":[" + two.replace("true", "1") + "]}")));
        Model m = new Model();
        m.accounts = new java.util.ArrayList<JSONObject>();
        m.clear();
        assertNull("another pairing never shows the last one's accounts", m.accounts);
    }

    private static JSONObject said(String name, String picture, Object at) throws Exception {
        return new JSONObject().put("type", "profile").put("name", name).putOpt("picture", picture).put("at", at);
    }

    @Test
    public void theNewestProfileWins() throws Exception {
        String jpeg = "/9j/4AAQSkZJRg==", other = "/9j/4AAQSkZJRgABAQ==";
        Model.Me fresh = new Model.Me("", null, -1);
        // a tablet that knows nothing takes whatever there is, also one without a time
        assertEquals("Zoë", fresh.take(said("Zoë", jpeg, 0)).name);
        Model.Me me = fresh.edit(" Zoë\n", null, 1000);
        assertEquals("Zoë", me.name);
        assertEquals(1000, me.at);
        assertTrue("nothing changed, nothing newer", me == me.edit("Zoë ", null, 5000));
        // older or as old: kept, so an empty profile of a new device never wipes a set one
        assertTrue(me == me.take(said("", null, 0)));
        assertTrue(me == me.take(said("Old", null, 1000)));
        Model.Me newer = me.take(said("Ann", other, 1001));
        assertEquals("Ann", newer.name);
        assertEquals(other, newer.picture);
        // a clock that is behind still makes a newer change, and the picture stays with the name
        Model.Me again = newer.edit("Bo", newer.picture, 10);
        assertEquals(1002, again.at);
        assertEquals(other, again.picture);
        assertNull("a removal is a change too", again.edit("Bo", null, 2000).picture);
        assertNull(again.take(said("Bo", null, 3000)).picture);
        for (JSONObject bad : new JSONObject[] {said("a\nb", null, 9000), said("a", "PHN2Zz4=", 9000), said("a", null, "9000"), said("a", null, 9000.5),
                said("a", null, -1), said("a", "", 9000), said(new String(new char[81]).replace('\0', 'a'), null, 9000),
                said("a", "/9j/" + new String(new char[60_000]).replace('\0', 'A'), 9000), new JSONObject().put("at", 9000)})
            assertTrue(again == again.take(bad));
    }

    @Test
    public void theTabletIsCalledWhatThePersonSaysOrItsModel() {
        assertEquals("Kitchen tablet", Model.tabletName("  Kitchen \u00a0\u200b\n tablet ", "samsung", "SM-T531"));
        assertEquals("Samsung SM-T531", Model.tabletName(" \u202e ", "samsung", "SM-T531"));
    }

    @Test
    public void workAnswersAreTakenOnlyWhole() throws Exception {
        JSONArray good = new JSONArray(read("work-results.json"));
        assertTrue(Model.isWork(good.getJSONObject(0)));
        assertTrue(Model.isWork(good.getJSONObject(1)));
        for (String[] bad : new String[][] {{"\"running\"", "7"}, {"\"asOf\"", "\"x\""}, {"\"schedules\"", "\"x\""}, {"true", "\"yes\""}, {"\"ship\"", "\"\""},
                {"\"sonnet\"", "null"}}) assertFalse(bad[0], Model.isWork(new JSONObject(good.getJSONObject(0).toString().replace(bad[0], bad[1]))));
        assertFalse(Model.isWork(new JSONObject(good.getJSONObject(1).toString().replace("\"items\"", "\"x\""))));
    }

    /** Android 15 draws under the bars: a new screen that forgets this has buttons nobody can tap. */
    @Test
    public void everyFullScreenKeepsClearOfTheBars() throws Exception {
        int screens = 0;
        for (File f : new File("src/main/java/com/chernobyl/kitkat").listFiles()) {
            String code = new String(Files.readAllBytes(f.toPath()), "UTF-8");
            if (!code.contains(" extends Activity")) continue;
            screens++;
            assertTrue(f.getName(), code.matches("(?s).*setContentView\\(root\\);\\s+Ui\\.insideBars\\(this\\);.*"));
        }
        assertEquals(2, screens);
    }

    @Test
    public void markdownIsStreamingSafe() {
        // an unclosed fence runs to the end; an unclosed marker shows as typed
        List<Md.Block> b = Md.parse("text\n```\npartial code");
        assertEquals(Md.CODE, b.get(1).type);
        assertEquals("partial code", b.get(1).code);
        assertEquals("[[a **b]]", Md.inline("a **b").toString());
        assertEquals("[[snake_case_name]]", Md.inline("snake_case_name").toString());
        assertEquals("[[a ], I[it], [ b]]", Md.inline("a *it* b").toString());
    }
}

import test from "node:test";
import assert from "node:assert/strict";
import { AgentSession, readAgentState } from "../electron/agent-session.mjs";

test("get_state reconciles a build activated during a viewport read", async () => {
  const session = {
    snapshot: { revision: "old" },
    status: { phase: "building" },
    mechanicalReport: { revision: "old" },
  };
  let displayed = { revision: "old", sectionView: { plane: "XY" } };
  const read = async () => {
    const reply = displayed;
    session.snapshot = { revision: "new" };
    session.status = { phase: "ready" };
    session.mechanicalReport = null;
    return reply;
  };
  const state = await readAgentState(session, read, async () => {
    displayed = { revision: "new", sectionView: null };
  });
  assert.equal(state.snapshot.revision, "new");
  assert.equal(state.status.phase, "ready");
  assert.equal(state.mechanicalReport, null);
  assert.deepEqual(state.ui, { revision: "new", sectionView: null });
});

test("get_state bounds recovery and never combines mismatched revisions", async () => {
  const session = { snapshot: { revision: "new" } };
  let reads = 0;
  await assert.rejects(
    readAgentState(
      session,
      async () => {
        reads++;
        return { revision: "old" };
      },
      async () => {},
    ),
    /View is rebuilding/,
  );
  assert.equal(reads, 2);
  await assert.rejects(
    readAgentState(
      session,
      async () => {
        throw new Error("Project session changed");
      },
      assert.fail,
    ),
    /Project session changed/,
  );
});

test("independent expiry, quiet reads and late results cannot steal or resurrect focus", (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"] });
  let roster;
  const agents = new AgentSession((e) => {
    if (e.type === "agents") roster = e.agents;
  });
  t.after(() => agents.close());
  const a = agents.touch({ author: "cad", instance: "1" });
  const b = agents.touch({ author: "cad", instance: "2" });
  assert.deepEqual(
    roster.map((c) => c.author),
    ["cad", "cad 2"],
  );
  agents.setFocus(a, { status: "Edit" });
  const start = { phase: "start", id: 1, time: Date.now() };
  agents.activity(b, start);
  agents.activity(b, { ...start, phase: "done" });
  t.mock.timers.tick(3000);
  agents.touch({ author: "cad", instance: "2" });
  t.mock.timers.tick(1000);
  assert.equal(roster[1].activity, null);
  assert.equal(roster[0].focus.status, "Edit");
  t.mock.timers.tick(57000);
  assert.equal(roster.length, 2);
  t.mock.timers.tick(2000);
  assert.equal(roster.length, 1);
  agents.activity(a, start);
  agents.reset();
  agents.activity(a, { ...start, phase: "done" });
  assert.deepEqual(roster, []);
});

test("rebuild reanchors focus, cancels old prompts and rejects stale votes", async (t) => {
  const agents = new AgentSession(() => {});
  t.after(() => agents.close());
  const a = agents.touch({ author: "Fit" });
  agents.setFocus(a, { ids: ["a"], point: [0, 0, 0] });
  const pending = agents.feedback(a, { prompt: "OK?", waitSeconds: 30 });
  const promptId = a.prompt.id;
  agents.reset({
    tree: { kind: "component", id: "a" },
    components: [
      {
        id: "a",
        bounds: [
          [4, 0, 0],
          [6, 2, 2],
        ],
      },
    ],
  });
  assert.deepEqual(a.focus.point, [5, 1, 1]);
  assert.equal((await pending).cancelled, true);
  assert.throws(
    () => agents.vote({ author: "Fit", promptId, targetIds: [] }),
    /changed/,
  );
  agents.reset({ tree: { kind: "component", id: "b" }, components: [] });
  assert.equal(a.focus.point, null);
});

test("tracked fit readings match obstacle IDs after reranking and stay scoped to the caller", (t) => {
  const agents = new AgentSession(() => {});
  t.after(() => agents.close());
  const a = agents.touch({ author: "Fit" }),
    b = agents.touch({ author: "Review" });
  function study(revision, entries) {
    return {
      revision,
      ids: ["moving", "a", "b"],
      envelope_ids: [],
      samples: [
        {
          offset: [0, 0, 0],
          pairs: entries.map(([id, gap_mm]) => ({
            id,
            kind: "gap",
            gap_mm,
            overlap_mm3: 0,
          })),
        },
      ],
    };
  }
  agents.trackProbe(
    a,
    "Travel",
    study("r1", [
      ["a", 1],
      ["b", 2],
    ]),
  );
  const next = study("r2", [
    ["b", 3],
    ["a", 4],
  ]);
  agents.trackProbe(a, "Travel", next);
  assert.equal(next.baselineRevision, "r1");
  assert.deepEqual(
    next.samples[0].pairs.map((pair) => pair.before.gap_mm),
    [2, 1],
  );
  const independent = study("r2", [
    ["b", 3],
    ["a", 4],
  ]);
  agents.trackProbe(b, "Travel", independent);
  assert.equal(independent.baselineRevision, "r2");
  assert.equal(independent.samples[0].pairs[0].before, undefined);
  const different = study("r3", [
    ["a", 5],
    ["b", 6],
  ]);
  different.samples[0].offset[1] = 12;
  assert.throws(
    () => agents.trackProbe(a, "Travel", different),
    /offsets changed/,
  );
});

test("dismiss cancels only the targeted prompt and a later visit restores the agent", async (t) => {
  const agents = new AgentSession(() => {});
  t.after(() => agents.close());
  const a = agents.touch({ author: "A" }),
    b = agents.touch({ author: "B" });
  const waiting = agents.feedback(a, { prompt: "Accept?", waitSeconds: 20 });
  await agents.feedback(b, { prompt: "Keep?" });
  agents.dismiss(a.author);
  assert.deepEqual(await waiting, { responded: false, cancelled: true });
  assert.deepEqual(
    agents.roster.map((c) => c.author),
    ["B"],
  );
  assert.equal(b.prompt.prompt, "Keep?");
  assert.equal(agents.touch({ author: "A" }), a);
  assert.equal(agents.roster.length, 2);
});

test("following one presenter keeps their identity and dismissing them stops camera changes", (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"] });
  const agents = new AgentSession(() => {});
  t.after(() => agents.close());
  const a = agents.touch({ author: "A" });
  const b = agents.touch({ author: "B" });
  agents.setFollow(true, a.author);
  assert.equal(agents.follows(a), true);
  assert.equal(agents.follows(b), false);
  t.mock.timers.tick(61000);
  assert.deepEqual(
    agents.roster.map((c) => c.author),
    ["A"],
  );
  assert.throws(() => agents.setFollow(true, b.author), /no longer active/);
  agents.dismiss(a.author);
  assert.equal(agents.follows(b), false);
  assert.equal(agents.control.followAuthor, null);
  agents.setFollow(true);
  assert.equal(agents.follows(b), true);
});

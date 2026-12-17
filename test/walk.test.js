import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Walk, WALK_RULES } from '../src/core/walk.js';

// A fake body: what the camera says about your face and pulse.
const body = ({ tell = 0, bpm = null, band = 75 } = {}) => ({
  tells: () => ({ motion: tell, smile: 0, talk: 0 }),
  freshPulse: () => (bpm == null ? null : { bpm, t: 0 }),
  pulseBand: () => band,
});

function walkWith(opts = {}) {
  const events = [];
  const w = new Walk({ seed: 3, emit: (type, p) => events.push({ type, ...p }), ...opts });
  w.start();
  return { w, events };
}
// make one watcher stare straight at the player and keep everyone else out of it
function stare(w, key) {
  for (const x of w.level.watchers) if (x.key !== key) x.range = 0;
  const c = w.level.watchers.find((x) => x.key === key);
  c.state = 'looking'; c.t = 0; c.wait = 1e9; c.dir = Math.atan2(w.player.x - c.x, w.player.z - c.z); c.face = c.dir;
  return c;
}

test('hopping in front of someone who is looking gets you caught and sent back', () => {
  const { w, events } = walkWith();
  w.player.x = 0; w.player.z = -8;
  stare(w, 'couple');
  for (let i = 0; i < 40 && w.cracks === 0; i++) w.tick(100, { dx: 0.3, dz: 0 }, body(), true);
  assert.equal(w.cracks, 1);
  assert.ok(events.some((e) => e.type === 'caught' && e.key === 'couple'));
  assert.equal(w.player.z, -1.5); // back to the zone's start
});

test('freezing for real while watched raises nothing and counts as a save', () => {
  const { w, events } = walkWith();
  w.player.x = 0; w.player.z = -8;
  stare(w, 'couple');
  for (let i = 0; i < 50; i++) w.tick(100, { dx: 0, dz: 0 }, body({ tell: 0 }), true);
  assert.equal(w.alarm, 0);
  assert.ok(events.some((e) => e.type === 'frozenSave'));
});

test('stopping the keys is not enough: a face that moves still gives you away', () => {
  const { w } = walkWith();
  w.player.x = 0; w.player.z = -8;
  stare(w, 'couple');
  for (let i = 0; i < 20; i++) w.tick(100, { dx: 0, dz: 0 }, body({ tell: 0.8 }), true);
  assert.ok(w.alarm > 0.3, `alarm ${w.alarm}`);
});

test('a bush hides you, and a still pose on an empty pedestal is safe', () => {
  const { w } = walkWith();
  const b = w.level.bushes[1];
  w.player.x = b.x; w.player.z = b.z;
  stare(w, 'couple');
  for (let i = 0; i < 20; i++) w.tick(100, { dx: 0, dz: 0 }, body({ tell: 1 }), true);
  assert.equal(w.alarm, 0);
  const q = w.level.pedestals[0];
  w.player.x = q.x; w.player.z = q.z;
  stare(w, 'couple');
  for (let i = 0; i < 20; i++) w.tick(100, { dx: 0, dz: 0 }, body({ tell: 0 }), true);
  assert.equal(w.posed, true);
  assert.equal(w.alarm, 0);
});

test('the dog wakes for a racing heart, not a calm one', () => {
  const calm = walkWith();
  const dog = calm.w.level.watchers.find((x) => x.key === 'dog');
  calm.w.player.x = dog.x - 1; calm.w.player.z = dog.z + 1.5;
  for (let i = 0; i < 20; i++) calm.w.tick(100, { dx: 0, dz: 0 }, body({ bpm: 68, band: 75 }), true);
  assert.equal(dog.state, 'asleep');
  const racing = walkWith();
  const dog2 = racing.w.level.watchers.find((x) => x.key === 'dog');
  racing.w.player.x = dog2.x - 1; racing.w.player.z = dog2.z + 1.5;
  for (let i = 0; i < 5; i++) racing.w.tick(100, { dx: 0, dz: 0 }, body({ bpm: 96, band: 75 }), true);
  assert.equal(dog2.state, 'awake');
  assert.ok(racing.events.some((e) => e.type === 'dogWakes' && e.why === 'heart'));
});

test('watchers warn before they turn', () => {
  const { w, events } = walkWith();
  for (let i = 0; i < 120; i++) w.tick(100, { dx: 0, dz: 0 }, body(), true);
  const tIdx = events.findIndex((e) => e.type === 'telegraph' && e.key === 'couple');
  const lIdx = events.findIndex((e) => e.type === 'look' && e.key === 'couple');
  assert.ok(tIdx >= 0 && lIdx > tIdx);
});

test('collect the hat and the rose, reach the Mermaid, and the night ends happily', () => {
  const { w, events } = walkWith();
  for (const x of w.level.watchers) x.range = 0; // nobody's looking in this test
  const go = (x, z) => {
    for (let i = 0; i < 600; i++) {
      const dx = x - w.player.x, dz = z - w.player.z;
      if (Math.hypot(dx, dz) < 0.3 || w.state !== 'walk') return;
      w.tick(100, { dx, dz }, body(), true);
    }
  };
  go(1.6, -18); go(0, -26); go(0, -36); go(3.1, -37.2); go(0, -46); go(0, -55); go(0, -60.2);
  assert.ok(events.some((e) => e.type === 'item' && e.key === 'hat'));
  assert.ok(events.some((e) => e.type === 'item' && e.key === 'rose'));
  assert.ok(events.some((e) => e.type === 'zone' && e.i === 2));
  assert.equal(events.at(-1).type, 'over');
  assert.equal(events.at(-1).reason, 'mermaid');
});

test('the walk pauses while the camera cannot see you', () => {
  const { w } = walkWith();
  w.tick(1000, { dx: 1, dz: 0 }, body(), false);
  assert.equal(w.paused, true);
  assert.equal(w.elapsed, 0);
  assert.ok(WALK_RULES.nightMs > 0);
});

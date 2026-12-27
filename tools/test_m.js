'use strict';
/**
 * test_m.js - what this fork adds to the M layout, on the engine with a recording stand-in for the cluster render
 * client (tools/scene.js): the cruise control, the gap to the car ahead, the cold engine's lower red zone, the
 * 0-100 timer, the electric boost's flare and the logo drawn in with the start-up sweep.
 *   node tools/test_m.js
 */
const assert = require('assert');
const { makeScene } = require('./scene');

let ok = 0;
const check = (name, fn) => { fn(); ok++; console.log('ok   ' + name); };
const DRIVING = { speed: 118, rpm: 2000, stage: 'D', gear: 8, oil: 95, engineOn: true };
const scene = (options, extra) => makeScene(Object.assign({ layout: 'm', data: DRIVING,
    options: Object.assign({ speedUnit: 'kmh', tempUnit: 'c', redline: 6500, bottomStrip: 'stock' }, options) }, extra));
const layer = (s, key) => s.client.layers.get(s.engine._pieces().find((p) => p.key === key).layer);
const up = (s, key) => layer(s, key).opts.visible !== false;
const uni = (s, key, name) => layer(s, key).uniforms[name].v;
// (the small print's figures are full-width codes: font.js smallPrint)
const text = (s, key) => s.engine._pieces().find((p) => p.key === key).text.normalize('NFKC');
const now = (s, extra) => { s.setData(Object.assign({}, DRIVING, extra)); s.engine._full(); };

/* a clock of our own, so time passes as the test says */
const realNow = Date.now;
let clock = realNow();
Date.now = () => clock;
/** ms of driving, 20 ms a frame; at(t): the data t ms in. */
const pass = (s, ms, at) => { for (let t = 0; t < ms; t += 20) { clock += 20; now(s, typeof at === 'function' ? at(t) : at); } };

['info', 'map'].forEach((centre) => {
    check('cruise control (' + centre + '): icon and set speed while it holds one (the assistant\'s, else the head-up display\'s), nothing while off', () => {
        const s = scene({ centre });
        const shows = (extra, want) => {
            now(s, extra);
            assert.deepStrictEqual([up(s, 'accIcon'), up(s, 'accSet')], [want !== null, want !== null], JSON.stringify(extra));
            if (want !== null) assert.strictEqual(text(s, 'accSet'), want);
        };
        shows({}, null);
        shows({ cruise: { on: true, set: 120 } }, '120');
        shows({ cruise: { on: false, set: undefined } }, null);
        shows({ dap: { acc: { on: true, set: 90 } }, cruise: { on: true, set: 120 } }, '90');
        shows({ dap: { acc: { on: false, set: null } }, cruise: { on: true, set: 130 } }, '130');
        s.stop();
    });
    check('gap (' + centre + '): seconds to the car ahead with the cruise control on; nothing without it, with nobody ahead or too slow for seconds', () => {
        const s = scene({ centre }), cruise = { on: true, set: 120 };
        now(s, { cruise, gap: { gapM: 59, sec: 1.8 } });
        assert.deepStrictEqual([up(s, 'gapIcon'), up(s, 'gapSec'), text(s, 'gapSec')], [true, true, '1.8 s']);
        [{ gap: { gapM: 59, sec: 1.8 } }, { cruise, gap: null }, { cruise }, { cruise, gap: { gapM: 6, sec: null } }].forEach((extra) => {
            now(s, extra);
            assert.deepStrictEqual([up(s, 'gapIcon'), up(s, 'gapSec')], [false, false], JSON.stringify(extra));
        });
        s.stop();
    });
});

check('gap: red under a second, amber under one and a half', () => {
    const s = scene(), cruise = { on: true, set: 120 };
    const colour = (sec) => { now(s, { cruise, gap: { gapM: 30, sec } }); return uni(s, 'gapSec', 'u_color').join(' '); };
    const far = colour(2.4), near = colour(1.3), close = colour(0.8);
    assert.strictEqual(new Set([far, near, close]).size, 3, [far, near, close].join(' | '));
    s.stop();
});

check('cold engine: the red zone starts lower with the oil cold and climbs to the red line as it warms', () => {
    const s = scene();
    const red = (oil) => { now(s, { oil }); const l = uni(s, 'tachL', 'u_redFrom')[0], r = uni(s, 'tachR', 'u_redFrom')[0]; assert.strictEqual(l, r); return Math.round(l * 8000); };
    assert.deepStrictEqual([10, 30, 55, 80, 110, undefined].map(red), [4800, 4800, 5650, 6500, 6500, 6500]);
    s.stop();
});

check('cold engine: the gear turns red at the cold engine\'s shift point', () => {
    const s = scene();
    const gear = (oil) => { now(s, { oil, rpm: 4600 }); return uni(s, 'gear', 'u_color').join(' '); };
    assert.notStrictEqual(gear(30), gear(95));
    s.stop();
});

const SPORT = { driveMode: 'SPORT' };
check('0-100: times a run from a stop and keeps the best', () => {
    const s = scene(), ramp = (secs) => (t) => Object.assign({ speed: 5 + 95 * t / (secs * 1000) }, SPORT);
    pass(s, 200, Object.assign({}, SPORT, { speed: 0 }));
    assert.strictEqual(text(s, 'zeroTime'), '--');
    pass(s, 6000, ramp(6)); pass(s, 100, Object.assign({}, SPORT, { speed: 101 }));
    assert(/^(5\.9|6\.0) s$/.test(text(s, 'zeroTime')), text(s, 'zeroTime'));
    const best = text(s, 'zeroBest');
    pass(s, 200, Object.assign({}, SPORT, { speed: 0 }));
    pass(s, 8000, ramp(8)); pass(s, 100, Object.assign({}, SPORT, { speed: 101 }));
    assert(/^(7\.9|8\.0) s$/.test(text(s, 'zeroTime')), text(s, 'zeroTime'));
    assert.strictEqual(text(s, 'zeroBest'), best, 'the slower run is not the best');
    s.stop();
});

check('0-100: only in a sport mode', () => {
    const s = scene(), shown = (extra) => { now(s, extra); return ['zeroLbl', 'zeroTime', 'zeroBest'].map((k) => up(s, k)); };
    assert.deepStrictEqual(shown({ driveMode: 'SPORT INDIVIDUAL' }), [true, true, true]);
    assert.deepStrictEqual(shown({ driveMode: 'HYBRID', mode: 'S' }), [true, true, true]);
    ['HYBRID', 'ELECTRIC', undefined].forEach((driveMode) => assert.deepStrictEqual(shown({ driveMode }), [false, false, false], String(driveMode)));
    s.stop();
});

const boost = (s) => { const l = uni(s, 'tachL', 'u_boost')[0]; assert.strictEqual(l, uni(s, 'tachR', 'u_boost')[0]); return l; };
check('boost: the blades flare while the battery gives most of its power beside the engine in a sport mode', () => {
    const s = scene(), kw = (v, extra) => Object.assign({ kw: v, kwOut: 80 }, SPORT, extra);
    pass(s, 1000, kw(20)); assert.strictEqual(boost(s), 0, 'a little help is no boost');
    pass(s, 60, kw(70)); assert(boost(s) > 0 && boost(s) < 1, 'comes up, not at once: ' + boost(s));
    pass(s, 1000, kw(70)); assert.strictEqual(boost(s), 1);
    pass(s, 1000, kw(42)); assert.strictEqual(boost(s), 1, 'held a little under where it came on (no flicker)');
    pass(s, 1000, kw(20)); assert.strictEqual(boost(s), 0);
    pass(s, 1000, kw(70, { driveMode: 'HYBRID' })); assert.strictEqual(boost(s), 0, 'not outside a sport mode');
    pass(s, 1000, kw(70, { engineOn: false, rpm: 0 })); assert.strictEqual(boost(s), 0, 'not on electricity alone');
    s.stop();
});

check('boost: also when the car itself names XtraBoost', () => {
    const s = scene();
    pass(s, 1000, { driveMode: 'SPORT XTRABOOST' });
    assert.strictEqual(boost(s), 1);
    s.stop();
});

check('logo: drawn in with the start-up sweep, whole at rest and without the sweep', () => {
    const s = scene({}, { sweep: true }), full = uni(s, 'mLogo', 'u_reveal')[0], ref = s.engine._pieces().find((p) => p.key === 'mLogo').layer;
    const a = s.client.log.filter((m) => m.op === 'animate' && m.ref === ref);
    assert.strictEqual(a.length, 1);
    assert.deepStrictEqual([a[0].property, a[0].name, a[0].loop], ['uniform', 'u_reveal', false]);
    const keys = a[0].keys.split(' ').map((k) => k.split(':').map(Number));
    assert(keys[0][1] < full && keys[keys.length - 1][1] === full, a[0].keys + ' to ' + full);
    clock += 5000; s.engine._tick();
    assert(s.client.log.some((m) => m.op === 'stop' && m.ref === ref), 'its animation dropped after');
    s.stop();
    const q = scene({}, { sweep: false });
    assert(!q.client.log.some((m) => m.op === 'animate'));
    assert.strictEqual(uni(q, 'mLogo', 'u_reveal')[0], full);
    q.stop();
});

Date.now = realNow;
console.log(ok + ' passed');
process.exit(0);

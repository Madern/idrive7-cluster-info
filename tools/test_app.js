'use strict';
/**
 * test_app.js - the whole app (apps/cluster_layouts/main.js) on the kit with stubbed car signals and a
 * recording stand-in for the cluster render client: off by default, on with the page's button, the car's
 * readings reach the cluster as needle values and glyph codes, and the page draws. No SDK or car needed:
 *   node tools/test_app.js
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const { FakeClient, APP, KIT } = require('./scene');

let app = null, client = null;
const load = Module._load;
Module._load = function (req, parent, isMain) {
    if (req === './kit/mgu') return { run(a) { app = a; } };
    if (req === './cluster_render_client') return { ClusterRender: function () { client = new FakeClient(); return client; } };
    return load.call(this, req, parent, isMain);
};
process.env.SOMEIP_CATALOG = '/nonexistent/someip-interfaces.json';
process.env.CLUSTER_INFO_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'ci-'));
process.env.CLUSTER_SETTLE_MS = '0';
    process.env.CLUSTER_PRESENCE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'cp-'));
const SPEC = JSON.parse(fs.readFileSync(path.join(APP, 'app.json'), 'utf8'));
const themes = require(path.join(KIT, 'themes'));
const { Recorder: Canvas } = require(path.join(KIT, 'record'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ok = 0;
const check = (name, fn) => { fn(); ok++; console.log('ok   ' + name); };

(async () => {
    const S = {}, changes = [];
    SPEC.settings.forEach((s) => { S[s.key] = s.default; });
    // (this test drives the dials layout in US units, whatever the defaults)
    Object.assign(S, { layout: 'analog_sport', speedUnit: 'mph', tempUnit: 'f' });
    const handlers = {}, clicks = {}, warns = [];
    // the head-up display's data as a car that tells no change answers it: only when asked (opts.pollMs, kit/signals.js)
    let hud = null, asked = 0;
    let pages = 0;
    const ctx = {
        app: {}, ui: { onClick(n, fn) { clicks[n] = fn; }, text() {}, image: async () => { pages++; } },
        settings: { get: (k) => S[k], set: (k, v) => { S[k] = v; changes.forEach((f) => f(k, v)); }, onChange(f) { changes.push(f); }, display: (k) => String(S[k]) },
        log: { info() {}, warn: (m) => warns.push(m), error: (m, e) => warns.push(m + ' ' + e) },
        spec: SPEC, dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'cl-')),
        signals: { watch: (iface, inst, h, l, o) => {
            Object.assign(handlers, h);
            if (h.functionalLibraryData && o && o.pollMs) setInterval(() => { if (!o.active || o.active()) { asked++; if (hud) h.functionalLibraryData(hud); } }, o.pollMs);
            return Promise.resolve({ available: true });
        },
            proxy: () => Promise.reject(new Error('no TASU here')), on: () => Promise.resolve(), onAvailable: () => Promise.resolve() },
        loop() {}, theme: () => themes.theme('m_tricolour'), canvas: (w, h) => new Canvas(w, h),
    };
    require(path.join(APP, 'main.js'));
    await app.start(ctx);
    await sleep(300);
    const effects = () => Array.from(client.layers.values()).filter((l) => l.kind === 'effect');
    check('every signal the app reads is declared in app.json', () => {
        const declared = [].concat(...Object.keys(SPEC.signals).map((i) => Object.keys(SPEC.signals[i])));
        Object.keys(handlers).forEach((h) => assert(declared.indexOf(h) >= 0, h));
    });
    const eng = () => require(path.join(APP, 'engine')).startCluster.last;
    check('off by default: no layers at all (the stock cluster shows)', () => {
        assert(effects().length === 0, 'no layers while off: hidden ones count against the renderer\'s limits');
        assert.strictEqual(asked, 0, 'the head-up display\'s data not asked for while off');
    });
    await clicks.BTN_SHOW();
    await sleep(120);
    check('shown after the button', () => assert(effects().every((l) => l.opts.visible === true)));
    // the car: 50 mph, 2500 rpm, D3, oil 100 C
    handlers.statusCarSpeed2({ speedVehicleCentreOfGravity: Math.round(50 * 1.609344 / 0.015625) });
    handlers.statusEngineSpeed2({ actualValueRPMEngineCrankshaft: 2500 / 0.25 });
    handlers.statusGearboxDrive({ statusActualGearDrive: 'G3', statusActualStageDrive: 'D' });
    handlers.statusEngineTemperature({ temperatureEngineDrive: 90 + 48, temperatureEngineOilDrive: 100 + 48 });
    handlers.ExteriorTemperature({ temperatureExterior: (9 + 40) * 2 });
    await sleep(1500);
    check('the readings reach the cluster: needles and texts', () => {
        const dial = (max) => eng()._pieces().find((p) => p.kind === 'dial' && p.params.u_scale[0] === max);
        assert(Math.abs(dial(160).value - 50) < 0.5, 'speed ' + dial(160).value);
        assert(Math.abs(dial(8).value - 2.5) < 0.02, 'rpm ' + dial(8).value);
        const texts = eng()._pieces().filter((p) => p.text !== null).map((p) => p.text);
        // (the gear: the car's own strip shows it, so the layout over it has none)
        ['50'].forEach((t) => assert(texts.indexOf(t) >= 0, t + ' in ' + JSON.stringify(texts)));
        assert(texts.indexOf('D3') < 0, 'no second gear over the strip');
    });
    check('a colour change sends uniforms only', () => {
        client.reset();
        ctx.settings.set('look', 'sport');
        assert(client.log.length > 0 && client.log.every((m) => m.op === 'uniform'));
    });
    check('km/h: the layout is made again with the km/h scale', () => {
        ctx.settings.set('speedUnit', 'kmh');
        const dial = eng()._pieces().find((p) => p.kind === 'dial');
        assert.strictEqual(dial.params.u_scale[0], 260);
    });
    await sleep(200);
    ctx.settings.set('centre', 'map');
    await sleep(700);
    const mw = path.join(process.env.CLUSTER_INFO_DIR, 'map_window.txt');
    check('Waze centre: the map window for Waze on cluster, the map area on the panel', () => assert.strictEqual(fs.readFileSync(mw, 'utf8'), 'panel 416 120 1088 480\n'));
    ctx.settings.set('centre', 'info');
    await sleep(700);
    check('the readings centre: no map window', () => assert(!fs.existsSync(mw)));
    check('the page draws', () => assert(pages > 0));
    check('warnings only for what this machine lacks (no catalog, no diagnostic link)', () => assert(warns.some((w) => /catalog not readable/.test(w)) && warns.every((w) => /catalog not readable|TASU/.test(w)), JSON.stringify(warns)));
    check('the stock strip\'s time and outside temperature left to the car: its slots show the battery and the gearbox oil', () => {
        const texts = eng()._pieces().filter((p) => p.text !== null).map((p) => p.text);
        assert(texts.some((x) => /^BATT /.test(x)) && texts.some((x) => /^GEARBOX /.test(x)) && !texts.some((x) => /^48°/.test(x)), JSON.stringify(texts));
    });
    // M: the car's radar, listened to once the layout is first shown
    assert(!handlers.DataFrontVehicle, 'no layout with the gap shown yet');
    ctx.settings.set('layout', 'm');
    await sleep(300);
    check('M: the gap to the car ahead, from the car\'s radar, reaches the cluster', () => {
        const declared = [].concat(...Object.keys(SPEC.signals).map((i) => Object.keys(SPEC.signals[i])));
        ['DataFrontVehicle', 'GapVehicleDrivingAhead'].forEach((h) => assert(handlers[h] && declared.indexOf(h) >= 0, h));
    });
    handlers.statusCarSpeed2({ speedVehicleCentreOfGravity: Math.round(72 / 0.015625) });
    handlers.functionalLibraryData({ cruiseCtrlSpeedHUD: 80 });
    handlers.DataFrontVehicle({ frontVehicleGapX: 40 * 16, frontVehicleObjectID: 3 });
    await sleep(200);
    check('M: 40 m at 72 km/h is 2.0 s', () => assert.strictEqual(eng()._pieces().find((p) => p.key === 'gapSec').text.normalize('NFKC'), '2.0 s'));
    const cruiseUp = () => client.layers.get(eng()._pieces().find((p) => p.key === 'accIcon').layer).opts.visible !== false;
    const seen = [];
    for (const set of [0, 90, 0]) { hud = { cruiseCtrlSpeedHUD: set }; await sleep(400); seen.push(cruiseUp()); }
    check('M: the cruise control switched on, then off, shows within 0.4 s on a car that only answers when asked', () => assert.deepStrictEqual(seen, [false, true, false]));
    hud = null;
    handlers.functionalLibraryData({ cruiseCtrlSpeedHUD: 90 });
    await sleep(100);
    const before = cruiseUp();
    handlers.functionalLibraryData({ cruiseCtrlSpeedHUD: 255 });
    await sleep(100);
    check('M: an invalid set speed is off at once, not the last one held on', () => assert.deepStrictEqual([before, cruiseUp()], [true, false]));
    console.log(ok + ' passed');
    process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });

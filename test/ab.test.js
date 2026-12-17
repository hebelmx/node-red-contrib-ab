'use strict';
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert');
const helper = require('node-red-node-test-helper');
const fakePlc = require('./fake-plc');
const abNode = require('../red/ab.js');
const catchNode = require('@node-red/nodes/core/common/25-catch.js');

helper.init(require.resolve('node-red'));

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(check, ms, what) {
    const end = Date.now() + ms;
    while (!check()) {
        if (Date.now() > end) assert.fail('timed out waiting for ' + what);
        await sleep(20);
    }
}

let plc, data, caught;

beforeEach(async () => {
    plc = fakePlc();
    plc.files[7] = Buffer.from([42, 0, 7, 0, 9, 0]);
    data = [];
    caught = [];
    await new Promise((resolve) => helper.startServer(resolve));
});

afterEach(async () => {
    await helper.unload();
    await plc.stop();
    await new Promise((resolve) => helper.stopServer(resolve));
});

async function load(endpoint, input) {
    const flow = [
        { id: 'f', type: 'tab' },
        Object.assign({ id: 'e', type: 'ab endpoint', address: '127.0.0.1', port: String(plc.port), cycletime: '100', vartable: [{ name: 'x', addr: 'N7:0' }] }, endpoint),
        Object.assign({ id: 'i', z: 'f', type: 'ab in', endpoint: 'e', mode: 'single', variable: 'x', diff: true, wires: [['out']] }, input),
        { id: 'c', z: 'f', type: 'catch', scope: null, uncaught: false, wires: [['errors']] },
        { id: 'out', z: 'f', type: 'helper' },
        { id: 'errors', z: 'f', type: 'helper' }
    ];
    await new Promise((resolve) => helper.load([abNode, catchNode], flow, resolve));
    helper.getNode('out').on('input', (msg) => data.push(msg));
    helper.getNode('errors').on('input', (msg) => caught.push(msg));
}

test('reads a variable and only sends changes in diff mode', async () => {
    await plc.start();
    await load();
    await until(() => data.length, 3000, 'a value');
    assert.strictEqual(data[0].payload, 42);
    assert.strictEqual(data[0].topic, 'x');
    await sleep(500);
    assert.strictEqual(data.length, 1);
    plc.files[7][0] = 43;
    await until(() => data.length === 2, 3000, 'the change');
    assert.strictEqual(data[1].payload, 43);
});

test('sends every cycle without diff, and all variables in all mode', async () => {
    await plc.start();
    await load({ vartable: JSON.stringify([{ name: 'x', addr: 'N7:0' }, { name: 'y', addr: 'N7:1' }]) }, { mode: 'all', diff: false });
    await until(() => data.length >= 3, 3000, 'three messages');
    assert.deepStrictEqual({ ...data[2].payload }, { x: 42, y: 7 });
});

test('an array only counts as changed when a value changes', async () => {
    await plc.start();
    await load({ vartable: [{ name: 'x', addr: 'N7:0,3' }] });
    await until(() => data.length, 3000, 'a value');
    assert.deepStrictEqual(data[0].payload, [42, 7, 9]);
    await sleep(500);
    assert.strictEqual(data.length, 1);
});

test('a variable without name uses its address, and any name is allowed', async () => {
    await plc.start();
    await load({ vartable: [{ name: '', addr: 'N7:1' }, { name: 'close', addr: 'N7:0' }, { name: 'error', addr: 'N7:2' }] }, { variable: 'N7:1' });
    await until(() => data.length, 3000, 'a value');
    assert.strictEqual(data[0].payload, 7);
});

test('an invalid address gives a warning and does not stop the others', async () => {
    await plc.start();
    await load({ vartable: [{ name: 'x', addr: 'N7:0' }, { name: 'bad', addr: 'MyTag' }] });
    await until(() => data.length, 3000, 'a value');
    const warnings = helper.log().args.map((a) => a[0]).filter((l) => l.type === 'ab endpoint' && l.level === 30);
    assert.strictEqual(warnings.length, 1);
});

test('flows saved by 0.1.1 ignore the slot', async () => {
    await plc.start();
    await load({ rack: '0', slot: '2' });
    await until(() => data.length, 3000, 'a value');
    assert.strictEqual(plc.requests[0].routed, false);
});

test('backplane routing sends the slot', async () => {
    await plc.start();
    await load({ routing: 'backplane', slot: '3' });
    await until(() => data.length, 3000, 'a value');
    assert.deepStrictEqual(plc.requests[0].path, [1, 0, 1, 3]);
});

test('connects when the PLC comes up after deploy, and Catch gets one error', async () => {
    await plc.start();
    await plc.stop();
    await load();
    await until(() => caught.length, 3000, 'the error');
    plc = Object.assign(fakePlc(), { files: plc.files, port: plc.port });
    await plc.start(plc.port);
    await until(() => data.length, 8000, 'a value');
    assert.strictEqual(caught.length, 1);
});

test('Catch gets one error when the PLC stops answering, and data resumes', async () => {
    await plc.start();
    await load();
    await until(() => data.length, 3000, 'a value');
    plc.answer = false;
    await until(() => caught.length, 8000, 'the error');
    assert.strictEqual(caught[0].error.source.id, 'i');
    await sleep(6000);
    assert.strictEqual(caught.length, 1);
    plc.answer = true;
    plc.files[7][0] = 44;
    await until(() => data.length === 2, 15000, 'data after the outage');
    assert.strictEqual(data[1].payload, 44);
});

test('recovers when the PLC is powered off and on', async () => {
    await plc.start();
    await load();
    await until(() => data.length, 3000, 'a value');
    await plc.stop();
    await until(() => caught.length, 8000, 'the error');
    plc = Object.assign(fakePlc(), { files: plc.files, port: plc.port });
    plc.files[7][0] = 45;
    await plc.start(plc.port);
    await until(() => data.length === 2, 15000, 'data after the outage');
    assert.strictEqual(data[1].payload, 45);
});

test('closes the connection and does not reconnect', async () => {
    await plc.start();
    await load();
    await until(() => data.length, 3000, 'a value');
    const endpoint = helper.getNode('e');
    await helper.unload();
    await sleep(5500);
    assert.strictEqual(plc.sockets.size, 0);
    assert.strictEqual(plc.connections, 1);
    assert.strictEqual(endpoint.events.eventNames().length, 0);
});

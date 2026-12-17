/*
   Copyright 2016 Smart-Tech Controle e Automação

   Licensed under the Apache License, Version 2.0 (the "License");
   you may not use this file except in compliance with the License.
   You may obtain a copy of the License at

       http://www.apache.org/licenses/LICENSE-2.0

   Unless required by applicable law or agreed to in writing, software
   distributed under the License is distributed on an "AS IS" BASIS,
   WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
   See the License for the specific language governing permissions and
   limitations under the License.

   Modified 2016-2026 by Abel Briones / Exxerpro Solutions:
   adapted from node-red-contrib-s7 to Allen-Bradley PLCs.
*/

module.exports = function (RED) {
    "use strict";

    const { EventEmitter } = require('events');
    const { isDeepStrictEqual } = require('util');
    const NodePCCC = require('nodepccc');

    const DEFAULT_PORT = 44818;
    const DEFAULT_CYCLE = 500;
    const MIN_CYCLE = 50;
    const CONNECT_TIMEOUT = 10000;
    const RETRY_DELAY = 5000;
    // nodepccc answers every read, with bad values after a timeout. If it ever
    // doesn't, start polling again after this time.
    const POLL_WATCHDOG = 30000;

    // ---------- ab endpoint ----------

    function createTranslationTable(vartable) {
        const vars = typeof vartable === 'string' ? JSON.parse(vartable || '[]') : (vartable || []);
        const table = new Map();

        vars.forEach(function (elm) {
            const addr = (elm.addr || '').trim();
            // The editor offers the address when a variable has no name
            if (addr) table.set(elm.name || addr, addr);
        });

        return table;
    }

    function getRouting(config) {
        // Flows saved before 0.2.0 have a slot that was never used, so only
        // route when it has been chosen explicitly.
        if (config.routing !== 'backplane') return undefined;
        // Path length in words (2 bytes), backplane port, slot
        return [0x01, 0x00, 0x01, Number(config.slot) || 0];
    }

    // Stops a nodepccc connection for good. Its dropConnection() can leave timers
    // behind that reconnect later.
    function dispose(conn) {
        conn.connectNow = function () {};
        conn.readAllItems = function () {};
        conn.connectionCleanup();
        clearTimeout(conn.resetTimeout);
    }

    function abEndpoint(config) {
        RED.nodes.createNode(this, config);

        const node = this;
        const vars = createTranslationTable(config.vartable);
        const cycletime = Math.max(MIN_CYCLE, Number(config.cycletime) || DEFAULT_CYCLE);
        const params = {
            host: config.address,
            port: Number(config.port) || DEFAULT_PORT,
            routing: getRouting(config)
        };
        // Separate from the node's own events, so variables can have any name
        const events = new EventEmitter();
        events.setMaxListeners(0);

        const oldValues = new Map();
        let conn = null;
        let closed = false;
        let connectTimer, retryTimer, cycleTimer;
        let pollStarted = 0;
        let addressesChecked = false;

        node.events = events;
        node.state = { status: 'unknown', error: null };

        function setStatus(status, error) {
            if (node.state.status === status) return;

            node.state = { status: status, error: error || null };
            if (error && !events.listenerCount('status')) node.error(error);
            events.emit('status', node.state);
        }

        function onValues(anyBad, values) {
            pollStarted = 0;

            if (anyBad) {
                setStatus('badvalues', RED._("ab.error.badvalues"));
                return;
            }

            setStatus('online');
            events.emit('all', values);

            let changed = false;
            Object.keys(values).forEach(function (key) {
                if (oldValues.has(key) && isDeepStrictEqual(oldValues.get(key), values[key])) return;
                changed = true;
                oldValues.set(key, values[key]);
                events.emit('var:' + key, values[key]);
            });
            if (changed) events.emit('all_changed', values);
        }

        function checkAddresses() {
            if (addressesChecked) return;
            addressesChecked = true;
            vars.forEach(function (addr, name) {
                if (!conn.findItem(name)) {
                    node.warn(RED._("ab.error.invalidaddress", { name: name, addr: addr }));
                }
            });
        }

        function poll() {
            if (pollStarted && Date.now() - pollStarted < POLL_WATCHDOG) return;

            const current = conn;
            pollStarted = Date.now();
            current.readAllItems(function (anyBad, values) {
                if (current === conn) onValues(anyBad, values);
            });
            checkAddresses();
        }

        function connect() {
            const current = new NodePCCC({ silent: true });
            conn = current;

            function onConnect(err) {
                if (closed || current !== conn) return;
                clearTimeout(connectTimer);

                if (err) {
                    dispose(current);
                    conn = null;
                    setStatus('offline', RED._("ab.error.onconnect") + (err.message || err));
                    retryTimer = setTimeout(connect, RETRY_DELAY);
                    return;
                }

                // From here on nodepccc reconnects by itself while we keep reading
                setStatus('online');
                current.setTranslationCB(function (name) { return vars.get(name); });
                if (!vars.size) return;
                current.addItems(Array.from(vars.keys()));
                cycleTimer = setInterval(poll, cycletime);
            }

            connectTimer = setTimeout(function () {
                onConnect(new Error(RED._("ab.error.timeout")));
            }, CONNECT_TIMEOUT);

            try {
                current.initiateConnection(params, onConnect);
            } catch (err) {
                onConnect(err);
            }
        }

        node.on('close', function () {
            closed = true;
            clearTimeout(connectTimer);
            clearTimeout(retryTimer);
            clearInterval(cycleTimer);
            if (conn) dispose(conn);
            conn = null;
            events.removeAllListeners();
        });

        connect();
    }
    RED.nodes.registerType("ab endpoint", abEndpoint);

    // ---------- ab in ----------

    function generateStatus(status, val) {
        switch (status) {
            case 'online':
                return {
                    fill: 'green',
                    shape: 'dot',
                    text: typeof val === 'string' || typeof val === 'number' ? String(val) : RED._("ab.endpoint.status.online")
                };
            case 'badvalues':
                return { fill: 'yellow', shape: 'dot', text: RED._("ab.endpoint.status.badvalues") };
            case 'offline':
                return { fill: 'red', shape: 'dot', text: RED._("ab.endpoint.status.offline") };
            default:
                return { fill: 'grey', shape: 'dot', text: RED._("ab.endpoint.status.unknown") };
        }
    }

    function abIn(config) {
        RED.nodes.createNode(this, config);

        const node = this;
        const single = config.mode === 'single';
        const topic = single ? config.variable : '';
        let status, currentVal;

        const endpoint = RED.nodes.getNode(config.endpoint);
        if (!endpoint) {
            node.error(RED._("ab.error.missingconfig"));
            return;
        }

        function onStatus(state) {
            status = state.status;
            node.status(generateStatus(status, currentVal));
            // Passing a message is what makes a Catch node receive the error
            if (state.error) node.error(state.error, { topic: topic });
        }

        function onData(data) {
            currentVal = data;
            node.status(generateStatus(status, currentVal));
            node.send({ payload: data, topic: topic });
        }

        function onAll(values) {
            if (!single) {
                onData(values);
            } else if (config.variable in values) {
                onData(values[config.variable]);
            }
        }

        let event = 'all', listener = onAll;
        if (config.diff) {
            event = single ? 'var:' + config.variable : 'all_changed';
            listener = onData;
        }

        endpoint.events.on('status', onStatus);
        endpoint.events.on(event, listener);
        onStatus(endpoint.state);

        node.on('close', function () {
            endpoint.events.removeListener('status', onStatus);
            endpoint.events.removeListener(event, listener);
        });
    }
    RED.nodes.registerType("ab in", abIn);
};

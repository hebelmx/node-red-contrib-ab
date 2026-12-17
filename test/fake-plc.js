'use strict';
// Minimal PCCC over EtherNet/IP server: answers reads from a table of files.
const net = require('net');

module.exports = function fakePlc() {
    const plc = { files: {}, answer: true, requests: [], connections: 0 };
    const sockets = new Set();

    function reply(socket, req) {
        const routed = req[40] === 0x52;
        const pccc = routed ? 50 : 40;
        const seq = req.readUInt16LE(pccc + 15);
        const size = req[pccc + 18], fileNumber = req[pccc + 19], element = req[pccc + 21];
        plc.requests.push({ routed, path: routed ? [...req.subarray(-4)] : null, fileNumber, element });
        if (!plc.answer) return;

        const data = plc.files[fileNumber].subarray(element * 2, element * 2 + size);
        const body = Buffer.concat([Buffer.from([0xcb, 0, 0, 0, 7, 0, 0, 1, 2, 3, 4, 0x4f, 0, 0, 0]), data]);
        body.writeUInt16LE(seq, 13);
        const head = Buffer.alloc(40);
        head[0] = 0x6f;
        head.writeUInt16LE(16 + body.length, 2);
        req.copy(head, 4, 4, 8);
        head[30] = 2;
        head[36] = 0xb2;
        head.writeUInt16LE(body.length, 38);
        socket.write(Buffer.concat([head, body]));
    }

    const server = net.createServer(function (socket) {
        plc.connections++;
        sockets.add(socket);
        socket.on('error', () => {});
        socket.on('close', () => sockets.delete(socket));
        let pending = Buffer.alloc(0);
        socket.on('data', function (chunk) {
            pending = Buffer.concat([pending, chunk]);
            while (pending.length >= 24 && pending.length >= 24 + pending.readUInt16LE(2)) {
                const req = pending.subarray(0, 24 + pending.readUInt16LE(2));
                pending = pending.subarray(req.length);
                if (req[0] === 0x65) {
                    const session = Buffer.from(req);
                    session.writeInt32LE(0x1234, 4);
                    socket.write(session);
                } else {
                    reply(socket, req);
                }
            }
        });
    });

    plc.sockets = sockets;
    plc.start = (port) => new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port || 0, '127.0.0.1', () => { plc.port = server.address().port; resolve(); });
    });
    plc.stop = () => new Promise((resolve) => {
        if (!server.listening) return resolve();
        server.close(resolve);
        sockets.forEach((s) => s.destroy());
    });
    return plc;
};

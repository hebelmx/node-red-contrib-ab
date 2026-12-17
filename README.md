node-red-contrib-ab
=====================
[![Test](https://github.com/hebelmx/node-red-contrib-ab/actions/workflows/test.yml/badge.svg)](https://github.com/hebelmx/node-red-contrib-ab/actions/workflows/test.yml)

A Node-RED node to read data from Allen-Bradley PLCs, using PCCC over EtherNet/IP.

Install
-----------

Run the following command in your Node-RED user directory - typically `~/.node-red`

        npm install node-red-contrib-ab

Supported PLCs
-----------

| PLC | Routing |
|---|---|
| SLC 5/05, MicroLogix | Direct |
| ControlLogix, some CompactLogix | Through backplane, with the slot of the CPU |

In CompactLogix and ControlLogix, map your tags to a file number with *Map PLC5/SLC Messages* in Studio 5000, then read them as `N7:0`, `F8:0`, etc.

Support comes from the nodepccc library. See [its README](https://github.com/plcpeople/nodepccc) for the address format and tested hardware.

Errors
-----------

When the PLC cannot be reached or read, `ab in` reports one error per outage. Use a Catch node to handle it; the text is in `msg.error.message`. Use a Status node to know when the PLC is back.

Upgrading from 0.1.1
-----------

The slot was ignored in 0.1.1, so existing flows keep using direct routing. If your PLC needs a slot, open the PLC configuration and choose *Through backplane*.

Limitations
-----------

* Only read operations are implemented
* Logix tags cannot be read by name ([#9](https://github.com/hebelmx/node-red-contrib-ab/issues/9))

Credits
-----------

Based on [node-red-contrib-s7](https://github.com/st-one-io/node-red-contrib-s7) by Smart-Tech and [nodepccc](https://github.com/plcpeople/nodepccc) by plcpeople.

License
-----------
Copyright 2016 Smart-Tech Controle e Automação, 2016-2026 Exxerpro Solutions, [Apache 2.0 license](LICENSE).

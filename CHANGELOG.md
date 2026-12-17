Version: 0.2.0
------------
- [BUGFIX] Errors can be handled with a Catch node, once per outage (#1)
- [BUGFIX] Keep trying to connect if the PLC is off at deploy (#2)
- [FEATURE] Routing through the backplane to a slot. Existing flows stay on direct routing (#3)
- [BUGFIX] Default port is 44818. Host names are accepted (#4)
- [BUGFIX] Unnamed variables work, invalid addresses give a warning, and arrays only count as changed when they change (#5)
- [BUGFIX] Polls no longer overlap, and listeners are removed on close (#6)
- [CHANGE] Requires Node.js 18 and Node-RED 3 or later

Version: 0.1.1
------------
- [BUGFIX] Fix require of EventEmitter (#1)

Version: 0.1.0
------------
- Initial release

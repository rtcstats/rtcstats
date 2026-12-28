This is part of the [monorepo](https://github.com/rtcstats/rtcstats) for rtcstats-js
(clientside monitoring), rtcstats-server (serverside dump collection) and the updated
dump-importer (supporting rtcstats and webrtc-internals formats).

It is part of a bigger offering that includes [rtcstats.com](https://rtcstats.com),
the hosted WebRTC observability service that reads collected dumps and returns Observations,
an Experience Score, and a plain-English AI summary of what went wrong on the call.

For a complete reference of every getStats() metric rtcstats collects and analyzes, see
the [WebRTC Stats Reference](https://rtcstats.com/kb/webrtc-stats-reference-page).

## Why rtcStats is built this way

rtcStats keeps collecting session data, storing it, and analyzing it separate. The
first two are open source and run in your stack. The third is optional and yours to
trigger.

- **Collection is a client SDK you control.** `rtcstats-js` runs in your client and
  streams a dump of what WebRTC is doing to a server you run.
- **Storage runs on your infrastructure.** `rtcstats-server` receives the stream and
  writes each dump to your own storage. Session data lands and lives in your stack.
- **Analysis is the layer you opt into.** You choose which stored dumps to send to
  rtcstats.com: a random sample, per-user, per-region, a single dump when one call
  goes bad, or none at all. rtcstats.com returns Observations, an Experience Score,
  and a plain-English summary of what went wrong. It is the layer above
  `webrtc-internals`, not a replacement for it.

Send what you want, keep the rest.

Start at https://rtcstats.com

# rtcstats-js: A Javascript client SDK for monitoring WebRTC

The Javascript SDK provides low-level logging on peerconnection API calls and periodic getStats calls for analytics/debugging purposes.
It was designed to add a negligible overhead to the application’s performance with minimal integration efforts and remains
inspired by chrome's [webrtc-internals](https://bloggeek.me/webrtc-internals/) page.

This repository is the current iteration of the [2015 rtcstats.js](https://github.com/fippo/rtcstats). The principle is still the same:
* Transparent integration by overriding RTCPeerConnection et al with techniques used by adapter.js
* Trace all RTCPeerConnection and getUserMedia API calls and events.
* Send them to a server over Websocket.

## Agent setup

To let a coding agent (Claude Code, Cursor, Codex, ...) add rtcstats-js to your app, give it this prompt:
```
Add WebRTC monitoring with rtcstats-js to this app. Fetch and follow
https://raw.githubusercontent.com/rtcstats/rtcstats/main/skills/rtcstats-js-setup/SKILL.md
Use only @rtcstats/rtcstats-js; do not use the legacy fippo/rtcstats or jitsi/rtcstats APIs.
Ask me for the rtcstats-server URL, do not invent one.
```

## Usage

The main rtcstats.js exports a number of methods that facilitate this:
* `WebSocketTrace` instantiates a trace function that is passed to the other methods. It connects to a server over WebSocket.
* `wrapRTCPeerConnection` wraps RTCPeerConnection and related APIs on the supplied `window`
  object and generates traces using the supplied `trace` method.
* `wrapGetUserMedia` and `wrapEnumerateDevices` do the same for the `getUserMedia`/`getDisplayMedia`,
  `enumerateDevices` and related APIs such as MediaStreamTracks and HTMLVideoElement.
* `wrapSetSinkId` does the same for HTMLMediaElement's `setSinkId` method which changes the audio output device.

Typical usage looks like this:
```
import {wrapRTCStatsWithDefaultOptions} from '@rtcstats/rtcstats-js';

// Instantiate a trace function, using the helper with default options.
// See the example for a more fine-grained approach to wrapping.
const trace = wrapRTCStatsWithDefaultOptions();

// Connect to the rtcstats-server instance.
trace.connect('ws://localhost:8080' + window.location.pathname);

const pc = new RTCPeerConnection();
```

### Nondefault options

### Counting reloads

rtcstats-js can count the number of times a user has reloaded the page by looking at the sessionStorage.
If enabled with
```
const trace = new WebSocketTrace({countReloads: true});
```
this will read the key `rtcstatsReloadCount` from session storage, increment it and write it back.

Reloading the page in the middle of a call is a last resort often used by users when something goes
really wrong. This feature does not count actual page reloads which would require more DOM event
listeners but the number of times the trace function has been instantiated which should be once
per page load.

### Excluding device labels

Device labels can contain personal names such as "rtcstats's device".
rtcstats-js can replace them with empty strings when enabled with
```
const trace = wrapRTCStatsWithDefaultOptions({getStatsInterval: 1000, excludeDeviceLabels: true});
```
When wrapping individually, pass `{excludeDeviceLabels: true}` as the third argument to
`wrapRTCPeerConnection`, `wrapGetUserMedia` and `wrapEnumerateDevices`.

Labels are then excluded from
* the `getUserMedia` and `getDisplayMedia` results,
* the `enumerateDevices` result and
* the tracks passed to `addTrack`, `addTransceiver` and `replaceTrack`.

Note that this reduces visibility into problems with specific camera and microphone models.
In particular the USB vendor and product id at the end of the label, e.g. `(046d:085e)` in
"Logitech BRIO (046d:085e)", is no longer available for analysis.

### Obfuscating IP addresses

To obfuscate IP addresses before they are sent, pass a function as
`obfuscateAddressCallback`. Unless you need something stricter, use
`obfuscateAddress` which rtcstats-server also uses for `obfuscateIpAddresses`:
```
import {wrapRTCStatsWithDefaultOptions} from '@rtcstats/rtcstats-js';
import {obfuscateAddress} from '@rtcstats/rtcstats-shared/address-obfuscator.js';

const trace = wrapRTCStatsWithDefaultOptions({
    getStatsInterval: 1000,
    obfuscateAddressCallback: obfuscateAddress,
});
```

See also `obfuscateAddress` from
[address-obfuscator.js](../rtcstats-shared/address-obfuscator.js).

A custom function must follow the same contract as `obfuscateAddress`:
* it is called with `(method, args)` for every event,
* it must change the arguments in place, in particular the event data
  in `args[2]`,
* obfuscated addresses end in `x` so that rtcstats-server can recognize
  them and e.g. avoid doing geolookups.

### Tracing custom events
Sometimes you may want to send your own events to RTCStats to have them all in one dump file.
This can be accomplished with the `trace` function as well. The method signature for this is
```
trace(method name, e.g. `:userRating`,
      peerconnection object to associate with or null if not associated,
      javascript object with data or string)
```

* The first argument is the method name MUST start with a colon (`:`) to avoid conflicts with any method names that rtcstats-js and rtcstats-server use internally.
* If the event is to be associated with a particular RTCPeerConnection, pass that connection as the second argument.
  If it is not, e.g. for an end-of-call user rating, pass `null`.
* The third argument can be a Javascript string or object which will be encoded using JSON when sent to the server. If there is no additional data, pass `null`.
* The trace function will internally add a timestamp to the event.
* rtcstats-server will not process such events by default.
* A dump-importer should still display a generic rendering of the event.
* Compression should not be used for custom methods.

### Using a JWT to connect to rtcstats-server
See [the server README](https://github.com/rtcstats/rtcstats/blob/main/packages/rtcstats-server/README.md) for how to
generate JWT token with information about the user, session and conference.

If the server is configured to require an authorization token, the websocket will
be closed with a 1008 policy-violation error which can be seen when configuring the logging callback:
```
const trace = new WebSocketTrace({log: console.warn.bind(console)});
```

### Bundling
To bundle rtcstats-js including its dependencies, use
```
npx webpack --entry ./packages/rtcstats-js/rtcstats.js --output-path ./packages/rtcstats-js/dist --output-filename rtcstats.bundle.js --mode production --output-library rtcstats
```
then include the resulting bundle which is exported as the global `rtcstats` object:
```
<script type="text/javascript" src="rtcstats.bundle.js"></script>
<script type="text/javascript">
const trace = rtcstats.wrapRTCStatsWithDefaultOptions();
// Do something.
</script>
```

### Ending a session
RTCStats sessions create a single dump file for every websocket connection. For long-running pages it may be required
to close the websocket when a "session" is done and reconnect (possibly with a new JWT):
```
trace.connect('ws://localhost:8080/?rtcstats-token=token-1');
// Do something
trace.close()

// Reconnect.
trace.connect('ws://localhost:8080/?rtcstats-token=token-2');
```
Note that RTCStats is not keeping track of whether all RTCPeerConnections have been closed and track  from getUserMedia/getDisplayMedia
have been stopped.

### See also
* the [end-to-end example](/example/) in `example/` directory and
* the (internal) API docs [here](docs/index.md) - note that these may not be fully up-to-date.
* the [WebRTC Stats Reference](https://rtcstats.com/kb/webrtc-stats-reference-page) which tells you what each getStats() metric means, expected values, and common issues.

## Privacy considerations

rtcstats-js records what the WebRTC and media APIs expose, with little filtering.
Dumps should be treated as personal data, with access control and retention to match.
In particular, a dump may contain:

* **IP addresses.** ICE candidates in the SDP, `onicecandidate` events and the
  getStats candidate stats contain the local, server-reflexive and relay addresses
  of the client as well as the addresses of the remote peer(s). These are the same
  addresses the application already sends through its signaling server:
  browsers hide local addresses behind mDNS names unless the page has
  camera or microphone permission and do not expose the addresses of remote
  peer-reflexive candidates in getStats.
  rtcstats-server obfuscates them before storing the dump (`obfuscateIpAddresses`,
  enabled by default) by keeping only the first three parts of IPv4 and IPv6 addresses,
  e.g. `192.168.0.x`. Addresses of TURN servers are kept.
  Storing them for diagnostics is a different purpose than signaling, so even
  obfuscated they should be covered by the application's privacy policy.
* **Device labels and identifiers.** `enumerateDevices` results and track labels
  are serialized. Labels can contain personal names (e.g. "rtcstats's device").
  See [Excluding device labels](#excluding-device-labels) for how to remove them.
  `deviceId` and `groupId` are stable per-origin identifiers that can be used
  to recognize the same device across sessions, and they also appear in
  `getUserMedia` constraints.
* **Client characteristics.** The user agent data, number of CPU cores, device memory,
  screen and window size are collected, which together contribute to fingerprinting.
* **TURN usernames.** TURN credentials are removed from the RTCConfiguration but the
  `username` is kept. TURN usernames may embed a user identifier.
* **Application-provided data.** Custom trace events, data channel labels and the
  information in the JWT (user, session and conference identifiers) are stored as given.

In addition the server sees the client's IP address and request headers such as the
`User-Agent` and `Origin` when the WebSocket connects, like any other HTTP server.
The IP address is obfuscated the same way before it is stored.

rtcstats-js does not record media or data channel contents.

The optional reload counter (`countReloads`) writes to `sessionStorage` which may
be relevant for consent requirements.

import {
    detectRTCStatsDump,
    detectWebRTCInternalsDump,
    internalsToRtcstats,
    maybeUncompressDump,
    readDump,
    readRTCStatsDump,
    readWebRTCInternalsDump,
    extractTracks,
} from '../dump.js';

describe('RTCStats dump', () => {
    describe('format detection', () => {
        it('detects the RTCStats format', async () => {
            const blob = new Blob(['RTCStatsDump\n']);
            expect(await detectRTCStatsDump(blob)).to.equal(true);
            expect(await detectWebRTCInternalsDump(blob)).to.equal(false);
        });
    });

    describe('reading', () => {
        it('reads a minimal sample dump', async () => {
            const blob = new Blob(['RTCStatsDump\n' +
                                  JSON.stringify({fileFormat: 3}) + '\n' +
                                  JSON.stringify(['close',null,1001,1]) + '\n'
            ]);
            const result = await readRTCStatsDump(blob);
            expect(result).to.deep.equal({
                fileFormat: 3,
                peerConnections: {null: [{
                    extra: [],
                    time: new Date(1),
                    timestamp: 1,
                    type: 'close',
                    value: 1001
                }]},
                eventSizes: {
                    null: [{
                        method: 'close',
                        x: 1,
                        y: 21,
                    }],
                },
            });
        });

        it('lists the client-level connection first', async () => {
            const blob = new Blob(['RTCStatsDump\n' +
                JSON.stringify({fileFormat: 3}) + '\n' +
                JSON.stringify(['create', 'PC_0', {}, 1]) + '\n' +
                JSON.stringify(['navigator.mediaDevices.getUserMedia', null, {audio: true}, 1]) + '\n'
            ]);
            const result = await readRTCStatsDump(blob);
            expect(Object.keys(result.peerConnections)).to.deep.equal(['null', 'PC_0']);
        });

        it('ignores other formats', async () => {
            const blob = new Blob(['Not an RTCStatsDump\n']);
            const result = await readRTCStatsDump(blob);
            expect(result).to.equal(undefined);
        });

        it('ignores non-JSON on the second line', async () => {
            const blob = new Blob(['RTCStatsDump\nabc\n']);
            const result = await readRTCStatsDump(blob);
            expect(result).to.equal(undefined);
        });

        it('ignores non-objects on the second line', async () => {
            const blob = new Blob(['RTCStatsDump\n[]\n']);
            const result = await readRTCStatsDump(blob);
            expect(result).to.equal(undefined);
        });

        it('ignores empty lines', async () => {
            const blob = new Blob(['RTCStatsDump\n' + JSON.stringify({fileFormat: 3}) + '\n\n']);
            const result = await readRTCStatsDump(blob);
            expect(result).to.deep.equal({
                fileFormat: 3,
                peerConnections: {},
                eventSizes: {},
            });
        });
        it('ignores non-JSON after the second line', async () => {
            const blob = new Blob(['RTCStatsDump\n{}\nabc\n']);
            const result = await readRTCStatsDump(blob);
            expect(result).to.equal(undefined);
        });

        it('ignores non-arrays after the second line', async () => {
            const blob = new Blob(['RTCStatsDump\n{\"fileFormat\": 3}\n"abc"\n']);
            const result = await readRTCStatsDump(blob);
            expect(result).to.deep.equal({
                fileFormat: 3,
                peerConnections: {},
                eventSizes: {},
            });
        });

        it('reads a dump with getStats', async () => {
            const blob = new Blob(['RTCStatsDump\n' +
                JSON.stringify({fileFormat: 3}) + '\n' +
                JSON.stringify(['create','1',{},1]) + '\n' +
                JSON.stringify(['getStats','1',{},1]) + '\n' +
                JSON.stringify(['close','1',1001,1]) + '\n'
            ]);
            const result = await readRTCStatsDump(blob);
            expect(result).to.deep.equal({
                fileFormat: 3,
                peerConnections: {1: [{
                    extra: [],
                    time: new Date(1),
                    timestamp: 1,
                    type: 'create',
                    value: {},
                }, {
                    extra: [],
                    time: new Date(2),
                    timestamp: 2,
                    type: 'getStats',
                    value: {},
                }, {
                    extra: [],
                    time: new Date(3),
                    timestamp: 3,
                    type: 'close',
                    value: 1001,
                }]},
                eventSizes: {1: [{
                    method: 'create', x: 1, y: 19,
                }, {
                    method: 'getStats', x: 2, y: 21,
                }, {
                    method: 'close', x: 3, y: 20,
                }]},
            });
        });

        it('reads a dump with compressed sdp', async () => {
            const blob = new Blob(['RTCStatsDump\n' +
                JSON.stringify({fileFormat: 3}) + '\n' +
                JSON.stringify(['create','1',{},1]) + '\n' +
                JSON.stringify(['createOfferOnSuccess','1',{type: 'offer', sdp: 'v=0\r\n'},1]) + '\n' +
                JSON.stringify(['setLocalDescription','1',{type: 'offer', sdp: 'v=\r\n'},1]) + '\n' +
                JSON.stringify(['createOfferOnSuccess','1',{type: 'offer', sdp: 'v=\r\n'},1]) + '\n' +
                JSON.stringify(['setLocalDescription','1',null,1]) + '\n'
            ]);
            const result = await readRTCStatsDump(blob);
            expect(result).to.deep.equal({
                fileFormat: 3,
                peerConnections: {1: [{
                    extra: [],
                    time: new Date(1),
                    timestamp: 1,
                    type: 'create',
                    value: {},
                }, {
                    extra: [],
                    time: new Date(2),
                    timestamp: 2,
                    type: 'createOfferOnSuccess',
                    value: {type: 'offer', sdp: 'v=0\r\n'},
                }, {
                    extra: [],
                    time: new Date(3),
                    timestamp: 3,
                    type: 'setLocalDescription',
                    value: {type: 'offer', sdp: 'v=0\r\n'},
                }, {
                    extra: [],
                    time: new Date(4),
                    timestamp: 4,
                    type: 'createOfferOnSuccess',
                    value: {type: 'offer', sdp: 'v=0\r\n'},
                }, {
                    extra: [],
                    time: new Date(5),
                    timestamp: 5,
                    type: 'setLocalDescription',
                    value: null,
                }]},
                eventSizes: {1: [{
                    method: 'create', x: 1, y: 19,
                }, {
                    method: 'createOfferOnSuccess', x: 2, y: 63,
                }, {
                    method: 'setLocalDescription', x: 3, y: 61,
                }, {
                    method: 'createOfferOnSuccess', x: 4, y: 62,
                }, {
                    method: 'setLocalDescription', x: 5, y: 34,
                }]},
            });
        });

        // Chrome's own rtcstats writer JSON-encodes state-change values.
        // Frames taken from a real dump, connection 18-4.
        describe('state changes written by Chrome', () => {
            const chromeDump = ['RTCStatsDump\n' +
                JSON.stringify({fileFormat: 3}) + '\n' +
                '["onsignalingstatechange","18-4","\\"have-local-offer\\"",1]\n' +
                '["onicegatheringstatechange","18-4","\\"gathering\\"",1]\n' +
                '["oniceconnectionstatechange","18-4","\\"checking\\"",1]\n' +
                '["onconnectionstatechange","18-4","\\"connecting\\"",1]\n' +
                '["oniceconnectionstatechange","18-4","\\"connected\\"",1]\n' +
                '["onconnectionstatechange","18-4","\\"connected\\"",1]\n'
            ];

            it('unwraps the JSON-encoded state', async () => {
                const result = await readRTCStatsDump(new Blob(chromeDump));
                expect(result.peerConnections['18-4'].map(e => e.value)).to.deep.equal([
                    'have-local-offer', 'gathering', 'checking', 'connecting', 'connected', 'connected',
                ]);
            });

            it('leaves bare state values written by rtcstats-js alone', async () => {
                const blob = new Blob(['RTCStatsDump\n' +
                    JSON.stringify({fileFormat: 3}) + '\n' +
                    JSON.stringify(['oniceconnectionstatechange', 'PC_0', 'checking', 1]) + '\n' +
                    JSON.stringify(['onconnectionstatechange', 'PC_0', 'connected', 1]) + '\n'
                ]);
                const result = await readRTCStatsDump(blob);
                expect(result.peerConnections['PC_0'].map(e => e.value))
                    .to.deep.equal(['checking', 'connected']);
            });

            it('leaves quoted values that are not state names alone', async () => {
                const blob = new Blob(['RTCStatsDump\n' +
                    JSON.stringify({fileFormat: 3}) + '\n' +
                    JSON.stringify(['createOfferOnFailure', 'PC_0', '"NotSupportedError"', 1]) + '\n'
                ]);
                const result = await readRTCStatsDump(blob);
                expect(result.peerConnections['PC_0'][0].value).to.equal('"NotSupportedError"');
            });
        });
    });

    describe('extractTracks', () => {
        it('extracts from addTrack', async () => {
            const blob = new Blob([
                'RTCStatsDump\n',
                JSON.stringify({fileFormat: 3}) + '\n',
                JSON.stringify(['addTrack','1',['audio','trackId','trackLabel','streamId'],1]) + '\n',
                JSON.stringify(['getStats','1',{
                    7: {type:'outbound-rtp', mediaSourceId: '8'},
                    8: {type: 'media-source', trackIdentifier: 'trackId'}
                },1]) + '\n',
            ]);
            const result = await readRTCStatsDump(blob);
            const trackInfo = await extractTracks(result.peerConnections['1']);
            expect(trackInfo).to.deep.equal([{
                direction: 'outbound',
                id: 'trackId',
                kind: 'audio',
                label: 'trackLabel',
                startTime: 1,
                statsId: '7',
                streams: [ 'streamId' ],
            }]);
        });
        it('extracts from addTransceiver', async () => {
            const blob = new Blob([
                'RTCStatsDump\n',
                JSON.stringify({fileFormat: 3}) + '\n',
                JSON.stringify(['addTransceiver','1',[['audio','trackId','trackLabel'],{streams:['streamId']}],1]) + '\n',
                JSON.stringify(['getStats','1',{
                    7: {type:'outbound-rtp', mediaSourceId: '8'},
                    8: {type: 'media-source', trackIdentifier: 'trackId'}
                },1]) + '\n',
                JSON.stringify(['getStats','1',{
                    7: {type:'outbound-rtp', mediaSourceId: '8'},
                    8: {type: 'media-source', trackIdentifier: 'trackId'}
                },1]) + '\n',
            ]);
            const result = await readRTCStatsDump(blob);
            const trackInfo = await extractTracks(result.peerConnections['1']);
            expect(trackInfo).to.deep.equal([{
                direction: 'outbound',
                id: 'trackId',
                kind: 'audio',
                label: 'trackLabel',
                startTime: 1,
                statsId: '7',
                streams: [ 'streamId' ],
            }]);
        });
        it('extracts from addTransceiver and replaceTrack', async () => {
            const blob = new Blob(['RTCStatsDump\n',
                JSON.stringify({fileFormat: 3}) + '\n',
                JSON.stringify(['addTransceiver','1',['audio'],1]) + '\n',
                JSON.stringify(['getStats','1',{
                    7: {type:'outbound-rtp'},
                },1]) + '\n',
                JSON.stringify(['replaceTrack','1',[null, ['audio', 'trackId', 'trackLabel']],1]) + '\n',
            ]);
            const result = await readRTCStatsDump(blob);
            const trackInfo = await extractTracks(result.peerConnections['1']);
            expect(trackInfo).to.deep.equal([{
                direction: 'outbound',
                id: 'trackId',
                kind: 'audio',
                label: 'trackLabel',
                startTime: 3,
                streams: [],
                // statsId: '7',
            }]);
        });
        it('extracts from ontrack', async () => {
            const blob = new Blob([
                'RTCStatsDump\n',
                JSON.stringify({fileFormat: 3}) + '\n',
                JSON.stringify(['ontrack','1',['audio','trackId','trackId','streamId'],1]) + '\n',
                JSON.stringify(['getStats','1',{
                    7: {type:'inbound-rtp', trackIdentifier: 'trackId'},
                },1]) + '\n',
            ]);
            const result = await readRTCStatsDump(blob);
            const trackInfo = await extractTracks(result.peerConnections['1']);
            expect(trackInfo).to.deep.equal([{
                direction: 'inbound',
                id: 'trackId',
                kind: 'audio',
                label: 'trackId',
                startTime: 1,
                statsId: '7',
                streams: [ 'streamId' ],
            }]);
        });
        it('extracts from chromes transceiverAdded (addTrack)', async () => {
            const blob = new Blob(['RTCStatsDump\n',
                JSON.stringify({fileFormat: 3}) + '\n',
                JSON.stringify(['transceiverAdded','1',{
                    reason: 'addTrack',
                    kind: 'audio',
                    sender: {
                        track: 'trackId',
                        streams: [],
                    },
                },1]) + '\n',
                JSON.stringify(['getStats','1',{
                    7: {type:'outbound-rtp', mediaSourceId: '8'},
                    8: {type: 'media-source', trackIdentifier: 'trackId'}
                },1]) + '\n',
            ]);
            const result = await readRTCStatsDump(blob);
            const trackInfo = await extractTracks(result.peerConnections['1']);
            expect(trackInfo).to.deep.equal([{
                direction: 'outbound',
                id: 'trackId',
                kind: 'audio',
                label: 'trackId',
                startTime: 1,
                streams: [],
                statsId: '7',
            }]);
        });

        it('extracts from chromes transceiverAdded (addTransceiver)', async () => {
            const blob = new Blob(['RTCStatsDump\n',
                JSON.stringify({fileFormat: 3}) + '\n',
                JSON.stringify(['transceiverAdded','1',{
                    reason: 'addTransceiver',
                    kind: 'audio',
                    sender: {
                        track: 'trackId',
                        streams: [],
                    },
                },1]) + '\n',
                JSON.stringify(['getStats','1',{
                    7: {type:'outbound-rtp', mediaSourceId: '8'},
                    8: {type: 'media-source', trackIdentifier: 'trackId'}
                },1]) + '\n',
            ]);
            const result = await readRTCStatsDump(blob);
            const trackInfo = await extractTracks(result.peerConnections['1']);
            expect(trackInfo).to.deep.equal([{
                direction: 'outbound',
                id: 'trackId',
                kind: 'audio',
                label: 'trackId',
                startTime: 1,
                streams: [],
                statsId: '7',
            }]);
        });
        it('extracts from chromes transceiverAdded (setRemoteDescription)', async () => {
            const blob = new Blob(['RTCStatsDump\n',
                JSON.stringify({fileFormat: 3}) + '\n',
                JSON.stringify(['transceiverAdded','1',{
                    reason: 'setRemoteDescription',
                    kind: 'audio',
                    receiver: {
                        track: 'trackId',
                        streams: ['streamId'],
                    },
                },1]) + '\n',
                JSON.stringify(['getStats','1',{
                    7: {type:'inbound-rtp', trackIdentifier: 'trackId'},
                },1]) + '\n',
            ]);
            const result = await readRTCStatsDump(blob);
            const trackInfo = await extractTracks(result.peerConnections['1']);
            expect(trackInfo).to.deep.equal([{
                direction: 'inbound',
                id: 'trackId',
                kind: 'audio',
                label: 'trackId',
                startTime: 1,
                statsId: '7',
                streams: [ 'streamId' ],
            }]);
        });
        it('extracts from chromes transceiverModified once it receives', async () => {
            const blob = new Blob(['RTCStatsDump\n',
                JSON.stringify({fileFormat: 3}) + '\n',
                JSON.stringify(['transceiverAdded','1',{
                    reason: 'addTrack',
                    kind: 'audio',
                    sender: {
                        track: 'localTrackId',
                        streams: [],
                    },
                    receiver: {
                        track: 'trackId',
                        streams: [],
                    },
                    currentDirection: null,
                },1]) + '\n',
                JSON.stringify(['transceiverModified','1',{
                    reason: 'setRemoteDescription',
                    kind: 'audio',
                    receiver: {
                        track: 'trackId',
                        streams: ['streamId'],
                    },
                    currentDirection: 'sendrecv',
                },2]) + '\n',
                JSON.stringify(['transceiverModified','1',{
                    reason: 'setLocalDescription',
                    kind: 'audio',
                    receiver: {
                        track: 'trackId',
                        streams: ['streamId'],
                    },
                    currentDirection: 'sendrecv',
                },3]) + '\n',
                JSON.stringify(['getStats','1',{
                    7: {type:'inbound-rtp', trackIdentifier: 'trackId'},
                },4]) + '\n',
            ]);
            const result = await readRTCStatsDump(blob);
            const trackInfo = await extractTracks(result.peerConnections['1']);
            expect(trackInfo.filter(info => info.direction === 'inbound')).to.deep.equal([{
                direction: 'inbound',
                id: 'trackId',
                kind: 'audio',
                label: 'trackId',
                startTime: 3,
                statsId: '7',
                streams: [ 'streamId' ],
            }]);
        });
        it('ignores chromes transceiverModified while it does not receive', async () => {
            const blob = new Blob(['RTCStatsDump\n',
                JSON.stringify({fileFormat: 3}) + '\n',
                JSON.stringify(['transceiverModified','1',{
                    reason: 'setRemoteDescription',
                    kind: 'audio',
                    receiver: {
                        track: 'trackId',
                        streams: [],
                    },
                    currentDirection: 'sendonly',
                },1]) + '\n',
            ]);
            const result = await readRTCStatsDump(blob);
            const trackInfo = await extractTracks(result.peerConnections['1']);
            expect(trackInfo).to.deep.equal([]);
        });
        it('deduplicates transceiverAdded after ontrack', async () => {
            const blob = new Blob([
                'RTCStatsDump\n',
                JSON.stringify({fileFormat: 3}) + '\n',
                JSON.stringify(['ontrack','1',['audio','trackId','remote audio','streamId'],1]) + '\n',
                JSON.stringify(['transceiverAdded','1',{
                    reason: 'setRemoteDescription',
                    kind: 'audio',
                    receiver: {
                        track: 'trackId',
                        streams: ['streamId'],
                    },
                },1]) + '\n',
                JSON.stringify(['getStats','1',{
                    7: {type:'inbound-rtp', trackIdentifier: 'trackId'},
                },1]) + '\n',
            ]);
            const result = await readRTCStatsDump(blob);
            const trackInfo = await extractTracks(result.peerConnections['1']);
            expect(trackInfo).to.deep.equal([{
                direction: 'inbound',
                id: 'trackId',
                kind: 'audio',
                label: 'remote audio',
                startTime: 1,
                statsId: '7',
                streams: [ 'streamId' ],
            }]);
        });
        it('deduplicates ontrack after transceiverAdded', async () => {
            const blob = new Blob([
                'RTCStatsDump\n',
                JSON.stringify({fileFormat: 3}) + '\n',
                JSON.stringify(['transceiverAdded','1',{
                    reason: 'setRemoteDescription',
                    kind: 'audio',
                    receiver: {
                        track: 'trackId',
                        streams: ['streamId'],
                    },
                },1]) + '\n',
                JSON.stringify(['ontrack','1',['audio','trackId','remote audio','streamId'],1]) + '\n',
                JSON.stringify(['getStats','1',{
                    7: {type:'inbound-rtp', trackIdentifier: 'trackId'},
                },1]) + '\n',
            ]);
            const result = await readRTCStatsDump(blob);
            const trackInfo = await extractTracks(result.peerConnections['1']);
            expect(trackInfo).to.deep.equal([{
                direction: 'inbound',
                id: 'trackId',
                kind: 'audio',
                label: 'trackId',
                startTime: 1,
                statsId: '7',
                streams: [ 'streamId' ],
            }]);
        });
        const simulcastStats = (trackId) => ({
            7: {type: 'outbound-rtp', rid: 'q', mediaSourceId: '10'},
            8: {type: 'outbound-rtp', rid: 'h', mediaSourceId: '10'},
            9: {type: 'outbound-rtp', rid: 'f', mediaSourceId: '10'},
            10: {type: 'media-source', trackIdentifier: trackId},
        });
        const simulcastTrack = {
            direction: 'outbound',
            id: 'trackId',
            kind: 'video',
            label: 'trackLabel',
            startTime: 1,
            streams: [ 'streamId' ],
        };
        it('extracts one entry per simulcast layer', async () => {
            const blob = new Blob([
                'RTCStatsDump\n',
                JSON.stringify({fileFormat: 3}) + '\n',
                JSON.stringify(['addTransceiver','1',[['video','trackId','trackLabel'],{streams:['streamId']}],1]) + '\n',
                JSON.stringify(['getStats','1',simulcastStats('trackId'),2]) + '\n',
            ]);
            const result = await readRTCStatsDump(blob);
            const trackInfo = await extractTracks(result.peerConnections['1']);
            expect(trackInfo).to.deep.equal([
                {...simulcastTrack, statsId: '7'},
                {...simulcastTrack, statsId: '8'},
                {...simulcastTrack, statsId: '9'},
            ]);
        });
        it('does not duplicate simulcast layers across getStats', async () => {
            const blob = new Blob([
                'RTCStatsDump\n',
                JSON.stringify({fileFormat: 3}) + '\n',
                JSON.stringify(['addTransceiver','1',[['video','trackId','trackLabel'],{streams:['streamId']}],1]) + '\n',
                JSON.stringify(['getStats','1',simulcastStats('trackId'),2]) + '\n',
                JSON.stringify(['getStats','1',simulcastStats('trackId'),3]) + '\n',
            ]);
            const result = await readRTCStatsDump(blob);
            const trackInfo = await extractTracks(result.peerConnections['1']);
            expect(trackInfo.map(info => info.statsId)).to.deep.equal(['7', '8', '9']);
        });
        it('keeps simulcast layers on the original track after replaceTrack', async () => {
            const blob = new Blob([
                'RTCStatsDump\n',
                JSON.stringify({fileFormat: 3}) + '\n',
                JSON.stringify(['addTransceiver','1',[['video','trackId','trackLabel'],{streams:['streamId']}],1]) + '\n',
                JSON.stringify(['getStats','1',simulcastStats('trackId'),2]) + '\n',
                JSON.stringify(['replaceTrack','1',[['video','trackId','trackLabel'], ['video', 'newTrackId', 'newTrackLabel']],3]) + '\n',
                JSON.stringify(['getStats','1',simulcastStats('newTrackId'),4]) + '\n',
            ]);
            const result = await readRTCStatsDump(blob);
            const trackInfo = await extractTracks(result.peerConnections['1']);
            expect(trackInfo).to.deep.equal([
                {...simulcastTrack, statsId: '7'},
                {...simulcastTrack, statsId: '8'},
                {...simulcastTrack, statsId: '9'},
                {
                    direction: 'outbound',
                    id: 'newTrackId',
                    kind: 'video',
                    label: 'newTrackLabel',
                    startTime: 6,
                    streams: [],
                },
            ]);
        });
    });
});

describe('webrtc-internals dump', () => {
    it('detects the webrtc-internals format', async () => {
        const blob = new Blob(['{}']);
        expect(await detectRTCStatsDump(blob)).to.equal(false);
        expect(await detectWebRTCInternalsDump(blob)).to.equal(true);
    });
    it('reads a minimal sample dump', async () => {
        const blob = new Blob(['{}']);
        const result = await readWebRTCInternalsDump(blob);
        expect(result).to.deep.equal({});
    });

    describe('internalsToRtcstats', () => {
        // Minimal slice extracted from a real Chrome webrtc-internals dump:
        // top-level UA + one getUserMedia call, one PeerConnection with a
        // string-encoded createOffer/setLocalDescription pair, and one outbound
        // stat with two timeseries samples.
        const sample = {
            cpuPerformance: 4,
            deviceMemory: 32,
            hardwareConcurrency: 24,
            timestamp: 1778229287516,
            UserAgent: 'Mozilla/5.0 (X11; Linux x86_64) Chrome/149.0.0.0',
            UserAgentData: {brands: [{brand: 'Chromium', version: '149'}], mobile: false, platform: 'Linux'},
            getUserMedia: [{
                request_type: 'getUserMedia',
                rid: 23,
                pid: 712375,
                request_id: 0,
                audio: '',
                video: '',
                timestamp: 1778229253217.358,
            }],
            PeerConnections: {
                '23-3': {
                    rtcConfiguration: '{"alwaysNegotiateDataChannels":false}',
                    updateLog: [
                        {type: 'createOffer', value: '{"offerToReceiveAudio":true}', timestamp: 1778229282213.069},
                        {type: 'setLocalDescription', value: '{"type":"offer","sdp":"v=0\\r\\n"}', timestamp: 1778229282214.603},
                    ],
                    stats: {
                        'OT01-bytesSent': {statsType: 'outbound-rtp', values: '[1839,3424]'},
                        'OT01-timestamp': {statsType: 'outbound-rtp', values: '[1778229283171.292,1778229284001.946]'},
                    },
                },
            },
        };

        it('builds the client trace from top-level fields and getUserMedia, sorted by timestamp', () => {
            const {peerConnections} = internalsToRtcstats(sample);
            expect(peerConnections['null']).to.deep.equal([
                {type: 'navigator.mediaDevices.getUserMedia', value: {audio: true, video: true}, timestamp: 1778229253217.358, extra: ['getUserMedia-23-712375-0']},
                {type: 'create', value: {
                    cpuPerformance: 4,
                    deviceMemory: 32,
                    hardwareConcurrency: 24,
                    userAgent: sample.UserAgent,
                    userAgentData: sample.UserAgentData,
                }, timestamp: 1778229287516, extra: []},
            ]);
        });

        it('parses string-encoded updateLog values into objects', () => {
            const {peerConnections} = internalsToRtcstats(sample);
            const sld = peerConnections['23-3'].find(e => e.type === 'setLocalDescription');
            expect(sld.value).to.deep.equal({type: 'offer', sdp: 'v=0\r\n'});
        });

        it('renames addIceCandidateFailed to addIceCandidateOnFailure', () => {
            const pc = sample.PeerConnections['23-3'];
            const {peerConnections} = internalsToRtcstats({...sample, PeerConnections: {'23-3': {...pc, updateLog: [
                {type: 'addIceCandidateFailed', value: 'error', timestamp: 1778229282215},
            ]}}});
            expect(peerConnections['23-3'].map(e => e.type)).to.include('addIceCandidateOnFailure');
            expect(peerConnections['23-3'].map(e => e.type)).not.to.include('addIceCandidateFailed');
        });

        it('ignores track_info of tracks that were not requested', () => {
            const {peerConnections} = internalsToRtcstats({...sample, getUserMedia: [{
                request_type: 'getUserMedia',
                rid: 23,
                pid: 712375,
                request_id: 0,
                audio_track_info: '{"id":"8effbd5a","label":"Standard - Line"}',
                video_track_info: 'null',
                stream_id: '553922f8',
                timestamp: 1778229253217.358,
            }]});
            expect(peerConnections['null'][0]).to.deep.equal({
                type: 'navigator.mediaDevices.getUserMediaOnSuccess',
                value: [['audio', '8effbd5a', 'Standard - Line', '553922f8']],
                timestamp: 1778229253217.358,
                extra: ['getUserMedia-23-712375-0'],
            });
        });

        it('keeps the request id of getUserMedia calls and results', () => {
            const request = {request_type: 'getUserMedia', rid: 23, pid: 712375};
            const {peerConnections} = internalsToRtcstats({...sample, getUserMedia: [
                {...request, request_id: 0, audio: '', timestamp: 1000},
                {...request, request_id: 1, video: '', timestamp: 1001},
                {...request, request_id: 1, error: 'NotAllowedError', timestamp: 1002},
                {...request, request_id: 0, audio_track_info: '{"id":"8effbd5a","label":"mic"}', timestamp: 1003},
            ]});
            expect(peerConnections['null'].slice(0, 4).map(e => e.extra)).to.deep.equal([
                ['getUserMedia-23-712375-0'],
                ['getUserMedia-23-712375-1'],
                ['getUserMedia-23-712375-1'],
                ['getUserMedia-23-712375-0'],
            ]);
        });

        it('reconstructs per-tick getStats events from the stats timeseries', () => {
            const {peerConnections} = internalsToRtcstats(sample);
            const getStats = peerConnections['23-3'].filter(e => e.type === 'getStats');
            expect(getStats).to.have.length(2);
            expect(getStats[0]).to.deep.equal({
                type: 'getStats',
                timestamp: 1778229283171.292,
                value: {OT01: {id: 'OT01', type: 'outbound-rtp', timestamp: 1778229283171.292, bytesSent: 1839}},
                extra: [],
            });
            expect(getStats[1].value.OT01.bytesSent).to.equal(3424);
        });

        it('does not modify built-ins', () => {
            const stats = {
                'constructor-timestamp': {statsType: 'x', values: '[1]'},
                'constructor-keys': {statsType: 'x', values: '[5]'},
            };
            internalsToRtcstats({PeerConnections: {pc: {stats, updateLog: []}}});
            expect(Object.keys).to.be.a('function');
        });
    });

    describe('readDump', () => {
        it('dispatches RTCStatsDump blobs to the rtcstats reader', async () => {
            const blob = new Blob(['RTCStatsDump\n' +
                JSON.stringify({fileFormat: 3}) + '\n' +
                JSON.stringify(['close', null, 1001, 1]) + '\n']);
            const result = await readDump(blob);
            expect(result.fileFormat).to.equal(3);
            expect(result.peerConnections['null'][0].type).to.equal('close');
        });

        it('dispatches webrtc-internals blobs through internalsToRtcstats', async () => {
            const blob = new Blob([JSON.stringify({
                timestamp: 1778229287516,
                PeerConnections: {'23-3': {rtcConfiguration: '{}', updateLog: [], stats: {}}},
            })]);
            const result = await readDump(blob);
            expect(Object.keys(result.peerConnections)).to.have.members(['null', '23-3']);
            expect(result.peerConnections['23-3'][0].type).to.equal('create');
            expect(result.peerConnections['23-3'][0].timestamp).to.equal(1778229287516);
        });

        it('extracts tracks from webrtc-internals ontrack events', async () => {
            const blob = new Blob([JSON.stringify({
                timestamp: 1792661189820,
                PeerConnections: {'45-1': {rtcConfiguration: '{}', stats: {}, updateLog: [{
                    type: 'ontrack',
                    value: '{"kind":"audio","id":"c04c351a","label":"remote audio","streams":["6eb892f8"]}',
                    timestamp: 1792661186858.198,
                }]}},
            })]);
            const result = await readDump(blob);
            const trackInfo = await extractTracks(result.peerConnections['45-1']);
            expect(trackInfo).to.deep.equal([{
                direction: 'inbound',
                id: 'c04c351a',
                kind: 'audio',
                label: 'remote audio',
                startTime: 1792661186858.198,
                streams: ['6eb892f8'],
            }]);
        });

        it('extracts tracks from webrtc-internals addTrack events', async () => {
            const blob = new Blob([JSON.stringify({
                timestamp: 1795181107618,
                PeerConnections: {'7-1': {rtcConfiguration: '{}', stats: {}, updateLog: [{
                    type: 'addTrack',
                    value: '{"kind":"audio","id":"c695139f","streams":["fc315fe9"]}',
                    timestamp: 1795181108000,
                }]}},
            })]);
            const result = await readDump(blob);
            const trackInfo = await extractTracks(result.peerConnections['7-1']);
            expect(trackInfo).to.deep.equal([{
                direction: 'outbound',
                id: 'c695139f',
                kind: 'audio',
                startTime: 1795181108000,
                streams: ['fc315fe9'],
            }]);
        });

        it('ignores webrtc-internals addTransceiver events without a track', async () => {
            const blob = new Blob([JSON.stringify({
                timestamp: 1796567019777,
                PeerConnections: {'386-1': {rtcConfiguration: '{}', stats: {}, updateLog: [{
                    type: 'addTransceiver',
                    value: '{"kind":"audio","track":null,"direction":"sendrecv","streams":[],"encodings":[]}',
                    timestamp: 1796567024369,
                }]}},
            })]);
            const result = await readDump(blob);
            const trackInfo = await extractTracks(result.peerConnections['386-1']);
            expect(trackInfo).to.deep.equal([]);
        });

        it('extracts tracks from webrtc-internals addTransceiver events', async () => {
            const blob = new Blob([JSON.stringify({
                timestamp: 1796567019777,
                PeerConnections: {'43-1': {rtcConfiguration: '{}', stats: {}, updateLog: [{
                    type: 'addTransceiver',
                    value: '{"kind":"video","track":"9049f70c","direction":"sendrecv","streams":[],"encodings":[]}',
                    timestamp: 1796567024000,
                }]}},
            })]);
            const result = await readDump(blob);
            const trackInfo = await extractTracks(result.peerConnections['43-1']);
            expect(trackInfo).to.deep.equal([{
                direction: 'outbound',
                id: '9049f70c',
                kind: 'video',
                startTime: 1796567024000,
                streams: [],
            }]);
        });

        it('deduplicates webrtc-internals addTransceiver after transceiverAdded', async () => {
            const blob = new Blob([JSON.stringify({
                timestamp: 1796567019777,
                PeerConnections: {'43-1': {rtcConfiguration: '{}', stats: {}, updateLog: [{
                    type: 'transceiverAdded',
                    value: '{"reason":"addTransceiver","kind":"video","sender":{"track":"9049f70c","streams":[]}}',
                    timestamp: 1796567024000,
                }, {
                    type: 'addTransceiver',
                    value: '{"kind":"video","track":"9049f70c","direction":"sendrecv","streams":[],"encodings":[]}',
                    timestamp: 1796567024100,
                }]}},
            })]);
            const result = await readDump(blob);
            const trackInfo = await extractTracks(result.peerConnections['43-1']);
            expect(trackInfo).to.deep.equal([{
                direction: 'outbound',
                id: '9049f70c',
                kind: 'video',
                label: '9049f70c',
                startTime: 1796567024000,
                streams: [],
            }]);
        });

        it('deduplicates webrtc-internals addTrack after transceiverAdded', async () => {
            const blob = new Blob([JSON.stringify({
                timestamp: 1795181107618,
                PeerConnections: {'7-1': {rtcConfiguration: '{}', stats: {}, updateLog: [{
                    type: 'transceiverAdded',
                    value: '{"reason":"addTrack","kind":"audio","sender":{"track":"c695139f","streams":["fc315fe9"]}}',
                    timestamp: 1795181107900,
                }, {
                    type: 'addTrack',
                    value: '{"kind":"audio","id":"c695139f","streams":["fc315fe9"]}',
                    timestamp: 1795181108000,
                }]}},
            })]);
            const result = await readDump(blob);
            const trackInfo = await extractTracks(result.peerConnections['7-1']);
            expect(trackInfo).to.deep.equal([{
                direction: 'outbound',
                id: 'c695139f',
                kind: 'audio',
                label: 'c695139f',
                startTime: 1795181107900,
                streams: ['fc315fe9'],
            }]);
        });

        it('deduplicates webrtc-internals transceiverAdded after addTrack', async () => {
            const blob = new Blob([JSON.stringify({
                timestamp: 1795181107618,
                PeerConnections: {'7-1': {rtcConfiguration: '{}', stats: {}, updateLog: [{
                    type: 'addTrack',
                    value: '{"kind":"audio","id":"c695139f","streams":["fc315fe9"]}',
                    timestamp: 1795181107900,
                }, {
                    type: 'transceiverAdded',
                    value: '{"reason":"addTrack","kind":"audio","sender":{"track":"c695139f","streams":["fc315fe9"]}}',
                    timestamp: 1795181108000,
                }]}},
            })]);
            const result = await readDump(blob);
            const trackInfo = await extractTracks(result.peerConnections['7-1']);
            expect(trackInfo).to.deep.equal([{
                direction: 'outbound',
                id: 'c695139f',
                kind: 'audio',
                startTime: 1795181107900,
                streams: ['fc315fe9'],
            }]);
        });

        it('reads a gzipped dump', async () => {
            const blob = new Blob(['RTCStatsDump\n' +
                JSON.stringify({fileFormat: 3}) + '\n' +
                JSON.stringify(['close', null, 1001, 1]) + '\n']);
            const gzipped = await new Response(blob.stream()
                .pipeThrough(new CompressionStream('gzip'))).blob();
            const result = await readDump(gzipped);
            expect(result.fileFormat).to.equal(3);
            expect(result.peerConnections['null'][0].type).to.equal('close');
        });

        it('rejects an unrecognized format', async () => {
            let error;
            try {
                await readDump(new Blob(['not a dump']));
            } catch (err) {
                error = err;
            }
            expect(error).to.be.an('error');
        });
    });

    describe('maybeUncompressDump', () => {
        it('returns an uncompressed blob unchanged', async () => {
            const blob = new Blob(['RTCStatsDump\n']);
            expect(await maybeUncompressDump(blob)).to.equal(blob);
        });

        it('uncompresses a gzipped blob', async () => {
            const gzipped = await new Response(new Blob(['RTCStatsDump\n']).stream()
                .pipeThrough(new CompressionStream('gzip'))).blob();
            expect(await (await maybeUncompressDump(gzipped)).text()).to.equal('RTCStatsDump\n');
        });
    });
});

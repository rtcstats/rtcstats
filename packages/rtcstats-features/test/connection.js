import {extractConnectionFeatures} from '../features.js';

describe('extractConnectionFeatures', () => {
    it('should extract features from a simple trace', () => {
        const pcTrace = [
            { type: 'createOffer', timestamp: 1000 },
            { type: 'setLocalDescription', value: {type: 'offer', sdp: ''}, timestamp: 1001 },
            { type: 'getStats', timestamp: 1002 },
        ];
        const features = extractConnectionFeatures([], pcTrace);
        // Ignore undefined values.
        Object.keys(features).forEach(name => {
            if (features[name] === undefined) delete features[name];
        });
        expect(features).to.deep.equal({
            addedHostCandidate: false,
            addedConnectableIceTcpCandidate: false,
            addedMdnsCandidate: false,
            addedSrflxCandidate: false,
            addedTurnCandidate: false,
            addedNullCandidate: false,
            closed: false,
            connected: false,
            duration: 2,
            iceConnected: false,
            gatheredHostCandidate: false,
            gatheredMdnsCandidate: false,
            gatheredSrflxCandidate: false,
            gatheredTurnCandidate: false,
            iceRestart: false,
            iceRestartFollowedBySetRemoteDescription: false,
            numberOfEvents: 3,
            numberOfEventsNotGetStats: 2,
            numberOfNegotiations: 0,
            startTime: 1000,
            statsTruncated: false,
            usingIceLite: false,
        });
    });

    it('should identify a closed connection', () => {
        const pcTrace = [
            { type: 'createOffer', timestamp: 1000 },
            { type: 'close', timestamp: 1001 },
        ];
        const features = extractConnectionFeatures([], pcTrace);
        expect(features.closed).to.be.true;
        expect(features.duration).to.equal(1);
    });

    it('should identify a connected connection', () => {
        const pcTrace = [
            { type: 'createOffer', timestamp: 1000 },
            { type: 'oniceconnectionstatechange', value: 'connected', timestamp: 1001 },
        ];
        const features = extractConnectionFeatures([], pcTrace);
        expect(features.iceConnected).to.be.true;
    });

    it('should identify if the remote side uses ice-lite', () => {
        const pcTrace = [
            { type: 'createOffer', timestamp: 1000 },
            { type: 'setRemoteDescription', value: { sdp: 'v=0\r\no=- 12345 12345 IN IP4 127.0.0.1\r\na=ice-lite\r\n' }, timestamp: 1001 },
        ];
        const features = extractConnectionFeatures([], pcTrace);
        expect(features.usingIceLite).to.be.true;
    });

    it('should not throw on setRemoteDescription without sdp (rollback)', () => {
        const pcTrace = [
            { type: 'createOffer', timestamp: 1000 },
            { type: 'setRemoteDescription', value: { type: 'rollback' }, timestamp: 1001 },
        ];
        const features = extractConnectionFeatures([], pcTrace);
        expect(features.usingIceLite).to.be.false;
    });

    it('should calculate signaling delay', () => {
        const pcTrace = [
            { type: 'setLocalDescription', value: {type: 'offer', sdp: ''}, timestamp: 1000 },
            { type: 'setRemoteDescription', value: {type: 'answer', sdp: ''}, timestamp: 1404},
        ];
        const features = extractConnectionFeatures([], pcTrace);
        expect(features.signalingDelay).to.equal(404);
    });

    it('should calculate setRemoteDescription delay', () => {
        const pcTrace = [
            { type: 'setRemoteDescription', value: {type: 'answer', sdp: ''}, extra: ['SRD-1'], timestamp: 1000 },
            { type: 'setRemoteDescriptionOnSuccess', extra: ['SRD-1'], timestamp: 1050},
        ];
        const features = extractConnectionFeatures([], pcTrace);
        expect(features.setRemoteDescriptionDelay).to.equal(50);
        expect(features.setRemoteDescriptionRole).to.equal('answer');
    });

    it('should calculate setLocalDescription delay', () => {
        const pcTrace = [
            { type: 'setLocalDescription', value: {type: 'offer', sdp: ''}, extra: ['SLD-1'], timestamp: 1000 },
            { type: 'setLocalDescriptionOnSuccess', extra: ['SLD-1'], timestamp: 1050},
        ];
        const features = extractConnectionFeatures([], pcTrace);
        expect(features.setLocalDescriptionDelay).to.equal(50);
        expect(features.setLocalDescriptionRole).to.equal('offer');
    });

    it('should calculate the ice connection time', () => {
        const pcTrace = [
            { type: 'oniceconnectionstatechange', value: 'checking', timestamp: 1000 },
            { type: 'oniceconnectionstatechange', value: 'connected', timestamp: 1010 },
        ];
        const features = extractConnectionFeatures([], pcTrace);
        expect(features.iceConnectionTime).to.equal(10);
    });

    it('should identify an ice restart', () => {
        const pcTrace = [
            { type: 'createOffer', value: { iceRestart: true }, timestamp: 1000 },
        ];
        const features = extractConnectionFeatures([], pcTrace);
        expect(features.iceRestart).to.be.true;
    });

    it('should identify a connected connection', () => {
        const pcTrace = [
            { type: 'onconnectionstatechange', value: 'connected', timestamp: 1000 },
        ];
        const features = extractConnectionFeatures([], pcTrace);
        expect(features.connected).to.be.true;
    });

    it('should not identify a connected connection if state is not "connected"', () => {
        const pcTrace = [
            { type: 'onconnectionstatechange', value: 'connecting', timestamp: 1000 },
        ];
        const features = extractConnectionFeatures([], pcTrace);
        expect(features.connected).to.be.false;
    });

    it('should calculate the DTLS connection time', () => {
        const pcTrace = [
            { type: 'onconnectionstatechange', value: 'connecting', timestamp: 1000 },
            { type: 'onconnectionstatechange', value: 'connected', timestamp: 1010 },
        ];
        const features = extractConnectionFeatures([], pcTrace);
        expect(features.connectionTime).to.equal(10);
    });

    it('should extract DTLS version and role', () => {
        const pcTrace = [
            { type: 'getStats', value: {
                'transport_1': {
                    type: 'transport',
                    dtlsRole: 'unknown',
                },
            }, timestamp: 100 },
            { type: 'getStats', value: {
                'transport_1': {
                    type: 'transport',
                    dtlsRole: 'client',
                    tlsVersion: 'FEFD',
                    srtpCipher: 'null cipher',
                    tlsGroup: 4588,
                },
            }, timestamp: 1000 },
        ];
        const features = extractConnectionFeatures([], pcTrace);
        expect(features.dtlsVersion).to.equal('FEFD');
        expect(features.dtlsRole).to.equal('client');
        expect(features.srtpCipher).to.equal('null cipher');
        expect(features.tlsGroup).to.equal(4588);
    });

    describe('clockSkew', () => {
        it('measures skew between the first getStats call time and its stats timestamp', () => {
            const pcTrace = [
                { type: 'getStats', value: {
                    'PC_1': { type: 'peer-connection', timestamp: 1000 },
                }, timestamp: 1800 },
                { type: 'getStats', value: {
                    'PC_1': { type: 'peer-connection', timestamp: 2000 },
                }, timestamp: 2800 },
            ];
            const features = extractConnectionFeatures([], pcTrace);
            expect(features.clockSkew).to.equal(800);
        });

        it('rounds a fractional stats timestamp', () => {
            const pcTrace = [
                { type: 'getStats', value: {
                    'PC_1': { type: 'peer-connection', timestamp: 1783996514030.638 },
                }, timestamp: 1784028103815 },
            ];
            const features = extractConnectionFeatures([], pcTrace);
            expect(features.clockSkew).to.equal(31589784);
        });

        it('uses the first report that has a peer-connection entry', () => {
            const pcTrace = [
                { type: 'getStats', value: {
                    'T_1': { type: 'transport', timestamp: 500 },
                }, timestamp: 900 },
                { type: 'getStats', value: {
                    'PC_1': { type: 'peer-connection', timestamp: 1000 },
                }, timestamp: 1800 },
            ];
            const features = extractConnectionFeatures([], pcTrace);
            expect(features.clockSkew).to.equal(800);
        });

        it('is undefined when no getStats report has a peer-connection entry', () => {
            const pcTrace = [
                { type: 'getStats', value: {
                    'T_1': { type: 'transport', timestamp: 500 },
                }, timestamp: 900 },
            ];
            const features = extractConnectionFeatures([], pcTrace);
            expect(features.clockSkew).to.be.undefined;
        });
    });

    describe('API failure', () => {
        it('should extract addIceCandidateFailure', () => {
            const pcTrace = [
                { type: 'addIceCandidateOnFailure', value: 'error message', timestamp: 1000 },
            ];
            const features = extractConnectionFeatures([], pcTrace);
            expect(features.addIceCandidateFailure).to.equal('error message');
        });

        it('should extract setLocalDescriptionFailure', () => {
            const pcTrace = [
                { type: 'setLocalDescriptionOnFailure', value: 'error message', timestamp: 1000 },
            ];
            const features = extractConnectionFeatures([], pcTrace);
            expect(features.setLocalDescriptionFailure).to.equal('error message');
        });

        it('should extract setRemoteDescriptionFailure', () => {
            const pcTrace = [
                { type: 'setRemoteDescriptionOnFailure', value: 'error message', timestamp: 1000 },
            ];
            const features = extractConnectionFeatures([], pcTrace);
            expect(features.setRemoteDescriptionFailure).to.equal('error message');
        });
    });

    describe('added candidates', () => {
        it('should return false for all added types if no candidates are present', () => {
            const pcTrace = [
                { type: 'createOffer', timestamp: 1000 },
            ];
            const features = extractConnectionFeatures([], pcTrace);
            expect(features.addedHostCandidate).to.be.false;
            expect(features.addedMdnsCandidate).to.be.false;
            expect(features.addedSrflxCandidate).to.be.false;
            expect(features.addedTurnCandidate).to.be.false;
            expect(features.addedNullCandidate).to.be.false;
        });

        it('should identify a host candidate', () => {
            const pcTrace = [
                { type: 'addIceCandidate', value: { candidate: 'candidate:1 1 udp 2122260223 192.168.1.2 9000 typ host' }, timestamp: 1000 },
            ];
            const features = extractConnectionFeatures([], pcTrace);
            expect(features.addedHostCandidate).to.be.true;
            expect(features.addedMdnsCandidate).to.be.false;
            expect(features.addedSrflxCandidate).to.be.false;
            expect(features.addedTurnCandidate).to.be.false;
            expect(features.addedNullCandidate).to.be.false;
        });

        it('should identify an mDNS candidate', () => {
            const pcTrace = [
                { type: 'addIceCandidate', value: { candidate: 'candidate:1 1 udp 2122260223 abc.local 9000 typ host' }, timestamp: 1000 },
            ];
            const features = extractConnectionFeatures([], pcTrace);
            expect(features.addedHostCandidate).to.be.true;
            expect(features.addedMdnsCandidate).to.be.true;
            expect(features.addedSrflxCandidate).to.be.false;
            expect(features.addedTurnCandidate).to.be.false;
            expect(features.addedNullCandidate).to.be.false;
        });

        it('should identify a srflx candidate', () => {
            const pcTrace = [
                { type: 'addIceCandidate', value: { candidate: 'candidate:1 1 udp 1694498815 1.2.3.4 9000 typ srflx' }, timestamp: 1000 },
            ];
            const features = extractConnectionFeatures([], pcTrace);
            expect(features.addedHostCandidate).to.be.false;
            expect(features.addedMdnsCandidate).to.be.false;
            expect(features.addedSrflxCandidate).to.be.true;
            expect(features.addedTurnCandidate).to.be.false;
            expect(features.addedNullCandidate).to.be.false;
        });

        it('should identify a relay candidate', () => {
            const pcTrace = [
                { type: 'addIceCandidate', value: { candidate: 'candidate:1 1 udp 1694498815 1.2.3.4 9000 typ relay' }, timestamp: 1000 },
            ];
            const features = extractConnectionFeatures([], pcTrace);
            expect(features.addedHostCandidate).to.be.false;
            expect(features.addedMdnsCandidate).to.be.false;
            expect(features.addedSrflxCandidate).to.be.false;
            expect(features.addedTurnCandidate).to.be.true;
            expect(features.addedNullCandidate).to.be.false;
        });
        it('should identify a null candidate', () => {
            const pcTrace = [
                { type: 'addIceCandidate', value: null, timestamp: 1000 },
            ];
            const features = extractConnectionFeatures([], pcTrace);
            expect(features.addedHostCandidate).to.be.false;
            expect(features.addedMdnsCandidate).to.be.false;
            expect(features.addedSrflxCandidate).to.be.false;
            expect(features.addedTurnCandidate).to.be.false;
            expect(features.addedNullCandidate).to.be.true;
        });

        it('should identify a mix of candidates', () => {
            const pcTrace = [
                { type: 'addIceCandidate', value: { candidate: 'candidate:1 1 udp 2122260223 192.168.1.2 9000 typ host' }, timestamp: 1000 },
                { type: 'addIceCandidate', value: { candidate: 'candidate:1 1 udp 1694498815 1.2.3.4 9000 typ srflx' }, timestamp: 1001 },
            ];
            const features = extractConnectionFeatures([], pcTrace);
            expect(features.addedHostCandidate).to.be.true;
            expect(features.addedMdnsCandidate).to.be.false;
            expect(features.addedSrflxCandidate).to.be.true;
            expect(features.addedTurnCandidate).to.be.false;
        });

        it('should identify an ICE TCP passive candidate', () => {
            const pcTrace = [
                { type: 'addIceCandidate', value: { candidate: 'candidate:1 1 tcp 1518280447 192.168.1.2 9 typ host tcptype passive' }, timestamp: 1000 },
            ];
            const features = extractConnectionFeatures([], pcTrace);
            expect(features.addedConnectableIceTcpCandidate).to.be.true;
        });

        it('should ignore ICE TCP active candidates', () => {
            const pcTrace = [
                { type: 'addIceCandidate', value: { candidate: 'candidate:1 1 tcp 1518280447 192.168.1.2 9 typ host tcptype active' }, timestamp: 1000 },
            ];
            const features = extractConnectionFeatures([], pcTrace);
            expect(features.addedConnectableIceTcpCandidate).to.be.false;
        });

        it('should identify an ICE TCP passive candidate signalled in setRemoteDescription', () => {
            const pcTrace = [
                { type: 'setRemoteDescription', value: { type: 'answer', sdp: 'v=0\r\na=candidate:1 1 tcp 1671430143 1.2.3.4 443 typ host tcptype passive\r\n' }, timestamp: 1000 },
            ];
            const features = extractConnectionFeatures([], pcTrace);
            expect(features.addedConnectableIceTcpCandidate).to.be.true;
        });

        it('should ignore ICE TCP active candidates signalled in setRemoteDescription', () => {
            const pcTrace = [
                { type: 'setRemoteDescription', value: { type: 'answer', sdp: 'v=0\r\na=candidate:1 1 tcp 1671430143 1.2.3.4 9 typ host tcptype active\r\n' }, timestamp: 1000 },
            ];
            const features = extractConnectionFeatures([], pcTrace);
            expect(features.addedConnectableIceTcpCandidate).to.be.false;
        });
    });

    describe('gathered candidates', () => {
        it('should return false for all gathered types if no candidates are present', () => {
            const pcTrace = [
                { type: 'createOffer', timestamp: 1000 },
            ];
            const features = extractConnectionFeatures([], pcTrace);
            expect(features.gatheredHostCandidate).to.be.false;
            expect(features.gatheredMdnsCandidate).to.be.false;
            expect(features.gatheredSrflxCandidate).to.be.false;
            expect(features.gatheredTurnCandidate).to.be.false;
        });

        it('should identify a host candidate', () => {
            const pcTrace = [
                { type: 'onicecandidate', value: { candidate: 'candidate:1 1 udp 2122260223 192.168.1.2 9000 typ host' }, timestamp: 1000 },
            ];
            const features = extractConnectionFeatures([], pcTrace);
            expect(features.gatheredHostCandidate).to.be.true;
            expect(features.gatheredMdnsCandidate).to.be.false;
            expect(features.gatheredSrflxCandidate).to.be.false;
            expect(features.gatheredTurnCandidate).to.be.false;
        });

        it('should identify an mDNS candidate', () => {
            const pcTrace = [
                { type: 'onicecandidate', value: { candidate: 'candidate:1 1 udp 2122260223 abc.local 9000 typ host' }, timestamp: 1000 },
            ];
            const features = extractConnectionFeatures([], pcTrace);
            expect(features.gatheredHostCandidate).to.be.true;
            expect(features.gatheredMdnsCandidate).to.be.true;
            expect(features.gatheredSrflxCandidate).to.be.false;
            expect(features.gatheredTurnCandidate).to.be.false;
        });

        it('should identify a srflx candidate', () => {
            const pcTrace = [
                { type: 'onicecandidate', value: { candidate: 'candidate:1 1 udp 1694498815 1.2.3.4 9000 typ srflx' }, timestamp: 1000 },
            ];
            const features = extractConnectionFeatures([], pcTrace);
            expect(features.gatheredHostCandidate).to.be.false;
            expect(features.gatheredMdnsCandidate).to.be.false;
            expect(features.gatheredSrflxCandidate).to.be.true;
            expect(features.gatheredTurnCandidate).to.be.false;
        });

        it('should identify a relay candidate', () => {
            const pcTrace = [
                { type: 'onicecandidate', value: { candidate: 'candidate:1 1 udp 1694498815 1.2.3.4 9000 typ relay' }, timestamp: 1000 },
            ];
            const features = extractConnectionFeatures([], pcTrace);
            expect(features.gatheredHostCandidate).to.be.false;
            expect(features.gatheredMdnsCandidate).to.be.false;
            expect(features.gatheredSrflxCandidate).to.be.false;
            expect(features.gatheredTurnCandidate).to.be.true;
        });

        it('should identify a mix of candidates', () => {
            const pcTrace = [
                { type: 'onicecandidate', value: { candidate: 'candidate:1 1 udp 2122260223 192.168.1.2 9000 typ host' }, timestamp: 1000 },
                { type: 'onicecandidate', value: { candidate: 'candidate:1 1 udp 1694498815 1.2.3.4 9000 typ srflx' }, timestamp: 1001 },
            ];
            const features = extractConnectionFeatures([], pcTrace);
            expect(features.gatheredHostCandidate).to.be.true;
            expect(features.gatheredMdnsCandidate).to.be.false;
            expect(features.gatheredSrflxCandidate).to.be.true;
            expect(features.gatheredTurnCandidate).to.be.false;
        });
    });

    describe('configured ICE servers', () => {
        it('should extract configured ICE server features', () => {
            const pcTrace = [
                {
                    type: 'create',
                    value: {
                        iceServers: [
                            { urls: 'stun:stun.l.google.com:19302' },
                            { urls: ['turns:global.turn.twilio.com:443?transport=tcp', 'turn:global.turn.twilio.com:3478?transport=udp'] },
                            { urls: 'turn:global.turn.twilio.com:3478?transport=tcp' },
                        ],
                        iceTransportPolicy: 'relay',
                    },
                    timestamp: 1000
                },
            ];
            const features = extractConnectionFeatures([], pcTrace);
            expect(features.configuredIceServers).to.equal(3);
            expect(features.configuredIceTransportPolicy).to.be.true;
            expect(features.configuredIceServersStun).to.be.true;
            expect(features.configuredIceServersTurns).to.be.true;
            expect(features.configuredIceServersTurnUdp).to.be.true;
            expect(features.configuredIceServersTurnTcp).to.be.true;
        });

        it('should handle no iceServers in configuration', () => {
            const pcTrace = [
                {
                    type: 'create',
                    value: {
                        iceTransportPolicy: 'all',
                    },
                    timestamp: 1000
                },
            ];
            const features = extractConnectionFeatures([], pcTrace);
            expect(features.configuredIceServers).to.equal(undefined);
        });
    });

    describe('configuration', () => {
        it('should extract bundlePolicy and alwaysNegotiateDataChannels', () => {
            const pcTrace = [
                {
                    type: 'create',
                    value: {
                        alwaysNegotiateDataChannels: true,
                        bundlePolicy: 'max-bundle',
                    },
                    timestamp: 1000
                },
            ];
            const features = extractConnectionFeatures([], pcTrace);
            expect(features.configuredBundlePolicy).to.equal('max-bundle');
            expect(features.configuredAlwaysNegotiateDataChannels).to.be.true;
        });

        it('should be undefined when not configured', () => {
            const pcTrace = [
                { type: 'create', value: { iceServers: [] }, timestamp: 1000 },
            ];
            const features = extractConnectionFeatures([], pcTrace);
            expect(features.configuredBundlePolicy).to.be.undefined;
            expect(features.configuredAlwaysNegotiateDataChannels).to.be.undefined;
        });

        it('should be undefined without a configuration', () => {
            const pcTrace = [
                { type: 'create', value: undefined, timestamp: 1000 },
            ];
            const features = extractConnectionFeatures([], pcTrace);
            expect(features.configuredBundlePolicy).to.be.undefined;
            expect(features.configuredAlwaysNegotiateDataChannels).to.be.undefined;
        });
    });

    it('should extract first candidate pair stats', () => {
        const pcTrace = [
            {
                type: 'onconnectionstatechange',
                value: 'connected',
                timestamp: 1000,
            },
            {
                type: 'getStats',
                value: {
                    1: { type: 'transport', selectedCandidatePairId: '2' },
                    2: { type: 'candidate-pair', localCandidateId: '3', remoteCandidateId: '4' },
                    3: { type: 'local-candidate', candidateType: 'relay', address: '1.1.1.1', protocol: 'udp', networkType: 'vpn', priority: 1234 },
                    4: { type: 'remote-candidate', candidateType: 'host', address: '2.2.2.2' },
                },
                timestamp: 1001,
            },
        ];
        const features = extractConnectionFeatures([], pcTrace);
        expect(features.firstCandidatePairLocalType).to.equal('relay');
        expect(features.firstCandidatePairRemoteType).to.equal('host');
        expect(features.firstCandidatePairLocalAddress).to.equal('1.1.1.1');
        expect(features.firstCandidatePairLocalProtocol).to.equal('udp');
        expect(features.firstCandidatePairLocalNetworkType).to.equal('vpn');
        expect(features.firstCandidatePairRemoteAddress).to.equal('2.2.2.2');
    });

    it('should extract location features', () => {
        const pcTrace = [
            {
                type: 'onicecandidate',
                value: {
                    candidate: 'candidate:1 1 udp 1694498815 1.2.3.4 9000 typ host',
                },
                extra: [{
                    rtcstatsLocation: {
                        continent: 'NA',
                        country: 'US',
                        city: 'New York',
                    },
                }],
                timestamp: 1000,
            },
            {
                type: 'onicecandidate',
                value: null,
                timestamp: 1,
            },
            {
                type: 'addIceCandidate',
                value: {
                    candidate: 'candidate:1 1 udp 1694498815 4.3.2.1 9000 typ host',
                },
                extra: [{
                    rtcstatsLocation: {
                        continent: 'EU',
                        country: 'DE',
                        city: 'Berlin',
                    },
                }],
                timestamp: 1000,
            },
            {
                type: 'addIceCandidate',
                value: null,
                timestamp: 1,
            },
            {
                type: 'getStats',
                value: {
                    1: { type: 'transport', selectedCandidatePairId: '2' },
                    2: { type: 'candidate-pair', localCandidateId: '3', remoteCandidateId: '4' },
                    3: { type: 'local-candidate', candidateType: 'host', address: '1.2.3.4' },
                    4: { type: 'remote-candidate', candidateType: 'host', address: '4.3.2.1' },
                },
                extra: ['connected'],
                timestamp: 1001,
            },
        ];
        const features = extractConnectionFeatures([], pcTrace);
        expect(features.rtcstatsLocationContinent).to.equal('NA');
        expect(features.rtcstatsLocationCountry).to.equal('US');
        expect(features.rtcstatsLocationCity).to.equal('New York');
        expect(features.rtcstatsPeerLocationContinent).to.equal('EU');
        expect(features.rtcstatsPeerLocationCountry).to.equal('DE');
        expect(features.rtcstatsPeerLocationCity).to.equal('Berlin');
    });

    it('should extract relay location features', () => {
        const pcTrace = [
            {
                type: 'onicecandidate',
                candidate: {
                    candidate: 'candidate:1 1 udp 1694498815 1.2.3.4 9000 typ host',
                },
                extra: [{
                    rtcstatsLocation: {
                        continent: 'NA',
                        country: 'US',
                        city: 'New York',
                    },
                }],
                timestamp: 1000,
            },
            {
                type: 'onicecandidate',
                candidate: {
                    candidate: 'candidate:1 1 udp 1694498815 1.2.3.4 9000 typ relay',
                },
                extra: [{
                    rtcstatsLocation: {
                        continent: 'EU',
                        country: 'DE',
                        city: 'Berlin',
                    },
                }],
                timestamp: 1000,
            },
        ];
        const features = extractConnectionFeatures([], pcTrace);
        expect(features.rtcstatsRelayLocationContinent).to.equal('EU');
        expect(features.rtcstatsRelayLocationCountry).to.equal('DE');
        expect(features.rtcstatsRelayLocationCity).to.equal('Berlin');
    });

    it('should extract last candidate pair stats', () => {
        const pcTrace = [
            {
                type: 'getStats',
                value: {
                    1: { type: 'transport', selectedCandidatePairId: '2' },
                    2: { type: 'candidate-pair', totalRoundTripTime: 100, responsesReceived: 2 },
                },
                timestamp: 1001,
            },
        ];
        const features = extractConnectionFeatures([], pcTrace);
        expect(features.averageStunRoundTripTime).to.equal(50);
        expect(features.averageInboundBitrate).to.be.undefined;
        expect(features.averageOutboundBitrate).to.be.undefined;
    });

    it('should extract the stun round trip time across a change of the selected candidate pair', () => {
        const pcTrace = [
            {
                type: 'getStats',
                value: {
                    1: { type: 'transport', selectedCandidatePairId: '2' },
                    2: { type: 'candidate-pair', totalRoundTripTime: 100, responsesReceived: 2 },
                },
                timestamp: 1001,
            },
            {
                type: 'getStats',
                value: {
                    1: { type: 'transport', selectedCandidatePairId: '3' },
                    2: { type: 'candidate-pair', totalRoundTripTime: 100, responsesReceived: 2 },
                    3: { type: 'candidate-pair', totalRoundTripTime: 20, responsesReceived: 2 },
                },
                timestamp: 2001,
            },
        ];
        const features = extractConnectionFeatures([], pcTrace);
        expect(features.averageStunRoundTripTime).to.equal(30);
    });

    it('should not divide by zero when no STUN responses were received', () => {
        const pcTrace = [
            {
                type: 'getStats',
                value: {
                    1: { type: 'transport', selectedCandidatePairId: '2' },
                    2: { type: 'candidate-pair', totalRoundTripTime: 0, responsesReceived: 0 },
                },
                timestamp: 1001,
            },
        ];
        const features = extractConnectionFeatures([], pcTrace);
        expect(features.averageStunRoundTripTime).to.be.undefined;
    });

    it('should extract average inbound and outbound bitrate', () => {
        const pcTrace = [
            {
                type: 'getStats',
                value: {
                    1: { type: 'transport', selectedCandidatePairId: '2', bytesSent: 0, bytesReceived: 0 },
                    2: { type: 'candidate-pair' },
                },
                timestamp: 1000,
            },
            {
                type: 'getStats',
                value: {
                    1: { type: 'transport', selectedCandidatePairId: '2', bytesSent: 1000, bytesReceived: 2000 },
                    2: { type: 'candidate-pair' },
                },
                timestamp: 5000,
            },
            {
                type: 'getStats',
                value: {
                    1: { type: 'transport', selectedCandidatePairId: '2', bytesSent: 5000, bytesReceived: 10000 },
                    2: { type: 'candidate-pair' },
                },
                timestamp: 9000,
            },
        ];
        const features = extractConnectionFeatures([], pcTrace);
        // The first stats event with non-zero bytes is at t=5000; last is at t=9000 (4 second delta).
        expect(features.averageOutboundBitrate).to.equal((5000 - 1000) * 8 / 4);
        expect(features.averageInboundBitrate).to.equal((10000 - 2000) * 8 / 4);
    });

    it('should extract average bitrate across a change of the selected candidate pair', () => {
        const pcTrace = [
            {
                type: 'getStats',
                value: {
                    1: { type: 'transport', selectedCandidatePairId: '2', bytesSent: 1000, bytesReceived: 2000 },
                    2: { type: 'candidate-pair', bytesSent: 1000, bytesReceived: 2000 },
                },
                timestamp: 1000,
            },
            {
                type: 'getStats',
                value: {
                    1: { type: 'transport', selectedCandidatePairId: '2', bytesSent: 5000, bytesReceived: 10000 },
                    2: { type: 'candidate-pair', bytesSent: 5000, bytesReceived: 10000 },
                },
                timestamp: 5000,
            },
            {
                // The ice restart selects a new pair whose own counters start at zero.
                type: 'getStats',
                value: {
                    1: { type: 'transport', selectedCandidatePairId: '3', bytesSent: 9000, bytesReceived: 18000 },
                    2: { type: 'candidate-pair', bytesSent: 5000, bytesReceived: 10000 },
                    3: { type: 'candidate-pair', bytesSent: 4000, bytesReceived: 8000 },
                },
                timestamp: 9000,
            },
        ];
        const features = extractConnectionFeatures([], pcTrace);
        expect(features.averageOutboundBitrate).to.equal((9000 - 1000) * 8 / 8);
        expect(features.averageInboundBitrate).to.equal((18000 - 2000) * 8 / 8);
    });

    it('should extract a positive bitrate when the new candidate pair sends nothing', () => {
        const pcTrace = [
            {
                type: 'getStats',
                value: {
                    1: { type: 'transport', selectedCandidatePairId: '2', bytesSent: 1000, bytesReceived: 2000 },
                    2: { type: 'candidate-pair', bytesSent: 1000, bytesReceived: 2000 },
                },
                timestamp: 1000,
            },
            {
                type: 'getStats',
                value: {
                    1: { type: 'transport', selectedCandidatePairId: '3', bytesSent: 5000, bytesReceived: 10000 },
                    2: { type: 'candidate-pair', bytesSent: 5000, bytesReceived: 10000 },
                    3: { type: 'candidate-pair', bytesSent: 0, bytesReceived: 0 },
                },
                timestamp: 5000,
            },
        ];
        const features = extractConnectionFeatures([], pcTrace);
        expect(features.averageOutboundBitrate).to.equal((5000 - 1000) * 8 / 4);
        expect(features.averageInboundBitrate).to.equal((10000 - 2000) * 8 / 4);
    });

    it('should not extract bitrate when there is only one non-zero stats event', () => {
        const pcTrace = [
            {
                type: 'getStats',
                value: {
                    1: { type: 'transport', selectedCandidatePairId: '2', bytesSent: 0, bytesReceived: 0 },
                    2: { type: 'candidate-pair' },
                },
                timestamp: 1000,
            },
            {
                type: 'getStats',
                value: {
                    1: { type: 'transport', selectedCandidatePairId: '2', bytesSent: 1000, bytesReceived: 2000 },
                    2: { type: 'candidate-pair' },
                },
                timestamp: 5000,
            },
        ];
        const features = extractConnectionFeatures([], pcTrace);
        expect(features.averageInboundBitrate).to.be.undefined;
        expect(features.averageOutboundBitrate).to.be.undefined;
    });

    it('should average the available bitrates of the selected candidate pair', () => {
        const report = (timestamp, pair) => ({
            type: 'getStats',
            value: {
                1: { type: 'transport', selectedCandidatePairId: '2' },
                2: { type: 'candidate-pair', ...pair },
                3: { type: 'candidate-pair', availableOutgoingBitrate: 1 },
            },
            timestamp,
        });
        const features = extractConnectionFeatures([], [
            report(1000, {}),
            report(2000, { availableOutgoingBitrate: 300000 }),
            report(3000, { availableOutgoingBitrate: 500000 }),
        ]);
        expect(features.averageAvailableOutgoingBitrate).to.equal(400000);
        expect(features.averageAvailableIncomingBitrate).to.be.undefined;

        const withIncoming = extractConnectionFeatures([], [report(1000, { availableIncomingBitrate: 200000 })]);
        expect(withIncoming.averageAvailableIncomingBitrate).to.equal(200000);
    });

    describe('bandwidthEstimateDropCount', () => {
        const count = (bitrates, pairIds = []) => extractConnectionFeatures([], bitrates.map((availableOutgoingBitrate, i) => {
            const selectedCandidatePairId = pairIds[i] || 'pair';
            return {
                type: 'getStats',
                value: {
                    transport: { type: 'transport', selectedCandidatePairId },
                    [selectedCandidatePairId]: { type: 'candidate-pair', availableOutgoingBitrate },
                },
                timestamp: 1000 * i,
            };
        })).bandwidthEstimateDropCount;

        it('counts large drops', () => {
            expect(count([1000, 650])).to.equal(1);
        });

        it('ignores increases and small decreases', () => {
            expect(count([1000, 670, 2000, 1400])).to.equal(0);
        });

        it('counts drops within 10 seconds of the previous one once', () => {
            expect(count([1000, 500, 1000, 500])).to.equal(1);
        });

        it('counts drops more than 10 seconds apart separately', () => {
            expect(count([1000, 500, ...Array(10).fill(1000), 500])).to.equal(2);
        });

        it('ignores a change of the selected candidate pair', () => {
            expect(count([1000, 500], ['a', 'b'])).to.equal(0);
        });

        it('is undefined without a bandwidth estimate', () => {
            expect(count([undefined, undefined])).to.be.undefined;
        });
    });

    it('should extract ice restart and whether it was followed by setRemoteDescription', () => {
        const pcTrace = [
            { type: 'createOffer', value: {iceRestart: true}, timestamp: 1000 },
            { type: 'setLocalDescription', value: {type: 'offer', sdp: ''}, timestamp: 1001 },
            { type: 'setRemoteDescription', value: {type: 'answer', sdp: ''}, timestamp: 1002 },
        ];
        const features = extractConnectionFeatures([], pcTrace);
        expect(features.iceRestart).to.equal(true);
        expect(features.iceRestartFollowedBySetRemoteDescription).to.equal(true);
    });

    describe('numberOfNegotiations', () => {
        it('counts a completed negotiation on the offering side', () => {
            const pcTrace = [
                { type: 'setLocalDescription', value: {type: 'offer', sdp: ''}, timestamp: 1000 },
                { type: 'onsignalingstatechange', value: 'have-local-offer', timestamp: 1001 },
                { type: 'setRemoteDescription', value: {type: 'answer', sdp: ''}, timestamp: 1002 },
                { type: 'onsignalingstatechange', value: 'stable', timestamp: 1003 },
            ];
            const features = extractConnectionFeatures([], pcTrace);
            expect(features.numberOfNegotiations).to.equal(1);
            expect(features.pendingNegotiationAtEnd).to.equal(false);
        });

        it('counts a completed negotiation on the answering side', () => {
            const pcTrace = [
                { type: 'setRemoteDescription', value: {type: 'offer', sdp: ''}, timestamp: 1000 },
                { type: 'onsignalingstatechange', value: 'have-remote-offer', timestamp: 1001 },
                { type: 'setLocalDescription', value: {type: 'answer', sdp: ''}, timestamp: 1002 },
                { type: 'onsignalingstatechange', value: 'stable', timestamp: 1003 },
            ];
            const features = extractConnectionFeatures([], pcTrace);
            expect(features.numberOfNegotiations).to.equal(1);
            expect(features.pendingNegotiationAtEnd).to.equal(false);
        });

        it('counts renegotiations', () => {
            const pcTrace = [
                { type: 'onsignalingstatechange', value: 'have-local-offer', timestamp: 1000 },
                { type: 'onsignalingstatechange', value: 'stable', timestamp: 1001 },
                { type: 'onsignalingstatechange', value: 'have-remote-offer', timestamp: 1002 },
                { type: 'onsignalingstatechange', value: 'stable', timestamp: 1003 },
            ];
            const features = extractConnectionFeatures([], pcTrace);
            expect(features.numberOfNegotiations).to.equal(2);
        });

        it('counts a rolled back negotiation', () => {
            const pcTrace = [
                { type: 'setRemoteDescription', value: {type: 'offer', sdp: ''}, timestamp: 1000 },
                { type: 'onsignalingstatechange', value: 'have-remote-offer', timestamp: 1001 },
                { type: 'setRemoteDescription', value: {type: 'rollback'}, timestamp: 1002 },
                { type: 'onsignalingstatechange', value: 'stable', timestamp: 1003 },
            ];
            const features = extractConnectionFeatures([], pcTrace);
            expect(features.numberOfNegotiations).to.equal(1);
            expect(features.pendingNegotiationAtEnd).to.equal(false);
        });

        it('flags an unanswered offer at the end', () => {
            const pcTrace = [
                { type: 'setLocalDescription', value: {type: 'offer', sdp: ''}, timestamp: 1000 },
                { type: 'onsignalingstatechange', value: 'have-local-offer', timestamp: 1001 },
                { type: 'close', timestamp: 1002 },
                { type: 'onsignalingstatechange', value: 'closed', timestamp: 1003 },
            ];
            const features = extractConnectionFeatures([], pcTrace);
            expect(features.numberOfNegotiations).to.equal(0);
            expect(features.pendingNegotiationAtEnd).to.equal(true);
        });

        it('is 0 without a pending negotiation when nothing was negotiated', () => {
            const pcTrace = [
                { type: 'create', timestamp: 1000 },
            ];
            const features = extractConnectionFeatures([], pcTrace);
            expect(features.numberOfNegotiations).to.equal(0);
            expect(features.pendingNegotiationAtEnd).to.equal(undefined);
        });
    });

    describe('statsTruncated', () => {
        function getStatsEvents(count, startTime) {
            return new Array(count).fill().map((_, index) => ({
                type: 'getStats',
                value: {OT1: {id: 'OT1', type: 'outbound-rtp'}},
                timestamp: startTime + index * 1000,
            }));
        }

        it('is true when a stat sits at the 1000 sample cap long after the connection was created', () => {
            const pcTrace = [
                { type: 'create', timestamp: 1000 },
                ...getStatsEvents(1000, 600000),
            ];
            const features = extractConnectionFeatures([], pcTrace);
            expect(features.statsTruncated).to.equal(true);
        });

        it('is false when a stat sits at the 1000 sample cap since the connection was created', () => {
            const pcTrace = [
                { type: 'create', timestamp: 1000 },
                ...getStatsEvents(1000, 2000),
            ];
            const features = extractConnectionFeatures([], pcTrace);
            expect(features.statsTruncated).to.equal(false);
        });

        it('is false below the 1000 sample cap', () => {
            const pcTrace = [
                { type: 'create', timestamp: 1000 },
                ...getStatsEvents(999, 600000),
            ];
            const features = extractConnectionFeatures([], pcTrace);
            expect(features.statsTruncated).to.equal(false);
        });

        it('is false without getStats', () => {
            const pcTrace = [
                { type: 'create', timestamp: 1000 },
            ];
            const features = extractConnectionFeatures([], pcTrace);
            expect(features.statsTruncated).to.equal(false);
        });
    });

    describe('TURN gathering times', () => {
        function relayCandidate(relayProtocol, timestamp) {
            return {
                type: 'onicecandidate',
                value: {
                    candidate: 'candidate:1 1 udp 41885439 1.2.3.4 9000 typ relay raddr 0.0.0.0 rport 0',
                    relayProtocol,
                },
                timestamp,
            };
        }

        it('measures the time from gathering to the first candidate per relay protocol', () => {
            const pcTrace = [
                { type: 'create', timestamp: 1000 },
                { type: 'onicegatheringstatechange', value: 'gathering', timestamp: 1100 },
                relayCandidate('udp', 1150),
                relayCandidate('tcp', 1300),
                relayCandidate('tls', 1600),
            ];
            const features = extractConnectionFeatures([], pcTrace);
            expect(features.gatheringTimeTurnUdp).to.equal(50);
            expect(features.gatheringTimeTurnTcp).to.equal(200);
            expect(features.gatheringTimeTurnTls).to.equal(500);
        });

        it('uses the first candidate of each relay protocol', () => {
            const pcTrace = [
                { type: 'onicegatheringstatechange', value: 'gathering', timestamp: 1000 },
                relayCandidate('udp', 1100),
                relayCandidate('udp', 1200),
            ];
            const features = extractConnectionFeatures([], pcTrace);
            expect(features.gatheringTimeTurnUdp).to.equal(100);
        });

        it('only measures the first gathering phase', () => {
            const pcTrace = [
                { type: 'onicegatheringstatechange', value: 'gathering', timestamp: 1000 },
                relayCandidate('udp', 1100),
                { type: 'onicegatheringstatechange', value: 'complete', timestamp: 1200 },
                { type: 'onicegatheringstatechange', value: 'gathering', timestamp: 2000 },
                relayCandidate('tcp', 2100),
            ];
            const features = extractConnectionFeatures([], pcTrace);
            expect(features.gatheringTimeTurnUdp).to.equal(100);
            expect(features.gatheringTimeTurnTcp).to.be.undefined;
        });

        it('is undefined for relay protocols that were not gathered', () => {
            const pcTrace = [
                { type: 'onicegatheringstatechange', value: 'gathering', timestamp: 1000 },
                relayCandidate('udp', 1100),
            ];
            const features = extractConnectionFeatures([], pcTrace);
            expect(features.gatheringTimeTurnTcp).to.be.undefined;
            expect(features.gatheringTimeTurnTls).to.be.undefined;
        });

        it('ignores candidates after gathering completed', () => {
            const pcTrace = [
                { type: 'onicegatheringstatechange', value: 'gathering', timestamp: 1000 },
                { type: 'onicegatheringstatechange', value: 'complete', timestamp: 1050 },
                relayCandidate('udp', 5000),
            ];
            const features = extractConnectionFeatures([], pcTrace);
            expect(features.gatheringTimeTurnUdp).to.be.undefined;
        });

        it('is undefined without a gathering state change', () => {
            const pcTrace = [
                relayCandidate('udp', 1100),
            ];
            const features = extractConnectionFeatures([], pcTrace);
            expect(features.gatheringTimeTurnUdp).to.be.undefined;
        });

        it('is undefined for candidates without a relay protocol', () => {
            const pcTrace = [
                { type: 'onicegatheringstatechange', value: 'gathering', timestamp: 1000 },
                { type: 'onicecandidate', value: { candidate: 'candidate:1 1 udp 2122260223 192.168.1.2 9000 typ host' }, timestamp: 1100 },
                { type: 'onicecandidate', value: null, timestamp: 1200 },
            ];
            const features = extractConnectionFeatures([], pcTrace);
            expect(features.gatheringTimeTurnUdp).to.be.undefined;
            expect(features.gatheringTimeTurnTcp).to.be.undefined;
            expect(features.gatheringTimeTurnTls).to.be.undefined;
        });
    });

    describe('receivingStreamFeatures', () => {
        const inbound = (id, kind, timestamp, lastPacketReceivedTimestamp) => ({
            id, kind, lastPacketReceivedTimestamp, timestamp, type: 'inbound-rtp',
        });

        it('counts the peak number of streams receiving packets at once', () => {
            const pcTrace = [
                {timestamp: 1000, type: 'getStats', value: {
                    A1: inbound('A1', 'audio', 1000, 990), A2: inbound('A2', 'audio', 1000, 990), V1: inbound('V1', 'video', 1000, 990),
                }},
                {timestamp: 2000, type: 'getStats', value: {
                    A1: inbound('A1', 'audio', 2000, 1990), A2: inbound('A2', 'audio', 2000, 990), V1: inbound('V1', 'video', 2000, 1990),
                }},
                {timestamp: 3000, type: 'getStats', value: {
                    A1: inbound('A1', 'audio', 3000, 2990), A2: inbound('A2', 'audio', 3000, 2990), V1: inbound('V1', 'video', 3000, 1990),
                }},
            ];
            const features = extractConnectionFeatures([], pcTrace);
            expect(features.maxReceivingAudioStreams).to.equal(2);
            expect(features.maxReceivingVideoStreams).to.equal(1);
        });

        it('ignores stale entries whose timestamp did not change', () => {
            const stale = inbound('V1', 'video', 1000, 990);
            const pcTrace = [
                {timestamp: 1000, type: 'getStats', value: {V1: stale}},
                {timestamp: 2000, type: 'getStats', value: {V1: {...stale, lastPacketReceivedTimestamp: 1990}}},
            ];
            const features = extractConnectionFeatures([], pcTrace);
            expect(features.maxReceivingVideoStreams).to.equal(0);
        });

        it('falls back to bytesReceived', () => {
            const pcTrace = [
                {timestamp: 1000, type: 'getStats', value: {V1: {bytesReceived: 10, id: 'V1', kind: 'video', timestamp: 1000, type: 'inbound-rtp'}}},
                {timestamp: 2000, type: 'getStats', value: {V1: {bytesReceived: 20, id: 'V1', kind: 'video', timestamp: 2000, type: 'inbound-rtp'}}},
            ];
            const features = extractConnectionFeatures([], pcTrace);
            expect(features.maxReceivingVideoStreams).to.equal(1);
        });

        it('returns undefined without stats', () => {
            const features = extractConnectionFeatures([], [{timestamp: 1000, type: 'createOffer'}]);
            expect(features.maxReceivingAudioStreams).to.be.undefined;
            expect(features.maxReceivingVideoStreams).to.be.undefined;
        });
    });
    describe('ccfb', () => {
        const stats = (ccfbMessagesReceived, ccfbMessagesSent) => ({type: 'getStats', value: {
            T01: {type: 'transport', selectedCandidatePairId: 'CP01', ccfbMessagesReceived, ccfbMessagesSent},
            CP01: {type: 'candidate-pair'},
        }, timestamp: 1000});
        it('is read from the last getStats', () => {
            const features = extractConnectionFeatures([], [stats(1, 2), stats(42, 43)]);
            expect(features.ccfbMessagesReceived).to.equal(42);
            expect(features.ccfbMessagesSent).to.equal(43);
        });
        it('is undefined when not reported', () => {
            for (const trace of [[stats(undefined, undefined)], [{type: 'getStats', value: {}, timestamp: 1000}]]) {
                const features = extractConnectionFeatures([], trace);
                expect(features.ccfbMessagesReceived).to.be.undefined;
                expect(features.ccfbMessagesSent).to.be.undefined;
            }
        });
    });
});

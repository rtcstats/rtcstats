import {extractTrackFeatures} from '../features.js';

describe('extractTrackFeatures', () => {
    const trackInfo = {
        id: 'track1',
        kind: 'video',
        direction: 'outbound',
        startTime: 1000,
        statsId: 'track1_stats',
    };
    const stats = {
        [trackInfo.statsId]: {
            framesEncoded: 100,
            keyFramesEncoded: 1,
            totalEncodeTime: 10,
            frameWidth: 320,
            frameHeight: 240,
            qualityLimitationDurations: {
                bandwidth: 100,
                cpu: 200,
                none: 1000,
                other: 700,
            },
            qualityLimitationResolutionChanges: 1,
            firCount: 0,
            nackCount: 3,
            pliCount: 1,
            qpSum: 3251,
        }
    };

    it('should extract features for a track', () => {
        const pcTrace = [
            { type: 'getStats', timestamp: 1001, value: stats },
            { type: 'getStats', timestamp: 1002, value: stats },
            { type: 'getStats', timestamp: 1003, value: {}},
        ];
        const features = extractTrackFeatures([], pcTrace, trackInfo);
        Object.keys(features).forEach(name => {
            if (features[name] === undefined) delete features[name];
        });
        expect(features).to.deep.equal({
            averageEncodeTime: 0.1,
            bandwidthQualityLimitationPercentage: 0.05,
            commonHeight: 240,
            commonWidth: 320,
            cpuQualityLimitationPercentage: 0.1,
            direction: 'outbound',
            duration: 2,
            firCount: 0,
            frameCount: 100,
            isScreenshare: false,
            keyFrameCount: 1,
            kind: 'video',
            maxHeight: 240,
            maxWidth: 320,
            minHeight: 240,
            minWidth: 320,
            nackCount: 3,
            otherQualityLimitationPercentage: 0.35,
            pliCount: 1,
            qpSum: 3251,
            qualityLimitationResolutionChanges: 1,
            startTime: 1000,
            trackIdentifier: 'track1',
        });
    });

    it('should have a duration of 0 if no getStats are present', () => {
        const pcTrace = [
            { type: 'createOffer', timestamp: 1001 },
        ];
        const features = extractTrackFeatures([], pcTrace, trackInfo);
        expect(features.duration).to.equal(0);
    });

    it('should weigh the common resolution by time', () => {
        const small = {track1_stats: {type: 'outbound-rtp', frameWidth: 320, frameHeight: 240}};
        const large = {track1_stats: {type: 'outbound-rtp', frameWidth: 640, frameHeight: 480}};
        const pcTrace = [
            { type: 'getStats', timestamp: 1000, value: small },
            { type: 'getStats', timestamp: 1400, value: small },
            { type: 'getStats', timestamp: 1800, value: small },
            { type: 'getStats', timestamp: 2800, value: large },
            { type: 'getStats', timestamp: 3800, value: large },
        ];
        const features = extractTrackFeatures([], pcTrace, trackInfo);
        expect(features.commonWidth).to.equal(640);
        expect(features.commonHeight).to.equal(480);
    });

    describe('for outbound tracks', () => {
        const trackInfo = {
            id: 'track1',
            kind: 'video',
            direction: 'outbound',
            startTime: 1000,
            statsId: 'track1_stats',
        };
        const stats = {
            [trackInfo.statsId]: {
                type: 'outbound-rtp',
                framesEncoded: 100,
                totalEncodeTime: 10,
                qualityLimitationDurations: {
                    bandwidth: 100,
                    cpu: 200,
                    none: 1000,
                    other: 700,
                },
                qualityLimitationResolutionChanges: 1,
                rid: 'f',
                encodingIndex: 0,
                psnrMeasurements: 2,
                psnrSum: {y: 32, u: 31, v: 26},
                psnrMeasurements: 2,
                psnrSumY: 32,
                psnrSumU: 31,
                psnrSumV: 26,
                powerEfficientEncoder: false,
                encoderImplementation: 'bogus',
            }
        };

        it('should extract encode-related features', () => {
            const pcTrace = [
                { type: 'getStats', timestamp: 1001, value: stats },
            ];
            const features = extractTrackFeatures([], pcTrace, trackInfo);
            expect(features.averageEncodeTime).to.equal(0.1);
            expect(features.bandwidthQualityLimitationPercentage).to.equal(0.05);
            expect(features.cpuQualityLimitationPercentage).to.equal(0.1);
            expect(features.otherQualityLimitationPercentage).to.equal(0.35);
            expect(features.qualityLimitationResolutionChanges).to.equal(1);
            expect(features.rid).to.equal('f');
            expect(features.encodingIndex).to.equal(0);
            expect(features.powerEfficientEncoder).to.equal(false);
            expect(features.encoderImplementation).to.equal('bogus');
        });

        it('should extract features per simulcast layer', () => {
            const layers = [
                {...trackInfo, statsId: 'layer_q'},
                {...trackInfo, statsId: 'layer_f'},
            ];
            const layerStats = {
                layer_q: {
                    type: 'outbound-rtp',
                    rid: 'q',
                    frameWidth: 320,
                    frameHeight: 180,
                    qualityLimitationDurations: {bandwidth: 1000, none: 1000},
                },
                layer_f: {
                    type: 'outbound-rtp',
                    rid: 'f',
                    frameWidth: 1280,
                    frameHeight: 720,
                    qualityLimitationDurations: {bandwidth: 0, none: 2000},
                },
            };
            const pcTrace = [
                { type: 'getStats', timestamp: 1001, value: layerStats },
            ];
            const [q, f] = layers.map(layer => extractTrackFeatures([], pcTrace, layer));
            expect(q.rid).to.equal('q');
            expect(q.maxWidth).to.equal(320);
            expect(q.bandwidthQualityLimitationPercentage).to.equal(0.5);
            expect(f.rid).to.equal('f');
            expect(f.maxWidth).to.equal(1280);
            expect(f.bandwidthQualityLimitationPercentage).to.equal(0);
        });
    });

    describe('for inbound tracks', () => {
        const trackInfo = {
            id: 'track1',
            kind: 'video',
            direction: 'inbound',
            startTime: 1000,
            statsId: 'track1_stats',
        };
        const stats = {
            [trackInfo.statsId]: {
                type: 'inbound-rtp',
                framesDecoded: 100,
                framesDropped: 2,
                totalDecodeTime: 20,
                totalInterFrameDelay: 5,
                freezeCount: 1,
                totalFreezesDuration: 30,
                powerEfficientDecoder: true,
                decoderImplementation: 'some hardware',
                jitterBufferDelay: 10,
                jitterBufferMinimumDelay: 1,
                jitterBufferTargetDelay: 2,
                jitterBufferEmittedCount: 100,
                jitterBufferFlushes: 3,
                totalProcessingDelay: 5,
                framesAssembledFromMultiplePackets: 50,
                totalAssemblyTime: 2.5,
            }
        };
        it('should extract decode-related features', () => {
            const pcTrace = [
                { type: 'getStats', timestamp: 1001, value: stats },
            ];
            const features = extractTrackFeatures([], pcTrace, trackInfo);
            expect(features.averageDecodeTime).to.equal(0.2);
            expect(features.averageInterFrameDelay).to.equal(0.05);
            expect(features.framesDropped).to.equal(2);
        });
        it('should extract freeze-related features', () => {
            const pcTrace = [
                { type: 'getStats', timestamp: 1001, value: stats },
            ];
            const features = extractTrackFeatures([], pcTrace, trackInfo);
            expect(features.freezeCount).to.equal(1);
            expect(features.totalFreezesDuration).to.equal(30);
            expect(features.powerEfficientDecoder).to.equal(true);
            expect(features.decoderImplementation).to.equal('some hardware');
        });
        it('should extract jitter buffer and assembly features', () => {
            const pcTrace = [
                { type: 'getStats', timestamp: 1001, value: stats },
            ];
            const features = extractTrackFeatures([], pcTrace, trackInfo);
            expect(features.jitterBufferDelay).to.equal(10);
            expect(features.jitterBufferMinimumDelay).to.equal(1);
            expect(features.jitterBufferTargetDelay).to.equal(2);
            expect(features.jitterBufferEmittedCount).to.equal(100);
            expect(features.jitterBufferFlushes).to.equal(3);
            expect(features.totalProcessingDelay).to.equal(5);
            expect(features.averageJitterBufferDelay).to.equal(0.1);
            expect(features.averageProcessingDelay).to.equal(0.05);
            expect(features.framesAssembledFromMultiplePackets).to.equal(50);
            expect(features.totalAssemblyTime).to.equal(2.5);
            expect(features.averageAssemblyTime).to.equal(0.05);
        });
    });

    it('should extract codec information', () => {
        const pcTrace = [
            {
                type: 'getStats',
                timestamp: 1001,
                value: {
                    'track1_stats': {
                        type: 'outbound-rtp',
                        codecId: 'codec1',
                        statsId: 'track1_stats'
                    },
                    'codec1': {
                        type: 'codec',
                        mimeType: 'audio/opus',
                        sdpFmtpLine: 'minptime=10;useinbandfec=1',
                    },
                },
            },
        ];
        const features = extractTrackFeatures([], pcTrace, trackInfo);
        expect(features.codecMimeType).to.equal('audio/opus');
        expect(features.codecSdpFmtpLine).to.equal('minptime=10;useinbandfec=1');
    });

    it('should handle missing sdpFmtpLine', () => {
        const pcTrace = [
            {
                type: 'getStats',
                timestamp: 1001,
                value: {
                    'track1_stats': {
                        type: 'outbound-rtp',
                        codecId: 'codec1',
                        statsId: 'track1_stats'
                    },
                    'codec1': {
                        type: 'codec',
                        mimeType: 'video/VP8',
                    },
                },
            },
        ];
        const features = extractTrackFeatures([], pcTrace, trackInfo);
        expect(features.codecMimeType).to.equal('video/VP8');
        expect(features.codecSdpFmtpLine).to.equal('');
    });

    describe('L4S related features', () => {
        it('should extract L4S features for outbound tracks', () => {
            const pcTrace = [
                {
                    type: 'getStats',
                    timestamp: 1001,
                    value: {
                        'track1_stats': {
                            type: 'outbound-rtp',
                            packetsSentWithEct1: 50,
                            remoteId: 'r',
                        },
                        'r': {
                            type: 'remote-inbound-rtp',
                            packetsReceivedWithEct1: 40,
                            packetsReceivedWithCe: 5,
                            packetsWithBleachedEct1Marking: 5,
                            packetsReportedAsLost: 3,
                            packetsReportedAsLostButRecovered: 1,
                        },
                    },
                },
            ];
            const features = extractTrackFeatures([], pcTrace, trackInfo);
            expect(features.packetsSentWithEct1).to.equal(50);
            expect(features.packetsReceivedWithEct1).to.equal(40);
            expect(features.packetsReceivedWithCe).to.equal(5);
            expect(features.packetsWithBleachedEct1Marking).to.equal(5);
            expect(features.packetsReportedAsLost).to.equal(3);
            expect(features.packetsReportedAsLostButRecovered).to.equal(1);
        });

        it('should extract L4S features for inbound tracks', () => {
            const pcTrace = [
                {
                    type: 'getStats',
                    timestamp: 1001,
                    value: {
                        'track1_stats': {
                            type: 'inbound-rtp',
                            packetsReceivedWithEct1: 40,
                            packetsReceivedWithCe: 5,
                            packetsReportedAsLost: 3,
                            packetsReportedAsLostButRecovered: 1,
                        },
                    },
                },
            ];
            const features = extractTrackFeatures([], pcTrace, {...trackInfo, direction: 'inbound'});
            expect(features.packetsReceivedWithEct1).to.equal(40);
            expect(features.packetsReceivedWithCe).to.equal(5);
            expect(features.packetsReportedAsLost).to.equal(3);
            expect(features.packetsReportedAsLostButRecovered).to.equal(1);
            expect(features.packetsSentWithEct1).to.be.undefined;
        });

        it('should leave L4S features undefined when not reported', () => {
            const pcTrace = [
                {
                    type: 'getStats',
                    timestamp: 1001,
                    value: {
                        'track1_stats': {type: 'outbound-rtp', remoteId: 'r'},
                        'r': {type: 'remote-inbound-rtp'},
                    },
                },
            ];
            const features = extractTrackFeatures([], pcTrace, trackInfo);
            expect(features.packetsReportedAsLost).to.be.undefined;
            expect(features.packetsReportedAsLostButRecovered).to.be.undefined;
        });
    });

    describe('hasNullVideoDecoder', () => {
        it('should extract hasNullVideoDecoder for inbound video tracks', () => {
            const trackInfo = {
                direction: 'inbound',
                id: 'track1',
                kind: 'video',
                startTime: 1000,
                statsId: 'track1_stats',
            };
            const pcTrace = [
                {
                    timestamp: 1001,
                    type: 'getStats',
                    value: {
                        'track1_stats': {
                            decoderImplementation: 'NullVideoDecoder',
                        },
                    },
                },
            ];
            const features = extractTrackFeatures([], pcTrace, trackInfo);
            expect(features.hasNullVideoDecoder).to.equal(true);
        });

        it('should return false if NullVideoDecoder was not used', () => {
            const trackInfo = {
                direction: 'inbound',
                id: 'track1',
                kind: 'video',
                startTime: 1000,
                statsId: 'track1_stats',
            };
            const pcTrace = [
                {
                    timestamp: 1001,
                    type: 'getStats',
                    value: {
                        'track1_stats': {
                            decoderImplementation: 'libvpx',
                        },
                    },
                },
            ];
            const features = extractTrackFeatures([], pcTrace, trackInfo);
            expect(features.hasNullVideoDecoder).to.equal(false);
        });

        it('should return undefined for outbound tracks', () => {
            const trackInfo = {
                direction: 'outbound',
                id: 'track1',
                kind: 'video',
                startTime: 1000,
                statsId: 'track1_stats',
            };
            const pcTrace = [
                {
                    timestamp: 1001,
                    type: 'getStats',
                    value: {
                        'track1_stats': {
                            decoderImplementation: 'NullVideoDecoder',
                        },
                    },
                },
            ];
            const features = extractTrackFeatures([], pcTrace, trackInfo);
            expect(features.hasNullVideoDecoder).to.be.undefined;
        });
    });

    describe('hasDecoderFallback', () => {
        const trackInfo = {
            direction: 'inbound',
            id: 'track1',
            kind: 'video',
            startTime: 1000,
            statsId: 'track1_stats',
        };
        const trace = (...stats) => stats.map((stat, i) => ({
            timestamp: 1001 + i,
            type: 'getStats',
            value: {
                'track1_stats': {codecId: 'codec1', framesDecoded: 1, ...stat},
            },
        }));
        const efficient = {powerEfficientDecoder: true};
        const inefficient = {powerEfficientDecoder: false};

        it('should return true when switching from true to false', () => {
            const features = extractTrackFeatures([], trace(efficient, efficient, inefficient), trackInfo);
            expect(features.hasDecoderFallback).to.equal(true);
        });

        it('should return false when the codec changes', () => {
            const features = extractTrackFeatures([], trace(efficient, {...inefficient, codecId: 'codec2'}), trackInfo);
            expect(features.hasDecoderFallback).to.equal(false);
        });

        it('should return undefined for outbound tracks', () => {
            const features = extractTrackFeatures([], trace(efficient, inefficient), {...trackInfo, direction: 'outbound'});
            expect(features.hasDecoderFallback).to.be.undefined;
        });
    });

    describe('audio concealment features', () => {
        const trackInfo = {
            direction: 'inbound',
            id: 'track1',
            kind: 'audio',
            startTime: 1000,
            statsId: 'track1_stats',
        };
        it('should extract concealment features for inbound audio tracks', () => {
            const pcTrace = [
                {
                    timestamp: 1001,
                    type: 'getStats',
                    value: {
                        'track1_stats': {
                            concealedSamples: 1473,
                            insertedSamplesForDeceleration: 981,
                            removedSamplesForAcceleration: 327,
                            totalSamplesReceived: 49050,
                            type: 'inbound-rtp',
                        },
                    },
                },
            ];
            const features = extractTrackFeatures([], pcTrace, trackInfo);
            expect(features.concealedSamples).to.equal(1473);
            expect(features.totalSamplesReceived).to.equal(49050);
            expect(features.concealmentPercentage).to.equal(1473 / 49050);
            expect(features.insertedSamplesForDeceleration).to.equal(981);
            expect(features.removedSamplesForAcceleration).to.equal(327);
            expect(features.decelerationPercentage).to.equal(981 / 49050);
            expect(features.accelerationPercentage).to.equal(327 / 49050);
        });

        it('should return undefined for time-stretching features if the sample counts are missing', () => {
            const pcTrace = [
                {
                    timestamp: 1001,
                    type: 'getStats',
                    value: {
                        'track1_stats': {
                            concealedSamples: 1473,
                            totalSamplesReceived: 49050,
                            type: 'inbound-rtp',
                        },
                    },
                },
            ];
            const features = extractTrackFeatures([], pcTrace, trackInfo);
            expect(features.insertedSamplesForDeceleration).to.be.undefined;
            expect(features.removedSamplesForAcceleration).to.be.undefined;
            expect(features.decelerationPercentage).to.be.undefined;
            expect(features.accelerationPercentage).to.be.undefined;
        });

        it('should return undefined if concealedSamples is missing', () => {
            const pcTrace = [
                {
                    timestamp: 1001,
                    type: 'getStats',
                    value: {
                        'track1_stats': {
                            totalSamplesReceived: 49050,
                            type: 'inbound-rtp',
                        },
                    },
                },
            ];
            const features = extractTrackFeatures([], pcTrace, trackInfo);
            expect(features.concealedSamples).to.be.undefined;
            expect(features.concealmentPercentage).to.be.undefined;
        });

        it('should return undefined for outbound tracks', () => {
            const outboundTrackInfo = {
                direction: 'outbound',
                id: 'track1',
                kind: 'audio',
                startTime: 1000,
                statsId: 'track1_stats',
            };
            const pcTrace = [
                {
                    timestamp: 1001,
                    type: 'getStats',
                    value: {
                        'track1_stats': {
                            concealedSamples: 1473,
                            insertedSamplesForDeceleration: 981,
                            removedSamplesForAcceleration: 327,
                            totalSamplesReceived: 49050,
                            type: 'outbound-rtp',
                        },
                    },
                },
            ];
            const features = extractTrackFeatures([], pcTrace, outboundTrackInfo);
            expect(features.concealedSamples).to.be.undefined;
            expect(features.totalSamplesReceived).to.be.undefined;
            expect(features.concealmentPercentage).to.be.undefined;
            expect(features.insertedSamplesForDeceleration).to.be.undefined;
            expect(features.removedSamplesForAcceleration).to.be.undefined;
            expect(features.decelerationPercentage).to.be.undefined;
            expect(features.accelerationPercentage).to.be.undefined;
        });
    });

    describe('audio jitter buffer flush features', () => {
        const trackInfo = {
            direction: 'inbound',
            id: 'track1',
            kind: 'audio',
            startTime: 1000,
            statsId: 'track1_stats',
        };
        // getStats is polled once a second; jitterBufferFlushes steps up every flushIntervalMs.
        const traceFromFlushes = (flushes, flushIntervalMs = 4000) => {
            const trace = [];
            for (let t = 0; t <= flushes * flushIntervalMs; t += 1000) {
                trace.push({
                    timestamp: 1000 + t,
                    type: 'getStats',
                    value: {'track1_stats': {jitterBufferFlushes: Math.floor(t / flushIntervalMs), type: 'inbound-rtp'}},
                });
            }
            return trace;
        };

        it('detects a roughly four-second flush cadence', () => {
            const features = extractTrackFeatures([], traceFromFlushes(5), trackInfo);
            expect(features.hasPeriodicJitterBufferFlushes).to.equal(true);
        });

        it('does not flag flushes that are too far apart', () => {
            const features = extractTrackFeatures([], traceFromFlushes(4, 8000), trackInfo);
            expect(features.hasPeriodicJitterBufferFlushes).to.equal(false);
        });
    });

    describe('timeToFirstFrame', () => {
        const trackInfo = {
            direction: 'inbound',
            id: 'track1',
            kind: 'video',
            startTime: 1000,
            statsId: 'track1_stats',
        };

        it('should extract the delta between ontrack and the unmute event', () => {
            const pcTrace = [
                {timestamp: 2200, type: 'MediaStreamTrack.onunmute', value: 'track1'},
            ];
            const features = extractTrackFeatures([], pcTrace, trackInfo);
            expect(features.timeToFirstFrame).to.equal(1200);
        });

        it('should return undefined if there is no unmute event', () => {
            const features = extractTrackFeatures([], [], trackInfo);
            expect(features.timeToFirstFrame).to.be.undefined;
        });

        it('should return undefined for outbound tracks', () => {
            const outboundTrackInfo = {
                direction: 'outbound',
                id: 'track1',
                kind: 'video',
                startTime: 1000,
                statsId: 'track1_stats',
            };
            const pcTrace = [
                {timestamp: 2200, type: 'MediaStreamTrack.onunmute', value: 'track1'},
            ];
            const features = extractTrackFeatures([], pcTrace, outboundTrackInfo);
            expect(features.timeToFirstFrame).to.be.undefined;
        });

        it('should ignore unmute events for other tracks', () => {
            const pcTrace = [
                {timestamp: 2200, type: 'MediaStreamTrack.onunmute', value: 'track2'},
            ];
            const features = extractTrackFeatures([], pcTrace, trackInfo);
            expect(features.timeToFirstFrame).to.be.undefined;
        });

        it('should use the first unmute event when the track mutes and unmutes again', () => {
            const pcTrace = [
                {timestamp: 2200, type: 'MediaStreamTrack.onunmute', value: 'track1'},
                {timestamp: 3000, type: 'MediaStreamTrack.onmute', value: 'track1'},
                {timestamp: 4000, type: 'MediaStreamTrack.onunmute', value: 'track1'},
                {timestamp: 5000, type: 'MediaStreamTrack.onmute', value: 'track1'},
            ];
            const features = extractTrackFeatures([], pcTrace, trackInfo);
            expect(features.timeToFirstFrame).to.equal(1200);
        });

        it('should return undefined if the unmute event predates the track', () => {
            const pcTrace = [
                {timestamp: 900, type: 'MediaStreamTrack.onunmute', value: 'track1'},
            ];
            const features = extractTrackFeatures([], pcTrace, trackInfo);
            expect(features.timeToFirstFrame).to.be.undefined;
        });
    });

    describe('screenshareFeatures', () => {
        const extension = 'a=extmap:6 http://www.webrtc.org/experiments/rtp-hdrext/video-content-type\r\n';
        const description = (type, withExtension, port = 9) => ({
            type,
            sdp: 'v=0\r\no=- 1 1 IN IP4 0.0.0.0\r\ns=-\r\nt=0 0\r\n' +
                `m=video ${port} UDP/TLS/RTP/SAVPF 96\r\na=mid:1\r\n` +
                (withExtension ? extension : ''),
        });
        const inboundVideo = {
            direction: 'inbound',
            id: 'track1',
            kind: 'video',
            startTime: 1000,
            statsId: 'inbound1',
        };
        const trace = (localExtension, remoteExtension, stats) => [
            {timestamp: 1000, type: 'setRemoteDescription', value: description('offer', remoteExtension)},
            {timestamp: 1001, type: 'setLocalDescription', value: description('answer', localExtension)},
            {timestamp: 2000, type: 'getStats', value: {inbound1: {mid: '1', type: 'inbound-rtp', ...stats}}},
        ];

        it('detects a screenshare when the extension is negotiated', () => {
            const features = extractTrackFeatures([], trace(true, true, {contentType: 'screenshare'}), inboundVideo);
            expect(features.isScreenshare).to.equal(true);
        });

        it('knows a track is no screenshare when the extension is negotiated', () => {
            const features = extractTrackFeatures([], trace(true, true, {}), inboundVideo);
            expect(features.isScreenshare).to.equal(false);
        });

        it('does not know without the extension', () => {
            const features = extractTrackFeatures([], trace(true, false, {}), inboundVideo);
            expect(features.isScreenshare).to.be.undefined;
        });

        it('uses the m-line when it was first negotiated', () => {
            const pcTrace = [
                {timestamp: 900, type: 'setRemoteDescription', value: description('offer', false, 0)},
                ...trace(true, true, {}),
                {timestamp: 3000, type: 'setRemoteDescription', value: description('offer', false)},
                {timestamp: 3001, type: 'setLocalDescription', value: description('answer', false)},
            ];
            const features = extractTrackFeatures([], pcTrace, inboundVideo);
            expect(features.isScreenshare).to.equal(false);
        });

        it('does not need the extension for outbound tracks', () => {
            const outboundVideo = {...inboundVideo, direction: 'outbound'};
            expect(extractTrackFeatures([], trace(false, false, {contentType: 'screenshare'}), outboundVideo).isScreenshare).to.equal(true);
            expect(extractTrackFeatures([], trace(false, false, {}), outboundVideo).isScreenshare).to.equal(false);
        });

        it('returns undefined for audio tracks', () => {
            const features = extractTrackFeatures([], trace(true, true, {contentType: 'screenshare'}), {...inboundVideo, kind: 'audio'});
            expect(features.isScreenshare).to.be.undefined;
        });
    });

    describe('loss, round trip time and bitrate', () => {
        const trackInfo = direction => ({direction, id: 'track1', kind: 'video', startTime: 1000, statsId: 'rtp'});
        const trace = (...reports) => reports.map((value, i) => ({timestamp: 1000 + i * 2000, type: 'getStats', value}));

        it('extracts features for outbound tracks', () => {
            const features = extractTrackFeatures([], trace(
                {rtp: {bytesSent: 0}},
                {rtp: {bytesSent: 1000}},
                {
                    remote: {packetsLost: 5, roundTripTimeMeasurements: 4, totalRoundTripTime: 0.5},
                    rtp: {bytesSent: 5000, packetsSent: 100, remoteId: 'remote'},
                }
            ), trackInfo('outbound'));
            expect(features.averageBitrate).to.equal(16000);
            expect(features.averageRoundTripTime).to.equal(0.125);
            expect(features.packetsLost).to.equal(5);
            expect(features.packetLossPercentage).to.equal(0.05);
        });

        it('extracts features for inbound tracks', () => {
            const features = extractTrackFeatures([], trace(
                {rtp: {bytesReceived: 1000}},
                {rtp: {bytesReceived: 5000, packetsLost: 25, packetsReceived: 75}}
            ), trackInfo('inbound'));
            expect(features.averageBitrate).to.equal(16000);
            expect(features.averageRoundTripTime).to.be.undefined;
            expect(features.packetsLost).to.equal(25);
            expect(features.packetLossPercentage).to.equal(0.25);
        });

        it('does not report a negative loss percentage', () => {
            const features = extractTrackFeatures([], trace({rtp: {packetsLost: -2, packetsReceived: 100}}), trackInfo('inbound'));
            expect(features.packetsLost).to.equal(-2);
            expect(features.packetLossPercentage).to.equal(0);
        });

        it('returns undefined without remote stats or a second report', () => {
            const features = extractTrackFeatures([], trace({rtp: {bytesSent: 1000, packetsSent: 10}}), trackInfo('outbound'));
            expect(features.averageBitrate).to.be.undefined;
            expect(features.averageRoundTripTime).to.be.undefined;
            expect(features.packetsLost).to.be.undefined;
            expect(features.packetLossPercentage).to.be.undefined;
        });
    });

    describe('pauses', () => {
        const trace = [{timestamp: 2000, type: 'getStats', value: {rtp: {pauseCount: 2, totalPausesDuration: 12.5}}}];

        it('extracts pauses for inbound tracks', () => {
            const features = extractTrackFeatures([], trace, {direction: 'inbound', kind: 'video', startTime: 1000, statsId: 'rtp'});
            expect(features.pauseCount).to.equal(2);
            expect(features.totalPausesDuration).to.equal(12.5);
        });

        it('returns undefined for outbound tracks', () => {
            const features = extractTrackFeatures([], trace, {direction: 'outbound', kind: 'video', startTime: 1000, statsId: 'rtp'});
            expect(features.pauseCount).to.be.undefined;
            expect(features.totalPausesDuration).to.be.undefined;
        });
    });

    describe('audible concealment', () => {
        const extract = (direction, stats) => extractTrackFeatures([],
            [{timestamp: 2000, type: 'getStats', value: {rtp: stats}}],
            {direction, kind: 'audio', startTime: 1000, statsId: 'rtp'});
        const stats = {concealedSamples: 300, concealmentEvents: 3, silentConcealedSamples: 100, totalSamplesReceived: 1000};

        it('extracts features for inbound tracks', () => {
            const features = extract('inbound', stats);
            expect(features.concealmentEvents).to.equal(3);
            expect(features.silentConcealedSamples).to.equal(100);
            expect(features.audibleConcealmentPercentage).to.equal(0.2);
        });

        it('returns undefined without silentConcealedSamples or samples', () => {
            expect(extract('inbound', {concealedSamples: 300, totalSamplesReceived: 1000}).audibleConcealmentPercentage).to.be.undefined;
            expect(extract('inbound', {...stats, totalSamplesReceived: 0}).audibleConcealmentPercentage).to.be.undefined;
        });

        it('returns undefined for outbound tracks', () => {
            const features = extract('outbound', stats);
            expect(features.concealmentEvents).to.be.undefined;
            expect(features.silentConcealedSamples).to.be.undefined;
            expect(features.audibleConcealmentPercentage).to.be.undefined;
        });
    });
});

import {extractClientFeatures} from '../features.js';

describe('extractClientFeatures', () => {
    it('should extract basic client features correctly', () => {
        const clientTrace = [
            { type: 'create', value: { startTime: 1000, duration: 500, userAgentData: 'ua', hardwareConcurrency: 4, deviceMemory: 8, cpuPerformance: 3, screen: 'screen', window: 'window', reloadCount: 3 }, timestamp: 1000 },
            { type: 'navigator.mediaDevices.getUserMedia', value: { audio: true, video: false }, timestamp: 1001 },
            { type: 'navigator.mediaDevices.getUserMediaOnSuccess', value: [['audio', 'audio-id', 'ACME mic (0000:0000)', 'stream-id']], timestamp: 1002 },
            { type: 'navigator.mediaDevices.getDisplayMedia', value: { video: true }, timestamp: 1003 },
            { type: 'navigator.mediaDevices.getDisplayMediaOnSuccess', value: [], timestamp: 1004 },
            { type: 'navigator.mediaDevices.enumerateDevices', timestamp: 1005 },
            { type: 'navigator.mediaDevices.getUserMediaOnFailure', timestamp: 1006, value: 'NotAllowedError' },
        ];

        const features = extractClientFeatures(clientTrace);

        expect(features).to.deep.equal({
            startTime: 1000,
            duration: 6,
            userAgentData: 'ua',
            hardwareConcurrency: 4,
            deviceMemory: 8,
            cpuPerformance: 3,
            screen: 'screen',
            window: 'window',
            reloadCount: 3,
            operatingSystem: undefined,
            webSocketConnectionTime: undefined,
            audioDeviceUsbId: '0000:0000',
            videoDeviceUsbId: undefined,
            calledGetUserMedia: true,
            calledGetUserMediaAudio: true,
            calledGetUserMediaCombined: false,
            calledGetUserMediaVideo: false,
            getUserMediaDelay: 1,
            getUserMediaError: 'NotAllowedError',
            getUserMediaErrorCount: 1,
            getUserMediaSuccessCount: 1,
            calledGetDisplayMedia: true,
            calledGetDisplayMediaAudio: false,
            calledGetDisplayMediaVideo: true,
            getDisplayMediaErrorCount: 0,
            getDisplayMediaSuccessCount: 1,
            getDisplayMediaSurface: undefined,
            enumerateDevicesCount: 1
        });
    });

    it('ignores row keys in the create event', () => {
        const clientTrace = [
            { type: 'create', value: { id: 1, dumpId: 2, startTime: 0, hardwareConcurrency: 4 }, timestamp: 1000 },
        ];
        const features = extractClientFeatures(clientTrace);
        expect(features).to.not.have.any.keys('id', 'dumpId');
        expect(features.startTime).to.equal(1000);
        expect(features.hardwareConcurrency).to.equal(4);
    });

    it('should handle traces with no getUserMedia or getDisplayMedia calls', () => {
        const clientTrace = [
            { type: 'create', value: { startTime: 1000, duration: 500, userAgentData: 'ua', hardwareConcurrency: 4, deviceMemory: 8, screen: 'screen', window: 'window' }, timestamp: 1000 },
            { timestamp: 1007 }
        ];

        const features = extractClientFeatures(clientTrace);

        expect(features).to.deep.equal({
            startTime: 1000,
            duration: 7,
            userAgentData: 'ua',
            hardwareConcurrency: 4,
            deviceMemory: 8,
            screen: 'screen',
            window: 'window',
            operatingSystem: undefined,
            webSocketConnectionTime: undefined,
            audioDeviceUsbId: undefined,
            videoDeviceUsbId: undefined,
            calledGetUserMedia: false,
            calledGetUserMediaAudio: false,
            calledGetUserMediaCombined: false,
            calledGetUserMediaVideo: false,
            getUserMediaDelay: undefined,
            getUserMediaError: undefined,
            getUserMediaErrorCount: 0,
            getUserMediaSuccessCount: 0,
            calledGetDisplayMedia: false,
            calledGetDisplayMediaAudio: false,
            calledGetDisplayMediaVideo: false,
            getDisplayMediaErrorCount: 0,
            getDisplayMediaSuccessCount: 0,
            getDisplayMediaSurface: undefined,
            enumerateDevicesCount: 0
        });
    });

    it('should handle combined audio and video in getUserMedia', () => {
        const clientTrace = [
            { type: 'create', value: { startTime: 1000, duration: 500, userAgentData: 'ua', hardwareConcurrency: 4, deviceMemory: 8, screen: 'screen', window: 'window' }, timestamp: 1000 },
            { type: 'navigator.mediaDevices.getUserMedia', value: { audio: true, video: true }, timestamp: 1001 },
            { timestamp: 1002 }
        ];

        const features = extractClientFeatures(clientTrace);

        expect(features.calledGetUserMediaCombined).to.be.true;
        expect(features.calledGetUserMediaAudio).to.be.true;
        expect(features.calledGetUserMediaVideo).to.be.true;
    });

    it('should not count an absent constraint as requested', () => {
        const clientTrace = [
            { type: 'create', value: { startTime: 1000 }, timestamp: 1000 },
            { type: 'navigator.mediaDevices.getUserMedia', value: { video: true }, timestamp: 1001 },
            { type: 'navigator.mediaDevices.getUserMedia', value: { audio: true }, timestamp: 1002 },
            { type: 'navigator.mediaDevices.getDisplayMedia', value: { video: true }, timestamp: 1003 },
            { timestamp: 1004 }
        ];

        const features = extractClientFeatures(clientTrace);

        // getUserMedia({video: true}) does not request audio; {audio: true} does not request video.
        expect(features.calledGetUserMediaAudio).to.be.true;
        expect(features.calledGetUserMediaVideo).to.be.true;
        expect(features.calledGetUserMediaCombined).to.be.false;
        // getDisplayMedia audio defaults off, so an absent audio constraint is not a request.
        expect(features.calledGetDisplayMediaAudio).to.be.false;
        expect(features.calledGetDisplayMediaVideo).to.be.true;
    });

    it('should extract track features (ended and short duration)', () => {
        const clientTrace = [
            { type: 'create', value: { startTime: 1000 }, timestamp: 1000 },
            {
                type: 'navigator.mediaDevices.getUserMediaOnSuccess',
                value: [
                    ['audio', 'audio-id', 'label', 'stream-id'],
                    ['video', 'video-id', 'label', 'stream-id']
                ],
                timestamp: 1100
            },
            {
                type: 'MediaStreamTrack.onended',
                value: 'audio-id',
                timestamp: 1500 // 400ms duration
            },
            {
                type: 'MediaStreamTrack.onended',
                value: 'video-id',
                timestamp: 2500 // 1400ms duration
            }
        ];

        const features = extractClientFeatures(clientTrace);

        expect(features.audioEnded).to.be.true;
        expect(features.audioShortDuration).to.be.true;
        expect(features.videoEnded).to.be.true;
        expect(features.videoShortDuration).to.be.undefined;
    });

    describe('device usb ids', () => {
        const traceWithLabels = (...labels) => [
            { type: 'create', value: { startTime: 1000 }, timestamp: 1000 },
            {
                type: 'navigator.mediaDevices.getUserMediaOnSuccess',
                value: labels.map(([kind, label]) => [kind, kind + '-id', label, 'stream-id']),
                timestamp: 1100
            }
        ];

        it('should extract the usb id of the audio and video device', () => {
            const features = extractClientFeatures(traceWithLabels(
                ['audio', 'ACME mic (0000:0000)'],
                ['video', 'ACME cam (0000:0000)']
            ));

            expect(features.audioDeviceUsbId).to.equal('0000:0000');
            expect(features.videoDeviceUsbId).to.equal('0000:0000');
        });

        it('should be undefined for devices without a usb id', () => {
            const features = extractClientFeatures(traceWithLabels(
                ['audio', 'Default'],
                ['video', 'fake_device_0']
            ));

            expect(features.audioDeviceUsbId).to.be.undefined;
            expect(features.videoDeviceUsbId).to.be.undefined;
        });

        it('should not treat other parenthesized suffixes as a usb id', () => {
            const features = extractClientFeatures(traceWithLabels(['audio', 'MacBook Pro Microphone (Built-in)']));

            expect(features.audioDeviceUsbId).to.be.undefined;
        });

        it('should use the first device of that kind', () => {
            const clientTrace = [
                ...traceWithLabels(['audio', 'ACME mic (0000:0000)']),
                {
                    type: 'navigator.mediaDevices.getUserMediaOnSuccess',
                    value: [['audio', 'audio-id-2', 'ACME other mic (1111:1111)', 'stream-id']],
                    timestamp: 1200
                }
            ];

            expect(extractClientFeatures(clientTrace).audioDeviceUsbId).to.equal('0000:0000');
        });
    });

    describe('getDisplayMediaSurface', () => {
        const traceWithDisplayLabel = (label) => [
            { type: 'create', value: { startTime: 1000 }, timestamp: 1000 },
            {
                type: 'navigator.mediaDevices.getDisplayMediaOnSuccess',
                value: [['video', 'video-id', label, 'stream-id']],
                timestamp: 1100
            }
        ];

        it('should derive the surface from Chromium labels', () => {
            expect(extractClientFeatures(traceWithDisplayLabel('screen:0:0')).getDisplayMediaSurface).to.equal('screen');
            expect(extractClientFeatures(traceWithDisplayLabel('window:1234:0')).getDisplayMediaSurface).to.equal('window');
            expect(extractClientFeatures(traceWithDisplayLabel('web-contents-media-stream://1:2')).getDisplayMediaSurface)
                .to.equal('tab');
        });

        it('should be undefined for unknown or excluded labels', () => {
            expect(extractClientFeatures(traceWithDisplayLabel('Screen 1')).getDisplayMediaSurface).to.be.undefined;
            expect(extractClientFeatures(traceWithDisplayLabel('')).getDisplayMediaSurface).to.be.undefined;
        });

        it('should use the first recognized video track', () => {
            const clientTrace = [
                ...traceWithDisplayLabel('window:1234:0'),
                {
                    type: 'navigator.mediaDevices.getDisplayMediaOnSuccess',
                    value: [['audio', 'audio-id', 'System Audio', 'stream-id'], ['video', 'video-id-2', 'screen:0:0', 'stream-id']],
                    timestamp: 1200
                }
            ];

            expect(extractClientFeatures(clientTrace).getDisplayMediaSurface).to.equal('window');
        });
    });

    describe('getUserMediaDelay', () => {
        const event = (suffix, timestamp, id) => ({
            type: 'navigator.mediaDevices.getUserMedia' + suffix,
            value: suffix === 'OnSuccess' ? [] : {audio: true},
            timestamp,
            extra: [id],
        });
        const extract = (...events) => extractClientFeatures([{ type: 'create', value: {}, timestamp: 1000 }, ...events]);

        it('should match the result to the first call', () => {
            const features = extract(event('', 1100, 'gum-0'), event('', 1200, 'gum-1'),
                event('OnSuccess', 1300, 'gum-1'), event('OnSuccess', 4100, 'gum-0'));
            expect(features.getUserMediaDelay).to.equal(3000);
        });

        it('should skip failed calls', () => {
            const features = extract(event('', 1100, 'gum-0'), event('OnFailure', 2100, 'gum-0'),
                event('', 3000, 'gum-1'), event('OnSuccess', 3250, 'gum-1'));
            expect(features.getUserMediaDelay).to.equal(250);
        });

        it('should skip a success without a call', () => {
            const features = extract(event('OnSuccess', 1100, 'gum-0'),
                event('', 3000, 'gum-1'), event('OnSuccess', 3250, 'gum-1'));
            expect(features.getUserMediaDelay).to.equal(250);
        });

        it('should be undefined when no call succeeds', () => {
            const features = extract(event('', 1100, 'gum-0'), event('OnFailure', 2100, 'gum-0'));
            expect(features.getUserMediaDelay).to.be.undefined;
        });
    });

    describe('operatingSystem', () => {
        it('should derive the OS family from userAgentData.platform', () => {
            const clientTrace = [
                { type: 'create', value: { startTime: 1000, userAgentData: { platform: 'Windows' } }, timestamp: 1000 },
                { timestamp: 1001 }
            ];

            expect(extractClientFeatures(clientTrace).operatingSystem).to.equal('Windows');
        });

        it('should be undefined when userAgentData is absent (non-Chromium)', () => {
            const clientTrace = [
                { type: 'create', value: { startTime: 1000 }, timestamp: 1000 },
                { timestamp: 1001 }
            ];

            expect(extractClientFeatures(clientTrace).operatingSystem).to.be.undefined;
        });
    });
});

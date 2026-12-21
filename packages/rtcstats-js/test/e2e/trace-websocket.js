import {expect} from '@esm-bundle/chai';
import sinon from 'sinon';

import {WebSocketTrace} from '../../trace-websocket.js';
import {compressMethod} from '@rtcstats/rtcstats-shared';
import {obfuscateAddress} from '@rtcstats/rtcstats-shared/address-obfuscator.js';

class MockWebSocket extends EventTarget{
    constructor(...args) {
        super();
        this.readyState = WebSocket.CONNECTING;
        this.send = sinon.stub();
        this.close = sinon.stub();
    }
    async mockOpen() {
        this.readyState = WebSocket.OPEN;
        this.dispatchEvent(new Event('open'));
        // Flush any events.
        await new Promise(r => setTimeout(r, 10));
    }
    async mockRefuse() {
        this.readyState = WebSocket.CLOSED;
        this.dispatchEvent(new Event('error'));
        // Flush any events.
        await new Promise(r => setTimeout(r, 10));
    }
}

const RELOAD_COUNT_KEY = 'rtcstatsReloadCount';
const TEST_WSURL = 'wss://example.com:8080';
describe('WebSocketTrace', () => {
    let wsStub;
    let wsInstance;
    beforeEach(() => {
        wsStub = sinon.stub(window, 'WebSocket');
        wsInstance = new MockWebSocket();
        wsStub.withArgs(TEST_WSURL).returns(wsInstance);
    });
    afterEach(() =>{
        wsStub.restore();
    });

    it('buffers before connect', async () => {
        const trace = new WebSocketTrace();
        trace('something', null);
        trace.connect(TEST_WSURL);
        await wsInstance.mockOpen();
        expect(wsInstance.send.callCount).to.at.least(2);
        expect(JSON.parse(wsInstance.send.getCall(0).args)[0]).to.equal('something');
        expect(JSON.parse(wsInstance.send.getCall(0).args)[1]).to.equal(null);
    });

    it('buffers while connecting', async () => {
        const trace = new WebSocketTrace();
        trace.connect(TEST_WSURL);
        trace('something', null);
        await wsInstance.mockOpen();
        expect(wsInstance.send.callCount).to.at.least(3);
        expect(JSON.parse(wsInstance.send.getCall(1).args)[0]).to.equal('something');
        expect(JSON.parse(wsInstance.send.getCall(1).args)[1]).to.equal(null);
    });

    it('sends metadata and ws connection time on connect', async () => {
        const trace = new WebSocketTrace();
        trace.connect(TEST_WSURL);
        await wsInstance.mockOpen();
        expect(wsInstance.send.callCount).to.be.at.least(2);
        expect(JSON.parse(wsInstance.send.getCall(0).args)[1]).to.equal(null);
        expect(JSON.parse(wsInstance.send.getCall(0).args)[2]).to.be.an('object');
    });

    it('sends metadata and ws connection time on reconnect', async () => {
        const trace = new WebSocketTrace();
        trace.connect(TEST_WSURL);
        await wsInstance.mockOpen();
        expect(wsInstance.send.callCount).to.be.at.least(2);
        expect(JSON.parse(wsInstance.send.getCall(0).args)[0]).to.equal(compressMethod('create'));
        expect(JSON.parse(wsInstance.send.getCall(0).args)[1]).to.equal(null);
        expect(JSON.parse(wsInstance.send.getCall(0).args)[2]).to.be.an('object');

        // Now reconnect.
        trace.connect(TEST_WSURL);
        await wsInstance.mockOpen();
        expect(wsInstance.send.callCount).to.be.at.least(4);
        expect(JSON.parse(wsInstance.send.getCall(2).args)[0]).to.equal(compressMethod('create'));
        expect(JSON.parse(wsInstance.send.getCall(2).args)[1]).to.equal(null);
        expect(JSON.parse(wsInstance.send.getCall(2).args)[2]).to.be.an('object');
    });

    it('adds the timestamp at which the event was traced', async () => {
        const trace = new WebSocketTrace();
        const before = Date.now();
        trace.connect(TEST_WSURL);
        const after = Date.now();
        await new Promise(r => setTimeout(r, 50));
        await wsInstance.mockOpen();
        expect(wsInstance.send.callCount).to.be.at.least(1);
        expect(JSON.parse(wsInstance.send.getCall(0).args)[3]).to.be.within(before, after);
    });

    it('allows passing a peerconnection as second argument and looks up the rtcStatsId', async () => {
        const trace = new WebSocketTrace();
        const pc = new RTCPeerConnection();
        pc.__rtcStatsId = 'something for test';

        trace.connect(TEST_WSURL);
        await wsInstance.mockOpen();
        trace('method', pc);
        expect(wsInstance.send.callCount).to.be.at.least(3);
        expect(JSON.parse(wsInstance.send.getCall(2).args)[1]).to.equal(pc.__rtcStatsId);
    });

    it('closes existing connections if connect is called again', () => {
        const trace = new WebSocketTrace();
        trace.connect(TEST_WSURL);
        trace.connect(TEST_WSURL);
        expect(wsInstance.close.callCount).to.equal(1);
    });

    it('closes existing connections if close is called', () => {
        const trace = new WebSocketTrace();
        trace.connect(TEST_WSURL);
        trace.close();
        expect(wsInstance.close.callCount).to.equal(1);
    });

    it('close() does not reset the timestamp baseline when there is no connection', async () => {
        const trace = new WebSocketTrace();
        const before = Date.now();
        trace('something', null);
        trace.close();
        trace.connect(TEST_WSURL);
        await wsInstance.mockOpen();
        const after = Date.now();

        expect(wsInstance.send.callCount).to.be.at.least(2);
        const firstArgs = JSON.parse(wsInstance.send.getCall(0).args);
        const secondArgs = JSON.parse(wsInstance.send.getCall(1).args);
        expect(firstArgs[0]).to.equal(compressMethod('something'));
        expect(secondArgs[0]).to.equal(compressMethod('create'));

        const delta = after - before;
        expect(firstArgs[firstArgs.length - 1]).to.be.within(before, after);
        expect(secondArgs[secondArgs.length - 1]).to.be.at.most(delta);
    });

    describe('after close', () => {
        let errors;
        const onError = (e) => {
            errors.push(e.error || e.message);
            e.preventDefault();
        };
        beforeEach(() => {
            errors = [];
            window.addEventListener('error', onError);
        });
        afterEach(() => {
            window.removeEventListener('error', onError);
        });

        it('stops flushing the buffer without throwing', async () => {
            const trace = new WebSocketTrace();
            trace('something', null);
            trace.connect(TEST_WSURL);
            wsInstance.readyState = WebSocket.OPEN;
            wsInstance.dispatchEvent(new Event('open'));
            trace.close();
            wsInstance.readyState = WebSocket.CLOSING;
            await new Promise(r => setTimeout(r, 10));

            expect(errors).to.deep.equal([]);
            expect(wsInstance.send.callCount).to.equal(0);
        });

        it('logs a connection error with the closed socket\'s state', async () => {
            const logStub = sinon.stub();
            const trace = new WebSocketTrace({log: logStub});
            trace.connect(TEST_WSURL);
            trace.close();
            wsInstance.readyState = WebSocket.CLOSED;
            wsInstance.dispatchEvent(new Event('error'));
            await new Promise(r => setTimeout(r, 10));

            expect(errors).to.deep.equal([]);
            expect(logStub.callCount).to.equal(1);
            expect(logStub.getCall(0).args[2]).to.equal(WebSocket.CLOSED);
        });
    });

    it('logs authorization errors if configured', async () => {
        const logStub = sinon.stub();
        const trace = new WebSocketTrace({log: logStub});
        trace.connect(TEST_WSURL);

        const ev = new Event('close');
        ev.code = 1008;
        wsInstance.dispatchEvent(ev);
        expect(logStub.callCount).to.equal(1);
        expect(logStub.getCall(0).firstArg).to.equal(
            'rtcstats websocket connection closed with error=1008. ' +
            'Typically this means authorization is required and failed.');
    });

    it('logs connection failures if configured', async () => {
        const logStub = sinon.stub();
        const trace = new WebSocketTrace({log: logStub});
        trace.connect(TEST_WSURL);
        await wsInstance.mockRefuse();
        expect(logStub.callCount).to.equal(1);
        expect(logStub.getCall(0).firstArg).to.equal('rtcstats websocket connection error');
    });

    describe('session reload counting', () => {
        afterEach(() =>{
            sessionStorage.clear();
        });

        it('does not count unless configured', () => {
            const trace = new WebSocketTrace({countReloads: false});
            expect(sessionStorage.getItem(RELOAD_COUNT_KEY)).to.equal(null);
        });

        it('counts when configured', () => {
            const trace = new WebSocketTrace({countReloads: true});
            expect(sessionStorage.getItem(RELOAD_COUNT_KEY)).to.equal('0');
        });

        it('increments the session count', () => {
            sessionStorage.setItem(RELOAD_COUNT_KEY, 15);
            const trace = new WebSocketTrace({countReloads: true});
            expect(sessionStorage.getItem(RELOAD_COUNT_KEY)).to.equal('16');
        });

        it('resets after explicit close', () => {
            sessionStorage.setItem(RELOAD_COUNT_KEY, 15);
            const trace = new WebSocketTrace({countReloads: true});
            trace.close();
            expect(sessionStorage.getItem(RELOAD_COUNT_KEY)).to.equal(null);
        });
    });

    describe('address obfuscation', () => {
        const candidate = 'candidate:1 1 udp 2122260223 192.168.1.5 54321 typ host';
        const options = {obfuscateAddressCallback: obfuscateAddress};
        const sent = () => JSON.parse(wsInstance.send.lastCall.args)[2];

        it('does not obfuscate unless configured', async () => {
            const trace = new WebSocketTrace();
            trace.connect(TEST_WSURL);
            await wsInstance.mockOpen();
            const iceCandidate = new RTCIceCandidate({candidate, sdpMid: '0'});
            trace('onicecandidate', null, iceCandidate);
            expect(sent().candidate).to.equal(candidate);
        });

        it('obfuscates without modifying the traced object', async () => {
            const trace = new WebSocketTrace(options);
            trace.connect(TEST_WSURL);
            await wsInstance.mockOpen();
            const iceCandidate = new RTCIceCandidate({candidate, sdpMid: '0'});
            trace('onicecandidate', null, iceCandidate);
            expect(sent().candidate).to.contain(' 192.168.1.x ');
            expect(iceCandidate.candidate).to.equal(candidate);
        });

        it('does not modify the application\'s description', async () => {
            const trace = new WebSocketTrace(options);
            trace.connect(TEST_WSURL);
            await wsInstance.mockOpen();
            const sdp = 'v=0\r\n' +
                'm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n' +
                'c=IN IP4 192.168.1.5\r\n' +
                'a=' + candidate + '\r\n';
            const description = {type: 'offer', sdp};
            trace('setRemoteDescription', null, description);
            expect(sent().sdp).to.contain(' 192.168.1.x ');
            expect(description.sdp).to.equal(sdp);
        });

        it('obfuscates getStats', async () => {
            const trace = new WebSocketTrace(options);
            trace.connect(TEST_WSURL);
            await wsInstance.mockOpen();
            trace('getStats', null, {
                c: {
                    type: 'local-candidate',
                    address: '192.168.1.5',
                    candidateType: 'host',
                },
            });
            expect(sent().c.address).to.equal('192.168.1.x');
        });
    });
});

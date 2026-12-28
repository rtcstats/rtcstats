/* eslint sort-keys: "error" */
import * as SDPUtils from 'sdp';

import {divideStat, pluckStat} from '../statUtils.js';
import {extractCustomConnectionFeatures} from './custom.js';

function getSelectedTransportStats(report) {
    const transportId = Object.keys(report).find(id => {
        const stats = report[id];
        // Spec.
        return stats.type === 'transport' && stats.selectedCandidatePairId;
        /*
        // Firefox... still!
        return report.type === 'candidate-pair' && report.selected === true;
        */
    });
    return transportId ? report[transportId] : undefined;
}

function getSelectedCandidatePairStats(report) {
    const transportStats = getSelectedTransportStats(report);
    if (transportStats) {
        return report[transportStats.selectedCandidatePairId];
    }
    return undefined;
}

function iceFeatures(/* clientTrace */_, peerConnectionTrace) {
    const turnGatheringTimes = (() => {
        // Time (in milliseconds) between icegatheringstate becoming 'gathering' and the first
        // relay candidate gathered from a TURN server using the respective transport.
        // Requires the relayProtocol serialized by rtcstats-js.
        // Only the first gathering phase is measured.
        const featureNames = {
            tcp: 'gatheringTimeTurnTcp',
            tls: 'gatheringTimeTurnTls',
            udp: 'gatheringTimeTurnUdp',
        };
        const times = {};
        let gatheringStart = 0;
        for (const traceEvent of peerConnectionTrace) {
            if (traceEvent.type === 'onicegatheringstatechange') {
                if (traceEvent.value === 'gathering') {
                    gatheringStart = traceEvent.timestamp;
                    continue;
                } else if (traceEvent.value === 'complete') {
                    // Gathering stops once the connection is established, which shows up as
                    // 'complete', so the window ends there.
                    break;
                }
            }
            if (!gatheringStart || traceEvent.type !== 'onicecandidate') continue;
            const name = featureNames[traceEvent.value?.relayProtocol];
            if (name && times[name] === undefined) {
                times[name] = traceEvent.timestamp - gatheringStart;
            }
        }
        return times;
    })();
    return {
        ...turnGatheringTimes,
        iceConnected: peerConnectionTrace.find(traceEvent => {
            // Whether the ice connection was established.
            return traceEvent.type === 'oniceconnectionstatechange' && ['connected', 'completed'].includes(traceEvent.value);
        }) !== undefined,
        iceConnectionTime: (() => {
            // The time it took (in milliseconds) to connect the ICE connection.
            let first;
            let second;
            for (first = 0; first < peerConnectionTrace.length; first++) {
                if (peerConnectionTrace[first].type === 'oniceconnectionstatechange' &&
                    peerConnectionTrace[first].value === 'checking') {
                    break;
                }
            }
            for (second = first + 1; second < peerConnectionTrace.length; second++) {
                if (peerConnectionTrace[second].type === 'oniceconnectionstatechange' &&
                    ['connected', 'completed'].includes(peerConnectionTrace[second].value)) {
                    break;
                }
            }
            if (first < peerConnectionTrace.length && second < peerConnectionTrace.length) {
                return peerConnectionTrace[second].timestamp - peerConnectionTrace[first].timestamp;
            }
        })(),
        iceRestart: peerConnectionTrace.find(traceEvent => {
            // Whether a local ICE restart was performed.
            return traceEvent.type === 'createOffer' && traceEvent.value?.iceRestart === true;
        }) !== undefined,
        iceRestartFollowedBySetRemoteDescription: (() => {
            let i;
            // Search for createOffer with iceRestart set to true.
            for (i = 0; i < peerConnectionTrace.length; ++i) {
                if (peerConnectionTrace[i].type === 'createOffer' &&
                    peerConnectionTrace[i].value?.iceRestart === true) {
                    break;
                }
            }
            // Search for setLocalDescription with type=offer.
            for (; i < peerConnectionTrace.length; i++) {
                if (peerConnectionTrace[i].type === 'setLocalDescription' && peerConnectionTrace[i].value?.type === 'offer') {
                    break;
                }
            }
            // Search for setRemoteDescription with type=answer.
            for (; i < peerConnectionTrace.length; i++) {
                if (peerConnectionTrace[i].type === 'setRemoteDescription' && peerConnectionTrace[i].value?.type === 'answer') {
                    return true;
                }
            }
            return false;
        })(),
        usingIceLite: peerConnectionTrace.find(traceEvent => {
            // Whether ice-lite was used by the peer (i.e. it is a server).
            if (traceEvent.type !== 'setRemoteDescription') return false;
            if (!traceEvent.value?.sdp) return false;
            return SDPUtils.splitLines(traceEvent.value.sdp).includes('a=ice-lite');
        }) !== undefined,
    };
}

function apiFailures(/* clientTrace*/_, peerConnectionTrace) {
    return {
        // The error message if addIceCandidate fails.
        addIceCandidateFailure: peerConnectionTrace.find(traceEvent => {
            return traceEvent.type === 'addIceCandidateOnFailure';
        })?.value,
        // The error message if setLocalDescription fails.
        setLocalDescriptionFailure: peerConnectionTrace.find(traceEvent => {
            return traceEvent.type === 'setLocalDescriptionOnFailure';
        })?.value,
        // The error message if setRemoteDescription fails.
        setRemoteDescriptionFailure: peerConnectionTrace.find(traceEvent => {
            return traceEvent.type === 'setRemoteDescriptionOnFailure';
        })?.value,
    };
}

function connectionFeatures(/* clientTrace*/_, peerConnectionTrace) {
    const dtls = (() => {
        // The DTLS version and role as defined in
        //   https://w3c.github.io/webrtc-stats/#dom-rtctransportstats-tlsversion
        //   https://w3c.github.io/webrtc-stats/#dom-rtctransportstats-dtlsrole
        // Also srtpCipher which is derived from DTLS and defined in
        //   https://w3c.github.io/webrtc-stats/#dom-rtctransportstats-srtpcipher
        // Note: the role is set after O/A, version and srtpCipher requires the handshake
        // to be complete.
        for (const traceEvent of peerConnectionTrace) {
            if (traceEvent.type !== 'getStats' || !traceEvent.value) continue;
            const report = traceEvent.value;
            const transportId = Object.keys(report).find(id => {
                return report[id].type === 'transport' && report[id].tlsVersion;
            });
            if (transportId) {
                return {
                    dtlsRole: report[transportId].dtlsRole,
                    dtlsVersion: report[transportId].tlsVersion,
                    srtpCipher: report[transportId].srtpCipher,
                    tlsGroup: report[transportId].tlsGroup,
                };
            }
        }
    })();
    return {
        clockSkew: (() => {
            // Skew (in milliseconds) between the wall-clock time of the first getStats call
            // (the trace event timestamp, Date.now()) and the peer-connection stats timestamp
            // in that report (performance.timeOrigin + performance.now()). The latter clock does
            // not advance while the machine is suspended, so a large positive value means the
            // page was open across an OS suspend.
            for (const traceEvent of peerConnectionTrace) {
                if (traceEvent.type !== 'getStats' || !traceEvent.value) continue;
                const report = traceEvent.value;
                const peerConnectionId = Object.keys(report).find(id => report[id].type === 'peer-connection');
                if (peerConnectionId === undefined) continue;
                const statsTimestamp = report[peerConnectionId].timestamp;
                if (typeof statsTimestamp !== 'number') continue;
                return Math.round(traceEvent.timestamp - statsTimestamp);
            }
        })(),
        connected: peerConnectionTrace.find(traceEvent => {
            // Whether the connection was established.
            return traceEvent.type === 'onconnectionstatechange' && traceEvent.value === 'connected';
        }) !== undefined,
        connectionTime: (() => {
            // The time it took (in milliseconds) to connect the DTLS connection.
            let first;
            let second;
            for (first = 0; first < peerConnectionTrace.length; first++) {
                if (peerConnectionTrace[first].type === 'onconnectionstatechange' &&
                    peerConnectionTrace[first].value === 'connecting') {
                    break;
                }
            }
            for (second = first + 1; second < peerConnectionTrace.length; second++) {
                if (peerConnectionTrace[second].type === 'onconnectionstatechange' &&
                    peerConnectionTrace[second].value === 'connected') {
                    break;
                }
            }
            if (first < peerConnectionTrace.length && second < peerConnectionTrace.length) {
                return peerConnectionTrace[second].timestamp - peerConnectionTrace[first].timestamp;
            }
        })(),
        ...dtls,
    };
}

function configurationFeatures(/* clientTrace*/_, peerConnectionTrace) {
    const configuration = peerConnectionTrace.find(traceEvent => traceEvent.type === 'create')?.value;
    return {
        configuredAlwaysNegotiateDataChannels: configuration?.alwaysNegotiateDataChannels,
        configuredBundlePolicy: configuration?.bundlePolicy,
    };
}

function iceServerFeatures(/* clientTrace*/_, peerConnectionTrace) {
    const configuration = peerConnectionTrace.find(traceEvent => traceEvent.type === 'create')?.value;
    if (!configuration?.iceServers) return {};
    const configured = {
        configuredIceServers: configuration.iceServers.length,
        configuredIceTransportPolicy: configuration.iceTransportPolicy === 'relay',
    };
    for (const iceServer of configuration.iceServers) {
        if (!iceServer.urls) continue;
        const urls = typeof iceServer.urls === 'string' ? [iceServer.urls] : iceServer.urls;
        for (const url of urls) {
            if (url.startsWith('stun:')) {
                configured['configuredIceServersStun'] = true;
            } else if (url.startsWith('turns:')) {
                configured['configuredIceServersTurns'] = true;
            } else if (url.startsWith('turn:')) {
                if (url.endsWith('?transport=udp')) {
                    configured['configuredIceServersTurnUdp'] = true;
                } else if (url.endsWith('?transport=tcp')) {
                    configured['configuredIceServersTurnTcp'] = true;
                }
            }
        }
    }
    return configured;
}

function candidateFeatures(/* clientTrace*/_, peerConnectionTrace) {
    const candidates = {
        addedConnectableIceTcpCandidate: peerConnectionTrace.find(traceEvent => {
            if (traceEvent.type === 'addIceCandidate' && traceEvent.value?.candidate) {
                const candidate = SDPUtils.parseCandidate(traceEvent.value.candidate);
                return candidate.tcpType === 'passive';
            }
            if (traceEvent.type === 'setRemoteDescription' && traceEvent.value?.sdp) {
                return SDPUtils.splitLines(traceEvent.value.sdp).some(line => {
                    if (!line.startsWith('a=candidate:')) return false;
                    return SDPUtils.parseCandidate(line).tcpType === 'passive';
                });
            }
        }) !== undefined,
        addedHostCandidate: peerConnectionTrace.find(traceEvent => {
            if (traceEvent.type === 'addIceCandidate' && traceEvent.value?.candidate) {
                const candidate = SDPUtils.parseCandidate(traceEvent.value.candidate);
                return candidate.type === 'host';
            }
        }) !== undefined,
        addedMdnsCandidate: peerConnectionTrace.find(traceEvent => {
            if (traceEvent.type === 'addIceCandidate' && traceEvent.value?.candidate) {
                const candidate = SDPUtils.parseCandidate(traceEvent.value.candidate);
                return candidate.type === 'host' && candidate.address.endsWith('.local');
            }
        }) !== undefined,
        addedNullCandidate: peerConnectionTrace.find(traceEvent => {
            return traceEvent.type === 'addIceCandidate' && traceEvent.value === null;
        }) !== undefined,
        addedSrflxCandidate: peerConnectionTrace.find(traceEvent => {
            if (traceEvent.type === 'addIceCandidate' && traceEvent.value?.candidate) {
                const candidate = SDPUtils.parseCandidate(traceEvent.value.candidate);
                return candidate.type === 'srflx';
            }
        }) !== undefined,
        addedTurnCandidate: peerConnectionTrace.find(traceEvent => {
            if (traceEvent.type === 'addIceCandidate' && traceEvent.value?.candidate) {
                const candidate = SDPUtils.parseCandidate(traceEvent.value.candidate);
                return candidate.type === 'relay';
            }
        }) !== undefined,
        gatheredHostCandidate: peerConnectionTrace.find(traceEvent => {
            if (traceEvent.type === 'onicecandidate' && traceEvent.value?.candidate) {
                const candidate = SDPUtils.parseCandidate(traceEvent.value.candidate);
                return candidate.type === 'host';
            }
        }) !== undefined,
        gatheredMdnsCandidate: peerConnectionTrace.find(traceEvent => {
            if (traceEvent.type === 'onicecandidate' && traceEvent.value?.candidate) {
                const candidate = SDPUtils.parseCandidate(traceEvent.value.candidate);
                return candidate.type === 'host' && candidate.address.endsWith('.local');
            }
        }) !== undefined,
        gatheredSrflxCandidate: peerConnectionTrace.find(traceEvent => {
            if (traceEvent.type === 'onicecandidate' && traceEvent.value?.candidate) {
                const candidate = SDPUtils.parseCandidate(traceEvent.value.candidate);
                return candidate.type === 'srflx';
            }
        }) !== undefined,
        gatheredTurnCandidate: peerConnectionTrace.find(traceEvent => {
            // TODO: Determining the TURN relayProtocol is tricky. We could restore the old
            // priority->type table but that is incorrect in Firefox since they use
            // 0 for both TURN/TCP and TURN/TLS. We could send `relayProtocol` from
            // JS, possibly along with the URL. But that is also not available in
            // Firefox... still. For now it is probably best to only determine that a relay
            // candidate was found and then look at the first candidate stats relayProtocol.
            if (traceEvent.type === 'onicecandidate' && traceEvent.value?.candidate) {
                const candidate = SDPUtils.parseCandidate(traceEvent.value.candidate);
                return candidate.type === 'relay';
            }
        }) !== undefined,
    };
    const firstCandidatePair = (() => {
        // Information about the first candidate pair after the connection is connected.
        // Search for first getStats after connectionstate->connected.
        let i;
        for (i = 0; i < peerConnectionTrace.length; i++) {
            if (peerConnectionTrace[i].type === 'onconnectionstatechange' &&
                peerConnectionTrace[i].value === 'connected') {
                break;
            }
        }
        for (; i < peerConnectionTrace.length; i++) {
            if (peerConnectionTrace[i].type !== 'getStats') continue;
            const report = peerConnectionTrace[i].value;
            const candidatePair = getSelectedCandidatePairStats(report);
            if (!candidatePair) {
                continue;
            }
            const localCandidate = report[candidatePair.localCandidateId];
            const remoteCandidate = report[candidatePair.remoteCandidateId];
            return {
                firstCandidatePairLocalAddress: localCandidate.address,
                firstCandidatePairLocalNetworkType: localCandidate.networkType,
                firstCandidatePairLocalProtocol: localCandidate.protocol,
                firstCandidatePairLocalRelayProtocol: localCandidate.relayProtocol,
                firstCandidatePairLocalRelayUrl: localCandidate.url,
                firstCandidatePairLocalType: localCandidate.candidateType,
                firstCandidatePairLocalTypePreference: localCandidate.priority >> 24,
                firstCandidatePairRemoteAddress: remoteCandidate.address,
                firstCandidatePairRemoteType: remoteCandidate.candidateType,
            };
        }
        return {};
    })();
    return {
        ...candidates,
        ...firstCandidatePair,
    };
}

function location(/* clientTrace*/_, peerConnectionTrace) {
    const features = {};
    const localCandidateEvents = [];
    const remoteCandidateEvents = [];
    let statsEvent;
    for (const traceEvent of peerConnectionTrace) {
        // Look for the connect/failure getStats which has a correlation id.
        if (traceEvent.type === 'getStats' && traceEvent.extra) {
            statsEvent = traceEvent;
            break;
        }
        if (!(['onicecandidate', 'addIceCandidate'].includes(traceEvent.type) && traceEvent.extra?.length > 0)) {
            continue;
        }
        if (traceEvent.type === 'onicecandidate') {
            localCandidateEvents.push(traceEvent);
        } else {
            remoteCandidateEvents.push(traceEvent);
        }
        if (traceEvent.type === 'onicecandidate' && traceEvent.extra && traceEvent.extra.length > 0) {
            const extra = traceEvent.extra[0];
            if (extra.rtcstatsLocation) {
                const loc = extra.rtcstatsLocation;
                features['rtcstatsRelayLocationContinent'] = loc.continent;
                features['rtcstatsRelayLocationCountry'] = loc.country;
                features['rtcstatsRelayLocationCity'] = loc.city;
            }
        }
    }
    if (!statsEvent) {
        return features;
    }
    const stats = statsEvent.value;
    const pair = getSelectedCandidatePairStats(stats);
    if (!pair) {
        return features;
    }
    const localAddress = stats[pair.localCandidateId]?.address;
    if (localAddress) {
        for (let traceEvent of localCandidateEvents) {
            const candidate = SDPUtils.parseCandidate(traceEvent.value.candidate);
            const extra = traceEvent.extra[0];
            if (candidate.address === localAddress && extra.rtcstatsLocation) {
                const loc = extra.rtcstatsLocation;
                features['rtcstatsLocationContinent'] = loc.continent;
                features['rtcstatsLocationCountry'] = loc.country;
                features['rtcstatsLocationCity'] = loc.city;
                break;
            }
        }
    }
    const remoteAddress = stats[pair.remoteCandidateId]?.address;
    if (remoteAddress) {
        for (let traceEvent of remoteCandidateEvents) {
            if (!traceEvent.value?.candidate) {
                continue;
            }
            const candidate = SDPUtils.parseCandidate(traceEvent.value.candidate);
            const extra = traceEvent.extra[0];
            if (candidate.address === remoteAddress && extra.rtcstatsLocation) {
                const loc = extra.rtcstatsLocation;
                features['rtcstatsPeerLocationContinent'] = loc.continent;
                features['rtcstatsPeerLocationCountry'] = loc.country;
                features['rtcstatsPeerLocationCity'] = loc.city;
                break;
            }
        }
    }

    return features;
}

function lastStatsFeatures(/* clientTrace*/_, peerConnectionTrace) {
    // Find the last stats and extract stats events (typically averages over the whole duration).
    const features = {};
    let lastStatsEvent;
    let lastCandidatePairStats;
    let lastTransportStats;
    let firstStatsEvent;
    let firstTransportStats;
    const selectedCandidatePairs = new Map();
    const availableOutgoingBitrates = [];
    const availableIncomingBitrates = [];
    for (let i = 0; i < peerConnectionTrace.length; i++) {
        const traceEvent = peerConnectionTrace[i];
        if (traceEvent.type !== 'getStats' || !traceEvent.value) continue;
        const transportStats = getSelectedTransportStats(traceEvent.value);
        if (!transportStats) continue;
        const candidatePairStats = traceEvent.value[transportStats.selectedCandidatePairId];
        if (!candidatePairStats) continue;
        lastStatsEvent = traceEvent;
        lastCandidatePairStats = candidatePairStats;
        lastTransportStats = transportStats;
        selectedCandidatePairs.set(transportStats.selectedCandidatePairId, candidatePairStats);
        if (candidatePairStats.availableOutgoingBitrate !== undefined) {
            availableOutgoingBitrates.push(candidatePairStats.availableOutgoingBitrate);
        }
        if (candidatePairStats.availableIncomingBitrate !== undefined) {
            availableIncomingBitrates.push(candidatePairStats.availableIncomingBitrate);
        }
        // Byte counters come from the transport, not the candidate-pair which changes after an ice restart.
        if (!firstStatsEvent &&
            pluckStat(transportStats, ['bytesSent']) > 0 &&
            pluckStat(transportStats, ['bytesReceived']) > 0) {
            firstStatsEvent = traceEvent;
            firstTransportStats = transportStats;
        }
    }
    if (!(lastStatsEvent && lastCandidatePairStats)) {
        return features;
    }
    const roundTripTimeTotals = {responsesReceived: 0, totalRoundTripTime: 0};
    for (const candidatePairStats of selectedCandidatePairs.values()) {
        roundTripTimeTotals.responsesReceived += pluckStat(candidatePairStats, ['responsesReceived']) || 0;
        roundTripTimeTotals.totalRoundTripTime += pluckStat(candidatePairStats, ['totalRoundTripTime']) || 0;
    }
    // Only present when RFC 8888 congestion control feedback is in use.
    features['ccfbMessagesReceived'] = pluckStat(lastTransportStats, ['ccfbMessagesReceived']);
    features['ccfbMessagesSent'] = pluckStat(lastTransportStats, ['ccfbMessagesSent']);
    features['averageStunRoundTripTime'] = divideStat(roundTripTimeTotals, 'totalRoundTripTime', 'responsesReceived');
    if (availableOutgoingBitrates.length) {
        features['averageAvailableOutgoingBitrate'] = availableOutgoingBitrates.reduce((a, b) => a + b, 0) / availableOutgoingBitrates.length;
    }
    if (availableIncomingBitrates.length) {
        features['averageAvailableIncomingBitrate'] = availableIncomingBitrates.reduce((a, b) => a + b, 0) / availableIncomingBitrates.length;
    }
    if (firstStatsEvent && firstStatsEvent.timestamp < lastStatsEvent.timestamp) {
        const deltaSeconds = (lastStatsEvent.timestamp - firstStatsEvent.timestamp) / 1000;
        features['averageOutboundBitrate'] = ((pluckStat(lastTransportStats, ['bytesSent']) - pluckStat(firstTransportStats, ['bytesSent'])) * 8) / deltaSeconds;
        features['averageInboundBitrate'] = ((pluckStat(lastTransportStats, ['bytesReceived']) - pluckStat(firstTransportStats, ['bytesReceived'])) * 8) / deltaSeconds;
    }
    return features;
}

function bandwidthEstimateDropCount(/* clientTrace*/_, peerConnectionTrace) {
    // A drop is an estimate below 66% of the previous one, like kBitrateDropThreshold in
    // libwebrtc's probe_controller.cc. Drops less than 10 seconds apart are counted once.
    const bitrateDropThreshold = 0.66;
    let count;
    let selectedCandidatePairId;
    let previousBitrate;
    let lastDropTimestamp;
    for (const traceEvent of peerConnectionTrace) {
        if (traceEvent.type !== 'getStats' || !traceEvent.value) continue;
        const transportStats = getSelectedTransportStats(traceEvent.value);
        if (!transportStats) continue;
        const bitrate = pluckStat(traceEvent.value[transportStats.selectedCandidatePairId], ['availableOutgoingBitrate']);
        if (bitrate === undefined) continue;
        if (count === undefined) count = 0;
        if (transportStats.selectedCandidatePairId === selectedCandidatePairId && bitrate < bitrateDropThreshold * previousBitrate) {
            if (lastDropTimestamp === undefined || traceEvent.timestamp - lastDropTimestamp >= 10000) {
                count++;
            }
            lastDropTimestamp = traceEvent.timestamp;
        }
        selectedCandidatePairId = transportStats.selectedCandidatePairId;
        previousBitrate = bitrate;
    }
    return count;
}

// Maximum number of concurrently receiving inbound streams of each kind.
function receivingStreamFeatures(/* clientTrace*/_, peerConnectionTrace) {
    const previous = {};
    const max = {audio: 0, video: 0};
    let hasStats = false;
    for (const traceEvent of peerConnectionTrace) {
        if (traceEvent.type !== 'getStats' || !traceEvent.value) continue;
        hasStats = true;
        const receiving = {audio: 0, video: 0};
        for (const stats of Object.values(traceEvent.value)) {
            if (stats.type !== 'inbound-rtp') continue;
            const prev = previous[stats.id];
            previous[stats.id] = stats;
            // Stale entries keep their timestamp.
            if (!prev || !(stats.timestamp > prev.timestamp)) continue;
            const received = stats.lastPacketReceivedTimestamp !== undefined && prev.lastPacketReceivedTimestamp !== undefined ?
                stats.lastPacketReceivedTimestamp > prev.lastPacketReceivedTimestamp :
                stats.bytesReceived > prev.bytesReceived;
            if (received && receiving[stats.kind] !== undefined) {
                receiving[stats.kind]++;
            }
        }
        max.audio = Math.max(max.audio, receiving.audio);
        max.video = Math.max(max.video, receiving.video);
    }
    if (!hasStats) {
        return {};
    }
    return {
        maxReceivingAudioStreams: max.audio,
        maxReceivingVideoStreams: max.video,
    };
}

function numberOfNegotiations(/* clientTrace*/_, peerConnectionTrace) {
    return peerConnectionTrace.filter(traceEvent => traceEvent.type === 'onsignalingstatechange' &&
        traceEvent.value === 'stable').length;
}

function pendingNegotiationAtEnd(/* clientTrace*/_, peerConnectionTrace) {
    const states = peerConnectionTrace.filter(traceEvent => traceEvent.type === 'onsignalingstatechange' &&
        traceEvent.value !== 'closed');
    if (states.length === 0) {
        return;
    }
    return states[states.length - 1].value !== 'stable';
}

function setLocalDescriptionFeatures(/* clientTrace*/_, peerConnectionTrace) {
    let first;
    let second;
    for (first = 0; first < peerConnectionTrace.length; first++) {
        if (peerConnectionTrace[first].type === 'setLocalDescription') {
            break;
        }
    }
    if (first >= peerConnectionTrace.length) {
        return;
    }
    for (second = first + 1; second < peerConnectionTrace.length; second++) {
        if (peerConnectionTrace[second].type === 'setLocalDescriptionOnSuccess' &&
            peerConnectionTrace[second].extra?.[0] === peerConnectionTrace[first].extra?.[0]) {
            break;
        }
    }
    if (second >= peerConnectionTrace.length) {
        return;
    }
    return {
        setLocalDescriptionDelay: peerConnectionTrace[second].timestamp - peerConnectionTrace[first].timestamp,
        setLocalDescriptionRole: peerConnectionTrace[first].value?.type,
    };
}

function setRemoteDescriptionFeatures(/* clientTrace*/_, peerConnectionTrace) {
    let first;
    let second;
    for (first = 0; first < peerConnectionTrace.length; first++) {
        if (peerConnectionTrace[first].type === 'setRemoteDescription') {
            break;
        }
    }
    if (first >= peerConnectionTrace.length) {
        return;
    }
    for (second = first + 1; second < peerConnectionTrace.length; second++) {
        if (peerConnectionTrace[second].type === 'setRemoteDescriptionOnSuccess' &&
            peerConnectionTrace[second].extra?.[0] === peerConnectionTrace[first].extra?.[0]) {
            break;
        }
    }
    if (second >= peerConnectionTrace.length) {
        return;
    }
    return {
        setRemoteDescriptionDelay: peerConnectionTrace[second].timestamp - peerConnectionTrace[first].timestamp,
        setRemoteDescriptionRole: peerConnectionTrace[first].value?.type,
    };
}


function signalingDelay(/* clientTrace*/_, peerConnectionTrace) {
    // (First) signaling delay, i.e. time it takes to do O/A.
    // Signaling delay can only measure offer->answer.
    let first;
    let second;
    for (first = 0; first < peerConnectionTrace.length; first++) {
        if (peerConnectionTrace[first].type === 'setLocalDescription' &&
            peerConnectionTrace[first].value?.type === 'offer') {
            break;
        }
    }
    if (first >= peerConnectionTrace.length) {
        return;
    }
    for (second = first + 1; second < peerConnectionTrace.length; second++) {
        if (peerConnectionTrace[second].type === 'setRemoteDescription' &&
            peerConnectionTrace[second].value?.type === 'answer') {
            break;
        }
    }
    if (second >= peerConnectionTrace.length) {
        return;
    }
    return peerConnectionTrace[second].timestamp - peerConnectionTrace[first].timestamp;
}

function statsTruncated(/* clientTrace*/_, peerConnectionTrace) {
    // chrome://webrtc-internals only keeps the last 1000 samples per stats property.
    const firstSeen = {};
    const samples = {};
    for (const traceEvent of peerConnectionTrace) {
        if (traceEvent.type !== 'getStats' || !traceEvent.value) {
            continue;
        }
        Object.keys(traceEvent.value).forEach(id => {
            if (samples[id] === undefined) {
                firstSeen[id] = traceEvent.timestamp;
                samples[id] = 0;
            }
            samples[id]++;
        });
    }
    return Object.keys(samples).some(id => samples[id] === 1000 &&
        firstSeen[id] - peerConnectionTrace[0].timestamp > 60000);
}

export function extractConnectionFeatures(clientTrace, peerConnectionTrace) {
    // A trace will always have at least one event.
    return {
        ... apiFailures(undefined, peerConnectionTrace),
        bandwidthEstimateDropCount: bandwidthEstimateDropCount(undefined, peerConnectionTrace),
        ... connectionFeatures(undefined, peerConnectionTrace),
        // Whether the peer connection was closed using `pc.close()`.
        closed: peerConnectionTrace[peerConnectionTrace.length - 1].type === 'close',
        // The lifetime of the peer connection in milliseconds.
        duration: peerConnectionTrace[peerConnectionTrace.length - 1].timestamp - peerConnectionTrace[0].timestamp,
        ... iceFeatures(undefined, peerConnectionTrace),
        ... iceServerFeatures(undefined, peerConnectionTrace),
        ... configurationFeatures(undefined, peerConnectionTrace),
        ... candidateFeatures(undefined, peerConnectionTrace),
        ... lastStatsFeatures(undefined, peerConnectionTrace),
        ... location(undefined, peerConnectionTrace),
        ... receivingStreamFeatures(undefined, peerConnectionTrace),
        // The total number of events in the peer connection trace.
        numberOfEvents: peerConnectionTrace.length,
        // The number of events in the peer connection trace excluding periodic 'getStats'.
        numberOfEventsNotGetStats: peerConnectionTrace.filter(traceEvent => traceEvent.type !== 'getStats').length,
        numberOfNegotiations: numberOfNegotiations(undefined, peerConnectionTrace),
        pendingNegotiationAtEnd: pendingNegotiationAtEnd(undefined, peerConnectionTrace),
        ... setLocalDescriptionFeatures(undefined, peerConnectionTrace),
        ... setRemoteDescriptionFeatures(undefined, peerConnectionTrace),
        signalingDelay: signalingDelay(undefined, peerConnectionTrace),
        // The timestamp at which the peer connection was created.
        startTime: peerConnectionTrace[0].timestamp,
        statsTruncated: statsTruncated(undefined, peerConnectionTrace),
        ... extractCustomConnectionFeatures(clientTrace, peerConnectionTrace),
    };
}

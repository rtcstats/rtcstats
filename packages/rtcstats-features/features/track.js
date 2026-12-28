/* eslint sort-keys: "error" */
import * as SDPUtils from 'sdp';

import {parseTrackWithStreams} from '@rtcstats/rtcstats-shared';

import {divideStat, pluckStat} from '../statUtils.js';
import {extractCustomTrackFeatures} from './custom.js';

function codecFeatures(/* clientTrace*/_, peerConnectionTrace, trackInformation) {
    for (const traceEvent of peerConnectionTrace) {
        if (traceEvent.type !== 'getStats' || !traceEvent.value) continue;
        const report = traceEvent.value;
        if (!report[trackInformation.statsId]) continue;
        const codecId = report[trackInformation.statsId].codecId;
        if (!(codecId && report[codecId])) continue;
        const codec = report[codecId];
        return {
            codecMimeType: codec.mimeType,
            codecSdpFmtpLine: codec.sdpFmtpLine || '',
        };
    }
}

function hasNullVideoDecoder(peerConnectionTrace, trackInformation) {
    if (trackInformation.kind !== 'video' || trackInformation.direction !== 'inbound') {
        return undefined;
    }
    for (const traceEvent of peerConnectionTrace) {
        if (traceEvent.type !== 'getStats' || !traceEvent.value) continue;
        const report = traceEvent.value;
        if (!report[trackInformation.statsId]) continue;
        const decoderImplementation = report[trackInformation.statsId].decoderImplementation;
        if (decoderImplementation === 'NullVideoDecoder') {
            return true;
        }
    }
    return false;
}

function hasDecoderFallback(peerConnectionTrace, trackInformation) {
    if (trackInformation.kind !== 'video' || trackInformation.direction !== 'inbound') {
        return undefined;
    }
    let powerEfficientCodecId;
    for (const traceEvent of peerConnectionTrace) {
        if (traceEvent.type !== 'getStats' || !traceEvent.value) continue;
        const report = traceEvent.value;
        if (!report[trackInformation.statsId]) continue;
        const {codecId, framesDecoded, powerEfficientDecoder} = report[trackInformation.statsId];
        if (!(framesDecoded >= 1)) continue;
        if (powerEfficientDecoder === true) {
            powerEfficientCodecId = codecId;
        } else if (powerEfficientDecoder === false && powerEfficientCodecId !== undefined &&
                codecId === powerEfficientCodecId) {
            return true;
        }
    }
    return false;
}

function timeToFirstFrame(peerConnectionTrace, trackInformation) {
    if (trackInformation.direction !== 'inbound') {
        return undefined;
    }
    for (const traceEvent of peerConnectionTrace) {
        if (traceEvent.type !== 'MediaStreamTrack.onunmute') continue;
        if (traceEvent.value !== trackInformation.id) continue;
        const delta = Math.floor(traceEvent.timestamp - trackInformation.startTime);
        return delta >= 0 ? delta : undefined;
    }
    return undefined;
}

// Non-standard header extension which sets the non-standard contentType stat.
const CONTENT_TYPE_EXTENSION = 'http://www.webrtc.org/experiments/rtp-hdrext/video-content-type';

function firstMediaSection(peerConnectionTrace, types, mid) {
    for (const traceEvent of peerConnectionTrace) {
        if (!types.includes(traceEvent.type)) continue;
        const sdp = typeof traceEvent.value === 'string' ? traceEvent.value : traceEvent.value?.sdp;
        if (!sdp) continue;
        const section = SDPUtils.getMediaSections(sdp).find(mediaSection =>
            SDPUtils.getMid(mediaSection) === mid && !SDPUtils.isRejected(mediaSection));
        if (section) return section;
    }
    return undefined;
}

function screenshareFeatures(/* clientTrace*/_, peerConnectionTrace, trackInformation) {
    if (trackInformation.kind !== 'video') {
        return {};
    }
    const trackStats = peerConnectionTrace
        .filter(traceEvent => traceEvent.type === 'getStats' && traceEvent.value?.[trackInformation.statsId])
        .map(traceEvent => traceEvent.value[trackInformation.statsId]);
    if (!trackStats.length) {
        return {};
    }
    const screenshare = trackStats.some(stats => stats.contentType === 'screenshare');
    // The sender knows its source, the receiver only learns it through the extension.
    if (trackInformation.direction === 'outbound') {
        return {isScreenshare: screenshare};
    }
    const mid = trackStats.find(stats => stats.mid !== undefined)?.mid;
    const hasExtension = section => section !== undefined &&
        SDPUtils.matchPrefix(section, 'a=extmap:').some(line => line.includes(CONTENT_TYPE_EXTENSION));
    const negotiated =
        hasExtension(firstMediaSection(peerConnectionTrace, ['setLocalDescription', 'createOfferOnSuccess', 'createAnswerOnSuccess'], mid)) &&
        hasExtension(firstMediaSection(peerConnectionTrace, ['setRemoteDescription'], mid));
    return {
        // Without the extension, the absence of a content type says nothing.
        isScreenshare: screenshare || (negotiated ? false : undefined),
    };
}

function resolutionFeatures(/* clientTrace*/_, peerConnectionTrace, trackInformation) {
    if (trackInformation.kind === 'audio') return {};
    const widths = {};
    const heights = {};
    let previousTimestamp;
    for (const traceEvent of peerConnectionTrace) {
        if (traceEvent.type !== 'getStats' || !traceEvent.value) continue;
        const elapsed = previousTimestamp === undefined ? 0 : traceEvent.timestamp - previousTimestamp;
        previousTimestamp = traceEvent.timestamp;
        const report = traceEvent.value;
        if (!report[trackInformation.statsId]) continue;
        const {frameWidth, frameHeight} = report[trackInformation.statsId];
        if (!(frameWidth && frameHeight)) continue;
        if (!widths[frameWidth]) widths[frameWidth] = 0;
        widths[frameWidth] += elapsed;
        if (!heights[frameHeight]) heights[frameHeight] = 0;
        heights[frameHeight] += elapsed;
    }
    if (Object.keys(widths).length === 0 || Object.keys(heights).length === 0) {
        return {};
    }
    const mostCommon = (data) => {
        const values = Object.values(data);
        const maxValue = Math.max.apply(null, values);
        return parseInt(Object.keys(data)[values.indexOf(maxValue)], 10);
    };
    return {
        commonHeight: mostCommon(heights),
        commonWidth: mostCommon(widths),
        maxHeight: Math.max.apply(null, Object.keys(heights).map(h => parseInt(h, 10))),
        maxWidth: Math.max.apply(null, Object.keys(widths).map(w => parseInt(w, 10))),
        minHeight: Math.min.apply(null, Object.keys(heights).map(h => parseInt(h, 10))),
        minWidth: Math.min.apply(null, Object.keys(widths).map(w => parseInt(w, 10))),
    };
}

function audioJitterBufferFeatures(/* clientTrace*/_, peerConnectionTrace, trackInformation) {
    // NetEq flushes the jitter buffer when it falls too far behind.
    // If this happens periodically every four seconds something is very wrong.
    if (trackInformation.direction !== 'inbound' || trackInformation.kind !== 'audio') {
        return {};
    }
    const flushTimestamps = [];
    let seen = false;
    let lastFlushes;
    for (const traceEvent of peerConnectionTrace) {
        if (traceEvent.type !== 'getStats' || !traceEvent.value) continue;
        const stats = traceEvent.value[trackInformation.statsId];
        if (!stats || !stats.hasOwnProperty('jitterBufferFlushes')) continue;
        seen = true;
        const flushes = stats.jitterBufferFlushes;
        if (lastFlushes !== undefined && flushes > lastFlushes) {
            flushTimestamps.push(traceEvent.timestamp);
        }
        lastFlushes = flushes;
    }
    if (!seen || flushTimestamps.length < 3) {
        return {};
    }
    // getStats polls roughly every second, so a periodic four-second cadence is observed somewhere in [3000, 5000].
    let hasPeriodicJitterBufferFlushes = true;
    for (let i = 1; i < flushTimestamps.length; i++) {
        const interval = flushTimestamps[i] - flushTimestamps[i - 1];
        if (interval < 3000 || interval > 5000) {
            hasPeriodicJitterBufferFlushes = false;
            break;
        }
    }
    return {hasPeriodicJitterBufferFlushes};
}

function averageBitrate(peerConnectionTrace, trackInformation) {
    const samples = peerConnectionTrace
        .filter(traceEvent => traceEvent.type === 'getStats' && traceEvent.value?.[trackInformation.statsId])
        .map(traceEvent => ({
            bytes: pluckStat(traceEvent.value[trackInformation.statsId], ['bytesSent', 'bytesReceived']),
            timestamp: traceEvent.timestamp,
        }))
        .filter(({bytes}) => bytes > 0);
    const first = samples[0];
    const last = samples[samples.length - 1];
    if (!(first && last.timestamp > first.timestamp)) {
        return undefined;
    }
    return (last.bytes - first.bytes) * 8 / ((last.timestamp - first.timestamp) / 1000);
}

function lastStatsFeatures(/* clientTrace*/_, peerConnectionTrace, trackInformation) {
    const features = {
        duration: 0,
    };
    let lastStatsEvent;
    let lastTrackStats;
    for (let i = peerConnectionTrace.length - 1; i >= 0; i--) {
        const traceEvent = peerConnectionTrace[i];
        if (traceEvent.type !== 'getStats' || !traceEvent.value) continue;
        if (!traceEvent.value[trackInformation.statsId]) continue;
        lastStatsEvent = traceEvent;
        lastTrackStats = traceEvent.value[trackInformation.statsId];
        break;
    }
    if (!lastStatsEvent) {
        return features;
    }
    // Inbound and outbound.
    features['duration'] = Math.floor(lastStatsEvent.timestamp - trackInformation.startTime);
    features['frameCount'] = pluckStat(lastTrackStats, ['framesEncoded', 'framesDecoded']);
    features['keyFrameCount'] = pluckStat(lastTrackStats, ['keyFramesEncoded', 'keyFramesDecoded']);
    features['qpSum'] = pluckStat(lastTrackStats, ['qpSum']);
    features['nackCount'] = pluckStat(lastTrackStats, ['nackCount']);
    features['pliCount'] = pluckStat(lastTrackStats, ['pliCount']);
    features['firCount'] = pluckStat(lastTrackStats, ['firCount']);
    const lastRemoteStats = lastStatsEvent.value[lastTrackStats.remoteId];
    features['averageRoundTripTime'] = divideStat(lastRemoteStats, 'totalRoundTripTime', 'roundTripTimeMeasurements');
    const packetsLost = pluckStat(trackInformation.direction === 'outbound' ? lastRemoteStats : lastTrackStats, ['packetsLost']);
    features['packetsLost'] = packetsLost;
    const packetsExpected = trackInformation.direction === 'outbound' ?
        lastTrackStats.packetsSent : lastTrackStats.packetsReceived + packetsLost;
    if (packetsLost !== undefined && packetsExpected > 0) {
        // packetsLost can be negative due to duplicates.
        features['packetLossPercentage'] = Math.max(packetsLost, 0) / packetsExpected;
    }

    if (trackInformation.direction === 'outbound') {
        // Outbound.
        const qualityLimitationDurations = pluckStat(lastTrackStats, ['qualityLimitationDurations']);
        if (qualityLimitationDurations) {
            const totalDuration = Object.keys(qualityLimitationDurations)
                .map(k => qualityLimitationDurations[k])
                .reduce((a, b) => a + b, 0);
            features['bandwidthQualityLimitationPercentage'] = qualityLimitationDurations['bandwidth'] / totalDuration;
            features['cpuQualityLimitationPercentage'] = qualityLimitationDurations['cpu'] / totalDuration;
            features['otherQualityLimitationPercentage'] = qualityLimitationDurations['other'] / totalDuration;
        }
        features['qualityLimitationResolutionChanges'] = pluckStat(lastTrackStats, ['qualityLimitationResolutionChanges']);
        features['averageEncodeTime'] = divideStat(lastTrackStats, 'totalEncodeTime', 'framesEncoded');
        features['rid'] = pluckStat(lastTrackStats, ['rid']); // rid is important to group by simulcast layer.
        features['encodingIndex'] = pluckStat(lastTrackStats, ['encodingIndex']); // encodingIndex is important to group by simulcast layer.
        if (pluckStat(lastTrackStats, ['psnrMeasurements'])) {
            features['psnrMeasurements'] = pluckStat(lastTrackStats, ['psnrMeasurements']);
            const psnrSum = pluckStat(lastTrackStats, ['psnrSum']);
            features['psnrSumY'] = psnrSum['y'];
            features['psnrSumU'] = psnrSum['u'];
            features['psnrSumV'] = psnrSum['v'];
        }
        // HW acceleration.
        features['encoderImplementation'] = pluckStat(lastTrackStats, ['encoderImplementation']);
        features['powerEfficientEncoder'] = pluckStat(lastTrackStats, ['powerEfficientEncoder']);

        // L4S.
        features['packetsSentWithEct1'] = pluckStat(lastTrackStats, ['packetsSentWithEct1']);
        if (lastRemoteStats) {
            features['packetsReceivedWithEct1'] = pluckStat(lastRemoteStats, ['packetsReceivedWithEct1']);
            features['packetsReceivedWithCe'] = pluckStat(lastRemoteStats, ['packetsReceivedWithCe']);
            features['packetsWithBleachedEct1Marking'] = pluckStat(lastRemoteStats, ['packetsWithBleachedEct1Marking']);
            features['packetsReportedAsLost'] = pluckStat(lastRemoteStats, ['packetsReportedAsLost']);
            features['packetsReportedAsLostButRecovered'] = pluckStat(lastRemoteStats, ['packetsReportedAsLostButRecovered']);
        }
    } else {
        // Inbound.
        features['freezeCount'] = pluckStat(lastTrackStats, ['freezeCount']);
        features['totalFreezesDuration'] = pluckStat(lastTrackStats, ['totalFreezesDuration']);
        features['pauseCount'] = pluckStat(lastTrackStats, ['pauseCount']);
        features['totalPausesDuration'] = pluckStat(lastTrackStats, ['totalPausesDuration']);
        features['framesDropped'] = pluckStat(lastTrackStats, ['framesDropped']);
        // HW acceleration
        features['decoderImplementation'] = pluckStat(lastTrackStats, ['decoderImplementation']);
        features['powerEfficientDecoder'] = pluckStat(lastTrackStats, ['powerEfficientDecoder']);

        // Jitter buffer.
        features['jitterBufferDelay'] = pluckStat(lastTrackStats, ['jitterBufferDelay']);
        features['jitterBufferMinimumDelay'] = pluckStat(lastTrackStats, ['jitterBufferMinimumDelay']);
        features['jitterBufferTargetDelay'] = pluckStat(lastTrackStats, ['jitterBufferTargetDelay']);
        features['jitterBufferEmittedCount'] = pluckStat(lastTrackStats, ['jitterBufferEmittedCount']);
        features['jitterBufferFlushes'] = pluckStat(lastTrackStats, ['jitterBufferFlushes']);
        features['totalProcessingDelay'] = pluckStat(lastTrackStats, ['totalProcessingDelay']);

        features['framesAssembledFromMultiplePackets'] = pluckStat(lastTrackStats, ['framesAssembledFromMultiplePackets']);
        features['totalAssemblyTime'] = pluckStat(lastTrackStats, ['totalAssemblyTime']);

        // L4S.
        features['packetsReceivedWithEct1'] = pluckStat(lastTrackStats, ['packetsReceivedWithEct1']);
        features['packetsReceivedWithCe'] = pluckStat(lastTrackStats, ['packetsReceivedWithCe']);
        features['packetsReportedAsLost'] = pluckStat(lastTrackStats, ['packetsReportedAsLost']);
        features['packetsReportedAsLostButRecovered'] = pluckStat(lastTrackStats, ['packetsReportedAsLostButRecovered']);

        // Audio concealment.
        features['concealedSamples'] = pluckStat(lastTrackStats, ['concealedSamples']);
        features['totalSamplesReceived'] = pluckStat(lastTrackStats, ['totalSamplesReceived']);
        features['concealmentPercentage'] = divideStat(lastTrackStats, 'concealedSamples', 'totalSamplesReceived');
        features['concealmentEvents'] = pluckStat(lastTrackStats, ['concealmentEvents']);
        features['silentConcealedSamples'] = pluckStat(lastTrackStats, ['silentConcealedSamples']);
        if (lastTrackStats.silentConcealedSamples !== undefined && lastTrackStats.totalSamplesReceived > 0) {
            features['audibleConcealmentPercentage'] =
                (lastTrackStats.concealedSamples - lastTrackStats.silentConcealedSamples) / lastTrackStats.totalSamplesReceived;
        }

        // NetEq time-stretching (relative to totalSamplesReceived, like concealmentPercentage).
        features['insertedSamplesForDeceleration'] = pluckStat(lastTrackStats, ['insertedSamplesForDeceleration']);
        features['removedSamplesForAcceleration'] = pluckStat(lastTrackStats, ['removedSamplesForAcceleration']);
        features['decelerationPercentage'] = divideStat(lastTrackStats, 'insertedSamplesForDeceleration', 'totalSamplesReceived');
        features['accelerationPercentage'] = divideStat(lastTrackStats, 'removedSamplesForAcceleration', 'totalSamplesReceived');

        // Averages.
        features['averageDecodeTime'] = divideStat(lastTrackStats, 'totalDecodeTime', 'framesDecoded');
        features['averageInterFrameDelay'] = divideStat(lastTrackStats, 'totalInterFrameDelay', 'framesDecoded');
        features['averageJitterBufferDelay'] = divideStat(lastTrackStats, 'jitterBufferDelay', 'jitterBufferEmittedCount');
        features['averageProcessingDelay'] = divideStat(lastTrackStats, 'totalProcessingDelay', 'jitterBufferEmittedCount');
        features['averageAssemblyTime'] = divideStat(lastTrackStats, 'totalAssemblyTime', 'framesAssembledFromMultiplePackets');
    }
    return features;
}

export function extractTrackFeatures(clientTrace, peerConnectionTrace, trackInformation) {
    // Track stats can be extracted by iterating over peerConnectionTrace and looking at
    // getStats events which are associated with trackInformation.statsId.
    const features = {
        averageBitrate: averageBitrate(peerConnectionTrace, trackInformation),
        direction: trackInformation.direction,
        hasDecoderFallback: hasDecoderFallback(peerConnectionTrace, trackInformation),
        hasNullVideoDecoder: hasNullVideoDecoder(peerConnectionTrace, trackInformation),
        kind: trackInformation.kind,
        startTime: trackInformation.startTime,
        timeToFirstFrame: timeToFirstFrame(peerConnectionTrace, trackInformation),
        trackIdentifier: trackInformation.id,
    };

    return {
        ...codecFeatures(undefined, peerConnectionTrace, trackInformation),
        ...features,
        ...resolutionFeatures(undefined, peerConnectionTrace, trackInformation),
        ...screenshareFeatures(undefined, peerConnectionTrace, trackInformation),
        ...audioJitterBufferFeatures(undefined, peerConnectionTrace, trackInformation),
        ...lastStatsFeatures(undefined, peerConnectionTrace, trackInformation),
        ...extractCustomTrackFeatures(clientTrace, peerConnectionTrace, trackInformation),
    };
}

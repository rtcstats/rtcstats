import {once} from 'node:events';
import { pipeline } from 'node:stream/promises';
import fs from 'node:fs';
import fsPromises from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';

import {WebSocketServer} from 'ws';
import {v4 as uuidv4} from 'uuid';
import jwt from 'jsonwebtoken';
import maxmind from 'maxmind';

import {handleWebSocket, extractMetadata} from './rtcstats-websocket.js';
import {handleFileupload} from './rtcstats-upload.js';
import {
    createStorage,
    ObfuscateStream,
    GeolookupStream,
    createDatabase,
} from '@rtcstats/rtcstats-node-shared';
import {createRtcStatsUploader} from './storage/rtcstats-com.js';

let maxmindLookup;
async function lookupAddress(ipAddress, maxmindPath) {
    if (maxmindPath && !maxmindLookup) {
        maxmindLookup = await maxmind.open(maxmindPath);
    }
    return maxmindLookup.get(ipAddress);
}

async function discardWorkFile(writeStream, workPath) {
    if (!writeStream.closed) {
        writeStream.destroy();
        await once(writeStream, 'close');
    }
    await fsPromises.unlink(workPath);
}

export class RTCStatsServer {
    constructor(config) {
        this.storage = this.createStorage(config.storage);
        this.database = this.createDatabase(config.database);
        this.rtcstatsUploader = this.createRtcStatsUploader(config.rtcstats);
        this.server = new http.Server({}, () => { })
            .on('request', this.handleHttpRequest.bind(this));
        this.wss = new WebSocketServer({server: this.server});
        this.wss.on('connection', this.handleWebSocket.bind(this));
        this.config = config;
    }

    createStorage(storageConfig) {
        return createStorage(storageConfig);
    }
    createDatabase(databaseConfig) {
        return createDatabase(databaseConfig);
    }
    createRtcStatsUploader(rtcStatsConfig) {
        if (!rtcStatsConfig) {
            return;
        }
        return createRtcStatsUploader(rtcStatsConfig);
    }

    async handleHttpRequest(request, response) {
        if (request.method === 'POST') {
            // Base is irrelevant; only the path is read.
            const requestUrl = new URL('http://localhost' + request.url);
            if (requestUrl.pathname !== this.config.server.httpUploadPath) {
                response.writeHead(404);
                response.end();
                return;
            }
            const authData = await this.authorizeRequest(request);
            if (authData === false) {
                response.writeHead(403, { 'Content-Type': 'text/plain' });
                response.end('Forbidden');
                return;
            }

            // TODO: somewhat duplicated from below.
            const clientId = uuidv4();
            console.log('Accepted new HTTP upload with uuid', clientId);
            const workPath = path.join(this.config.server.workDirectory, clientId);
            const writeStream = fs.createWriteStream(workPath);
            let result;
            try {
                result = await handleFileupload(request, response, writeStream);
            } catch (e) {
                console.error('Uploading failed', workPath, e);
                if (!response.headersSent) {
                    response.writeHead(500, { 'Content-Type': 'text/plain' });
                    response.end('Internal Server Error');
                }
                await discardWorkFile(writeStream, workPath);
                return;
            }
            if (!result || result.numberOfMessages === 0) {
                // Drop rejected and empty uploads.
                await discardWorkFile(writeStream, workPath);
                return;
            }
            const {metadata} = result;
            const endTime = Date.now();
            const startTime = metadata.startTime || Date.now();
            let dbId;
            try {
                dbId = await this.database.insert(startTime, authData, this.config.hostIdentifier);
            } catch (e) {
                console.error('Insert after uploading failed', workPath, e);
                response.writeHead(500, { 'Content-Type': 'text/plain' });
                response.end('Internal Server Error');
                await fsPromises.unlink(workPath);
                return;
            }
            response.writeHead(200, { 'Content-Type': 'application/json' });
            response.end(JSON.stringify({ message: 'Upload successful', clientId }));
            process.nextTick(async() => {
                console.log('Connection with uuid', clientId, 'uploaded via HTTP, starting to process data');
                this.process(clientId, startTime, endTime, dbId, authData.rtcStats);
            });
            return;
        }
        switch (request.url) {
        case '/healthcheck':
            response.writeHead(200);
            response.end();
            break;
        default:
            response.writeHead(404);
            response.end();
        }
    }

    async authorizeRequest(request) {
        if (!(this.config.authorization && this.config.authorization.jwtSecret)) {
            return true;
        }
        // Base is irrelevant; only the query string is read.
        const requestUrl = new URL('http://localhost' + request.url);
        const token = requestUrl.searchParams.get('rtcstats-token');
        if (!token) {
            console.warn('Authentication is configured but rtcstats-token is missing');
            return false;
        }
        return await new Promise(resolve => {
            jwt.verify(token, this.config.authorization.jwtSecret, (err, res) => {
                if (err) {
                    console.warn('JWT authorization failed', err);
                    return resolve(false);
                }
                if (res.rtcStats) {
                    const tags = Array.isArray(res.rtcStats.tags)
                        ? [...new Set(res.rtcStats.tags.filter(tag => typeof tag === 'string' && /^[a-zA-Z0-9_.:-]{1,32}$/.test(tag)))].slice(0, 16)
                        : [];
                    res.rtcStats.tags = tags.length ? tags : null;
                }
                resolve(res);
            });
        });
    }

    async handleWebSocket(socket, upgradeRequest) {
        // Pause the socket so we can subscribe to the events later.
        socket.pause();
        const authData = await this.authorizeRequest(upgradeRequest);
        if (authData === false) {
            socket.resume();
            socket.close(1008); // Policy-violation error.
            console.warn('Client authorization failed');
            return;
        }
        const startTime = Date.now();
        const clientId = uuidv4();
        console.log('Accepted new connection with uuid', clientId);
        const metadata = await extractMetadata(upgradeRequest, {
            lookupAddress: this.config.maxmind.path ? address => lookupAddress(address, this.config.maxmind.path) : undefined,
            obfuscateIpAddresses: this.config.server.obfuscateIpAddresses,
        });
        metadata.fileFormat = this.config.rtcStats.fileFormat;
        let dbId;
        try {
            dbId = await this.database.insert(startTime, authData, this.config.hostIdentifier);
        } catch (e) {
            console.error('Insert for websocket connection failed', clientId, e);
            socket.resume();
            socket.close(1011); // Internal error.
            return;
        }

        const workPath = path.join(this.config.server.workDirectory, clientId);
        const writeStream = fs.createWriteStream(workPath);
        const {numberOfMessages} = await handleWebSocket(socket, clientId, metadata, writeStream);
        if (numberOfMessages === 0) {
            // Drop empty files.
            await fsPromises.unlink(workPath);
            return;
        }
        const endTime = Date.now();
        process.nextTick(async() => {
            console.log('Connection with uuid', clientId, 'disconnected, starting to process data');
            this.process(clientId, startTime, endTime, dbId, authData.rtcStats);
        });
    }

    async process(clientId, startTime, endTime, dbId, rtcStats) {
        const destPath = await this.postProcess(clientId);
        const blobUrl = await this.uploadDump(clientId, destPath, dbId, rtcStats);
        await this.database.update(dbId, endTime, blobUrl);
        console.log('Processed data from connection with uuid', clientId, 'dbId', dbId);
    }

    async postProcess(clientId) {
        // Take the file and obfuscate IP addresses.
        const sourcePath = path.join(this.config.server.workDirectory, clientId);
        const destPath = path.join(this.config.server.uploadDirectory, clientId);
        if (this.config.server.obfuscateIpAddresses) {
            const source = fs.createReadStream(sourcePath);
            const dest = fs.createWriteStream(destPath);
            const transforms = [];
            if (this.config.maxmind.path) {
                transforms.push(new GeolookupStream({}, address => lookupAddress(address, this.config.maxmind.path)));
            }
            transforms.push(new ObfuscateStream);
            await pipeline(source, ...transforms, dest);
        } else {
            await fsPromises.copyFile(sourcePath, destPath);
        }
        await fsPromises.unlink(sourcePath);
        return destPath;
    }

    async uploadDump(clientId, destPath, dbId, rtcStats) {
        // Upload to storage and unlink the destination path.
        const blobLocation = await this.storage.put(clientId, destPath);

        if (this.rtcstatsUploader) {
            // Upload to rtcstats.com if configured.
            let response;
            const fileHandle = await fsPromises.open(destPath);
            try {
                response = await this.rtcstatsUploader(fileHandle, clientId, rtcStats);
            } catch (e) {
                // Should an error prevent deletion?
                console.error('Uploading to rtcstats.com failed', e);
            } finally {
                await fileHandle.close();
            }
            if (response && response.embedUrl) {
                await this.database.setRtcStatsEmbedUrl(dbId, response.embedUrl);
            }
            if (response && response.data) {
                await this.database.insertRtcStatsAnalysis(dbId, response);
            }
        }
        // blobLocation should be set if this was uploaded somewhere.
        if (blobLocation && this.config.server.deleteAfterUpload) {
            await fsPromises.unlink(destPath);
        }
        return blobLocation;
    }

    async listen() {
        return new Promise((resolve, reject) => {
            this.server.listen(this.config.server.httpPort, (err) => {
                if (err) {
                    return reject(err);
                }
                resolve();
            });
        });
    }
    async close() {
        return this.server.close();
    }
}

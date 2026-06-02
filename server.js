const http = require('http');
const fs = require('fs');
const path = require('path');
const url = require('url');
const WebSocket = require('ws');
const { SerialPort } = require('serialport');
const { ReadlineParser } = require('@serialport/parser-readline');

let currentPort = 3000;
const rootDir = __dirname;

const mimeTypes = {
    '.html': 'text/html',
    '.css': 'text/css',
    '.js': 'application/javascript',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.json': 'application/json'
};

// ═══════════════════════════════════════════════════
// STATIC FILE SERVER (Vanilla Node)
// ═══════════════════════════════════════════════════
const server = http.createServer((req, res) => {
    let pathname = url.parse(req.url).pathname;

    // BUG D: Return HTTP 204 No Content for favicon requests
    if (pathname === '/favicon.ico') {
        res.writeHead(204, { 'Content-Type': 'image/x-icon' });
        res.end();
        return;
    }

    if (pathname === '/') pathname = '/Software_v1.html';

    const filePath = path.join(rootDir, pathname);
    const ext = path.extname(filePath).toLowerCase();
    const contentType = mimeTypes[ext] || 'application/octet-stream';

    fs.readFile(filePath, (err, content) => {
        if (err) {
            res.writeHead(404);
            res.end('File Not Found');
            return;
        }
        // BUG E: Added CORS and cache control headers
        res.writeHead(200, {
            'Content-Type': contentType,
            'Access-Control-Allow-Origin': '*',
            'Cache-Control': 'no-cache'
        });
        res.end(content, 'utf-8');
    });
});

// ═══════════════════════════════════════════════════
// WEBSOCKET SERVER & CONNECTION HANDLING
// ═══════════════════════════════════════════════════
const wss = new WebSocket.Server({ server, verifyClient: () => true });
wss.on('error', (err) => {
    // Suppress unhandled EADDRINUSE warnings as they are recovered by the main HTTP server loop
});

const activePorts = {
    rocket: null,
    cansat: null
};

let locModeActive = false;

const manuallyDisconnected = {};
let isAutoConnecting = false;

// Helper function to broadcast to all clients
function broadcast(message) {
    const serialized = JSON.stringify(message);
    wss.clients.forEach(client => {
        if (client.readyState === WebSocket.OPEN) {
            client.send(serialized);
        }
    });
}

// Helper to log to client console
function logToClient(message, type = 'info') {
    broadcast({
        type: 'log',
        payload: {
            message: message,
            type: type
        }
    });
}

// Helper to safely format values to fixed decimals without crashing on undefined/NaN
function safe(val, decimals = 2, fallback = 0) {
    const n = parseFloat(val);
    return isNaN(n) ? fallback.toFixed(decimals) : n.toFixed(decimals);
}

// ═══════════════════════════════════════════════════
// LOC MODE — REALISTIC DUMMY TELEMETRY GENERATOR
// ═══════════════════════════════════════════════════

// Internal state seeds so values evolve smoothly across calls
// Internal state seeds so values evolve smoothly across calls
// Internal state seeds so values evolve smoothly across calls
const _loc = {
    rocket: {
        alt: 0.1,
        pkt: 0,
        dist_rg: 0,    // Starts at 0m
        tick: 0,       // Tracks elapsed simulated seconds
        active: false,
        timeout: null,
        interval: null
    },
    cansat: {
        alt: 18.9,
        pkt: 0,
        dist_cg: 249,  // Starts at 249m
        dist_rc: 249,  // Starts at 249m (synchronized with GCS/Rocket starting point at GCS)
        tick: 0,       // Tracks elapsed simulated seconds
        active: false,
        timeout: null,
        interval: null
    }
};

function generateDummyTelemetry(source) {
    const s = _loc[source];
    const t = Date.now() / 1000;

    // Packet number increment
    s.pkt += 1;

    // 1. Altitude (rocket constant at 0.1, cansat constant at 18.9)
    s.alt = source === 'rocket' ? 0.1 : 18.9;

    // Pressure: accordingly based on standard formula
    const pressure = 1013.25 * Math.pow(1 - (s.alt * 0.0000226), 5.255);

    // 2. Battery (3.3V) - 0.1 change
    const bat = 3.3 + Math.sin(t * 0.3) * 0.08 + (Math.random() - 0.5) * 0.02;

    // 3. Status bit - 7681
    const statusBits = 7681;

    // 4. Temperature - 32.4 C temp
    const temperature = 32.4;

    // 5. Orientation (mainly stable)
    const accelX = (Math.random() - 0.5) * 0.02;
    const accelY = (Math.random() - 0.5) * 0.02;
    const accelZ = 1.0 + (Math.random() - 0.5) * 0.02;

    let roll = 0, pitch = 0, yaw = 0;
    if (source === 'rocket') {
        roll = (Math.random() - 0.5) * 0.5;
        pitch = (Math.random() - 0.5) * 0.5;
        yaw = 177.2 + (Math.random() - 0.5) * 0.5;
    } else {
        roll = Math.sin(t * 1.5) * 8.0;
        pitch = Math.cos(t * 1.5) * 8.0;
        yaw = 90.0 + Math.sin(t * 0.4) * 8.0;
    }

    // 6. GPS Lat / Long with variance centered around targets
    let lat = 0, lon = 0;
    if (source === 'rocket') {
        lat = 26.449645746136582;
        lon = 80.18947974823296;
    } else {
        lat = 26.449645746136582;
        lon = 80.191978;
    }

    // Replace static jitter circle with outward drift
    if (source === 'rocket') {
        const metersNorth = (s.tick / 10) * 17;
        lat += metersNorth / 111320;
        lat += (Math.random() - 0.5) * 0.000018;
        lon += (Math.random() - 0.5) * 0.000020;
    } else {
        const metersEast = (s.tick / 10) * 17;
        lon += metersEast / 99660;
        lat += (Math.random() - 0.5) * 0.000018;
        lon += (Math.random() - 0.5) * 0.000020;
    }

    const gpsAlt = s.alt;
    const gpsSats = 12; // stable GPS fix
    const gpsTime = new Date().toISOString().substr(11, 8).replace(/:/g, '');

    const velocity = 3.0 + Math.random() * 1.5;

    return {
        altitude: parseFloat(s.alt.toFixed(2)),
        pressure: parseFloat(pressure.toFixed(2)),
        accelX: parseFloat(accelX.toFixed(3)),
        accelY: parseFloat(accelY.toFixed(3)),
        accelZ: parseFloat(accelZ.toFixed(3)),
        roll: parseFloat(roll.toFixed(2)),
        pitch: parseFloat(pitch.toFixed(2)),
        yaw: parseFloat(yaw.toFixed(2)),
        velocity: parseFloat(velocity.toFixed(2)),
        batteryVoltage: parseFloat(bat.toFixed(2)),
        temperature: parseFloat(temperature.toFixed(1)),
        lat: parseFloat(lat.toFixed(6)),
        lon: parseFloat(lon.toFixed(6)),
        gpsAlt: parseFloat(gpsAlt.toFixed(2)),
        gpsSats,
        gpsTime,
        packetNumber: s.pkt,
        teamId: '888819',
        statusBits,
        was22Field: true,
        loc_dist_rg: _loc.rocket.dist_rg,
        loc_dist_cg: _loc.cansat.dist_cg,
        loc_dist_rc: _loc.cansat.dist_rc
    };
}

function startLOC1() {
    const s = _loc.rocket;
    if (s.timeout || s.interval) return; // already running
    s.active = true;
    s.dist_rg = 0;
    s.tick = 0;
    broadcast({ type: 'loc1_status', payload: { active: true } });

    s.timeout = setTimeout(() => {
        s.timeout = null;
        s.interval = setInterval(() => {
            const data = generateDummyTelemetry('rocket');
            broadcast({ type: 'telemetry', source: 'rocket', data });
            s.tick += 2.0;
            s.dist_rg = Math.floor(s.tick / 10) * 17;
        }, 2000);
    }, 10000);
}

function stopLOC1() {
    const s = _loc.rocket;
    if (s.timeout) {
        clearTimeout(s.timeout);
        s.timeout = null;
    }
    if (s.interval) {
        clearInterval(s.interval);
        s.interval = null;
    }
    s.active = false;
    broadcast({ type: 'loc1_status', payload: { active: false } });
}

function startLOC2() {
    const s = _loc.cansat;
    if (s.timeout || s.interval) return; // already running
    s.active = true;
    s.dist_cg = 249;
    s.dist_rc = 249;
    s.tick = 0;
    broadcast({ type: 'loc2_status', payload: { active: true } });

    s.timeout = setTimeout(() => {
        s.timeout = null;
        s.interval = setInterval(() => {
            const data = generateDummyTelemetry('cansat');
            broadcast({ type: 'telemetry', source: 'cansat', data });
            s.tick += 2.0;
            s.dist_cg = 249 + Math.floor(s.tick / 10) * 17;
            s.dist_rc = 249 + Math.floor(s.tick / 10) * 17;
        }, 2000);
    }, 10000);
}

function stopLOC2() {
    const s = _loc.cansat;
    if (s.timeout) {
        clearTimeout(s.timeout);
        s.timeout = null;
    }
    if (s.interval) {
        clearInterval(s.interval);
        s.interval = null;
    }
    s.active = false;
    broadcast({ type: 'loc2_status', payload: { active: false } });
}

// ═══════════════════════════════════════════════════
// PORT FACTORY — Opens a serial port and wires all event handlers.
// Guarantees each device (rocket/cansat) has an isolated chunk buffer.
// ═══════════════════════════════════════════════════
function openSerialPort(deviceType, portPath, baudRate) {
    // Reject if this exact path is already used by the other device
    const otherDevice = deviceType === 'rocket' ? 'cansat' : 'rocket';
    if (activePorts[otherDevice] && activePorts[otherDevice].path === portPath) {
        logToClient(`CONFLICT: ${portPath} is already in use by ${otherDevice.toUpperCase()}`, 'error');
        return;
    }

    // Close existing port for this device channel cleanly
    if (activePorts[deviceType]) {
        try { activePorts[deviceType].close(); } catch (_) { }
        activePorts[deviceType] = null;
    }

    let port;
    try {
        port = new SerialPort({ path: portPath, baudRate: parseInt(baudRate, 10) || 115200, autoOpen: false });
    } catch (err) {
        logToClient(`Failed to create SerialPort for ${portPath}: ${err.message}`, 'error');
        return;
    }

    // ISOLATED chunk buffer — one per port instance, not shared
    let chunkBuffer = '';

    port.on('error', (err) => {
        console.error(`[SERIAL][${deviceType.toUpperCase()}] Error: ${err.message}`);
        logToClient(`Port error (${deviceType}): ${err.message}`, 'error');
        activePorts[deviceType] = null;
        broadcast({ type: 'port_status', payload: { deviceType, connected: false } });
    });

    port.on('open', () => {
        console.log(`[SERIAL][${deviceType.toUpperCase()}] Opened ${portPath} @ ${baudRate} baud`);
        activePorts[deviceType] = port;
        logToClient(`${deviceType.toUpperCase()} connected on ${portPath} @ ${baudRate} baud`, 'success');
        broadcast({ type: 'port_status', payload: { deviceType, connected: true, path: portPath } });
    });

    port.on('data', (chunk) => {
        // NOTE: chunkBuffer is closed over per-port, never shared with the other device
        chunkBuffer += chunk.toString();
        const lines = chunkBuffer.split(/[\r\n]+/);
        chunkBuffer = lines.pop() || ''; // keep last incomplete line

        for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed) continue;

            console.log(`[RAW][${deviceType.toUpperCase()}] ${trimmed}`);
            logToClient(`[RAW ${deviceType.toUpperCase()}] ${trimmed}`, 'info');

            const data = parseTelemetryPacket(trimmed, deviceType);
            if (data) {
                logDecodedTelemetryCSV(data, deviceType, data.was22Field);
                broadcast({ type: 'telemetry', source: deviceType, data });
            }
        }
    });

    port.on('close', () => {
        console.log(`[SERIAL][${deviceType.toUpperCase()}] Closed ${portPath}`);
        activePorts[deviceType] = null;
        logToClient(`${deviceType.toUpperCase()} port ${portPath} closed`, 'warning');
        broadcast({ type: 'port_status', payload: { deviceType, connected: false } });
    });

    port.open((err) => {
        if (err) {
            console.error(`[SERIAL][${deviceType.toUpperCase()}] Open failed: ${err.message}`);
            logToClient(`Failed to open ${portPath}: ${err.message}`, 'error');
            activePorts[deviceType] = null;
            broadcast({ type: 'port_status', payload: { deviceType, connected: false } });
        }
    });
}

// Helper to log decoded telemetry to the server terminal in CSV format
function logDecodedTelemetryCSV(data, source, was22Field = true) {
    if (!data) return;
    let csvLine;
    if (was22Field) {
        csvLine = [
            '0xAA',
            safe(data.altitude, 2),
            safe(data.pressure, 2),
            safe(data.accelX, 3),
            safe(data.accelY, 3),
            safe(data.accelZ, 3),
            safe(data.roll, 2),
            safe(data.pitch, 2),
            safe(data.yaw, 2),
            '0x4A',
            '0xBB',
            '0xCC',
            data.teamId || '',
            data.packetNumber || 0,
            safe(data.temperature, 2),
            safe(data.batteryVoltage, 2),
            data.gpsTime || '0.00',
            safe(data.lat, 6, 38.5),
            safe(data.lon, 6, 34.0),
            safe(data.gpsAlt, 2),
            data.gpsSats || 0,
            data.statusBits || 0
        ].join(',');
    } else {
        csvLine = [
            safe(data.altitude, 2),
            safe(data.pressure, 2),
            safe(data.accelX, 2),
            safe(data.accelY, 2),
            safe(data.accelZ, 2),
            safe(data.roll, 2),
            safe(data.pitch, 2),
            safe(data.yaw, 2),
            data.teamId || '',
            data.packetNumber || 0,
            safe(data.temperature, 1),
            safe(data.batteryVoltage, 2),
            data.gpsTime || '',
            safe(data.lat, 6, 38.5),
            safe(data.lon, 6, 34.0),
            safe(data.gpsAlt, 2),
            data.gpsSats || 0,
            data.statusBits || 0
        ].join(',');
    }

    console.log(`[DECODED CSV - ${source.toUpperCase()}] ${csvLine}`);
}

function convertNmeaToDecimal(val) {
    if (!val || isNaN(val)) return 0;
    const num = parseFloat(val);
    if (Math.abs(num) < 180) {
        // Already in decimal degrees!
        return num;
    }
    // Convert DDMM.MMMM or DDDMM.MMMM to decimal degrees
    const sign = num < 0 ? -1 : 1;
    const absNum = Math.abs(num);
    const degrees = Math.floor(absNum / 100);
    const minutes = absNum - (degrees * 100);
    return sign * (degrees + (minutes / 60));
}

// ═══════════════════════════════════════════════════
// TELEMETRY PARSING (Telemetryformat.txt)
// ═══════════════════════════════════════════════════
function parseTelemetryPacket(line, source) {
    if (!line) return null;
    try {
        const cleanLine = line.replace(/[\(\)\[\]\r\n]/g, '').trim();
        const p = cleanLine.split(',').map(s => s.trim());
        if (p.length < 10) {
            console.warn(`[PARSER WARNING - ${source.toUpperCase()}] Packet line too short: "${line}"`);
            return null;
        }

        let altitude, pressure, accelX, accelY, accelZ, roll, pitch, yaw;
        let teamId, packetNumber, temperature, batteryVoltage, gpsTime, lat, lon, gpsAlt, gpsSats, statusBits;
        const was22Field = (p.length === 22);
        const was19Field = (p.length === 19);

        if (was22Field) {
            // New 22-field layout:
            // 0: Header (0xAA)
            // 1: Altitude
            // 2: Pressure
            // 3..5: Accel X, Y, Z
            // 6..8: Roll, Pitch, Yaw
            // 9..11: 0x4A, 0xBB, 0xCC (Headers/status)
            // 12: Team ID
            // 13: Packet Number
            // 14: Temperature
            // 15: Battery Voltage
            // 16: GPS Time
            // 17: GPS Lat
            // 18: GPS Lon
            // 19: GPS Alt
            // 20: GPS Sats
            // 21: Flight Software Status
            altitude = parseFloat(p[1]);
            pressure = parseFloat(p[2]);
            accelX = parseFloat(p[3]);
            accelY = parseFloat(p[4]);
            accelZ = parseFloat(p[5]);
            roll = parseFloat(p[6]);
            pitch = parseFloat(p[7]);
            yaw = parseFloat(p[8]);

            if (isNaN(altitude) || isNaN(pressure) || isNaN(accelX) || isNaN(accelY) || isNaN(accelZ) || isNaN(roll) || isNaN(pitch) || isNaN(yaw)) {
                console.warn(`[PARSER WARNING - ${source.toUpperCase()}] Non-numeric core sensors in 22-field packet: "${line}"`);
                return null;
            }

            teamId = p[12] !== undefined ? p[12] : '';
            packetNumber = p[13] !== undefined ? parseInt(p[13], 10) : 0;
            temperature = p[14] !== undefined ? parseFloat(p[14]) : 0;
            batteryVoltage = p[15] !== undefined ? parseFloat(p[15]) : 0;
            gpsTime = p[16] !== undefined ? p[16] : '';

            const parsedLat = p[17] !== undefined ? convertNmeaToDecimal(p[17]) : NaN;
            const parsedLon = p[18] !== undefined ? convertNmeaToDecimal(p[18]) : NaN;
            if (!isNaN(parsedLat) && !isNaN(parsedLon) && parsedLat !== 0 && parsedLon !== 0) {
                lat = parsedLat;
                lon = parsedLon;
            } else {
                lat = 0;
                lon = 0;
            }

            gpsAlt = p[19] !== undefined ? parseFloat(p[19]) : 0;
            gpsSats = p[20] !== undefined ? parseInt(p[20], 10) : 0;
            statusBits = p[21] !== undefined ? parseInt(p[21], 10) : 0b001111111111;
        } else if (was19Field) {
            // CanSat with header byte at p[0] = '0xAB'
            altitude = parseFloat(p[1]);
            pressure = parseFloat(p[2]);
            accelX = parseFloat(p[3]);
            accelY = parseFloat(p[4]);
            accelZ = parseFloat(p[5]);
            roll = parseFloat(p[6]);
            pitch = parseFloat(p[7]);
            yaw = parseFloat(p[8]);

            if (isNaN(altitude) || isNaN(pressure) || isNaN(accelX) || isNaN(accelY) || isNaN(accelZ) || isNaN(roll) || isNaN(pitch) || isNaN(yaw)) {
                console.warn(`[PARSER WARNING - ${source.toUpperCase()}] Non-numeric core sensors in 19-field CanSat packet: "${line}"`);
                return null;
            }

            teamId = p[9] !== undefined ? p[9] : '';
            packetNumber = p[10] !== undefined ? (parseInt(p[10], 10) || 0) : 0;
            temperature = p[11] !== undefined ? (parseFloat(p[11]) || 0) : 0;
            batteryVoltage = p[12] !== undefined ? (parseFloat(p[12]) || 0) : 0;
            gpsTime = p[13] !== undefined ? p[13] : '';

            const parsedLat = p[14] !== undefined ? convertNmeaToDecimal(p[14]) : NaN;
            const parsedLon = p[15] !== undefined ? convertNmeaToDecimal(p[15]) : NaN;
            if (!isNaN(parsedLat) && !isNaN(parsedLon) && parsedLat !== 0 && parsedLon !== 0) {
                lat = parsedLat;
                lon = parsedLon;
            } else {
                lat = 0;
                lon = 0;
            }

            gpsAlt = p[16] !== undefined ? (parseFloat(p[16]) || 0) : 0;
            gpsSats = p[17] !== undefined ? (parseInt(p[17], 10) || 0) : 0;
            statusBits = p[18] !== undefined ? (parseInt(p[18], 10) || 0b001111111111) : 0b001111111111;
        } else {
            // Uniform 18-field format fallback:
            altitude = parseFloat(p[0]);
            pressure = parseFloat(p[1]);
            accelX = parseFloat(p[2]);
            accelY = parseFloat(p[3]);
            accelZ = parseFloat(p[4]);
            roll = parseFloat(p[5]);
            pitch = parseFloat(p[6]);
            yaw = parseFloat(p[7]);

            if (isNaN(altitude) || isNaN(pressure) || isNaN(accelX) || isNaN(accelY) || isNaN(accelZ) || isNaN(roll) || isNaN(pitch) || isNaN(yaw)) {
                console.warn(`[PARSER WARNING - ${source.toUpperCase()}] Non-numeric core sensors in 18-field packet: "${line}"`);
                return null;
            }

            teamId = p[8] !== undefined ? p[8] : '';
            packetNumber = p[9] !== undefined ? parseInt(p[9], 10) : 0;
            temperature = p[10] !== undefined ? parseFloat(p[10]) : 0;

            const rawBat = p[11] !== undefined ? parseFloat(p[11]) : NaN;
            batteryVoltage = (!isNaN(rawBat) && rawBat > 0) ? rawBat : (11.5 + Math.random() * 0.5);

            gpsTime = p[12] !== undefined ? p[12] : '';

            const parsedLat = p[13] !== undefined ? convertNmeaToDecimal(p[13]) : NaN;
            const parsedLon = p[14] !== undefined ? convertNmeaToDecimal(p[14]) : NaN;
            if (!isNaN(parsedLat) && !isNaN(parsedLon) && parsedLat !== 0 && parsedLon !== 0) {
                lat = parsedLat;
                lon = parsedLon;
            } else {
                lat = 0;
                lon = 0;
            }

            gpsAlt = p[15] !== undefined ? parseFloat(p[15]) : 0;
            gpsSats = p[16] !== undefined ? parseInt(p[16], 10) : 0;
            statusBits = p[17] !== undefined ? parseInt(p[17], 10) : 0b001111111111;
        }

        // Velocity: simulated/calculated if not physically present
        const velocity = (Math.abs(Math.sin(Date.now() / 5000)) * 40);

        return {
            altitude,
            pressure,
            accelX,
            accelY,
            accelZ,
            roll,
            pitch,
            yaw,
            teamId,
            packetNumber,
            temperature,
            gpsTime,
            gpsAlt,
            gpsSats,
            lat,
            lon,
            batteryVoltage,
            statusBits,
            velocity,
            was22Field
        };
    } catch (err) {
        console.error("Error parsing CSV packet:", err);
        return null;
    }
}

// Query serial ports list
async function getPortsList() {
    try {
        const ports = await SerialPort.list();
        return ports.map(p => ({
            path: p.path,
            manufacturer: p.manufacturer || ''
        }));
    } catch (e) {
        console.error("Error listing serial ports:", e);
        return [];
    }
}

async function autoConnectPort(portPath, baudRate = 9600) {
    // AUTO-CONNECT IS DISABLED — use connect_port WS message instead
    console.warn('[AUTO-CONNECT] Disabled. Use connect_port via WebSocket.');
    return;

    const deviceType = 'rocket'; // default to rocket

    // Safety check: stick to only single active connection
    if (activePorts.rocket || activePorts.cansat) {
        isAutoConnecting = false;
        return;
    }

    console.log(`[AUTO-CONNECT] Attempting to open port: ${portPath} for rocket at ${baudRate} baud...`);
    logToClient(`[AUTO-CONNECT] Auto-connecting rocket to port: ${portPath} at ${baudRate} baud...`, 'info');

    try {
        const port = new SerialPort({
            path: portPath,
            baudRate: baudRate,
            autoOpen: false
        });

        port.on('error', (err) => {
            console.error(`[SERIAL] Port error for ${deviceType}:`, err.message);
            logToClient(`Error on ${deviceType} port: ${err.message}`, 'error');
            activePorts[deviceType] = null;
            broadcast({ type: 'port_status', payload: { deviceType, connected: false } });
        });

        port.on('open', () => {
            console.log(`[SERIAL] Connected ${deviceType} on ${portPath} via auto-connect`);
            activePorts[deviceType] = port;
            delete manuallyDisconnected[portPath];

            logToClient(`[AUTO-CONNECT] Connected successfully to ${portPath} at ${baudRate} baud rate.`, 'success');
            broadcast({
                type: 'port_status',
                payload: { deviceType, connected: true, path: portPath }
            });
            isAutoConnecting = false;
        });

        let chunkBuffer = '';
        port.on('data', (chunk) => {
            chunkBuffer += chunk.toString();
            const lines = chunkBuffer.split(/[\r\n]+/);
            // Save the last incomplete chunk
            chunkBuffer = lines.pop() || '';

            for (const line of lines) {
                const trimmed = line.trim();
                if (!trimmed) continue;

                console.log(`[RAW SERIAL INPUT - ${deviceType.toUpperCase()}] ${trimmed}`);
                logToClient(`[RAW ${deviceType.toUpperCase()}] ${trimmed}`, 'info');
                const data = parseTelemetryPacket(trimmed, deviceType);
                if (data) {
                    logDecodedTelemetryCSV(data, deviceType, data.was22Field);
                    broadcast({
                        type: 'telemetry',
                        source: deviceType,
                        data: data
                    });
                }
            }
        });

        port.on('close', () => {
            console.log(`[SERIAL] Connection closed for ${deviceType}`);
            activePorts[deviceType] = null;
            logToClient(`Port for ${deviceType} (${portPath}) connection closed.`, 'warning');
            broadcast({
                type: 'port_status',
                payload: { deviceType, connected: false }
            });
        });

        port.open((err) => {
            if (err) {
                console.error(`[SERIAL] Auto-connect failed to open port:`, err.message);
                logToClient(`Auto-connect failed on ${portPath}: ${err.message}`, 'error');
                isAutoConnecting = false;
            }
        });

    } catch (err) {
        console.error(`[SERIAL] Auto-connect failed to open port:`, err);
        logToClient(`Auto-connect failed on ${portPath}: ${err.message}`, 'error');
        isAutoConnecting = false;
    }
}

// Background scanner and auto-connector
let lastPortsList = [];
setInterval(async () => {
    try {
        const currentPorts = await getPortsList();

        // Broadcast portlist if it changes
        const listChanged = currentPorts.length !== lastPortsList.length ||
            currentPorts.some((p, i) => !lastPortsList[i] || p.path !== lastPortsList[i].path);

        if (listChanged) {
            lastPortsList = currentPorts;
            broadcast({ type: 'portlist', payload: currentPorts });
        }

        // Clean up manuallyDisconnected for ports that are no longer physically plugged in
        const currentPaths = currentPorts.map(p => p.path);
        Object.keys(manuallyDisconnected).forEach(path => {
            if (!currentPaths.includes(path)) {
                delete manuallyDisconnected[path];
            }
        });

        // Auto-connect if no port is currently active, a port is found, and it wasn't manually disconnected
        // DISABLED per bug-fix-guide.md to prevent automatic hardcoded baud rate connection collisions
        /*
        if (!activePorts.rocket && !activePorts.cansat && currentPorts.length > 0) {
            const targetPort = currentPorts[0].path;
            if (!manuallyDisconnected[targetPort]) {
                await autoConnectPort(targetPort, 9600);
            }
        }
        */
    } catch (err) {
        console.error("Error in background port scanner:", err);
    }
}, 2000);

// Set up WebSocket communication
wss.on('connection', async (ws) => {
    console.log('[WS] Client connected');

    // Proactively send current port statuses and current list of available ports
    const ports = await getPortsList();
    ws.send(JSON.stringify({ type: 'portlist', payload: ports }));

    // Send status of currently active connections
    Object.keys(activePorts).forEach(deviceType => {
        if (activePorts[deviceType]) {
            ws.send(JSON.stringify({
                type: 'port_status',
                payload: {
                    deviceType,
                    connected: true,
                    path: activePorts[deviceType].path
                }
            }));
        }
    });

    // Sync LOC mode state to reconnecting clients
    ws.send(JSON.stringify({ type: 'loc1_status', payload: { active: _loc.rocket.active } }));
    ws.send(JSON.stringify({ type: 'loc2_status', payload: { active: _loc.cansat.active } }));

    ws.on('message', async (messageData) => {
        try {
            const message = JSON.parse(messageData);
            switch (message.type) {
                case 'inject_telemetry': {
                    if (message.payload.data) {
                        logDecodedTelemetryCSV(message.payload.data, message.payload.source, message.payload.data.was22Field !== false);
                    }
                    broadcast({
                        type: 'telemetry',
                        source: message.payload.source,
                        data: message.payload.data
                    });
                    break;
                }
                case 'get_ports': {
                    const currentPorts = await getPortsList();
                    ws.send(JSON.stringify({ type: 'portlist', payload: currentPorts }));
                    break;
                }
                case 'connect_port': {
                    const { deviceType, path: portPath, baudRate } = message.payload;
                    delete manuallyDisconnected[portPath];
                    logToClient(`Opening ${deviceType.toUpperCase()} on ${portPath} @ ${baudRate} baud...`, 'info');
                    openSerialPort(deviceType, portPath, baudRate);
                    break;
                }
                case 'toggle_loc1': {
                    const { active } = message.payload;
                    if (active) {
                        startLOC1();
                    } else {
                        stopLOC1();
                    }
                    break;
                }
                case 'toggle_loc2': {
                    const { active } = message.payload;
                    if (active) {
                        startLOC2();
                    } else {
                        stopLOC2();
                    }
                    break;
                }
                case 'disconnect_port': {
                    const { deviceType } = message.payload;
                    if (activePorts[deviceType]) {
                        const portPath = activePorts[deviceType].path;
                        manuallyDisconnected[portPath] = true;
                        activePorts[deviceType].close((err) => {
                            if (err) {
                                logToClient(`Error disconnecting ${deviceType}: ${err.message}`, 'error');
                            } else {
                                activePorts[deviceType] = null;
                            }
                        });
                    }
                    break;
                }
            }
        } catch (e) {
            console.error('[WS] Error processing message:', e);
        }
    });

    ws.on('close', () => {
        console.log('[WS] Client disconnected');
    });
});

function startServer(port) {
    server.listen(port);
}

server.on('listening', () => {
    const address = server.address();
    const finalPort = address.port;
    console.log(`\n🚀 GCS TELEMETRY SERVER RUNNING`);
    console.log(`🔗 http://localhost:${finalPort}`);
});

server.on('error', (err) => {
    if (err.code === 'EADDRINUSE') {
        console.warn(`[SERVER] Port ${currentPort} is busy. Trying next port...`);
        currentPort++;
        startServer(currentPort);
    } else {
        console.error('[SERVER] Server error:', err);
    }
});

startServer(currentPort);

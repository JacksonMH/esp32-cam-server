const http = require('http');
const fs = require('fs');
const crypto = require('crypto');
const WebSocket = require('ws');

const PORT = process.env.PORT || 8080;
const CAM_TOKEN = process.env.CAM_TOKEN;
const VIEW_TOKEN = process.env.VIEW_TOKEN;

// How often to check that every connection is still alive. A phone that loses
// signal never says goodbye, so without this it would count as a viewer (and
// keep the camera on) long after it was gone.
const HEARTBEAT_MS = 15000;

// If a viewer's connection is this far behind, skip frames for them instead of
// queueing them up. Keeps slow viewers live and stops memory from growing.
const MAX_BACKLOG_BYTES = 200 * 1024;

if (!CAM_TOKEN || !VIEW_TOKEN) {
  console.error('Missing CAM_TOKEN or VIEW_TOKEN environment variable');
  process.exit(1);
}

// Compare two strings without leaking timing information
function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && crypto.timingSafeEqual(ab, bb);
}

// Decide who is connecting based on the key in the address
function getRole(req) {
  const url = new URL(req.url, 'http://localhost');
  const key = url.searchParams.get('key');
  if (safeEqual(key, CAM_TOKEN)) return 'cam';
  if (safeEqual(key, VIEW_TOKEN)) return 'viewer';
  return null;
}

// 1. A normal web server that hands out the viewer page
const server = http.createServer((req, res) => {
  fs.readFile(__dirname + '/index.html', (err, data) => {
    if (err) {
      res.writeHead(500);
      res.end('Could not load index.html');
      return;
    }
    // no-cache: phones pick up a new version of the page right away
    res.writeHead(200, { 'Content-Type': 'text/html', 'Cache-Control': 'no-cache' });
    res.end(data);
  });
});

// 2. A WebSocket server that rejects anyone without a valid key
const wss = new WebSocket.Server({
  server,
  verifyClient: (info) => getRole(info.req) !== null,
});

// All open connections with the given role ('cam' or 'viewer')
function openClients(role) {
  return [...wss.clients].filter(
    (client) => client.role === role && client.readyState === WebSocket.OPEN
  );
}

// Tell the camera and every viewer page how many people are watching.
// The camera gets "viewers:N" and uses it to decide when to sleep.
// The pages get JSON and use it for the counter and the status text.
function broadcastStatus() {
  const cams = openClients('cam');
  const viewers = openClients('viewer');

  cams.forEach((cam) => cam.send('viewers:' + viewers.length));

  const status = JSON.stringify({ viewers: viewers.length, camera: cams.length > 0 });
  viewers.forEach((viewer) => viewer.send(status));
}

wss.on('connection', (ws, req) => {
  ws.role = getRole(req);
  ws.isAlive = true;
  console.log('Connected:', ws.role, '| viewers:', openClients('viewer').length);
  broadcastStatus();

  ws.on('pong', () => { ws.isAlive = true; });
  ws.on('error', (err) => console.log('Socket error:', ws.role, err.message));

  ws.on('message', (data, isBinary) => {
    // Only the camera is allowed to send frames
    if (ws.role !== 'cam' || !isBinary) return;
    openClients('viewer').forEach((viewer) => {
      if (viewer.bufferedAmount > MAX_BACKLOG_BYTES) return;
      viewer.send(data, { binary: true });
    });
  });

  ws.on('close', () => {
    console.log('Disconnected:', ws.role, '| viewers:', openClients('viewer').length);
    broadcastStatus();
  });
});

// Drop anyone who did not answer the previous ping ('close' then fires above)
setInterval(() => {
  wss.clients.forEach((ws) => {
    if (!ws.isAlive) {
      ws.terminate();
      return;
    }
    ws.isAlive = false;
    ws.ping();
  });
}, HEARTBEAT_MS);

server.listen(PORT, '0.0.0.0', () => {
  console.log('Server running on port ' + PORT);
});

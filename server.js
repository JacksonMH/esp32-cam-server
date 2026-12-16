const http = require('http');
const fs = require('fs');
const crypto = require('crypto');
const WebSocket = require('ws');

const PORT = process.env.PORT || 8080;
const CAM_TOKEN = process.env.CAM_TOKEN;
const VIEW_TOKEN = process.env.VIEW_TOKEN;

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
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end(data);
  });
});

// 2. A WebSocket server that rejects anyone without a valid key
const wss = new WebSocket.Server({
  server,
  verifyClient: (info) => getRole(info.req) !== null,
});

wss.on('connection', (ws, req) => {
  ws.role = getRole(req);
  console.log('Connected:', ws.role);

  ws.on('message', (data, isBinary) => {
    // Only the camera is allowed to send frames
    if (ws.role !== 'cam') return;
    wss.clients.forEach((client) => {
      if (client.role === 'viewer' && client.readyState === WebSocket.OPEN) {
        client.send(data, { binary: isBinary });
      }
    });
  });

  ws.on('close', () => console.log('Disconnected:', ws.role));
});

server.listen(PORT, '0.0.0.0', () => {
  console.log('Server running on port ' + PORT);
});

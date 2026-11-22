const http = require('http');
const fs = require('fs');
const WebSocket = require('ws');

const PORT = process.env.PORT || 8080;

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

// 2. A WebSocket server attached to it
const wss = new WebSocket.Server({ server });

wss.on('connection', (ws, req) => {
  console.log('Client connected:', req.socket.remoteAddress);

  ws.on('message', (data, isBinary) => {
    // Rebroadcast every frame to everyone else (the browsers)
    wss.clients.forEach((client) => {
      if (client !== ws && client.readyState === WebSocket.OPEN) {
        client.send(data, { binary: isBinary });
      }
    });
  });

  ws.on('close', () => console.log('Client disconnected'));
});

server.listen(PORT, '0.0.0.0', () => {
  console.log('Server running on port ' + PORT);
});
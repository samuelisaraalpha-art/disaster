// server.js (CommonJS, simple and stable)

require('dotenv').config();
const express = require('express');
const cors = require('cors');
const { createServer } = require('http');
const WebSocket = require('ws');

// Optional MongoDB (disable for first run by leaving MONGO_URL empty)
const mongoose = require('mongoose');

const PORT = process.env.PORT || 3000;
const HOST = '0.0.0.0'; // works locally, on ngrok, and on Render

// ---- App & HTTP server ----
const app = express();
app.use(cors());
app.use(express.json());

const httpServer = createServer(app);

// ---- WebSocket server ----
const wss = new WebSocket.Server({ server: httpServer });

function broadcast(dataObj) {
  const payload = JSON.stringify(dataObj);
  wss.clients.forEach((client) => {
    if (client.readyState === WebSocket.OPEN) client.send(payload);
  });
}

// ---- In-memory store (use this first; switch to Mongo later) ----
let nextId = 2;
let casualties = [
  {
    id: 1,
    name: 'John Doe',
    latitude: 21.17,
    longitude: 81.433,
    priority: 'high',
    communicationDeviceDelivered: false,
    medicalKitDelivered: false,
    assisted: false
  }
];

// ---- Mongo (optional) ----
let Casualty = null;
if (process.env.MONGO_URL) {
  mongoose
    .connect(process.env.MONGO_URL, { useNewUrlParser: true, useUnifiedTopology: true })
    .then(() => console.log('MongoDB connected'))
    .catch((err) => console.error('MongoDB connection error:', err));

  const casualtySchema = new mongoose.Schema({
    id: Number,
    name: String,
    latitude: Number,
    longitude: Number,
    priority: String,
    disasterType: String,
    vitals: Object,
    injuryType: String,
    communicationDeviceDelivered: Boolean,
    medicalKitDelivered: Boolean,
    assisted: Boolean
  });

  Casualty = mongoose.model('Casualty', casualtySchema);
}

// ---- Auth (simple API key for write routes) ----
const ADMIN_API_KEY = process.env.ADMIN_API_KEY || '';
function verifyApiKey(req, res, next) {
  if (!ADMIN_API_KEY) return next(); // no key set => skip protection
  const apiKey = req.header('x-api-key');
  if (!apiKey || apiKey !== ADMIN_API_KEY) return res.status(401).json({ error: 'Unauthorized' });
  next();
}

// ---- REST routes (choose in-memory or Mongo based on availability) ----
app.get('/health', (_req, res) => res.json({ ok: true }));

app.get('/casualties', async (req, res) => {
  try {
    const disasterType = req.query.disasterType;
    if (Casualty) {
      const query = disasterType ? { disasterType } : {};
      const all = await Casualty.find(query).exec();
      return res.json(all);
    }
    const filtered = disasterType ? casualties.filter(c => c.disasterType === disasterType) : casualties;
    res.json(filtered);
  } catch (err) {
    console.error('GET /casualties failed:', err.message);
    res.status(500).json({ error: 'Failed to fetch casualties' });
  }
});

app.post('/casualties', verifyApiKey, async (req, res) => {
  try {
    if (Casualty) {
      const doc = new Casualty({
        id: Date.now(),
        name: req.body.name || 'Unnamed Casualty',
        priority: req.body.priority || 'low',
        disasterType: req.body.disasterType || 'general',
        communicationDeviceDelivered: !!req.body.communicationDeviceDelivered,
        medicalKitDelivered: !!req.body.medicalKitDelivered,
        assisted: !!req.body.assisted,
        latitude: req.body.latitude,
        longitude: req.body.longitude,
        vitals: req.body.vitals,
        injuryType: req.body.injuryType
      });
      await doc.save();
      const all = await Casualty.find().exec();
      broadcast(all);
      return res.status(201).json(doc);
    }

    const casualty = {
      id: nextId++,
      name: req.body.name || 'Unnamed Casualty',
      priority: req.body.priority || 'low',
      disasterType: req.body.disasterType || 'general',
      communicationDeviceDelivered: !!req.body.communicationDeviceDelivered,
      medicalKitDelivered: !!req.body.medicalKitDelivered,
      assisted: !!req.body.assisted,
      latitude: req.body.latitude,
      longitude: req.body.longitude,
      vitals: req.body.vitals,
      injuryType: req.body.injuryType
    };
    casualties.push(casualty);
    broadcast(casualties);
    res.status(201).json(casualty);
  } catch (err) {
    console.error('POST /casualties failed:', err.message);
    res.status(500).json({ error: 'Failed to save casualty' });
  }
});

app.patch('/casualties/:id', verifyApiKey, async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (Casualty) {
      const updated = await Casualty.findOneAndUpdate({ id }, req.body, { new: true });
      if (!updated) return res.status(404).json({ error: 'Casualty not found' });
      const all = await Casualty.find().exec();
      broadcast(all);
      return res.json(updated);
    }

    const idx = casualties.findIndex(c => c.id === id);
    if (idx === -1) return res.status(404).json({ error: 'Casualty not found' });
    casualties[idx] = { ...casualties[idx], ...req.body };
    broadcast(casualties);
    res.json(casualties[idx]);
  } catch (err) {
    console.error('PATCH /casualties failed:', err.message);
    res.status(500).json({ error: 'Failed to update casualty' });
  }
});

app.delete('/casualties/:id', verifyApiKey, async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (Casualty) {
      const deleted = await Casualty.findOneAndDelete({ id });
      if (!deleted) return res.status(404).json({ error: 'Casualty not found' });
      const all = await Casualty.find().exec();
      broadcast(all);
      return res.json({ message: 'Casualty deleted' });
    }

    const before = casualties.length;
    casualties = casualties.filter(c => c.id !== id);
    if (casualties.length === before) return res.status(404).json({ error: 'Casualty not found' });
    broadcast(casualties);
    res.json({ message: 'Casualty deleted' });
  } catch (err) {
    console.error('DELETE /casualties failed:', err.message);
    res.status(500).json({ error: 'Failed to delete casualty' });
  }
});

// ---- WebSocket hooks ----
wss.on('connection', (ws) => {
  console.log('WS client connected');
  // Send initial snapshot
  if (Casualty) {
    Casualty.find().exec().then((all) => ws.send(JSON.stringify(all))).catch(() => ws.send(JSON.stringify([])));
  } else {
    ws.send(JSON.stringify(casualties));
  }
  ws.on('close', () => console.log('WS client disconnected'));
});

// ---- Start server ----
httpServer.listen(PORT, HOST, () => {
  console.log(`REST+WS running on http://${HOST}:${PORT}`);
});

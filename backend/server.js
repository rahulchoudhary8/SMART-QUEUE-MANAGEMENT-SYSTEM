require('dotenv').config();
const express = require('express');
const http = require('http');
const cors = require('cors');
const mongoose = require('mongoose');
const bodyParser = require('body-parser');
const { Server } = require('socket.io');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const Redis = require('ioredis');
const twilio = require('twilio');

const IS_PROD = Boolean(process.env.VERCEL) || process.env.NODE_ENV === 'production';
const DB_NAME = 'hqs_db';
const MONGO_URI = process.env.MONGO_URI || process.env.MONGODB_URI || (IS_PROD ? '' : `mongodb://127.0.0.1:27017/${DB_NAME}`);
const JWT_SECRET = process.env.JWT_SECRET || (IS_PROD ? '' : 'devsecret');
const REDIS_URL = process.env.REDIS_URL || (IS_PROD ? '' : 'redis://127.0.0.1:6379');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' } });

app.use(cors());
app.use(bodyParser.json({ limit: '1mb' }));

// Twilio (optional — only active when valid env vars set)
let twilioClient = null;
if (process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN) {
  try {
    twilioClient = twilio(process.env.TWILIO_ACCOUNT_SID, process.env.TWILIO_AUTH_TOKEN);
  } catch (e) {
    console.warn('Twilio disabled (invalid config):', e.message);
  }
}

// ─── MongoDB Connection (cached for serverless reuse) ────────────────────────

const mongoCache = globalThis.__hqsMongo || (globalThis.__hqsMongo = { promise: null });

function connectMongo() {
  if (!MONGO_URI) {
    return Promise.reject(new Error('MONGO_URI environment variable is not configured'));
  }
  if (mongoose.connection.readyState === 1) {
    return Promise.resolve(mongoose);
  }
  if (!mongoCache.promise) {
    mongoCache.promise = mongoose.connect(MONGO_URI, {
      dbName: DB_NAME,
      bufferCommands: false,
      serverSelectionTimeoutMS: 8000,
      connectTimeoutMS: 8000,
      maxPoolSize: 10
    })
      .then(conn => {
        console.log(`MongoDB connected (db=${conn.connection.name})`);
        return conn;
      })
      .catch(err => {
        mongoCache.promise = null;
        console.error('MongoDB connection error:', err.message);
        throw err;
      });
  }
  return mongoCache.promise;
}

if (!process.env.VERCEL) {
  connectMongo().catch(() => {});
}

// ─── Redis / Memurai (optional, graceful fallback to MongoDB counters) ───────

let redis = null;
let redisEnabled = Boolean(REDIS_URL);
if (REDIS_URL) {
  try {
    redis = new Redis(REDIS_URL, {
      enableOfflineQueue: false,
      maxRetriesPerRequest: 1,
      connectTimeout: 2000,
      retryStrategy(times) {
        if (times > 3) {
          redisEnabled = false;
          return null;
        }
        return Math.min(times * 500, 2000);
      }
    });
    let redisWarned = false;
    redis.on('ready', () => {
      redisEnabled = true;
      console.log('Redis connected');
    });
    redis.on('error', e => {
      redisEnabled = false;
      if (!redisWarned) {
        console.warn('Redis unavailable, falling back to Mongo counters:', e.message);
        redisWarned = true;
      }
    });
  } catch (e) {
    console.warn('Redis unavailable, fallback to Mongo counters');
    redis = null;
    redisEnabled = false;
  }
}

function isRedisReady() {
  return Boolean(redis && redisEnabled && redis.status === 'ready');
}

// ─── Health Check (never exposes secrets or stack traces) ────────────────────

app.get('/api/health', async (req, res) => {
  try {
    await connectMongo();
    return res.json({
      ok: true,
      db: mongoose.connection.readyState === 1 ? 'connected' : 'disconnected',
      dbName: mongoose.connection.name,
      redis: isRedisReady() ? 'connected' : 'fallback'
    });
  } catch (err) {
    return res.status(503).json({
      ok: false,
      db: 'error',
      redis: isRedisReady() ? 'connected' : 'fallback',
      error: IS_PROD ? 'Database unavailable' : err.message
    });
  }
});

// Ensure MongoDB connection before all API routes
app.use('/api', async (req, res, next) => {
  try {
    await connectMongo();
    return next();
  } catch {
    return res.status(503).json({ error: 'Database unavailable' });
  }
});

// ─── Schemas ─────────────────────────────────────────────────────────────────

const HospitalSchema = new mongoose.Schema({
  name:      { type: String, required: true },
  address:   String,
  phone:     String,
  createdAt: { type: Date, default: Date.now }
});
const Hospital = mongoose.models.Hospital || mongoose.model('Hospital', HospitalSchema);

const DepartmentSchema = new mongoose.Schema({
  hospitalId:        { type: mongoose.Schema.Types.ObjectId, ref: 'Hospital', required: true },
  name:              { type: String, required: true },
  code:              { type: String, required: true },
  counters:          [{ label: String }],
  avgServiceSeconds: { type: Number, default: 300 },
  isActive:          { type: Boolean, default: true },
  createdAt:         { type: Date, default: Date.now }
});
const Department = mongoose.models.Department || mongoose.model('Department', DepartmentSchema);

const StaffSchema = new mongoose.Schema({
  hospitalId:   { type: mongoose.Schema.Types.ObjectId, ref: 'Hospital' },
  username:     { type: String, unique: true },
  passwordHash: String,
  role:         { type: String, enum: ['admin', 'reception', 'doctor'], default: 'reception' },
  name:         String,
  deptId:       { type: mongoose.Schema.Types.ObjectId, ref: 'Department' },
  counterLabel: String,
  createdAt:    { type: Date, default: Date.now }
});
const Staff = mongoose.models.Staff || mongoose.model('Staff', StaffSchema);

const TokenSchema = new mongoose.Schema({
  hospitalId:      { type: mongoose.Schema.Types.ObjectId, ref: 'Hospital' },
  deptId:          { type: mongoose.Schema.Types.ObjectId, ref: 'Department' },
  deptCode:        String,
  tokenNumber:     Number,
  patientName:     String,
  phone:           String,
  status:          { type: String, default: 'waiting', enum: ['waiting', 'active', 'done', 'skipped'] },
  priority:        { type: String, default: 'normal', enum: ['normal', 'elderly', 'emergency'] },
  source:          { type: String, default: 'app' },
  assignedCounter: String,
  calledBy:        { type: mongoose.Schema.Types.ObjectId, ref: 'Staff' },
  createdAt:       { type: Date, default: Date.now },
  calledAt:        Date,
  servedAt:        Date,
  serviceSeconds:  Number
});
const Token = mongoose.models.Token || mongoose.model('Token', TokenSchema);

// ─── Helpers ─────────────────────────────────────────────────────────────────

const VALID_PRIORITIES = new Set(['normal', 'elderly', 'emergency']);
const VALID_ROLES = new Set(['admin', 'reception', 'doctor']);
const PRIORITY_ORDER = { emergency: 0, elderly: 1, normal: 2 };
const STATUS_ORDER = { active: 0, waiting: 1, done: 2, skipped: 3 };

function isValidId(id) {
  return typeof id === 'string' && mongoose.Types.ObjectId.isValid(id);
}

function normalizeOptionalId(id) {
  if (!id) return undefined;
  return isValidId(String(id)) ? String(id) : null;
}

function generateJWT(staff) {
  if (!JWT_SECRET) {
    throw new Error('JWT_SECRET environment variable is not configured');
  }
  return jwt.sign(
    {
      id: staff._id,
      username: staff.username,
      role: staff.role,
      name: staff.name,
      hospitalId: staff.hospitalId?.toString(),
      deptId: staff.deptId?.toString(),
      counterLabel: staff.counterLabel
    },
    JWT_SECRET,
    { expiresIn: '8h' }
  );
}

function authMiddleware(req, res, next) {
  if (!JWT_SECRET) {
    return res.status(500).json({ error: 'Authentication service misconfigured' });
  }
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'no token' });
  }
  try {
    req.staff = jwt.verify(header.split(' ')[1], JWT_SECRET);
    return next();
  } catch {
    return res.status(401).json({ error: 'invalid token' });
  }
}

function adminOnly(req, res, next) {
  if (req.staff?.role !== 'admin') {
    return res.status(403).json({ error: 'admin only' });
  }
  return next();
}

async function getNextTokenNumber(deptId) {
  if (isRedisReady()) {
    try {
      return await redis.incr(`dept:${deptId}:counter`);
    } catch (e) {
      console.warn('Redis incr failed, using Mongo fallback:', e.message);
    }
  }
  const last = await Token.findOne({ deptId }).sort({ tokenNumber: -1 }).select('tokenNumber').lean();
  return (last?.tokenNumber || 0) + 1;
}

function estimateWait(dept, position) {
  const avg = dept?.avgServiceSeconds || 300;
  return avg * position;
}

async function updateAvgService(deptId, serviceSeconds) {
  if (!serviceSeconds || serviceSeconds <= 0) return;
  const dept = await Department.findById(deptId);
  if (!dept) return;
  dept.avgServiceSeconds = Math.round(0.8 * (dept.avgServiceSeconds || 300) + 0.2 * serviceSeconds);
  await dept.save();
}

async function sendSMS(phone, message) {
  if (!twilioClient || !process.env.TWILIO_FROM) {
    console.log('[SMS skipped - Twilio not configured]');
    return;
  }
  try {
    await twilioClient.messages.create({
      body: message,
      from: process.env.TWILIO_FROM,
      to: phone.startsWith('+') ? phone : `+91${phone}`
    });
  } catch (e) {
    console.warn('SMS send failed:', e.message);
  }
}

// Wrap async Express handlers so errors never crash the process
const asyncHandler = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// ─── Auth Routes ─────────────────────────────────────────────────────────────

app.post('/api/staff/login', asyncHandler(async (req, res) => {
  const { username, password } = req.body || {};
  if (typeof username !== 'string' || typeof password !== 'string' || !username.trim() || !password) {
    return res.status(400).json({ error: 'username and password required' });
  }
  const staff = await Staff.findOne({ username: username.trim() });
  if (!staff || !staff.passwordHash) {
    return res.status(401).json({ error: 'invalid credentials' });
  }
  const ok = await bcrypt.compare(password, staff.passwordHash);
  if (!ok) return res.status(401).json({ error: 'invalid credentials' });
  if (!JWT_SECRET) {
    return res.status(500).json({ error: 'Authentication service misconfigured' });
  }
  return res.json({
    token: generateJWT(staff),
    staff: {
      username: staff.username,
      name: staff.name,
      role: staff.role,
      deptId: staff.deptId,
      counterLabel: staff.counterLabel
    }
  });
}));

// ─── Admin: Hospital Management ──────────────────────────────────────────────

app.get('/api/admin/hospitals', authMiddleware, adminOnly, asyncHandler(async (req, res) => {
  const hospitals = await Hospital.find().sort({ createdAt: -1 });
  return res.json(hospitals);
}));

app.post('/api/admin/hospitals', authMiddleware, adminOnly, asyncHandler(async (req, res) => {
  const { name, address, phone } = req.body || {};
  if (!name || typeof name !== 'string' || !name.trim()) {
    return res.status(400).json({ error: 'name required' });
  }
  const h = await Hospital.create({ name: name.trim(), address, phone });
  return res.json(h);
}));

app.put('/api/admin/hospitals/:hId', authMiddleware, adminOnly, asyncHandler(async (req, res) => {
  if (!isValidId(req.params.hId)) return res.status(400).json({ error: 'invalid hospitalId' });
  const { name, address, phone } = req.body || {};
  const updates = {};
  if (name !== undefined) updates.name = name;
  if (address !== undefined) updates.address = address;
  if (phone !== undefined) updates.phone = phone;
  const h = await Hospital.findByIdAndUpdate(req.params.hId, updates, { new: true });
  if (!h) return res.status(404).json({ error: 'hospital not found' });
  return res.json(h);
}));

// ─── Admin: Department Management ────────────────────────────────────────────

app.get('/api/admin/hospitals/:hId/departments', authMiddleware, adminOnly, asyncHandler(async (req, res) => {
  if (!isValidId(req.params.hId)) return res.status(400).json({ error: 'invalid hospitalId' });
  const depts = await Department.find({ hospitalId: req.params.hId });
  return res.json(depts);
}));

app.post('/api/admin/hospitals/:hId/departments', authMiddleware, adminOnly, asyncHandler(async (req, res) => {
  if (!isValidId(req.params.hId)) return res.status(400).json({ error: 'invalid hospitalId' });
  const { name, code, counters, avgServiceSeconds } = req.body || {};
  if (!name || !code) return res.status(400).json({ error: 'name and code required' });
  const hospital = await Hospital.findById(req.params.hId);
  if (!hospital) return res.status(404).json({ error: 'hospital not found' });
  const dept = await Department.create({
    hospitalId: req.params.hId,
    name: String(name).trim(),
    code: String(code).trim().toLowerCase(),
    counters: Array.isArray(counters) && counters.length ? counters : [{ label: 'Counter 1' }],
    ...(Number(avgServiceSeconds) > 0 ? { avgServiceSeconds: Number(avgServiceSeconds) } : {})
  });
  return res.json(dept);
}));

app.put('/api/admin/departments/:dId', authMiddleware, adminOnly, asyncHandler(async (req, res) => {
  if (!isValidId(req.params.dId)) return res.status(400).json({ error: 'invalid deptId' });
  const { name, code, counters, avgServiceSeconds, isActive } = req.body || {};
  const updates = {};
  if (name !== undefined) updates.name = String(name).trim();
  if (code !== undefined) updates.code = String(code).trim().toLowerCase();
  if (counters !== undefined) updates.counters = counters;
  if (avgServiceSeconds !== undefined && Number(avgServiceSeconds) > 0) updates.avgServiceSeconds = Number(avgServiceSeconds);
  if (isActive !== undefined) updates.isActive = Boolean(isActive);
  const dept = await Department.findByIdAndUpdate(req.params.dId, updates, { new: true });
  if (!dept) return res.status(404).json({ error: 'dept not found' });
  return res.json(dept);
}));

app.delete('/api/admin/departments/:dId', authMiddleware, adminOnly, asyncHandler(async (req, res) => {
  if (!isValidId(req.params.dId)) return res.status(400).json({ error: 'invalid deptId' });
  const dept = await Department.findByIdAndUpdate(req.params.dId, { isActive: false }, { new: true });
  if (!dept) return res.status(404).json({ error: 'dept not found' });
  return res.json({ success: true });
}));

// ─── Admin: Staff Management ──────────────────────────────────────────────────

app.get('/api/admin/staff', authMiddleware, adminOnly, asyncHandler(async (req, res) => {
  const staff = await Staff.find().select('-passwordHash').populate('deptId', 'name');
  return res.json(staff);
}));

app.post('/api/admin/staff', authMiddleware, adminOnly, asyncHandler(async (req, res) => {
  const { username, password, name, role, hospitalId, deptId, counterLabel } = req.body || {};
  if (!username || !password) return res.status(400).json({ error: 'missing fields' });
  const safeRole = role && VALID_ROLES.has(role) ? role : 'reception';
  const safeHospitalId = normalizeOptionalId(hospitalId);
  const safeDeptId = normalizeOptionalId(deptId);
  if (safeHospitalId === null) return res.status(400).json({ error: 'invalid hospitalId' });
  if (safeDeptId === null) return res.status(400).json({ error: 'invalid deptId' });
  if (await Staff.findOne({ username: String(username).trim() })) {
    return res.status(400).json({ error: 'username taken' });
  }
  const passwordHash = await bcrypt.hash(String(password), 10);
  const s = await Staff.create({
    username: String(username).trim(),
    passwordHash,
    name: name ? String(name).trim() : '',
    role: safeRole,
    hospitalId: safeHospitalId,
    deptId: safeDeptId,
    counterLabel: counterLabel ? String(counterLabel).trim() : ''
  });
  return res.json({ success: true, id: s._id });
}));

app.put('/api/admin/staff/:sId', authMiddleware, adminOnly, asyncHandler(async (req, res) => {
  if (!isValidId(req.params.sId)) return res.status(400).json({ error: 'invalid staffId' });
  const { password, name, role, hospitalId, deptId, counterLabel } = req.body || {};
  const updates = {};
  if (name !== undefined) updates.name = String(name).trim();
  if (role !== undefined) {
    if (!VALID_ROLES.has(role)) return res.status(400).json({ error: 'invalid role' });
    updates.role = role;
  }
  if (hospitalId !== undefined) {
    const safeH = normalizeOptionalId(hospitalId);
    if (safeH === null) return res.status(400).json({ error: 'invalid hospitalId' });
    updates.hospitalId = safeH;
  }
  if (deptId !== undefined) {
    const safeD = normalizeOptionalId(deptId);
    if (safeD === null) return res.status(400).json({ error: 'invalid deptId' });
    updates.deptId = safeD;
  }
  if (counterLabel !== undefined) updates.counterLabel = String(counterLabel).trim();
  if (password) updates.passwordHash = await bcrypt.hash(String(password), 10);
  const s = await Staff.findByIdAndUpdate(req.params.sId, updates, { new: true }).select('-passwordHash');
  if (!s) return res.status(404).json({ error: 'staff not found' });
  return res.json(s);
}));

app.delete('/api/admin/staff/:sId', authMiddleware, adminOnly, asyncHandler(async (req, res) => {
  if (!isValidId(req.params.sId)) return res.status(400).json({ error: 'invalid staffId' });
  const deleted = await Staff.findByIdAndDelete(req.params.sId);
  if (!deleted) return res.status(404).json({ error: 'staff not found' });
  return res.json({ success: true });
}));

// ─── Admin: Analytics ────────────────────────────────────────────────────────

app.get('/api/admin/analytics', authMiddleware, adminOnly, asyncHandler(async (req, res) => {
  const { hId, deptId, from, to } = req.query;
  const match = {};
  if (hId) {
    if (!isValidId(hId)) return res.status(400).json({ error: 'invalid hId' });
    match.hospitalId = new mongoose.Types.ObjectId(hId);
  }
  if (deptId) {
    if (!isValidId(deptId)) return res.status(400).json({ error: 'invalid deptId' });
    match.deptId = new mongoose.Types.ObjectId(deptId);
  }
  if (from || to) {
    match.createdAt = {};
    if (from) {
      const d = new Date(from);
      if (Number.isNaN(d.getTime())) return res.status(400).json({ error: 'invalid from date' });
      match.createdAt.$gte = d;
    }
    if (to) {
      const d = new Date(to);
      if (Number.isNaN(d.getTime())) return res.status(400).json({ error: 'invalid to date' });
      match.createdAt.$lte = d;
    }
  }

  const [totals, byStatus, byPriority, byHour] = await Promise.all([
    Token.countDocuments(match),
    Token.aggregate([{ $match: match }, { $group: { _id: '$status', count: { $sum: 1 } } }]),
    Token.aggregate([{ $match: match }, { $group: { _id: '$priority', count: { $sum: 1 } } }]),
    Token.aggregate([
      { $match: match },
      { $group: { _id: { $hour: '$createdAt' }, count: { $sum: 1 } } },
      { $sort: { _id: 1 } }
    ])
  ]);

  return res.json({ totals, byStatus, byPriority, byHour });
}));

// ─── Admin: Reset Department Queue ───────────────────────────────────────────

app.post('/api/admin/dept/:dId/reset', authMiddleware, adminOnly, asyncHandler(async (req, res) => {
  const { dId } = req.params;
  if (!isValidId(dId)) return res.status(400).json({ error: 'invalid deptId' });
  const result = await Token.deleteMany({ deptId: dId });
  if (isRedisReady()) {
    try { await redis.set(`dept:${dId}:counter`, 0); } catch (e) { console.warn('Redis reset warn:', e.message); }
  }
  await Department.findByIdAndUpdate(dId, { avgServiceSeconds: 300 });
  io.to(`dept_${dId}`).emit('queue-updated');
  return res.json({ success: true, deletedTokens: result.deletedCount });
}));

app.post('/api/admin/hospital/:hId/reset-all', authMiddleware, adminOnly, asyncHandler(async (req, res) => {
  const { hId } = req.params;
  if (!isValidId(hId)) return res.status(400).json({ error: 'invalid hospitalId' });
  const depts = await Department.find({ hospitalId: hId });
  const result = await Token.deleteMany({ hospitalId: hId });
  for (const d of depts) {
    if (isRedisReady()) {
      try { await redis.set(`dept:${d._id}:counter`, 0); } catch (e) { console.warn('Redis reset warn:', e.message); }
    }
    io.to(`dept_${d._id}`).emit('queue-updated');
  }
  await Department.updateMany({ hospitalId: hId }, { avgServiceSeconds: 300 });
  return res.json({ success: true, deletedTokens: result.deletedCount, deptsReset: depts.length });
}));

// ─── Public: List hospitals & departments ─────────────────────────────────────

app.get('/api/public/hospitals', asyncHandler(async (req, res) => {
  const hospitals = await Hospital.find().sort({ name: 1 });
  return res.json(hospitals);
}));

app.get('/api/public/hospitals/:hId/departments', asyncHandler(async (req, res) => {
  if (!isValidId(req.params.hId)) return res.status(400).json({ error: 'invalid hospitalId' });
  const depts = await Department.find({ hospitalId: req.params.hId, isActive: true })
    .select('name code counters avgServiceSeconds');
  return res.json(depts);
}));

// ─── Patient: Book Token ──────────────────────────────────────────────────────

app.post('/api/hospital/:hId/dept/:dId/token', asyncHandler(async (req, res) => {
  if (!isValidId(req.params.hId)) return res.status(400).json({ error: 'invalid hospitalId' });
  if (!isValidId(req.params.dId)) return res.status(400).json({ error: 'invalid deptId' });

  const { patientName, phone, priority, source } = req.body || {};
  const cleanName = typeof patientName === 'string' ? patientName.trim() : '';
  const cleanPhone = typeof phone === 'string' ? phone.trim() : '';
  const safePriority = priority && VALID_PRIORITIES.has(priority) ? priority : 'normal';

  if (!cleanName) {
    return res.status(400).json({ error: 'Patient name is required' });
  }
  if (!cleanPhone || !/^\d{10}$/.test(cleanPhone)) {
    return res.status(400).json({ error: 'Phone number must be exactly 10 digits' });
  }

  const dept = await Department.findOne({ _id: req.params.dId, hospitalId: req.params.hId, isActive: true });
  if (!dept) return res.status(404).json({ error: 'dept not found' });

  const tokenNumber = await getNextTokenNumber(dept._id);
  const ahead = await Token.countDocuments({ deptId: dept._id, status: 'waiting' });
  const etaSeconds = estimateWait(dept, ahead + 1);
  const etaMin = Math.ceil(etaSeconds / 60);

  await Token.create({
    hospitalId: req.params.hId,
    deptId: dept._id,
    deptCode: dept.code,
    tokenNumber,
    patientName: cleanName,
    phone: cleanPhone,
    priority: safePriority,
    source: source || 'app'
  });

  io.to(`dept_${dept._id}`).emit('queue-updated');

  const msg = `HQS: Your token for ${dept.name} is *${tokenNumber}*. Approx wait: ${etaMin} min. Show this at reception.`;
  sendSMS(cleanPhone, msg);

  return res.json({ success: true, tokenNumber, etaMinutes: etaMin, deptId: dept._id });
}));

// ─── Patient: Token Status Check ──────────────────────────────────────────────

app.get('/api/token/status', asyncHandler(async (req, res) => {
  const { tokenNumber, deptId } = req.query;
  if (!tokenNumber || !deptId) return res.status(400).json({ error: 'tokenNumber and deptId required' });
  if (!isValidId(deptId)) return res.status(400).json({ error: 'invalid deptId' });

  const parsedNum = Number.parseInt(tokenNumber, 10);
  if (!Number.isInteger(parsedNum) || parsedNum <= 0) {
    return res.status(400).json({ error: 'invalid tokenNumber' });
  }

  const token = await Token.findOne({ tokenNumber: parsedNum, deptId });
  if (!token) return res.status(404).json({ error: 'token not found' });

  const dept = await Department.findById(deptId);
  if (!dept) return res.status(404).json({ error: 'dept not found' });

  const ahead = await Token.countDocuments({ deptId, tokenNumber: { $lt: token.tokenNumber }, status: 'waiting' });
  const etaSeconds = token.status === 'waiting' ? estimateWait(dept, ahead + 1) : 0;

  return res.json({
    tokenNumber: token.tokenNumber,
    patientName: token.patientName,
    status: token.status,
    priority: token.priority,
    positionAhead: ahead,
    etaMinutes: Math.ceil(etaSeconds / 60),
    assignedCounter: token.assignedCounter,
    deptName: dept.name
  });
}));

// ─── Staff: Queue ─────────────────────────────────────────────────────────────

app.get('/api/dept/:dId/queue', authMiddleware, asyncHandler(async (req, res) => {
  if (!isValidId(req.params.dId)) return res.status(400).json({ error: 'invalid deptId' });
  const tokens = await Token.find({ deptId: req.params.dId }).limit(500).lean();

  tokens.sort((a, b) => {
    const so = (STATUS_ORDER[a.status] ?? 9) - (STATUS_ORDER[b.status] ?? 9);
    if (so !== 0) return so;
    if (a.status === 'waiting' && b.status === 'waiting') {
      const po = (PRIORITY_ORDER[a.priority] ?? 9) - (PRIORITY_ORDER[b.priority] ?? 9);
      if (po !== 0) return po;
    }
    return a.tokenNumber - b.tokenNumber;
  });

  return res.json(tokens);
}));

app.get('/api/dept/:dId/summary', authMiddleware, asyncHandler(async (req, res) => {
  const deptId = req.params.dId;
  if (!isValidId(deptId)) return res.status(400).json({ error: 'invalid deptId' });
  const dept = await Department.findById(deptId);
  if (!dept) return res.status(404).json({ error: 'dept not found' });

  const [waiting, active, done, skipped] = await Promise.all([
    Token.countDocuments({ deptId, status: 'waiting' }),
    Token.countDocuments({ deptId, status: 'active' }),
    Token.countDocuments({ deptId, status: 'done' }),
    Token.countDocuments({ deptId, status: 'skipped' })
  ]);
  const etaMinutes = waiting > 0 ? Math.ceil(estimateWait(dept, 1) / 60) : 0;
  return res.json({ waiting, active, done, skipped, etaMinutes, avgServiceSeconds: dept.avgServiceSeconds });
}));

// ─── Staff: Call Next ─────────────────────────────────────────────────────────

app.post('/api/dept/:dId/staff/call', authMiddleware, asyncHandler(async (req, res) => {
  const deptId = req.params.dId;
  if (!isValidId(deptId)) return res.status(400).json({ error: 'invalid deptId' });
  const { counterLabel } = req.body || {};

  // Complete current active token for this counter (if any)
  const prev = await Token.findOne({ deptId, status: 'active', assignedCounter: counterLabel || { $exists: true } });
  if (prev) {
    const serviceSeconds = prev.calledAt ? Math.round((Date.now() - prev.calledAt) / 1000) : null;
    prev.status = 'done';
    prev.servedAt = new Date();
    prev.serviceSeconds = serviceSeconds;
    await prev.save();
    if (serviceSeconds) await updateAvgService(deptId, serviceSeconds);
  }

  // Priority order: emergency -> elderly -> normal -> tokenNumber
  const waiting = await Token.find({ deptId, status: 'waiting' }).sort({ tokenNumber: 1 });
  if (!waiting.length) return res.json({ success: false, message: 'no waiting tokens' });

  waiting.sort((a, b) => (PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority]) || a.tokenNumber - b.tokenNumber);
  const next = waiting[0];

  next.status = 'active';
  next.calledAt = new Date();
  next.assignedCounter = counterLabel || req.staff.counterLabel || 'Counter 1';
  next.calledBy = req.staff.id;
  await next.save();

  io.to(`dept_${deptId}`).emit('call-token', { tokenNumber: next.tokenNumber, counter: next.assignedCounter });
  io.to(`dept_${deptId}`).emit('queue-updated');

  if (next.phone) {
    sendSMS(next.phone, `HQS: Token ${next.tokenNumber} — please proceed to ${next.assignedCounter}.`);
  }

  return res.json({ success: true, token: next.tokenNumber, counter: next.assignedCounter });
}));

// ─── Staff: Mark Done / Skip ──────────────────────────────────────────────────

app.post('/api/dept/:dId/staff/mark', authMiddleware, asyncHandler(async (req, res) => {
  const { dId } = req.params;
  if (!isValidId(dId)) return res.status(400).json({ error: 'invalid deptId' });
  const { tokenNumber, action } = req.body || {};
  const parsedNum = Number(tokenNumber);
  if (!Number.isInteger(parsedNum) || parsedNum <= 0) {
    return res.status(400).json({ error: 'invalid tokenNumber' });
  }
  if (action !== 'done' && action !== 'skipped') {
    return res.status(400).json({ error: 'action must be done or skipped' });
  }

  const t = await Token.findOne({ deptId: dId, tokenNumber: parsedNum });
  if (!t) return res.status(404).json({ error: 'not found' });

  if (action === 'done') {
    const serviceSeconds = t.calledAt ? Math.round((Date.now() - t.calledAt) / 1000) : null;
    t.status = 'done';
    t.servedAt = new Date();
    t.serviceSeconds = serviceSeconds;
    if (serviceSeconds) await updateAvgService(dId, serviceSeconds);
  } else {
    t.status = 'skipped';
  }
  await t.save();
  io.to(`dept_${dId}`).emit('queue-updated');
  return res.json({ success: true });
}));

// ─── Display Board: Public queue (no auth) ────────────────────────────────────

app.get('/api/public/dept/:dId/display', asyncHandler(async (req, res) => {
  if (!isValidId(req.params.dId)) return res.status(400).json({ error: 'invalid deptId' });
  const dept = await Department.findById(req.params.dId)
    .select('name code counters avgServiceSeconds hospitalId');
  if (!dept) return res.status(404).json({ error: 'dept not found' });

  const [hospital, liveTokens, recentTokens, waitingCount, activeCount, doneCount, skippedCount] = await Promise.all([
    dept.hospitalId ? Hospital.findById(dept.hospitalId).select('name').lean() : null,
    Token.find({ deptId: req.params.dId, status: { $in: ['active', 'waiting'] } })
      .select('tokenNumber status priority assignedCounter calledAt')
      .lean(),
    Token.find({ deptId: req.params.dId, status: 'done' })
      .select('tokenNumber priority assignedCounter servedAt calledAt')
      .sort({ servedAt: -1, calledAt: -1, tokenNumber: -1 })
      .limit(6)
      .lean(),
    Token.countDocuments({ deptId: req.params.dId, status: 'waiting' }),
    Token.countDocuments({ deptId: req.params.dId, status: 'active' }),
    Token.countDocuments({ deptId: req.params.dId, status: 'done' }),
    Token.countDocuments({ deptId: req.params.dId, status: 'skipped' })
  ]);

  const active = liveTokens
    .filter(t => t.status === 'active')
    .sort((a, b) => new Date(b.calledAt || 0) - new Date(a.calledAt || 0));

  const waiting = liveTokens
    .filter(t => t.status === 'waiting')
    .sort((a, b) => (PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority]) || a.tokenNumber - b.tokenNumber);

  const tokens = active.concat(waiting).slice(0, 20);
  const avgServiceSeconds = dept.avgServiceSeconds || 300;
  const nextEtaMinutes = waitingCount > 0 ? Math.ceil(estimateWait(dept, 1) / 60) : 0;

  return res.json({
    dept,
    hospital,
    tokens,
    active,
    waiting: waiting.slice(0, 12),
    recent: recentTokens,
    stats: {
      waitingCount,
      activeCount,
      doneCount,
      skippedCount,
      avgServiceSeconds,
      nextEtaMinutes
    }
  });
}));

// ─── 404 & Error Handlers ────────────────────────────────────────────────────

app.use('/api', (req, res) => {
  res.status(404).json({ error: 'Route not found' });
});

app.use((err, req, res, _next) => {
  if (err && err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Invalid JSON payload' });
  }
  if (err && err.code === 11000) {
    return res.status(409).json({ error: 'Duplicate record' });
  }
  if (err && err.name === 'CastError') {
    return res.status(400).json({ error: 'Invalid identifier' });
  }
  console.error('API error:', err?.message || err);
  return res.status(500).json({ error: 'server error' });
});

// ─── Socket.io ───────────────────────────────────────────────────────────────

io.on('connection', (socket) => {
  socket.on('join-dept', (deptId) => {
    if (isValidId(deptId)) socket.join(`dept_${deptId}`);
  });
  socket.on('disconnect', () => {});
});

const PORT = process.env.PORT || 5000;
if (require.main === module) {
  server.listen(PORT, () => console.log(`HQS server running on :${PORT}`));
}

module.exports = server;

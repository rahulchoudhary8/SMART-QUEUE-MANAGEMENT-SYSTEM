/**
 * HQS Daily Reset Script
 * Clears all tokens and resets counters to 0 for every department.
 *
 * Run manually:   node daily-reset.js
 * Run via cron:   0 0 * * * /usr/bin/node /path/to/backend/daily-reset.js >> /var/log/hqs-reset.log 2>&1
 * (Above cron runs at midnight every day)
 */

require('dotenv').config();
const mongoose = require('mongoose');
const Redis    = require('ioredis');

const IS_PROD = Boolean(process.env.VERCEL) || process.env.NODE_ENV === 'production';
const DB_NAME = 'hqs_db';
const MONGO     = process.env.MONGO_URI || process.env.MONGODB_URI || (IS_PROD ? '' : `mongodb://127.0.0.1:27017/${DB_NAME}`);
const REDIS_URL = process.env.REDIS_URL || (IS_PROD ? '' : 'redis://127.0.0.1:6379');

const DepartmentSchema = new mongoose.Schema({ avgServiceSeconds: Number });
const TokenSchema      = new mongoose.Schema({});
const Department = mongoose.model('Department', DepartmentSchema);
const Token      = mongoose.model('Token',      TokenSchema);

async function run() {
  console.log(`\n[${new Date().toISOString()}] Starting daily reset...`);

  if (!MONGO) throw new Error('MONGO_URI environment variable is not configured');
  await mongoose.connect(MONGO, { dbName: DB_NAME });
  console.log(`MongoDB connected (${mongoose.connection.name}).`);

  // Delete all tokens
  const del = await Token.deleteMany({});
  console.log(`Deleted ${del.deletedCount} tokens from MongoDB.`);

  // Reset avg service time
  await Department.updateMany({}, { avgServiceSeconds: 300 });
  console.log('Reset avgServiceSeconds to 300 for all departments.');

  // Reset Redis counters (optional)
  if (REDIS_URL) {
    let redis;
    try {
      redis = new Redis(REDIS_URL, { enableOfflineQueue: false, maxRetriesPerRequest: 1, connectTimeout: 2000, retryStrategy: () => null });
      redis.on('error', () => {});
      await new Promise((resolve, reject) => {
        if (redis.status === 'ready') return resolve();
        redis.once('ready', resolve);
        redis.once('error', reject);
      });
      const keys = await redis.keys('dept:*:counter');
      if (keys.length) {
        await redis.del(...keys);
        console.log(`Cleared ${keys.length} Redis counter(s): ${keys.join(', ')}`);
      } else {
        console.log('No Redis counters found (will start from 1 on next booking).');
      }
      redis.disconnect();
    } catch (e) {
      if (redis) redis.disconnect();
      console.warn('Redis not available:', e.message, '(MongoDB fallback will handle counters)');
    }
  }

  console.log(`[${new Date().toISOString()}] Reset complete. All queues start from token 1.\n`);
  process.exit(0);
}

run().catch(err => { console.error('Reset failed:', err); process.exit(1); });

import mongoose from 'mongoose';

/**
 * Normalize MONGODB_URI from dashboard/.env pastes.
 * Wrapping quotes or stray whitespace make mongoose throw MongoParseError
 * immediately ("Invalid scheme...") and every DB route 500s.
 */
export function normalizeMongoUri(raw: string | undefined | null): string | undefined {
  if (raw == null) return undefined;
  let uri = raw.trim();
  if (uri.length >= 2) {
    const first = uri[0];
    const last = uri[uri.length - 1];
    if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
      uri = uri.slice(1, -1).trim();
    }
  }
  return uri.length ? uri : undefined;
}

function getMongoUri(): string {
  const uri = normalizeMongoUri(process.env.MONGODB_URI);
  if (uri) {
    if (!uri.startsWith('mongodb://') && !uri.startsWith('mongodb+srv://')) {
      throw new Error(
        'MONGODB_URI must start with mongodb:// or mongodb+srv:// (check for quotes or spaces)'
      );
    }
    return uri;
  }
  if (process.env.VERCEL === '1') {
    throw new Error('MONGODB_URI must be set in production');
  }
  return 'mongodb://127.0.0.1:27017/moviedirector';
}

type MongooseCache = {
  conn: typeof mongoose | null;
  promise: Promise<typeof mongoose> | null;
};

const globalWithMongoose = global as typeof globalThis & { mongoose?: MongooseCache };

if (!globalWithMongoose.mongoose) {
  globalWithMongoose.mongoose = { conn: null, promise: null };
}

const cached = globalWithMongoose.mongoose;

async function dbConnect() {
  if (cached.conn && mongoose.connection.readyState === 1) {
    return cached.conn;
  }

  if (!cached.promise) {
    const uri = getMongoUri();
    cached.promise = mongoose
      .connect(uri, {
        bufferCommands: false,
        // Serverless-friendly cap: each warm lambda keeps at most 10 pooled sockets.
        maxPoolSize: 10,
        // Node 18+ prefers IPv6; Atlas + Vercel often needs IPv4.
        family: 4,
        serverSelectionTimeoutMS: 8000,
        connectTimeoutMS: 8000,
      })
      .then((m) => m)
      .catch((err) => {
        // Do not cache a rejected promise — the next request should retry.
        cached.promise = null;
        cached.conn = null;
        throw err;
      });
  }

  cached.conn = await cached.promise;
  return cached.conn;
}

export default dbConnect;

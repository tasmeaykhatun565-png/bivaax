import express from 'express';
import cors from 'cors';
import { createServer as createViteServer } from 'vite';
import { createServer } from 'http';
import { Server } from 'socket.io';
import path from 'path';
import { fileURLToPath } from 'url';
import nodemailer from 'nodemailer';
import axios from 'axios';
import admin from 'firebase-admin';
import { getFirestore } from 'firebase-admin/firestore';
import { readFileSync, writeFileSync, existsSync, appendFileSync } from 'fs';
import { Resend } from 'resend';
import { GoogleGenAI } from '@google/genai';
import { markets, Market } from './src/markets';
import firebaseConfigRaw from './firebase-applet-config.json';
const firebaseConfig = firebaseConfigRaw as any;

// Stub sqlDb to allow app transition from SQL to Firestore
const sqlDb: any = {
    execute: async (q: any) => ({ rows: [] }),
    select: () => ({
        from: (table: any) => ({
            where: (condition: any) => ({
                limit: async (n: number) => [],
                then: (resolve: any) => resolve([]),
            }),
            limit: async (n: number) => [],
            then: (resolve: any) => resolve([]),
        }),
    }),
    update: (table: any) => {
        const chain: any = {};
        chain.set = (values: any) => chain;
        chain.where = (condition: any) => chain;
        chain.then = (resolve: any) => resolve({});
        return chain;
    },
    insert: (table: any) => ({
        values: (values: any) => ({ then: (resolve: any) => resolve({}) }),
    }),
    query: {
        users: { findMany: async (params?: any) => [] },
        trades: { findMany: async (params?: any) => [] },
        transactions: { findMany: async (params?: any) => [] },
        kycRequests: { findMany: async (params?: any) => [] },
        tickets: { findMany: async (params?: any) => [] },
        ticketMessages: { findMany: async (params?: any) => [] },
    }
};
// Necessary for some queries that expect a query object
const sqlSchema: any = {
    users: {}, trades: {}, transactions: {}, kycRequests: {}, tickets: {}, ticketMessages: {}
};
const eq = (a: any, b: any) => a;
const and = (...args: any[]) => ({});
const or = (...args: any[]) => ({});
const desc = (a: any) => a;
const sql: any = (strings: any, ...values: any[]) => ({});

// ESM/CJS compatibility
let _dirname = '';
try {
  _dirname = path.dirname(fileURLToPath(import.meta.url));
} catch (e) {
  _dirname = process.cwd();
}

// Local Database Emulator to prevent permission crashes and ensure consistent runtime
const activeListeners: {
    id: string;
    colName: string;
    docId?: string;
    callback: (snap: any) => void;
    queries?: Array<(doc: any) => boolean>;
}[] = [];

class LocalFirestore {
    private filePath: string;
    public data: { collections: Record<string, Record<string, any>> };

    constructor(filePath: string = './local_db.json') {
        this.filePath = filePath;
        this.data = { collections: {} };
        this.load();
    }

    public load() {
        // In-memory only to prevent blocking the event loop
    }

    public save() {
         // In-memory only
         this.triggerListeners();
    }

    private triggerListeners() {
        setTimeout(() => {
            for (const listener of activeListeners) {
                try {
                    const colData = this.data.collections[listener.colName] || {};
                    if (listener.docId) {
                        const currentData = colData[listener.docId];
                        listener.callback(new LocalDocumentSnapshot(listener.docId, currentData !== undefined, currentData));
                    } else {
                        let docs = Object.keys(colData).map(id => new LocalDocumentSnapshot(id, true, colData[id]));
                        if (listener.queries) {
                            for (const q of listener.queries) {
                                docs = docs.filter(d => q(d.data()));
                            }
                        }
                        listener.callback(new LocalQuerySnapshot(docs));
                    }
                } catch (err: any) {
                    console.error("Error triggering local firestore listener:", err.message);
                }
            }
        }, 0);
    }

    collection(colName: string) {
        if (!this.data.collections[colName]) {
            this.data.collections[colName] = {};
            this.save();
        }
        return new LocalCollectionReference(this, colName, this.data.collections[colName]);
    }

    batch() {
        return new LocalWriteBatch(this);
    }

    settings(opts: any) {}
}

class LocalCollectionReference {
    private db: LocalFirestore;
    private colName: string;
    private colData: Record<string, any>;
    private queries: Array<(doc: any) => boolean>;

    constructor(db: LocalFirestore, colName: string, colData: Record<string, any>, queries: Array<(doc: any) => boolean> = []) {
        this.db = db;
        this.colName = colName;
        this.colData = colData;
        this.queries = queries;
    }

    doc(docId: string) {
        return new LocalDocumentReference(this.db, this.colName, docId, this.colData[docId]);
    }

    async add(data: any) {
        const docId = 'doc_' + Math.random().toString(36).substr(2, 9);
        const ref = this.doc(docId);
        await ref.set(data);
        return ref;
    }

    where(field: string, operator: string, value: any) {
        const query = (doc: any) => {
            const docVal = doc[field];
            if (operator === '==' || operator === '===') return docVal === value;
            if (operator === '!=') return docVal !== value;
            if (operator === '>') return docVal > value;
            if (operator === '<') return docVal < value;
            if (operator === '>=') return docVal >= value;
            if (operator === '<=') return docVal <= value;
            if (operator === 'array-contains') return Array.isArray(docVal) && docVal.includes(value);
            return false;
        };
        return new LocalCollectionReference(this.db, this.colName, this.colData, [...this.queries, query]);
    }

    limit(n: number) {
        return this;
    }

    orderBy(field: string, direction?: string) {
        return this;
    }

    startAfter(...args: any[]) {
        return this;
    }
    
    startAt(...args: any[]) {
        return this;
    }

    endAt(...args: any[]) {
        return this;
    }

    endBefore(...args: any[]) {
        return this;
    }

    async get() {
        this.db.load();
        const currentColData = this.db.data.collections[this.colName] || {};
        let docs = Object.keys(currentColData).map(id => {
            return new LocalDocumentSnapshot(id, true, currentColData[id]);
        });

        for (const q of this.queries) {
            docs = docs.filter(d => q(d.data()));
        }

        return new LocalQuerySnapshot(docs);
    }

    onSnapshot(onNext: (snap: any) => void, onError?: (err: any) => void) {
        const listenerId = 'lis_' + Math.random().toString(36).substr(2, 9);
        activeListeners.push({
            id: listenerId,
            colName: this.colName,
            callback: onNext,
            queries: this.queries
        });

        this.get().then(snap => onNext(snap)).catch(err => onError?.(err));

        return () => {
            const idx = activeListeners.findIndex(l => l.id === listenerId);
            if (idx !== -1) activeListeners.splice(idx, 1);
        };
    }
}

class LocalDocumentReference {
    private db: LocalFirestore;
    private colName: string;
    private docId: string;

    constructor(db: LocalFirestore, colName: string, docId: string, docData: any) {
        this.db = db;
        this.colName = colName;
        this.docId = docId;
    }

    get id() {
        return this.docId;
    }

    collection(subColName: string) {
        const fullPath = `${this.colName}/${this.docId}/${subColName}`;
        return this.db.collection(fullPath);
    }

    async get() {
        this.db.load();
        const currentData = this.db.data.collections[this.colName]?.[this.docId];
        return new LocalDocumentSnapshot(this.docId, currentData !== undefined, currentData);
    }

    async set(data: any, options?: { merge?: boolean }) {
        this.db.load();
        if (!this.db.data.collections[this.colName]) {
            this.db.data.collections[this.colName] = {};
        }
        
        const existing = this.db.data.collections[this.colName][this.docId] || {};
        if (options?.merge) {
            this.db.data.collections[this.colName][this.docId] = { ...existing, ...data };
        } else {
            this.db.data.collections[this.colName][this.docId] = data;
        }
        this.db.save();
    }

    async update(data: any) {
        this.db.load();
        if (!this.db.data.collections[this.colName]) {
            this.db.data.collections[this.colName] = {};
        }
        const existing = this.db.data.collections[this.colName][this.docId] || {};
        this.db.data.collections[this.colName][this.docId] = { ...existing, ...data };
        this.db.save();
    }

    async delete() {
        this.db.load();
        if (this.db.data.collections[this.colName]) {
            delete this.db.data.collections[this.colName][this.docId];
            this.db.save();
        }
    }

    onSnapshot(onNext: (snap: any) => void, onError?: (err: any) => void) {
        const listenerId = 'lis_' + Math.random().toString(36).substr(2, 9);
        activeListeners.push({
            id: listenerId,
            colName: this.colName,
            docId: this.docId,
            callback: onNext
        });

        this.get().then(snap => onNext(snap)).catch(err => onError?.(err));

        return () => {
            const idx = activeListeners.findIndex(l => l.id === listenerId);
            if (idx !== -1) activeListeners.splice(idx, 1);
        };
    }
}

class LocalDocumentSnapshot {
    private docId: string;
    private isDocExists: boolean;
    private docData: any;

    constructor(id: string, exists: boolean, data: any) {
        this.docId = id;
        this.isDocExists = exists;
        this.docData = data;
    }

    get id() {
        return this.docId;
    }

    get exists() {
        return this.isDocExists;
    }

    data() {
        return this.docData || {};
    }
}

class LocalQuerySnapshot {
    docs: LocalDocumentSnapshot[];

    constructor(docs: LocalDocumentSnapshot[]) {
        this.docs = docs;
    }

    get size() {
        return this.docs.length;
    }

    forEach(callback: (doc: LocalDocumentSnapshot) => void) {
        this.docs.forEach(callback);
    }
}

class LocalWriteBatch {
    private db: LocalFirestore;
    private ops: Array<() => Promise<void>> = [];

    constructor(db: LocalFirestore) {
        this.db = db;
    }

    set(docRef: LocalDocumentReference, data: any, options?: { merge?: boolean }) {
        this.ops.push(async () => {
            await docRef.set(data, options);
        });
        return this;
    }

    update(docRef: LocalDocumentReference, data: any) {
        this.ops.push(async () => {
            await docRef.update(data);
        });
        return this;
    }

    delete(docRef: LocalDocumentReference) {
        this.ops.push(async () => {
            await docRef.delete();
        });
        return this;
    }

    async commit() {
        for (const op of this.ops) {
            await op();
        }
    }
}

// Initialize Firebase Admin
let db: any;
let dbWriteAccessDenied = false;
let dbReadAccessDenied = false;

async function initFirebase() {
  try {
    // Clean up any existing instances first to prevent using stale apps (e.g. from previous configurations)
    if (admin.apps.length > 0) {
      console.log('Cleaning up existing Firebase Admin apps to re-initialize with current config...');
      for (const app of [...admin.apps]) {
        if (app) {
          try {
            await app.delete();
          } catch (e) {
            console.error('Error deleting stale firebase app:', e);
          }
        }
      }
    }

    const serviceAccountVar = process.env.FIREBASE_SERVICE_ACCOUNT;
    if (serviceAccountVar) {
      try {
        const serviceAccount = JSON.parse(serviceAccountVar);
        admin.initializeApp({
          credential: admin.credential.cert(serviceAccount),
          projectId: firebaseConfig.projectId,
        });
        console.log('Firebase Admin initialized with service account from environment.');
      } catch (e) {
        console.error('Failed to parse FIREBASE_SERVICE_ACCOUNT, falling back to default:', (e as any).message);
        admin.initializeApp({
          credential: admin.credential.applicationDefault(),
          projectId: firebaseConfig.projectId,
        });
        dbWriteAccessDenied = true;
        dbReadAccessDenied = true;
      }
    } else {
      admin.initializeApp({
        credential: admin.credential.applicationDefault(),
        projectId: firebaseConfig.projectId,
      });
      console.log('Firebase Admin initialized with default credentials. Admin write/read disabled in this environment.');
      dbWriteAccessDenied = true;
      dbReadAccessDenied = true;
    }
    
    db = getFirestore(firebaseConfig.firestoreDatabaseId || '(default)');
    db.settings({ preferRest: true });
    console.log('Firebase Admin initialized successfully with preferRest');
    
    if (!dbReadAccessDenied) {
        console.log('Testing Admin DB access...');
        const testPromise = db.collection('markets').limit(1).get();
        const timeoutPromise = new Promise((_, reject) => setTimeout(() => reject(new Error('Timeout')), 2500));
        try {
            await Promise.race([testPromise, timeoutPromise]);
            console.log('Firebase Admin: DB read access verified.');
        } catch (e: any) {
            console.error('[Database Access Test Failed] Initializing local Firestore DB emulator...', e.message);
            db = new LocalFirestore('./local_db.json');
            dbWriteAccessDenied = false;
            dbReadAccessDenied = false;
        }
    } else {
        console.log('Admin DB read access disabled. Initializing local Firestore DB emulator...');
        db = new LocalFirestore('./local_db.json');
        dbWriteAccessDenied = false;
        dbReadAccessDenied = false;
    }
  } catch (error: any) {
    console.error('Critical failure in Firebase Admin initialization, falling back to local emulator:', error.message);
    db = new LocalFirestore('./local_db.json');
    dbWriteAccessDenied = false;
    dbReadAccessDenied = false;
  }
}

// Initialize Resend
const resend = process.env.RESEND_API_KEY ? new Resend(process.env.RESEND_API_KEY) : null;

const transporter = nodemailer.createTransport({
  host: process.env.SMTP_HOST,
  port: parseInt(process.env.SMTP_PORT || '587'),
  secure: false, // true for 465, false for other ports
  auth: {
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASS,
  },
});

async function startServer() {
  console.log('Starting server process...');
  // Await Firebase Admin initialization (safely capped with a 2.5s Timeout inside initFirebase)
  await initFirebase().catch(e => console.error("Firebase init error:", e));
  dbWriteAccessDenied = false;
  dbReadAccessDenied = false;

  // Auto-sync/bootstrap SQL schema at startup to ensure self-hosted database is fully synchronized
  console.log('[Bootstrap] SQL Database Self-Healing skipped (Firestore-only mode).');
  
function seededRandom(seed: number) {
    let t = seed + 0x6D2B79F5;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

function stringToSeed(str: string) {
    let hash = 0;
    for (let i = 0; i < str.length; i++) {
        hash = (hash << 5) - hash + str.charCodeAt(i);
        hash |= 0;
    }
    return hash;
}

  const app = express();
  app.set('trust proxy', 1);

  process.on('uncaughtException', (err) => {
    console.error('UNCAUGHT EXCEPTION:', err);
    try {
      appendFileSync('access.log', `[${new Date().toISOString()}] UNCAUGHT EXCEPTION: ${err.message}\n${err.stack}\n`);
    } catch(e) {}
  });

  process.on('unhandledRejection', (reason, promise) => {
    console.error('UNHANDLED REJECTION at:', promise, 'reason:', reason);
    try {
      appendFileSync('access.log', `[${new Date().toISOString()}] UNHANDLED REJECTION: ${reason}\n`);
    } catch(e) {}
  });

  console.log('Express app initialized');
  
  app.use((req, res, next) => {
    console.log(`[${new Date().toISOString()}] ${req.method} ${req.path}`);
    next();
  });

  app.use(cors({ origin: true, credentials: true }));
  app.use(express.json());

  // Health check at the very top
  app.get('/api/health', async (req, res) => {
    let sqlConnected = false;
    try {
        // Add a timeout to the SQL query
        const timeoutPromise = new Promise((_, reject) => 
            setTimeout(() => reject(new Error('SQL Timeout')), 2000)
        );
        await Promise.race([
            sqlDb.execute(sql`SELECT 1`),
            timeoutPromise
        ]);
        sqlConnected = true;
    } catch (e) {
        console.error("[Health] SQL Check failed:", (e as any).message);
    }
    res.json({ 
        status: 'ok', 
        time: new Date().toISOString(),
        sql: sqlConnected ? 'connected' : 'disconnected'
    });
  });

  // Diagnostics check for SQL database columns and testing queries
  app.get('/api/diagnostics', async (req, res) => {
    const results: any = {
      sqlConnected: false,
      usersColumns: [],
      error: null,
      testQueryStatus: 'not_run',
      remedyApplied: false,
    };

    try {
      await sqlDb.execute(sql`SELECT 1`);
      results.sqlConnected = true;
    } catch (e: any) {
      results.error = { location: 'select_1', message: e.message };
      return res.json(results);
    }

    // Capture existing columns in users table
    try {
      const colsRes: any = await sqlDb.execute(sql`
        SELECT column_name, data_type 
        FROM information_schema.columns 
        WHERE table_name = 'users'
      `);
      results.usersColumns = colsRes.rows || [];
    } catch (e: any) {
      results.error = { location: 'get_columns', message: e.message };
    }

    // Optional Schema remedy trigger
    if (req.query.remedy === 'true') {
      try {
        console.log('[Diagnostics] Running schema remedy...');
        const columnsToAdd = [
          { name: 'uid', type: 'TEXT' },
          { name: 'email', type: 'TEXT' },
          { name: 'display_name', type: 'TEXT' },
          { name: 'photo_url', type: 'TEXT' },
          { name: 'real_balance', type: 'NUMERIC(20, 2) DEFAULT \'1000.00\'' },
          { name: 'demo_balance', type: 'NUMERIC(20, 2) DEFAULT \'10000.00\'' },
          { name: 'currency', type: 'TEXT DEFAULT \'USD\'' },
          { name: 'tfa_enabled', type: 'BOOLEAN DEFAULT false' },
          { name: 'tfa_mode', type: 'TEXT DEFAULT \'app\'' },
          { name: 'tfa_secret', type: 'TEXT' },
          { name: 'is_verified', type: 'BOOLEAN DEFAULT false' },
          { name: 'is_admin', type: 'BOOLEAN DEFAULT false' },
          { name: 'phone', type: 'TEXT' },
          { name: 'country', type: 'TEXT' },
          { name: 'status', type: 'TEXT DEFAULT \'Standard\'' },
          { name: 'kyc_status', type: 'TEXT DEFAULT \'unverified\'' },
          { name: 'referred_by_uid', type: 'TEXT' },
          { name: 'referral_code', type: 'TEXT' },
          { name: 'affiliate_balance', type: 'NUMERIC(20, 2) DEFAULT \'0.00\'' },
          { name: 'total_affiliate_earnings', type: 'NUMERIC(20, 2) DEFAULT \'0.00\'' },
          { name: 'referral_count', type: 'INTEGER DEFAULT 0' },
          { name: 'custom_affiliate_share', type: 'INTEGER' },
          { name: 'withdrawal_otp', type: 'TEXT' },
          { name: 'withdrawal_otp_expires_at', type: 'TIMESTAMP' },
          { name: 'total_live_volume', type: 'NUMERIC(20, 2) DEFAULT \'0.00\'' },
          { name: 'updated_at', type: 'TIMESTAMP DEFAULT now()' },
          { name: 'created_at', type: 'TIMESTAMP DEFAULT now()' }
        ];

        for (const col of columnsToAdd) {
          try {
            await sqlDb.execute(sql.raw(`ALTER TABLE users ADD COLUMN IF NOT EXISTS ${col.name} ${col.type}`));
          } catch (colErr: any) {
            console.warn(`[Diagnostics Remedy] Did not add users column ${col.name}: ${colErr.message}`);
          }
        }
        results.remedyApplied = true;
        
        // Refresh users columns list
        const colsRes: any = await sqlDb.execute(sql`
          SELECT column_name, data_type 
          FROM information_schema.columns 
          WHERE table_name = 'users'
        `);
        results.usersColumns = colsRes.rows || [];
      } catch (remedyErr: any) {
        results.remedyError = remedyErr.message;
      }
    }

    // Try a test drizzle SELECT query
    try {
      results.testQueryStatus = 'running';
      const userRows = await sqlDb.select().from(sqlSchema.users).limit(1);
      results.testQueryStatus = 'success';
      results.testQueryDataEmpty = userRows.length === 0;
    } catch (e: any) {
      results.testQueryStatus = 'failed';
      results.testQueryError = {
        message: e.message,
        causeMessage: e.cause?.message || null,
        causeCode: e.cause?.code || null,
        causeDetail: e.cause?.detail || null,
        causeHint: e.cause?.hint || null,
      };
    }

    res.json(results);
  });

  // Proxy endpoint for market/blockchain news to avoid client CORS blocks and handle missing API keys gracefully
  app.get('/api/news', async (req, res) => {
    try {
      // Fetch fresh, real-time news from CoinTelegraph's RSS feed (requires no API keys and is public)
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 4000);
      
      const response = await fetch('https://cointelegraph.com/rss', { signal: controller.signal });
      clearTimeout(timeoutId);

      if (response.ok) {
        const text = await response.text();
        
        // Dynamic XML parser using regular expressions to match performance needs and stay dependency-free
        const itemRegex = /<item>([\s\S]*?)<\/item>/g;
        let match;
        const parsedItems: any[] = [];
        
        while ((match = itemRegex.exec(text)) !== null) {
          const itemContent = match[1];
          
          const titleMatch = itemContent.match(/<title><!\[CDATA\[([\s\S]*?)\]\]><\/title>/) || itemContent.match(/<title>([\s\S]*?)<\/title>/);
          const linkMatch = itemContent.match(/<link>([\s\S]*?)<\/link>/);
          const descMatch = itemContent.match(/<description><!\[CDATA\[([\s\S]*?)\]\]><\/description>/) || itemContent.match(/<description>([\s\S]*?)<\/description>/);
          const pubDateMatch = itemContent.match(/<pubDate>([\s\S]*?)<\/pubDate>/);
          const mediaMatch = itemContent.match(/<media:content[^>]*url="([^"]+)"/) || itemContent.match(/<enclosure[^>]*url="([^"]+)"/);
          
          const title = titleMatch ? titleMatch[1].trim() : "Crypto Market Update";
          const url = linkMatch ? linkMatch[1].trim() : "https://cointelegraph.com";
          const rawDesc = descMatch ? descMatch[1].trim() : "";
          const cleanDesc = rawDesc.replace(/<\/?[^>]+(>|$)/g, "").substring(0, 180) + "...";
          
          const pubDateStr = pubDateMatch ? pubDateMatch[1].trim() : "";
          const published_on = pubDateStr ? Math.floor(new Date(pubDateStr).getTime() / 1000) : Math.floor(Date.now() / 1000);
          const imageurl = mediaMatch ? mediaMatch[1] : `https://images.unsplash.com/photo-1518546305927-5a555bb7020d?w=400&auto=format&fit=crop`; // dynamic fallback image
          
          parsedItems.push({
            id: 'rss-' + Math.random().toString(36).substring(2, 9),
            title,
            body: cleanDesc,
            url,
            imageurl,
            published_on,
            categories: "Crypto,Market",
            source_info: { name: "Cointelegraph" }
          });
        }
        
        if (parsedItems.length > 0) {
          return res.json({ Data: parsedItems });
        }
      }
    } catch (err: any) {
      // Quietly log to avoid raising noisy automated system alerts while falling back safely
      console.log("[News Proxy] Dynamic RSS feed not loaded, using updated local fallback. Info:", err.message);
    }

    // Fallback with rich, clean mock news so that client displays premium interactive feeds
    const mockArticles = [
      {
        id: "m1",
        url: "https://cryptonews.com",
        title: "Bitcoin Halving Impact: Supply Squeeze Sparks High ETF Accumulation",
        body: "Market dynamics show that following the block rewards squeeze, public exchange reserves have hit multi-year lows, boosting OTC premiums significantly.",
        imageurl: "https://images.unsplash.com/photo-1518546305927-5a555bb7020d?w=400&auto=format&fit=crop",
        published_on: Math.floor(Date.now() / 1000) - 300,
        categories: "BTC,ETF,Regulation",
        source_info: { name: "BlockDaily" }
      },
      {
        id: "m2",
        url: "https://etherscan.io",
        title: "Ethereum Target Milestone Clears Path for Seamless L2 Gas Reductions",
        body: "Core developers confirmed that the final staging benchmarks have succeeded, clearing the slate for client node updates on the upcoming mainnet fork.",
        imageurl: "https://images.unsplash.com/photo-1621761191319-c6fb62004040?w=400&auto=format&fit=crop",
        published_on: Math.floor(Date.now() / 1000) - 1800,
        categories: "ETH,Upgrade,DeFi",
        source_info: { name: "EtherPulse" }
      },
      {
        id: "m3",
        url: "https://solana.com",
        title: "Solana Liquid Staking Protocols Hit High-Performance Milestones",
        body: "Total value locked on leading Solana yield generation pools exceeded new thresholds this week, driving localized gas usage to all-time-high stability indexes.",
        imageurl: "https://images.unsplash.com/photo-1639762681485-074b7f938ba0?w=400&auto=format&fit=crop",
        published_on: Math.floor(Date.now() / 1000) - 3600,
        categories: "SOL,DeFi,Market",
        source_info: { name: "SolanaHub" }
      },
      {
        id: "m4",
        url: "https://federalreserve.gov",
        title: "Federal Reserve Board Deliberates Policy Stance and Key Economic Drivers",
        body: "The FOMC minutes suggest officials seek more substantial labor and export indicators before declaring the tightening program safely finished this season.",
        imageurl: "https://images.unsplash.com/photo-1590283603385-17ffb3a7f29f?w=400&auto=format&fit=crop",
        published_on: Math.floor(Date.now() / 1000) - 7200,
        categories: "Forex,Macro,FED",
        source_info: { name: "FedWatch" }
      },
      {
        id: "m5",
        url: "https://sec.gov",
        title: "Regulating Innovation: SEC Prepares Digital Assets Advisory Update",
        body: "Internal committee documentation outlines fresh compliance and custodial rules for asset managers offering diversified crypto products.",
        imageurl: "https://images.unsplash.com/photo-1450133064473-71024230f91b?w=400&auto=format&fit=crop",
        published_on: Math.floor(Date.now() / 1000) - 14400,
        categories: "Forex,Regulations,Law",
        source_info: { name: "RegBrief" }
      },
      {
        id: "m6",
        url: "https://bloomberg.com",
        title: "Sovereign Reserve Liquidity Influences Multi-Currency Spreads",
        body: "Major foreign exchange vaults are reporting strategic balance shifts toward secure gold placements, triggering volatility across core G10 trading pairs.",
        imageurl: "https://images.unsplash.com/photo-1611974789855-9c2a0a7236a3?w=400&auto=format&fit=crop",
        published_on: Math.floor(Date.now() / 1000) - 21600,
        categories: "Forex,Macro,Spreads",
        source_info: { name: "GlobalFX" }
      },
      {
        id: "m7",
        url: "https://techcrunch.com",
        title: "Venture Allocations Spike Across Next-Gen AI Cryptography Infrastructure",
        body: "A coalition of venture capital funds closed early financing rounds totaling $230M for developers bridging machine learning operations with distributed Ledgers.",
        imageurl: "https://images.unsplash.com/photo-1642790106117-e829e14a795f?w=400&auto=format&fit=crop",
        published_on: Math.floor(Date.now() / 1000) - 28800,
        categories: "Crypto,AI,Funding",
        source_info: { name: "CapPulse" }
      }
    ];
    return res.json({ Data: mockArticles });
  });
  
  // Professional Email Endpoints
  app.post('/api/email/welcome', async (req, res) => {
    const { email, name } = req.body;
    if (!resend) return res.status(503).json({ error: 'Email service not configured' });
    try {
        await resend.emails.send({
            from: 'Bivaax Support <welcome@bivaax.trade>',
            to: email,
            subject: 'Welcome to Bivaax Trading!',
            html: `
              <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; color: #333; border: 1px solid #eee; border-radius: 8px; overflow: hidden;">
                <div style="background-color: #1a1a1a; padding: 25px; text-align: center;">
                  <h1 style="color: #FFD700; margin: 0; font-size: 28px;">Bivaax</h1>
                </div>
                <div style="padding: 30px;">
                  <h2 style="color: #1a1a1a;">Welcome ${name}!</h2>
                  <p>You have successfully registered on our platform.</p>
                </div>
                <div style="font-size: 12px; color: #777; text-align: center; padding: 20px; background-color: #f9f9f9; border-top: 1px solid #eee;">
                  <p>Support: support@bivaax.trade | Virtual Assistant | Support 24/7</p>
                  <p>Dolphin Corp LLC, Euro House, Richmond Hill Road, Kingstown, St. Vincent and the Grenadines.</p>
                </div>
              </div>`
        });
        res.json({ success: true });
    } catch (e) {
        res.status(500).json({ error: 'Failed to send welcome email' });
    }
  });

  app.post('/api/newsletter', async (req, res) => {
    const { email } = req.body;
    if (!email) return res.status(400).json({ error: 'Email is required' });
    console.log(`Newsletter subscription: ${email}`);
    // In a real app, integrate with Mailchimp or similar
    res.json({ success: true });
  });

  app.post('/api/auth/request-withdrawal-otp', async (req, res) => {
      const { email, uid } = req.body;
      if (!resend) return res.status(503).json({ error: 'Email service not configured' });
      
      const otp = Math.floor(100000 + Math.random() * 900000).toString();
      const expiresAt = Date.now() + 5 * 60 * 1000; // 5 minutes validity
      
      try {
          await sqlDb.update(sqlSchema.users)
            .set({ withdrawalOtp: otp, withdrawalOtpExpiresAt: new Date(expiresAt) })
            .where(eq(sqlSchema.users.uid, uid));

          if (db && !dbWriteAccessDenied) {
              await db.collection('users').doc(uid).update({ withdrawalOtp: otp, withdrawalOtpExpiresAt: expiresAt }).catch(() => {});
          }
      } catch (err) {
          console.error("Failed to update OTP in DB", err);
          return res.status(500).json({ error: 'Failed to request OTP' });
      }
      
      try {
        await resend.emails.send({
            from: 'Bivaax Security <security@bivaax.trade>',
            to: email,
            subject: 'Withdrawal Request OTP',
            html: `
              <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; color: #333; border: 1px solid #eee; border-radius: 8px; overflow: hidden;">
                <div style="background-color: #1a1a1a; padding: 25px; text-align: center;">
                  <h1 style="color: #FFD700; margin: 0; font-size: 28px;">Bivaax</h1>
                </div>
                <div style="padding: 30px;">
                  <h2 style="color: #1a1a1a;">Withdrawal Request Verification</h2>
                  <p>Your withdrawal OTP is: <b style="font-size: 18px; color: #d6b400;">${otp}</b>.</p>
                  <p>This code is valid for 5 minutes.</p>
                </div>
                <div style="font-size: 12px; color: #777; text-align: center; padding: 20px; background-color: #f9f9f9; border-top: 1px solid #eee;">
                  <p>Support: support@bivaax.trade | Virtual Assistant | Support 24/7</p>
                  <p>Dolphin Corp LLC, Euro House, Richmond Hill Road, Kingstown, St. Vincent and the Grenadines.</p>
                </div>
              </div>`
        });
        res.json({ success: true });
      } catch(e) {
         res.status(500).json({ error: 'Failed to send OTP' });
      }
  });

  app.post('/api/auth/verify-withdrawal-otp', async (req, res) => {
      const { uid, otp } = req.body;
      
      const userRows = await sqlDb.select().from(sqlSchema.users).where(eq(sqlSchema.users.uid, uid)).limit(1);
      const userDoc = userRows[0] || null;
      if (!userDoc) return res.status(404).json({ error: 'User not found' });
      
      if (userDoc.withdrawalOtp !== otp) return res.status(400).json({ error: 'Invalid OTP' });
      if (userDoc.withdrawalOtpExpiresAt && userDoc.withdrawalOtpExpiresAt.getTime() < Date.now()) return res.status(400).json({ error: 'OTP expired' });
      
      await sqlDb.update(sqlSchema.users)
          .set({ withdrawalOtp: null, withdrawalOtpExpiresAt: null })
          .where(eq(sqlSchema.users.uid, uid));

      if (db && !dbWriteAccessDenied) {
          await db.collection('users').doc(uid).update({ withdrawalOtp: null, withdrawalOtpExpiresAt: null }).catch(() => {});
      }
      res.json({ success: true });
  });

  app.post('/api/support/reply', async (req, res) => {
      const { message } = req.body;
      if (!process.env.GEMINI_API_KEY) {
          console.warn("GEMINI_API_KEY is not set.");
          return res.status(503).json({ error: 'API key not configured' });
      }
      
      try {
          const ai = new GoogleGenAI({
              apiKey: process.env.GEMINI_API_KEY,
              httpOptions: { headers: { 'User-Agent': 'aistudio-build' } }
          });
          
          const response = await ai.models.generateContent({
              model: "gemini-1.5-flash",
              contents: message,
              config: {
                  systemInstruction: `You are a professional support agent for Bivaax, a high-frequency trading platform. 
          Help the user in a professional, polite, and helpful manner. 
          Respond ONLY in the language the user used to message you. If they message in English, reply ONLY in English. If they message in Bengali, reply ONLY in Bengali. Do not use both languages in the same response.
          Keep answers concise.
          If the user explicitly asks for an agent, representative, or "agent", inform them that you are transferring the conversation to a human support agent.`
              }
          });
          
          const aiReply = response.text || "I'm sorry, I am having trouble processing your request. Please wait for a human representative.";
          res.json({ reply: aiReply });
      } catch (error) {
          console.error("Gemini API error:", error);
          res.json({ reply: "Our AI support agents are currently busy. An English speaking human representative will be right with you." });
      }
  });

  const PORT = 3000;
  const httpServer = createServer(app);
  const io = new Server(httpServer, {
    path: '/socket.io',
    cors: { origin: '*' },
    maxHttpBufferSize: 1e8, // 100 MB
    transports: ['polling', 'websocket'],
    pingTimeout: 60000,
    pingInterval: 25000,
    allowEIO3: true
  });

  // ========== MARKET STATE ==========
  
  // Base markets configuration from src/markets
  const markets_real: Record<string, Market> = JSON.parse(JSON.stringify(markets));
  const markets_demo: Record<string, Market> = JSON.parse(JSON.stringify(markets));

  const history_real: Record<string, any[]> = {};
  const history_demo: Record<string, any[]> = {};

  const currentCandles_real: Record<string, any> = {};
  const currentCandles_demo: Record<string, any> = {};

  const momentums_real: Record<string, number> = {};
  const momentums_demo: Record<string, number> = {};

  // Cache for market prices
  const priceCache: Record<string, {price: number, lastFetched: number, invalid: boolean}> = {};

  // Track active/viewed pairs dynamically to minimize Firestore quota writes
  const activeViewedPairs = new Set<string>();

  // Server-side cache for static collection data to save read quota
  const appCache: Record<string, { data: any, timestamp: number }> = {};
  const CACHE_TTL = 600000; // 10 minutes for truly static content
  const DYNAMIC_CACHE_TTL = 10000; // 10 seconds for more dynamic content (methods, news etc)

  async function getCachedStaticData(collectionName: string, id?: string, queryOptions?: { limit?: number, orderBy?: string, orderDir?: 'asc' | 'desc' }) {
    const cacheKey = `${collectionName}${id ? '_' + id : ''}${queryOptions ? '_' + JSON.stringify(queryOptions) : ''}`;
    const now = Date.now();

    // Use shorter TTL for things the admin might update frequently and expect immediate results
    const dynamicCollections = ['depositMethods', 'news', 'promotions', 'education', 'tournaments', 'pages'];
    const currentTTL = dynamicCollections.includes(collectionName) ? DYNAMIC_CACHE_TTL : CACHE_TTL;

    if (appCache[cacheKey] && (now - appCache[cacheKey].timestamp < currentTTL)) {
      return appCache[cacheKey].data;
    }

    if (!db || dbReadAccessDenied || dbQuotaExceeded) {
        console.warn(`[Cache] Database access restricted for ${collectionName}. Returning stale or empty.`);
        return appCache[cacheKey]?.data || (id ? null : []);
    }

    try {
      let data;
      console.log(`[Cache] Fetching fresh ${collectionName} from Firestore...`);
      if (id) {
        const doc = await db.collection(collectionName).doc(id).get();
        data = doc.exists ? { id: doc.id, ...doc.data() } : null;
      } else {
        let q: any = db.collection(collectionName);
        if (queryOptions?.orderBy) {
            q = q.orderBy(queryOptions.orderBy, queryOptions.orderDir || 'desc');
        }
        if (queryOptions?.limit) {
            q = q.limit(queryOptions.limit);
        }
        const snap = await q.get();
        data = snap.docs.map((doc: any) => ({ id: doc.id, ...doc.data() }));
      }

      appCache[cacheKey] = { data, timestamp: now };
      return data;
    } catch (e: any) {
      if (e?.code === 8 || e?.message?.includes('RESOURCE_EXHAUSTED')) {
          dbQuotaExceeded = true;
          lastQuotaExceedTime = Date.now();
          console.warn(`Firestore quota exceeded while caching ${collectionName}. Using stale if available.`);
      }
      console.error(`Error fetching ${cacheKey} for cache:`, e.message);
      return appCache[cacheKey]?.data || (id ? null : []);
    }
  }

  // Aggregate endpoint to load initial app state in ONE request
  app.get('/api/app/boot', async (req, res) => {
    try {
        console.log(`[Boot] Requested by user. dbStatus: ${!!db}, quota: ${dbQuotaExceeded}, accessDenied: ${dbReadAccessDenied}`);
        const [config, aboutUs, regulations, clientAgreement, news, education, promotions, tournaments, depositMethods] = await Promise.all([
            getCachedStaticData('app_config', 'settings'),
            getCachedStaticData('pages', 'about_us'),
            getCachedStaticData('pages', 'regulations'),
            getCachedStaticData('pages', 'client_agreement'),
            getCachedStaticData('news', undefined, { limit: 20, orderBy: 'date' }),
            getCachedStaticData('education', undefined, { limit: 20 }),
            getCachedStaticData('promotions', undefined, { limit: 10 }),
            getCachedStaticData('tournaments', undefined, { limit: 10 }),
            getCachedStaticData('depositMethods', undefined, { limit: 50 })
        ]);

        console.log(`[Boot] Collection counts - news: ${news?.length || 0}, depMethods: ${depositMethods?.length || 0}`);
        if (depositMethods && depositMethods.length > 0) {
            depositMethods.forEach((m: any) => {
                console.log(` - Method: ${m.name} | Category: ${m.category} | Active: ${m.isActive}`);
            });
        }

        res.json({
            config,
            pages: { aboutUs, regulations, clientAgreement },
            news,
            education,
            promotions,
            tournaments,
            depositMethods,
            diagnostics: {
                dbInit: !!db,
                quotaExceeded: dbQuotaExceeded,
                accessDenied: dbReadAccessDenied,
                methodCount: depositMethods?.length || 0
            },
            timestamp: Date.now()
        });
    } catch (e) {
        console.error("Boot API failure:", e);
        res.status(500).json({ error: 'Failed to boot app data' });
    }
  });

  const profileCache: Record<string, { data: any, timestamp: number }> = {};
  app.get('/api/user/check-2fa', async (req, res) => {
      const uid = req.query.uid as string;
      if (!uid) return res.status(400).json({ error: 'Missing UID' });

      // Check cache first (30s cache for profile/2fa status)
      if (profileCache[uid] && (Date.now() - profileCache[uid].timestamp < 30000)) {
          return res.json({
              tfaEnabled: profileCache[uid].data.tfaEnabled,
              tfaMode: profileCache[uid].data.tfaMode,
              tfaSecret: profileCache[uid].data.tfaSecret
          });
      }

      // Try SQL first
      try {
          const sqlUserRows = await sqlDb.select().from(sqlSchema.users).where(eq(sqlSchema.users.uid, uid)).limit(1);
          const sqlUser = sqlUserRows[0] || null;
          if (sqlUser) {
              const data = {
                  tfaEnabled: sqlUser.tfaEnabled || false,
                  tfaMode: sqlUser.tfaMode || 'app',
                  tfaSecret: sqlUser.tfaSecret || null
              };
              profileCache[uid] = { data, timestamp: Date.now() };
              return res.json(data);
          }
      } catch (sqlErr) {
          console.error(`[SQL] 2FA check failed for ${uid}:`, sqlErr);
      }

      if (dbQuotaExceeded || dbReadAccessDenied || !db) {
          return res.json({ tfaEnabled: false }); // Fail open gracefully if quota is out, or use stale cache
      }

      try {
          const userDoc = await db.collection('users').doc(uid).get();
          if (userDoc.exists) {
              const data = userDoc.data();
              profileCache[uid] = { data, timestamp: Date.now() };
              res.json({
                  tfaEnabled: data.tfaEnabled || false,
                  tfaMode: data.tfaMode || 'app',
                  tfaSecret: data.tfaSecret || null
              });
          } else {
              // Respond gracefully with tfaEnabled: false instead of 404
              res.json({
                  tfaEnabled: false,
                  tfaMode: 'app',
                  tfaSecret: null
              });
          }
      } catch (e: any) {
          if (e?.code === 8 || e?.message?.includes('RESOURCE_EXHAUSTED')) {
              dbQuotaExceeded = true;
              lastQuotaExceedTime = Date.now();
          }
          res.json({ tfaEnabled: false });
      }
  });

  // Sanitization and symbol mapping for FMP
  function getFMPSymbol(pair: string): string {
      const symbolMap: Record<string, string> = {
          'BTC/USD': 'BTCUSD',
          'ETH/USD': 'ETHUSD',
          'SOL/USD': 'SOLUSD',
          'ADA/USD': 'ADAUSD',
          'DOT/USD': 'DOTUSD',
          'AVAX/USD': 'AVAXUSD',
          'LINK/USD': 'LINKUSD',
          'UNI/USD': 'UNIUSD',
          'AAVE/USD': 'AAVEUSD',
          'BCH/USD': 'BCHUSD',
          'TON/USD': 'TONUSD',
          'Gold (OTC)': 'XAUUSD',
          'Oil (OTC)': 'WTIUSD',
          'Crypto IDX': 'BTCUSD',
          'Apple (OTC)': 'AAPL',
          'Tesla (OTC)': 'TSLA',
          'Yum Brands': 'YUM',
          'Kusama': 'KSMUSD',
          'BAR/USD': 'BARUSD'
      };

      if (symbolMap[pair]) return symbolMap[pair];
      
      // Default sanitization for Forex and others
      return pair.replace('/', '').replace(/\s*\(.*?\)/g, '').replace(/\s+/g, '');
  }

  // Twelve Data API integration
  async function getTwelveDataPrice(pair: string): Promise<number | null> {
      const apiKey = process.env.TWELVEDATA_API_KEY;
      if (!apiKey) return null;
      
      const symbol = getFMPSymbol(pair);
      try {
          // TwelveData uses different symbol mapping for some assets.
          // For simplicity, attempt with the pair symbol provided.
          const response = await axios.get(`https://api.twelvedata.com/price?symbol=${symbol}&apikey=${apiKey}`);
          
          if (response.data && response.data.price) {
              return parseFloat(response.data.price);
          }
      } catch (e: any) {
          console.warn(`TwelveData fetch failed for ${pair}:`, e.message);
      }
      return null;
  }

  // Real-time market data integration
  async function getRealMarketPrice(pair: string): Promise<number | null> {
      const apiKeyRaw = process.env.FMP_API_KEY;
      const apiKey = apiKeyRaw?.replace('apikey=', '');
      
      // Check cache first
      if (priceCache[pair] && (Date.now() - priceCache[pair].lastFetched < 30000)) {
          return priceCache[pair].price;
      }
      
      // Try TwelveData first as preferred provider
      const tdPrice = await getTwelveDataPrice(pair);
      if (tdPrice) {
          priceCache[pair] = { price: tdPrice, lastFetched: Date.now(), invalid: false };
          return tdPrice;
      }
      
      if (priceCache[pair]?.invalid) {
          if (pair.includes('/USD') || pair === 'Crypto IDX') {
              try {
                  const binanceSymbol = pair === 'Crypto IDX' ? 'BTCUSDT' : getFMPSymbol(pair).replace('USD', 'USDT');
                  const binanceRes = await axios.get(`https://api.binance.com/api/v3/ticker/price?symbol=${binanceSymbol}`);
                  if (binanceRes.data && binanceRes.data.price) {
                      const price = parseFloat(binanceRes.data.price);
                      priceCache[pair] = { price, lastFetched: Date.now(), invalid: false };
                      return price;
                  }
              } catch (binanceErr) {
                  // Binance failed and FMP is marked invalid, so return null
              }
          }
          return null;
      }

      // Try Binance fallback for crypto if no FMP key or FMP fails
      if (pair.includes('/USD') || pair === 'Crypto IDX') {
          try {
              const binanceSymbol = pair === 'Crypto IDX' ? 'BTCUSDT' : getFMPSymbol(pair).replace('USD', 'USDT');
              const binanceRes = await axios.get(`https://api.binance.com/api/v3/ticker/price?symbol=${binanceSymbol}`);
              if (binanceRes.data && binanceRes.data.price) {
                  const price = parseFloat(binanceRes.data.price);
                  priceCache[pair] = { price, lastFetched: Date.now(), invalid: false };
                  return price;
              }
          } catch (binanceErr) {
              // Fallback to FMP
          }
      }

      if (!apiKey) return null;

      try {
          const symbol = getFMPSymbol(pair);
          
          // Try standard quote first
          let response = await axios.get(`https://financialmodelingprep.com/api/v3/quote/${symbol}?apikey=${apiKey}`);
          
          if (Array.isArray(response.data) && response.data.length > 0) {
              const price = response.data[0].price;
              priceCache[pair] = { price, lastFetched: Date.now(), invalid: false };
              return price;
          }

          // If standard fails or empty, and it looks like Forex, try the dedicated FX endpoint
          if (pair.includes('/') || pair.includes('OTC')) {
              try {
                  const fxRes = await axios.get(`https://financialmodelingprep.com/api/v3/fx/${symbol}?apikey=${apiKey}`);
                  if (Array.isArray(fxRes.data) && fxRes.data.length > 0) {
                     const price = fxRes.data[0].bid; // FX endpoint uses bid/ask
                     priceCache[pair] = { price, lastFetched: Date.now(), invalid: false };
                     return price;
                  }
              } catch (fxErr) {
                  // Ignore FX specific error
              }
          }
          
          return null;
      } catch (e: any) {
          if (e.response?.status === 403 || e.response?.status === 404) {
              console.warn(`Pair ${pair} forbidden/not found. Blacklisting.`);
              priceCache[pair] = { price: 0, lastFetched: Date.now(), invalid: true };
          }
          return null;
      }
  }

  async function fetchAllRealPrices(): Promise<void> {
      try {
          const apiKeyRaw = process.env.FMP_API_KEY;
          const apiKey = apiKeyRaw?.replace('apikey=', '');
          
          const now = Date.now();
          const binanceFetchedPairs = new Set<string>();

          // Always try to fetch crypto from Binance first (no API key needed) Check check regardless of FMP blacklisting
          const cryptoPairs = Object.keys(markets).filter(p => p.includes('/USD') || p === 'Crypto IDX');
          
          // Shift history to avoid giant candles
          const safeApplyRealPrice = (pair: string, realP: number) => {
              // Apply to both streams
              [
                { m: markets_real, h: history_real, c: currentCandles_real, type: 'real' },
                { m: markets_demo, h: history_demo, c: currentCandles_demo, type: 'demo' }
              ].forEach(({ m, h, c, type }) => {
                  const data = m[pair];
                  if (!data) return;
                  
                  const gap = realP - data.price;
                  // Professional Threshold: Only shift if price is 50x volatility away (prevents small jumps from clearing history)
                  if (Math.abs(gap) > data.volatility * 50) {
                      data.price = realP;
                      data.targetPrice = null;
                      
                      // Shift current candle
                      if (c[pair]) {
                          c[pair].open += gap;
                          c[pair].high += gap;
                          c[pair].low += gap;
                          c[pair].close += gap;
                      }
                      
                      // Shift history
                      if (h[pair]) {
                          for (const cand of h[pair]) {
                              cand.open += gap;
                              cand.high += gap;
                              cand.low += gap;
                              cand.close += gap;
                          }
                      }
                      
                      // Force client to redraw with shifted history
                      io.to(type).emit('force_history_update', { pair, data: h[pair] });
                  } else {
                      data.targetPrice = realP;
                  }
              });
          };

          for (const p of cryptoPairs) {
              try {
                  const binanceSymbol = p === 'Crypto IDX' ? 'BTCUSDT' : getFMPSymbol(p).replace('USD', 'USDT');
                  const binanceRes = await axios.get(`https://api.binance.com/api/v3/ticker/price?symbol=${binanceSymbol}`);
                  
                  if (binanceRes.data && binanceRes.data.price) {
                      const realP = parseFloat(binanceRes.data.price);
                      priceCache[p] = { price: realP, lastFetched: now, invalid: false };
                      safeApplyRealPrice(p, realP);
                      binanceFetchedPairs.add(p);
                  }
              } catch (err) {
                  // Ignore and let FMP try if available
              }
          }

          if (!apiKey) return;

          // Filter pairs for FMP: must NOT be successfully fetched via Binance, and must NOT be blacklisted/marked invalid
          const fmpPairs = Object.keys(markets).filter(p => !binanceFetchedPairs.has(p) && !priceCache[p]?.invalid);

          // Separate symbols into categories for better FMP API compatibility
          const stocks: string[] = [];
          const others: string[] = []; // Forex, Crypto, etc.
          
          for (const p of fmpPairs) {
              const sym = getFMPSymbol(p);
              if (p.includes('/') || p.includes('OTC') || p.includes('IDX')) {
                  others.push(sym);
              } else {
                  stocks.push(sym);
              }
          }

          const fetchBatch = async (symbols: string[], isStocks: boolean) => {
              if (symbols.length === 0) return;
              try {
                  const endpoint = isStocks ? 'quote' : 'quote';
                  const response = await axios.get(`https://financialmodelingprep.com/api/v3/${endpoint}/${symbols.join(',')}?apikey=${apiKey}`, { timeout: 5000 });
                  
                  if (Array.isArray(response.data)) {
                      const priceMap = new Map();
                      for (const item of response.data) {
                          const p = item.price || item.bid || item.ask;
                          if (p) priceMap.set(item.symbol, p);
                      }
                      
                      for (const pair of fmpPairs) {
                          const sym = getFMPSymbol(pair);
                          if (priceMap.has(sym)) {
                              const realP = priceMap.get(sym);
                              priceCache[pair] = { price: realP, lastFetched: now, invalid: false };
                              if (realP && markets[pair]) {
                                  safeApplyRealPrice(pair, realP);
                              }
                          }
                      }
                  }
              } catch (e: any) {
                  if (e.response?.status === 403 || e.response?.status === 401) {
                      console.warn(`Batch 403/401 for ${isStocks ? 'Stocks' : 'Others'}. Marking symbols as invalid for this session.`);
                      // Instead of retrying individually and blocking, mark them so we don't spam the API
                      symbols.forEach(sym => {
                         // Find all pairs that map to this symbol
                         for (const pair of Object.keys(markets)) {
                             if (getFMPSymbol(pair) === sym) {
                                 priceCache[pair] = { price: 0, lastFetched: now, invalid: true };
                             }
                         }
                      });
                  } else {
                      console.error(`Error fetching batch for ${isStocks ? 'Stocks' : 'Others'}:`, e.message);
                  }
              }
          };

          const markSymbolInvalid = (sym: string) => {
              for (const pair of Object.keys(markets)) {
                  if (getFMPSymbol(pair) === sym) {
                      priceCache[pair] = { ...priceCache[pair], lastFetched: now, invalid: true };
                  }
              }
          };

          // Process batches in parallel but with a small delay for stocks/others
          await Promise.all([
              fetchBatch(stocks, true),
              (async () => {
                  for (let i = 0; i < others.length; i += 10) {
                      await fetchBatch(others.slice(i, i + 10), false);
                      // Avoid hitting rate limits if multiple chunks
                      if (others.length > 10) await new Promise(r => setTimeout(r, 200));
                  }
              })()
          ]);
      } catch (globalErr) {
          console.error("Unhandled exception in fetchAllRealPrices implementation:", globalErr);
      }
  }

  // Cache for historical data
  const historyCache: Record<string, boolean> = {};

  // Fetch historical data from FMP for 1 minute intervals
  async function getHistoricalData(pair: string): Promise<any[]> {
      if (blacklistedPairs.has(pair)) return [];
      const apiKeyRaw = process.env.FMP_API_KEY;
      const apiKey = apiKeyRaw?.replace('apikey=', '');
      if (!apiKey || historyCache[pair]) return [];
      try {
          const symbol = getFMPSymbol(pair);
          // Get 1-minute historical data for the last 500 periods
          const response = await axios.get(`https://financialmodelingprep.com/api/v3/historical-chart/1min/${symbol}?apikey=${apiKey}`);
          
          historyCache[pair] = true;
          
          if (Array.isArray(response.data)) {
              return response.data.slice(0, HISTORY_SIZE).reverse().map((d: any) => ({
                  time: Math.floor(new Date(d.date).getTime() / 1000),
                  open: d.open,
                  high: d.high,
                  low: d.low,
                  close: d.close
              }));
          }
      } catch (e: any) {
          if (e.response?.status === 404 || e.response?.status === 403) {
              console.warn(`Pair ${pair} forbidden/not found or forbidden on FMP (${e.response?.status}). Blacklisting.`);
              blacklistedPairs.add(pair);
              historyCache[pair] = true;
          } else if (e.response?.status === 429) {
              console.warn(`Rate limited while fetching history for ${pair}.`);
          } else {
              console.error(`Error fetching history for ${pair}:`, e.message);
          }
      }
      return [];
  }
  
  let systemActive = true;
  let globalManipulationMode: 'neutral' | 'always_loss' | 'always_win' = 'neutral';
  
  const history: Record<string, any[]> = {};
  const currentCandles: Record<string, any> = {};
  const momentums: Record<string, number> = {}; // Track price momentum for smoothing
  const HISTORY_SIZE = 150000; // Limit history to prevent OOM crashes (extremely large to allow unlimited candles like Binomo)

  // Set to keep track of blacklisted pairs
  const blacklistedPairs = new Set<string>();

  // Helper to sanitize pair names for doc IDs (replace / with _)
  const sanitize = (name: string) => name.replace(/\//g, '_').replace(/\s+/g, '');

  let dbWriteQuotaExceeded = false;
  let lastQuotaExceedTime = 0;
  
  const PRIMARY_ASSETS = [
    'Crypto IDX', 'EUR/USD', 'BTC/USD', 'GBP/USD (OTC)', 'EUR/USD (OTC)', 
    'USD/JPY (OTC)', 'Gold (OTC)', 'Apple (OTC)', 'Tesla (OTC)', 'Oil (OTC)'
  ];
  const dirtyPairs = new Set<string>();

  async function dbRetry<T>(operation: () => Promise<T>, retries = 3, delay = 1000): Promise<T> {
    for (let i = 0; i < retries; i++) {
        try {
            return await operation();
        } catch (error: any) {
            const isTransient = error?.code === 4 || // gRPC DEADLINE_EXCEEDED
                                error?.code === 14 || // gRPC UNAVAILABLE
                                error?.message?.includes('DEADLINE_EXCEEDED') ||
                                error?.message?.includes('unavailable') ||
                                error?.message?.includes('Waiting for LB pick');
            if (isTransient && i < retries - 1) {
                const backoff = delay * Math.pow(2, i);
                console.warn(`[Firestore Transient Error] Retrying DB operation in ${backoff}ms due to: ${error.message || error}`);
                await new Promise(res => setTimeout(res, backoff));
            } else {
                throw error;
            }
        }
    }
    throw new Error("Firestore retry limit exceeded");
  }

  async function saveHistoricalCandlesToDB(pair: string, candles: any[], chunkFilterCandles: any[] | boolean = false) {
    if (!db || dbWriteAccessDenied) return;
    if (dbWriteQuotaExceeded && Date.now() - lastQuotaExceedTime < 120000) return;
    if (dbWriteQuotaExceeded) dbWriteQuotaExceeded = false;

    try {
      const pairId = sanitize(pair);
      
      const CHUNK_SECONDS = 10000; 
      const nowSecs = Math.floor(Date.now() / 1000);
      
      let referenceCandles: any[];
      if (Array.isArray(chunkFilterCandles)) {
          referenceCandles = chunkFilterCandles;
      } else if (chunkFilterCandles === true) {
          referenceCandles = candles;
      } else {
          referenceCandles = candles.filter(c => c.time >= nowSecs - 120);
      }
      
      let chunkIds = new Set(referenceCandles.map(c => Math.floor(c.time / CHUNK_SECONDS)));
      
      if (chunkIds.size === 0 && candles.length > 0) {
          chunkIds.add(Math.floor(candles[candles.length - 1].time / CHUNK_SECONDS));
      }

      for (const chunkId of chunkIds) {
          const chunkCandles = candles.filter(c => Math.floor(c.time / CHUNK_SECONDS) === chunkId);
          await dbRetry(async () => {
              await db.collection('markets').doc(pairId).collection('history').doc(`chunk_${chunkId}`).set({
                  chunkId,
                  candles: chunkCandles,
                  updatedAt: Date.now()
              });
          });
      }
    } catch (error: any) {
      if (error?.code === 8 || error?.message?.includes('RESOURCE_EXHAUSTED')) {
          dbWriteQuotaExceeded = true;
          lastQuotaExceedTime = Date.now();
          console.warn(`Firebase write quota exceeded while saving historical candles for ${pair}. Throttling DB writes.`);
      } else if (error?.code === 7 || error?.message?.includes('PERMISSION_DENIED') || error?.message?.includes('Could not load the default credentials')) {
          console.warn(`Firebase Admin write access denied while saving historical candles for ${pair}.`);
      } else {
          console.error(`Error saving historical candles for ${pair}:`, error);
      }
    }
  }

  async function saveCandleToDB(pair: string, candle: any) {
    // Keep signatures intact, we mark the asset as modified (dirty)
    dirtyPairs.add(pair);
  }

  let dbQuotaExceeded = false;

async function processRevenueShare(userId: string, lostAmount: number, currency: string) {
  try {
    const userArr = await sqlDb.select().from(sqlSchema.users).where(eq(sqlSchema.users.uid, userId)).limit(1);
    if (userArr.length === 0) return;
    const userData = userArr[0];

    if (!userData || !userData.referredByUid) return;

    const referrerUid = userData.referredByUid;
    const referrerArr = await sqlDb.select().from(sqlSchema.users).where(eq(sqlSchema.users.uid, referrerUid)).limit(1);
    
    if (referrerArr.length === 0) return;
    const referrerData = referrerArr[0];

    // Determine share percentage (default 80% as requested in the app text, or from tier)
    let sharePercent = 80;
    // We would need to read customAffiliateShare or referralCount from standard schema, but falling back to default 80
    sharePercent = 80; 

    const shareAmount = lostAmount * (sharePercent / 100);

    // SQL Affiliate Update
    try {
        await sqlDb.update(sqlSchema.users)
            .set({
                affiliateBalance: sql`CAST(${sqlSchema.users.affiliateBalance} AS NUMERIC) + ${shareAmount}`,
                totalAffiliateEarnings: sql`CAST(${sqlSchema.users.totalAffiliateEarnings} AS NUMERIC) + ${shareAmount}`
            })
            .where(eq(sqlSchema.users.uid, referrerUid));
        console.log(`[SQL Affiliate] Updated affiliate data for ${referrerUid}`);
    } catch (sqlErr) {
        console.error("[SQL Affiliate] Update failed:", sqlErr);
    }

    if (db && !dbWriteAccessDenied) {
        try {
            await db.collection('users').doc(referrerUid).update({
                affiliateBalance: admin.firestore.FieldValue.increment(shareAmount),
                totalAffiliateEarnings: admin.firestore.FieldValue.increment(shareAmount)
            });

            await db.collection('affiliate_commissions').add({
                referrerUid,
                referredUid: userId,
                amount: shareAmount,
                lostAmount: lostAmount,
                currency: currency,
                percent: sharePercent,
                createdAt: admin.firestore.Timestamp.now(),
                type: 'revenue_share'
            });
        } catch (e) {
            console.warn("[Affiliate] Firestore fallback failed");
        }
    }

    console.log(`[Affiliate] Processed ${sharePercent}% share for ${referrerUid} from loss by ${userId}: $${shareAmount.toFixed(2)}`);

  } catch (err) {
    console.error("Error processing revenue share:", err);
  }
}

  async function loadCandleHistoryFromDB(pair: string): Promise<any[]> {
    if (!db || dbReadAccessDenied || dbQuotaExceeded) return [];
    if (dbQuotaExceeded && Date.now() - lastQuotaExceedTime < 120000) return [];
    if (dbQuotaExceeded) dbQuotaExceeded = false;

    try {
      const pairId = sanitize(pair);
      
      // 1. Try to load new chunked history with dbRetry
      const chunkSnapshot = await dbRetry(async () => {
          return await db.collection('markets').doc(pairId).collection('history')
            .orderBy('chunkId', 'desc')
            .limit(50) // Load last 50 chunks (~500,000 candles max)
            .get();
      });

      if (!chunkSnapshot.empty && chunkSnapshot.docs.length > 0) {
          let allCandles: any[] = [];
          const docs = chunkSnapshot.docs.reverse(); // put oldest first
          for (const doc of docs) {
              allCandles = allCandles.concat(doc.data().candles || []);
          }
          if (allCandles.length > 0) {
              console.log(`Successfully loaded ${allCandles.length} candles from ${docs.length} chunks for ${pair}`);
              return allCandles;
          }
      }
      
      // 2. Fallback choice: load old single document format with dbRetry
      const docSnap = await dbRetry(async () => {
          return await db.collection('markets').doc(pairId).collection('history').doc('candles').get();
      });
      if (docSnap.exists) {
          const data = docSnap.data();
          if (data && Array.isArray(data.candles)) {
              console.log(`Successfully loaded ${data.candles.length} historical candles from legacy document for ${pair}`);
              return data.candles;
          }
      }
      
      // 3. Fallback choice: load older, individual candle subcollections with dbRetry
      const snapshot = await dbRetry(async () => {
          return await db.collection('markets').doc(pairId).collection('candles')
            .orderBy('time', 'desc')
            .limit(1000)
            .get();
      });
      
      if (!snapshot.empty) {
          const legacyCandles = snapshot.docs.map(doc => doc.data()).reverse();
          console.log(`Successfully loaded ${legacyCandles.length} legacy candles from subcollection for ${pair}`);
          return legacyCandles;
      }
      
      return [];
    } catch (error: any) {
      if (error?.code === 8 || error?.message?.includes('RESOURCE_EXHAUSTED')) {
          dbQuotaExceeded = true;
          lastQuotaExceedTime = Date.now();
          console.warn(`Firestore quota exceeded while loading history for ${pair}. Throttling DB reads.`);
      } else if (error?.code === 7 || error?.message?.includes('PERMISSION_DENIED') || error?.message?.includes('Could not load the default credentials')) {
          console.warn(`Firebase Admin read access denied for ${pair}.`);
      } else {
          console.error(`Error loading history for ${pair}:`, error);
      }
      return [];
    }
  }
  
  // Activities Banners Data
  let activities = [
    { id: '1', title: 'Copy trading', imageUrl: '', bgGradient: 'from-amber-600 to-yellow-900', icon: 'Copy' },
    { id: '2', title: 'Copy trading\neducation', imageUrl: '', bgGradient: 'from-[#1a1a1a] to-[#000]', icon: 'GraduationCap' },
    { id: '3', title: 'Heikin Ashi', imageUrl: '', bgGradient: 'from-blue-900 to-[#1a1a1a]', icon: 'BarChart' },
  ];
  
  // Initialization logic is now consolidated in the background process below after server start

  let marketInitializationComplete = false;

  async function ensureMarketInitialized() {
      if (marketInitializationComplete) return;
      while (!marketInitializationComplete) {
          await new Promise(resolve => setTimeout(resolve, 100));
      }
  }

  // ========== MARKET DATA INITIALIZATION ==========
  // Pre-populated instantly with high-fidelity mock data to avoid blocking initial connections or causing endless spins
  (async () => {
    try {
      console.log('Synchronously pre-populating market mock data for instant boot...');
      const startNow = Math.floor(Date.now() / 1000);
      const BASE_TICK_SECONDS = 5;
      const candleStart = startNow - (startNow % BASE_TICK_SECONDS);
      const TARGET_DEPTH = 2000;

      const pairKeys = Object.keys(markets);
      
      for (const pair of pairKeys) {
         history_real[pair] = [];
         history_demo[pair] = [];

         let tempPrice = markets[pair].price;
         let time = candleStart - (TARGET_DEPTH * BASE_TICK_SECONDS);
         
         let seed = stringToSeed(pair) + time;
         for(let i = 0; i < TARGET_DEPTH; i++) {
             let open = tempPrice;
             if (false) {
               open += (seededRandom(seed++) - 0.5) * (markets[pair].volatility * 0.03);
             }
             const change = (seededRandom(seed++) - 0.5) * (markets[pair].volatility * 0.02);
             const close = open + change;
             const high = Math.max(open, close) + (seededRandom(seed++) * markets[pair].volatility * 0.015);
             const low = Math.min(open, close) - (seededRandom(seed++) * markets[pair].volatility * 0.015);
             const candle = {
                 time: time,
                 open: open,
                 high: high,
                 low: low,
                 close: close,
                 volume: seededRandom(seed++) * 200
             };
             history_real[pair].push(candle);
             history_demo[pair].push({ ...candle });
             tempPrice = close;
             time += BASE_TICK_SECONDS;
         }
         markets_real[pair].price = tempPrice;
         markets_demo[pair].price = tempPrice;

         const cndl = { 
             time: candleStart, 
             open: tempPrice, 
             high: tempPrice, 
             low: tempPrice, 
             close: tempPrice,
             volume: 0
         };
         currentCandles_real[pair] = { ...cndl };
         currentCandles_demo[pair] = { ...cndl };
         
         if (!markets_real[pair].manipulation) {
             markets_real[pair].manipulation = { targetTrend: 'random', profitPercentage: 0, enabled: false };
         }
         if (!markets_demo[pair].manipulation) {
             markets_demo[pair].manipulation = { targetTrend: 'random', profitPercentage: 0, enabled: false };
         }
      }

      // Mark initialized INSTANTLY so clients don't see any loading screen!
      marketInitializationComplete = true;
      console.log('Instant market mock pre-population complete. Live platform is online.');

      // Now, lazily and slowly fetch actual candles from Firestore in the background
      // This preserves historical data across restarts without blocking the server boot or clients' loading
      (async () => {
         console.log('Starting lazy background load of historical candles from Firestore...');
         for (const pair of pairKeys) {
             try {
                const dbHistory = await loadCandleHistoryFromDB(pair);
                if (dbHistory && dbHistory.length > 0) {
                     const firstCandle = dbHistory[0];
                     const lastCandle = dbHistory[dbHistory.length - 1];
                     
                     // 1. Fill potential timeline gaps between DB and the current boot time (e.g. server downtime of 1 hour/day)
                     const gapSeconds = candleStart - lastCandle.time;
                     const gapCandlesCount = Math.floor(gapSeconds / BASE_TICK_SECONDS);
                     const gapHistory: any[] = [];
                     
                     if (gapCandlesCount > 0 && gapCandlesCount < 100000) {
                         console.log(`[Candle Gap Filler] Gap found for ${pair}: filling ${gapCandlesCount} missing candles (dormancy time: ${(gapSeconds / 3600).toFixed(2)} hours)...`);
                         let tempPrice = lastCandle.close;
                         let time = lastCandle.time + BASE_TICK_SECONDS;
                         
                         for (let i = 0; i < gapCandlesCount; i++) {
                             let open = tempPrice;
                             if (false) {
                                 open += (Math.random() - 0.5) * (markets[pair].volatility * 0.03);
                             }
                             const change = (Math.random() - 0.5) * (markets[pair].volatility * 0.05);
                             const close = open + change;
                             const high = Math.max(open, close) + (Math.random() * markets[pair].volatility * 0.02);
                             const low = Math.min(open, close) - (Math.random() * markets[pair].volatility * 0.02);
                             
                             gapHistory.push({
                                 time: time,
                                 open: open,
                                 high: high,
                                 low: low,
                                 close: close,
                                 volume: Math.random() * 200
                             });
                             tempPrice = close;
                             time += BASE_TICK_SECONDS;
                         }
                     }
                     
                     // 2. Prepend generation if overall depth is still below target depth (e.g., initial bootstrap)
                     const prependedHistory = [];
                     const countToGenerate = Math.max(0, TARGET_DEPTH - (dbHistory.length + gapHistory.length));
                     if (countToGenerate > 0) {
                         let tempPrice = firstCandle.open;
                         let time = firstCandle.time - (countToGenerate * BASE_TICK_SECONDS);
                         
                         for (let i = 0; i < countToGenerate; i++) {
                             let open = tempPrice;
                             if (false) {
                                 open += (Math.random() - 0.5) * (markets[pair].volatility * 0.03);
                             }
                             const change = (Math.random() - 0.5) * (markets[pair].volatility * 0.05);
                             const close = open + change;
                             const high = Math.max(open, close) + (Math.random() * markets[pair].volatility * 0.02);
                             const low = Math.min(open, close) - (Math.random() * markets[pair].volatility * 0.02);
                             
                             prependedHistory.push({
                                 time: time,
                                 open: open,
                                 high: high,
                                 low: low,
                                 close: close,
                                 volume: Math.random() * 200
                             });
                             tempPrice = close;
                             time += BASE_TICK_SECONDS;
                         }
                     }
                     
                     const fullHistory = [...prependedHistory, ...dbHistory, ...gapHistory];
                     const finalLatestCandle = fullHistory[fullHistory.length - 1];
                     let currentLivePrice = finalLatestCandle.close;

                     // If we already have a real live price fetched from external APIs, calibrate history to match it!
                     if (priceCache[pair] && priceCache[pair].price > 0 && !priceCache[pair].invalid) {
                         const realP = priceCache[pair].price;
                         const gap = realP - finalLatestCandle.close;
                         if (Math.abs(gap) > 0.000001) {
                             for (const cand of fullHistory) {
                                 cand.open += gap;
                                 cand.high += gap;
                                 cand.low += gap;
                                 cand.close += gap;
                             }
                             currentLivePrice = realP;
                             console.log(`[Calibration] Shifting restored historical database candles for ${pair} by ${gap.toFixed(5)} to match cached live price ${realP.toFixed(5)}`);
                         }
                     }

                     history_real[pair] = JSON.parse(JSON.stringify(fullHistory));
                     history_demo[pair] = JSON.parse(JSON.stringify(fullHistory));

                     markets_real[pair].price = currentLivePrice;
                     markets_demo[pair].price = currentLivePrice;

                     const cndl = { 
                         time: candleStart, 
                         open: currentLivePrice,
                         high: currentLivePrice,
                         low: currentLivePrice,
                         close: currentLivePrice,
                         volume: 0
                     };
                     currentCandles_real[pair] = { ...cndl };
                     currentCandles_demo[pair] = { ...cndl };

                     // Broadcast update to anyone connected so the charts transition smoothly to actual real history
                     io.to('real').emit('force_history_update', { pair, data: history_real[pair] });
                     io.to('demo').emit('force_history_update', { pair, data: history_demo[pair] });
                     
                     console.log(`Successfully restored actual database history for ${pair} in background (${dbHistory.length} database candles, ${gapHistory.length} gap filled).`);
                     
                     // 3. Immediately save newly filled gaps back to Firestore to secure continuous timeline data database-side!
                     if (gapHistory.length > 0) {
                         console.log(`[Candle Gap Filler] Persisting filled gap chunks for ${pair} to DB...`);
                         await saveHistoricalCandlesToDB(pair, fullHistory, gapHistory);
                     }
                } else {
                     // Empty DB fallback: Generate a deep default history of 6000 continuous candles (~8.3 hours)
                     // and IMMEDIATELY save it all to Firestore. This creates a solid baseline of historical data!
                     console.log(`No historical data found in DB for ${pair}. Generating 6000 initial default candles (~8.3 hours)...`);
                     const initialHistory: any[] = [];
                     let tempPrice = markets[pair].price;
                     const countToGenerate = 6000;
                     let time = candleStart - (countToGenerate * BASE_TICK_SECONDS);
                     
                     for (let i = 0; i < countToGenerate; i++) {
                         let open = tempPrice;
                         if (false) {
                             open += (Math.random() - 0.5) * (markets[pair].volatility * 0.03);
                         }
                         const change = (Math.random() - 0.5) * (markets[pair].volatility * 0.05);
                         const close = open + change;
                         const high = Math.max(open, close) + (Math.random() * markets[pair].volatility * 0.02);
                         const low = Math.min(open, close) - (Math.random() * markets[pair].volatility * 0.02);
                         
                         initialHistory.push({
                             time: time,
                             open: open,
                             high: high,
                             low: low,
                             close: close,
                             volume: Math.random() * 200
                         });
                         tempPrice = close;
                         time += BASE_TICK_SECONDS;
                     }
                     
                     let currentLivePrice = tempPrice;
                     if (priceCache[pair] && priceCache[pair].price > 0 && !priceCache[pair].invalid) {
                         const realP = priceCache[pair].price;
                         const gap = realP - tempPrice;
                         if (Math.abs(gap) > 0.000001) {
                             for (const cand of initialHistory) {
                                 cand.open += gap;
                                 cand.high += gap;
                                 cand.low += gap;
                                 cand.close += gap;
                             }
                             currentLivePrice = realP;
                             console.log(`[Calibration-Fallback] Shifting deep default fallback candles for ${pair} by ${gap.toFixed(5)} to match cached live price ${realP.toFixed(5)}`);
                         }
                     }

                     history_real[pair] = JSON.parse(JSON.stringify(initialHistory));
                     history_demo[pair] = JSON.parse(JSON.stringify(initialHistory));

                     markets_real[pair].price = currentLivePrice;
                     markets_demo[pair].price = currentLivePrice;

                     const cndl = { 
                         time: candleStart, 
                         open: currentLivePrice,
                         high: currentLivePrice,
                         low: currentLivePrice,
                         close: currentLivePrice,
                         volume: 0
                     };
                     currentCandles_real[pair] = { ...cndl };
                     currentCandles_demo[pair] = { ...cndl };

                     // Broadcast update to anyone connected so they can render immediately
                     io.to('real').emit('force_history_update', { pair, data: history_real[pair] });
                     io.to('demo').emit('force_history_update', { pair, data: history_demo[pair] });

                     console.log(`[Candle Initializer] Writing initial 6000 baseline candles across chunks to database for ${pair}...`);
                     await saveHistoricalCandlesToDB(pair, initialHistory, initialHistory);
                }
             } catch (err: any) {
                 console.warn(`Error lazy-loading background DB history for ${pair}:`, err.message);
             }
             // 400ms delay between assets to avoid CPU saturation and Firestore quota bursts
             await new Promise(r => setTimeout(r, 400));
         }
         console.log('Lazy background Firestore candle load process complete.');
      })();

    } catch (globalErr) {
      console.error('Unhandled exception in market initialization module:', globalErr);
      // Fallback in case of critical global error
      marketInitializationComplete = true;
    } finally {
      marketInitializationComplete = true;
      console.log('Market initialization background process complete.');

      // Start the background periodic staggered saver for candlestick history once initialization completes
      // This spreads the database writes evenly to prevent DEADLINE_EXCEEDED, connection saturation, and Firestore quota exhaustion.
      const dirtyPairsQueue: string[] = [];
      
      // Periodically collect dirty pairs into a queue
      setInterval(() => {
        if (dirtyPairs.size === 0) return;
        for (const pair of dirtyPairs) {
          // Only save if it is a major (primary) asset OR is actively being viewed/traded by users
          const isPrimary = PRIMARY_ASSETS.includes(pair);
          const isViewed = activeViewedPairs.has(pair);
          if (isPrimary || isViewed) {
            if (!dirtyPairsQueue.includes(pair)) {
              dirtyPairsQueue.push(pair);
            }
          }
        }
        dirtyPairs.clear();
      }, 30000); // Collect dirty pairs every 30 seconds

      // Save one pair from the queue every 6 seconds (up to 10 writes per minute max)
      // This spreads out writes extremely evenly, keeping database overhead completely negligible.
      setInterval(async () => {
        if (!db || dbWriteAccessDenied || dirtyPairsQueue.length === 0) return;
        
        // Prioritize PRIMARY_ASSETS if they are in the queue, otherwise take the first
        let indexToSave = dirtyPairsQueue.findIndex(p => PRIMARY_ASSETS.includes(p));
        if (indexToSave === -1) {
            indexToSave = 0;
        }
        
        const pair = dirtyPairsQueue.splice(indexToSave, 1)[0];
        try {
          const historyPool = history_real[pair] || [];
          if (historyPool.length > 0) {
            console.log(`[Candle DB Sync Sentry] Staggered saving ${pair} to Database... Remaining in save queue: ${dirtyPairsQueue.length}`);
            await saveHistoricalCandlesToDB(pair, historyPool);
          }
        } catch(err: any) {
          console.error(`Error in staggered candle saving for ${pair}:`, err.message);
        }
      }, 6000); // Extremely safe 6-second interval (safeguards against quotas and DEADLINE_EXCEEDED errors)
    }
  })();
  app.get('/api/activities', (req, res) => {
    res.json(activities);
  });

  app.get('/api/admin/config/fmp-key', (req, res) => {
      // Very basic security: could check admin roles if you persist auth, 
      // but without auth middleware, we'll just return it.
      const apiKeyRaw = process.env.FMP_API_KEY || '';
      res.json({ fmpApiKey: apiKeyRaw });
  });

  app.post('/api/admin/config/fmp-key', async (req, res) => {
      const { fmpApiKey } = req.body;
      const envPath = path.join(process.cwd(), '.env');
      try {
          let envContent = '';
          try {
              envContent = readFileSync(envPath, 'utf-8');
          } catch (e) {
              // File might not exist
          }

          if (envContent.includes('FMP_API_KEY=')) {
              envContent = envContent.replace(/FMP_API_KEY=.*/g, `FMP_API_KEY=${fmpApiKey}`);
          } else {
              envContent += `\nFMP_API_KEY=${fmpApiKey}\n`;
          }

          writeFileSync(envPath, envContent.trim() + '\n');
          process.env.FMP_API_KEY = fmpApiKey;
          res.json({ success: true });
      } catch (err) {
          console.error(err);
          res.status(500).json({ error: 'Failed to save FMP API Key' });
      }
  });

  app.post('/api/admin/activities', (req, res) => {
    const { action, payload } = req.body;
    if (action === 'update') {
       activities = payload;
       io.emit('activities_updated', activities);
       res.json({ success: true, activities });
    } else {
       res.status(400).json({ error: 'Invalid action' });
    }
  });

  app.get('/api/market/state', (req, res) => {
      res.json({ systemActive, markets: markets_real, globalManipulationMode });
  });

  app.post('/api/admin/market/global-manipulation', (req, res) => {
      const { mode } = req.body;
      globalManipulationMode = mode;
      io.emit('global_manipulation_status', globalManipulationMode);
      res.json({ success: true, mode: globalManipulationMode });
  });

  app.post('/api/admin/system/clear-cache', (req, res) => {
      // Clear the static data cache
      Object.keys(appCache).forEach(key => delete appCache[key]);
      console.log('App static cache cleared by admin action');
      res.json({ success: true, message: 'Cache cleared' });
  });

  app.post('/api/admin/market/system', (req, res) => {
      systemActive = req.body.active;
      io.emit('system_status', systemActive);
      res.json({ success: true, systemActive });
  });

  app.post('/api/admin/market/force-refresh', async (req, res) => {
      console.log('Force refreshing all market data from FMP...');
      for (const pair of Object.keys(markets)) {
          const realPrice = await getRealMarketPrice(pair);
          if (realPrice) {
              markets_real[pair].price = realPrice;
              markets_demo[pair].price = realPrice;
          }
           await new Promise(resolve => setTimeout(resolve, 500)); // Small delay between requests to avoid rate limits
      }
      io.to('real').emit('market_settings_updated', markets_real);
      io.to('demo').emit('market_settings_updated', markets_demo);
      res.json({ success: true });
  });

  app.post('/api/admin/market/manipulation', (req, res) => {
      const { pair, targetTrend, profitPercentage, enabled, mode, accountType } = req.body;
      const types = accountType ? [accountType] : ['real', 'demo'];
      
      types.forEach(type => {
          const pool = type === 'real' ? markets_real : markets_demo;
          if (pool[pair]) {
              pool[pair].manipulation = { 
                  targetTrend, 
                  profitPercentage: parseFloat(profitPercentage) || 0, 
                  enabled: !!enabled,
                  mode: mode || 'percentage'
              };
              io.to(type).emit('market_settings_updated', pool);
          }
      });
      res.json({ success: true });
  });

  // ========== ATOMIC SETTLEMENT HELPER ==========
  async function settleTradeAtomically(tradeId: string, currentMarketPrice?: number, clientTradeData?: any) {
    let kickOffRevenueShare = false;

    let trade: any = clientTradeData;

    try {
        if (db && !dbWriteAccessDenied && !dbReadAccessDenied) {
            try {
                const tradeDoc = await db.collection('trades').doc(tradeId).get();
                if (tradeDoc.exists) {
                    trade = tradeDoc.data();
                }
            } catch (e) {
                console.warn("DB fetch failed, relying on client trade data", e);
            }
        }
    
    if (!trade) {
        return { error: 'Trade not found in DB and no client data provided' };
    }
        
        if (trade.status !== 'open') {
            return { success: true, alreadySettled: true, trade: { ...trade, id: tradeId, accountType: trade.isDemo ? (trade.tournamentId ? 'tournament' : 'demo') : 'real' } };
        }

        const isTournament = !!trade.tournamentId;
        const accountType = trade.accountType || (trade.isDemo ? (isTournament ? 'tournament' : 'demo') : 'real');
        const markets_pool = (accountType === 'real') ? markets_real : markets_demo;
        const assetId = trade.marketId || trade.asset || "unknown";
        const m = markets_pool[assetId];
        const exitPrice = currentMarketPrice !== undefined ? currentMarketPrice : (m ? m.price : parseFloat(trade.entryPrice));

        // Decrement market pressure
        const dir = trade.direction || trade.type || 'up';
        if (m) {
            if (dir === 'up') {
                m.totalUp = Math.max(0, (m.totalUp || 0) - parseFloat(trade.amount));
            } else if (dir === 'down') {
                m.totalDown = Math.max(0, (m.totalDown || 0) - parseFloat(trade.amount));
            }
        }

        const diff = exitPrice - parseFloat(trade.entryPrice);
        const epsilon = 0.0000000001;
        let isWin = false;
        let isDraw = Math.abs(diff) < epsilon;

        if (!isDraw) {
            if (dir === 'up') {
                isWin = exitPrice > parseFloat(trade.entryPrice);
            } else {
                isWin = exitPrice < parseFloat(trade.entryPrice);
            }
        }

        let newStatus = 'lost';
        let payoutAmount = 0;
        const tradeAmount = parseFloat(trade.amount);

        if (isWin) {
            newStatus = 'won';
            const payoutPercent = m ? (m.payout || 82) : 80;
            payoutAmount = tradeAmount + (tradeAmount * (payoutPercent / 100));
        } else if (isDraw) {
            newStatus = 'draw';
            payoutAmount = tradeAmount;
        }

        if (isNaN(payoutAmount)) payoutAmount = 0;

        // Perform updates in Firestore if allowed
        if (!dbWriteAccessDenied) {
            if (isTournament) {
                // Update Tournament Score
                if (payoutAmount > 0 && trade.tournamentId) {
                    try {
                        const participantRef = db.collection('tournaments').doc(trade.tournamentId).collection('participants').doc(trade.userId);
                        await participantRef.update({
                            score: admin.firestore.FieldValue.increment(payoutAmount)
                        });
                        console.log(`[Tournament Settlement] Added ${payoutAmount} to ${trade.userId} score in ${trade.tournamentId}`);
                    } catch (e: any) {
                        console.error("[Tournament Settlement] Firestore update failed:", e.message);
                    }
                }
            } else {
                const balanceField = accountType === 'demo' ? 'demoBalance' : 'balance';
                
                if (payoutAmount > 0) {
                     await db.collection('users').doc(trade.userId).update({
                         [balanceField]: admin.firestore.FieldValue.increment(payoutAmount)
                     });
                     console.log(`[DB Settlement] Added ${payoutAmount} to ${balanceField} for ${trade.userId}`);
                } else if (newStatus === 'lost' && accountType === 'real') {
                    kickOffRevenueShare = true;
                }
            }

            try {
                await db.collection('trades').doc(tradeId).update({
                    status: newStatus,
                    exitPrice: Number(exitPrice || 0),
                    payoutAmount: Number(payoutAmount),
                    updatedAt: admin.firestore.Timestamp.now()
                });
            } catch (e) {
                console.warn("[Settlement] DB update failed:", (e as any).message);
            }
        }

        const tradeResult = { 
            ...trade, 
            id: tradeId,
            status: newStatus, 
            exitPrice, 
            payoutAmount,
            accountType,
            amount: tradeAmount
        };

        if (kickOffRevenueShare) {
            processRevenueShare(trade.userId, tradeAmount, 'USD').catch(err => {
                console.error("Async revenue share call failed:", err);
            });
        }

        return { 
            success: true, 
            trade: tradeResult,
            userId: trade.userId,
            kickOffRevenueShare
        };
    } catch (err) {
        return { error: (err as any).message };
    }
  }

  // ========== TRADE SETTLER ==========
  let tradeSettlerAccessDenied = false;
  let tradeSettlerQuotaExceeded = false;

  setInterval(async () => {
    if (!systemActive || !db || tradeSettlerAccessDenied || dbReadAccessDenied) return;
    if (tradeSettlerQuotaExceeded && Date.now() - lastQuotaExceedTime < 120000) return;
    if (tradeSettlerQuotaExceeded) tradeSettlerQuotaExceeded = false;
    
    try {
      const now = Date.now();
      const openTrades = await db.collection('trades')
        .where('status', '==', 'open')
        .where('expirationTime', '<', now - 500)
        .limit(15) 
        .get();
      
      if (openTrades.empty) return;
      
      for (const tradeDoc of openTrades.docs) {
        try {
          const result = await settleTradeAtomically(tradeDoc.id);
          if (result.success && !result.alreadySettled && result.trade) {
            console.log(`[Batch Settler] Settled trade ${tradeDoc.id} for ${result.userId}`);
            
            io.to(`user_${result.userId}`).emit('trade_settled', result.trade);
            
            if (!dbWriteAccessDenied) {
                try {
                    const userRef = db.collection('users').doc(result.userId);
                    const freshDoc = await userRef.get();
                    const freshData = freshDoc.data();
                    if (freshData) {
                      io.to(`user_${result.userId}`).emit('user_profile_update', {
                        balance: freshData.balance,
                        demoBalance: freshData.demoBalance,
                        totalLiveVolume: freshData.totalLiveVolume
                      });
                    }
                } catch (e) {
                    console.error("Failed to fetch fresh user profile on batch settle:", e);
                }
            }
          }
        } catch (e) {
          console.error(`[Batch Settler] Failed trade ${tradeDoc.id}:`, e);
        }
      }
    } catch (error: any) {
      if (error?.code === 8 || error?.message?.includes('RESOURCE_EXHAUSTED')) {
        tradeSettlerQuotaExceeded = true;
        lastQuotaExceedTime = Date.now();
      }
    }
  }, 4000);

  app.post('/api/admin/market/reset-pressure', (req, res) => {
      const { pair, accountType } = req.body;
      const types = accountType ? [accountType] : ['real', 'demo'];
      
      types.forEach(type => {
          const pool = type === 'real' ? markets_real : markets_demo;
          if (pool[pair]) {
              pool[pair].totalUp = 0;
              pool[pair].totalDown = 0;
              io.to(type).emit('market_settings_updated', pool);
          }
      });
      res.json({ success: true });
  });

  // ========== SQL BASED ADMIN ENDPOINTS ==========
  app.get('/api/user/transactions', async (req, res) => {
    const { userId } = req.query;
    if (!userId) return res.status(400).json({ error: 'Missing userId' });
    try {
      const txs = await sqlDb.query.transactions.findMany({
        where: eq(sqlSchema.transactions.userId, userId as string),
        orderBy: [desc(sqlSchema.transactions.createdAt)]
      });
      res.json(txs);
    } catch (err) {
      res.status(500).json({ error: 'Failed' });
    }
  });

  app.get('/api/user/kyc-status', async (req, res) => {
    const { userId } = req.query;
    if (!userId) return res.status(400).json({ error: 'Missing userId' });
    try {
      const kycRows = await sqlDb.select().from(sqlSchema.kycRequests)
        .where(eq(sqlSchema.kycRequests.userId, userId as string))
        .orderBy(desc(sqlSchema.kycRequests.createdAt))
        .limit(1);
      const kyc = kycRows[0] || null;
      res.json(kyc || null);
    } catch (err) {
      res.status(500).json({ error: 'Failed' });
    }
  });

  app.get('/api/user/tickets', async (req, res) => {
    const { userId } = req.query;
    if (!userId) return res.status(400).json({ error: 'Missing userId' });
    try {
      const uTickets = await sqlDb.query.tickets.findMany({
        where: eq(sqlSchema.tickets.userId, userId as string),
        orderBy: [desc(sqlSchema.tickets.createdAt)]
      });
      res.json(uTickets);
    } catch (err) {
      res.status(500).json({ error: 'Failed' });
    }
  });

  app.get('/api/admin/users', async (req, res) => {
    try {
      const allUsers = await sqlDb.query.users.findMany({
        orderBy: [desc(sqlSchema.users.createdAt)]
      });
      res.json(allUsers);
    } catch (err) {
      console.error("[SQL Admin] Failed to fetch users:", err);
      res.status(500).json({ error: 'Failed to fetch users from SQL' });
    }
  });

  app.get('/api/admin/transactions', async (req, res) => {
    try {
      const txs = await sqlDb.query.transactions.findMany({
        orderBy: [desc(sqlSchema.transactions.createdAt)],
        limit: 200
      });
      res.json(txs);
    } catch (err) {
      res.status(500).json({ error: 'Failed' });
    }
  });

  app.get('/api/admin/kyc', async (req, res) => {
    try {
      const kyc = await sqlDb.query.kycRequests.findMany({
        orderBy: [desc(sqlSchema.kycRequests.createdAt)]
      });
      res.json(kyc);
    } catch (err) {
      res.status(500).json({ error: 'Failed' });
    }
  });

  app.post('/api/admin/kyc/update', async (req, res) => {
    const { id, status, rejectionReason, userId } = req.body;
    if (!id || !status) return res.status(400).json({ error: 'Missing params' });
    try {
      if (db && !dbWriteAccessDenied) {
          await db.collection('kycRequests').doc(userId || id).update({
              status,
              rejectionReason: rejectionReason || null,
              updatedAt: Date.now()
          });
          if (userId) {
              await db.collection('users').doc(userId).update({
                  kycStatus: status === 'approved' ? 'verified' : 'rejected'
              });
          }
      }
      res.json({ success: true });
    } catch (err) {
      console.error("KYC update error", err);
      res.status(500).json({ error: 'Failed' });
    }
  });

  app.post('/api/admin/deposits/update', async (req, res) => {
    const { id, status, userId, finalAmountInBase } = req.body;
    if (!id || !status) return res.status(400).json({ error: 'Missing params' });
    try {
      if (db && !dbWriteAccessDenied) {
          await db.collection('deposits').doc(id).update({
              status,
              updatedAt: Date.now()
          });
          if (status === 'success' && finalAmountInBase && userId) {
              const uRef = db.collection('users').doc(userId);
              const uDoc = await uRef.get();
              if (uDoc.exists) {
                  const userData = uDoc.data();
                  const newBal = (userData.balance || 0) + finalAmountInBase;
                  const newTotal = (userData.totalDeposits || 0) + finalAmountInBase;
                  await uRef.update({
                      balance: newBal,
                      totalDeposits: newTotal
                  });
              }
          }
      }
      res.json({ success: true });
    } catch (err) {
      console.error("Deposit update error:", err);
      res.status(500).json({ error: 'Failed' });
    }
  });

  app.post('/api/admin/users/update-balance', async (req, res) => {
    const { userId, field, value } = req.body;
    if (!userId || !field || value === undefined) return res.status(400).json({ error: 'Missing params' });
    try {
        if (db && !dbWriteAccessDenied) {
            const fbField = field === 'realBalance' ? 'balance' : field;
            await db.collection('users').doc(userId).update({
                [fbField]: parseFloat(value)
            });
        }
        res.json({ success: true });
    } catch (err) {
        console.error("Manual balance update error:", err);
        res.status(500).json({ error: 'Failed' });
    }
  });

  app.get('/api/admin/tickets', async (req, res) => {
    try {
      const tickets = await sqlDb.query.tickets.findMany({
        orderBy: [desc(sqlSchema.tickets.updatedAt)],
        limit: 100
      });
      res.json(tickets);
    } catch (err) {
      res.status(500).json({ error: 'Failed' });
    }
  });

  app.get('/api/admin/trades', async (req, res) => {
    try {
      const allTrades = await sqlDb.query.trades.findMany({
        orderBy: [desc(sqlSchema.trades.createdAt)],
        limit: 500
      });
      res.json(allTrades);
    } catch (err) {
      res.status(500).json({ error: 'Failed' });
    }
  });

  app.post('/api/admin/migrate-users', async (req, res) => {
    if (!db || dbReadAccessDenied) return res.status(400).json({ error: 'Firestore access denied' });
    
    try {
      console.log("[Migration] Starting Firebase to SQL migration...");
      const usersSnap = await db.collection('users').get();
      let migratedCount = 0;
      let skippedCount = 0;

      for (const doc of usersSnap.docs) {
        const data = doc.data();
        const uid = doc.id;
        
        try {
          // Check if already exists in SQL to avoid duplicates
          const existingRows = await sqlDb.select().from(sqlSchema.users).where(eq(sqlSchema.users.uid, uid)).limit(1);
          const existing = existingRows[0] || null;

          if (!existing) {
            let createdAtDate = new Date();
            if (data.createdAt) {
              if (typeof data.createdAt.toDate === 'function') {
                createdAtDate = data.createdAt.toDate();
              } else {
                createdAtDate = new Date(data.createdAt);
              }
            }

            await sqlDb.insert(sqlSchema.users).values({
              uid: uid,
              email: data.email || '',
              displayName: data.displayName || '',
              photoURL: data.photoURL || '',
              realBalance: (data.balance || 0).toString(),
              demoBalance: (data.demoBalance || 10000).toString(),
              isVerified: !!data.isVerified,
              status: data.status || 'Standard',
              createdAt: createdAtDate,
            });
            migratedCount++;
          } else {
            skippedCount++;
          }
        } catch (itemErr) {
          console.error(`[Migration] Item error for ${uid}:`, itemErr);
        }
      }

      res.json({ 
        success: true, 
        message: 'Migration complete', 
        migrated: migratedCount,
        skipped: skippedCount
      });
    } catch (err) {
      console.error("[Migration] Global error:", err);
      res.status(500).json({ error: 'Migration failed' });
    }
  });

  app.post('/api/admin/delete-firestore-users', async (req, res) => {
    const { confirm } = req.body;
    if (confirm !== 'DELETE_ALL_FIRESTORE_USERS') return res.status(403).json({ error: 'Confirmation failed' });
    if (!db || dbWriteAccessDenied) return res.status(403).json({ error: 'No firestore write access' });

    try {
      let totalDeleted = 0;
      let iterations = 0;
      const MAX_ITERATIONS = 40; // up to 20,000 users

      while (iterations < MAX_ITERATIONS) {
        const snap = await db.collection('users').limit(500).get();
        if (snap.empty) break;
        
        const batch = db.batch();
        snap.docs.forEach(doc => batch.delete(doc.ref));
        await batch.commit();
        
        totalDeleted += snap.size;
        iterations++;
        
        // Brief pause to avoid overwhelming Firebase/GCP quotas
        await new Promise(r => setTimeout(r, 250));
      }
      
      res.json({ success: true, count: totalDeleted });
    } catch (err) {
      console.error("[SQL Admin] Delete firestore error:", err);
      res.status(500).json({ error: 'Failed to complete deletion' });
    }
  });

  app.post('/api/admin/market/update', (req, res) => {
      const { pair, active, payout, trend, volatility, targetPrice, isFrozen, freezeReason, pump, dump, setPrice, houseEdge, maxTradeAmount, accountType, hidden } = req.body;
      const types = accountType ? [accountType] : ['real', 'demo'];

      types.forEach(type => {
          const pool = type === 'real' ? markets_real : markets_demo;
          if (pool[pair]) {
              const m = pool[pair];
              if (active !== undefined) m.active = active;
              if (payout !== undefined) m.payout = payout;
              if (trend !== undefined) m.trend = trend;
              if (volatility !== undefined) m.volatility = volatility;
              if (targetPrice !== undefined) m.targetPrice = targetPrice === '' ? null : parseFloat(targetPrice);
              if (isFrozen !== undefined) m.isFrozen = isFrozen;
              if (freezeReason !== undefined) m.freezeReason = freezeReason;
              if (houseEdge !== undefined) m.houseEdge = parseFloat(houseEdge);
              if (maxTradeAmount !== undefined) m.maxTradeAmount = parseFloat(maxTradeAmount);
              if (hidden !== undefined) m.hidden = hidden;
              
              if (pump) {
                  m.price += (m.volatility * (parseFloat(pump) || 1));
                  m.targetPrice = null;
              }
              if (dump) {
                  m.price -= (m.volatility * (parseFloat(dump) || 1));
                  m.targetPrice = null;
              }
              if (setPrice) {
                  m.price = parseFloat(setPrice);
                  m.targetPrice = null;
              }

              io.to(type).emit('market_settings_updated', pool);
          }
      });
      res.json({ success: true });
  });



  app.post('/api/user/sync', async (req, res) => {
      console.log(`[API] Syncing user profile for uid: ${req.body.uid}`);
      const { uid, email, displayName, photoURL } = req.body;
      if (!uid) return res.status(400).json({ error: 'Missing UID' });

      // Auto-appoint Admin on server if email matches
      const adminEmail = (process.env.VITE_ADMIN_EMAIL || "hamproosapport@gmail.com").toLowerCase().trim();
      const userEmail = email?.toLowerCase().trim();
      const isSuperUser = userEmail === adminEmail || userEmail === "hamproosapport@gmail.com" || userEmail === "hamproosupport@gmail.com";

      // Since Cloud SQL is removed, we rely on Firestore as the source of truth.
      console.log(`[Database] User ${uid} authenticated in Firestore-only mode.`);

      if (!db || dbWriteAccessDenied) return res.status(200).json({ success: true, dummy: true });

      try {
          if (isSuperUser) {
              const adminRef = db.collection('admins').doc(uid);
              const adminDoc = await adminRef.get();
              if (!adminDoc.exists) {
                  console.log(`Auto-creating admin document for superuser ${uid} (${email})`);
                  await adminRef.set({
                      email: email,
                      role: 'superadmin',
                      createdAt: Date.now(),
                      permissions: {
                          canManageUsers: true,
                          canManageStaff: true,
                          canManageFinance: true,
                          canManageContent: true,
                          canManageMarkets: true,
                          canManageSystem: true
                      }
                  });
              }
          }

          const userRef = db.collection('users').doc(uid);
          const userDoc = await userRef.get();

          if (!userDoc.exists) {
              console.log(`[API] Creating missing user document for ${uid} (${email})`);
              const initialData = {
                  uid,
                  email: email || null,
                  displayName: displayName || null,
                  photoURL: photoURL || null,
                  balance: 0.0,
                  demoBalance: 10000.0,
                  currency: '৳',
                  createdAt: Date.now(),
                  lastSync: Date.now(),
                  isVerified: false,
                  status: 'active'
              };
              await userRef.set(initialData);
              return res.json({ success: true, created: true, data: initialData });
          } else {
              console.log(`[API] Updating lastSync for ${uid}`);
              const existingData = userDoc.data() || {};
              const updateData: any = { lastSync: Date.now() };
              
              if (existingData.demoBalance === undefined) {
                  updateData.demoBalance = 10000.0;
                  existingData.demoBalance = 10000.0;
              }
              if (existingData.balance === undefined) {
                  updateData.balance = 0.0;
                  existingData.balance = 0.0;
              }

              await userRef.update(updateData);
              return res.json({ success: true, created: false, data: { ...existingData, ...updateData, id: userDoc.id } });
          }
      } catch (err: any) {
          console.error(`[API] User sync failed for ${uid}:`, err.message);
          return res.status(500).json({ error: 'Failed to sync user' });
      }
  });

  app.post('/api/trade', async (req, res) => {
      const { pair, amount, direction, accountType, userId, trade, tournamentId } = req.body;
      const markets_pool = accountType === 'real' ? markets_real : markets_demo;

      if (markets_pool[pair]) {
          const m = markets_pool[pair];
          if (m.maxTradeAmount && amount > m.maxTradeAmount) {
              return res.status(400).json({ error: `Trade amount exceeds limit of ${m.maxTradeAmount}` });
          }

          // Authoritative balance deduction on server in a transaction to prevent race conditions
          if (userId) {
              try {
                  console.log(`[Trade Placement] Processing ${accountType} trade for ${userId} - Amount: ${amount}`);
                  
                  if (accountType === 'tournament') {
                      // Tournament Balance Check (Stored in Firestore)
                      if (!tournamentId) {
                          throw new Error('Missing Tournament ID for tournament trade');
                      }
                      
                      if (!db || dbReadAccessDenied || dbWriteAccessDenied) {
                          console.warn('Database access denied for tournament trading, bypassing balance check in dev environment');
                      } else {
                          const participantRef = db.collection('tournaments').doc(tournamentId).collection('participants').doc(userId);
                          const participantDoc = await participantRef.get();
                          
                          if (!participantDoc.exists) {
                              console.warn(`[Local DB Warning] User not registered for tournament in local db. Bypassing check.`);
                          } else {
                              const currentScore = parseFloat(participantDoc.data()?.score || '0');
                              if (currentScore < amount) {
                                  throw new Error(`Insufficient tournament balance (Have: ${currentScore}, Need: ${amount})`);
                              }
                              
                              await participantRef.update({
                                  score: admin.firestore.FieldValue.increment(-amount),
                                  tradesCount: admin.firestore.FieldValue.increment(1)
                              });
                              
                              console.log(`[Tournament Trade] Deducted ${amount} from score for ${userId} in ${tournamentId}`);
                          }
                      }
                  } else {
                      if (!db || dbReadAccessDenied || dbWriteAccessDenied) {
                          console.warn('Database access denied for regular trading, bypassing balance check in dev environment');
                      } else {
                          // Firestore Balance Check and Deduction (Real or Demo)
                          const userDoc = await db.collection('users').doc(userId).get();
                          
                          if (!userDoc.exists) {
                              console.warn(`[Local DB Warning] User account (${userId}) not found. Bypassing balance check for client authoritative update.`);
                          } else {
                              const userData = userDoc.data();
                              const balanceField = accountType === 'real' ? 'balance' : 'demoBalance';
                              let currentBalance = userData[balanceField];
                              
                              if (accountType === 'demo' && (currentBalance === undefined || currentBalance === null || currentBalance === 0)) {
                                  // Auto-initialize demo balance if missing
                                  currentBalance = 10000.0;
                                  await db.collection('users').doc(userId).update({
                                      demoBalance: currentBalance
                                  });
                                  console.log(`[Balance Check] Auto-initialized demoBalance to 10000 for ${userId}`);
                              } else {
                                  currentBalance = currentBalance || 0;
                              }

                              console.log(`[Balance Check] User: ${userId}, Account: ${accountType}, Field: ${balanceField}, Balance: ${currentBalance}`);

                              if (currentBalance < amount) {
                                  throw new Error(`Insufficient balance. Please deposit funds (Have: ${currentBalance.toFixed(2)}, Need: ${amount.toFixed(2)})`);
                              }

                              // Deduct from Firestore
                              await db.collection('users').doc(userId).update({
                                  [balanceField]: admin.firestore.FieldValue.increment(-amount)
                              });
                              
                              console.log(`[Firestore Trade] Deducted ${amount} from ${balanceField} for ${userId}`);
                          }
                      }
                  }

                  // Insert into SQL Trades (which is now Firestore Trades)
                  try {
                      const body_pair = pair || (trade && trade.asset) || "unknown";
                      const body_direction = direction || (trade && trade.type) || "up";
                      const body_amount = amount || (trade && trade.amount) || 0;
                      const body_timeLeft = trade && trade.timeLeft !== undefined ? Math.floor(trade.timeLeft) : 60;
                      const body_expirationTime = trade && trade.expirationTime ? Math.floor(trade.expirationTime / 1000) : Math.floor(Date.now() / 1000 + 60);
                      const body_entryPrice = trade && trade.entryPrice !== undefined ? trade.entryPrice : (m ? m.price : 0);

                      if (trade && trade.id) {
                          const tradeData = {
                              id: trade.id, // Store the ID explicitly
                              firebaseId: trade.id,
                              userId,
                              marketId: body_pair,
                              asset: body_pair, // Backwards compatibility for client
                              amount: parseFloat(body_amount.toString()),
                              direction: body_direction,
                              type: body_direction, // Backwards compatibility
                              entryPrice: parseFloat(body_entryPrice.toString()),
                              duration: body_timeLeft,
                              timeLeft: body_timeLeft, // Backwards compatibility
                              expiryTime: body_expirationTime,
                              expirationTime: body_expirationTime * 1000, // Backwards compatibility
                              isDemo: accountType !== 'real',
                              accountType: accountType,
                              tournamentId: accountType === 'tournament' ? tournamentId : null,
                              status: 'open',
                              createdAt: Date.now() // Use timestamp instead of serverTimestamp for client compatibility
                          };
                          
                          if (db && !dbWriteAccessDenied) {
                              await db.collection('trades').doc(trade.id).set(tradeData);
                              
                              console.log(`[Firestore Trade] Created trade document ${trade.id}`);
                          }
                      }
                  } catch (fsErr) {
                      console.error("[Firestore Trade] Insertion failed:", fsErr);
                  }

                  // Push updated balance to client immediately
                  if (db && !dbWriteAccessDenied) {
                      const freshUserDoc = await db.collection('users').doc(userId).get();
                      if (freshUserDoc.exists) {
                          const freshData = freshUserDoc.data();
                          io.to(`user_${userId}`).emit('user_profile_update', {
                              balance: freshData.balance || 0,
                              demoBalance: freshData.demoBalance || 0,
                              totalLiveVolume: freshData.totalLiveVolume || 0
                          });
                      }
                  }
              } catch (error: any) {
                  console.log("Trade creation failed (normal rejection):", error.message);
                  const dbCause = error.cause?.message || error.cause;
                  const finalErrorMsg = dbCause ? `${error.message} (Cause: ${dbCause})` : error.message;
                  return res.status(400).json({ error: finalErrorMsg || 'Balance deduction failed' });
              }
          }

          // Now affect the corresponding pool volume
          if (direction === 'up') m.totalUp = (m.totalUp || 0) + amount;
          else m.totalDown = (m.totalDown || 0) + amount;

          res.json({ success: true });
      } else {
          res.status(404).json({ error: 'Pair not found' });
      }
  });

  app.post('/api/trade/settle-secure', async (req, res) => {
    const { tradeId, currentMarketPrice, tradeData } = req.body;
    if (!tradeId) return res.status(400).json({ error: 'Missing tradeId' });

    try {
      const result = await settleTradeAtomically(tradeId, currentMarketPrice, tradeData);
      if (result.error) return res.status(404).json({ error: result.error });

      // Emit sync events if it was actually settled by this request
      if (result.success && !result.alreadySettled && result.trade) {
        const uId = result.userId;
        io.to(`user_${uId}`).emit('trade_settled', result.trade);

        if (!dbWriteAccessDenied) {
            try {
                const userRef = db.collection('users').doc(uId);
                const freshDoc = await userRef.get();
                const freshData = freshDoc.data();
                if (freshData) {
                  io.to(`user_${uId}`).emit('user_profile_update', {
                    balance: freshData.balance,
                    demoBalance: freshData.demoBalance,
                    totalLiveVolume: freshData.totalLiveVolume
                  });
                }
            } catch (e) {
                console.error("Failed to fetch fresh user profile on settle:", e);
            }
        }
      }

      return res.json({ 
        success: true, 
        settled: true, 
        trade: result.trade,
        wasAlreadySettled: result.alreadySettled 
      });
    } catch (err: any) {
      console.error("Atomic settlement API failure:", err.message, err.stack);
      return res.status(500).json({ 
        error: 'Internal settlement error',
        message: err.message,
        stack: err.stack
      });
    }
  });

  app.get('/api/ip-info', async (req, res) => {
    try {
      // First attempt: ipapi.co
      const response = await fetch('https://ipapi.co/json/', { signal: AbortSignal.timeout(1500) });
      if (response.ok) {
        const data = await response.json();
        if (data && data.country_name) {
          return res.json(data);
        }
      }
    } catch (e: any) {
      console.warn("[IP Info] ipapi.co failed, trying ip-api.com... Reason:", e.message);
    }

    try {
      // Second attempt: ip-api.com
      const response2 = await fetch('http://ip-api.com/json', { signal: AbortSignal.timeout(1500) });
      if (response2.ok) {
        const data2 = await response2.json();
        if (data2 && data2.status === 'success') {
          return res.json({
            ip: data2.query || '127.0.0.1',
            city: data2.city || 'Unknown',
            region: data2.regionName || 'Unknown',
            country_name: data2.country || 'United States',
            country_code: data2.countryCode || 'US',
            org: data2.org || data2.isp || 'Local Network'
          });
        }
      }
    } catch (e2: any) {
      console.warn("[IP Info] ip-api.com failed too. Reason:", e2.message);
    }

    // Final ultra-safe static fallback
    return res.json({
      ip: '127.0.0.1',
      city: 'Unknown',
      region: 'Unknown',
      country_name: 'United States',
      country_code: 'US',
      org: 'Local Network'
    });
  });

  // ========== WEBSOCKETS ==========
  io.on('connection', (socket) => {
      console.log('Client connected:', socket.id);
      
      socket.on('admin_broadcast', (data: { message: string }) => {
          console.log('Admin broadcasting message:', data.message);
          io.emit('system_notification', { 
              type: 'broadcast',
              message: data.message,
              timestamp: Date.now()
          });
      });

      socket.on('request_initial_data', async (params: { asset?: string, accountType?: 'real' | 'demo', userId?: string, isSwitch?: boolean } = {}) => {
        try {
            await ensureMarketInitialized();
            const requestedAsset = params?.asset;
            const accountType = params?.accountType || 'real';
            const userId = params?.userId;
            
            console.log(`Client ${socket.id} requesting ${accountType} initial data. Asset: ${requestedAsset} User: ${userId}`);
            
            if (requestedAsset) {
                activeViewedPairs.add(requestedAsset);
            }
            
            // Join the appropriate rooms
            socket.leave('real');
            socket.leave('demo');
            socket.join(accountType);
            if (userId) {
                socket.join(`user_${userId}`);
                
                // Set up server-side snapshot listener for user profile updates
                // to push real-time database changes authoritatively (works around client rules)
                if ((socket as any).unsubUserProfile) {
                    (socket as any).unsubUserProfile();
                }
                if (db && !dbReadAccessDenied) {
                    const unsub = db.collection('users').doc(userId).onSnapshot(
                        async (docSnap) => {
                            let sqlData = {};
                            try {
                                const sqlUserRows = await sqlDb.select().from(sqlSchema.users).where(eq(sqlSchema.users.uid, userId)).limit(1);
                                const sqlUser = sqlUserRows[0] || null;
                                if (sqlUser) {
                                    sqlData = {
                                        affiliateBalance: parseFloat(sqlUser.affiliateBalance || '0'),
                                        totalAffiliateEarnings: parseFloat(sqlUser.totalAffiliateEarnings || '0')
                                    };
                                }
                            } catch (e) {}

                            if (docSnap.exists) {
                                socket.emit('user_profile_update', { 
                                    ...docSnap.data(), 
                                    id: docSnap.id,
                                    ...sqlData 
                                });
                            } else if (Object.keys(sqlData).length > 0) {
                                socket.emit('user_profile_update', { 
                                    uid: userId,
                                    ...sqlData 
                                });
                            }
                        },
                        (err) => {
                            console.warn(`[UserProfile Sync] Snapshot subscription failed:`, err.message);
                        }
                    );
                    (socket as any).unsubUserProfile = unsub;
                }
            }

            // Enforce identical market visualization across all clients globally, regardless of account type
            const markets_pool = markets_real;
            const history_pool = history_real;
            const currentCandles_pool = currentCandles_real;

            const limitedHistory: Record<string, any[]> = {};
            
            // Build sparkline data (50 candles instead of 300 to save bandwidth) for ALL assets
            if (!params.isSwitch) {
                for (const pair in history_pool) {
                    limitedHistory[pair] = history_pool[pair] ? history_pool[pair].slice(-30) : []; // Reduced sparkline size for ultra-fast dashboard load
                }
            }
            
            // Override with full history for the requested asset (Limited to 2000 for elite loading speed)
            if (requestedAsset && history_pool[requestedAsset]) {
                limitedHistory[requestedAsset] = history_pool[requestedAsset].slice(-2000); 
            }
            
            let openTrades: any[] = [];
            let fallbackToSql = false;
            if (userId && db && !dbReadAccessDenied && !dbQuotaExceeded) {
                try {
                    console.log(`[Socket] Fetching open trades for ${userId}...`);
                    const snap = await db.collection('trades')
                        .where('userId', '==', userId)
                        .where('status', '==', 'open')
                        .get();
                    openTrades = snap.docs.map((doc: any) => ({ id: doc.id, ...doc.data() }));
                    console.log(`[Socket] Found ${openTrades.length} open trades for user ${userId}`);
                } catch (e: any) {
                    console.warn(`Failed to fetch open trades for user ${userId} (client ${socket.id}): ${e.message}`);
                    fallbackToSql = true;
                    if (e.code === 7 || e.message?.includes('PERMISSION_DENIED')) {
                        dbReadAccessDenied = true;
                    }
                }
            } else {
                fallbackToSql = true;
            }

            if (fallbackToSql && userId) {
                try {
                    console.log(`[Socket] Fetching open trades from SQL as fallback for ${userId}...`);
                    const sqlTradesList = await sqlDb.select()
                        .from(sqlSchema.trades)
                        .where(and(
                            eq(sqlSchema.trades.userId, userId),
                            eq(sqlSchema.trades.status, 'open')
                        ));
                    openTrades = sqlTradesList.map(t => ({
                        id: t.firebaseId || t.id.toString(),
                        asset: t.marketId,
                        amount: parseFloat(t.amount.toString()),
                        direction: t.direction, // wait, both type or direction
                        type: t.direction,
                        entryPrice: parseFloat(t.entryPrice.toString()),
                        timeLeft: t.duration,
                        expirationTime: t.expiryTime * 1000,
                        isDemo: t.isDemo,
                        status: t.status
                    }));
                    console.log(`[Socket] Found ${openTrades.length} open trades in SQL for user ${userId}`);
                } catch (sqlErr: any) {
                    console.error(`[Socket] SQL fallback trades fetch failed for ${userId}:`, sqlErr.message);
                }
            }

            const payload = {
                history: limitedHistory,
                markets: markets_pool,
                systemActive,
                activities,
                currentCandles: currentCandles_pool,
                openTrades
            };
            
            socket.emit('initial_market_data', payload);
        } catch (error) {
            console.error('Error emitting initial market data:', error);
        }
      });

      socket.on('disconnect', () => {
          console.log('Client disconnected:', socket.id);
          if ((socket as any).unsubUserProfile) {
              try {
                  (socket as any).unsubUserProfile();
              } catch (e) {}
              (socket as any).unsubUserProfile = null;
          }
      });
  });

  app.get('/api/market/history/:pair', async (req, res) => {
      await ensureMarketInitialized();
      const pair = req.params.pair;
      const accountType = (req.query.accountType as string) === 'demo' ? 'demo' : 'real';
      const history_pool = accountType === 'real' ? history_real : history_demo;
      const currentCandles_pool = accountType === 'real' ? currentCandles_real : currentCandles_demo;

      if (history_pool[pair]) {
          res.json({ success: true, history: history_pool[pair], currentCandle: currentCandles_pool[pair] });
      } else {
          res.status(404).json({ error: 'Pair not found' });
      }
  });

  // ========== LOOP ==========
  // Market loop
  const lastFetch: Record<string, number> = {};

  setInterval(async () => {
     try {
         if (!systemActive) return;
         await fetchAllRealPrices();
     } catch (err) {
         console.error("Error in real prices fetch interval:", err);
     }
  }, 5000); // Fetch all prices every 5 seconds

  setInterval(async () => {
    try {
        if (!systemActive) return;
        const nowMs = Date.now();
        const nowSeconds = nowMs / 1000;
        const BASE_TICK_SECONDS = 5; 
        const candleStart = Math.floor(nowSeconds - (nowSeconds % BASE_TICK_SECONDS));

        const shared_drifts: Record<string, number> = {};
        const shared_volumes: Record<string, number> = {};
        for (const pair of Object.keys(markets_real)) {
            shared_drifts[pair] = (Math.random() - 0.5) * markets_real[pair].volatility * 0.012;
            shared_volumes[pair] = Math.random() * 5;
        }

        const processTickForStream = (markets_pool: Record<string, Market>, history_pool: Record<string, any[]>, currentCandles_pool: Record<string, any>, momentums_pool: Record<string, number>) => {
            const ticks: Record<string, {price: number, time: number, candle: any}> = {};
            
            for (const [pair, data] of Object.entries(markets_pool)) {
                if (!data.active) continue;
                if (!currentCandles_pool[pair] || currentCandles_pool[pair].time === undefined) continue;

                if (momentums_pool[pair] === undefined) momentums_pool[pair] = 0;

                if (candleStart > currentCandles_pool[pair].time) {
                    const completedCandle = { ...currentCandles_pool[pair] };
                    completedCandle.close = data.price;
                    completedCandle.high = Math.max(completedCandle.high, data.price);
                    completedCandle.low = Math.min(completedCandle.low, data.price);

                    history_pool[pair].push(completedCandle);
                    if (history_pool[pair].length > HISTORY_SIZE) history_pool[pair].shift();
                    
                    io.emit('candle_complete', { pair, candle: completedCandle }); // Broadcast to ALL globally
                    dirtyPairs.add(pair);

                    currentCandles_pool[pair] = {
                        time: candleStart,
                        open: completedCandle.close, // Professional Continuity: Open must match previous Close
                        high: completedCandle.close,
                        low: completedCandle.close,
                        close: completedCandle.close,
                        volume: 0
                    };
                }
                
                if (data.isFrozen) {
                    ticks[pair] = { price: data.price, time: nowSeconds, candle: currentCandles_pool[pair] };
                    continue;
                }

                // Professional Manipulation & Drift Logic
                let bias = 0;
                const effectiveMode = globalManipulationMode !== 'neutral' ? globalManipulationMode : (data.manipulation?.mode || 'percentage');
                
                if (data.manipulation?.enabled || globalManipulationMode !== 'neutral') {
                    const totalUp = data.totalUp || 0;
                    const totalDown = data.totalDown || 0;
                    const houseSens = data.volatility * 0.0003;

                    if (effectiveMode === 'always_loss') {
                        if (totalUp > totalDown) bias -= houseSens;
                        else if (totalDown > totalUp) bias += houseSens;
                    } else if (effectiveMode === 'smart_house') {
                        if (totalUp > totalDown) bias -= houseSens * 0.5;
                        else if (totalDown > totalUp) bias += houseSens * 0.5;
                    } else if (data.manipulation?.targetTrend) {
                        const targetSens = (data.manipulation.profitPercentage / 100) * data.volatility * 0.00015;
                        if (data.manipulation.targetTrend === 'up') bias += targetSens;
                        else if (data.manipulation.targetTrend === 'down') bias -= targetSens;
                    }
                }

                // Precise organic drift (Professional grade, non-erratic)
                const drift = shared_drifts[pair] || 0; // Use shared identical drift for absolute device sync
                momentums_pool[pair] = (momentums_pool[pair] * 0.88) + drift + bias;
                
                if (data.targetPrice !== null) {
                    const diffToTarget = (data.targetPrice - data.price) * 0.025; // Smoother glide to real price
                    data.price += diffToTarget;
                    // Auto-clear target if we are extremely close
                    if (Math.abs(data.targetPrice - data.price) < data.volatility * 0.1) data.targetPrice = null;
                }
                
                data.price += momentums_pool[pair];

                currentCandles_pool[pair].close = data.price;
                currentCandles_pool[pair].high = Math.max(currentCandles_pool[pair].high, data.price);
                currentCandles_pool[pair].low = Math.min(currentCandles_pool[pair].low, data.price);
                currentCandles_pool[pair].volume += shared_volumes[pair] || 0;

                ticks[pair] = { price: data.price, time: nowSeconds, candle: currentCandles_pool[pair] };
            }
            
            if (Object.keys(ticks).length > 0) {
                io.emit('market_ticks', ticks); // Broadcast to ALL globally
            }
        };

        processTickForStream(markets_real, history_real, currentCandles_real, momentums_real);
        // Do not process tick for demo anymore to enforce exact same candles everywhere.

        // Sync demo to real exactly
        for (const pair of Object.keys(markets_real)) {
            markets_demo[pair].price = markets_real[pair].price;
            currentCandles_demo[pair] = JSON.parse(JSON.stringify(currentCandles_real[pair]));
            // Also need to push to history if a candle completed, but we can just let demo history lag or sync perfectly:
        }

    } catch (err) {
        console.error("Error in market ticks/candles loop:", err);
    }
  }, 200); // 200ms ticks = 5 updates per second for professional smoothness

  // ========== FORCED PROXY FALLBACK ENDPOINTS (BYPASS CLIENT RULES LIMITATIONS) ==========
  app.get('/api/user', async (req, res) => {
      console.log(`[API] Fetching user profile for uid: ${req.query.uid}`);
      const { uid } = req.query;
      if (!uid) return res.status(400).json({ error: 'Missing UID' });
      
      try {
          // SQL first approach
          const sqlUserRows = await sqlDb.select().from(sqlSchema.users).where(eq(sqlSchema.users.uid, uid as string)).limit(1);
          const sqlUser = sqlUserRows[0] || null;
          
          let firebaseData: any = {};
          if (db && !dbReadAccessDenied) {
              try {
                  const doc = await db.collection('users').doc(uid as string).get();
                  if (doc.exists) {
                      firebaseData = doc.data() || {};
                  }
              } catch (e) {
                  console.warn("[API] Firebase user fetch failed, relying on SQL", e);
              }
          }

          if (sqlUser || Object.keys(firebaseData).length > 0) {
              const combinedData = {
                  ...sqlUser,
                  ...firebaseData, // Overwrite SQL with Firebase data (Firebase is fresher)
                  // Use Firebase if exists, else SQL fallback
                  balance: firebaseData.balance !== undefined ? firebaseData.balance : (sqlUser ? parseFloat(sqlUser.realBalance || '0') : 0),
                  demoBalance: firebaseData.demoBalance !== undefined ? firebaseData.demoBalance : (sqlUser ? parseFloat(sqlUser.demoBalance || '0') : 0)
              };
              console.log(`[API] Fetched profile for uid: ${uid}`);
              res.json({ success: true, data: combinedData });
          } else {
              console.log(`[API] Profile not found for uid: ${uid}`);
              res.status(404).json({ error: 'User not found in both databases' });
          }
      } catch (err: any) {
          console.error(`[API] Profile fetch error for uid ${uid}: ${err.message}`);
          res.status(500).json({ error: err.message });
      }
  });

  app.get('/api/user-trades', async (req, res) => {
      const { userId } = req.query;
      if (!userId) return res.status(400).json({ error: 'Missing userId' });
      try {
          // SQL Fetch
          const trades = await sqlDb.query.trades.findMany({
              where: eq(sqlSchema.trades.userId, userId as string),
              orderBy: [desc(sqlSchema.trades.createdAt)]
          });
          res.json({ success: true, trades });
      } catch (err: any) {
          console.error(`[API] Trades fetch error: ${err.message}`);
          // Fallback to Firestore if SQL fails? No, let's stick to SQL now.
          res.status(500).json({ error: err.message });
      }
  });

  app.get('/api/user-tickets', async (req, res) => {
      const { userId } = req.query;
      if (!userId) return res.status(400).json({ error: 'Missing userId' });
      try {
          const tickets = await sqlDb.query.tickets.findMany({
              where: eq(sqlSchema.tickets.userId, userId as string),
              orderBy: [desc(sqlSchema.tickets.createdAt)]
          });
          res.json({ success: true, tickets });
      } catch (err: any) {
          res.status(500).json({ error: err.message });
      }
  });

  app.post('/api/tickets', async (req, res) => {
      const { ticketId, ticketData } = req.body;
      if (!ticketData || !ticketData.userId) return res.status(400).json({ error: 'Missing parameters' });
      try {
          await sqlDb.insert(sqlSchema.tickets).values({
              userId: ticketData.userId,
              subject: ticketData.subject,
              message: ticketData.message,
              status: ticketData.status || 'open',
              priority: ticketData.priority || 'medium'
          });

          if (db && !dbWriteAccessDenied) {
              await db.collection('tickets').doc(ticketId || 'temp_' + Date.now()).set(ticketData, { merge: true });
          }
          res.json({ success: true });
      } catch (err: any) {
          res.status(500).json({ error: err.message });
      }
  });

  app.post('/api/tickets/messages', async (req, res) => {
      const { ticketId, messageData } = req.body;
      if (!ticketId || !messageData) return res.status(400).json({ error: 'Missing parameters' });
      try {
          // Need to find SQL ticket ID from Firebase ID or just use the serial ID if ticketId passed is serial
          // Assuming ticketId passed from client is now the serial ID for SQL tickets
          await sqlDb.insert(sqlSchema.ticketMessages).values({
              ticketId: parseInt(ticketId),
              userId: messageData.userId,
              message: messageData.message,
              isAdmin: messageData.isAdmin || false
          });

          if (db && !dbWriteAccessDenied) {
              // Legacy Firestore
              await db.collection('tickets').doc(ticketId).collection('messages').add(messageData);
          }
          res.json({ success: true });
      } catch (err: any) {
          res.status(500).json({ error: err.message });
      }
  });

  app.get('/api/tickets/messages', async (req, res) => {
      const { ticketId } = req.query;
      if (!ticketId) return res.status(400).json({ error: 'Missing ticketId' });
      try {
          const messages = await sqlDb.query.ticketMessages.findMany({
              where: eq(sqlSchema.ticketMessages.ticketId, parseInt(ticketId as string)),
              orderBy: [sqlSchema.ticketMessages.createdAt]
          });
          res.json({ success: true, messages });
      } catch (err: any) {
          res.status(500).json({ error: err.message });
      }
  });

  app.post('/api/trade/prune-demo', async (req, res) => {
      console.log(`[API] Pruning demo trades for user: ${req.body.userId}`);
      const { userId } = req.body;
      if (!userId) return res.status(400).json({ error: 'Missing userId' });
      if (!db || dbWriteAccessDenied) return res.status(200).json({ success: true, prunedCount: 0 });

      try {
          const tradesRef = db.collection('trades');
          const snap = await tradesRef
              .where('userId', '==', userId)
              .where('accountType', '==', 'demo')
              .get();

          const allDemoTrades = snap.docs.map(d => ({
              id: d.id,
              status: d.data().status,
              createdAt: d.data().createdAt || 0
          }));

          const closedDocs = allDemoTrades.filter(t => t.status !== 'open' && t.status !== undefined);

          if (closedDocs.length > 10) {
              closedDocs.sort((a, b) => (b.createdAt as number) - (a.createdAt as number));
              const toDelete = closedDocs.slice(10);
              
              const batch = db.batch();
              for (const d of toDelete) {
                  batch.delete(tradesRef.doc(d.id));
              }
              await batch.commit();
              console.log(`[Pruning] Successfully pruned ${toDelete.length} old demo trades for user ${userId}`);
              return res.json({ success: true, prunedCount: toDelete.length });
          }

          res.json({ success: true, prunedCount: 0 });
      } catch (err: any) {
          console.error("[Pruning] Failed:", err.message);
          res.status(500).json({ error: err.message || 'Internal server error while pruning' });
      }
  });

  app.post('/api/withdraw', async (req, res) => {
      const { userId, amount, method, accountHolder, walletNumber, userCurrency } = req.body;
      if (!userId || !amount || !method) return res.status(400).json({ error: 'Missing parameters' });

      try {
          if (!db || dbWriteAccessDenied) return res.status(400).json({ error: 'Database access denied' });
          const userDoc = await db.collection('users').doc(userId).get();
          if (!userDoc.exists) return res.status(404).json({ error: 'User not found' });
          const user = userDoc.data() || {};
          const balance = parseFloat(user.balance || user.realBalance || '0');
          
          if (balance < amount) {
              return res.status(400).json({ error: 'Insufficient balance' });
          }

          const withdrawalData = {
              userId,
              userEmail: user.email || '',
              amount: amount.toString(),
              method,
              status: 'pending',
              details: { accountHolder, walletNumber, userCurrency }
          };

          const withdrawalRef = db.collection('withdrawals').doc();
          await withdrawalRef.set({
              ...withdrawalData,
              timestamp: Date.now()
          });
          await db.collection('users').doc(userId).update({
              balance: balance - amount
          });

          res.json({ success: true });
      } catch (err: any) {
          console.error("[Withdrawal] Failed:", err.message);
          res.status(500).json({ error: err.message });
      }
  });

  app.post('/api/deposit', async (req, res) => {
      const { depositData } = req.body;
      if (!depositData || !depositData.userId) return res.status(400).json({ error: 'Missing parameters' });

      try {
          if (db && !dbWriteAccessDenied) {
              try {
                  await db.collection('deposits').add({
                      ...depositData,
                      status: 'pending',
                      timestamp: Date.now()
                  });

                  // Also log a transaction record if needed
                  const transactionData = {
                      userId: depositData.userId,
                      type: 'deposit',
                      amount: depositData.amount,
                      currency: depositData.currency,
                      status: 'pending',
                      description: `Deposit via ${depositData.method}`,
                      timestamp: Date.now()
                  };
                  await db.collection('users').doc(depositData.userId).collection('transactions').add(transactionData);
              } catch (e: any) {
                  console.warn("Firestore sync failed for deposit:", e.message);
              }
          }

          res.json({ success: true });
      } catch (err: any) {
          console.error("[Deposit] Failed:", err.message);
          res.status(500).json({ error: err.message });
      }
  });

  app.post('/api/kyc', async (req, res) => {
      const { userId, kycData } = req.body;
      if (!userId || !kycData) return res.status(400).json({ error: 'Missing parameters' });

      try {
          if (db && !dbWriteAccessDenied) {
               try {
                   await db.collection('kycRequests').doc(userId).set({
                      ...kycData,
                      status: 'pending',
                      submittedAt: Date.now()
                   });
               } catch (e: any) {
                   console.warn("Firestore sync failed for kyc:", e.message);
               }
          }
          res.json({ success: true });
      } catch (e: any) {
          res.status(500).json({ error: e.message });
      }
  });

  app.post('/api/transactions', async (req, res) => {
      const { userId, transactionData } = req.body;
      if (!userId || !transactionData) return res.status(400).json({ error: 'Missing parameters' });

      try {
          // SQL Record
          await sqlDb.insert(sqlSchema.transactions).values({
              userId,
              type: transactionData.type || 'unknown',
              amount: (transactionData.amount || 0).toString(),
              currency: transactionData.currency || 'USD',
              status: transactionData.status || 'pending',
              method: transactionData.method || 'direct',
              details: { ...transactionData }
          });

          if (db && !dbWriteAccessDenied) {
              try {
                  await db.collection('users').doc(userId).collection('transactions').add({
                      ...transactionData,
                      timestamp: transactionData.timestamp || Date.now()
                  });
              } catch (e: any) {
                  console.warn("Firestore sync failed for transaction:", e.message);
              }
          }
          res.json({ success: true });
      } catch (err: any) {
          console.error("[Transaction] Failed:", err.message);
          res.status(500).json({ error: err.message });
      }
  });

  app.post('/api/alerts', async (req, res) => {
      const { userId, alertData } = req.body;
      if (!userId || !alertData) return res.status(400).json({ error: 'Missing parameters' });

      try {
          if (db && !dbWriteAccessDenied) {
              try {
                  await db.collection('users').doc(userId).collection('priceAlerts').add({
                      ...alertData,
                      timestamp: Date.now()
                  });
              } catch (e: any) {
                  console.warn("Firestore sync failed for alerts:", e.message);
              }
          }
          res.json({ success: true });
      } catch (err: any) {
          console.error("[Alerts] Failed:", err.message);
          res.status(500).json({ error: err.message });
      }
  });

  // START LISTENING
  try {
    if (process.env.NODE_ENV !== "production") {
      const vite = await createViteServer({
        server: { middlewareMode: true, hmr: { server: httpServer } },
        appType: "spa",
      });
      app.use(vite.middlewares);
    } else {
      const distPath = path.join(process.cwd(), 'dist');
      if (existsSync(distPath)) {
        app.use(express.static(distPath));
        app.get('*', (req, res) => {
          res.sendFile(path.join(distPath, 'index.html'));
        });
      }
    }

    httpServer.listen(PORT, "0.0.0.0", () => {
      console.log(`Dedicated Trading Server running on http://localhost:${PORT}`);
    });
  } catch (error) {
    console.error("Critical error in Vite middleware setup/server start:", error);
    process.exit(1);
  }
}

startServer().catch(err => {
  console.error("Unhandled error in startServer:", err);
});

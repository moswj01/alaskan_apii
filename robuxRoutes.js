// Robux Sender bridge
// ส่งต่อคำขอไปยังบริการ robux-sender โดยเก็บ ROBUX_SENDER_TOKEN ไว้ฝั่งเซิร์ฟเวอร์เท่านั้น
//   /api/robux/...         สำหรับแอดมิน (ต้องมี JWT)
//   /api/robux/public/...  สำหรับลูกค้า (ไม่ต้องล็อกอิน) ออเดอร์ที่สร้างจะ "รออนุมัติ" เสมอ
const crypto = require('crypto');
const express = require('express');
const { authenticateToken } = require('./auth');

const USERNAME_RE = /^[A-Za-z0-9_]{3,20}$/;

function createRobuxRoutes(env = process.env) {
  const router = express.Router();
  const baseUrl = (env.ROBUX_SENDER_URL || '').replace(/\/$/, '');
  const token = env.ROBUX_SENDER_TOKEN || '';
  const publicEnabled = env.ROBUX_PUBLIC_ORDERS === 'true';
  const publicMax = Number(env.ROBUX_PUBLIC_MAX_AMOUNT) || 5000;
  const pricePerRobux = Number(env.ROBUX_PRICE_PER_ROBUX) || null;
  const allowedRoles = (env.ROBUX_ALLOWED_ROLES || '').split(',').map((r) => r.trim()).filter(Boolean);

  // เรียก robux-sender แล้วคืน { status, data }
  async function call(path, { method = 'GET', body } = {}) {
    if (!baseUrl || !token) {
      return { status: 503, data: { error: 'ยังไม่ได้ตั้งค่า ROBUX_SENDER_URL / ROBUX_SENDER_TOKEN' } };
    }
    try {
      const res = await fetch(baseUrl + path, {
        method,
        headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(30000),
      });
      const data = await res.json().catch(() => ({}));
      // 401 จาก robux-sender คือโทเคนฝั่งเซิร์ฟเวอร์ผิด ไม่ใช่ผู้ใช้หมดสิทธิ์
      if (res.status === 401) return { status: 502, data: { error: 'ROBUX_SENDER_TOKEN ไม่ถูกต้อง' } };
      return { status: res.status, data };
    } catch (err) {
      return { status: 502, data: { error: 'เชื่อมต่อบริการส่ง Robux ไม่ได้' } };
    }
  }
  const relay = (res, result) => res.status(result.status).json(result.data);
  const query = (params) => {
    const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined && v !== '')).toString();
    return qs ? `?${qs}` : '';
  };

  // จำกัดจำนวนคำขอต่อ IP แบบง่าย (เก็บในหน่วยความจำ)
  function rateLimit(max, windowMs) {
    const hits = new Map();
    return (req, res, next) => {
      const now = Date.now();
      // หลัง reverse proxy ทุกคำขอมี req.ip เดียวกัน จึงใช้ IP ตัวท้ายสุดของ X-Forwarded-For (ตัวที่ proxy เติมให้)
      const forwarded = String(req.headers['x-forwarded-for'] || '').split(',').pop().trim();
      const ip = forwarded || req.ip;
      const recent = (hits.get(ip) || []).filter((t) => now - t < windowMs);
      if (recent.length >= max) return res.status(429).json({ error: 'ทำรายการถี่เกินไป กรุณารอสักครู่' });
      recent.push(now);
      hits.set(ip, recent);
      if (hits.size > 5000) hits.clear();
      next();
    };
  }

  // ---------- ลูกค้า (ไม่ต้องล็อกอิน) ----------
  const pub = express.Router();
  pub.use((req, res, next) => (publicEnabled ? next() : res.status(404).json({ error: 'ปิดรับออเดอร์อยู่' })));

  const publicOrder = (order) => ({
    reference: order.reference,
    username: order.username,
    amount: order.amount,
    status: order.status,
    created_at: order.created_at,
  });

  pub.get('/config', (req, res) => res.json({ enabled: true, maxAmount: publicMax, pricePerRobux }));

  pub.get('/check', rateLimit(20, 10 * 60 * 1000), async (req, res) => {
    const username = String(req.query.username || '').replace(/^@/, '');
    const amount = Number(req.query.amount);
    if (!USERNAME_RE.test(username)) return res.status(400).json({ error: 'username ไม่ถูกต้อง' });
    if (!Number.isInteger(amount) || amount < 1 || amount > publicMax) {
      return res.status(400).json({ error: `จำนวนต้องอยู่ระหว่าง 1 - ${publicMax}` });
    }
    const result = await call(`/api/check${query({ username, amount })}`);
    if (result.status !== 200) return relay(res, result);
    const d = result.data;
    res.json({
      found: d.found,
      username: d.user ? d.user.name : undefined,
      method: d.method,
      ready: Boolean(d.ready),
      eligibility: d.eligibility,
      friendStatus: d.friendStatus,
      requiredPrice: d.requiredPrice,
    });
  });

  pub.post('/orders', rateLimit(5, 60 * 60 * 1000), async (req, res) => {
    const body = req.body || {};
    const username = String(body.username || '').trim().replace(/^@/, '');
    const amount = Number(body.amount);
    const contact = String(body.contact || '').trim();
    if (!USERNAME_RE.test(username)) return res.status(400).json({ error: 'username ไม่ถูกต้อง' });
    if (!Number.isInteger(amount) || amount < 1 || amount > publicMax) {
      return res.status(400).json({ error: `จำนวนต้องอยู่ระหว่าง 1 - ${publicMax}` });
    }
    if (contact.length < 3 || contact.length > 200) {
      return res.status(400).json({ error: 'กรุณากรอกช่องทางติดต่อ (3-200 ตัวอักษร)' });
    }
    const result = await call('/api/orders', {
      method: 'POST',
      // hold: true เสมอ — ออเดอร์จากลูกค้าจะไม่ถูกส่งจนกว่าแอดมินจะอนุมัติ
      body: { username, amount, hold: true, note: `ลูกค้า: ${contact}`, reference: `web-${crypto.randomUUID()}` },
    });
    if (result.status >= 400) return relay(res, result);
    res.status(201).json({ order: publicOrder(result.data.order) });
  });

  pub.get('/orders/:reference', rateLimit(60, 10 * 60 * 1000), async (req, res) => {
    if (!/^web-[0-9a-f-]{36}$/.test(req.params.reference)) return res.status(404).json({ error: 'ไม่พบออเดอร์' });
    const result = await call(`/api/orders/by-reference/${req.params.reference}`);
    if (result.status !== 200) return relay(res, result);
    res.json({ order: publicOrder(result.data.order) });
  });

  router.use('/public', pub);

  // ---------- แอดมิน (ต้องมี JWT) ----------
  router.use(authenticateToken, (req, res, next) => {
    if (allowedRoles.length && !allowedRoles.includes(req.user && req.user.role)) {
      return res.status(403).json({ error: 'บัญชีนี้ไม่มีสิทธิ์ใช้เมนูส่ง Robux' });
    }
    next();
  });

  router.get('/status', async (req, res) => relay(res, await call('/api/status')));
  router.get('/check', async (req, res) => {
    const { username, amount, method } = req.query;
    relay(res, await call(`/api/check${query({ username, amount, method })}`));
  });
  router.get('/orders', async (req, res) => {
    const { status, limit } = req.query;
    relay(res, await call(`/api/orders${query({ status, limit })}`));
  });
  router.post('/orders', async (req, res) => {
    const { username, amount, method, reference, note } = req.body || {};
    const by = req.user && (req.user.email || req.user.name);
    relay(res, await call('/api/orders', {
      method: 'POST',
      body: { username, amount, method, reference, note: [note, by && `โดย ${by}`].filter(Boolean).join(' · ').slice(0, 300) || undefined },
    }));
  });
  router.get('/orders/:id', async (req, res) => {
    if (!/^\d+$/.test(req.params.id)) return res.status(404).json({ error: 'ไม่พบออเดอร์' });
    relay(res, await call(`/api/orders/${req.params.id}`));
  });
  router.post('/orders/:id/:action', async (req, res) => {
    const { id, action } = req.params;
    if (!/^\d+$/.test(id) || !['approve', 'cancel', 'retry', 'resolve'].includes(action)) {
      return res.status(404).json({ error: 'not found' });
    }
    const body = action === 'resolve' ? { status: (req.body || {}).status } : undefined;
    relay(res, await call(`/api/orders/${id}/${action}`, { method: 'POST', body }));
  });

  return router;
}

module.exports = createRobuxRoutes;

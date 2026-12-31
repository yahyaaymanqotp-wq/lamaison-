import { createClient } from '@supabase/supabase-js';
import crypto from 'node:crypto';

export const config = {
  api: { bodyParser: { sizeLimit: '6mb' } }
};

let cachedSupabase;
const SESSION_COOKIE = 'lm_admin';
const SESSION_HOURS = 8;

function getSupabase() {
  if (cachedSupabase) return cachedSupabase;
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('إعدادات Supabase ناقصة. راجع SUPABASE_URL وSUPABASE_SECRET_KEY في Vercel.');
  cachedSupabase = createClient(url, key, {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false }
  });
  return cachedSupabase;
}

function send(res, status, body, headers = {}) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  for (const [key, value] of Object.entries(headers)) res.setHeader(key, value);
  res.end(JSON.stringify(body));
}

function bodyOf(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') {
    try { return JSON.parse(req.body); } catch { return {}; }
  }
  return {};
}

function cleanText(value, max = 300) {
  return String(value ?? '').trim().slice(0, max);
}

function safeEqual(a, b) {
  const left = crypto.createHash('sha256').update(String(a)).digest();
  const right = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(left, right);
}

function cookiesOf(req) {
  const output = {};
  for (const part of String(req.headers.cookie || '').split(';')) {
    const index = part.indexOf('=');
    if (index < 0) continue;
    const key = part.slice(0, index).trim();
    try { output[key] = decodeURIComponent(part.slice(index + 1).trim()); } catch { /* ignore malformed cookie */ }
  }
  return output;
}

function sessionSecret() {
  const value = process.env.SESSION_SECRET || '';
  if (value.length < 32) throw new Error('SESSION_SECRET لازم يكون 32 حرفاً على الأقل.');
  return value;
}

function sign(value) {
  return crypto.createHmac('sha256', sessionSecret()).update(value).digest('base64url');
}

function makeSessionCookie() {
  const expiresAt = Date.now() + SESSION_HOURS * 60 * 60 * 1000;
  const payload = Buffer.from(JSON.stringify({ exp: expiresAt, nonce: crypto.randomBytes(18).toString('hex') })).toString('base64url');
  const token = `${payload}.${sign(payload)}`;
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  return `${SESSION_COOKIE}=${encodeURIComponent(token)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_HOURS * 60 * 60}${secure}`;
}

function hasAdminSession(req) {
  try {
    const token = cookiesOf(req)[SESSION_COOKIE] || '';
    const [payload, signature, extra] = token.split('.');
    if (!payload || !signature || extra) return false;
    if (!safeEqual(signature, sign(payload))) return false;
    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return Number.isFinite(decoded.exp) && decoded.exp > Date.now();
  } catch {
    return false;
  }
}

function sameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    const originHost = new URL(origin).host.toLowerCase();
    const requestHost = String(req.headers['x-forwarded-host'] || req.headers.host || '').toLowerCase();
    return originHost === requestHost;
  } catch {
    return false;
  }
}

function requireAdmin(req, res) {
  if (!hasAdminSession(req)) {
    send(res, 401, { error: 'انتهت جلسة الإدارة. سجّل الدخول مرة أخرى.' });
    return false;
  }
  return true;
}

function mapCategory(row) {
  return { id: row.id, name: row.name, description: row.description || '', createdAt: row.created_at };
}
function mapProduct(row) {
  return {
    id: row.id,
    name: row.name,
    description: row.description || '',
    price: Number(row.price),
    oldPrice: row.old_price == null ? null : Number(row.old_price),
    categoryId: row.category_id || '',
    image: row.image || '',
    stock: Number(row.stock),
    active: Boolean(row.active),
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}
function mapOrder(row) {
  return {
    id: row.id,
    number: row.number,
    customer: row.customer || {},
    items: row.items || [],
    total: Number(row.total),
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function normalizeImage(value) {
  return cleanText(value, 1200);
}
function isValidImage(value) {
  const s = String(value || '').trim();
  return !s || /^https?:\/\/[^\s]+$/i.test(s);
}
function parseOldPrice(value, price) {
  if (value === null || value === undefined || value === '') return null;
  const oldPrice = Number(value);
  if (!Number.isFinite(oldPrice) || oldPrice <= price) return undefined;
  return oldPrice;
}
function makeId(prefix) {
  return `${prefix}_${crypto.randomBytes(9).toString('hex')}`;
}
function getPath(req) {
  const url = new URL(req.url, 'https://lamaison.invalid');
  let pathname = url.pathname.replace(/\/+$/, '') || '/';
  // Vercel rewrites /api/<route> to /api?path=<route> so every endpoint uses one function.
  if (pathname === '/api') {
    const route = String(url.searchParams.get('path') || '').replace(/^\/+|\/+$/g, '');
    pathname = route ? `/api/${route}` : '/api';
  }
  return pathname;
}
function extractId(pathname, prefix) {
  const match = pathname.match(new RegExp(`^/api/admin/${prefix}/([^/]+)$`));
  if (!match) return null;
  try { return decodeURIComponent(match[1]); } catch { return null; }
}

async function apiHandler(req, res) {
  const path = getPath(req);
  const method = String(req.method || 'GET').toUpperCase();
  const db = getSupabase();

  if (method === 'GET' && path === '/api/store') {
    const [categoryResult, productResult] = await Promise.all([
      db.from('categories').select('*').order('created_at', { ascending: true }),
      db.from('products').select('*').eq('active', true).gt('stock', 0).order('created_at', { ascending: false })
    ]);
    if (categoryResult.error) throw categoryResult.error;
    if (productResult.error) throw productResult.error;
    return send(res, 200, {
      categories: (categoryResult.data || []).map(mapCategory),
      products: (productResult.data || []).map(mapProduct)
    });
  }

  if (method === 'POST' && path === '/api/orders') {
    if (!sameOrigin(req)) return send(res, 403, { error: 'الطلب مرفوض.' });
    const body = bodyOf(req);
    const customer = {
      name: cleanText(body.name, 100),
      phone: cleanText(body.phone, 30),
      address: cleanText(body.address, 500),
      notes: cleanText(body.notes, 500)
    };
    if (customer.name.length < 2 || customer.phone.length < 7 || customer.address.length < 5) {
      return send(res, 400, { error: 'من فضلك اكتب الاسم ورقم الموبايل والعنوان بشكل صحيح.' });
    }
    if (!Array.isArray(body.items) || !body.items.length || body.items.length > 50) {
      return send(res, 400, { error: 'السلة فارغة أو تحتوي على عدد غير صالح من المنتجات.' });
    }
    const items = [];
    for (const line of body.items) {
      const productId = cleanText(line.productId, 100);
      const quantity = Number(line.quantity);
      if (!productId || !Number.isInteger(quantity) || quantity < 1 || quantity > 99) {
        return send(res, 400, { error: 'بيانات أحد المنتجات في السلة غير صحيحة.' });
      }
      items.push({ productId, quantity });
    }
    const { data, error } = await db.rpc('place_la_maison_order', { p_customer: customer, p_items: items });
    if (error) {
      const message = String(error.message || 'تعذر تسجيل الطلب.');
      return send(res, 400, { error: message.replace(/^.*ERROR:\s*/i, '').slice(0, 240) });
    }
    return send(res, 201, data);
  }

  if (method === 'POST' && path === '/api/admin/login') {
    if (!sameOrigin(req)) return send(res, 403, { error: 'الطلب مرفوض.' });
    const adminPassword = process.env.ADMIN_PASSWORD || '';
    if (adminPassword.length < 12) return send(res, 500, { error: 'كلمة مرور الأدمن غير مضبوطة في إعدادات Vercel.' });
    const body = bodyOf(req);
    if (!safeEqual(body.password || '', adminPassword)) return send(res, 401, { error: 'كلمة المرور غير صحيحة.' });
    try {
      return send(res, 200, { message: 'تم تسجيل الدخول.' }, { 'Set-Cookie': makeSessionCookie() });
    } catch (error) {
      return send(res, 500, { error: error.message });
    }
  }

  if (method === 'POST' && path === '/api/admin/logout') {
    const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
    return send(res, 200, { message: 'تم تسجيل الخروج.' }, {
      'Set-Cookie': `${SESSION_COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${secure}`
    });
  }

  if (method === 'GET' && path === '/api/admin/me') {
    return hasAdminSession(req)
      ? send(res, 200, { authenticated: true })
      : send(res, 401, { authenticated: false });
  }

  if (!path.startsWith('/api/admin/')) return send(res, 404, { error: 'API route not found' });
  if (!requireAdmin(req, res)) return;
  if (method !== 'GET' && !sameOrigin(req)) return send(res, 403, { error: 'الطلب مرفوض.' });

  if (method === 'GET' && path === '/api/admin/dashboard') {
    const [productResult, categoryResult, orderResult] = await Promise.all([
      db.from('products').select('id', { count: 'exact', head: true }),
      db.from('categories').select('id', { count: 'exact', head: true }),
      db.from('orders').select('*').order('created_at', { ascending: false })
    ]);
    if (productResult.error) throw productResult.error;
    if (categoryResult.error) throw categoryResult.error;
    if (orderResult.error) throw orderResult.error;
    const orders = (orderResult.data || []).map(mapOrder);
    return send(res, 200, {
      products: productResult.count || 0,
      categories: categoryResult.count || 0,
      orders: orders.length,
      newOrders: orders.filter(order => order.status === 'new').length,
      revenue: orders.filter(order => order.status !== 'cancelled').reduce((sum, order) => sum + order.total, 0),
      recentOrders: orders.slice(0, 5)
    });
  }

  if (method === 'GET' && path === '/api/admin/products') {
    const { data, error } = await db.from('products').select('*').order('created_at', { ascending: false });
    if (error) throw error;
    return send(res, 200, (data || []).map(mapProduct));
  }

  if (method === 'POST' && path === '/api/admin/products') {
    const body = bodyOf(req);
    const name = cleanText(body.name, 120);
    const price = Number(body.price);
    const oldPrice = parseOldPrice(body.oldPrice, price);
    const stock = Number(body.stock);
    const categoryId = cleanText(body.categoryId, 100);
    const image = normalizeImage(body.image);
    if (!name || !Number.isFinite(price) || price <= 0 || oldPrice === undefined || !Number.isInteger(stock) || stock < 0 || !isValidImage(image)) {
      return send(res, 400, { error: 'راجع اسم المنتج والسعر والسعر قبل الخصم والمخزون ورابط الصورة.' });
    }
    if (categoryId) {
      const { data: category, error } = await db.from('categories').select('id').eq('id', categoryId).maybeSingle();
      if (error) throw error;
      if (!category) return send(res, 400, { error: 'القسم المحدد غير موجود.' });
    }
    const row = {
      id: makeId('prd'), name, price, old_price: oldPrice, stock,
      description: cleanText(body.description, 1000),
      category_id: categoryId || null,
      image, active: body.active !== false
    };
    const { data, error } = await db.from('products').insert(row).select('*').single();
    if (error) throw error;
    return send(res, 201, mapProduct(data));
  }

  const productId = extractId(path, 'products');
  if (productId && method === 'PUT') {
    const body = bodyOf(req);
    const name = cleanText(body.name, 120);
    const price = Number(body.price);
    const oldPrice = parseOldPrice(body.oldPrice, price);
    const stock = Number(body.stock);
    const categoryId = cleanText(body.categoryId, 100);
    const image = normalizeImage(body.image);
    if (!name || !Number.isFinite(price) || price <= 0 || oldPrice === undefined || !Number.isInteger(stock) || stock < 0 || !isValidImage(image)) {
      return send(res, 400, { error: 'راجع بيانات المنتج، والسعر قبل الخصم لازم يكون أكبر من السعر أو فاضي.' });
    }
    if (categoryId) {
      const { data: category, error } = await db.from('categories').select('id').eq('id', categoryId).maybeSingle();
      if (error) throw error;
      if (!category) return send(res, 400, { error: 'القسم المحدد غير موجود.' });
    }
    const { data, error } = await db.from('products').update({
      name, price, old_price: oldPrice, stock, description: cleanText(body.description, 1000),
      category_id: categoryId || null, image, active: body.active !== false,
      updated_at: new Date().toISOString()
    }).eq('id', productId).select('*').maybeSingle();
    if (error) throw error;
    if (!data) return send(res, 404, { error: 'المنتج غير موجود.' });
    return send(res, 200, mapProduct(data));
  }
  if (productId && method === 'DELETE') {
    const { data, error } = await db.from('products').delete().eq('id', productId).select('id').maybeSingle();
    if (error) throw error;
    if (!data) return send(res, 404, { error: 'المنتج غير موجود.' });
    return send(res, 200, { message: 'تم حذف المنتج.' });
  }

  if (method === 'GET' && path === '/api/admin/categories') {
    const { data, error } = await db.from('categories').select('*').order('created_at', { ascending: true });
    if (error) throw error;
    return send(res, 200, (data || []).map(mapCategory));
  }
  if (method === 'POST' && path === '/api/admin/categories') {
    const body = bodyOf(req);
    const name = cleanText(body.name, 80);
    const description = cleanText(body.description, 250);
    if (name.length < 2) return send(res, 400, { error: 'اكتب اسم القسم.' });
    const { data: existing, error: findError } = await db.from('categories').select('id').ilike('name', name).maybeSingle();
    if (findError) throw findError;
    if (existing) return send(res, 409, { error: 'هذا القسم موجود بالفعل.' });
    const { data, error } = await db.from('categories').insert({ id: makeId('cat'), name, description }).select('*').single();
    if (error) throw error;
    return send(res, 201, mapCategory(data));
  }
  const categoryId = extractId(path, 'categories');
  if (categoryId && method === 'DELETE') {
    const { data, error } = await db.from('categories').delete().eq('id', categoryId).select('id').maybeSingle();
    if (error) throw error;
    if (!data) return send(res, 404, { error: 'القسم غير موجود.' });
    return send(res, 200, { message: 'تم حذف القسم.' });
  }

  if (method === 'GET' && path === '/api/admin/orders') {
    const { data, error } = await db.from('orders').select('*').order('created_at', { ascending: false });
    if (error) throw error;
    return send(res, 200, (data || []).map(mapOrder));
  }

  const orderId = extractId(path, 'orders');
  if (orderId && method === 'PATCH') {
    const body = bodyOf(req);
    const allowed = ['new', 'processing', 'completed', 'cancelled'];
    if (!allowed.includes(body.status)) return send(res, 400, { error: 'حالة الطلب غير صحيحة.' });
    const { data, error } = await db.rpc('update_la_maison_order_status', {
      p_order_id: orderId,
      p_status: body.status
    });
    if (error) return send(res, 400, { error: String(error.message || 'تعذر تحديث حالة الطلب.').slice(0, 240) });
    return send(res, 200, mapOrder(data));
  }

  if (method === 'POST' && path === '/api/admin/upload') {
    const body = bodyOf(req);
    const allowed = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
    const type = cleanText(body.type, 80);
    const dataUrl = String(body.data || '');
    if (!allowed.has(type) || !dataUrl.startsWith(`data:${type};base64,`)) {
      return send(res, 400, { error: 'ارفع صورة JPG أو PNG أو WEBP أو GIF.' });
    }
    const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
    const buffer = Buffer.from(base64, 'base64');
    if (!buffer.length || buffer.length > 3 * 1024 * 1024) {
      return send(res, 400, { error: 'حجم الصورة يجب ألا يتجاوز 3 ميجابايت.' });
    }
    const ext = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' }[type];
    const filename = `${Date.now()}-${crypto.randomBytes(6).toString('hex')}.${ext}`;
    const { error } = await db.storage.from('product-images').upload(filename, buffer, {
      contentType: type,
      cacheControl: '31536000',
      upsert: false
    });
    if (error) throw error;
    const { data: publicData } = db.storage.from('product-images').getPublicUrl(filename);
    return send(res, 201, { url: publicData.publicUrl });
  }

  return send(res, 404, { error: 'API route not found' });
}

export default async function handler(req, res) {
  try {
    await apiHandler(req, res);
  } catch (error) {
    console.error('[La Maison API]', error);
    if (!res.headersSent) send(res, 500, { error: error?.message || 'حدث خطأ في الخادم.' });
  }
}
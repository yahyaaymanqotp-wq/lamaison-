'use strict';

const money = value => `${Number(value || 0).toLocaleString('ar-EG')} ج.م`;
const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[char]));
const fallbackImage = 'https://images.unsplash.com/photo-1513201099705-a9746e1e201f?w=700';
let products = [];
let categories = [];
let activeFilter = 'all';
let cart = loadCart();

const $ = id => document.getElementById(id);
function loadCart() { try { const value = JSON.parse(localStorage.getItem('lamaison-cart') || '[]'); return Array.isArray(value) ? value : []; } catch { return []; } }
function saveCart() { localStorage.setItem('lamaison-cart', JSON.stringify(cart)); renderCart(); }
function notify(message) { const toast = $('toast'); toast.textContent = message; toast.classList.add('show'); clearTimeout(notify.timer); notify.timer = setTimeout(() => toast.classList.remove('show'), 2600); }
function categoryName(id) { return categories.find(c => c.id === id)?.name || 'من La Maison'; }
function oldPriceOf(p) { return Number(p.oldPrice ?? p.old_price ?? p.compareAtPrice ?? p.compare_at_price ?? 0); }
function discountOf(p) { const oldPrice = oldPriceOf(p); const price = Number(p.price || 0); return oldPrice > price && price > 0 ? Math.round((1 - price / oldPrice) * 100) : 0; }

async function loadStore() {
  try {
    const response = await fetch('/api/store');
    if (!response.ok) throw new Error('تعذر تحميل المنتجات.');
    const data = await response.json(); categories = data.categories || []; products = data.products || [];
    renderCategories(); renderFilters(); renderProducts(); renderCart();
  } catch (error) {
    $('productGrid').innerHTML = `<div class="loading-note">${escapeHTML(error.message)} تأكد إن السيرفر شغال.</div>`;
  }
}
function renderCategories() {
  const container = $('categoryGrid');
  if (!categories.length) { container.innerHTML = '<div class="loading-note">الأقسام هتظهر هنا قريباً.</div>'; return; }
  const categoryImages = categories.map(category => {
    const product = products.find(p => p.categoryId === category.id);
    return { ...category, image: product?.image || fallbackImage, count: products.filter(p => p.categoryId === category.id).length };
  });
  container.innerHTML = categoryImages.slice(0, 6).map(category => `<button class="category-card" data-category="${escapeHTML(category.id)}"><img src="${escapeHTML(category.image)}" alt="${escapeHTML(category.name)}" loading="lazy"><span>${escapeHTML(category.name)}<small>${category.count} منتجات متاحة</small></span></button>`).join('');
  container.querySelectorAll('[data-category]').forEach(button => button.addEventListener('click', () => { setFilter(button.dataset.category); $('shop').scrollIntoView({ behavior: 'smooth' }); }));
}
function renderFilters() {
  $('filterRow').innerHTML = `<button class="filter-chip ${activeFilter === 'all' ? 'active' : ''}" data-filter="all">كل المنتجات</button>` + categories.map(c => `<button class="filter-chip ${activeFilter === c.id ? 'active' : ''}" data-filter="${escapeHTML(c.id)}">${escapeHTML(c.name)}</button>`).join('');
  $('filterRow').querySelectorAll('[data-filter]').forEach(button => button.addEventListener('click', () => setFilter(button.dataset.filter)));
}
function setFilter(filter) { activeFilter = filter; renderFilters(); renderProducts(); }
function renderProducts() {
  const term = $('searchInput').value.trim().toLowerCase();
  const visible = products.filter(p => (activeFilter === 'all' || p.categoryId === activeFilter) && `${p.name} ${p.description} ${categoryName(p.categoryId)}`.toLowerCase().includes(term));
  $('productGrid').innerHTML = visible.map(p => {
    const discount = discountOf(p);
    const badge = discount ? `<span class="discount-badge">-${discount}%</span>` : '';
    const priceHTML = discount
      ? `<div class="price-wrap"><strong class="product-price has-discount">${money(p.price)}</strong><span class="old-price">${money(oldPriceOf(p))}</span></div>`
      : `<strong class="product-price">${money(p.price)}</strong>`;
    return `<article class="product-card"><div class="product-image"><img src="${escapeHTML(p.image || fallbackImage)}" alt="${escapeHTML(p.name)}" loading="lazy" onerror="this.src='${fallbackImage}'"><span class="product-tag">${escapeHTML(categoryName(p.categoryId))}</span>${badge}</div><div class="product-info"><div class="product-category">LA MAISON COLLECTION</div><h3>${escapeHTML(p.name)}</h3><p class="product-description">${escapeHTML(p.description || 'اختيار مميز من La Maison.')}</p><div class="product-bottom">${priceHTML}<button class="add-button" data-add="${escapeHTML(p.id)}" aria-label="أضف ${escapeHTML(p.name)} للسلة">+</button></div></div></article>`;
  }).join('');
  $('emptyProducts').classList.toggle('hidden', visible.length !== 0);
  $('productGrid').querySelectorAll('[data-add]').forEach(button => button.addEventListener('click', () => addToCart(button.dataset.add)));
}
function addToCart(productId) {
  const product = products.find(p => p.id === productId); if (!product) return;
  const line = cart.find(item => item.productId === productId);
  const current = line?.quantity || 0;
  if (current >= product.stock) return notify(`المتاح من ${product.name} هو ${product.stock} فقط.`);
  if (line) line.quantity += 1; else cart.push({ productId, quantity: 1 });
  saveCart(); notify('اتضاف لحقيبة التسوق بنجاح.');
}
function cartDetails() {
  return cart.map(line => { const p = products.find(item => item.id === line.productId); return p ? { ...p, quantity: line.quantity, subtotal: p.price * line.quantity } : null; }).filter(Boolean);
}
function renderCart() {
  const details = cartDetails(); const count = details.reduce((sum, p) => sum + p.quantity, 0); const total = details.reduce((sum, p) => sum + p.subtotal, 0);
  $('cartCount').textContent = count; $('cartTotal').textContent = money(total); $('checkoutTotal').textContent = money(total);
  $('cartItems').innerHTML = details.length ? details.map(p => `<div class="cart-line"><img src="${escapeHTML(p.image || fallbackImage)}" alt="${escapeHTML(p.name)}"><div><h4>${escapeHTML(p.name)}</h4><p>${money(p.price)}</p><div class="quantity-control"><button data-qty="-1" data-id="${escapeHTML(p.id)}" aria-label="تقليل الكمية">−</button><span>${p.quantity}</span><button data-qty="1" data-id="${escapeHTML(p.id)}" aria-label="زيادة الكمية">+</button></div></div><button class="remove-line" data-remove="${escapeHTML(p.id)}" aria-label="حذف المنتج">×</button></div>`).join('') : '<p class="cart-empty">لسه مفيش منتجات في حقيبتك.</p>';
  $('cartItems').querySelectorAll('[data-qty]').forEach(button => button.addEventListener('click', () => changeQuantity(button.dataset.id, Number(button.dataset.qty))));
  $('cartItems').querySelectorAll('[data-remove]').forEach(button => button.addEventListener('click', () => { cart = cart.filter(x => x.productId !== button.dataset.remove); saveCart(); }));
  $('checkoutButton').disabled = details.length === 0;
}
function changeQuantity(id, delta) {
  const line = cart.find(x => x.productId === id); const product = products.find(x => x.id === id); if (!line || !product) return;
  const next = line.quantity + delta;
  if (next > product.stock) return notify(`المتاح من المنتج ${product.stock} فقط.`);
  if (next < 1) cart = cart.filter(x => x.productId !== id); else line.quantity = next;
  saveCart();
}
function toggleCart(open) {
  $('cartDrawer').classList.toggle('open', open); $('drawerBackdrop').classList.toggle('show', open); $('cartDrawer').setAttribute('aria-hidden', String(!open));
}
function toggleCheckout(open) { $('checkoutModal').classList.toggle('show', open); $('checkoutModal').setAttribute('aria-hidden', String(!open)); if (!open) $('checkoutMessage').textContent = ''; }

$('openCart').addEventListener('click', () => toggleCart(true));
$('closeCart').addEventListener('click', () => toggleCart(false));
$('drawerBackdrop').addEventListener('click', () => toggleCart(false));
$('checkoutButton').addEventListener('click', () => { if (!cart.length) return; toggleCart(false); toggleCheckout(true); });
$('closeCheckout').addEventListener('click', () => toggleCheckout(false));
$('checkoutModal').addEventListener('click', event => { if (event.target === $('checkoutModal')) toggleCheckout(false); });
$('searchInput').addEventListener('input', renderProducts);
$('menuTrigger').addEventListener('click', () => document.querySelector('.main-nav').classList.toggle('open'));
document.querySelectorAll('.main-nav a').forEach(link => link.addEventListener('click', () => document.querySelector('.main-nav').classList.remove('open')));
$('year').textContent = new Date().getFullYear();

$('checkoutForm').addEventListener('submit', async event => {
  event.preventDefault();
  if (!cart.length) return;
  const form = event.currentTarget; const submit = form.querySelector('button[type="submit"]'); const message = $('checkoutMessage');
  submit.disabled = true; submit.textContent = 'جاري إرسال الطلب...'; message.textContent = '';
  const data = Object.fromEntries(new FormData(form).entries());
  try {
    const response = await fetch('/api/orders', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...data, items: cart }) });
    const result = await response.json(); if (!response.ok) throw new Error(result.error || 'تعذر إرسال الطلب.');
    cart = []; saveCart(); form.reset(); toggleCheckout(false); notify(`طلبك رقم ${result.order.number} اتسجل بنجاح. شكراً لثقتك في La Maison!`);
    await loadStore();
  } catch (error) { message.textContent = error.message; }
  finally { submit.disabled = false; submit.innerHTML = 'تأكيد الطلب <span>←</span>'; }
});

loadStore();
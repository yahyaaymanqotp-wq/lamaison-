'use strict';
const $ = id => document.getElementById(id);
const money = value => `${Number(value || 0).toLocaleString('ar-EG')} ج.م`;
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const statusNames = { new:'جديد', processing:'قيد التجهيز', completed:'مكتمل', cancelled:'ملغي' };
let products = [], categories = [], orders = [];
let currentView = 'overview';

async function api(url, options = {}) {
  const response = await fetch(url, { credentials:'same-origin', ...options, headers:{ ...(options.body ? {'Content-Type':'application/json'} : {}), ...(options.headers || {}) } });
  let result = {}; try { result = await response.json(); } catch {}
  if (!response.ok) { if (response.status === 401 && !url.endsWith('/login')) showLogin(); throw new Error(result.error || 'حصل خطأ غير متوقع.'); }
  return result;
}
function toast(message) { const el = $('adminToast'); el.textContent = message; el.classList.add('show'); clearTimeout(toast.timer); toast.timer = setTimeout(() => el.classList.remove('show'), 2600); }
function dateLabel(value) { try { return new Date(value).toLocaleString('ar-EG', { day:'numeric', month:'short', year:'numeric', hour:'2-digit', minute:'2-digit' }); } catch { return value || '—'; } }
function categoryLabel(id) { return categories.find(c => c.id === id)?.name || 'بدون قسم'; }
function oldPriceOf(p) { return Number(p?.oldPrice ?? p?.old_price ?? 0); }
function showLogin() { $('loginScreen').classList.remove('hidden'); $('adminApp').classList.add('hidden'); }
function showApp() { $('loginScreen').classList.add('hidden'); $('adminApp').classList.remove('hidden'); }

$('loginForm').addEventListener('submit', async event => {
  event.preventDefault(); const form = event.currentTarget; const button = form.querySelector('button');
  button.disabled = true; $('loginMessage').textContent = '';
  try { await api('/api/admin/login', { method:'POST', body:JSON.stringify({ password:new FormData(form).get('password') }) }); form.reset(); showApp(); await refreshAll(); }
  catch (error) { $('loginMessage').textContent = error.message; }
  finally { button.disabled = false; }
});
$('logoutButton').addEventListener('click', async () => { try { await api('/api/admin/logout', {method:'POST', body:'{}'}); } catch {} showLogin(); });

function switchView(view) {
  currentView = view;
  document.querySelectorAll('.view').forEach(el => el.classList.toggle('active', el.id === `view-${view}`));
  document.querySelectorAll('.nav-item').forEach(el => el.classList.toggle('active', el.dataset.view === view));
  const titles = {overview:'نظرة عامة', products:'إدارة المنتجات', categories:'إدارة الأقسام', orders:'طلبات العملاء'};
  $('pageTitle').textContent = titles[view] || 'لوحة التحكم'; $('sidebar').classList.remove('open');
  if (view === 'products') loadProducts().catch(e => toast(e.message));
  if (view === 'categories') loadCategories().catch(e => toast(e.message));
  if (view === 'orders') loadOrders().catch(e => toast(e.message));
}
document.querySelectorAll('[data-view]').forEach(button => button.addEventListener('click', () => switchView(button.dataset.view)));
document.querySelectorAll('[data-goto]').forEach(button => button.addEventListener('click', () => switchView(button.dataset.goto)));
$('mobileMenu').addEventListener('click', () => $('sidebar').classList.toggle('open'));
$('refreshButton').addEventListener('click', () => refreshAll().then(() => toast('تم تحديث البيانات.')).catch(e => toast(e.message)));
$('todayLabel').textContent = new Date().toLocaleDateString('ar-EG', { weekday:'long', day:'numeric', month:'long' });

async function refreshAll() { await Promise.all([loadProducts(), loadCategories(), loadOrders()]); await loadDashboard(); }
async function loadDashboard() {
  const data = await api('/api/admin/dashboard');
  $('statOrders').textContent = Number(data.orders).toLocaleString('ar-EG');
  $('statNewOrders').textContent = Number(data.newOrders).toLocaleString('ar-EG');
  $('statProducts').textContent = Number(data.products).toLocaleString('ar-EG');
  $('statCategories').textContent = Number(data.categories).toLocaleString('ar-EG');
  $('navProductsCount').textContent = data.products; $('navNewOrders').textContent = data.newOrders;
  renderRecentOrders(data.recentOrders || []);
}
async function loadProducts() { products = await api('/api/admin/products'); renderProducts(); renderCategories(); populateProductCategories(); }
async function loadCategories() { categories = await api('/api/admin/categories'); renderCategories(); renderProducts(); populateProductCategories(); }
async function loadOrders() { orders = await api('/api/admin/orders'); renderOrders(); $('navNewOrders').textContent = orders.filter(o => o.status === 'new').length; }

function renderRecentOrders(list) {
  if (!list.length) { $('recentOrders').innerHTML = '<div class="empty-admin">لسه مفيش طلبات. أول طلب من العملاء هيظهر هنا.</div>'; return; }
  $('recentOrders').innerHTML = `<table class="data-table"><thead><tr><th>رقم الطلب</th><th>العميل</th><th>الإجمالي</th><th>التاريخ</th><th>الحالة</th></tr></thead><tbody>${list.map(o => `<tr><td>#${esc(o.number)}</td><td><div class="order-customer"><b>${esc(o.customer.name)}</b><small>${esc(o.customer.phone)}</small></div></td><td>${money(o.total)}</td><td>${dateLabel(o.createdAt)}</td><td>${statusBadge(o.status)}</td></tr>`).join('')}</tbody></table>`;
}
function statusBadge(status) { return `<span class="status-pill status-${esc(status)}">${statusNames[status] || '—'}</span>`; }
function renderProducts() {
  const term = ($('productSearch')?.value || '').trim().toLowerCase(); const list = products.filter(p => `${p.name} ${categoryLabel(p.categoryId)}`.toLowerCase().includes(term));
  if (!list.length) { $('productsTable').innerHTML = '<div class="empty-admin">مفيش منتجات مطابقة للبحث.</div>'; return; }
  $('productsTable').innerHTML = `<table class="data-table"><thead><tr><th>المنتج</th><th>القسم</th><th>السعر</th><th>المخزون</th><th>الظهور</th><th>إجراءات</th></tr></thead><tbody>${list.map(p => `<tr><td><div class="item-cell"><img src="${esc(p.image || '')}" alt="" onerror="this.style.visibility='hidden'"><div><b>${esc(p.name)}</b><small>${esc(p.id.slice(-8))}</small></div></div></td><td>${esc(categoryLabel(p.categoryId))}</td><td>${money(p.price)}${oldPriceOf(p) > Number(p.price) ? `<br><small style="text-decoration:line-through;color:#999">${money(oldPriceOf(p))}</small>` : ''}</td><td>${Number(p.stock).toLocaleString('ar-EG')}</td><td>${p.active ? '<span class="status-pill status-completed">ظاهر</span>' : '<span class="status-pill status-cancelled">مخفي</span>'}</td><td><button class="text-button" data-edit-product="${esc(p.id)}">تعديل</button> <button class="text-button" data-delete-product="${esc(p.id)}">حذف</button></td></tr>`).join('')}</tbody></table>`;
  $('productsTable').querySelectorAll('[data-edit-product]').forEach(b => b.addEventListener('click', () => openProductForm(products.find(p => p.id === b.dataset.editProduct))));
  $('productsTable').querySelectorAll('[data-delete-product]').forEach(b => b.addEventListener('click', () => deleteProduct(b.dataset.deleteProduct)));
}
$('productSearch').addEventListener('input', renderProducts);
function populateProductCategories() {
  const select = $('productCategory'); if (!select) return; const selected = select.value;
  select.innerHTML = '<option value="">بدون قسم</option>' + categories.map(c => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('');
  if (categories.some(c => c.id === selected)) select.value = selected;
}
function showImagePreview(url) {
  const wrap = $('imagePreviewWrap'), img = $('imagePreview');
  if (url) { img.src = url; wrap.classList.add('has-image'); wrap.querySelector('span').textContent = 'معاينة صورة المنتج'; }
  else { img.removeAttribute('src'); wrap.classList.remove('has-image'); wrap.querySelector('span').textContent = 'معاينة صورة المنتج'; }
}
function openProductForm(product = null) {
  const form = $('productForm'); form.reset(); form.elements.id.value = product?.id || '';
  form.elements.name.value = product?.name || ''; form.elements.price.value = product?.price ?? ''; form.elements.oldPrice.value = oldPriceOf(product) || ''; form.elements.stock.value = product?.stock ?? 10;
  form.elements.categoryId.value = product?.categoryId || ''; form.elements.image.value = product?.image || ''; form.elements.description.value = product?.description || ''; form.elements.active.checked = product ? product.active : true;
  $('productImageFile').value = ''; $('productFormTitle').textContent = product ? 'تعديل بيانات المنتج' : 'إضافة منتج جديد'; $('saveProductButton').textContent = product ? 'حفظ التعديلات' : 'حفظ المنتج'; $('productMessage').textContent = ''; showImagePreview(product?.image || '');
  $('productFormPanel').classList.remove('hidden'); $('productFormPanel').scrollIntoView({behavior:'smooth', block:'start'});
}
function closeProductForm() { $('productFormPanel').classList.add('hidden'); $('productForm').reset(); showImagePreview(''); }
$('newProductButton').addEventListener('click', () => openProductForm());
$('cancelProductForm').addEventListener('click', closeProductForm); $('cancelProductForm2').addEventListener('click', closeProductForm);
$('productImageUrl').addEventListener('input', e => showImagePreview(e.target.value));
$('productImageFile').addEventListener('change', event => {
  const file = event.target.files[0]; if (!file) return;
  if (file.size > 3 * 1024 * 1024) { toast('حجم الصورة أكبر من 3 ميجابايت.'); event.target.value=''; return; }
  showImagePreview(URL.createObjectURL(file)); $('productImageUrl').value = '';
});
async function uploadImage(file) {
  const data = await new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = reject; reader.readAsDataURL(file); });
  const result = await api('/api/admin/upload', {method:'POST', body:JSON.stringify({name:file.name, type:file.type, data})}); return result.url;
}
$('productForm').addEventListener('submit', async event => {
  event.preventDefault(); const form = event.currentTarget; const button = $('saveProductButton'); button.disabled = true; $('productMessage').textContent = '';
  try {
    const id = form.elements.id.value; let image = form.elements.image.value.trim(); const file = $('productImageFile').files[0];
    const price = Number(form.elements.price.value);
    const oldPriceValue = form.elements.oldPrice.value.trim();
    const oldPrice = oldPriceValue === '' ? null : Number(oldPriceValue);
    if (oldPrice !== null && oldPrice <= price) throw new Error('السعر قبل الخصم لازم يكون أكبر من السعر الحالي، أو سيبه فاضي.');
    if (file) image = await uploadImage(file);
    const body = { name:form.elements.name.value, price, oldPrice, stock:Number(form.elements.stock.value), categoryId:form.elements.categoryId.value, image, description:form.elements.description.value, active:form.elements.active.checked };
    if (id) await api(`/api/admin/products/${encodeURIComponent(id)}`, {method:'PUT', body:JSON.stringify(body)});
    else await api('/api/admin/products', {method:'POST', body:JSON.stringify(body)});
    closeProductForm(); await Promise.all([loadProducts(), loadDashboard()]); toast(id ? 'تم تعديل المنتج بنجاح.' : 'تمت إضافة المنتج بنجاح.');
  } catch (error) { $('productMessage').textContent = error.message; }
  finally { button.disabled = false; }
});
async function deleteProduct(id) {
  if (!confirm('متأكد إنك عايز تحذف المنتج ده؟')) return;
  try { await api(`/api/admin/products/${encodeURIComponent(id)}`, {method:'DELETE'}); await Promise.all([loadProducts(), loadDashboard()]); toast('تم حذف المنتج.'); }
  catch (error) { toast(error.message); }
}

function renderCategories() {
  if (!categories.length) { $('categoriesList').innerHTML = '<div class="empty-admin">لسه مفيش أقسام. أضف أول قسم من النموذج.</div>'; return; }
  $('categoriesList').innerHTML = categories.map(c => `<div class="category-row"><div><b>${esc(c.name)}</b><small>${esc(c.description || 'بدون وصف')} · ${products.filter(p => p.categoryId === c.id).length} منتجات</small></div><button class="delete-button" data-delete-category="${esc(c.id)}">حذف القسم</button></div>`).join('');
  $('categoriesList').querySelectorAll('[data-delete-category]').forEach(button => button.addEventListener('click', () => deleteCategory(button.dataset.deleteCategory)));
}
$('categoryForm').addEventListener('submit', async event => {
  event.preventDefault(); const form = event.currentTarget; const button = form.querySelector('button[type="submit"]'); button.disabled = true; $('categoryMessage').textContent = '';
  try { await api('/api/admin/categories', {method:'POST', body:JSON.stringify(Object.fromEntries(new FormData(form).entries()))}); form.reset(); await Promise.all([loadCategories(), loadProducts(), loadDashboard()]); toast('تم إضافة القسم.'); }
  catch (error) { $('categoryMessage').textContent = error.message; }
  finally { button.disabled = false; }
});
async function deleteCategory(id) {
  if (!confirm('حذف القسم؟ المنتجات المرتبطة به ستبقى في المتجر بدون قسم.')) return;
  try { await api(`/api/admin/categories/${encodeURIComponent(id)}`, {method:'DELETE'}); await Promise.all([loadCategories(), loadProducts(), loadDashboard()]); toast('تم حذف القسم.'); }
  catch (error) { toast(error.message); }
}

function renderOrders() {
  const filter = $('orderFilter').value; const list = orders.filter(o => filter === 'all' || o.status === filter);
  if (!list.length) { $('ordersTable').innerHTML = '<div class="empty-admin">مفيش طلبات في الحالة دي حالياً.</div>'; return; }
  $('ordersTable').innerHTML = `<table class="data-table"><thead><tr><th>رقم الطلب / التاريخ</th><th>بيانات العميل</th><th>تفاصيل المنتجات</th><th>الإجمالي</th><th>الحالة</th><th>تحديث الحالة</th></tr></thead><tbody>${list.map(o => `<tr><td><b>#${esc(o.number)}</b><small class="date-sub">${dateLabel(o.createdAt)}</small></td><td><div class="order-customer"><b>${esc(o.customer.name)}</b><small>${esc(o.customer.phone)}</small><small style="direction:rtl;text-align:right">${esc(o.customer.address)}</small>${o.customer.notes ? `<small>ملاحظات: ${esc(o.customer.notes)}</small>` : ''}</div></td><td><div class="order-items">${o.items.map(i => `${esc(i.name)} × ${i.quantity}`).join('<br>')}</div></td><td><b>${money(o.total)}</b></td><td>${statusBadge(o.status)}</td><td><select class="status-select" data-order-status="${esc(o.id)}"><option value="new" ${o.status==='new'?'selected':''}>جديد</option><option value="processing" ${o.status==='processing'?'selected':''}>قيد التجهيز</option><option value="completed" ${o.status==='completed'?'selected':''}>مكتمل</option><option value="cancelled" ${o.status==='cancelled'?'selected':''}>ملغي</option></select></td></tr>`).join('')}</tbody></table>`;
  $('ordersTable').querySelectorAll('[data-order-status]').forEach(select => select.addEventListener('change', () => updateOrderStatus(select.dataset.orderStatus, select.value)));
}
$('orderFilter').addEventListener('change', renderOrders);
async function updateOrderStatus(id, status) {
  try { await api(`/api/admin/orders/${encodeURIComponent(id)}`, {method:'PATCH', body:JSON.stringify({status})}); await Promise.all([loadOrders(), loadDashboard()]); toast('تم تحديث حالة الطلب.'); }
  catch (error) { toast(error.message); loadOrders(); }
}

(async function init() {
  try { await api('/api/admin/me'); showApp(); await refreshAll(); }
  catch { showLogin(); }
})();
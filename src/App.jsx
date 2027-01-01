import { useEffect, useMemo, useRef, useState } from 'react';
import { useCatalogSearch } from './lib/useCatalogSearch';
import SearchStatus from './components/SearchStatus';
import SavingOverlay from './components/SavingOverlay';
import PosSaveDialog from './components/PosSaveDialog';
import CustomerPicker from './components/CustomerPicker';
import PaymentAccountLedger from './components/PaymentAccountLedger';
import ServerTimeGate from './components/ServerTimeGate';
import DesktopOfflineTill, { OfflineTillPin, isDesktopConnectionError } from './components/DesktopOfflineTill';
import { BUSINESS_TIME_ZONE, businessNow, businessDateInput, businessCalendarDate, businessDayStart, nextBusinessDayStart, todayInputDate } from './lib/businessClock';
import { createLatestRequest } from './lib/catalogSearch';
import { loadDocumentPage } from './lib/documentSearch';
import { buildPeriodCashflowLedger, cashflowDateLabel, cashflowDirectionLabel, isManualCashflowDocument, loadCashflowPeriod, summarizeCashflow } from './lib/cashflowLedger';
import { supabase } from './lib/supabaseClient';
import { createPartyTransactionHistoryPdf } from './lib/partyTransactionHistoryPdf';
import { fetchPartyHistory, fetchCompletePartyHistory } from './lib/partyHistory';
import PartyHistoryTable from './components/PartyHistoryTable';
import { BALANCE_APPLIED_KEY, UNPAID_BALANCE_KEY, buildPaymentAllocationRows, signedPaymentAmount } from './lib/reportPaymentAllocation';
import { buildBalancePaymentRows } from './lib/balancePaymentReport';
import { buildProfitMarginSummary } from './lib/profitMarginReport';
import { applyPostingCosts, productIdsNeedingCostRefresh } from './lib/saleCostSnapshots';
import { localCashReceipt, offlineCashBasket } from './lib/desktopOfflineSale';
import { isReusableQuotation, printableDocumentNotes, quotationSaleHandoff } from './lib/quotationSales';
import { lineDiscountMode, saleLineDiscountPayload } from './lib/saleLineDiscount';
import { startOperatorAutoLock } from './lib/operatorAutoLock';
import { remainingPurchasePayment } from './lib/purchasePayments';
import * as XLSX from 'xlsx';
import Storefront from './Storefront';

const NAV_ITEMS = [
  { key: 'pos', label: 'POS', icon: '▦', group: 'Checkout', permission: 'pos_sales' },
  { key: 'dashboard', label: 'Dashboard', icon: 'chart', group: 'Checkout', permission: 'view_dashboard' },
  { key: 'cod_orders', label: 'Delivery Orders', icon: '\uD83D\uDE9A', group: 'Orders & Service', permission: 'manage_cod_orders' },
  { key: 'online_orders', label: 'Online Orders', icon: 'globe', group: 'Orders & Service', permission: 'manage_online_orders' },
  { key: 'jobs', label: 'Jobs & Repairs', icon: 'wrench', group: 'Orders & Service', permission: 'manage_jobs' },
  { key: 'tech_assistant', label: 'Tech Assistant', icon: 'AI', group: 'Orders & Service', permission: 'use_ai_assistant' },
  { key: 'documents', label: 'Documents', icon: 'document', group: 'Records & Stock', permission: 'view_documents' },
  { key: 'customers_suppliers', label: 'Customers & Suppliers', icon: '♟', group: 'Records & Stock', permission: 'manage_parties' },
  { key: 'products', label: 'Products', icon: 'cube', group: 'Records & Stock', permission: 'manage_products' },
  { key: 'stock', label: 'Stock', icon: 'clipboard', group: 'Records & Stock', permission: 'view_stock' },
  { key: 'warranty', label: 'Warranty', icon: '◆', group: 'Records & Stock', permission: 'manage_warranty' },
  { key: 'cashflow', label: 'Cashflow', icon: 'cash', group: 'Finance & Reports', permission: 'manage_cashflow' },
  { key: 'reports', label: 'Reporting', icon: '▥', group: 'Finance & Reports', permission: 'view_reports' },
  { key: 'accounting', label: 'Accounting', icon: 'Σ', group: 'Finance & Reports', adminOnly: true },
  { key: 'settings', label: 'Settings', icon: '⚙', group: 'Settings', adminOnly: true }
];

const STAFF_PERMISSION_GROUPS = [
  {
    label: 'Checkout',
    items: [
      { key: 'pos_sales', label: 'Use POS and save sales', default: true },
      { key: 'edit_sales_documents', label: 'Edit finalized sales documents', default: false },
      { key: 'change_sale_price', label: 'Override item selling prices', default: false },
      { key: 'apply_discounts', label: 'Apply bill and item discounts', default: false },
      { key: 'process_returns', label: 'Process returns and exchanges', default: false },
      { key: 'void_sales', label: 'Void open bills', default: true },
      { key: 'create_quotes', label: 'Create quotations and reservations', default: true },
      { key: 'view_dashboard', label: 'View dashboard totals', default: false }
    ]
  },
  {
    label: 'Orders and service',
    items: [
      { key: 'manage_cod_orders', label: 'Manage delivery orders', default: true },
      { key: 'manage_online_orders', label: 'Manage online orders', default: true },
      { key: 'manage_jobs', label: 'Manage jobs and repairs', default: true },
      { key: 'manage_warranty', label: 'Manage warranty claims', default: true },
      { key: 'use_ai_assistant', label: 'Use Gemini assistant', default: true }
    ]
  },
  {
    label: 'Records and inventory',
    items: [
      { key: 'view_documents', label: 'View and print documents', default: true },
      { key: 'manage_inventory_documents', label: 'Manage purchases, transit, stock condition and consignment', default: false },
      { key: 'delete_documents', label: 'Delete supported documents', default: false },
      { key: 'delete_sales_documents', label: 'Delete finalized sales documents', default: false },
      { key: 'manage_parties', label: 'Manage customers, suppliers and their payments', default: true },
      { key: 'manage_products', label: 'Add, edit and deactivate products', default: false },
      { key: 'view_stock', label: 'View stock quantities and values', default: true }
    ]
  },
  {
    label: 'Finance',
    items: [
      { key: 'manage_cashflow', label: 'View and add cashflow entries', default: false },
      { key: 'delete_cashflow_documents', label: 'Delete manual inflows, outflows and account transfers', default: false },
      { key: 'view_reports', label: 'View profit, payment and sales reports', default: false },
      { key: 'assistant_business_data', label: 'Allow AI to read customer, supplier and financial data', default: false }
    ]
  }
];

const DEFAULT_STAFF_PERMISSIONS = Object.fromEntries(
  STAFF_PERMISSION_GROUPS.flatMap((group) => group.items).map((permission) => [permission.key, permission.default])
);
const POS_DEVICE_TOKEN_KEY = 'computer_shop_trusted_device_token_v38';
const APP_LOGO_URL = '/gslogo.jpeg';

function createClientId() {
  if (typeof globalThis.crypto?.randomUUID === 'function') return globalThis.crypto.randomUUID();
  const bytes = new Uint8Array(16);
  if (typeof globalThis.crypto?.getRandomValues === 'function') globalThis.crypto.getRandomValues(bytes);
  else {
    const seed = `${Date.now()}-${Math.random()}-${Math.random()}`;
    for (let index = 0; index < bytes.length; index += 1) bytes[index] = Math.floor((seed.charCodeAt(index % seed.length) * Math.random()) % 256);
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const value = [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${value.slice(0, 8)}-${value.slice(8, 12)}-${value.slice(12, 16)}-${value.slice(16, 20)}-${value.slice(20)}`;
}

function getOrCreateDeviceToken() {
  let token = window.localStorage.getItem(POS_DEVICE_TOKEN_KEY);
  if (!token) {
    token = `${createClientId()}-${createClientId()}`;
    window.localStorage.setItem(POS_DEVICE_TOKEN_KEY, token);
  }
  return token;
}

function browserDeviceName() {
  const platform = navigator.userAgentData?.platform || navigator.platform || 'Computer';
  const browser = /Edg\//.test(navigator.userAgent) ? 'Edge' : /Chrome\//.test(navigator.userAgent) ? 'Chrome' : /Firefox\//.test(navigator.userAgent) ? 'Firefox' : 'Browser';
  return `${platform} • ${browser}`;
}

function staffCan(staff, permission) {
  return !!staff && (staff.role === 'admin' || staff.permissions?.[permission] === true);
}

const DOCUMENT_TYPES = [
  { value: '', label: 'All document types' },
  { value: 'invoice', label: 'Sales Invoice' },
  { value: 'unconfirmed_sale', label: 'Draft Sale' },
  { value: 'refund', label: 'Refund' },
  { value: 'quotation', label: 'Quotation' },
  { value: 'reservation', label: 'Reservation Order' },
  { value: 'purchase', label: 'Purchase' },
  { value: 'purchase_return', label: 'Wholesale Purchase Return' },
  { value: 'stock_in_transit', label: 'Stock in Transit' },
  { value: 'stock_adjustment', label: 'Stock Adjustment' },
  { value: 'stock_condition_transfer', label: 'Stock Condition Transfer' },
  { value: 'consignment_intake', label: 'Consignment Intake' },
  { value: 'consignment_return', label: 'Consignment Return' },
  { value: 'trade_in', label: 'Trade-In' },
  { value: 'job', label: 'Job' },
  { value: 'customer_payment', label: 'Customer Payment' },
  { value: 'supplier_payment', label: 'Supplier Payment' },
  { value: 'expense', label: 'Expense' },
  { value: 'other_income', label: 'Other Income' },
  { value: 'account_transfer', label: 'Account Transfer' },
  { value: 'online_order', label: 'Online Order' },
  { value: 'cod_order', label: 'Delivery Order' }
];

const DOCUMENT_QUICK_FILTERS = [
  { value: '', label: 'All' },
  { value: 'invoice', label: 'Sales' },
  { value: 'purchase', label: 'Purchases' },
  { value: 'stock_in_transit', label: 'In Transit' },
  { value: 'reservation', label: 'Reservations' },
  { value: 'quotation', label: 'Quotes' }
];

const DOCUMENT_ADD_GROUPS = [
  { key: 'sales', label: 'Sales related', types: ['quotation', 'reservation', 'customer_payment'] },
  { key: 'purchases', label: 'Purchase related', types: ['purchase', 'stock_in_transit', 'supplier_payment', 'trade_in'] },
  { key: 'inventory', label: 'Inventory related', types: ['stock_adjustment', 'stock_condition_transfer'] },
  { key: 'consignment', label: 'Consignment', types: ['consignment_intake', 'consignment_return'] },
  { key: 'operations', label: 'Service & delivery', types: ['job', 'cod_order'] },
  { key: 'cashflow', label: 'Cashflow related', types: ['expense', 'other_income'] }
];

const PAYMENT_OPTIONS = ['Cash', 'Card', 'Bank 1', 'Bank 2', 'Credit'];

const WARRANTY_CLAIM_STATUSES = [
  { value: 'received', label: 'Received' },
  { value: 'checking', label: 'Checking' },
  { value: 'sent_supplier', label: 'Sent to Supplier' },
  { value: 'ready', label: 'Ready for Customer' },
  { value: 'repaired', label: 'Repaired' },
  { value: 'replaced', label: 'Replaced' },
  { value: 'rejected', label: 'Rejected' },
  { value: 'completed', label: 'Completed' }
];

const STOCK_FILTERS = [
  { value: 'all', label: 'All', description: 'All stock items' },
  { value: 'in_stock', label: 'In Stock', description: 'Qty greater than zero' },
  { value: 'zero', label: 'Zero Qty', description: 'Qty is exactly zero' },
  { value: 'negative', label: 'Negative Qty', description: 'Qty is below zero' },
  { value: 'low', label: 'Low Stock', description: 'Qty is above zero and at or below low-stock level' },
  { value: 'in_transit', label: 'In Transit', description: 'Incoming stock not yet added to inventory' },
  { value: 'reserved', label: 'Reserved', description: 'Stock reserved by a delivery order, review sale, or customer reservation' },
  { value: 'consignment', label: 'Consignment', description: 'Stock owned by another person and held for sale' },
  { value: 'damaged', label: 'Warranty / Damaged', description: 'Non-sellable returned or damaged stock' },
  { value: 'unavailable', label: 'Unavailable', description: 'Available stock is zero or below' },
  { value: 'inactive', label: 'Inactive', description: 'Inactive products' }
];

const DOCUMENT_DRAFT_TABS_KEY = 'computer_shop_document_draft_tabs_v18';
const PERSISTED_DOCUMENT_TAB_KINDS = new Set([
  'new_purchase_like', 'quotation_document', 'trade_in_intake', 'stock_adjustment',
  'stock_condition_transfer', 'consignment_document', 'reservation_document', 'job_intake', 'cod_order', 'edit_document'
]);
const PRODUCT_FORM_DRAFT_KEY = 'computer_shop_product_form_draft_v1';
const POS_DRAFTS_KEY = 'computer_shop_pos_bill_drafts_v16';
const QUOTE_TO_POS_KEY = 'computer_shop_quote_to_pos_invoice_v23';
const REALTIME_SYNC_EVENT = 'shop-pos:database-change';
const REALTIME_TABLES = [
  'documents',
  'document_items',
  'customers',
  'party_opening_balances',
  'suppliers',
  'products',
  'stock_balances',
  'stock_movements',
  'categories',
  'brands',
  'payment_methods',
  'cheque_payments',
  'register_shifts',
  'cashflow_entries',
  'company_settings',
  'app_settings',
  'product_assemblies',
  'product_assembly_items',
  'warranty_records',
  'warranty_claims',
  'warranty_claim_events',
  'accounting_accounts',
  'accounting_journal_entries',
  'accounting_journal_lines',
  'accounting_opening_balances',
  'accounting_settings',
  'assistant_settings',
  'assistant_supplier_knowledge',
  'assistant_pos_guides',
  'online_store_orders',
  'online_store_order_items',
  'consignment_sale_ledger',
  'retail_wholesale_product_links',
  'retail_wholesale_transfers'
];

function useRealtimeRefresh(tables, refresh, debounceMs = 280) {
  const refreshRef = useRef(refresh);
  const tableKey = tables.join('|');

  useEffect(() => {
    refreshRef.current = refresh;
  }, [refresh]);

  useEffect(() => {
    const watchedTables = new Set(tableKey.split('|').filter(Boolean));
    let timeoutId = 0;
    const handleDatabaseChange = (event) => {
      const detail = event.detail || {};
      if (!watchedTables.has(detail.table)) return;
      window.clearTimeout(timeoutId);
      timeoutId = window.setTimeout(() => refreshRef.current?.(detail), debounceMs);
    };

    window.addEventListener(REALTIME_SYNC_EVENT, handleDatabaseChange);
    return () => {
      window.clearTimeout(timeoutId);
      window.removeEventListener(REALTIME_SYNC_EVENT, handleDatabaseChange);
    };
  }, [tableKey, debounceMs]);
}

const emptyBill = (name = 'Bill 1') => ({
  id: createClientId(),
  name,
  documentNo: '',
  customerId: '',
  customerName: '',
  items: [],
  selectedItemId: '',
  cartDiscountType: 'amount',
  cartDiscountValue: 0,
  paymentMethodId: '',
  paymentMethodName: '',
  paymentIsPaid: true,
  paymentLines: [],
  useExistingCustomerCredit: false,
  paymentTargetMode: 'current',
  customPaymentAmount: '',
  customPaymentDirection: 'in',
  notes: '',
  sourceQuoteId: '',
  sourceQuoteNo: '',
  sourceReservationId: '',
  sourceReservationNo: '',
  sourceDocumentId: '',
  sourceDocumentNo: '',
  sourceDocumentType: '',
  editUnconfirmedId: '',
  editInvoiceId: '',
  editInvoiceOriginalCustomerId: '',
  editInvoiceOutstandingDelta: 0,
  editInvoiceDocumentDate: '',
  unconfirmedMode: false
});

function safeReadJson(key, fallback) {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function resetEmptyPosDraftCustomers() {
  const saved = safeReadJson(POS_DRAFTS_KEY, null);
  if (!Array.isArray(saved?.bills) || !saved.bills.length) return;
  let changed = false;
  const bills = saved.bills.map((bill) => {
    if (Array.isArray(bill.items) && bill.items.length > 0) return bill;
    if (!bill.customerId && !bill.customerName && bill.useExistingCustomerCredit !== true) return bill;
    changed = true;
    return { ...bill, customerId: '', customerName: '', useExistingCustomerCredit: false };
  });
  if (changed) window.localStorage.setItem(POS_DRAFTS_KEY, JSON.stringify({ ...saved, bills }));
}

function documentDraftKey(tabId) {
  return `computer_shop_document_draft_${tabId}`;
}

function money(value) {
  return `LKR ${Number(value || 0).toLocaleString('en-LK', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function roundMoney(value) {
  return Math.round((Number(value || 0) + Number.EPSILON) * 100) / 100;
}

function readableError(value, fallback = 'Something went wrong.') {
  if (value === null || value === undefined || value === '') return fallback;
  if (typeof value === 'string') return value.trim() === '[object Object]' ? fallback : value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (typeof value === 'object') {
    const candidates = [value.message, value.error_description, value.error, value.details, value.hint, value.context];
    for (const candidate of candidates) {
      const text = readableError(candidate, '');
      if (text) return text;
    }
    try {
      const serialized = JSON.stringify(value);
      if (serialized && serialized !== '{}') return serialized;
    } catch {
      // Fall through to the stable fallback below.
    }
  }
  const text = String(value);
  return text === '[object Object]' ? fallback : text;
}

async function readableFunctionError(error, data, fallback = 'Edge Function request failed.') {
  if (data?.error) return readableError(data.error, fallback);
  const response = error?.context;
  if (response && typeof response.clone === 'function') {
    try {
      const body = await response.clone().json();
      const detail = readableError(body?.error || body?.message || body, '');
      if (detail) return detail;
    } catch {
      try {
        const detail = (await response.clone().text()).trim();
        if (detail) return detail;
      } catch {
        // Keep the original function error below.
      }
    }
    if (response.status) return `${fallback} (HTTP ${response.status}).`;
  }
  return readableError(error, fallback);
}

const DEFAULT_COMPANY_SETTINGS = {
  id: true,
  shop_name: 'Computer Shop',
  phone: '',
  address: '',
  email: '',
  registration_no: '',
  header_subtitle: '',
  currency: 'LKR',
  invoice_footer: '',
  logo_path: '',
  paper_size: 'A5',
  page_margin_mm: 8,
  show_item_code: true,
  show_serial_number: false,
  show_warranty: false,
  show_payment_movements: false
};

const DEFAULT_APP_SETTINGS = {
  id: true,
  allow_negative_pos_stock: false,
  show_pos_stock_badges: true,
  confirm_pos_sale: false,
  minimum_profit_percent: 5,
  default_payment_method_id: '',
  pos_quick_payment_method_ids: [],
  updated_at: null
};

function sortPaymentMethods(rows = []) {
  return [...rows].sort((a, b) => {
    const orderDifference = numberValue(a.display_order, 1000) - numberValue(b.display_order, 1000);
    return orderDifference || String(a.name || '').localeCompare(String(b.name || ''));
  });
}

function productOriginClass(product = {}) {
  return [
    product.is_wholesale_linked === true ? 'wholesale-product-result' : '',
    product.inventory_ownership === 'consignment' ? 'consignment-product-result' : ''
  ].filter(Boolean).join(' ');
}

function ProductOriginBadges({ product, compact = false }) {
  return <>
    {product?._search_match === 'similar' && <em className="search-similar-badge">Similar match</em>}
    {product?.is_wholesale_linked === true && <em className={`product-origin-badge wholesale ${compact ? 'compact' : ''}`}>Wholesale</em>}
    {product?.inventory_ownership === 'consignment' && <em className={`product-origin-badge consignment ${compact ? 'compact' : ''}`}>Consignment</em>}
  </>;
}

function companyLogoUrl(settings) {
  if (!settings?.logo_path) return APP_LOGO_URL;
  const publicUrl = supabase.storage.from('company-assets').getPublicUrl(settings.logo_path).data.publicUrl || '';
  return settings.updated_at ? `${publicUrl}?v=${encodeURIComponent(settings.updated_at)}` : publicUrl;
}

async function fetchCompanySettings() {
  const { data, error } = await supabase.from('company_settings').select('*').eq('id', true).maybeSingle();
  if (error) throw error;
  return { ...DEFAULT_COMPANY_SETTINGS, ...(data || {}) };
}

async function fetchAppSettings() {
  const { data, error } = await supabase.rpc('get_app_settings_v41');
  if (error) throw error;
  return {
    ...DEFAULT_APP_SETTINGS,
    ...(data || {}),
    default_payment_method_id: data?.default_payment_method_id || '',
    pos_quick_payment_method_ids: Array.isArray(data?.pos_quick_payment_method_ids) ? data.pos_quick_payment_method_ids : []
  };
}

function fmtDate(value) {
  if (!value) return '-';
  return new Date(value).toLocaleDateString('en-LK', { timeZone: BUSINESS_TIME_ZONE });
}

function escapeLabelHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character]));
}

function ThermalLabelModal({ code, kindLabel, onClose }) {
  const [options, setOptions] = useState({
    width: 20,
    height: 10,
    copies: 1,
    margin: 0.5,
    codeSize: 12
  });

  const previewWidth = Math.min(460, Math.max(260, Number(options.width) * 7));
  const previewHeight = previewWidth * Math.max(Number(options.height), 10) / Math.max(Number(options.width), 10);
  const previewScale = previewWidth / (Math.max(Number(options.width), 10) * 96 / 25.4);
  const previewCodeSize = Math.max(Number(options.codeSize), 6) * 96 / 72 * previewScale;

  function applyPreset(value) {
    const [width, height] = value.split('x').map(Number);
    if (width && height) setOptions((current) => ({ ...current, width, height }));
  }

  function swapOrientation() {
    setOptions((current) => ({ ...current, width: current.height, height: current.width }));
  }

  function printLabels() {
    const popup = window.open('', '_blank', 'width=820,height=760');
    if (!popup) {
      window.alert('Allow pop-ups for this site to choose your thermal printer and print labels.');
      return;
    }
    const labelMarkup = `<section class="label"><strong class="code">${escapeLabelHtml(code)}</strong></section>`;
    const copies = Math.min(Math.max(Math.floor(numberValue(options.copies)), 1), 100);
    popup.document.open();
    popup.document.write(`<!doctype html><html><head><title>Print ${escapeLabelHtml(kindLabel)} labels</title><style>
      @page{size:${Number(options.width)}mm ${Number(options.height)}mm;margin:0}
      *{box-sizing:border-box}html,body{margin:0;padding:0;background:#fff;color:#000;font-family:Arial,Helvetica,sans-serif}
      .label{position:relative;width:${Number(options.width)}mm;height:${Number(options.height)}mm;display:flex;flex-direction:column;align-items:center;justify-content:center;overflow:hidden;padding:${Number(options.margin)}mm;text-align:center;page-break-after:always;break-after:page}
      .label:last-child{page-break-after:auto;break-after:auto}
      .code{max-width:100%;overflow:hidden;font-size:${Number(options.codeSize)}pt;font-weight:800;line-height:1;letter-spacing:.025em;text-overflow:ellipsis;white-space:nowrap}
      @media screen{body{background:#d6d6d6}.label{margin:12px auto;background:#fff;box-shadow:0 4px 20px rgba(0,0,0,.22)}}
    </style></head><body>${Array.from({ length: copies }, () => labelMarkup).join('')}<script>window.addEventListener('load',()=>setTimeout(()=>window.print(),250));<\/script></body></html>`);
    popup.document.close();
  }

  return <div className="modal-backdrop thermal-label-backdrop"><div className="modal-card thermal-label-modal">
    <div className="section-title-row thermal-label-title"><div><span>Thermal sticker</span><h3>Print {kindLabel}</h3><p>The printer is selected in your system print dialog.</p></div><button type="button" className="secondary-button" onClick={onClose}>Close</button></div>
    <div className="thermal-label-layout">
      <div className="thermal-label-controls">
        <label>Common label size<select value={`${options.width}x${options.height}`} onChange={(event) => applyPreset(event.target.value)}><option value="20x10">20 × 10 mm · landscape</option><option value="10x20">10 × 20 mm · portrait</option><option value="30x15">30 × 15 mm · landscape</option><option value="15x30">15 × 30 mm · portrait</option><option value="40x20">40 × 20 mm · landscape</option><option value="20x40">20 × 40 mm · portrait</option><option value="50x30">50 × 30 mm · landscape</option><option value="30x50">30 × 50 mm · portrait</option></select></label>
        <button type="button" className="secondary-button thermal-orientation-button" onClick={swapOrientation}>Swap orientation ({options.width} × {options.height} → {options.height} × {options.width})</button>
        <div className="thermal-label-field-grid"><label>Width (mm)<input type="number" min="10" max="150" step="1" value={options.width} onChange={(event) => setOptions({ ...options, width: event.target.value })} /></label><label>Height (mm)<input type="number" min="10" max="100" step="1" value={options.height} onChange={(event) => setOptions({ ...options, height: event.target.value })} /></label><label>Copies<input type="number" min="1" max="100" step="1" value={options.copies} onChange={(event) => setOptions({ ...options, copies: event.target.value })} /></label><label>Margin (mm)<input type="number" min="0" max="8" step="0.5" value={options.margin} onChange={(event) => setOptions({ ...options, margin: event.target.value })} /></label><label>Code size (pt)<input type="number" min="6" max="30" step="1" value={options.codeSize} onChange={(event) => setOptions({ ...options, codeSize: event.target.value })} /></label></div>
        <div className="thermal-printer-note"><strong>Printer and darkness settings</strong><span>Choose the thermal printer, paper source, speed, density/darkness, and scaling in the system dialog. Use 100% or Actual size and disable margins.</span></div>
      </div>
      <div className="thermal-label-preview-panel"><span>Live preview · {options.width} × {options.height} mm</span><div className="thermal-label-preview" style={{ width: `${previewWidth}px`, height: `${previewHeight}px`, padding: `${Math.max(Number(options.margin), 0) * 3}px` }}>
        <strong className="code" style={{ fontSize: `${previewCodeSize}px` }}>{code}</strong>
      </div></div>
    </div>
    <div className="modal-actions"><button type="button" className="secondary-button" onClick={onClose}>Cancel</button><button type="button" className="primary-button" onClick={printLabels}>Choose Printer &amp; Print</button></div>
  </div></div>;
}

function documentTypeLabel(value) {
  return DOCUMENT_TYPES.find((item) => item.value === value)?.label || value || '-';
}

// Unconfirmed sales are an internal workflow state. Customer copies deliberately
// use the normal invoice title and never expose the internal review status.
function customerDocumentTypeLabel(value) {
  return value === 'unconfirmed_sale' ? 'Sales Invoice' : documentTypeLabel(value);
}

function documentPartyDisplayName(document) {
  const explicitName = document?.party?.name || document?.customers?.name || document?.recipient_name || document?.party_name;
  if (explicitName) return explicitName;
  return ['invoice', 'unconfirmed_sale', 'quotation'].includes(document?.document_type) ? 'Walk-in customer' : '-';
}

function documentOutstandingBalance(document) {
  if (document?.document_type !== 'invoice') return null;
  if (document.party_outstanding_after !== undefined && document.party_outstanding_after !== null) {
    return numberValue(document.party_outstanding_after);
  }
  if (document.party && (document.party.due_balance !== undefined || document.party.store_credit_balance !== undefined)) {
    return numberValue(document.party.due_balance) - numberValue(document.party.store_credit_balance);
  }
  return null;
}

function signedMoney(value) {
  const amount = numberValue(value);
  return `${amount < 0 ? '-' : ''}${money(Math.abs(amount))}`;
}

function InfoTip({ text }) {
  return (
    <span className="info-tip" tabIndex="0" aria-label={text}>
      i
      <span className="info-tip-content" role="tooltip">{text}</span>
    </span>
  );
}

function AppLogo({ className = '' }) {
  return <span className={`${className} app-logo-mark`.trim()}><img src={APP_LOGO_URL} alt="Computer Shop logo" /></span>;
}

function WhatsAppIcon({ className = '' } = {}) {
  return <svg className={`whatsapp-icon ${className}`.trim()} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <path d="M20.5 11.8a8.5 8.5 0 0 1-12.6 7.4L3.5 20.5l1.3-4.3a8.5 8.5 0 1 1 15.7-4.4Z" />
    <path d="M8.1 7.6c.2-.4.4-.4.7-.4h.5c.2 0 .4.1.5.4l.9 2.1c.1.3.1.5-.1.7l-.7.8c-.2.2-.1.4 0 .6.7 1.2 1.7 2.2 3 2.9.2.1.4.1.6-.1l.9-1.1c.2-.2.4-.3.7-.2l2.1 1c.3.1.4.3.4.5 0 .4-.2 1.3-.7 1.8-.5.6-1.4.9-2.3.9-1.1 0-2.7-.5-4.5-2-2.1-1.7-3.5-4.2-3.6-5.8 0-.8.2-1.5.6-2.1Z" />
  </svg>;
}

function NavigationIcon({ name, fallback = '' } = {}) {
  const common = { className: 'navigation-svg-icon', viewBox: '0 0 24 24', 'aria-hidden': true, focusable: 'false' };
  if (name === 'user') return <svg {...common}><circle cx="12" cy="8" r="4" /><path d="M4.5 21a7.5 7.5 0 0 1 15 0" /></svg>;
  if (name === 'switch') return <svg {...common}><path d="M4 7h13M14 4l3 3-3 3M20 17H7M10 14l-3 3 3 3" /></svg>;
  if (name === 'logout') return <svg {...common}><path d="M10 5H5v14h5M14 8l4 4-4 4M8 12h10" /></svg>;
  if (name === 'wrench') return <svg {...common}><path d="M14.8 6.2a4.3 4.3 0 0 0-5.2 5.5L4 17.3 6.7 20l5.6-5.6a4.3 4.3 0 0 0 5.5-5.2l-2.6 2.6-3-3 2.6-2.6Z" /><path d="m5.8 17.8.4.4" /></svg>;
  if (name === 'document') return <svg {...common}><path d="M6 3h8l4 4v14H6Z" /><path d="M14 3v5h5M9 12h6M9 16h6" /></svg>;
  if (name === 'chart') return <svg {...common}><path d="M4 20V5M4 20h16" /><path d="M7 16v-4h3v4M12 16V9h3v7M17 16V6h3v10" /></svg>;
  if (name === 'cash') return <svg {...common}><rect x="3" y="6" width="18" height="12" rx="2" /><circle cx="12" cy="12" r="3" /><path d="M6 9h.01M18 15h.01" /></svg>;
  if (name === 'globe') return <svg {...common}><circle cx="12" cy="12" r="9" /><path d="M3.5 12h17M12 3c2.2 2.5 3.2 5.5 3.2 9S14.2 18.5 12 21M12 3C9.8 5.5 8.8 8.5 8.8 12S9.8 18.5 12 21" /></svg>;
  if (name === 'store') return <svg {...common}><path d="M4 10v10h16V10M3 10l2-6h14l2 6" /><path d="M3 10a3 3 0 0 0 5 2 3 3 0 0 0 4 0 3 3 0 0 0 4 0 3 3 0 0 0 5-2M9 20v-5h6v5" /></svg>;
  if (name === 'cube') return <svg {...common}><path d="m12 3 8 4.5v9L12 21l-8-4.5v-9Z" /><path d="m4 7.5 8 4.5 8-4.5M12 12v9" /></svg>;
  if (name === 'clipboard') return <svg {...common}><path d="M8 5H5v16h14V5h-3" /><rect x="8" y="3" width="8" height="4" rx="1" /><path d="m8 12 1.5 1.5L12 11M13 13h3m-8 4 1.5 1.5L12 16M13 18h3" /></svg>;
  if (name === 'edit') return <svg {...common}><path d="m4 20 4.2-1 10.7-10.7-3.2-3.2L5 15.8 4 20Z" /><path d="m13.8 7 3.2 3.2M4 20h6" /></svg>;
  if (name === 'print') return <svg {...common}><path d="M7 9V3h10v6M7 17H5a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-2" /><path d="M7 14h10v7H7Z" /><path d="M17 12h.01" /></svg>;
  if (name === 'download') return <svg {...common}><path d="M12 3v12M7.5 10.5 12 15l4.5-4.5" /><path d="M5 20h14" /></svg>;
  if (name === 'statement') return <svg {...common}><path d="M6 3h9l3 3v15H6Z" /><path d="M15 3v4h4M9 11h6M9 15h6M9 19h4" /><path d="m16 14 2 2 3-4" /></svg>;
  if (name === 'refresh') return <svg {...common}><path d="M20 6v5h-5M4 18v-5h5" /><path d="M18.1 9A7 7 0 0 0 6.2 6.2L4 9M5.9 15A7 7 0 0 0 17.8 17.8L20 15" /></svg>;
  if (name === 'trash') return <svg {...common}><path d="M4 7h16M9 7V4h6v3M7 7l1 14h8l1-14M10 11v6M14 11v6" /></svg>;
  return <>{fallback || name}</>;
}

function QuickCustomerModal({ initialName = '', alsoSupplier = false, onClose, onCreated }) {
  const [form, setForm] = useState({ name: initialName.trim(), city: '', phone: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function createCustomer(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    const { data, error: createError } = await supabase
      .from('customers')
      .insert({
        name: form.name.trim(),
        address: form.city.trim(),
        phone: form.phone.trim(),
        is_customer: true,
        is_supplier: alsoSupplier
      })
      .select('id, name, phone, address, due_balance, store_credit_balance')
      .single();
    setBusy(false);
    if (createError) { setError(createError.message); return; }
    onCreated?.(data);
  }

  return (
    <div className="modal-backdrop quick-customer-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose?.(); }}>
      <div className="modal-card quick-customer-modal">
        <div className="section-title-row"><div><h3>New Customer</h3><p>Add the contact details needed for this document.</p></div><button type="button" className="secondary-button" onClick={onClose}>Close</button></div>
        {error && <div className="error-box">{error}</div>}
        <form onSubmit={createCustomer}>
          <label>Name<input autoFocus value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required /></label>
          <label>City<input value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} placeholder="Town or city" required /></label>
          <label>Phone number<input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} inputMode="tel" placeholder="07X XXX XXXX" required /></label>
          <div className="modal-actions"><button type="button" className="secondary-button" onClick={onClose}>Cancel</button><button className="primary-button" disabled={busy}>{busy ? 'Saving...' : 'Add Customer'}</button></div>
        </form>
      </div>
    </div>
  );
}

export default function App() {
  const pathname = window.location.pathname.replace(/\/+$/, '') || '/';
  if (pathname === '/store' || pathname.startsWith('/store/')) {
    return <Storefront adminMode={pathname === '/store/admin' || pathname.startsWith('/store/admin/')} />;
  }
  if (window.offlineTill) {
    return <DesktopOfflineTill>{(desktop) => <PosApplication desktop={desktop} />}</DesktopOfflineTill>;
  }
  return <ServerTimeGate><PosApplication /></ServerTimeGate>;
}

function PosApplication({ desktop } = {}) {
  const desktopLockPendingKey = 'shop_pos_desktop_lock_pending';
  const [session, setSession] = useState(null);
  const [activePage, setActivePage] = useState('pos');
  const [loadingSession, setLoadingSession] = useState(true);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [assistantDrawerOpen, setAssistantDrawerOpen] = useState(false);
  const [securityState, setSecurityState] = useState(null);
  const [securityLoading, setSecurityLoading] = useState(false);
  const [securityError, setSecurityError] = useState('');
  const [activeStaff, setActiveStaff] = useState(null);
  const [appSettings, setAppSettings] = useState(DEFAULT_APP_SETTINGS);
  const [assistantProductTarget, setAssistantProductTarget] = useState(null);
  const [assistantDocumentTarget, setAssistantDocumentTarget] = useState(null);
  const [customerDocumentTarget, setCustomerDocumentTarget] = useState(null);
  const [customerProfileTarget, setCustomerProfileTarget] = useState(null);
  const [showDesktopSignIn, setShowDesktopSignIn] = useState(false);
  const deviceToken = useMemo(() => getOrCreateDeviceToken(), []);
  const setDesktopStaff = desktop?.setStaff;
  const desktopConnected = desktop?.connected;
  const onlineAccess = (!desktop || desktopConnected === true) && session && securityState?.device_trusted && activeStaff;
  const offlineAccess = desktop?.state?.unlocked && !onlineAccess && (!showDesktopSignIn || !desktopConnected)
    && (!activeStaff || activeStaff.id === desktop.state.operator);
  const workspaceStaff = offlineAccess
    ? { id: desktop.state.operator, full_name: 'Offline checkout', role: 'offline', permissions: { pos_sales: true, void_sales: true } }
    : activeStaff;
  const workspacePage = offlineAccess ? 'pos' : activePage;

  useEffect(() => {
    setDesktopStaff?.(session?.user?.id && securityState?.device_trusted ? activeStaff : null);
  }, [setDesktopStaff, session?.user?.id, securityState?.device_trusted, activeStaff]);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setLoadingSession(false);
    });

    const { data: listener } = supabase.auth.onAuthStateChange((_event, newSession) => {
      setSession(newSession);
    });

    return () => listener.subscription.unsubscribe();
  }, []);

  async function loadSecurityState() {
    if (!session?.user?.id || (desktop && !desktopConnected)) return;
    setSecurityLoading(true);
    setSecurityError('');
    if (desktop && window.localStorage.getItem(desktopLockPendingKey)) {
      const { error: lockError } = await supabase.rpc('lock_pos_staff_session_v38').abortSignal(AbortSignal.timeout(5000));
      if (lockError) {
        setSecurityLoading(false);
        setSecurityError('Could not finish locking the previous Retail session. Retry when connected.');
        return;
      }
      window.localStorage.removeItem(desktopLockPendingKey);
    }
    const request = supabase.rpc('get_pos_security_state_v38', { p_device_token: deviceToken });
    const { data, error } = await (desktop ? request.abortSignal(AbortSignal.timeout(5000)) : request);
    setSecurityLoading(false);
    if (error) {
      setSecurityError(desktop && isDesktopConnectionError(error) ? 'Could not reach Retail. Retry when connected.' : `${error.message}. Run Supabase migrations 038 and 039.`);
      setSecurityState(null);
      setActiveStaff(null);
      return;
    }
    if (desktop && window.localStorage.getItem(desktopLockPendingKey)) return;
    if (desktop && data?.active_staff?.id && desktop.state?.operator && desktop.state.operator !== data.active_staff.id) {
      await desktop.lock();
    }
    setSecurityState(data || {});
    if (!activeStaff && data?.active_staff) resetEmptyPosDraftCustomers();
    setActiveStaff(data?.active_staff || null);
  }

  useEffect(() => {
    if (!session?.user?.id) {
      setSecurityState(null);
      setActiveStaff(null);
      setSecurityError('');
      return;
    }
    loadSecurityState();
  }, [session?.user?.id, desktopConnected]);

  useEffect(() => {
    if (!session?.user?.id) { setAppSettings(DEFAULT_APP_SETTINGS); return; }
    fetchAppSettings().then(setAppSettings).catch(() => setAppSettings(DEFAULT_APP_SETTINGS));
  }, [session?.user?.id]);

  useRealtimeRefresh(['app_settings'], () => {
    if (session?.user?.id) {
      fetchAppSettings().then(setAppSettings).catch(() => {});
      loadSecurityState();
    }
  });

  useEffect(() => {
    if (!session?.user?.id) return;
    // Fallback for projects where pg_cron is unavailable. This RPC is
    // idempotent and returns today's existing snapshot after the first call.
    supabase.rpc('ensure_daily_app_backup_v31').then(() => {});
  }, [session?.user?.id]);

  function clearActiveOperator() {
    setActiveStaff(null);
    setSecurityState((current) => ({ ...(current || {}), active_staff: null }));
  }

  async function lockPos() {
    if (desktop) {
      if (activeStaff) window.localStorage.setItem(desktopLockPendingKey, '1');
      clearActiveOperator();
      await desktop.lock();
      if (desktopConnected) {
        const { error } = await supabase.rpc('lock_pos_staff_session_v38').abortSignal(AbortSignal.timeout(5000));
        if (!error) window.localStorage.removeItem(desktopLockPendingKey);
      }
      return;
    }
    clearActiveOperator();
    await supabase.rpc('lock_pos_staff_session_v38').abortSignal(AbortSignal.timeout(5000));
  }

  async function logoutDevice() {
    if (desktop) await lockPos();
    else await supabase.rpc('lock_pos_staff_session_v38');
    await supabase.auth.signOut({ scope: 'local' });
  }

  useEffect(() => {
    if (!activeStaff?.id) return undefined;
    const autoLockMs = Math.max(Number(securityState?.auto_lock_minutes || 5), 1) * 60 * 1000;
    return startOperatorAutoLock({
      target: window,
      idleMs: autoLockMs,
      renew: !desktop || desktopConnected
        ? (signal) => supabase.rpc('touch_pos_staff_session_v38').abortSignal(signal)
        : undefined,
      onIdle: lockPos,
      onSessionEnded: clearActiveOperator
    });
  }, [activeStaff?.id, securityState?.auto_lock_minutes, desktopConnected, session?.user?.id]);

  useEffect(() => {
    if (!session?.user?.id || !activeStaff?.id) return undefined;

    const channel = supabase.channel(`shop-pos-live-${createClientId()}`);
    REALTIME_TABLES.forEach((table) => {
      channel.on('postgres_changes', { event: '*', schema: 'public', table }, (payload) => {
        window.dispatchEvent(new CustomEvent(REALTIME_SYNC_EVENT, {
          detail: {
            table,
            eventType: payload.eventType,
            committedAt: payload.commit_timestamp || businessNow().toISOString()
          }
        }));
      });
    });
    channel.subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [session?.user?.id, activeStaff?.id]);

  const visibleNavItems = useMemo(() => NAV_ITEMS.filter((item) => (
    item.adminOnly ? workspaceStaff?.role === 'admin' : staffCan(workspaceStaff, item.permission)
  )), [workspaceStaff]);

  useEffect(() => {
    if (!activeStaff || !visibleNavItems.length) return;
    if (!visibleNavItems.some((item) => item.key === activePage)) setActivePage(visibleNavItems[0].key);
  }, [activeStaff?.id, visibleNavItems.map((item) => item.key).join('|')]);

  const currentPage = visibleNavItems.find((item) => item.key === workspacePage) || visibleNavItems[0] || NAV_ITEMS[0];
  const mobileQuickNav = visibleNavItems.filter((item) => ['pos', 'documents', 'cod_orders', 'jobs'].includes(item.key));

  useEffect(() => {
    const posIsActive = workspacePage === 'pos';
    document.documentElement.classList.toggle('pos-page-active', posIsActive);
    document.body.classList.toggle('pos-page-active', posIsActive);
    return () => {
      document.documentElement.classList.remove('pos-page-active');
      document.body.classList.remove('pos-page-active');
    };
  }, [workspacePage]);

  useEffect(() => {
    document.body.classList.toggle('mobile-navigation-open', sidebarOpen);
    return () => document.body.classList.remove('mobile-navigation-open');
  }, [sidebarOpen]);

  useEffect(() => {
    if (!assistantDrawerOpen) return undefined;
    const closeOnEscape = (event) => {
      if (event.key === 'Escape') closeAssistantDrawer();
    };
    document.body.classList.add('assistant-drawer-open');
    window.addEventListener('keydown', closeOnEscape);
    return () => {
      document.body.classList.remove('assistant-drawer-open');
      window.removeEventListener('keydown', closeOnEscape);
    };
  }, [assistantDrawerOpen]);

  function closeAssistantDrawer() {
    setAssistantDrawerOpen(false);
    setSidebarCollapsed(false);
  }

  function toggleAssistantDrawer() {
    if (activePage === 'tech_assistant') return;
    if (assistantDrawerOpen) {
      closeAssistantDrawer();
      return;
    }
    setSidebarOpen(false);
    setSidebarCollapsed(true);
    setAssistantDrawerOpen(true);
  }

  if (desktop && !onlineAccess && !offlineAccess && (!desktopConnected || (desktop.state?.configured && !showDesktopSignIn))) {
    return <div className="security-screen"><div className="security-card">
      {desktop.state?.configured && !desktop.state.blocked
        ? <OfflineTillPin title="Unlock POS" label="Offline PIN" onSubmit={desktop.unlock}>
            <p>{desktopConnected ? 'Unlock this PC for cash checkout or sign in to Retail to sync.' : 'Retail is unreachable. Unlock this PC to continue taking cash.'}</p>
          </OfflineTillPin>
        : <><h1>{desktop.checking ? 'Connecting to Retail…' : 'Offline checkout unavailable'}</h1>
          <p>{desktop.state?.blocked || 'Connect to Retail and prepare this PC once to take cash sales offline.'}</p></>}
      {desktop.error && <div className="error-box" role="alert">{desktop.error}</div>}
      {desktopConnected && <button className="secondary-button" onClick={() => setShowDesktopSignIn(true)}>Sign in to Retail</button>}
      {!desktopConnected && !desktop.checking && <button className="secondary-button" onClick={desktop.checkConnection}>Check connection</button>}
    </div></div>;
  }
  if (!offlineAccess && loadingSession) return <FullScreenMessage title="Loading" message="Checking login session..." />;
  if (!offlineAccess && !session) return <AuthScreen />;
  if (!offlineAccess && securityLoading && !securityState) return <FullScreenMessage title="Security" message="Checking this device..." />;
  if (!offlineAccess && securityError) return <SecurityLoadError message={securityError} onRetry={loadSecurityState} onLogout={logoutDevice} />;
  if (!offlineAccess && (!securityState?.device_trusted || !activeStaff)) {
    return (
      <PosSecurityGate
        session={session}
        state={securityState || {}}
        deviceToken={deviceToken}
        onRefresh={loadSecurityState}
        onUnlocked={(staff) => {
          resetEmptyPosDraftCustomers();
          // Reload business data after every PIN login. POS drafts are persisted
          // in localStorage and are restored automatically after this refresh.
          window.location.reload();
        }}
        onLogout={() => supabase.auth.signOut({ scope: 'local' })}
      />
    );
  }

  return (
    <div className={sidebarCollapsed ? "app-shell sidebar-collapsed" : "app-shell"}>
      <button type="button" className={`mobile-nav-scrim ${sidebarOpen ? 'visible' : ''}`} aria-label="Close navigation" onClick={() => setSidebarOpen(false)} />
      <aside className={`${sidebarOpen ? 'sidebar open' : 'sidebar'} ${sidebarCollapsed ? 'collapsed' : ''}`}>
        <div className="brand-block">
          <AppLogo className="brand-logo" />
          <div>
            <h1>Computer Shop</h1>
            <p>LKR • No Tax</p>
          </div>
        </div>

        <button type="button" className="mobile-nav-close" aria-label="Close navigation" onClick={() => setSidebarOpen(false)}>Close</button>
        <nav className="nav-list">
          {visibleNavItems.map((item, index) => (
            <div className="nav-entry" key={item.key}>
              {(index === 0 || visibleNavItems[index - 1].group !== item.group) && <div className="nav-section-label">{item.group}</div>}
              <button
                className={workspacePage === item.key ? 'nav-item active' : 'nav-item'}
                title={sidebarCollapsed ? item.label : undefined}
                aria-label={sidebarCollapsed ? item.label : undefined}
                onClick={() => {
                  setActivePage(item.key);
                  setSidebarOpen(false);
                  closeAssistantDrawer();
                }}
              >
                <span className="nav-icon"><NavigationIcon name={item.icon} fallback={item.icon} /></span>
                <span className="nav-label">{item.label}</span>
              </button>
            </div>
          ))}
        </nav>
      </aside>

      <main className="main-panel">
        <header className="topbar">
          <button className="mobile-menu mobile-only-menu" aria-label="Open navigation" aria-expanded={sidebarOpen} title="Navigation" onClick={() => setSidebarOpen((current) => !current)}>Menu</button>
          <button className="mobile-menu always-show" title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'} onClick={() => setSidebarCollapsed(!sidebarCollapsed)}>☰</button>
          <div>
            <h2>{currentPage.label}</h2>
            <p>{offlineAccess ? 'Cash checkout on this PC' : 'Trusted device'}</p>
          </div>
          <div className="topbar-session-actions">
            <div className="active-operator-badge" title={offlineAccess ? 'Offline cash checkout' : `${workspaceStaff.full_name} · ${workspaceStaff.role === 'admin' ? 'Admin' : 'Staff'} active`}><span className="operator-dot" /><span className="topbar-control-icon"><NavigationIcon name="user" /></span><div><strong>{workspaceStaff.full_name}</strong><small>{offlineAccess ? 'Local access' : `${workspaceStaff.role === 'admin' ? 'Admin' : 'Staff'} active`}</small></div></div>
            <button className="secondary-button topbar-lock-button" aria-label="Lock or switch user" title="Lock / Switch" onClick={lockPos}><span className="topbar-control-icon"><NavigationIcon name="switch" /></span><span className="topbar-control-label">Lock / Switch</span></button>
            {!offlineAccess && <button className="secondary-button topbar-logout-button" aria-label="Logout device" title="Logout Device" onClick={logoutDevice}><span className="topbar-control-icon"><NavigationIcon name="logout" /></span><span className="topbar-control-label">Logout Device</span></button>}
            {!offlineAccess && activePage === 'pos' && <a className="secondary-button topbar-store-button" href="/store" target="_blank" rel="noreferrer" aria-label="Open online store" title="Open Online Store"><NavigationIcon name="store" /></a>}
            {staffCan(workspaceStaff, 'use_ai_assistant') && <button
              type="button"
              className={activePage === 'tech_assistant' || assistantDrawerOpen ? 'assistant-header-button active' : 'assistant-header-button'}
              aria-label={activePage === 'tech_assistant' ? 'Tech Assistant page is open' : assistantDrawerOpen ? 'Hide Tech Assistant panel' : 'Show Tech Assistant panel'}
              aria-current={activePage === 'tech_assistant' ? 'page' : undefined}
              aria-expanded={activePage === 'tech_assistant' ? undefined : assistantDrawerOpen}
              title={activePage === 'tech_assistant' ? 'Tech Assistant page is open' : assistantDrawerOpen ? 'Hide Tech Assistant' : 'Show Tech Assistant'}
              onClick={toggleAssistantDrawer}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8.3 4.2h7.4A4.3 4.3 0 0 1 20 8.5v4.1a4.3 4.3 0 0 1-4.3 4.3h-4.1l-4.4 3v-3.2A4.3 4.3 0 0 1 4 12.6V8.5a4.3 4.3 0 0 1 4.3-4.3Z" /><path d="m11.8 7.1.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7.7-1.8Z" /></svg>
              <span>AI</span>
            </button>}
          </div>
        </header>

        {workspacePage === 'pos' && <POSScreen permissions={workspaceStaff.permissions || {}} isAdmin={workspaceStaff.role === 'admin'} appSettings={appSettings} desktop={desktop} offline={offlineAccess} onDesktopSignIn={() => setShowDesktopSignIn(true)} onOpenCustomerDocuments={(customer) => { setCustomerDocumentTarget({ ...customer, nonce: Date.now() }); setActivePage('documents'); }} onOpenCustomerProfile={(customer) => { setCustomerProfileTarget({ ...customer, nonce: Date.now() }); setActivePage('customers_suppliers'); }} />}
        {!offlineAccess && <>
        {activePage === 'dashboard' && <Dashboard onNavigate={setActivePage} canViewOnlineOrders={staffCan(activeStaff, 'manage_online_orders')} />}
        {activePage === 'documents' && <DocumentsPage permissions={activeStaff.permissions || {}} isAdmin={activeStaff.role === 'admin'} assistantTarget={assistantDocumentTarget} customerTarget={customerDocumentTarget} onCustomerTargetHandled={() => setCustomerDocumentTarget(null)} onOpenPOS={() => setActivePage('pos')} onOpenParties={() => setActivePage('customers_suppliers')} onOpenCashflow={() => setActivePage('cashflow')} onOpenJobs={() => setActivePage('jobs')} />}
        {activePage === 'cod_orders' && <CodOrdersPage />}
        {activePage === 'jobs' && <JobsPage />}
        {activePage === 'products' && <ProductsPage assistantTarget={assistantProductTarget} />}
        {activePage === 'stock' && <StockPage onOpenDocuments={() => setActivePage('documents')} />}
        {activePage === 'warranty' && <WarrantyPage />}
        {activePage === 'reports' && <ReportsPage />}
        {activePage === 'cashflow' && <CashflowPage permissions={activeStaff.permissions || {}} isAdmin={activeStaff.role === 'admin'} />}
        {activePage === 'accounting' && <AccountingPage activeStaff={activeStaff} />}
        {activePage === 'customers_suppliers' && <CustomersSuppliersPage isAdmin={activeStaff.role === 'admin'} customerTarget={customerProfileTarget} onCustomerTargetHandled={() => setCustomerProfileTarget(null)} />}
        {activePage === 'online_orders' && <OnlineOrdersPage />}
        {activePage === 'settings' && <SettingsPage activeStaff={activeStaff} appSettings={appSettings} autoLockMinutes={securityState.auto_lock_minutes || 5} onSettingsSaved={setAppSettings} onAutoLockChanged={(minutes) => setSecurityState((current) => ({ ...current, auto_lock_minutes: minutes }))} />}
        {staffCan(activeStaff, 'use_ai_assistant') && activePage !== 'tech_assistant' && assistantDrawerOpen && <button
          type="button"
          className="assistant-drawer-backdrop"
          aria-label="Close Tech Assistant"
          onClick={closeAssistantDrawer}
        />}
        {staffCan(activeStaff, 'use_ai_assistant') && <div
          className={activePage === 'tech_assistant' ? 'assistant-workspace assistant-full-page' : `assistant-workspace assistant-drawer-shell ${assistantDrawerOpen ? 'open' : ''}`}
          aria-hidden={activePage !== 'tech_assistant' && !assistantDrawerOpen}
        >
          <TechAssistantPage
            drawerMode={activePage !== 'tech_assistant'}
            onClose={closeAssistantDrawer}
            canUseBusiness={staffCan(activeStaff, 'assistant_business_data')}
            canOpenProducts={staffCan(activeStaff, 'manage_products')}
            canOpenDocuments={staffCan(activeStaff, 'view_documents')}
            onOpenProduct={(product) => { setAssistantProductTarget({ ...product, nonce: Date.now() }); closeAssistantDrawer(); setActivePage('products'); }}
            onOpenDocument={(document) => { setAssistantDocumentTarget({ ...document, nonce: Date.now() }); closeAssistantDrawer(); setActivePage('documents'); }}
          />
        </div>}
        </>}
        <nav className="mobile-bottom-navigation" aria-label="Quick navigation">
          {mobileQuickNav.map((item) => <button type="button" key={item.key} className={workspacePage === item.key ? 'active' : ''} onClick={() => { setActivePage(item.key); setSidebarOpen(false); }}><span><NavigationIcon name={item.icon} fallback={item.icon} /></span><strong>{item.label === 'Delivery Orders' ? 'Delivery' : item.label === 'Jobs & Repairs' ? 'Jobs' : item.label}</strong></button>)}
          <button type="button" onClick={() => setSidebarOpen(true)}><span>+</span><strong>More</strong></button>
        </nav>
      </main>
    </div>
  );
}

function SecurityLoadError({ message, onRetry, onLogout }) {
  return (
    <div className="security-screen">
      <div className="security-card">
        <div className="security-mark">!</div>
        <h1>Security setup needed</h1>
        <p>{message}</p>
        <div className="security-actions"><button className="primary-button" onClick={onRetry}>Try Again</button><button className="secondary-button" onClick={onLogout}>Logout</button></div>
      </div>
    </div>
  );
}

function PosSecurityGate({ session, state, deviceToken, onRefresh, onUnlocked, onLogout }) {
  const [staffRows, setStaffRows] = useState([]);
  const [selectedStaffId, setSelectedStaffId] = useState('');
  const [pin, setPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [fullName, setFullName] = useState(session?.user?.user_metadata?.full_name || session?.user?.email?.split('@')[0] || 'Owner');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const deviceName = browserDeviceName();

  useEffect(() => {
    if (!state.device_trusted) return;
    supabase.rpc('list_pos_unlock_staff_v38', { p_device_token: deviceToken }).then(({ data, error: listError }) => {
      if (listError) setError(listError.message);
      else {
        setStaffRows(data || []);
        setSelectedStaffId((current) => current || data?.[0]?.id || '');
      }
    });
  }, [state.device_trusted, deviceToken]);

  async function completeInitialSetup(event) {
    event.preventDefault();
    if (pin !== confirmPin) { setError('PIN confirmation does not match.'); return; }
    setBusy(true); setError('');
    const { error: setupError } = await supabase.rpc('bootstrap_pos_security_v38', {
      p_full_name: fullName.trim(), p_pin: pin, p_device_token: deviceToken, p_device_name: deviceName
    });
    setBusy(false);
    if (setupError) setError(setupError.message); else { setPin(''); setConfirmPin(''); await onRefresh(); }
  }

  async function trustDevice(event) {
    event.preventDefault();
    if (state.admin_pin_required && pin !== confirmPin) { setError('PIN confirmation does not match.'); return; }
    setBusy(true); setError('');
    const { error: trustError } = await supabase.rpc('trust_current_pos_device_v38', {
      p_device_token: deviceToken, p_device_name: deviceName, p_admin_pin: state.admin_pin_required ? pin : null
    });
    setBusy(false);
    if (trustError) setError(trustError.message); else { setPin(''); setConfirmPin(''); await onRefresh(); }
  }

  async function unlock(event) {
    event.preventDefault();
    if (!selectedStaffId) { setError('Select a user.'); return; }
    setBusy(true); setError('');
    const { data, error: unlockError } = await supabase.rpc('unlock_pos_staff_v38', {
      p_device_token: deviceToken, p_staff_id: selectedStaffId, p_pin: pin
    });
    setBusy(false);
    if (unlockError) { setError(unlockError.message); setPin(''); }
    else onUnlocked(data);
  }

  if (state.setup_required) {
    return (
      <div className="security-screen"><form className="security-card" onSubmit={completeInitialSetup}>
        <AppLogo className="security-mark security-logo" /><h1>Set up the owner</h1><p>This email account will authorize trusted devices. Create your personal 4-digit admin PIN.</p>
        {error && <div className="error-box">{error}</div>}
        <label>Admin name<input value={fullName} onChange={(e) => setFullName(e.target.value)} required /></label>
        <div className="security-pin-pair"><label>4-digit PIN<input type="password" inputMode="numeric" pattern="[0-9]{4}" maxLength="4" value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 4))} required /></label><label>Confirm PIN<input type="password" inputMode="numeric" pattern="[0-9]{4}" maxLength="4" value={confirmPin} onChange={(e) => setConfirmPin(e.target.value.replace(/\D/g, '').slice(0, 4))} required /></label></div>
        <button className="primary-button security-primary" disabled={busy}>{busy ? 'Setting up...' : 'Set Up Trusted Device'}</button>
        <button type="button" className="link-button" onClick={onLogout}>Use another email login</button>
      </form></div>
    );
  }

  if (!state.device_trusted) {
    return (
      <div className="security-screen"><form className="security-card" onSubmit={trustDevice}>
        <div className="security-mark">✓</div><h1>Trust this device</h1><p>{deviceName}</p><small>After this one-time email login, active users can unlock this browser using their personal PIN.</small>
        {error && <div className="error-box">{error}</div>}
        {!state.can_trust_device && <div className="error-box">This email is not linked to an active admin. Sign in with the owner email that completed security setup.</div>}
        {state.admin_pin_required && <div className="security-pin-pair"><label>New 4-digit admin PIN<input type="password" inputMode="numeric" pattern="[0-9]{4}" maxLength="4" value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 4))} required /></label><label>Confirm PIN<input type="password" inputMode="numeric" pattern="[0-9]{4}" maxLength="4" value={confirmPin} onChange={(e) => setConfirmPin(e.target.value.replace(/\D/g, '').slice(0, 4))} required /></label></div>}
        <button className="primary-button security-primary" disabled={busy || !state.can_trust_device}>{busy ? 'Please wait...' : 'Trust This Device'}</button>
        <button type="button" className="link-button" onClick={onLogout}>Logout</button>
      </form></div>
    );
  }

  return (
    <div className="security-screen"><form className="security-card unlock-card" onSubmit={unlock}>
      <div className="security-lock-heading"><AppLogo className="security-mark security-logo" /><div><h1>Who is using the POS?</h1><p>{state.device_name || deviceName} · Locks after {state.auto_lock_minutes || 5} minutes inactive</p></div></div>
      {error && <div className="error-box">{error}</div>}
      <div className="staff-unlock-grid">{staffRows.map((staff) => <button type="button" key={staff.id} className={selectedStaffId === staff.id ? 'staff-unlock-option selected' : 'staff-unlock-option'} onClick={() => { setSelectedStaffId(staff.id); setPin(''); setError(''); }}><span>{staff.full_name.slice(0, 1).toUpperCase()}</span><strong>{staff.full_name}</strong><small>{staff.role === 'admin' ? 'Admin' : 'Staff'}</small></button>)}</div>
      {!staffRows.length && <div className="muted-box">No users with PINs are available. Unlock with the admin after setting a PIN.</div>}
      <label className="unlock-pin-label">4-digit PIN<input autoFocus type="password" inputMode="numeric" pattern="[0-9]{4}" maxLength="4" value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 4))} placeholder="••••" required /></label>
      <button className="primary-button security-primary" disabled={busy || !selectedStaffId || pin.length !== 4}>{busy ? 'Checking...' : 'Unlock POS'}</button>
      <button type="button" className="link-button" onClick={onLogout}>Logout trusted device</button>
    </form></div>
  );
}

function AuthScreen() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  async function handleSubmit(event) {
    event.preventDefault();
    setBusy(true);
    setMessage('');

    const result = await supabase.auth.signInWithPassword({ email, password });

    if (result.error) setMessage(result.error.message);
    setBusy(false);
  }

  return (
    <div className="auth-screen">
      <form className="auth-card" onSubmit={handleSubmit}>
        <AppLogo className="auth-logo" />
        <h1>Computer Shop POS</h1>
        <p>Use the owner email and password to authorize this browser. Daily users will unlock it with their PIN.</p>

        <label>Email</label>
        <input value={email} onChange={(e) => setEmail(e.target.value)} type="email" required />

        <label>Password</label>
        <input value={password} onChange={(e) => setPassword(e.target.value)} type="password" required minLength={6} />

        {message && <div className="notice">{message}</div>}

        <button className="primary-button" disabled={busy}>
          {busy ? 'Please wait...' : 'Login'}
        </button>
      </form>
    </div>
  );
}

async function prepareAssistantImage(file) {
  const allowedTypes = ['image/jpeg', 'image/png', 'image/webp'];
  if (!allowedTypes.includes(file.type)) throw new Error('Use a JPG, PNG or WebP image.');
  if (file.size > 12 * 1024 * 1024) throw new Error('The image is too large. Choose one below 12 MB.');

  const source = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Could not read that image.'));
    reader.readAsDataURL(file);
  });
  const image = await new Promise((resolve, reject) => {
    const element = new Image();
    element.onload = () => resolve(element);
    element.onerror = () => reject(new Error('Could not open that image.'));
    element.src = source;
  });
  const maximumSide = 1600;
  const scale = Math.min(1, maximumSide / Math.max(image.naturalWidth, image.naturalHeight));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
  const mimeType = file.type === 'image/png' && file.size < 1.5 * 1024 * 1024 ? 'image/png' : 'image/jpeg';
  const compressed = canvas.toDataURL(mimeType, mimeType === 'image/jpeg' ? 0.82 : undefined);
  const data = compressed.split(',')[1] || '';
  if (!data) throw new Error('Could not prepare that image.');
  return { name: file.name, mimeType, data, preview: compressed };
}

const DEFAULT_ASSISTANT_SETTINGS = {
  default_language: 'en',
  response_style: 'concise',
  save_conversations: true,
  conversation_retention_days: 30,
  max_conversations_per_staff: 10,
  auto_speak_answers: false,
  custom_instructions: ''
};

function assistantQuestionRequestsProducts(question = '') {
  const text = String(question || '');
  const explicitStoreRequest = /\b(stock|in\s*stock|price|availability|inventory|product\s*match|item\s*code|sku|barcode|do\s+(?:we|you)\s+(?:have|sell|stock)|carry)\b/i.test(text);
  const searchForItem = /\b(?:find|search|show|lookup|look\s*up|check)\b.{0,70}\b(?:products?|items?|batter(?:y|ies)|chargers?|screens?|keyboards?|ram|memory|ssds?|hard\s*drives?|hdds?|adapters?|cables?|parts?|mice|mouse|monitors?|laptops?|desktops?)\b/i.test(text);
  const explicitCatalogueRequest = /\b(?:shop|store|our|pos)\b.{0,50}\b(?:products?|items?|availability|available)\b|\b(?:products?|items?)\b.{0,50}\b(?:shop|store|our|pos|available)\b/i.test(text);
  const modelShorthand = text.trim().length <= 120
    && /\b(?:batter(?:y|ies)|chargers?|screens?|keyboards?|ram|memory|ssds?|hard\s*drives?|hdds?|adapters?|cables?|parts?|mice|mouse|monitors?|laptops?|desktops?)\b/i.test(text)
    && /\b(?:[a-z]+[-_/]?\d+[a-z0-9-_/]*|\d+(?:\.\d+)?\s*(?:gb|tb|mb|w|v|mah|hz|inch|in))\b/i.test(text);
  return explicitStoreRequest || explicitCatalogueRequest || searchForItem || modelShorthand
    || /(ஸ்டாக்|விலை|கிடைக்குமா|பொருள்|தேடு|இருக்கிறதா)/i.test(text);
}

function assistantQuestionRequestsDocuments(question = '') {
  const text = String(question || '');
  return /\b(invoice|bill|receipt|document|transaction|sales?\s+(?:record|history|document|invoice)|purchase\s+(?:record|history|document|invoice))s?\b/i.test(text)
    || /\b(?:did|what|when|who|how\s+much)\b.{0,70}\b(?:buy|bought|purchase|purchased|pay|paid|refund|returned)\b/i.test(text)
    || /\b(?:buy|bought|purchase|purchased|pay|paid|refund|returned)\b.{0,50}\b(?:today|yesterday|date|day|month|number|history|record)\b/i.test(text);
}

function AssistantMessageText({ text = '' }) {
  const tokenPattern = /(\[[^\]]+\]\(https?:\/\/[^)\s]+\)|https?:\/\/[^\s]+)/g;
  return <div className="tech-message-text">{String(text).split(tokenPattern).map((part, index) => {
    const markdown = part.match(/^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)$/);
    if (markdown) return <a key={`${markdown[2]}-${index}`} href={markdown[2]} target="_blank" rel="noreferrer">{markdown[1]}</a>;
    if (/^https?:\/\//.test(part)) return <a key={`${part}-${index}`} href={part} target="_blank" rel="noreferrer">{part}</a>;
    return <span key={index}>{part}</span>;
  })}</div>;
}

function AssistantBusinessResults({ context, question = '', canOpenDocuments = false, onOpenDocument } = {}) {
  if (!context) return null;
  const summary = context.financial_summary || {};
  const period = context.period_summary || {};
  const hasPeriodSummary = Object.keys(period).length > 0;
  const customers = context.customers || [];
  const suppliers = context.suppliers || [];
  const documents = assistantQuestionRequestsDocuments(question) ? (context.documents || []) : [];
  const hasResults = context.show_financial_summary || hasPeriodSummary || customers.length || suppliers.length || documents.length;
  if (!hasResults) return <div className="tech-source-note">Business database checked. No matching record was found.</div>;

  return <div className="tech-business-results">
    <div className="tech-business-heading"><strong>Read-only POS records</strong>{context.checked_at && <small>Checked {new Date(context.checked_at).toLocaleString('en-LK')}</small>}</div>
    {context.show_financial_summary && <div className="tech-business-summary">
      <div><span>Customers owe shop</span><strong>{money(summary.customer_receivables)}</strong></div>
      <div><span>Customer credit owed</span><strong>{money(summary.customer_credit_owed)}</strong></div>
      <div><span>Supplier payables</span><strong>{money(summary.supplier_payables)}</strong></div>
    </div>}
    {hasPeriodSummary && <div className="tech-business-summary period">
      <div><span>Period sales</span><strong>{money(period.sales_total)}</strong></div>
      <div><span>Cash in</span><strong>{money(period.cash_in)}</strong></div>
      <div><span>Cash out</span><strong>{money(period.cash_out)}</strong></div>
    </div>}
    {customers.length > 0 && <div className="tech-business-list"><strong>Matching customers</strong>{customers.map((customer) => <div key={customer.id}><span>{customer.name}</span><small>{numberValue(customer.net_outstanding) > 0 ? `Owes shop ${money(customer.net_outstanding)}` : numberValue(customer.net_outstanding) < 0 ? `Shop credit ${money(Math.abs(numberValue(customer.net_outstanding)))}` : 'No outstanding balance'}</small></div>)}</div>}
    {suppliers.length > 0 && <div className="tech-business-list"><strong>Matching suppliers</strong>{suppliers.map((supplier) => <div key={supplier.id}><span>{supplier.name}</span><small>{numberValue(supplier.payable_balance) > 0 ? `Shop owes ${money(supplier.payable_balance)}` : 'No payable balance'}</small></div>)}</div>}
    {documents.length > 0 && <div className="tech-business-documents"><strong>Matching documents</strong>{documents.map((document) => <div key={document.id}><span><b>{document.document_no}</b><small>{document.party_name || 'Walk-in customer'} · {fmtDate(document.document_date)} · {documentTypeLabel(document.document_type)}</small></span><em>{money(document.total_amount)}</em>{canOpenDocuments && <button type="button" onClick={() => onOpenDocument?.(document)}>Open</button>}</div>)}</div>}
    <small className="tech-business-warning">Confidential snapshot. The assistant cannot edit records or make payments.</small>
  </div>;
}

function TechAssistantPage({ onOpenProduct, onOpenDocument, onClose, drawerMode = false, canOpenProducts = false, canOpenDocuments = false, canUseBusiness = false } = {}) {
  const [messages, setMessages] = useState([]);
  const [question, setQuestion] = useState('');
  const [image, setImage] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [model, setModel] = useState('Gemini');
  const [language, setLanguage] = useState('en');
  const [assistantSettings, setAssistantSettings] = useState(DEFAULT_ASSISTANT_SETTINGS);
  const [conversations, setConversations] = useState([]);
  const [conversationId, setConversationId] = useState('');
  const [loadingConversation, setLoadingConversation] = useState(false);
  const [listening, setListening] = useState(false);
  const [speakingMessageId, setSpeakingMessageId] = useState('');
  const fileInputRef = useRef(null);
  const conversationRef = useRef(null);
  const recognitionRef = useRef(null);
  const utteranceRef = useRef(null);

  useEffect(() => {
    loadAssistantWorkspace();
    return () => {
      recognitionRef.current?.abort?.();
      window.speechSynthesis?.cancel?.();
      utteranceRef.current = null;
    };
  }, []);

  async function loadAssistantWorkspace() {
    const [settingsResult, conversationsResult] = await Promise.all([
      supabase.rpc('assistant_get_settings_v45'),
      supabase.rpc('assistant_list_conversations_v45')
    ]);
    if (settingsResult.error || conversationsResult.error) {
      setError('Assistant memory is not ready. Run migration 045_ai_memory_pos_tools_voice.sql in Supabase, then redeploy the function.');
      return;
    }
    const nextSettings = { ...DEFAULT_ASSISTANT_SETTINGS, ...(settingsResult.data || {}) };
    setAssistantSettings(nextSettings);
    setLanguage(nextSettings.default_language === 'ta' ? 'ta' : 'en');
    setConversations(conversationsResult.data || []);
  }

  async function refreshConversations() {
    const { data, error: listError } = await supabase.rpc('assistant_list_conversations_v45');
    if (!listError) setConversations(data || []);
  }

  useEffect(() => {
    conversationRef.current?.scrollTo({ top: conversationRef.current.scrollHeight, behavior: 'smooth' });
  }, [messages, busy]);

  async function selectImage(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    setError('');
    try {
      setImage(await prepareAssistantImage(file));
    } catch (imageError) {
      setImage(null);
      setError(imageError.message || String(imageError));
    }
  }

  function clearImage() {
    setImage(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  }

  async function askAssistant(event) {
    event.preventDefault();
    const cleanQuestion = question.trim();
    if (!cleanQuestion) { setError('Enter a question first.'); return; }
    if (busy) return;
    stopSpeaking();

    const userMessage = { id: createClientId(), role: 'user', text: cleanQuestion, imageName: image?.name || '' };
    const requestHistory = messages.slice(-8).map((message) => ({ role: message.role, text: message.text }));
    setMessages((current) => [...current, userMessage]);
    setQuestion('');
    setBusy(true);
    setError('');
    try {
      const { data, error: functionError } = await supabase.functions.invoke('tech-assistant', {
        body: {
          question: cleanQuestion,
          history: requestHistory,
          image: image ? { mimeType: image.mimeType, data: image.data } : null,
          imageName: image?.name || '',
          language,
          conversationId: conversationId || null
        }
      });
      if (functionError) {
        let functionMessage = '';
        try {
          const details = await functionError.context?.json();
          functionMessage = details?.error || '';
        } catch {
          functionMessage = '';
        }
        throw new Error(functionMessage || functionError.message);
      }
      if (!data?.answer) throw new Error(data?.error || 'Gemini returned an empty answer.');
      setModel(data.model || 'Gemini');
      const assistantMessageId = createClientId();
      const assistantMessage = {
        id: assistantMessageId,
        role: 'assistant',
        text: data.answer,
        productMatches: data.productMatches || [],
        supplierMatches: data.supplierMatches || [],
        businessContext: data.businessContext || null,
        videoLinks: data.videoLinks || [],
        language: data.language || language
      };
      setMessages((current) => [...current, assistantMessage]);
      if (data.conversation?.id) setConversationId(data.conversation.id);
      if (assistantSettings.auto_speak_answers) speakAnswer(data.answer, data.language || language, assistantMessageId);
      refreshConversations();
      clearImage();
    } catch (assistantError) {
      setError(`${assistantError.message || String(assistantError)}${String(assistantError.message || assistantError).includes('Failed to send') ? ' Deploy the tech-assistant Edge Function and set GEMINI_API_KEY.' : ''}`);
    } finally {
      setBusy(false);
    }
  }

  function resetConversation() {
    recognitionRef.current?.abort?.();
    stopSpeaking();
    setMessages([]);
    setQuestion('');
    setError('');
    setConversationId('');
    setListening(false);
    clearImage();
  }

  async function openConversation(id) {
    stopSpeaking();
    setLoadingConversation(true);
    setError('');
    const { data, error: loadError } = await supabase.rpc('assistant_get_conversation_v45', { p_conversation_id: id });
    setLoadingConversation(false);
    if (loadError) { setError(loadError.message); return; }
    setConversationId(id);
    setLanguage(data?.conversation?.language === 'ta' ? 'ta' : 'en');
    setMessages((data?.messages || []).map((message) => ({
      ...message,
      id: message.id || createClientId(),
      imageName: message.metadata?.image_name || '',
      productMatches: message.metadata?.product_matches || [],
      supplierMatches: message.metadata?.supplier_matches || [],
      businessContext: message.metadata?.business_context || null,
      videoLinks: message.metadata?.video_links || [],
      language: data?.conversation?.language || language
    })));
  }

  async function deleteConversation(event, id) {
    event.stopPropagation();
    if (!window.confirm('Delete this saved assistant conversation?')) return;
    const { error: deleteError } = await supabase.rpc('assistant_delete_conversation_v45', { p_conversation_id: id });
    if (deleteError) { setError(deleteError.message); return; }
    if (conversationId === id) resetConversation();
    refreshConversations();
  }

  function startVoiceInput() {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      setError('Voice typing is not supported by this browser. Use Chrome on Android or type the question.');
      return;
    }
    if (listening) {
      recognitionRef.current?.stop?.();
      return;
    }
    stopSpeaking();
    setError('');
    const recognition = new SpeechRecognition();
    const originalQuestion = question.trim();
    recognition.lang = language === 'ta' ? 'ta-LK' : 'en-LK';
    recognition.interimResults = true;
    recognition.continuous = false;
    recognition.onstart = () => setListening(true);
    recognition.onend = () => setListening(false);
    recognition.onerror = (event) => {
      setListening(false);
      if (event.error !== 'aborted') setError(event.error === 'not-allowed' ? 'Microphone permission was blocked. Allow microphone access for this site.' : `Voice input stopped: ${event.error}.`);
    };
    recognition.onresult = (event) => {
      const transcript = Array.from(event.results).map((result) => result[0]?.transcript || '').join(' ').trim();
      setQuestion(`${originalQuestion}${originalQuestion && transcript ? ' ' : ''}${transcript}`);
    };
    recognitionRef.current = recognition;
    recognition.start();
  }

  function stopSpeaking() {
    window.speechSynthesis?.cancel?.();
    utteranceRef.current = null;
    setSpeakingMessageId('');
  }

  function speakAnswer(text, answerLanguage = language, messageId = 'automatic') {
    if (!window.speechSynthesis) { setError('Spoken answers are not supported by this browser.'); return; }
    if (speakingMessageId === messageId) { stopSpeaking(); return; }
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(String(text || '').replace(/(^|\n)[A-Za-z ]+:\s*/g, '$1'));
    utterance.lang = answerLanguage === 'ta' ? 'ta-LK' : 'en-LK';
    utterance.rate = answerLanguage === 'ta' ? 0.9 : 1;
    const voices = window.speechSynthesis.getVoices();
    const preferredVoice = voices.find((voice) => voice.lang.toLowerCase().startsWith(answerLanguage === 'ta' ? 'ta' : 'en'));
    if (preferredVoice) utterance.voice = preferredVoice;
    utterance.onend = () => setSpeakingMessageId((current) => current === messageId ? '' : current);
    utterance.onerror = () => setSpeakingMessageId((current) => current === messageId ? '' : current);
    utteranceRef.current = utterance;
    setSpeakingMessageId(messageId);
    window.speechSynthesis.speak(utterance);
  }

  return (
    <section className={drawerMode ? 'page-section tech-assistant-page tech-assistant-drawer-mode' : 'page-section tech-assistant-page'}>
      <div className="tech-assistant-header">
        <div><span className="tech-assistant-kicker">Gemini + shop database + staff handbook</span><h3>Shop Assistant</h3><p>Ask how to use the POS, or ask about repairs, stock and supplier lists{canUseBusiness ? ', or permission-approved customers, documents and balances' : ''}. Speak in English or Tamil.</p></div>
        <div className="tech-header-actions"><label>Answer language<select value={language} onChange={(event) => setLanguage(event.target.value)}><option value="en">English</option><option value="ta">Tamil · தமிழ்</option></select></label>{assistantSettings.save_conversations && conversations.length > 0 && <label className="tech-mobile-history">Saved chat<select value={conversationId} onChange={(event) => event.target.value ? openConversation(event.target.value) : resetConversation()}><option value="">New conversation</option>{conversations.map((conversation) => <option key={conversation.id} value={conversation.id}>{conversation.title}</option>)}</select></label>}<button type="button" className="secondary-button" onClick={resetConversation}>New Conversation</button>{drawerMode && <button type="button" className="secondary-button tech-drawer-close" aria-label="Close Tech Assistant" title="Close Tech Assistant" onClick={onClose}>×</button>}</div>
      </div>

      <div className="tech-assistant-layout">
        <aside className="panel-card tech-assistant-guide">
          <div className="tech-saved-conversations tech-saved-primary"><div className="tech-saved-heading"><div><span>HISTORY</span><h4>Conversations</h4></div>{assistantSettings.save_conversations && <small>{conversations.length}/{assistantSettings.max_conversations_per_staff}</small>}</div>{assistantSettings.save_conversations ? <>{conversations.map((conversation) => <button type="button" key={conversation.id} className={conversationId === conversation.id ? 'tech-conversation-link active' : 'tech-conversation-link'} onClick={() => openConversation(conversation.id)}><span><strong>{conversation.title}</strong><small>{conversation.message_count} messages · {fmtDate(conversation.updated_at)}</small></span><em onClick={(event) => deleteConversation(event, conversation.id)} title="Delete conversation">×</em></button>)}{!conversations.length && <div className="tech-history-empty"><strong>No saved conversations</strong><small>Your recent chats will appear here.</small></div>}</> : <div className="tech-history-empty"><strong>History is turned off</strong><small>An administrator can enable bounded conversation history in Settings.</small></div>}</div>
          <div className="tech-assistant-safety"><strong>Verify before fitting</strong><span>Confirm the exact model, part number, voltage, connector, polarity and dimensions. AI answers can be incomplete or wrong.</span></div>
          <small>Database access is read-only. {canUseBusiness ? 'Business answers follow your active staff permissions. ' : ''}Conversations keep text only, are capped, and expire automatically. Photos and microphone audio are not saved by this app. Unpaid Gemini API content may be used by Google to improve its products.</small>
        </aside>

        <div className="panel-card tech-chat-card">
          <div className="tech-chat-status"><div><span className="realtime-sync-dot" /><strong>{model}</strong></div><small>{canUseBusiness ? 'POS guidance, technical help and permission-aware read-only lookup' : 'POS staff guidance, technical help and read-only product lookup'}</small></div>
          <div className="tech-conversation" ref={conversationRef}>
            {!messages.length && <div className="tech-chat-empty"><span>AI</span><h4>{loadingConversation ? 'Loading conversation...' : 'What do you need?'}</h4><p>Ask how to complete a task in this POS, or ask for product stock, supplier parts or technical help{canUseBusiness ? ', purchases, documents and balances' : ''}. You can speak Tamil using the microphone.</p><div className="tech-staff-help-examples"><button type="button" onClick={() => setQuestion('How do I make an exchange bill?')}>How do I exchange an item?</button><button type="button" onClick={() => setQuestion('How do I create a COD or prepaid delivery order?')}>How do delivery orders work?</button><button type="button" onClick={() => setQuestion('How do I save a sale for admin review?')}>Save a sale for review</button></div></div>}
            {messages.map((message, messageIndex) => <article key={message.id} className={`tech-message ${message.role}`}>
              <div className="tech-message-heading"><strong>{message.role === 'user' ? 'You' : 'Tech Assistant'}</strong><div>{message.imageName && <small>Photo: {message.imageName}</small>}{message.role === 'assistant' && <button type="button" className={speakingMessageId === message.id ? 'tech-speak-button speaking' : 'tech-speak-button'} onClick={() => speakAnswer(message.text, message.language || language, message.id)}>{speakingMessageId === message.id ? 'Stop' : 'Read aloud'}</button>}</div></div>
              <AssistantMessageText text={message.text} />
              {message.productMatches?.length > 0 && assistantQuestionRequestsProducts(messages[messageIndex - 1]?.role === 'user' ? messages[messageIndex - 1].text : '') && <div className="tech-database-results">
                <div className="tech-database-results-heading"><strong>Matching POS products</strong><small>{message.productMatches.length} found · best matches first</small></div>
                {message.productMatches.slice(0, 8).map((product) => <div key={product.product_id} className="tech-product-result">
                  <div className="tech-product-main"><span><b>{product.item_code}</b>{product.name}</span>{product.category && <small>{product.category}</small>}</div>
                  <strong className="tech-product-price">{money(product.selling_price)}</strong>
                  <div className="tech-product-facts">
                    <span className={product.track_inventory === false || numberValue(product.available_qty) > 0 ? 'available' : 'unavailable'}>{product.track_inventory === false ? 'Non-stock item' : `${numberValue(product.available_qty)} available`}</span>
                    {product.track_inventory !== false && numberValue(product.reserved_qty) > 0 && <span>{numberValue(product.reserved_qty)} reserved</span>}
                    {product.track_inventory !== false && numberValue(product.in_transit_qty) > 0 && <span>{numberValue(product.in_transit_qty)} in transit</span>}
                    {product.track_inventory !== false && numberValue(product.damaged_qty) > 0 && <span className="warning">{numberValue(product.damaged_qty)} damaged</span>}
                    {numberValue(product.warranty_months) > 0 && <span>{numberValue(product.warranty_months)}-month warranty</span>}
                  </div>
                  {canOpenProducts && <button type="button" onClick={() => onOpenProduct?.(product)}>Open Product</button>}
                </div>)}
              </div>}
              {message.supplierMatches?.length > 0 && <div className="tech-source-note">Supplier memory used: {message.supplierMatches.map((entry) => `${entry.supplier_name} · ${entry.title}`).join(', ')}</div>}
              <AssistantBusinessResults context={message.businessContext} question={messages[messageIndex - 1]?.role === 'user' ? messages[messageIndex - 1].text : ''} canOpenDocuments={canOpenDocuments} onOpenDocument={onOpenDocument} />
              {message.videoLinks?.length > 0 && <div className="tech-video-suggestions"><strong>Suggested YouTube searches</strong>{message.videoLinks.map((link, index) => <a key={`${link.url}-${index}`} href={link.url} target="_blank" rel="noreferrer"><span>{link.title}</span><b>Open YouTube</b></a>)}</div>}
            </article>)}
            {busy && <article className="tech-message assistant loading"><div className="tech-message-heading"><strong>Tech Assistant</strong></div><div className="tech-thinking"><span /><span /><span /> Checking the details...</div></article>}
          </div>

          {error && <div className="error-box tech-assistant-error">{error}</div>}
          <form className="tech-assistant-composer" onSubmit={askAssistant}>
            {image && <div className="tech-image-preview"><img src={image.preview} alt="Selected technical reference" /><div><strong>{image.name}</strong><small>Compressed securely before sending</small></div><button type="button" className="secondary-button" onClick={clearImage}>Remove</button></div>}
            <textarea value={question} onChange={(event) => setQuestion(event.target.value)} placeholder={canUseBusiness ? 'Ask how to use the POS, or ask about repairs, stock, customers, documents or balances...' : 'Ask how to use the POS, or ask about repairs, compatible parts, stock or supplier lists...'} maxLength={2000} />
            <div className="tech-composer-actions">
              <label className="secondary-button tech-photo-button tech-tool-icon-button" aria-label="Add photo" title="Add photo">
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5.5h3l1.4-2h7.2l1.4 2h3a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-11a2 2 0 0 1 2-2Z" /><circle cx="12" cy="13" r="4" /></svg>
                <input ref={fileInputRef} type="file" accept="image/jpeg,image/png,image/webp" onChange={selectImage} />
              </label>
              <button type="button" aria-label={listening ? 'Stop listening' : language === 'ta' ? 'Speak Tamil' : 'Voice input'} title={listening ? 'Stop listening' : language === 'ta' ? 'Speak Tamil' : 'Voice input'} className={listening ? 'secondary-button tech-voice-button tech-tool-icon-button listening' : 'secondary-button tech-voice-button tech-tool-icon-button'} onClick={startVoiceInput}>
                {listening
                  ? <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2" /></svg>
                  : <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="8" y="3" width="8" height="12" rx="4" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3M8.5 21h7" /></svg>}
              </button>
              <small>{question.length}/2000</small>
              <button className="primary-button" disabled={busy || !question.trim()}>{busy ? 'Asking Gemini...' : 'Ask Gemini'}</button>
            </div>
          </form>
        </div>
      </div>
    </section>
  );
}




function POSScreen({ permissions = {}, isAdmin = false, appSettings = DEFAULT_APP_SETTINGS, desktop, offline = false, onDesktopSignIn, onOpenCustomerDocuments, onOpenCustomerProfile } = {}) {
  const can = (permission) => isAdmin || permissions?.[permission] === true;
  const allowNegativeStock = !offline && appSettings.allow_negative_pos_stock === true;
  const savedBills = safeReadJson(POS_DRAFTS_KEY, null);
  const initialBills = Array.isArray(savedBills?.bills) && savedBills.bills.length
    ? savedBills.bills.map((bill) => ({ ...bill, unconfirmedMode: Boolean(bill.editUnconfirmedId) }))
    : [emptyBill()];
  const [bills, setBills] = useState(initialBills);
  const [activeBillId, setActiveBillId] = useState(savedBills?.activeBillId || initialBills[0]?.id);
  const [search, setSearch] = useState('');
  const [assemblies, setAssemblies] = useState([]);
  const [assemblyPreview, setAssemblyPreview] = useState(null);
  const [selectedPosProduct, setSelectedPosProduct] = useState(null);
  const [posProductDraft, setPosProductDraft] = useState({ qty: 1, unitPrice: 0 });
  const [customerPriceHistory, setCustomerPriceHistory] = useState([]);
  const [customerPriceHistoryLoading, setCustomerPriceHistoryLoading] = useState(false);
  const [customerPriceHistoryError, setCustomerPriceHistoryError] = useState('');
  const [companySettings, setCompanySettings] = useState(DEFAULT_COMPANY_SETTINGS);
  const [savedInvoiceReceipt, setSavedInvoiceReceipt] = useState(null);
  const [categories, setCategories] = useState([]);
  const [posCategoryId, setPosCategoryId] = useState(savedBills?.posCategoryId || 'root');
  const { rows: onlineProducts, loading: productsLoading, error: productSearchError, reload: loadProducts } = useCatalogSearch({
    query: search,
    enabled: !offline && posCategoryId !== 'assemblies' && (Boolean(search.trim()) || posCategoryId !== 'root'),
    scope: posCategoryId === 'wholesale-catalog' ? 'wholesale' : posCategoryId === 'consignment-catalog' ? 'consignment' : 'all',
    categoryIds: !search.trim() && !['root', 'assemblies', 'wholesale-catalog', 'consignment-catalog', 'uncategorized'].includes(posCategoryId) ? [posCategoryId] : null,
    uncategorized: !search.trim() && posCategoryId === 'uncategorized', limit: 1000
  });
  const cachedProducts = desktop?.state?.products;
  const reportDesktopOffline = desktop?.reportOffline;
  const products = useMemo(() => offline ? rankProductSearchResults((cachedProducts || []).map((product) => ({
    product_id: product.id, item_code: product.code, name: product.name, barcode: product.barcode,
    selling_price: product.cents / 100, available_qty: product.qty, track_inventory: true, inventory_ownership: 'owned'
  })), search).slice(0, 1000) : onlineProducts, [offline, cachedProducts, onlineProducts, search]);
  useEffect(() => {
    if (!offline && productSearchError && isDesktopConnectionError(productSearchError)) reportDesktopOffline?.();
  }, [offline, productSearchError, reportDesktopOffline]);
  const [customers, setCustomers] = useState([]);
  const [paymentMethods, setPaymentMethods] = useState([]);
  const [message, setMessage] = useState('');
  const [saving, setSaving] = useState(false);
  const saveInProgress = useRef(false);
  const [showDesktopSetup, setShowDesktopSetup] = useState(false);
  const [localReceipts, setLocalReceipts] = useState(null);
  const [showCustomerPanel, setShowCustomerPanel] = useState(false);
  const [showPaymentPanel, setShowPaymentPanel] = useState(false);
  const [paymentDraft, setPaymentDraft] = useState([]);
  const [paymentTargetMode, setPaymentTargetMode] = useState('current');
  const [customPaymentAmount, setCustomPaymentAmount] = useState('');
  const [customPaymentDirection, setCustomPaymentDirection] = useState('in');
  const [lineAmountInput, setLineAmountInput] = useState('');
  const [pendingChequePayment, setPendingChequePayment] = useState(null);
  const [chequeDraft, setChequeDraft] = useState({ cheque_number: '', cheque_date: todayInputDate(), cheque_bank_name: '' });
  const [showReturnLookup, setShowReturnLookup] = useState(false);
  const [returnSearch, setReturnSearch] = useState('');
  const [returnInvoice, setReturnInvoice] = useState(null);
  const [returnItems, setReturnItems] = useState([]);
  const [returnInvoiceMatches, setReturnInvoiceMatches] = useState([]);
  const [returnPartyFilter, setReturnPartyFilter] = useState('eligible');
  const [returnBusy, setReturnBusy] = useState(false);
  const [newCustomer, setNewCustomer] = useState({ name: '', phone: '', address: '' });
  const posGridRef = useRef(null);
  const paymentLinesRef = useRef(null);
  const returnLookupRequestRef = useRef(0);
  const priceHistoryRequestRef = useRef(0);

  const [posLeftPercent, setPosLeftPercent] = useState(() => Number(window.localStorage.getItem('computer_shop_pos_split_left_percent') || 52));
  const [isResizingPos, setIsResizingPos] = useState(false);
  const [mobilePosPanel, setMobilePosPanel] = useState('products');
  const [wholesaleBusy, setWholesaleBusy] = useState(false);
  const [wholesaleProductCount, setWholesaleProductCount] = useState(0);
  const [consignmentProductCount, setConsignmentProductCount] = useState(0);
  const [showWholesaleAdmin, setShowWholesaleAdmin] = useState(false);
  const [pendingWholesaleTransfers, setPendingWholesaleTransfers] = useState([]);
  const [showSavedDrafts, setShowSavedDrafts] = useState(false);
  const [savedDrafts, setSavedDrafts] = useState([]);
  const [savedDraftsBusy, setSavedDraftsBusy] = useState(false);
  const wholesaleRefreshAtRef = useRef(Number(window.localStorage.getItem('shop_pos_wholesale_catalog_refreshed_at') || 0));

  const activeBill = bills.find((bill) => bill.id === activeBillId) || bills[0] || emptyBill();
  const selectedCustomer = customers.find((row) => row.id === activeBill.customerId);
  const localCashId = desktop?.state?.cash;
  const cashName = paymentMethods.find((method) => method.id === localCashId)?.name || 'Cash';
  const availablePaymentMethods = offline
    ? [{ id: localCashId, name: cashName, is_paid_method: true, affects_cashflow: true }]
    : paymentMethods;
  const visiblePaymentMethods = sortPaymentMethods(availablePaymentMethods
    .filter((method) => (
      !method.name.toLowerCase().includes('store credit')
      && (selectedCustomer || method.is_paid_method !== false)
    )))
    .sort((a, b) => {
      if (a.id === appSettings.default_payment_method_id) return -1;
      if (b.id === appSettings.default_payment_method_id) return 1;
      return 0;
    });
  const storedCustomerOutstanding = selectedCustomer ? numberValue(selectedCustomer.due_balance) - numberValue(selectedCustomer.store_credit_balance) : 0;
  const currentOutstanding = selectedCustomer
    ? storedCustomerOutstanding - (
      activeBill.editInvoiceId
      && activeBill.editInvoiceOriginalCustomerId === selectedCustomer.id
        ? numberValue(activeBill.editInvoiceOutstandingDelta)
        : 0
    )
    : 0;
  const paymentLines = Array.isArray(activeBill.paymentLines) ? activeBill.paymentLines : [];

  const subtotal = useMemo(() => activeBill.items.reduce((sum, item) => sum + Number(item.lineTotal || 0), 0), [activeBill.items]);
  const cartDiscount = activeBill.cartDiscountType === 'percent'
    ? subtotal * (Number(activeBill.cartDiscountValue || 0) / 100)
    : Number(activeBill.cartDiscountValue || 0);
  const total = subtotal < 0 ? subtotal + Math.abs(cartDiscount) : subtotal - cartDiscount;
  const useExistingCustomerCredit = activeBill.useExistingCustomerCredit === true;
  const balanceUsedForCurrentBill = useExistingCustomerCredit
    ? total > 0 && currentOutstanding < 0
      ? Math.min(Math.abs(currentOutstanding), Math.abs(total))
      : total < 0 && currentOutstanding > 0
        ? Math.min(currentOutstanding, Math.abs(total))
        : 0
    : 0;
  // POS payment lines belong to this bill only. Existing shop credit may offset
  // the bill, but old customer debt is paid from Customers & Suppliers.
  const amountToSettleCurrentBill = Math.max(Math.abs(roundMoney(total)) - balanceUsedForCurrentBill, 0);

  const categoryChildren = useMemo(() => {
    if (['assemblies', 'wholesale-catalog', 'consignment-catalog'].includes(posCategoryId)) return [];
    return categories
      .filter((cat) => {
        if (posCategoryId !== 'root') return cat.parent_id === posCategoryId;
        return !cat.parent_id && (cat.path || cat.name || '').trim().toLowerCase() !== 'wholesale catalog';
      })
      .sort((a, b) => categoryDisplayName(a).localeCompare(categoryDisplayName(b)));
  }, [categories, posCategoryId]);

  const wholesaleRootCategory = useMemo(() => categories.find((cat) => (
    !cat.parent_id && (cat.path || cat.name || '').trim().toLowerCase() === 'wholesale catalog'
  )) || null, [categories]);
  const currentCategory = categories.find((cat) => cat.id === posCategoryId);
  const breadcrumb = useMemo(() => {
    if (posCategoryId === 'assemblies') return [{ id: 'root', name: 'Products' }, { id: 'assemblies', name: 'PC Assemblies' }];
    if (posCategoryId === 'wholesale-catalog') return [{ id: 'root', name: 'Products' }, { id: 'wholesale-catalog', name: 'Wholesale Catalog' }];
    if (posCategoryId === 'consignment-catalog') return [{ id: 'root', name: 'Products' }, { id: 'consignment-catalog', name: 'Consignment Items' }];
    if (posCategoryId === 'root') return [{ id: 'root', name: 'Products' }];
    const names = (currentCategory?.path || currentCategory?.name || '').split('/').filter(Boolean);
    const crumbs = [{ id: 'root', name: 'Products' }];
    let current = '';
    names.forEach((name) => {
      current = current ? `${current}/${name}` : name;
      const found = categories.find((cat) => cat.path === current);
      if (found) crumbs.push({ id: found.id, name: found.name });
    });
    return crumbs;
  }, [posCategoryId, currentCategory, categories]);

  useEffect(() => {
    if (offline) return;
    loadCategories();
    loadPosAssemblies();
    loadWholesaleProductCount();
    loadConsignmentProductCount();
    loadCustomers();
    loadPaymentMethods();
    fetchCompanySettings().then(setCompanySettings).catch(() => {});
    refreshWholesaleCatalog({ silent: true, onlyIfStale: true });
  }, [offline]);

  useEffect(() => {
    if (!offline) return;
    setShowCustomerPanel(false);
    setShowReturnLookup(false);
    setShowSavedDrafts(false);
    setShowWholesaleAdmin(false);
    setAssemblyPreview(null);
    setSelectedPosProduct(null);
    setPendingChequePayment(null);
    setPaymentDraft((lines) => lines.filter((line) => line.paymentMethodId === localCashId));
  }, [offline, localCashId]);

  useRealtimeRefresh(['products', 'stock_balances', 'stock_movements', 'categories', 'product_assemblies', 'product_assembly_items'], () => {
    loadCategories();
    loadProducts({ force: true });
    loadPosAssemblies();
    loadConsignmentProductCount();
  });
  useRealtimeRefresh(['retail_wholesale_product_links'], () => {
    loadWholesaleProductCount();
    loadProducts({ force: true });
  });
  useRealtimeRefresh(['documents', 'document_items', 'customers', 'cashflow_entries'], () => {
    loadCustomers();
    if (showReturnLookup) loadReturnInvoiceOptions();
    if (showSavedDrafts) loadSavedDrafts(false);
  });
  useRealtimeRefresh(['payment_methods'], loadPaymentMethods);
  useRealtimeRefresh(['company_settings'], () => fetchCompanySettings().then(setCompanySettings).catch(() => {}));

  useEffect(() => {
    if (!offline && activeBill.customerId && !customers.some((row) => row.id === activeBill.customerId)) loadCustomers();
  }, [activeBill.customerId]);

  useEffect(() => {
    const rawQuote = window.localStorage.getItem(QUOTE_TO_POS_KEY);
    if (!rawQuote) return;
    try {
      const quote = JSON.parse(rawQuote);
      window.localStorage.removeItem(QUOTE_TO_POS_KEY);
      if (!quote?.items?.length) return;
      const sourceType = quote.sourceDocumentType || (quote.quoteId ? 'quotation' : '');
      const isUnconfirmedEdit = quote.mode === 'unconfirmed_edit';
      const isUnconfirmedConvert = quote.mode === 'unconfirmed_convert';
      const isInvoiceEdit = quote.mode === 'invoice_edit';
      const quoteBill = {
        ...emptyBill(quote.sourceDocumentNo || quote.quoteNo ? `From ${quote.sourceDocumentNo || quote.quoteNo}` : 'Document to invoice'),
        customerId: quote.customerId || '',
        customerName: quote.customerName || '',
        items: quote.items.map((item) => recalcItem({
          id: createClientId(),
          product_id: item.product_id,
          item_code: item.item_code,
          name: item.description || item.name || item.item_code || 'Quote item',
          qty: Number(item.qty || 0),
          unitPrice: Number(item.unit_price || item.unitPrice || 0),
          unitCost: Number(item.unit_cost || item.unitCost || 0),
          originalSaleItemId: isInvoiceEdit ? item.id : null,
          discountType: item.discount_type || item.discountType || 'none',
          discountValue: Number(item.discount_value || item.discountValue || 0),
          isReturn: Number(item.qty || 0) < 0,
          // A legitimate return always has an original invoice-item link. Older
          // Swap rows may predate line_kind, so an unlinked negative row is
          // safely restored as a Swap when the invoice is reopened.
          isComponentCredit: item.line_kind === 'component_credit' || (Number(item.qty || 0) < 0 && !item.source_document_item_id),
          returnCondition: item.return_condition || 'sellable',
          sourceDocumentItemId: item.source_document_item_id || '',
          returnReason: item.return_reason || '',
          availableQty: item.available_qty,
          trackInventory: item.track_inventory !== false,
          lineTotal: Number(item.line_total || 0)
        })),
        selectedItemId: '',
        cartDiscountType: quote.cartDiscountType || quote.cart_discount_type || 'amount',
        cartDiscountValue: Number(quote.cartDiscountValue ?? quote.cart_discount_value ?? 0),
        paymentLines: (quote.paymentLines || []).map((line) => ({
          id: createClientId(),
          paymentMethodId: line.paymentMethodId || line.payment_method_id || '',
          paymentMethodName: line.paymentMethodName || line.payment_method_name || 'Payment',
          isPaidMethod: line.isPaidMethod ?? line.is_paid_method ?? true,
          amount: Number(line.amount || 0),
          direction: line.direction || 'in',
          chequeNumber: line.chequeNumber || line.cheque_number || '',
          chequeDate: line.chequeDate || line.cheque_date || '',
          chequeBankName: line.chequeBankName || line.cheque_bank_name || ''
        })),
        notes: quote.notes || (sourceType === 'quotation' ? `Converted from quotation ${quote.quoteNo || ''}` : ''),
        sourceQuoteId: quote.quoteId || '',
        sourceQuoteNo: quote.quoteNo || '',
        sourceReservationId: quote.reservationId || '',
        sourceReservationNo: quote.reservationNo || '',
        useExistingCustomerCredit: quote.reservationId ? true : quote.useExistingCustomerCredit === true,
        sourceDocumentId: quote.sourceDocumentId || '',
        sourceDocumentNo: quote.sourceDocumentNo || '',
        sourceDocumentType: sourceType,
        editUnconfirmedId: isUnconfirmedEdit ? quote.sourceDocumentId || '' : '',
        editInvoiceId: isInvoiceEdit ? quote.sourceDocumentId || '' : '',
        editInvoiceOriginalCustomerId: isInvoiceEdit ? quote.customerId || '' : '',
        editInvoiceOutstandingDelta: isInvoiceEdit ? Number(quote.originalOutstandingDelta || 0) : 0,
        editInvoiceDocumentDate: isInvoiceEdit ? businessDateInput(quote.documentDate || '') || todayInputDate() : '',
        documentNo: isUnconfirmedEdit || isInvoiceEdit ? quote.sourceDocumentNo || '' : '',
        unconfirmedMode: isUnconfirmedEdit
      };
      quoteBill.selectedItemId = quoteBill.items[0]?.id || '';
      setBills((current) => [...current, quoteBill]);
      setActiveBillId(quoteBill.id);
      setMessage(isUnconfirmedEdit
        ? `Loaded draft ${quote.sourceDocumentNo || ''} for editing.`
        : isInvoiceEdit
          ? `Loaded ${quote.sourceDocumentNo || ''} for correction. Saving will safely replace its posted effects.`
        : isUnconfirmedConvert
          ? `Loaded ${quote.sourceDocumentNo || ''}. Review it, then save to confirm the sale.`
          : quote.reservationId
            ? `Loaded reservation ${quote.reservationNo || ''}. Its advance is available as customer credit; select payment only for the remaining amount.`
            : `Loaded quotation ${quote.quoteNo || ''}. Choose the customer or continue as walk-in, then take payment.`);
    } catch {
      window.localStorage.removeItem(QUOTE_TO_POS_KEY);
    }
  }, []);

  useEffect(() => {
    if (offline || !showReturnLookup) return undefined;
    const timeout = setTimeout(() => loadReturnInvoiceOptions(), 180);
    return () => clearTimeout(timeout);
  }, [offline, showReturnLookup, returnSearch, returnPartyFilter, activeBill.customerId]);

  useEffect(() => {
    window.localStorage.setItem(POS_DRAFTS_KEY, JSON.stringify({ bills, activeBillId, posCategoryId }));
  }, [bills, activeBillId, posCategoryId]);

  useEffect(() => {
    if (!showPaymentPanel || paymentDraft.length === 0 || !window.matchMedia('(max-width: 900px)').matches) return undefined;
    const frame = window.requestAnimationFrame(() => {
      paymentLinesRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [showPaymentPanel, paymentDraft.length]);

  useEffect(() => {
    if (!isResizingPos) return undefined;

    function handleMouseMove(event) {
      const rect = posGridRef.current?.getBoundingClientRect();
      if (!rect?.width) return;
      const nextPercent = ((event.clientX - rect.left) / rect.width) * 100;
      const clamped = Math.min(68, Math.max(36, nextPercent));
      setPosLeftPercent(clamped);
      window.localStorage.setItem('computer_shop_pos_split_left_percent', String(clamped));
    }

    function stopResize() {
      setIsResizingPos(false);
    }

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', stopResize);
    document.body.classList.add('pos-resizing');

    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', stopResize);
      document.body.classList.remove('pos-resizing');
    };
  }, [isResizingPos]);

  async function loadCategories() {
    const { data, error } = await supabase.from('categories').select('id, name, parent_id, path').order('path', { ascending: true });
    if (error) setMessage(error.message);
    else setCategories(data || []);
  }

  async function loadPosAssemblies() {
    const { data, error } = await supabase.from('product_assembly_pos_view').select('*').eq('is_active', true).order('assembly_code');
    if (error) setMessage(error.message); else setAssemblies(data || []);
  }

  async function loadCustomers() {
    const fields = 'id, name, phone, address, party_code, store_credit_balance, due_balance';
    const { data, error } = await supabase.from('customers').select(fields).order('name').limit(500);
    if (error) { setMessage(error.message); return; }
    const loadedIds = new Set((data || []).map((row) => row.id));
    const additionalIds = [...new Set([...customers.map((row) => row.id), ...bills.map((bill) => bill.customerId)])]
      .filter((id) => id && !loadedIds.has(id));
    let additional = [];
    if (additionalIds.length) {
      const result = await supabase.from('customers').select(fields).in('id', additionalIds);
      if (result.error) setMessage(result.error.message);
      else additional = result.data || [];
    }
    setCustomers((current) => {
      const merged = new Map(current.map((row) => [row.id, row]));
      [...(data || []), ...additional].forEach((row) => merged.set(row.id, row));
      return [...merged.values()].sort((left, right) => left.name.localeCompare(right.name));
    });
  }

  async function loadPaymentMethods() {
    const { data, error } = await supabase
      .from('payment_methods')
      .select('*')
      .eq('is_active', true)
      .order('name');
    if (error) {
      setMessage(error.message);
      return;
    }
    setPaymentMethods(sortPaymentMethods((data || []).filter((method) => !method.name.toLowerCase().includes('store credit'))));
  }

  async function loadWholesaleProductCount() {
    const { count, error } = await supabase
      .from('retail_wholesale_product_links')
      .select('id', { count: 'exact', head: true })
      .eq('is_enabled', true);
    if (!error) setWholesaleProductCount(count || 0);
  }

  async function loadConsignmentProductCount() {
    const { count, error } = await supabase
      .from('products')
      .select('id', { count: 'exact', head: true })
      .eq('is_active', true)
      .eq('inventory_ownership', 'consignment');
    if (!error) setConsignmentProductCount(count || 0);
  }

  async function refreshWholesaleCatalog({ silent = false, onlyIfStale = false } = {}) {
    if (wholesaleBusy || (!can('pos_sales') && !can('manage_products'))) return;
    if (onlyIfStale && Date.now() - wholesaleRefreshAtRef.current < 5 * 60 * 1000) return;
    setWholesaleBusy(true);
    if (!silent) setMessage('');
    const { data, error } = await supabase.functions.invoke('retail-wholesale-bridge', {
      body: { action: 'refresh_catalog' }
    });
    if (error || !data?.success) {
      if (!silent) setMessage(readableError(data?.error || error, 'Wholesale catalog refresh failed.'));
    } else {
      wholesaleRefreshAtRef.current = Date.now();
      window.localStorage.setItem('shop_pos_wholesale_catalog_refreshed_at', String(wholesaleRefreshAtRef.current));
      await loadCategories();
      await loadWholesaleProductCount();
      await loadProducts({ force: true });
      if (!silent) setMessage(`Wholesale Catalog refreshed: ${data.catalog?.products || 0} products.`);
    }
    setWholesaleBusy(false);
  }

  async function loadPendingWholesaleTransfers(openPanel = true) {
    const { data, error } = await supabase.rpc('get_pending_retail_wholesale_transfers_v76');
    if (error) {
      setMessage(/get_pending_retail_wholesale_transfers_v76|schema cache|could not find/i.test(error.message || '')
        ? 'Run migration 076_retail_wholesale_bridge.sql before viewing Wholesale transfers.'
        : error.message);
      return;
    }
    setPendingWholesaleTransfers(Array.isArray(data) ? data : []);
    if (openPanel) setShowWholesaleAdmin(true);
  }

  async function showSavedInvoiceReceiptForDocument(invoiceSummary, sourceBill = null) {
    const documentId = invoiceSummary?.id;
    if (!documentId) throw new Error('The completed invoice ID was not returned.');

    const [documentRes, itemRes, flowRes] = await Promise.all([
      supabase.from('documents').select('*').eq('id', documentId).maybeSingle(),
      supabase.from('document_items').select('*').eq('document_id', documentId).order('created_at'),
      supabase.from('cashflow_entries').select('id, entry_type, account_name, amount, description, created_at, payment_method_id, payment_methods(name)').eq('document_id', documentId).order('created_at')
    ]);
    if (documentRes.error) throw documentRes.error;
    if (!documentRes.data) throw new Error('The completed invoice could not be loaded.');

    let party = customers.find((row) => row.id === documentRes.data.customer_id) || null;
    if (documentRes.data.customer_id) {
      const partyRes = await supabase.from('customers').select('*').eq('id', documentRes.data.customer_id).maybeSingle();
      if (!partyRes.error && partyRes.data) party = partyRes.data;
    }
    const sourcePaymentNames = (sourceBill?.paymentLines || []).map((line) => line.paymentMethodName).filter(Boolean);
    const flowPaymentNames = (flowRes.data || []).map((flow) => flow.payment_methods?.name || flow.account_name).filter(Boolean);
    const documentPaymentName = paymentMethods.find((method) => method.id === documentRes.data.payment_method_id)?.name;
    const paymentNames = [...new Set([...sourcePaymentNames, ...flowPaymentNames, documentPaymentName].filter(Boolean))];
    const partyOutstandingAfter = party
      ? numberValue(party.due_balance) - numberValue(party.store_credit_balance)
      : null;
    const savedDocument = {
      ...invoiceSummary,
      ...documentRes.data,
      payment_method_name: paymentNames.join(' + '),
      party,
      party_outstanding_after: partyOutstandingAfter
    };
    setSavedInvoiceReceipt({
      document: savedDocument,
      items: !itemRes.error && itemRes.data ? itemRes.data : [],
      flows: !flowRes.error && flowRes.data ? flowRes.data : []
    });
    return savedDocument;
  }

  async function retryWholesaleTransfer(entry) {
    const transferId = typeof entry === 'string' ? entry : entry?.id;
    const isReplacement = typeof entry === 'object' && entry?.kind === 'replacement';
    const sourceBill = bills.find((bill) => bill.id === transferId) || null;
    setWholesaleBusy(true); setMessage('');
    try {
      const { data, error } = await supabase.functions.invoke('retail-wholesale-bridge', {
        body: {
          action: 'retry',
          ...(isReplacement ? { replacement_id: transferId } : { transfer_id: transferId })
        }
      });
      if (error || !data?.success) {
        setMessage(readableError(data?.error || error, 'Wholesale transfer retry failed.'));
      } else if (data.cancelled) {
        renewBillAfterWholesaleCancellation(transferId);
        setMessage(`Wholesale transfer removed. ${sourceBill ? 'The POS bill is still available as a new sale.' : ''}`);
      } else {
        let receiptError = null;
        try {
          await showSavedInvoiceReceiptForDocument(data.invoice, sourceBill);
        } catch (errorLoadingReceipt) {
          receiptError = errorLoadingReceipt;
        }
        if (sourceBill) closeBillById(transferId, true);
        setShowWholesaleAdmin(false);
        const operationLabel = isReplacement ? 'Wholesale invoice correction' : 'Wholesale transfer';
        setMessage(receiptError
          ? `${operationLabel} completed as Retail invoice ${data.invoice?.document_no || ''}, but its receipt actions could not be loaded: ${readableError(receiptError, 'Unknown receipt error')}`
          : `${operationLabel} completed as Retail invoice ${data.invoice?.document_no || ''}.`);
      }
      await loadPendingWholesaleTransfers(false);
      await loadCustomers();
      await loadProducts({ force: true });
    } catch (retryError) {
      setMessage(readableError(retryError, 'Wholesale transfer retry failed.'));
    } finally {
      setWholesaleBusy(false);
    }
  }

  function renewBillAfterWholesaleCancellation(transferId) {
    if (!bills.some((bill) => bill.id === transferId)) return;
    const replacementId = createClientId();
    setBills((current) => current.map((bill) => bill.id === transferId
      ? { ...bill, id: replacementId, documentNo: '' }
      : bill));
    if (activeBillId === transferId) setActiveBillId(replacementId);
  }

  async function cancelPendingWholesaleTransfer(transfer) {
    if (!window.confirm(`Remove pending Wholesale transfer ${transfer.retail_sale_reference}? If Wholesale already posted an invoice, it will be cancelled and its stock restored. The unsaved POS bill will remain available.`)) return;
    setWholesaleBusy(true);
    setMessage('');
    try {
      const { data, error } = await supabase.functions.invoke('retail-wholesale-bridge', {
        body: { action: 'dismiss_pending', transfer_id: transfer.id }
      });
      if (error || !data?.success || !data?.cancelled) {
        const detail = await readableFunctionError(error, data, 'Wholesale transfer cancellation failed');
        setMessage(/Unsupported bridge action/i.test(detail)
          ? 'The deployed Retail bridge is outdated. Deploy the current retail-wholesale-bridge Edge Function, then try Remove again.'
          : detail);
      } else {
        renewBillAfterWholesaleCancellation(transfer.id);
        setMessage(`Pending Wholesale transfer ${transfer.retail_sale_reference} removed. If its POS bill was open, it is ready to save as a new sale.`);
        await loadProducts({ force: true });
      }
      await loadPendingWholesaleTransfers(false);
    } catch (cancelError) {
      setMessage(readableError(cancelError, 'Wholesale transfer cancellation failed.'));
    } finally {
      setWholesaleBusy(false);
    }
  }

  async function loadSavedDrafts(openPanel = true) {
    setSavedDraftsBusy(true);
    if (openPanel) setShowSavedDrafts(true);
    const { data, error } = await supabase
      .from('documents')
      .select('id, document_no, customer_id, total_amount, paid_amount, balance_amount, document_date, created_at, notes, unconfirmed_payments, unconfirmed_header, created_by_staff_id')
      .eq('document_type', 'unconfirmed_sale')
      .eq('status', 'unconfirmed')
      .order('created_at', { ascending: false })
      .limit(200);
    if (error) setMessage(readableError(error, 'Draft sales could not be loaded.'));
    else setSavedDrafts(data || []);
    setSavedDraftsBusy(false);
  }

  async function openSavedDraft(draft, mode = 'unconfirmed_edit') {
    setSavedDraftsBusy(true);
    setMessage('');
    const { data: draftItems, error } = await supabase
      .from('document_items')
      .select('*')
      .eq('document_id', draft.id)
      .order('created_at');
    if (error || !draftItems?.length) {
      setMessage(error ? readableError(error, 'This draft could not be opened.') : 'This draft has no items.');
      setSavedDraftsBusy(false);
      return;
    }
    const existingBill = bills.find((bill) => bill.sourceDocumentId === draft.id || bill.editUnconfirmedId === draft.id);
    const customer = customers.find((row) => row.id === draft.customer_id);
    const header = draft.unconfirmed_header || {};
    const isEdit = mode === 'unconfirmed_edit';
    const draftBill = {
      ...emptyBill(`Draft ${draft.document_no}`),
      id: existingBill?.id || createClientId(),
      customerId: draft.customer_id || '',
      customerName: customer?.name || '',
      items: draftItems.map((item) => recalcItem({
        id: createClientId(),
        product_id: item.product_id,
        item_code: item.item_code,
        name: item.description || item.item_code || 'Draft item',
        qty: Number(item.qty || 0),
        unitPrice: Number(item.unit_price || 0),
        unitCost: Number(item.unit_cost || 0),
        discountType: item.discount_type || 'none',
        discountValue: Number(item.discount_value || 0),
        isReturn: false,
        trackInventory: true,
        lineTotal: Number(item.line_total || 0)
      })),
      cartDiscountType: header.cart_discount_type || 'amount',
      cartDiscountValue: Number(header.cart_discount_value || 0),
      paymentLines: (draft.unconfirmed_payments || []).map((line) => ({
        id: createClientId(),
        paymentMethodId: line.paymentMethodId || line.payment_method_id || '',
        paymentMethodName: line.paymentMethodName || line.payment_method_name || 'Payment',
        isPaidMethod: line.isPaidMethod ?? line.is_paid_method ?? true,
        amount: Number(line.amount || 0),
        direction: line.direction || 'in',
        chequeNumber: line.chequeNumber || line.cheque_number || '',
        chequeDate: line.chequeDate || line.cheque_date || '',
        chequeBankName: line.chequeBankName || line.cheque_bank_name || ''
      })),
      notes: draft.notes || '',
      sourceDocumentId: draft.id,
      sourceDocumentNo: draft.document_no,
      sourceDocumentType: 'unconfirmed_sale',
      editUnconfirmedId: isEdit ? draft.id : '',
      documentNo: isEdit ? draft.document_no : '',
      unconfirmedMode: isEdit
    };
    draftBill.selectedItemId = draftBill.items[0]?.id || '';
    setBills((current) => existingBill
      ? current.map((bill) => bill.id === existingBill.id ? draftBill : bill)
      : [...current, draftBill]);
    setActiveBillId(draftBill.id);
    setShowSavedDrafts(false);
    setSavedDraftsBusy(false);
    setMessage(isEdit
      ? `Draft ${draft.document_no} opened. Changes can be saved back to the shared draft.`
      : `Draft ${draft.document_no} opened for final review and posting.`);
  }

  function addBill() {
    const bill = emptyBill(`Bill ${bills.length + 1}`);
    setBills((current) => [...current, bill]);
    setActiveBillId(bill.id);
  }

  function updateBillById(billId, patch) {
    setBills((current) => current.map((bill) => (bill.id === billId ? { ...bill, ...patch } : bill)));
  }

  function updateActiveBill(patch) {
    updateBillById(activeBill.id, patch);
  }

  async function loadCustomerPriceHistory(product, customer) {
    const requestId = ++priceHistoryRequestRef.current;
    setCustomerPriceHistory([]);
    setCustomerPriceHistoryError('');
    if (!customer?.id || !product?.product_id) {
      setCustomerPriceHistoryLoading(false);
      return;
    }

    setCustomerPriceHistoryLoading(true);
    const { data: customerDocuments, error: documentError } = await supabase
      .from('documents')
      .select('id, document_no, document_date, created_at, status')
      .eq('customer_id', customer.id)
      .eq('document_type', 'invoice')
      .order('document_date', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(75);

    if (requestId !== priceHistoryRequestRef.current) return;
    if (documentError) {
      setCustomerPriceHistoryError(documentError.message);
      setCustomerPriceHistoryLoading(false);
      return;
    }

    const validDocuments = (customerDocuments || []).filter((document) => !['void', 'voided', 'cancelled'].includes(String(document.status || '').toLowerCase()));
    if (!validDocuments.length) {
      setCustomerPriceHistoryLoading(false);
      return;
    }

    const documentMap = new Map(validDocuments.map((document) => [document.id, document]));
    const { data: soldLines, error: lineError } = await supabase
      .from('document_items')
      .select('id, document_id, qty, unit_price, discount_type, discount_value, line_total')
      .in('document_id', validDocuments.map((document) => document.id))
      .eq('product_id', product.product_id)
      .gt('qty', 0)
      .limit(100);

    if (requestId !== priceHistoryRequestRef.current) return;
    if (lineError) {
      setCustomerPriceHistoryError(lineError.message);
      setCustomerPriceHistoryLoading(false);
      return;
    }

    const history = (soldLines || [])
      .map((line) => {
        const document = documentMap.get(line.document_id);
        const qty = Math.abs(numberValue(line.qty));
        return document ? {
          ...line,
          document,
          effectiveUnitPrice: qty > 0 ? roundMoney(Math.abs(numberValue(line.line_total)) / qty) : numberValue(line.unit_price)
        } : null;
      })
      .filter(Boolean)
      .sort((a, b) => new Date(b.document.document_date || b.document.created_at) - new Date(a.document.document_date || a.document.created_at))
      .slice(0, 8);

    setCustomerPriceHistory(history);
    setCustomerPriceHistoryLoading(false);
  }

  function openPosProductPicker(product) {
    const trackInventory = product.track_inventory !== false;
    const availableQty = Number(product.available_qty || 0);
    const alreadyInCart = activeBill.items
      .filter((item) => item.product_id === product.product_id && !item.isReturn && Number(item.qty || 0) > 0)
      .reduce((sum, item) => sum + Number(item.qty || 0), 0);
    setMessage('');
    setSelectedPosProduct(product);
    setPosProductDraft({ qty: 1, unitPrice: Number(product.selling_price || 0) });
    if (!offline) loadCustomerPriceHistory(product, selectedCustomer);
  }

  function addProduct(product, requestedQty = 1, requestedUnitPrice = null) {
    const trackInventory = product.track_inventory !== false;
    const availableQty = Number(product.available_qty || 0);
    if (!allowNegativeStock && trackInventory && availableQty <= 0) {
      setMessage(`${product.item_code || product.name} has no available stock.`);
      return;
    }
    const alreadyInCart = activeBill.items
      .filter((item) => item.product_id === product.product_id && !item.isReturn && Number(item.qty || 0) > 0)
      .reduce((sum, item) => sum + Number(item.qty || 0), 0);
    const remainingQty = trackInventory && !allowNegativeStock ? Math.max(availableQty - alreadyInCart, 0) : Number.POSITIVE_INFINITY;
    if (!allowNegativeStock && trackInventory && remainingQty <= 0) {
      setMessage(`${product.item_code || product.name}: maximum available quantity is ${availableQty}.`);
      return false;
    }
    const cleanRequestedQty = Math.max(Number(requestedQty || 0), 0);
    const qty = trackInventory && !allowNegativeStock ? Math.min(cleanRequestedQty, remainingQty) : cleanRequestedQty;
    const unitPrice = Number(requestedUnitPrice ?? product.selling_price ?? 0);
    const minimumProfitPercent = Math.max(numberValue(appSettings.minimum_profit_percent, 5), 0);
    const minimumPrice = numberValue(product.avg_cost) * (1 + minimumProfitPercent / 100);
    if (minimumProfitPercent > 0 && numberValue(product.avg_cost) > 0 && unitPrice + 0.005 < minimumPrice) {
      setMessage(`${product.item_code || product.name} cannot be sold below ${money(minimumPrice)} (${minimumProfitPercent}% above cost).`);
      return false;
    }
    if (qty <= 0) {
      setMessage('Quantity must be greater than zero.');
      return false;
    }
    // Products selected normally may merge only with another normal line. Assembly
    // component lines stay separate so additions/upgrades do not inherit their discount.
    const existing = activeBill.items.find((item) => (
      item.product_id === product.product_id
      && !item.isReturn
      && !item.assemblyGroupId
      && roundMoney(item.unitPrice) === roundMoney(unitPrice)
      && Number(item.qty || 0) > 0
    ));
    if (existing) {
      const nextQty = Number(existing.qty || 0) + qty;
      updateItem(existing.id, {
        qty: nextQty,
        availableQty,
        trackInventory,
        wholesaleProductId: product.wholesale_product_id || existing.wholesaleProductId || '',
        isWholesaleLinked: product.is_wholesale_linked === true || existing.isWholesaleLinked === true,
        inventoryOwnership: product.inventory_ownership || existing.inventoryOwnership || 'owned'
      });
      updateActiveBill({ selectedItemId: existing.id });
      if (!allowNegativeStock && trackInventory && cleanRequestedQty > remainingQty) setMessage(`${product.item_code || product.name}: quantity limited to available stock (${availableQty}).`);
      return true;
    }
    const item = recalcItem({
      id: createClientId(),
      product_id: product.product_id,
      item_code: product.item_code,
      name: product.name,
      qty,
      unitPrice,
      unitCost: Number(product.avg_cost || 0),
      discountType: 'amount',
      discountValue: 0,
      isReturn: false,
      isComponentCredit: false,
      returnCondition: 'sellable',
      availableQty,
      trackInventory,
      wholesaleProductId: product.wholesale_product_id || '',
      wholesaleAvailableQty: product.wholesale_available_qty,
      isWholesaleLinked: product.is_wholesale_linked === true,
      inventoryOwnership: product.inventory_ownership || 'owned',
      lineTotal: unitPrice * qty
    });
    updateActiveBill({ items: [...activeBill.items, item], selectedItemId: item.id });
    if (!allowNegativeStock && trackInventory && cleanRequestedQty > remainingQty) setMessage(`${product.item_code || product.name}: quantity limited to available stock (${availableQty}).`);
    return true;
  }

  function confirmPosProduct(event) {
    event.preventDefault();
    if (!selectedPosProduct) return;
    const added = addProduct(selectedPosProduct, posProductDraft.qty, posProductDraft.unitPrice);
    if (added) {
      setSelectedPosProduct(null);
      setPosProductDraft({ qty: 1, unitPrice: 0 });
      setMobilePosPanel('bill');
    }
  }

  function addAssemblyToCart(assembly) {
    const components = Array.isArray(assembly?.components) ? assembly.components : [];
    if (!components.length) { setMessage('This assembly has no components.'); return; }
    const shortages = allowNegativeStock ? [] : components.filter((component) => {
      if (component.track_inventory === false) return false;
      const alreadyInCart = activeBill.items.filter((item) => item.product_id === component.product_id && !item.isReturn && Number(item.qty || 0) > 0).reduce((sum, item) => sum + Number(item.qty || 0), 0);
      return alreadyInCart + numberValue(component.qty) > numberValue(component.available_qty);
    });
    if (shortages.length) {
      setMessage(`Cannot add ${assembly.name}. Not enough stock: ${shortages.map((item) => `${item.item_code} needs ${numberValue(item.qty)}, available ${numberValue(item.available_qty)}`).join('; ')}.`);
      return;
    }

    const groupId = createClientId();
    const componentGrosses = components.map((component) => (
      roundMoney(numberValue(component.qty) * numberValue(component.selling_price))
    ));
    const componentGrossTotal = roundMoney(componentGrosses.reduce((sum, value) => sum + value, 0));
    const assemblyDiscountTotal = Math.min(
      Math.max(roundMoney(numberValue(assembly.discount_amount)), 0),
      componentGrossTotal
    );
    let remainingDiscount = assemblyDiscountTotal;
    const nextItems = components.map((component, index) => {
      const qty = numberValue(component.qty);
      const isLastComponent = index === components.length - 1;
      // Use clean whole-rupee amounts where possible. The final component receives
      // the rounding remainder so all component discounts exactly match the package.
      const proportionalDiscount = componentGrossTotal > 0
        ? assemblyDiscountTotal * componentGrosses[index] / componentGrossTotal
        : 0;
      const lineDiscount = isLastComponent
        ? roundMoney(remainingDiscount)
        : Math.min(Math.round(proportionalDiscount), remainingDiscount);
      remainingDiscount = roundMoney(remainingDiscount - lineDiscount);
      return recalcItem({
        id: createClientId(), product_id: component.product_id, item_code: component.item_code,
        name: component.name, qty, unitPrice: numberValue(component.selling_price), unitCost: numberValue(component.avg_cost),
        discountType: 'amount', discountValue: lineDiscount,
        isReturn: false, returnCondition: 'sellable', availableQty: numberValue(component.available_qty),
        isComponentCredit: false,
        trackInventory: component.track_inventory !== false,
        assemblyGroupId: groupId, assemblyId: assembly.id, assemblyCode: assembly.assembly_code,
        assemblyName: assembly.name, lineTotal: 0
      });
    });
    updateActiveBill({ items: [...activeBill.items, ...nextItems], selectedItemId: nextItems[0]?.id || '' });
    setAssemblyPreview(null);
    setMobilePosPanel('bill');
    setMessage(`${assembly.name} added with ${components.length} separate component lines and ${money(assemblyDiscountTotal)} allocated discount.`);
  }

  function recalcItem(item) {
    const gross = Number(item.qty || 0) * Number(item.unitPrice || 0);
    const discountType = lineDiscountMode(item.discountType);
    const discount = discountType === 'percent'
      ? Math.abs(gross) * (Number(item.discountValue || 0) / 100)
      : Number(item.discountValue || 0);
    return { ...item, discountType, lineTotal: gross < 0 ? gross + discount : gross - discount };
  }

  function updateItem(itemId, patch) {
    const currentItem = activeBill.items.find((item) => item.id === itemId);
    let safePatch = patch;
    if (!allowNegativeStock && currentItem && currentItem.trackInventory !== false && Object.prototype.hasOwnProperty.call(patch, 'qty') && Number(patch.qty) >= 0 && !currentItem.isReturn) {
      const availableQty = Number(currentItem.availableQty ?? products.find((product) => product.product_id === currentItem.product_id)?.available_qty ?? Infinity);
      const otherQty = activeBill.items
        .filter((item) => item.id !== itemId && item.product_id === currentItem.product_id && !item.isReturn && Number(item.qty || 0) > 0)
        .reduce((sum, item) => sum + Number(item.qty || 0), 0);
      const maxForLine = Math.max(availableQty - otherQty, 0);
      if (Number(patch.qty) > maxForLine) {
        safePatch = { ...patch, qty: maxForLine };
        setMessage(`${currentItem.item_code || currentItem.name}: quantity limited to available stock (${availableQty}).`);
      }
    }
    const items = activeBill.items.map((item) => item.id === itemId ? recalcItem({ ...item, ...safePatch }) : item);
    updateActiveBill({ items });
  }

  async function loadReturnInvoiceOptions() {
    const requestId = ++returnLookupRequestRef.current;
    setReturnBusy(true);
    const cleanSearch = returnSearch.trim();
    const invoiceQuery = () => supabase
      .from('documents')
      .select('id, document_no, document_date, created_at, customer_id, total_amount, customers:customers!documents_customer_id_fkey(id, name, phone)')
      .eq('document_type', 'invoice')
      .order('document_date', { ascending: false })
      .order('created_at', { ascending: false });
    const eligibleInvoiceQuery = (sourceQuery) => {
      if (!activeBill.customerId) return sourceQuery.is('customer_id', null);
      if (returnPartyFilter === 'customer') return sourceQuery.eq('customer_id', activeBill.customerId);
      if (returnPartyFilter === 'walkin') return sourceQuery.is('customer_id', null);
      return sourceQuery.or(`customer_id.eq.${activeBill.customerId},customer_id.is.null`);
    };

    let data = [];
    let error = null;
    if (!cleanSearch) {
      const result = await eligibleInvoiceQuery(invoiceQuery()).limit(40);
      data = result.data || [];
      error = result.error;
    } else {
      const pattern = `%${cleanSearch}%`;
      const [numberResult, codeResult, nameResult] = await Promise.all([
        eligibleInvoiceQuery(invoiceQuery()).ilike('document_no', pattern).limit(60),
        supabase.from('document_items').select('document_id, item_code, description').gt('qty', 0).ilike('item_code', pattern).limit(250),
        supabase.from('document_items').select('document_id, item_code, description').gt('qty', 0).ilike('description', pattern).limit(250)
      ]);
      error = numberResult.error || codeResult.error || nameResult.error;
      if (!error) {
        const matchingItems = [...(codeResult.data || []), ...(nameResult.data || [])];
        const matchingDocumentIds = [...new Set(matchingItems.map((row) => row.document_id).filter(Boolean))].slice(0, 120);
        let productDocuments = [];
        if (matchingDocumentIds.length) {
          const productResult = await eligibleInvoiceQuery(invoiceQuery()).in('id', matchingDocumentIds).limit(60);
          error = productResult.error;
          productDocuments = productResult.data || [];
        }
        if (!error) {
          const matchedItemsByDocument = new Map();
          matchingItems.forEach((row) => {
            if (!matchedItemsByDocument.has(row.document_id)) matchedItemsByDocument.set(row.document_id, []);
            const label = [row.item_code, row.description].filter(Boolean).join(' · ');
            if (label && !matchedItemsByDocument.get(row.document_id).includes(label)) matchedItemsByDocument.get(row.document_id).push(label);
          });
          const byId = new Map();
          [...(numberResult.data || []), ...productDocuments].forEach((invoice) => byId.set(invoice.id, {
            ...invoice,
            matchedItems: (matchedItemsByDocument.get(invoice.id) || []).slice(0, 3)
          }));
          data = [...byId.values()]
            .sort((left, right) => new Date(right.document_date || right.created_at) - new Date(left.document_date || left.created_at))
            .slice(0, 60);
        }
      }
    }
    if (requestId !== returnLookupRequestRef.current) return [];
    setReturnBusy(false);
    if (error) {
      setReturnInvoiceMatches([]);
      setMessage(error.message);
      return [];
    }
    setReturnInvoiceMatches(data || []);
    return data || [];
  }

  async function findReturnInvoice(event) {
    event?.preventDefault();
    setMessage('');
    const matches = await loadReturnInvoiceOptions();
    if (!matches.length) setMessage(`No ${selectedCustomer ? `${selectedCustomer.name} or Walk-in` : 'Walk-in'} invoices match that invoice number or product.`);
  }

  async function chooseReturnInvoice(invoice) {
    if (!invoice) return;
    if (activeBill.customerId && invoice.customer_id && activeBill.customerId !== invoice.customer_id) {
      setMessage(`Choose an invoice belonging to ${selectedCustomer?.name || 'the selected customer'} or Walk-in Customer.`);
      return;
    }
    if (!activeBill.customerId && invoice.customer_id) {
      setMessage('Select that invoice customer on the POS bill first. Walk-in mode only shows Walk-in invoices.');
      return;
    }
    setReturnBusy(true); setMessage('');
    const { data: soldRows, error: itemError } = await supabase.from('document_items').select('*').eq('document_id', invoice.id).gt('qty', 0).order('created_at');
    if (itemError) { setReturnBusy(false); setMessage(itemError.message); return; }
    const soldProductIds = [...new Set((soldRows || []).map((row) => row.product_id).filter(Boolean))];
    const { data: productTypes, error: productTypeError } = soldProductIds.length
      ? await supabase.from('products').select('id, track_inventory').in('id', soldProductIds)
      : { data: [], error: null };
    if (productTypeError) { setReturnBusy(false); setMessage(productTypeError.message); return; }
    const trackInventoryMap = new Map((productTypes || []).map((row) => [row.id, row.track_inventory !== false]));
    const sourceIds = (soldRows || []).map((row) => row.id);
    const { data: priorReturns, error: returnError } = sourceIds.length
      ? await supabase.from('document_items').select('source_document_item_id, qty').in('source_document_item_id', sourceIds)
      : { data: [], error: null };
    if (returnError) { setReturnBusy(false); setMessage('Run migration 036 before using invoice returns.'); return; }
    const returnedByItem = new Map();
    (priorReturns || []).forEach((row) => returnedByItem.set(row.source_document_item_id, numberValue(returnedByItem.get(row.source_document_item_id)) + Math.abs(numberValue(row.qty))));
    setReturnInvoice(invoice);
    setReturnItems((soldRows || []).map((row) => ({ ...row, trackInventory: trackInventoryMap.get(row.product_id) !== false, selected: false, returnQty: 1, damaged: false, reason: '', remainingQty: Math.max(numberValue(row.qty) - numberValue(returnedByItem.get(row.id)), 0) })));
    setReturnBusy(false);
  }

  async function addInvoiceReturns(exchangeSameItem = false) {
    if (!can('process_returns')) { setMessage('The active user does not have permission to process returns.'); return; }
    const chosen = returnItems.filter((row) => row.selected && numberValue(row.returnQty) > 0 && numberValue(row.returnQty) <= numberValue(row.remainingQty));
    if (!chosen.length) { setMessage('Select at least one return item and quantity.'); return; }
    if (activeBill.customerId && returnInvoice.customer_id && activeBill.customerId !== returnInvoice.customer_id) { setMessage('This bill already belongs to a different customer. Open a new bill for this return.'); return; }
    setReturnBusy(true);
    const productIds = [...new Set(chosen.map((row) => row.product_id).filter(Boolean))];
    const { data: stockRows, error: stockError } = productIds.length ? await supabase.from('product_stock_view').select('product_id, available_qty, track_inventory').in('product_id', productIds) : { data: [], error: null };
    if (stockError) { setReturnBusy(false); setMessage(stockError.message); return; }
    const stockMap = new Map((stockRows || []).map((row) => [row.product_id, { availableQty: numberValue(row.available_qty), trackInventory: row.track_inventory !== false }]));
    if (exchangeSameItem) {
      const unavailable = chosen.find((row) => {
        const stock = stockMap.get(row.product_id);
        return stock?.trackInventory !== false && numberValue(stock?.availableQty) < numberValue(row.returnQty);
      });
      if (unavailable) { setReturnBusy(false); setMessage(`${unavailable.item_code || unavailable.description}: not enough sellable stock for exchange.`); return; }
    }
    const added = [];
    chosen.forEach((row) => {
      const qty = numberValue(row.returnQty);
      const proportionalDiscount = row.discount_type === 'amount' ? roundMoney(numberValue(row.discount_value) * qty / Math.abs(numberValue(row.qty))) : numberValue(row.discount_value);
      const stock = stockMap.get(row.product_id);
      const shared = { product_id: row.product_id, item_code: row.item_code, name: row.description, unitPrice: numberValue(row.unit_price), unitCost: numberValue(row.unit_cost), discountType: row.discount_type || 'none', discountValue: proportionalDiscount, trackInventory: stock?.trackInventory !== false };
      added.push(recalcItem({ id: createClientId(), ...shared, qty: -qty, isReturn: true, isComponentCredit: false, returnCondition: row.damaged ? 'warranty_damaged' : 'sellable', sourceDocumentItemId: row.id, returnReason: row.reason || '', sourceInvoiceNo: returnInvoice.document_no }));
      if (exchangeSameItem) added.push(recalcItem({ id: createClientId(), ...shared, qty, isReturn: false, isComponentCredit: false, returnCondition: 'sellable', availableQty: numberValue(stock?.availableQty), sourceDocumentItemId: null, returnReason: '' }));
    });
    updateActiveBill({ items: [...activeBill.items, ...added], customerId: activeBill.customerId || returnInvoice.customer_id || '', selectedItemId: added[0]?.id || '', paymentLines: [], notes: `${activeBill.notes || ''}${activeBill.notes ? '\n' : ''}${exchangeSameItem ? 'Exchange' : 'Return'} from ${returnInvoice.document_no}` });
    setShowReturnLookup(false); setReturnInvoice(null); setReturnItems([]); setReturnInvoiceMatches([]); setReturnSearch(''); setReturnBusy(false);
    setMessage(`${exchangeSameItem ? 'Exchange' : 'Return'} items from ${returnInvoice.document_no} added to POS.`);
  }

  function removeItem(itemId = activeBill.selectedItemId) {
    updateActiveBill({ items: activeBill.items.filter((item) => item.id !== itemId), selectedItemId: '' });
  }

  function addSelectedProductAsComponentCredit() {
    const product = selectedPosProduct;
    if (!product || !can('process_returns')) return;
    if (product.track_inventory === false) { setMessage('Only inventory-tracked products can be received as a Swap.'); return; }
    if (product.is_wholesale_linked === true) { setMessage('Wholesale Catalog items cannot be received as a Swap. Use a normal Retail product.'); return; }
    if (product.inventory_ownership === 'consignment') { setMessage('Consignment items cannot be received as a shop-owned Swap.'); return; }
    const qty = Math.abs(numberValue(posProductDraft.qty));
    const unitPrice = Math.max(numberValue(posProductDraft.unitPrice), 0);
    if (qty <= 0) { setMessage('Quantity must be greater than zero.'); return; }
    const item = recalcItem({
      id: createClientId(), product_id: product.product_id, item_code: product.item_code, name: product.name,
      qty: -qty, unitPrice, unitCost: numberValue(product.avg_cost), discountType: 'amount', discountValue: 0,
      isReturn: true, isComponentCredit: true, returnCondition: 'sellable', sourceDocumentItemId: null,
      returnReason: 'Component removed from customer device / upgrade credit', availableQty: numberValue(product.available_qty),
      trackInventory: true, isWholesaleLinked: false, inventoryOwnership: 'owned'
    });
    updateActiveBill({ items: [...activeBill.items, item], selectedItemId: item.id, paymentLines: [] });
    setSelectedPosProduct(null);
    setPosProductDraft({ qty: 1, unitPrice: 0 });
    setMobilePosPanel('bill');
    setMessage(`${product.name} added as a Swap. The credit reduces this bill and the removed part is added to sellable stock without changing its average cost.`);
  }

  function markSelectedItemAsComponentCredit() {
    const selectedItem = activeBill.items.find((item) => item.id === activeBill.selectedItemId);
    if (!selectedItem) { setMessage('Select the removed component in the bill first.'); return; }
    if (selectedItem.isReturn && !selectedItem.isComponentCredit) { setMessage('An invoice-linked return cannot be changed into a Swap.'); return; }
    if (selectedItem.isWholesaleLinked) { setMessage('Wholesale Catalog items cannot be received as a Swap. Add or use a normal Retail product instead.'); return; }
    if (selectedItem.inventoryOwnership === 'consignment') { setMessage('Consignment items cannot be received as a shop-owned Swap.'); return; }
    if (selectedItem.trackInventory === false) { setMessage('Only inventory-tracked products can be received as a Swap.'); return; }
    const quantity = Math.max(Math.abs(numberValue(selectedItem.qty)), 1);
    const items = activeBill.items.map((item) => item.id === selectedItem.id ? recalcItem({
      ...item,
      qty: -quantity,
      isReturn: true,
      isComponentCredit: true,
      returnCondition: 'sellable',
      sourceDocumentItemId: null,
      sourceInvoiceNo: '',
      returnReason: 'Component removed from customer device / upgrade credit'
    }) : item);
    updateActiveBill({ items, paymentLines: [] });
    setMessage(`${selectedItem.name} marked as a Swap. Its amount is deducted from this bill and the quantity is added to sellable stock without changing its average cost.`);
  }

  function closeBillById(billId, resetUnconfirmedModes = false) {
    const remainingBills = bills.filter((bill) => bill.id !== billId);
    if (remainingBills.length === 0) {
      const fresh = emptyBill('Bill 1');
      setBills([fresh]);
      setActiveBillId(fresh.id);
      return;
    }
    const remaining = remainingBills
      .map((bill) => resetUnconfirmedModes ? { ...bill, unconfirmedMode: Boolean(bill.editUnconfirmedId) } : bill);
    setBills(remaining);
    if (activeBillId === billId || !remaining.some((bill) => bill.id === activeBillId)) setActiveBillId(remaining[0].id);
  }

  function closeBill(resetUnconfirmedModes = false) {
    closeBillById(activeBill.id, resetUnconfirmedModes);
  }

  function voidCurrentBill() {
    if (!can('void_sales')) { setMessage('The active user does not have permission to void bills.'); return; }
    const hasDraftContent = activeBill.items.length > 0 || paymentLines.length > 0 || numberValue(activeBill.cartDiscountValue) !== 0;
    if (hasDraftContent && !window.confirm('Void this unsaved bill? Its items, discounts, and payment lines will be removed.')) return;
    closeBill(true);
    setMessage('Current unsaved bill was voided.');
  }

  function setCustomer(customerId, selected = null) {
    const customer = selected || customers.find((row) => row.id === customerId);
    if (selected) setCustomers((current) => [...current.filter((row) => row.id !== selected.id), selected]);
    const safePaymentLines = customerId ? paymentLines : paymentLines.filter((line) => line.isPaidMethod !== false);
    updateActiveBill({ customerId, customerName: customer?.name || '', paymentLines: safePaymentLines });
    if (!customerId && safePaymentLines.length !== paymentLines.length) {
      setPaymentDraft((current) => current.filter((line) => line.isPaidMethod !== false));
      setMessage('Credit payment was removed because walk-in customers cannot keep a balance.');
    }
  }

  async function addCustomer(event) {
    event.preventDefault();
    setMessage('');
    const payload = {
      name: newCustomer.name.trim(),
      phone: newCustomer.phone.trim() || null,
      address: newCustomer.address.trim() || null
    };
    const { data, error } = await supabase.from('customers').insert(payload).select('id, name, phone, address, store_credit_balance, due_balance').single();
    if (error) {
      setMessage(error.message);
      return;
    }
    setCustomers((current) => [...current, data].sort((a, b) => a.name.localeCompare(b.name)));
    updateActiveBill({ customerId: data.id, customerName: data.name });
    setNewCustomer({ name: '', phone: '', address: '' });
    setShowCustomerPanel(false);
  }

  function currentBillTarget(shouldUseCustomerCredit = useExistingCustomerCredit) {
    const balanceUsed = shouldUseCustomerCredit
      ? total > 0 && currentOutstanding < 0
        ? Math.min(Math.abs(currentOutstanding), Math.abs(total))
        : total < 0 && currentOutstanding > 0
          ? Math.min(currentOutstanding, Math.abs(total))
          : 0
      : 0;
    return {
      amount: Math.max(Math.abs(roundMoney(total)) - balanceUsed, 0),
      direction: total >= 0 ? 'in' : 'out',
      label: total >= 0 ? 'Current bill amount to collect' : 'Current bill amount to refund',
      balanceUsed
    };
  }

  function openPaymentPanel() {
    setPaymentDraft(offline ? paymentLines.filter((line) => line.paymentMethodId === localCashId) : paymentLines);
    setLineAmountInput('');
    setShowPaymentPanel(true);
  }

  function paymentLineTotal(lines = paymentDraft) {
    return lines.reduce((sum, line) => sum + Number(line.amount || 0), 0);
  }

  function paymentNetForBalance(lines = paymentDraft) {
    const paidIn = lines.filter((line) => line.direction === 'in' && line.isPaidMethod !== false).reduce((sum, line) => sum + Number(line.amount || 0), 0);
    const refundOut = lines.filter((line) => line.direction === 'out' && line.isPaidMethod !== false).reduce((sum, line) => sum + Number(line.amount || 0), 0);
    return { paidIn, refundOut };
  }

  function setCustomerCreditUsage(enabled) {
    const nextTarget = currentBillTarget(enabled).amount;
    let remaining = nextTarget;
    const adjustedLines = paymentDraft.reduce((rows, line) => {
      if (remaining <= 0.005) return rows;
      const amount = Math.min(Math.max(numberValue(line.amount), 0), remaining);
      if (amount <= 0.005) return rows;
      rows.push({ ...line, amount: roundMoney(amount) });
      remaining = roundMoney(remaining - amount);
      return rows;
    }, []);
    updateActiveBill({ useExistingCustomerCredit: enabled, paymentLines: adjustedLines });
    setPaymentDraft(adjustedLines);
    setLineAmountInput('');
  }

  function paymentMethodByName(name) {
    const clean = name.toLowerCase();
    return visiblePaymentMethods.find((method) => method.name.toLowerCase() === clean)
      || visiblePaymentMethods.find((method) => method.name.toLowerCase().includes(clean));
  }

  function addPaymentLine(method, amountOverride = null) {
    if (method?.is_paid_method === false && !selectedCustomer) {
      setMessage('Select a customer before using Credit or keeping any balance.');
      setShowPaymentPanel(false);
      document.querySelector('.pos-customer-search-trigger')?.click();
      return;
    }
    const target = currentBillTarget();
    const currentTotal = paymentLineTotal();
    const remaining = Math.max(target.amount - currentTotal, 0);
    const requestedAmount = amountOverride !== null
      ? Number(amountOverride || 0)
      : Number(lineAmountInput || remaining || target.amount || 0);
    const amount = Math.min(requestedAmount, remaining);
    if (!method || amount <= 0) return;
    if (requestedAmount > remaining + 0.005) setMessage('POS payments cannot exceed the current bill. Record old-balance payments from Customers & Suppliers.');
    if (method.requires_cheque_details) {
      setPendingChequePayment({ method, amount, direction: target.direction });
      setChequeDraft({ cheque_number: '', cheque_date: todayInputDate(), cheque_bank_name: '' });
      return;
    }
    const line = {
      id: createClientId(),
      paymentMethodId: method.id,
      paymentMethodName: method.name,
      amount,
      direction: target.direction,
      isPaidMethod: method.is_paid_method !== false,
      affectsCashflow: method.affects_cashflow !== false
    };
    setPaymentDraft((current) => [...current, line]);
    setLineAmountInput('');
  }

  function confirmChequePayment(event) {
    event.preventDefault();
    if (!pendingChequePayment || !chequeDraft.cheque_number.trim() || !chequeDraft.cheque_date) return;
    const { method, amount, direction } = pendingChequePayment;
    setPaymentDraft((current) => [...current, {
      id: createClientId(),
      paymentMethodId: method.id,
      paymentMethodName: method.name,
      amount,
      direction,
      isPaidMethod: true,
      affectsCashflow: true,
      chequeNumber: chequeDraft.cheque_number.trim(),
      chequeDate: chequeDraft.cheque_date,
      chequeBankName: chequeDraft.cheque_bank_name.trim()
    }]);
    setLineAmountInput('');
    setPendingChequePayment(null);
  }

  function quickPayment(method) {
    const target = currentBillTarget(false);
    if (!method) return;
    if (target.amount <= 0) {
      updateActiveBill({ paymentLines: [] });
      setMessage('This document has no payment amount.');
      return;
    }
    const line = {
      id: createClientId(),
      paymentMethodId: method.id,
      paymentMethodName: method.name,
      amount: target.amount,
      direction: target.direction,
      isPaidMethod: method.is_paid_method !== false,
      affectsCashflow: method.affects_cashflow !== false
    };
    updateActiveBill({ paymentLines: [line], useExistingCustomerCredit: false });
    setShowPaymentPanel(false);
    setMessage(`Payment set: ${method.name} ${money(target.amount)}.`);
  }

  function quickPayAndSave(methodName) {
    const method = paymentMethodByName(methodName);
    const target = currentBillTarget(false);
    if (!method) {
      setMessage(`${methodName} payment type is not active.`);
      return;
    }
    if (target.amount <= 0) {
      updateActiveBill({ paymentLines: [], useExistingCustomerCredit: false });
      saveInvoice([], { useExistingCustomerCredit: false });
      return;
    }
    const line = {
      id: createClientId(),
      paymentMethodId: method.id,
      paymentMethodName: method.name,
      amount: target.amount,
      direction: target.direction,
      isPaidMethod: method.is_paid_method !== false,
      affectsCashflow: method.affects_cashflow !== false
    };
    updateActiveBill({ paymentLines: [line], useExistingCustomerCredit: false });
    saveInvoice([line], { useExistingCustomerCredit: false });
  }

  function backToSaleFromPayment() {
    updateActiveBill({ paymentLines: paymentDraft });
    setShowPaymentPanel(false);
  }

  async function saveCurrentBillAsQuotation() {
    if (!can('create_quotes')) { setMessage('The active user does not have permission to create quotations.'); return; }
    setMessage('');
    if (!activeBill.items.length) {
      setMessage('Add at least one item before saving quotation.');
      return;
    }
    setSaving(true);
    try {
      const quoteItems = activeBill.items.map((item) => ({
        product_id: item.product_id,
        item_code: item.item_code,
        description: item.assemblyCode ? `[${item.assemblyCode} ${item.assemblyName}] ${item.name}` : item.name,
        qty: Number(item.qty || 0),
        unit_price: Number(item.unitPrice || 0),
        unit_cost: Number(item.unitCost || 0),
        ...saleLineDiscountPayload(item.discountType, item.discountValue),
        line_total: Number(item.lineTotal || 0)
      }));
      const { data: doc, error: quoteError } = await supabase.rpc('save_quotation_v24', {
        p_header: {
          document_no: '',
          customer_id: activeBill.customerId || '',
          document_date: todayInputDate(),
          notes: activeBill.notes || 'Created from POS quote shortcut'
        },
        p_items: quoteItems
      });
      if (quoteError) throw quoteError;
      setMessage(`Quotation saved: ${doc?.document_no || ''}.`);
      if (window.confirm('Quotation saved. Clear this POS bill now?')) closeBill();
    } catch (err) {
      setMessage(err.message || String(err));
    } finally {
      setSaving(false);
    }
  }

  async function saveInvoice(paymentLinesOverride = null, options = {}) {
    if (saving || saveInProgress.current) return;
    const linesForSave = paymentLinesOverride || paymentLines;
    const isUnconfirmed = options.saveAsDraft === true || activeBill.unconfirmedMode === true;
    const isConfirmingUnconfirmed = !isUnconfirmed && activeBill.sourceDocumentType === 'unconfirmed_sale' && activeBill.sourceDocumentId;
    const isEditingInvoice = !isUnconfirmed && Boolean(activeBill.editInvoiceId);
    const useCreditForSave = options.useExistingCustomerCredit ?? useExistingCustomerCredit;
    const saveTarget = currentBillTarget(useCreditForSave);
    setMessage('');
    if (!activeBill.items.length) {
      setMessage('Add at least one item.');
      return;
    }
    if (activeBill.sourceReservationId && isUnconfirmed) {
      setMessage('A Reservation Order already reserves its stock and must be confirmed directly as a posted sale.');
      return;
    }
    if (isUnconfirmed && activeBill.items.some((item) => item.isComponentCredit)) {
      setMessage('Swap lines must be posted as a completed sale/exchange and cannot be kept in a draft.');
      return;
    }
    if (!isUnconfirmed && !linesForSave.length && saveTarget.amount > 0.005) {
      openPaymentPanel();
      setMessage('Select payment details before saving.');
      return;
    }
    if (paymentLineTotal(linesForSave) > saveTarget.amount + 0.005) {
      setMessage('Payment exceeds the current bill. Use Customers & Suppliers to record a payment against previous outstanding balance.');
      openPaymentPanel();
      return;
    }

    const paidIn = linesForSave.filter((line) => line.direction === 'in' && line.isPaidMethod !== false).reduce((sum, line) => sum + Number(line.amount || 0), 0);
    const refundOut = linesForSave.filter((line) => line.direction === 'out' && line.isPaidMethod !== false).reduce((sum, line) => sum + Number(line.amount || 0), 0);
    const creditUsed = linesForSave.some((line) => line.isPaidMethod === false);
    const resultingOutstanding = currentOutstanding + total - paidIn + refundOut;
    // A walk-in return is safe when the exact refund is paid out now. A named
    // profile is still mandatory whenever a balance or credit would remain.
    const fullySettledWalkInRefund = total < 0
      && !creditUsed
      && Math.abs(refundOut - Math.abs(total)) <= 0.005
      && paidIn <= 0.005
      && Math.abs(resultingOutstanding) <= 0.005;
    const requiresCustomer = creditUsed
      || Math.abs(resultingOutstanding) > 0.005
      || Math.abs(currentOutstanding) > 0.005
      || (total < 0 && !fullySettledWalkInRefund);
    if (!isUnconfirmed && requiresCustomer && !activeBill.customerId) {
      setMessage('Select a customer first when a refund or sale leaves credit, overpayment, or any outstanding balance. A fully paid walk-in refund can be saved without a profile.');
      setShowPaymentPanel(false);
      document.querySelector('.pos-customer-search-trigger')?.click();
      return;
    }
    saveInProgress.current = true;
    setSaving(true);
    try {
    if (desktop?.state?.configured && !isUnconfirmed && !isConfirmingUnconfirmed && !isEditingInvoice) {
      const booked = await desktop.api.getSale(activeBill.id);
      const onlineOnly = await desktop.api.wasSentOnline(activeBill.id);
      const basket = !onlineOnly && !useCreditForSave && desktop.state.unlocked && offlineCashBasket({
        bill: activeBill, lines: linesForSave, cash: localCashId, products: cachedProducts || [], total
      });
      if (booked || basket) {
        if (!booked) {
          const minimumProfit = Math.max(numberValue(appSettings.minimum_profit_percent, 5), 0);
          const belowMinimum = minimumProfit > 0 && activeBill.items.find((item) => (
            numberValue(item.unitCost) > 0 && numberValue(item.unitPrice) + 0.005 < numberValue(item.unitCost) * (1 + minimumProfit / 100)
          ));
          if (belowMinimum) {
            setMessage(`${belowMinimum.name} is below the minimum selling price. Review the price before taking cash.`);
            return;
          }
        }
        if (!booked && appSettings.confirm_pos_sale && !window.confirm(`Save this cash sale for ${money(total)}?`)) return;
        const receipt = booked || await desktop.save(activeBill.id, basket);
        setSavedInvoiceReceipt(localCashReceipt(receipt, cashName));
        setMessage(receipt.invoice ? `Invoice saved: ${receipt.invoice.document_no}.` : 'Cash sale saved on this PC. Pending sync.');
        closeBillById(activeBill.id, true);
        if (receipt.invoice) loadProducts({ force: true });
        return;
      }
      if (offline && onlineOnly) {
        setMessage('This bill was already sent to Retail. Check Documents when online before retrying.');
        return;
      }
    }
    if (offline) {
      setMessage('Offline checkout requires a new walk-in bill paid in full with Cash, using available shop stock at its saved prices. Other bills can be finished after reconnecting.');
      return;
    }
    let postingItems = activeBill.items;
    if (!isUnconfirmed) {
      const productIds = productIdsNeedingCostRefresh(activeBill.items);
      if (productIds.length) {
        const { data: costRows, error: costError } = await supabase.from('products').select('id, avg_cost').in('id', productIds);
        if (costError || costRows?.length !== productIds.length) {
          setSaving(false);
          setMessage(costError ? readableError(costError, 'Could not verify current product costs.') : 'Could not verify the cost of every item. Refresh products and try again.');
          return;
        }
        postingItems = applyPostingCosts(activeBill.items, costRows);
      }
    }
    const minimumProfitPercent = Math.max(numberValue(appSettings.minimum_profit_percent, 5), 0);
    const positiveLineTotal = postingItems.filter((item) => numberValue(item.qty) > 0).reduce((sum, item) => sum + Math.max(numberValue(item.lineTotal), 0), 0);
    const positiveCartDiscount = activeBill.cartDiscountType === 'percent'
      ? positiveLineTotal * numberValue(activeBill.cartDiscountValue) / 100
      : Math.max(numberValue(activeBill.cartDiscountValue), 0);
    const billDiscountFactor = positiveLineTotal > 0 ? Math.max(positiveLineTotal - Math.min(positiveCartDiscount, positiveLineTotal), 0) / positiveLineTotal : 1;
    const belowMinimum = minimumProfitPercent > 0 ? postingItems.find((item) => {
      const qty = numberValue(item.qty);
      const cost = numberValue(item.unitCost);
      if (qty <= 0 || cost <= 0) return false;
      const effectiveUnitPrice = Math.max(numberValue(item.lineTotal), 0) * billDiscountFactor / qty;
      return effectiveUnitPrice + 0.005 < cost * (1 + minimumProfitPercent / 100);
    }) : null;
    if (belowMinimum) {
      setSaving(false);
      setMessage(`${belowMinimum.name} cannot be sold below ${money(numberValue(belowMinimum.unitCost) * (1 + minimumProfitPercent / 100))} after discounts (${minimumProfitPercent}% above cost).`);
      return;
    }
    if ((appSettings.confirm_pos_sale || isEditingInvoice) && !window.confirm(`${isUnconfirmed ? 'Save this shared draft' : isConfirmingUnconfirmed ? 'Confirm and post this sale' : isEditingInvoice ? `Replace ${activeBill.documentNo} and reapply all stock, payment and balance effects` : 'Save this invoice'} for ${money(total)}?`)) {
      setSaving(false);
      return;
    }
    const payload = {
      document_id: activeBill.editUnconfirmedId || null,
      document_no: activeBill.documentNo,
      customer_id: activeBill.customerId || null,
      document_date: isEditingInvoice ? activeBill.editInvoiceDocumentDate || todayInputDate() : todayInputDate(),
      cart_discount_type: activeBill.cartDiscountType,
      cart_discount_value: Number(activeBill.cartDiscountValue || 0),
      use_existing_customer_credit: useCreditForSave,
      source_reservation_id: activeBill.sourceReservationId || null,
      notes: activeBill.notes || ''
    };
    const itemsPayload = postingItems.map((item) => ({
      product_id: item.product_id,
      item_code: item.item_code,
      description: item.assemblyCode ? `[${item.assemblyCode} ${item.assemblyName}] ${item.name}` : item.name,
      qty: Number(item.qty || 0),
      unit_price: Number(item.unitPrice || 0),
      unit_cost: Number(item.unitCost || 0),
      ...saleLineDiscountPayload(item.discountType, item.discountValue),
      return_condition: item.isReturn ? item.returnCondition || 'sellable' : null,
      source_document_item_id: item.isReturn ? item.sourceDocumentItemId || null : null,
      return_reason: item.isReturn ? item.returnReason || null : null,
      line_kind: item.isComponentCredit ? 'component_credit' : 'standard'
    }));
    const paymentPayload = linesForSave.map((line) => ({
      source_line_id: line.id,
      payment_method_id: line.paymentMethodId,
      payment_method_name: line.paymentMethodName,
      is_paid_method: line.isPaidMethod !== false,
      amount: Number(line.amount || 0),
      direction: line.direction || 'in',
      cheque_number: line.chequeNumber || null,
      cheque_date: line.chequeDate || null,
      cheque_bank_name: line.chequeBankName || null
    }));

    const catalogProductIds = [...new Set(itemsPayload.filter((item) => item.product_id && Number(item.qty || 0) !== 0).map((item) => item.product_id))];
    const { data: wholesaleLinks, error: wholesaleLinkError } = catalogProductIds.length
      ? await supabase.from('retail_wholesale_product_links').select('retail_product_id, wholesale_product_id, is_enabled').in('retail_product_id', catalogProductIds)
      : { data: [], error: null };
    const hasWholesaleItems = (wholesaleLinks || []).length > 0 || activeBill.items.some((item) => item.isWholesaleLinked && Number(item.qty || 0) !== 0);
    if (wholesaleLinkError && hasWholesaleItems) {
      setSaving(false);
      setMessage('Run migration 076_retail_wholesale_bridge.sql before selling Wholesale Catalog items.');
      return;
    }
    if (hasWholesaleItems && (isUnconfirmed || isConfirmingUnconfirmed || activeBill.sourceReservationId)) {
      setSaving(false);
      setMessage('Wholesale Catalog items must be completed as a posted sale. They cannot be saved as a draft or converted from a reservation.');
      return;
    }

    let wholesaleEditInfo = null;
    if (isEditingInvoice) {
      const { data: editInfo, error: editInfoError } = await supabase.rpc('get_retail_wholesale_invoice_v81', {
        p_document_id: activeBill.editInvoiceId
      });
      if (editInfoError) {
        setSaving(false);
        setMessage(/get_retail_wholesale_invoice_v81|schema cache|could not find the function/i.test(editInfoError.message || '')
          ? 'Run migration 081_wholesale_sale_edit_and_cancellation.sql in Retail Supabase before editing finalized sales.'
          : editInfoError.message);
        return;
      }
      wholesaleEditInfo = editInfo;
    }

    const rpcName = isUnconfirmed
      ? 'save_unconfirmed_sale_v63'
      : isConfirmingUnconfirmed
        ? 'confirm_unconfirmed_sale_v63'
        : isEditingInvoice
          ? 'replace_retail_wholesale_invoice_v83'
        : 'save_pos_invoice_v74';
    const rpcArgs = isEditingInvoice
      ? { p_document_id: activeBill.editInvoiceId, p_header: payload, p_items: itemsPayload, p_payments: paymentPayload }
      : isConfirmingUnconfirmed
      ? { p_source_document_id: activeBill.sourceDocumentId, p_header: payload, p_items: itemsPayload, p_payments: paymentPayload }
      : { p_header: payload, p_items: itemsPayload, p_payments: paymentPayload };
    let data;
    let error;
    if (desktop && !isUnconfirmed && !isConfirmingUnconfirmed && !isEditingInvoice) await desktop.api.markOnline(activeBill.id);
    if (isEditingInvoice && wholesaleEditInfo?.is_wholesale === true) {
      const bridgeResult = await supabase.functions.invoke('retail-wholesale-bridge', {
        body: {
          action: 'replace',
          retail_invoice_document_id: activeBill.editInvoiceId,
          replacement_id: activeBill.id,
          payload: { header: payload, items: itemsPayload, payments: paymentPayload }
        }
      });
      error = bridgeResult.error;
      if (!error && bridgeResult.data?.success) data = bridgeResult.data.invoice;
      else if (!error) error = bridgeResult.data?.error || { message: 'Wholesale invoice correction could not be completed.' };
      if (error) {
        const detail = readableError(error, 'Wholesale invoice correction could not be completed.');
        setSaving(false);
        setMessage(`${/prepare_retail_wholesale_replacement_v88|retail_wholesale_replacements|Unsupported bridge action|schema cache|could not find/i.test(detail)
          ? 'Run migration 088_wholesale_invoice_replacements.sql and deploy the current retail-wholesale-bridge Edge Function. '
          : ''}${detail}${bridgeResult.data?.pending ? ' The correction is saved for retry; an administrator can open Pending Wholesale transfers on the POS.' : ''}`);
        return;
      }
    } else if (hasWholesaleItems && !isEditingInvoice) {
      const bridgeResult = await supabase.functions.invoke('retail-wholesale-bridge', {
        body: {
          action: 'checkout',
          transfer_id: activeBill.id,
          payload: { header: payload, items: itemsPayload, payments: paymentPayload }
        }
      });
      error = bridgeResult.error;
      if (!error && bridgeResult.data?.success) data = bridgeResult.data.invoice;
      else if (!error) error = bridgeResult.data?.error || { message: 'Wholesale transfer could not be completed.' };
      if (error) {
        setSaving(false);
        setMessage(`${readableError(error, 'Wholesale transfer could not be completed.')}${bridgeResult.data?.pending ? ' The transfer is saved for retry; an administrator can open Pending Wholesale transfers on the POS.' : ''}`);
        return;
      }
    } else {
      ({ data, error } = await supabase.rpc(rpcName, rpcArgs));
    }
    if (error && /save_pos_invoice_v74|save_unconfirmed_sale_v63|confirm_unconfirmed_sale_v63|replace_pos_invoice_v67|replace_retail_wholesale_invoice_v(81|83)|schema cache|could not find the function/i.test(error.message || '')) {
      setSaving(false);
      setMessage(isEditingInvoice
        ? 'Run migration 083_sales_invoice_buyback_date_corrections.sql in Retail Supabase before editing finalized sales.'
        : isUnconfirmed || isConfirmingUnconfirmed
        ? 'Run migration 063_party_delete_review_reservations.sql in Supabase before using review sales.'
        : 'Run migration 074_inventory_conditions_reservations_consignment_dashboard.sql in Supabase before saving new sales.');
      return;
    }
    if (error) {
      setSaving(false);
      setMessage(error.message);
      return;
    }
    let savedDocument = {
      id: data?.id,
      document_no: data?.document_no || activeBill.documentNo,
      document_type: isUnconfirmed ? 'unconfirmed_sale' : 'invoice',
      status: isUnconfirmed ? 'unconfirmed' : Math.abs(resultingOutstanding) <= 0.005 ? 'completed' : 'unpaid',
      total_amount: total,
      paid_amount: Math.min(Math.max(total, 0), paidIn),
      balance_amount: Math.max(resultingOutstanding, 0),
      document_date: isEditingInvoice ? activeBill.editInvoiceDocumentDate || todayInputDate() : businessNow().toISOString(),
      notes: activeBill.notes || '',
      payment_method_name: linesForSave.map((line) => line.paymentMethodName).filter(Boolean).join(' + '),
      customer_credit_applied: numberValue(data?.balance_applied, saveTarget.balanceUsed),
      party: selectedCustomer || null,
      party_outstanding_after: isUnconfirmed ? null : resultingOutstanding,
      unconfirmed_payments: isUnconfirmed ? paymentPayload : []
    };
    let savedItems = itemsPayload.map((item) => ({ ...item, line_total: recalcItem({ qty: item.qty, unitPrice: item.unit_price, discountType: item.discount_type, discountValue: item.discount_value }).lineTotal }));
    let savedFlows = [];
    if (data?.id) {
      const [documentRes, itemRes, flowRes] = await Promise.all([
        supabase.from('documents').select('*').eq('id', data.id).maybeSingle(),
        supabase.from('document_items').select('*').eq('document_id', data.id).order('created_at'),
        supabase.from('cashflow_entries').select('id, entry_type, account_name, amount, description, created_at, payment_method_id, payment_methods(name)').eq('document_id', data.id).order('created_at')
      ]);
      if (documentRes.data) savedDocument = { ...savedDocument, ...documentRes.data, payment_method_name: savedDocument.payment_method_name, party: selectedCustomer || null, party_outstanding_after: resultingOutstanding };
      if (!itemRes.error && itemRes.data) savedItems = itemRes.data;
      if (!flowRes.error && flowRes.data) savedFlows = flowRes.data;
    }
    setSavedInvoiceReceipt({ document: savedDocument, items: savedItems, flows: savedFlows });
    if (desktop?.state?.configured && isAdmin) desktop.sync(true);
    setMessage(`${isUnconfirmed ? 'Shared draft saved' : isConfirmingUnconfirmed ? 'Sale confirmed and posted' : isEditingInvoice ? 'Invoice corrected and all effects reapplied' : 'Invoice saved'}: ${data?.document_no || activeBill.documentNo}${activeBill.sourceQuoteNo ? ` from quotation ${activeBill.sourceQuoteNo}` : activeBill.sourceReservationNo ? ` from reservation ${activeBill.sourceReservationNo}` : ''}.`);
    await loadCustomers();
    await loadPosAssemblies();
    await loadProducts({ force: true });
    closeBill(true);
    } catch (saveError) {
      setMessage(readableError(saveError, 'The document could not be saved. Review its status before retrying.'));
    } finally {
      saveInProgress.current = false;
      setSaving(false);
    }
  }

  const customerBalanceText = selectedCustomer
    ? currentOutstanding === 0
      ? 'Outstanding balance: LKR 0.00'
      : `Outstanding balance: ${currentOutstanding < 0 ? '-' : ''}${money(Math.abs(currentOutstanding))}`
    : 'Walk-in customer';

  const primaryBankMethod = visiblePaymentMethods.find((method) => method.name.trim().toLowerCase() === 'bank 1')
    || visiblePaymentMethods.find((method) => method.name.trim().toLowerCase() === 'bank')
    || visiblePaymentMethods.find((method) => method.name.toLowerCase().includes('bank'));
  const configuredQuickMethodIds = Array.isArray(appSettings.pos_quick_payment_method_ids) ? appSettings.pos_quick_payment_method_ids : [];
  const quickMethods = (offline ? visiblePaymentMethods : configuredQuickMethodIds.length
    ? configuredQuickMethodIds.map((id) => visiblePaymentMethods.find((method) => method.id === id))
    : [paymentMethodByName('Cash'), primaryBankMethod, paymentMethodByName('Credit')])
    .filter((method, index, rows) => method && rows.findIndex((row) => row?.id === method.id) === index);
  const currentTarget = currentBillTarget();
  const saveCommandIsDraft = activeBill.unconfirmedMode === true || (
    !activeBill.editInvoiceId
    && !activeBill.sourceReservationId
    && activeBill.sourceDocumentType !== 'unconfirmed_sale'
  );
  const saveCommandLabel = activeBill.sourceDocumentType === 'unconfirmed_sale' && !activeBill.unconfirmedMode
    ? 'Confirm Sale'
    : activeBill.editInvoiceId
      ? 'Save Changes'
      : 'Save Draft';
  const remainingCurrent = Math.max(currentTarget.amount - paymentLineTotal(), 0);
  const modalNet = paymentNetForBalance(paymentDraft);
  const modalProjectedOutstanding = currentOutstanding + total - modalNet.paidIn + modalNet.refundOut;
  const cleanAssemblySearch = search.trim();
  const visiblePosAssemblies = offline || (posCategoryId !== 'assemblies' && !cleanAssemblySearch)
    ? []
    : rankProductSearchResults(assemblies, cleanAssemblySearch);

  return (
    <section className="page-section pos-page pos-page-v16">
      {desktop && (desktop.state?.configured ? <div className="desktop-sync-bar">
        <span role="status">{offline ? `Offline cash checkout · ${desktop.state.shopTime ? new Date(desktop.state.shopTime).toLocaleString('en-LK', { timeZone: BUSINESS_TIME_ZONE }) : ''}`
          : desktop.state.blocked ? 'Offline checkout needs a refresh' : desktop.state.unlocked ? 'Offline cash checkout ready' : 'Checking offline checkout'}
          {desktop.state.pending > 0 ? ` · ${desktop.state.pending} pending sync` : ''}</span>
        {desktop.connected && isAdmin && <button className="secondary-button" disabled={desktop.syncing} onClick={() => desktop.sync(true)}>{desktop.syncing ? 'Syncing…' : 'Sync now'}</button>}
        {desktop.connected && offline && <button className="secondary-button" onClick={onDesktopSignIn}>Sign in to sync</button>}
        {desktop.state.unlocked && <button className="secondary-button" onClick={async () => {
          try { setLocalReceipts(await desktop.api.receipts()); }
          catch (failure) { setMessage(readableError(failure)); }
        }}>Local receipts</button>}
      </div> : isAdmin && desktop.state && <div className="desktop-sync-bar">
        <span>Prepare this PC once to keep taking cash when Retail is offline.</span>
        <button className="secondary-button" onClick={() => setShowDesktopSetup(true)}>Set up offline checkout</button>
      </div>)}
      {desktop?.state?.issue && <div className="error-box" role="alert">A saved cash bill needs review before the queue can sync. {desktop.state.issue}</div>}
      {desktop?.error && <div className="error-box" role="alert">{desktop.error}</div>}
      {message && <div className={message.toLowerCase().includes('saved') ? 'notice success' : message.toLowerCase().includes('available stock') || message.toLowerCase().includes('maximum available') || message.toLowerCase().includes('quantity limited') ? 'notice stock-limit-notice' : 'error-box'}>{message}</div>}

      <div className="pos-command-bar">
        <div className="pos-command-group sale-command-group">
          <span className="pos-command-label">Sale</span>
          <div className="pos-command-buttons">
            <button className="pos-action" disabled={!can('manage_parties')} title={!can('manage_parties') ? 'Permission required to add customers' : ''} onClick={() => setShowCustomerPanel(!showCustomerPanel)}>♙<span>Customer</span></button>
            <button className="pos-action return-action" disabled={!can('process_returns')} title={!can('process_returns') ? 'Permission required' : ''} onClick={() => { setShowReturnLookup(true); setReturnInvoice(null); setReturnItems([]); setReturnInvoiceMatches([]); setReturnSearch(''); setReturnPartyFilter(activeBill.customerId ? 'eligible' : 'walkin'); }}>↩<span>Return</span></button>
            <button className="pos-action" disabled={!can('create_quotes')} title={!can('create_quotes') ? 'Permission required' : ''} onClick={saveCurrentBillAsQuotation}>Q<span>Quote</span></button>
            <button className="pos-action pos-drafts-action" onClick={() => loadSavedDrafts(true)} disabled={offline || savedDraftsBusy}>▤<span>Drafts</span></button>
            <button className="pos-action" onClick={() => saveInvoice(null, { saveAsDraft: saveCommandIsDraft })} disabled={offline || saving} title={saveCommandIsDraft ? 'Save as a shared draft and reserve its stock without posting stock, payments, cashflow, or customer balances' : ''}>✓<span>{saving ? 'Saving...' : saveCommandLabel}</span></button>
          </div>
        </div>
        <div className="pos-command-group payment-command-group">
          <span className="pos-command-label">Payment</span>
          <div className="pos-command-buttons">
            <button className="pos-action green payment-main-action" onClick={() => openPaymentPanel()}>F10<span>Payment</span></button>
            {quickMethods.map((method) => (
              <button key={method.id} className={method.is_paid_method === false ? 'pos-action credit' : 'pos-action pay-quick'} onClick={() => quickPayAndSave(method.name)}>
                {method.name === 'Cash' || method.id === localCashId ? 'F12' : '✓'}<span>{method.name}</span>
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="pos-toolbar compact-toolbar">
        <div className="bill-tabs">
          {bills.map((bill) => (
            <button key={bill.id} className={bill.id === activeBill.id ? 'tab active' : 'tab'} onClick={() => setActiveBillId(bill.id)}>
              {bill.documentNo || bill.name}
            </button>
          ))}
          <button className="tab add-tab" onClick={addBill}>+ New Bill</button>
        </div>
        <div className="pos-bill-row-actions">
          <button className="danger-button void-bill-button" disabled={!can('void_sales')} title={!can('void_sales') ? 'Permission required' : ''} onClick={voidCurrentBill}>Void Bill</button>
        </div>
      </div>

      <div key={`customer-${activeBill.id}`} className={`pos-customer-strip pos-customer-strip-v16 pos-bill-switch-transition ${activeBill.editInvoiceId ? 'editing-invoice-date' : ''}`}>
        <label>Invoice No.<input value={activeBill.documentNo || ''} disabled={offline || Boolean(activeBill.editInvoiceId)} title={activeBill.editInvoiceId ? 'The original invoice number is retained during a correction' : ''} placeholder="Assigned on save" onFocus={selectAllText} onChange={(e) => updateActiveBill({ documentNo: e.target.value })} /></label>
        {activeBill.editInvoiceId && <label>Document date<input type="date" max={todayInputDate()} value={activeBill.editInvoiceDocumentDate || todayInputDate()} onChange={(event) => updateActiveBill({ editInvoiceDocumentDate: event.target.value })} /></label>}
        <div className="pos-customer-picker">
          {offline ? <span>{activeBill.customerId ? activeBill.customerName || 'Named customer' : 'Walk-in customer'}</span>
            : <CustomerPicker key={activeBill.id} value={activeBill.customerId} customers={customers} onSelect={setCustomer} />}
          <div className="pos-customer-shortcuts">
            <button
              type="button"
              className="secondary-button customer-profile-button"
              disabled={!selectedCustomer || !can('manage_parties')}
              title={!can('manage_parties') ? 'Customer profile permission required' : !selectedCustomer ? 'Select a customer first' : `Open ${selectedCustomer.name}'s profile`}
              onClick={() => onOpenCustomerProfile?.({ id: selectedCustomer.id, name: selectedCustomer.name })}
            >Profile</button>
            <button
              type="button"
              className="secondary-button customer-documents-button"
              disabled={!selectedCustomer || !can('view_documents')}
              title={!can('view_documents') ? 'Document viewing permission required' : !selectedCustomer ? 'Select a customer first' : `Show documents for ${selectedCustomer.name}`}
              onClick={() => onOpenCustomerDocuments?.({ id: selectedCustomer.id, name: selectedCustomer.name })}
            >Documents</button>
          </div>
        </div>
        <div className={`customer-balance-chip balance-chip-v16 ${currentOutstanding < 0 ? 'has-credit' : currentOutstanding > 0 ? 'has-due' : ''}`}><strong>{customerBalanceText}</strong><small>{offline ? 'Cash payment at saved prices' : 'Details and credit use are available in F10 Payment.'}</small></div>
      </div>

      {showCustomerPanel && (
        <form className="quick-customer-card" onSubmit={addCustomer}>
          <strong>New customer</strong>
          <input placeholder="Name" value={newCustomer.name} onChange={(e) => setNewCustomer({ ...newCustomer, name: e.target.value })} required />
          <input placeholder="Phone" value={newCustomer.phone} onChange={(e) => setNewCustomer({ ...newCustomer, phone: e.target.value })} />
          <input placeholder="Address" value={newCustomer.address} onChange={(e) => setNewCustomer({ ...newCustomer, address: e.target.value })} />
          <button className="primary-button">Add customer</button>
        </form>
      )}

      <div className="pos-mobile-panel-tabs" role="tablist" aria-label="POS workspace">
        <button type="button" role="tab" aria-selected={mobilePosPanel === 'products'} className={mobilePosPanel === 'products' ? 'active' : ''} onClick={() => setMobilePosPanel('products')}><span>Products</span><small>Find and add items</small></button>
        <button type="button" role="tab" aria-selected={mobilePosPanel === 'bill'} className={mobilePosPanel === 'bill' ? 'active' : ''} onClick={() => setMobilePosPanel('bill')}><span>Current Bill</span><small>{activeBill.items.length} item{activeBill.items.length === 1 ? '' : 's'} · {money(total)}</small></button>
      </div>

      <div
        ref={posGridRef}
        className="pos-grid pos-grid-v16 resizable-pos-grid"
        style={{ '--pos-left': `${posLeftPercent}%`, '--pos-right': `${100 - posLeftPercent}%` }}
      >
        <div key={`bill-${activeBill.id}`} className={`panel-card bill-panel left-bill-panel pos-bill-switch-transition ${mobilePosPanel === 'bill' ? 'mobile-panel-active' : 'mobile-panel-hidden'}`}>
          <div className="pos-line-toolbar">
            <button className="secondary-button pos-delete-line-button" onClick={() => removeItem()}>Delete</button>
            <button type="button" className="secondary-button component-credit-button" disabled={!activeBill.selectedItemId || !can('process_returns')} title={!can('process_returns') ? 'Return permission required' : 'Add a removed component back to sellable stock at its existing average cost'} onClick={markSelectedItemAsComponentCredit}>↙ Swap</button>
          </div>

          <div className="pos-bill-area pos-bill-cards compact-bill-cards">
            {activeBill.items.map((item, index) => (
              <div key={item.id} className={item.assemblyGroupId ? 'pos-assembly-line-wrap' : ''}>
                {item.assemblyGroupId && activeBill.items[index - 1]?.assemblyGroupId !== item.assemblyGroupId && <div className="pos-assembly-group-header"><span>{'\uD83D\uDDA5\uFE0F'}</span><div><strong>{item.assemblyCode} · {item.assemblyName}</strong><small>Assembly components</small></div></div>}
                <div
                className={`pos-bill-card compact ${item.isReturn ? 'return-row' : ''} ${item.isComponentCredit ? 'component-credit-row' : ''} ${item.inventoryOwnership === 'consignment' ? 'consignment-cart-line' : ''} ${activeBill.selectedItemId === item.id ? 'selected' : ''}`}
                onClick={() => updateActiveBill({ selectedItemId: item.id })}
              >
                <div className="bill-card-main">
                  <strong>{item.item_code}</strong>
                  <span>{item.name}{item.isComponentCredit && <em className="component-credit-badge">Swap</em>}{item.isWholesaleLinked && <em className="wholesale-inline-badge">Wholesale JIT</em>}{item.inventoryOwnership === 'consignment' && <em className="product-origin-badge consignment compact">Consignment</em>}</span>
                  <b>{money(item.lineTotal)}</b>
                </div>
                <div className="bill-card-controls compact-controls">
                  <label>Qty<input type="number" max={!allowNegativeStock && !item.isReturn && item.trackInventory !== false && Number.isFinite(Number(item.availableQty)) ? item.availableQty : undefined} value={item.qty} onFocus={selectAllText} onChange={(e) => updateItem(item.id, { qty: Number(e.target.value) })} /></label>
                  <label>Price<input type="number" disabled={!can('change_sale_price')} title={!can('change_sale_price') ? 'Price override permission required' : ''} value={item.unitPrice} onFocus={selectAllText} onChange={(e) => updateItem(item.id, { unitPrice: Number(e.target.value) })} /></label>
                  <label>Disc.<input type="number" disabled={!can('apply_discounts')} value={item.discountValue} onFocus={selectAllText} onChange={(e) => updateItem(item.id, { discountValue: Number(e.target.value) })} /></label>
                  <label>Type
                    <select disabled={!can('apply_discounts')} value={lineDiscountMode(item.discountType)} onChange={(e) => updateItem(item.id, { discountType: e.target.value })}>
                      <option value="amount">Amount</option>
                      <option value="percent">%</option>
                    </select>
                  </label>
                  {item.isReturn && (
                    <label className="wide-control">{item.isComponentCredit ? 'Receive as' : 'Return stock'}
                      <select value={item.returnCondition} onChange={(e) => updateItem(item.id, { returnCondition: e.target.value })}>
                        <option value="sellable">Good / Sellable</option>
                        <option value="warranty_damaged">Warranty / Damaged</option>
                      </select>
                    </label>
                  )}
                </div>
                <button
                  type="button"
                  className="mobile-item-remove"
                  aria-label={`Remove ${item.name} from bill`}
                  onClick={(event) => {
                    event.stopPropagation();
                    removeItem(item.id);
                  }}
                >× <span>Remove item</span></button>
                </div>
              </div>
            ))}
            {activeBill.items.length === 0 && <div className="empty-pos-bill">No items</div>}
          </div>

          <div className="checkout-box aronium-total-box">
            <div className="discount-row">
              <select disabled={!can('apply_discounts')} value={activeBill.cartDiscountType} onChange={(e) => updateActiveBill({ cartDiscountType: e.target.value })}>
                <option value="amount">Bill discount amount</option>
                <option value="percent">Bill discount %</option>
              </select>
              <input type="number" disabled={!can('apply_discounts')} value={activeBill.cartDiscountValue} onFocus={selectAllText} onChange={(e) => updateActiveBill({ cartDiscountValue: Number(e.target.value) })} />
            </div>
            <SummaryLine label="Subtotal" value={money(subtotal)} />
            <SummaryLine label="Discount" value={money(cartDiscount)} />
            <SummaryLine label="Document total" value={money(total)} strong />
            {total < 0 && <div className="negative-total">Refund by cash/bank. A customer is only required if any refund balance or credit remains.</div>}
          </div>
        </div>

        <button
          type="button"
          className="pos-resize-handle"
          onMouseDown={(event) => { event.preventDefault(); setIsResizingPos(true); }}
          title="Drag to resize bill/products panels"
          aria-label="Resize POS panels"
        >
          <span />
        </button>

        <div className={`panel-card product-search-panel right-product-panel pos-category-panel ${mobilePosPanel === 'products' ? 'mobile-panel-active' : 'mobile-panel-hidden'}`}>
          <div className="pos-search-bar">
            <input className="pos-search-input" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search products by code, name, or barcode" autoFocus />
            <span>⌕</span>
          </div>

          <div className="pos-breadcrumbs">
            {(offline ? [{ id: 'root', name: 'Shop stock' }] : breadcrumb).map((crumb, index) => (
              <button key={crumb.id} onClick={() => { setSearch(''); setPosCategoryId(crumb.id); }}>
                {index > 0 && <span>›</span>} {crumb.name}
              </button>
            ))}
          </div>

          {(can('manage_products') || isAdmin) && (posCategoryId === 'wholesale-catalog' || currentCategory?.path?.startsWith('Wholesale Catalog')) && (
            <div className="wholesale-pos-tools compact-wholesale-tools">
              <div><strong>Wholesale tools</strong><small>Live availability</small></div>
              <button type="button" className="secondary-button" disabled={wholesaleBusy} onClick={refreshWholesaleCatalog}>{wholesaleBusy ? 'Refreshing…' : '↻ Refresh'}</button>
              {isAdmin && <button type="button" className="secondary-button" disabled={wholesaleBusy} onClick={() => loadPendingWholesaleTransfers(true)}>Pending transfers</button>}
            </div>
          )}

          {!offline && !search.trim() && (posCategoryId === 'root' || categoryChildren.length > 0) && (
            <div className="pos-category-tiles">
              {posCategoryId !== 'root' && (
                <button className="pos-category-tile back" onClick={() => setPosCategoryId(currentCategory?.parent_id || 'root')}>← Back</button>
              )}
              {categoryChildren.map((category) => (
                <button key={category.id} className="pos-category-tile" onClick={() => { setSearch(''); setPosCategoryId(category.id); }}>
                  <strong>{category.name}</strong>
                  <small>{category.path}</small>
                </button>
              ))}
              {posCategoryId === 'root' && <button className="pos-category-tile wholesale-category-tile" onClick={() => { setSearch(''); setPosCategoryId(wholesaleRootCategory?.id || 'wholesale-catalog'); refreshWholesaleCatalog({ silent: true, onlyIfStale: true }); }}><strong>Wholesale Catalog</strong><small>Synced stock · {wholesaleProductCount} products</small></button>}
              {posCategoryId === 'root' && <button className="pos-category-tile consignment-category-tile" onClick={() => { setSearch(''); setPosCategoryId('consignment-catalog'); }}><strong>Consignment Items</strong><small>Owned by others · {consignmentProductCount} products</small></button>}
              {posCategoryId === 'root' && <button className="pos-category-tile assembly-category-tile" onClick={() => { setSearch(''); setPosCategoryId('assemblies'); }}><strong>PC Assemblies</strong><small>Complete builds · {assemblies.length} templates</small></button>}
            </div>
          )}

          {visiblePosAssemblies.length > 0 && <div className="pos-assembly-tiles">{visiblePosAssemblies.map((assembly) => <button key={assembly.id} className={`pos-assembly-tile ${numberValue(assembly.buildable_qty) <= 0 ? 'no-stock-tile' : ''}`} onClick={() => setAssemblyPreview(assembly)}><span>{'\uD83D\uDDA5\uFE0F'}</span><strong>{assembly.assembly_code}</strong><b>{assembly.name}</b><small>{money(assembly.selling_price)} · Buildable {numberValue(assembly.buildable_qty)}</small>{numberValue(assembly.buildable_qty) <= 0 && <em>Missing stock</em>}</button>)}</div>}

          <SearchStatus loading={productsLoading} error={productSearchError} rows={products} />
          <div className="search-results tile-results pos-product-tiles">
            {products.map((product) => {
              const availableQty = Number(product.available_qty || 0);
              const trackInventory = product.track_inventory !== false;
              const unavailable = !allowNegativeStock && trackInventory && availableQty <= 0;
              return (
                <button
                  key={product.product_id}
                  className={`product-result product-tile ${product.is_wholesale_linked ? 'wholesale-product-tile' : ''} ${productOriginClass(product)} ${unavailable ? 'no-stock-tile' : ''} ${!trackInventory ? 'non-stock-tile' : ''}`}
                  onClick={() => openPosProductPicker(product)}
                  title={`${product.name} · ${money(product.selling_price)} · ${trackInventory ? (availableQty > 0 ? `Available ${availableQty}` : 'No stock') : 'Non-stock item'}`}
                >
                  <span className="pos-product-name">{product.name}</span>
                  {product._search_match === 'similar' && <em className="search-similar-badge">Similar match</em>}
                  <strong className="pos-product-price">{money(product.selling_price)}</strong>
                  {product.is_wholesale_linked && <em className="wholesale-product-badge">Wholesale JIT · authoritative cost at sale</em>}
                  {product.inventory_ownership === 'consignment' && <em className="product-origin-badge consignment">Consignment stock</em>}
                  {appSettings.show_pos_stock_badges !== false && <small className={`pos-product-stock ${!trackInventory ? 'non-stock' : availableQty <= 0 ? 'empty' : availableQty <= 2 ? 'low' : ''}`}>
                    {!trackInventory ? 'Non-stock · Always available' : availableQty > 0 ? `Available: ${availableQty}` : availableQty < 0 ? `Stock: ${availableQty}` : 'No stock'}
                  </small>}
                </button>
              );
            })}
            {!productsLoading && !productSearchError && products.length === 0 && visiblePosAssemblies.length === 0 && search.trim() && <div className="muted-box">No matching products or assemblies.</div>}
            {!productsLoading && !productSearchError && products.length === 0 && !search.trim() && (offline || (posCategoryId !== 'assemblies' && categoryChildren.length === 0)) && <div className="muted-box">{offline ? 'No shop stock in the local catalogue.' : posCategoryId === 'wholesale-catalog' ? 'No enabled Wholesale Catalog products. Refresh the catalog and try again.' : posCategoryId === 'consignment-catalog' ? 'No active consignment products.' : 'No products inside this category.'}</div>}
            {!offline && posCategoryId === 'assemblies' && !visiblePosAssemblies.length && <div className="muted-box">No active PC assemblies. Create one from Products → PC Assemblies.</div>}
          </div>
        </div>
      </div>

      <PosSaveDialog open={saving || Boolean(savedInvoiceReceipt)} saving={saving}>
        {savedInvoiceReceipt && <div className="pos-save-success-content">
          <div className="pos-save-success-icon" aria-hidden="true">✓</div>
          <div className="pos-save-success-copy">
            <span role="status">{savedInvoiceReceipt.document.pending_offline_sync ? 'Saved on this PC · Pending sync' : savedInvoiceReceipt.document.document_type === 'unconfirmed_sale' ? 'Shared draft saved' : 'Invoice saved successfully'}</span>
            <h3>{savedInvoiceReceipt.document.document_no}</h3>
            <p>{savedInvoiceReceipt.document.pending_offline_sync ? `${money(savedInvoiceReceipt.document.total_amount)} cash received. This sale will appear in Documents after sync.` : <>{money(savedInvoiceReceipt.document.total_amount)} has been saved to Documents{savedInvoiceReceipt.document.document_type === 'unconfirmed_sale' ? ' as a shared draft, with its items reserved and payment still unposted' : ''}. Choose what you want to do next.</>}</p>
          </div>
          <div className="pos-save-success-actions">
            <button className="primary-button" onClick={() => printAccountingDocument(savedInvoiceReceipt.document, savedInvoiceReceipt.items, savedInvoiceReceipt.flows, companySettings)}>{savedInvoiceReceipt.document.pending_offline_sync ? 'Print Cash Receipt' : 'Print A5 Invoice'}</button>
            <button className="secondary-button" onClick={async () => {
              try {
                await downloadAccountingDocumentPdf(savedInvoiceReceipt.document, savedInvoiceReceipt.items, savedInvoiceReceipt.flows, companySettings);
                setMessage(`PDF downloaded: ${savedInvoiceReceipt.document.document_no}.pdf`);
              } catch (pdfError) {
                setMessage(pdfError.message || String(pdfError));
              }
            }}>Save PDF</button>
            <button className="secondary-button whatsapp-share-button" onClick={async () => {
              try {
                const resultMessage = await shareAccountingDocumentOnWhatsApp(savedInvoiceReceipt.document, savedInvoiceReceipt.items, savedInvoiceReceipt.flows, companySettings);
                setMessage(resultMessage);
              } catch (shareError) {
                if (shareError?.name !== 'AbortError') setMessage(shareError.message || String(shareError));
              }
            }}>WhatsApp</button>
            <button className="secondary-button" onClick={() => setSavedInvoiceReceipt(null)}>Continue to New Sale</button>
          </div>
        </div>}
      </PosSaveDialog>

      {!offline && showDesktopSetup && desktop && <div className="modal-backdrop">
        <div className="modal-card compact-modal" role="dialog" aria-label="Set up offline checkout" aria-modal="true">
          <OfflineTillPin title="Prepare this PC" label="Choose an offline PIN" onCancel={() => setShowDesktopSetup(false)} onSubmit={async (pin) => {
            await desktop.prepare(pin);
            setShowDesktopSetup(false);
          }}><p>Use 8 to 12 digits. Enter this PIN if Windows or the app starts while Retail is unreachable.</p></OfflineTillPin>
        </div>
      </div>}
      {desktop?.state?.unlocked && localReceipts && <div className="modal-backdrop"><div className="modal-card compact-modal" role="dialog" aria-label="Local cash receipts" aria-modal="true">
        <div className="section-title-row"><h3>Local cash receipts</h3><button className="secondary-button" onClick={() => setLocalReceipts(null)}>Close</button></div>
        <div className="offline-till-history">
          {!localReceipts.length && <p>No cash receipts saved on this PC yet.</p>}
          {localReceipts.map((receipt) => <button className="secondary-button" key={receipt.id} onClick={() => {
            setLocalReceipts(null);
            setSavedInvoiceReceipt(localCashReceipt(receipt, cashName));
          }}><strong>{receipt.invoice?.document_no || receipt.reference}</strong><br />{fmtDate(receipt.sold_at)} · {money(receipt.total_cents / 100)} · {receipt.invoice ? 'Synced' : receipt.issue ? 'Needs review' : 'Pending sync'}</button>)}
        </div>
      </div></div>}

      {showReturnLookup && <div className="modal-backdrop return-lookup-backdrop"><div className="modal-card return-lookup-modal">
        <div className="section-title-row"><div><h3>Return or Exchange from Invoice</h3><p>Choose an invoice for {selectedCustomer?.name || 'Walk-in Customer'}, then return at the original sold price.</p></div><button className="secondary-button" onClick={() => setShowReturnLookup(false)}>Close</button></div>
        {selectedCustomer ? <div className="return-party-filter" aria-label="Invoice customer filter">
          <button type="button" className={returnPartyFilter === 'eligible' ? 'active' : ''} onClick={() => { setReturnPartyFilter('eligible'); setReturnInvoice(null); setReturnItems([]); }}>{selectedCustomer.name} + Walk-in</button>
          <button type="button" className={returnPartyFilter === 'customer' ? 'active' : ''} onClick={() => { setReturnPartyFilter('customer'); setReturnInvoice(null); setReturnItems([]); }}>{selectedCustomer.name} only</button>
          <button type="button" className={returnPartyFilter === 'walkin' ? 'active' : ''} onClick={() => { setReturnPartyFilter('walkin'); setReturnInvoice(null); setReturnItems([]); }}>Walk-in only</button>
        </div> : <div className="return-eligibility-note">Walk-in Customer is selected, so only Walk-in invoices are shown. Select a named customer in POS to also see that customer's invoices.</div>}
        <form className="return-invoice-search" onSubmit={findReturnInvoice}><label>Invoice number, product code, or product name<input value={returnSearch} onChange={(event) => { setReturnSearch(event.target.value); setReturnInvoice(null); setReturnItems([]); }} placeholder="For example: 1509, SSD-01, or laptop screen" autoFocus /></label><button className="primary-button" disabled={returnBusy}>{returnBusy ? 'Searching...' : 'Search Invoices'}</button></form>
        <div className="return-invoice-results" aria-live="polite">
          {returnInvoiceMatches.map((invoice) => <button type="button" key={invoice.id} className={returnInvoice?.id === invoice.id ? 'selected' : ''} onClick={() => chooseReturnInvoice(invoice)} disabled={returnBusy && returnInvoice?.id !== invoice.id}>
            <strong>{invoice.document_no}</strong><span>{invoice.customers?.name || 'Walk-in Customer'}</span><small>{fmtDate(invoice.document_date)} · {money(invoice.total_amount)}</small>{invoice.matchedItems?.length > 0 && <em>Matched: {invoice.matchedItems.join(' / ')}</em>}
          </button>)}
          {!returnBusy && !returnInvoiceMatches.length && <div className="return-no-results">No eligible invoices found.</div>}
        </div>
        {returnInvoice && <><div className="return-source-summary"><div><strong>{returnInvoice.document_no}</strong><small>{returnInvoice.customers?.name || 'Walk-in Customer'}</small></div><span>{fmtDate(returnInvoice.document_date)} · {money(returnInvoice.total_amount)}</span></div><div className="table-wrap return-item-table"><table><thead><tr><th>Return</th><th>Code</th><th>Item</th><th>Paid value</th><th>Available</th><th>Qty</th><th>Damaged</th><th>Reason</th></tr></thead><tbody>{returnItems.map((row) => <tr key={row.id} className={row.remainingQty <= 0 ? 'disabled-row' : ''}><td><input type="checkbox" disabled={row.remainingQty <= 0} checked={row.selected} onChange={(event) => setReturnItems((current) => current.map((item) => item.id === row.id ? { ...item, selected: event.target.checked } : item))} /></td><td>{row.item_code}</td><td>{row.description}{row.trackInventory === false && <small className="non-stock-inline">Non-stock item</small>}</td><td>{money(Math.abs(numberValue(row.line_total)) / Math.max(Math.abs(numberValue(row.qty)), 1))}</td><td>{row.remainingQty}</td><td><input type="number" min="0.001" max={row.remainingQty} step="0.001" disabled={!row.selected} value={row.returnQty} onChange={(event) => setReturnItems((current) => current.map((item) => item.id === row.id ? { ...item, returnQty: Math.min(numberValue(event.target.value), item.remainingQty) } : item))} /></td><td>{row.trackInventory === false ? <span className="muted-text">Not applicable</span> : <label className="return-damaged-check"><input type="checkbox" disabled={!row.selected} checked={row.damaged} onChange={(event) => setReturnItems((current) => current.map((item) => item.id === row.id ? { ...item, damaged: event.target.checked } : item))} /> Damaged</label>}</td><td><input disabled={!row.selected} value={row.reason} onChange={(event) => setReturnItems((current) => current.map((item) => item.id === row.id ? { ...item, reason: event.target.value } : item))} placeholder="Optional" /></td></tr>)}{!returnItems.length && <EmptyRow colSpan={8} text="No sold items found." />}</tbody></table></div><div className="return-stock-help"><span><b>Damaged off:</b> add tracked items to sellable stock.</span><span><b>Non-stock items:</b> accounting only; inventory is unchanged.</span></div><div className="modal-actions"><button className="secondary-button" disabled={returnBusy} onClick={() => addInvoiceReturns(false)}>Add Return to POS</button><button className="primary-button" disabled={returnBusy} onClick={() => addInvoiceReturns(true)}>Exchange Same Item</button></div></>}
      </div></div>}

      {selectedPosProduct && <div className="modal-backdrop customer-price-history-backdrop">
        <form className="modal-card item-entry-modal" onSubmit={confirmPosProduct}>
          <div className="item-entry-heading"><div><span>Add to current bill</span><h3>{selectedPosProduct.name}</h3><p>{selectedPosProduct.item_code || 'Product'} · {selectedPosProduct.track_inventory === false ? 'Non-stock item' : `Available ${numberValue(selectedPosProduct.available_qty)}`}</p></div><button type="button" className="secondary-button" onClick={() => setSelectedPosProduct(null)}>Close</button></div>
          <div className="item-entry-scroll-body">
            <div className="item-entry-fields">
              <label>Selling price<input type="number" min={numberValue(selectedPosProduct.avg_cost) > 0 ? roundMoney(numberValue(selectedPosProduct.avg_cost) * (1 + numberValue(appSettings.minimum_profit_percent, 5) / 100)) : 0} step="0.01" disabled={!can('change_sale_price')} title={!can('change_sale_price') ? 'Price override permission required' : ''} value={posProductDraft.unitPrice} onFocus={selectAllText} onChange={(e) => setPosProductDraft({ ...posProductDraft, unitPrice: e.target.value })} autoFocus={can('change_sale_price') && !window.matchMedia('(max-width: 900px)').matches} />{numberValue(selectedPosProduct.avg_cost) > 0 && numberValue(appSettings.minimum_profit_percent, 5) > 0 && <small>Minimum before further discounts: {money(numberValue(selectedPosProduct.avg_cost) * (1 + numberValue(appSettings.minimum_profit_percent, 5) / 100))}</small>}</label>
              <label>Quantity<input type="number" min="0.001" max={selectedPosProduct.track_inventory === false || allowNegativeStock ? undefined : Math.max(numberValue(selectedPosProduct.available_qty) - activeBill.items.filter((item) => item.product_id === selectedPosProduct.product_id && !item.isReturn && numberValue(item.qty) > 0).reduce((sum, item) => sum + numberValue(item.qty), 0), 0)} step="0.001" value={posProductDraft.qty} onFocus={selectAllText} onChange={(e) => setPosProductDraft({ ...posProductDraft, qty: e.target.value })} autoFocus={!can('change_sale_price') && !window.matchMedia('(max-width: 900px)').matches} /></label>
            </div>
            {!offline && <section className="customer-price-history" aria-live="polite">
              <div className="customer-price-history-heading">
                <div><span>Previous selling prices</span><strong>{selectedCustomer?.name || 'Select a customer to view history'}</strong></div>
                {selectedCustomer && <small>Recent sales of this exact item</small>}
              </div>
              {!selectedCustomer && <p className="customer-price-history-empty">Choose a customer on the POS before selecting a product to see their price history.</p>}
              {selectedCustomer && customerPriceHistoryLoading && <p className="customer-price-history-empty">Checking previous sales...</p>}
              {selectedCustomer && !customerPriceHistoryLoading && customerPriceHistoryError && <p className="customer-price-history-error">Could not load history: {customerPriceHistoryError}</p>}
              {selectedCustomer && !customerPriceHistoryLoading && !customerPriceHistoryError && !customerPriceHistory.length && <p className="customer-price-history-empty">No previous sale of this item was found for this customer.</p>}
              {selectedCustomer && !customerPriceHistoryLoading && !customerPriceHistoryError && customerPriceHistory.length > 0 && <div className="customer-price-history-list">
                {customerPriceHistory.map((row) => <div className="customer-price-history-row" key={row.id}>
                  <div><strong>{money(row.effectiveUnitPrice)}</strong><small>{fmtDate(row.document.document_date || row.document.created_at)} · {row.document.document_no}</small></div>
                  <span>{numberValue(row.qty)} sold{roundMoney(row.effectiveUnitPrice) !== roundMoney(row.unit_price) ? ` · listed ${money(row.unit_price)}` : ''}</span>
                  <button type="button" className="small-button" disabled={!can('change_sale_price')} title={!can('change_sale_price') ? 'Price override permission required' : 'Use this previous net unit price'} onClick={() => setPosProductDraft((current) => ({ ...current, unitPrice: row.effectiveUnitPrice }))}>Use price</button>
                </div>)}
              </div>}
            </section>}
            <div className="item-entry-total"><span>Line total</span><strong>{money(numberValue(posProductDraft.qty) * numberValue(posProductDraft.unitPrice))}</strong></div>
          </div>
          <div className="modal-actions product-entry-actions"><button type="button" className="secondary-button" onClick={() => setSelectedPosProduct(null)}>Cancel</button>{selectedPosProduct.track_inventory !== false && <button type="button" className="secondary-button component-credit-button" disabled={!can('process_returns') || selectedPosProduct.is_wholesale_linked === true || selectedPosProduct.inventory_ownership === 'consignment'} onClick={addSelectedProductAsComponentCredit}>↙ Swap</button>}<button type="submit" className="primary-button" disabled={!allowNegativeStock && selectedPosProduct.track_inventory !== false && numberValue(selectedPosProduct.available_qty) <= 0}>Add Item</button></div>
        </form>
      </div>}

      {assemblyPreview && <div className="payment-screen-backdrop">
        <div className="payment-screen-card assembly-preview-modal">
          <div className="section-title-row assembly-form-title"><div><h3>{assemblyPreview.assembly_code} · {assemblyPreview.name}</h3><p>Review every component before adding the complete build.</p></div><button className="secondary-button" onClick={() => setAssemblyPreview(null)}>Close</button></div>
          <div className="assembly-preview-summary"><StatCard label="Listed component total" value={money(assemblyPreview.component_price)} /><StatCard label="Assembly discount" value={money(assemblyPreview.discount_amount)} /><StatCard label="Final package price" value={money(assemblyPreview.selling_price)} /><StatCard label="Buildable now" value={numberValue(assemblyPreview.buildable_qty)} /></div>
          <div className="table-wrap"><table><thead><tr><th>Code</th><th>Component</th><th>Required</th><th>Available</th><th>Unit price</th></tr></thead><tbody>{(assemblyPreview.components || []).map((component) => <tr key={component.product_id} className={numberValue(component.available_qty) < numberValue(component.qty) ? 'low-stock-row' : ''}><td>{component.item_code}</td><td>{component.name}</td><td>{numberValue(component.qty)}</td><td>{numberValue(component.available_qty)}</td><td>{money(component.selling_price)}</td></tr>)}</tbody></table></div>
          <div className="modal-actions"><button className="secondary-button" onClick={() => setAssemblyPreview(null)}>Cancel</button><button className="primary-button" disabled={!allowNegativeStock && numberValue(assemblyPreview.buildable_qty) <= 0} onClick={() => addAssemblyToCart(assemblyPreview)}>Add Complete Build</button></div>
        </div>
      </div>}

      {showPaymentPanel && (
        <div className="payment-screen-backdrop pos-payment-page">
          <div className="payment-screen-card pos-payment-workspace">
            <div className="payment-screen-left">
              <div className="payment-bill-heading"><span>Current sale</span><h3>{activeBill.documentNo || activeBill.name}</h3><small>{selectedCustomer?.name || 'Walk-in Customer'}</small></div>
              <div className="payment-item-list">
                {activeBill.items.map((item) => (
                  <div key={item.id} className="payment-item-row">
                    <strong>{item.name}</strong>
                    <span>{Number(item.qty || 0)} × {money(item.unitPrice)}</span>
                    <b>{money(item.lineTotal)}</b>
                  </div>
                ))}
              </div>
              <div className="payment-screen-totals">
                <SummaryLine label="Subtotal" value={money(subtotal)} />
                <SummaryLine label="Discount" value={money(cartDiscount)} />
                <SummaryLine label="Current bill" value={money(total)} strong />
                {selectedCustomer && <SummaryLine label={currentOutstanding < 0 ? 'Available customer credit' : 'Previous outstanding'} value={`${currentOutstanding < 0 ? '-' : ''}${money(Math.abs(currentOutstanding))}`} />}
                {selectedCustomer && currentOutstanding > 0 && total < 0 && (
                  <label className="pos-credit-choice payment-credit-choice">
                    <input type="checkbox" checked={useExistingCustomerCredit} onChange={(event) => { updateActiveBill({ useExistingCustomerCredit: event.target.checked, paymentLines: [] }); setPaymentDraft([]); }} />
                    Use this return to reduce previous outstanding
                  </label>
                )}
                {selectedCustomer && balanceUsedForCurrentBill > 0 && (
                  <SummaryLine
                    label={total >= 0 ? 'Customer credit applied' : 'Previous due reduced'}
                    value={money(balanceUsedForCurrentBill)}
                  />
                )}
                <SummaryLine label={currentTarget.direction === 'out' ? 'Current bill refund' : 'Current bill to collect'} value={money(amountToSettleCurrentBill)} strong />
              </div>
            </div>

            <div className="payment-screen-main">
              <div className="payment-screen-header">
                <div><span>POS</span><h3>Payment</h3><small>{offline ? 'Cash checkout on this PC' : 'Split payments and customer-credit use are handled here.'}</small></div>
                <button className="secondary-button payment-back-button" onClick={backToSaleFromPayment}>← Back to Sale</button>
              </div>

              <div className="payment-method-large-grid">
                {selectedCustomer && currentOutstanding < 0 && total > 0 && (
                  <button
                    type="button"
                    className={`payment-method-tile customer-credit${useExistingCustomerCredit ? ' active' : ''}`}
                    aria-pressed={useExistingCustomerCredit}
                    onClick={() => setCustomerCreditUsage(!useExistingCustomerCredit)}
                  >
                    Customer Credit
                    <small>{useExistingCustomerCredit ? `${money(balanceUsedForCurrentBill)} applied · click to remove` : `${money(Math.min(Math.abs(currentOutstanding), Math.abs(total)))} available`}</small>
                  </button>
                )}
                {visiblePaymentMethods.map((method) => (
                  <button type="button" key={method.id} className={method.is_paid_method === false ? 'payment-method-tile credit' : 'payment-method-tile'} onClick={() => addPaymentLine(method)}>
                    {method.name}
                    <small>{method.is_paid_method === false ? 'Add unpaid balance' : 'Receive / refund'}</small>
                  </button>
                ))}
              </div>
              {offline ? <div className="payment-party-hint">Walk-in cash sales must be paid in full.</div>
                : selectedCustomer ? <div className="payment-party-hint">Payments entered here apply only to this document. Use Customers &amp; Suppliers for a separate payment against old debt.</div>
                  : <div className="payment-party-hint">Walk-in sales must be paid in full. Select a customer to use Credit, carry a balance, or process a refund.</div>}

              <div className="payment-screen-summary">
                {selectedCustomer && balanceUsedForCurrentBill > 0 && (
                  <SummaryLine
                    label={total >= 0 ? 'Outstanding balance used' : 'Outstanding due used'}
                    value={money(balanceUsedForCurrentBill)}
                  />
                )}
                <SummaryLine label={currentTarget.direction === 'out' ? 'Total refund target' : 'Total collection target'} value={money(currentTarget.amount)} strong />
                <SummaryLine label="Payment lines total" value={money(paymentLineTotal())} />
                <SummaryLine label="Remaining to settle" value={money(remainingCurrent)} />
                <SummaryLine label="Outstanding after save" value={`${modalProjectedOutstanding < 0 ? '-' : ''}${money(Math.abs(modalProjectedOutstanding))}`} />
              </div>

              <div className="payment-custom-row">
                <label>Custom amount for next line
                  <input type="number" min="0" max={remainingCurrent} step="0.01" value={lineAmountInput} onFocus={selectAllText} onChange={(e) => setLineAmountInput(e.target.value)} placeholder={String(remainingCurrent || currentTarget.amount)} />
                </label>
                <small>Leave empty to add the remaining current-bill amount. Split payments cannot exceed this bill.</small>
              </div>

              <div ref={paymentLinesRef} className="table-wrap compact-table payment-lines-table">
                <table>
                  <thead><tr><th>Method</th><th>Direction</th><th>Amount</th><th></th></tr></thead>
                  <tbody>
                    {selectedCustomer && useExistingCustomerCredit && balanceUsedForCurrentBill > 0 && (
                      <tr className="customer-credit-payment-line">
                        <td><strong>Customer Credit</strong><small className="payment-line-detail">Applied from the customer&rsquo;s available balance</small></td>
                        <td>Applied</td>
                        <td><strong>{money(balanceUsedForCurrentBill)}</strong></td>
                        <td><button type="button" className="link-button" onClick={() => setCustomerCreditUsage(false)}>Remove</button></td>
                      </tr>
                    )}
                    {paymentDraft.map((line) => (
                      <tr key={line.id}>
                        <td>{line.paymentMethodName}{line.isPaidMethod === false ? ' / Credit' : ''}{line.chequeNumber && <small className="payment-line-detail">Cheque {line.chequeNumber} · {line.chequeDate}</small>}</td>
                        <td>{line.direction === 'out' ? 'Refund / out' : 'Receive / in'}</td>
                        <td><input type="number" min="0" max={currentTarget.amount} step="0.01" value={line.amount} onFocus={selectAllText} onChange={(e) => setPaymentDraft((rows) => rows.map((row) => row.id === line.id ? { ...row, amount: Math.min(Math.max(Number(e.target.value), 0), currentTarget.amount) } : row))} /></td>
                        <td><button className="link-button" onClick={() => setPaymentDraft((rows) => rows.filter((row) => row.id !== line.id))}>Remove</button></td>
                      </tr>
                    ))}
                    {paymentDraft.length === 0 && !(useExistingCustomerCredit && balanceUsedForCurrentBill > 0) && <tr><td colSpan="4" className="empty-cell">Select a payment type to add a line.</td></tr>}
                  </tbody>
                </table>
              </div>

              <div className="payment-popup-footer payment-screen-footer">
                <button className="secondary-button" onClick={() => setPaymentDraft([])}>Clear payment lines</button>
                <button className="primary-button green-button" onClick={() => { updateActiveBill({ paymentLines: paymentDraft }); setShowPaymentPanel(false); saveInvoice(paymentDraft); }}>{activeBill.unconfirmedMode ? 'Save shared draft' : activeBill.sourceDocumentType === 'unconfirmed_sale' ? 'Confirm and save sale' : activeBill.editInvoiceId ? 'Save corrected invoice' : 'Save invoice'}</button>
              </div>
            </div>
          </div>
        </div>
      )}
      {pendingChequePayment && <div className="modal-backdrop cheque-payment-backdrop">
        <form className="modal-card compact-modal cheque-payment-modal" onSubmit={confirmChequePayment}>
          <div className="section-title-row"><div><h3>Cheque details</h3><p>{money(pendingChequePayment.amount)} will be recorded in the bank account and cashflow.</p></div><button type="button" className="secondary-button" onClick={() => setPendingChequePayment(null)}>Close</button></div>
          <label>Cheque number<input value={chequeDraft.cheque_number} onChange={(event) => setChequeDraft({ ...chequeDraft, cheque_number: event.target.value })} autoFocus required /></label>
          <label>Cheque date<input type="date" value={chequeDraft.cheque_date} onChange={(event) => setChequeDraft({ ...chequeDraft, cheque_date: event.target.value })} required /></label>
          <label>Bank name (optional)<input value={chequeDraft.cheque_bank_name} onChange={(event) => setChequeDraft({ ...chequeDraft, cheque_bank_name: event.target.value })} placeholder="Bank written on cheque" /></label>
          <div className="modal-actions"><button type="button" className="secondary-button" onClick={() => setPendingChequePayment(null)}>Cancel</button><button className="primary-button">Add Cheque Payment</button></div>
        </form>
      </div>}

      {showSavedDrafts && <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setShowSavedDrafts(false); }}>
        <div className="modal-card pos-drafts-modal">
          <div className="section-title-row">
            <div><h3>Shared sale drafts</h3><p>Drafts are available to every permitted POS user. They reserve stock but do not post stock, cashflow, payments, or customer balances until confirmed.</p></div>
            <div className="pos-drafts-heading-actions"><button type="button" className="secondary-button" disabled={savedDraftsBusy} onClick={() => loadSavedDrafts(false)}>Refresh</button><button type="button" className="secondary-button" onClick={() => setShowSavedDrafts(false)}>Close</button></div>
          </div>
          {savedDraftsBusy && !savedDrafts.length ? <div className="muted-box">Loading drafts...</div> : savedDrafts.length ? <div className="pos-drafts-list">
            {savedDrafts.map((draft) => {
              const draftCustomer = customers.find((row) => row.id === draft.customer_id);
              return <article className="pos-draft-card" key={draft.id}>
                <div><strong>{draft.document_no}</strong><span>{draftCustomer?.name || 'Walk-in customer'}</span><small>{fmtDate(draft.document_date || draft.created_at)} · {money(draft.total_amount)}{numberValue(draft.paid_amount) > 0 ? ` · planned payments ${money(draft.paid_amount)}` : ' · no payment selected'}</small></div>
                <div className="pos-draft-card-actions"><button type="button" className="primary-button" disabled={savedDraftsBusy} onClick={() => openSavedDraft(draft, 'unconfirmed_edit')}>Open Draft</button>{isAdmin && <button type="button" className="secondary-button" disabled={savedDraftsBusy} onClick={() => openSavedDraft(draft, 'unconfirmed_convert')}>Review &amp; Confirm</button>}</div>
              </article>;
            })}
          </div> : <div className="muted-box">No shared drafts are waiting.</div>}
        </div>
      </div>}

      {showWholesaleAdmin && <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setShowWholesaleAdmin(false); }}>
        <div className="modal-card wholesale-pending-modal">
          <div className="section-title-row">
            <div><h3>Pending Wholesale transfers and corrections</h3><p>Safe retries resume from the recorded step. Completed Wholesale actions are never posted twice.</p></div>
            <button type="button" className="secondary-button" onClick={() => setShowWholesaleAdmin(false)}>Close</button>
          </div>
          {pendingWholesaleTransfers.length === 0 ? <div className="muted-box">No pending Wholesale integrations.</div> : (
            <div className="table-wrap"><table><thead><tr><th>Retail sale</th><th>Status</th><th>Next step</th><th>Wholesale invoice</th><th>Operator</th><th>Error</th><th /></tr></thead><tbody>
              {pendingWholesaleTransfers.map((transfer) => <tr key={transfer.id}>
                <td><strong>{transfer.retail_sale_reference}</strong><small>{fmtDate(transfer.updated_at)}</small></td>
                <td><span className={`wholesale-status ${transfer.status}`}>{String(transfer.status || '').replaceAll('_',' ')}</span></td>
                <td>{String(transfer.next_step || '').replaceAll('_',' ')}</td>
                <td>{transfer.wholesale_document_no || 'Not posted yet'}</td>
                <td>{transfer.requested_by || '-'}</td>
                <td className="wholesale-error-cell">{transfer.last_error || '-'}</td>
                <td><div className="wholesale-transfer-actions">
                  <button type="button" className="primary-button" disabled={wholesaleBusy} onClick={() => retryWholesaleTransfer(transfer)}>{transfer.kind === 'replacement' ? 'Retry correction' : ['wholesale_cancel', 'retail_cancel'].includes(transfer.next_step) ? 'Finish removal' : 'Retry'}</button>
                  {transfer.kind !== 'replacement' && !['wholesale_cancel', 'retail_cancel'].includes(transfer.next_step) && <button type="button" className="danger-button" disabled={wholesaleBusy} onClick={() => cancelPendingWholesaleTransfer(transfer)}>Remove</button>}
                </div></td>
              </tr>)}
            </tbody></table></div>
          )}
        </div>
      </div>}
    </section>
  );
}


function Dashboard({ onNavigate, canViewOnlineOrders = false } = {}) {
  const today = businessCalendarDate();
  const localDate = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  const [rangePreset, setRangePreset] = useState('today');
  const [customStart, setCustomStart] = useState(localDate(new Date(today.getFullYear(), today.getMonth(), 1)));
  const [customEnd, setCustomEnd] = useState(localDate(today));
  const [stats, setStats] = useState({ products: 0, customers: 0, suppliers: 0, documents: 0, cashIn: 0, cashOut: 0, salesCashReceived: 0, sales: 0, cogs: 0, grossProfit: 0, invoices: 0, refundDocuments: 0, returnsRevenue: 0, returnsCost: 0, returnsProfitImpact: 0, purchaseValue: 0, transitValue: 0, pendingCheques: 0, outstanding: 0, lowStock: [], pendingCod: 0, onlineNew: 0, recentDocuments: [], profitRows: [] });
  const [error, setError] = useState('');

  const selectedRange = useMemo(() => {
    const now = businessCalendarDate(); const year = now.getFullYear(); const month = now.getMonth();
    if (rangePreset === 'today') return { start: localDate(now), end: localDate(now), label: 'Today' };
    if (rangePreset === 'yesterday') { const date = new Date(year, month, now.getDate() - 1); return { start: localDate(date), end: localDate(date), label: 'Yesterday' }; }
    if (rangePreset === 'this_month') return { start: localDate(new Date(year, month, 1)), end: localDate(now), label: 'This Month' };
    if (rangePreset === 'last_month') return { start: localDate(new Date(year, month - 1, 1)), end: localDate(new Date(year, month, 0)), label: 'Last Month' };
    if (rangePreset === 'this_year') return { start: `${year}-01-01`, end: localDate(now), label: 'This Year' };
    if (rangePreset === 'last_year') return { start: `${year - 1}-01-01`, end: `${year - 1}-12-31`, label: 'Last Year' };
    if (rangePreset === 'all_time') return { start: '', end: localDate(now), label: 'Since Start' };
    return { start: customStart, end: customEnd, label: customStart && customEnd ? `${fmtDate(customStart)} – ${fmtDate(customEnd)}` : 'Custom Range' };
  }, [rangePreset, customStart, customEnd]);

  useEffect(() => { loadStats(); }, [selectedRange.start, selectedRange.end]);
  useRealtimeRefresh(['products', 'customers', 'suppliers', 'documents', 'document_items', 'cashflow_entries', 'payment_methods', 'cheque_payments'], loadStats);

  async function loadStats() {
    setError('');
    const fromIso = selectedRange.start ? businessDayStart(selectedRange.start).toISOString() : '';
    const toIso = selectedRange.end ? nextBusinessDayStart(selectedRange.end).toISOString() : '';
    let rangeDocsQuery = supabase.from('documents').select('id, document_no, document_type, total_amount, status, document_date, created_at').in('document_type', ['invoice', 'refund', 'purchase', 'stock_in_transit']).neq('status', 'cancelled');
    let chequeQuery = supabase.from('cheque_payments').select('id, status, amount, cheque_date').in('status', ['received', 'issued', 'deposited']);
    if (fromIso) rangeDocsQuery = rangeDocsQuery.gte('document_date', fromIso);
    if (toIso) rangeDocsQuery = rangeDocsQuery.lt('document_date', toIso);
    if (selectedRange.start) chequeQuery = chequeQuery.gte('cheque_date', selectedRange.start);
    if (selectedRange.end) chequeQuery = chequeQuery.lte('cheque_date', selectedRange.end);

    const [productsRes, customersRes, suppliersRes, docsRes, cashRes, rangeDocsRes, chequeRes, outstandingRes, stockRes, codRes, recentRes, onlineRes] = await Promise.all([
      supabase.from('products').select('id', { count: 'exact', head: true }),
      supabase.from('customers').select('id', { count: 'exact', head: true }),
      supabase.from('suppliers').select('id', { count: 'exact', head: true }),
      supabase.from('documents').select('id', { count: 'exact', head: true }).neq('document_type', 'cod_order'),
      loadCashflowPeriod(supabase, fromIso, toIso), rangeDocsQuery, chequeQuery,
      supabase.from('documents').select('balance_amount').eq('document_type', 'invoice').gt('balance_amount', 0),
      supabase.from('product_stock_view').select('product_id, item_code, name, available_qty, min_stock_level, track_inventory').eq('is_active', true).eq('track_inventory', true).limit(1000),
      supabase.from('documents').select('id, status').eq('document_type', 'cod_order').limit(1000),
      supabase.from('documents').select('id, document_no, document_type, status, total_amount, created_at').order('created_at', { ascending: false }).limit(7),
      canViewOnlineOrders ? supabase.rpc('list_online_store_orders_v47', { p_status: 'new' }) : Promise.resolve({ data: [], error: null })
    ]);
    const firstError = productsRes.error || customersRes.error || suppliersRes.error || docsRes.error || cashRes.error || rangeDocsRes.error || chequeRes.error || outstandingRes.error || stockRes.error || codRes.error || recentRes.error;
    if (firstError) { setError(firstError.message); return; }

    const salesDocuments = (rangeDocsRes.data || []).filter((row) => ['invoice', 'refund'].includes(row.document_type) && !['cancelled', 'void', 'voided'].includes(String(row.status || '').toLowerCase()));
    const salesDocumentIds = salesDocuments.map((row) => row.id);
    const itemRes = salesDocumentIds.length ? await supabase.from('document_items').select('id,document_id,item_code,description,qty,unit_cost,line_total').in('document_id', salesDocumentIds) : { data: [], error: null };
    if (itemRes.error) { setError(itemRes.error.message); return; }
    const itemsByDocument = new Map();
    (itemRes.data || []).forEach((item) => itemsByDocument.set(item.document_id, [...(itemsByDocument.get(item.document_id) || []), item]));
    const profitRows = salesDocuments.map((invoice) => {
      const lines = itemsByDocument.get(invoice.id) || [];
      const revenue = numberValue(invoice.total_amount);
      const cogs = lines.reduce((sum, line) => sum + numberValue(line.qty) * numberValue(line.unit_cost), 0);
      const hasReturn = lines.some((line) => numberValue(line.qty) < 0 || numberValue(line.line_total) < 0);
      return { ...invoice, revenue, cogs, grossProfit: revenue - cogs, lines, hasReturn };
    }).sort((left, right) => new Date(right.document_date || right.created_at) - new Date(left.document_date || left.created_at));
    const sales = profitRows.reduce((sum, row) => sum + row.revenue, 0);
    const cogs = profitRows.reduce((sum, row) => sum + row.cogs, 0);
    const returnLines = (itemRes.data || []).filter((line) => numberValue(line.qty) < 0 || numberValue(line.line_total) < 0);
    const returnsRevenue = returnLines.reduce((sum, line) => sum + Math.abs(numberValue(line.line_total)), 0);
    const returnsCost = returnLines.reduce((sum, line) => sum + Math.abs(numberValue(line.qty)) * numberValue(line.unit_cost), 0);
    const flowRows = cashRes.data || [];
    const { cashIn, cashOut } = summarizeCashflow(flowRows);
    const lowStock = (stockRes.data || []).filter((row) => numberValue(row.available_qty) <= numberValue(row.min_stock_level)).sort((a, b) => numberValue(a.available_qty) - numberValue(b.available_qty)).slice(0, 6);
    setStats({
      products: productsRes.count || 0, customers: customersRes.count || 0, suppliers: suppliersRes.count || 0, documents: docsRes.count || 0,
      cashIn, cashOut,
      salesCashReceived: flowRows.filter((row) => row.counts_in_cashflow && row.entry_type === 'cash_in' && row.documents?.document_type === 'invoice').reduce((sum, row) => sum + numberValue(row.amount), 0),
      sales, cogs, grossProfit: sales - cogs, invoices: salesDocuments.length,
      refundDocuments: profitRows.filter((row) => row.hasReturn).length,
      returnsRevenue, returnsCost, returnsProfitImpact: returnsRevenue - returnsCost,
      purchaseValue: (rangeDocsRes.data || []).filter((row) => ['purchase', 'purchase_return'].includes(row.document_type)).reduce((sum, row) => sum + numberValue(row.total_amount), 0),
      transitValue: (rangeDocsRes.data || []).filter((row) => row.document_type === 'stock_in_transit' && row.status !== 'converted').reduce((sum, row) => sum + numberValue(row.total_amount), 0),
      pendingCheques: (chequeRes.data || []).length,
      outstanding: (outstandingRes.data || []).reduce((sum, row) => sum + numberValue(row.balance_amount), 0), lowStock,
      pendingCod: (codRes.data || []).filter((row) => !['converted', 'delivered', 'settled', 'returned', 'cancelled'].includes(row.status)).length,
      onlineNew: onlineRes.error ? 0 : (onlineRes.data || []).length, recentDocuments: recentRes.data || [], profitRows: profitRows.slice(0, 8)
    });
  }

  const margin = stats.sales ? stats.grossProfit / stats.sales * 100 : 0;
  return <section className="page-section dashboard-page">
    {error && <div className="error-box">{error}</div>}
    <header className="dashboard-welcome"><div><span>Shop overview</span><h3>Business Dashboard</h3><p>{selectedRange.label} · sales, profit, cash movement and stock status</p></div><div className="dashboard-quick-actions"><button type="button" onClick={() => onNavigate?.('pos')}>New Sale</button><button type="button" onClick={() => onNavigate?.('documents')}>Documents</button>{canViewOnlineOrders && <button type="button" onClick={() => onNavigate?.('online_orders')}>Online Orders</button>}<button type="button" onClick={() => onNavigate?.('cashflow')}>Cashflow</button></div></header>

    <div className="dashboard-range-bar"><div className="dashboard-range-presets">{[['today','Today'],['yesterday','Yesterday'],['this_month','This Month'],['last_month','Last Month'],['this_year','This Year'],['last_year','Last Year'],['all_time','Since Start'],['custom','Custom']].map(([key,label]) => <button type="button" key={key} className={rangePreset === key ? 'active' : ''} onClick={() => setRangePreset(key)}>{label}</button>)}</div>{rangePreset === 'custom' && <div className="dashboard-custom-range"><label>From<input type="date" value={customStart} onChange={(event) => setCustomStart(event.target.value)} /></label><label>To<input type="date" value={customEnd} onChange={(event) => setCustomEnd(event.target.value)} /></label></div>}</div>

    <div className="dashboard-primary-stats dashboard-financial-stats">
      <article className="dashboard-metric sales"><span>Net sales</span><strong>{money(stats.sales)}</strong><small>{stats.invoices} sale/refund document{stats.invoices === 1 ? '' : 's'} · {money(stats.salesCashReceived)} cash/bank received</small><i>↗</i></article>
      <article className="dashboard-metric cogs"><span>Net cost of goods sold</span><strong>{money(stats.cogs)}</strong><small>Sales cost minus returned-item cost</small><i>−</i></article>
      <article className={`dashboard-metric profit ${stats.grossProfit < 0 ? 'negative' : ''}`}><span>Gross profit</span><strong>{money(stats.grossProfit)}</strong><small>{margin.toFixed(1)}% margin · return profit impact {signedMoney(-stats.returnsProfitImpact)}</small><i>=</i></article>
      <article className="dashboard-metric cash"><span>Realized cash + bank</span><strong>{signedMoney(stats.cashIn - stats.cashOut)}</strong><small>{money(stats.cashIn)} in · {money(stats.cashOut)} out</small><i>⇅</i></article>
      <article className="dashboard-metric purchases"><span>Net purchase value</span><strong>{money(stats.purchaseValue)}</strong><small>Received purchases less Wholesale returns in this range</small><i>↓</i></article>
      <article className="dashboard-metric transit"><span>Stock in transit</span><strong>{money(stats.transitValue)}</strong><small>Open transit documents in this range</small><i>⌛</i></article>
      <article className="dashboard-metric cheques"><span>Pending cheques</span><strong>{stats.pendingCheques}</strong><small>Received, issued, or deposited in this range</small><i>▤</i></article>
      <article className="dashboard-metric credit"><span>Customer outstanding</span><strong>{money(stats.outstanding)}</strong><small>Current open invoice balances</small><i>◷</i></article>
      <article className="dashboard-metric orders"><span>Orders needing work</span><strong>{stats.pendingCod + stats.onlineNew}</strong><small>{stats.pendingCod} delivery · {stats.onlineNew} new online</small><i>◎</i></article>
    </div>

    <article className="panel-card dashboard-profit-panel"><div className="dashboard-panel-title"><div><span>Profit calculation</span><h3>{selectedRange.label}</h3><small className="dashboard-return-impact">{stats.refundDocuments} return document{stats.refundDocuments === 1 ? '' : 's'} in this period · {money(stats.returnsRevenue)} returned sales · {money(stats.returnsCost)} returned cost</small></div><div className="dashboard-profit-equation"><span><small>Net sales</small><strong>{money(stats.sales)}</strong></span><b>−</b><span><small>Net COGS</small><strong>{money(stats.cogs)}</strong></span><b>=</b><span><small>Gross profit</small><strong className={stats.grossProfit >= 0 ? 'positive-balance' : 'negative-balance'}>{money(stats.grossProfit)}</strong></span></div></div><div className="table-wrap dashboard-profit-table"><table><thead><tr><th>Invoice</th><th>Date</th><th>Net Sales</th><th>Net COGS</th><th>Gross Profit</th><th>Margin</th></tr></thead><tbody>{stats.profitRows.map((row) => <tr key={row.id} className={row.hasReturn ? 'dashboard-refund-row' : ''}><td><strong>{row.document_no}</strong><small className="table-subtext">{row.hasReturn ? 'Return recorded in this period' : `${row.lines.length} item line${row.lines.length === 1 ? '' : 's'}`}</small></td><td>{fmtDate(row.document_date || row.created_at)}</td><td>{money(row.revenue)}</td><td>{money(row.cogs)}</td><td className={row.grossProfit >= 0 ? 'positive-balance' : 'negative-balance'}>{money(row.grossProfit)}</td><td>{row.revenue ? `${(row.grossProfit / row.revenue * 100).toFixed(1)}%` : '0.0%'}</td></tr>)}{!stats.profitRows.length && <EmptyRow colSpan={6} text={`No sales or refunds for ${selectedRange.label.toLowerCase()}.`} />}</tbody></table></div></article>

    <div className="dashboard-content-grid"><article className="panel-card dashboard-activity"><div className="dashboard-panel-title"><div><span>Latest activity</span><h3>Recent documents</h3></div><button type="button" onClick={() => onNavigate?.('documents')}>View all</button></div><div className="dashboard-document-list">{stats.recentDocuments.map((document) => <div key={document.id}><span className={`dashboard-doc-icon ${document.document_type}`}>{document.document_type === 'invoice' ? 'S' : document.document_type === 'purchase' ? 'P' : document.document_type === 'cod_order' ? 'C' : 'D'}</span><div><strong>{document.document_no}</strong><small>{documentTypeLabel(document.document_type)} · {fmtDate(document.created_at)}</small></div><span className="dashboard-doc-status">{!isReusableQuotation(document) && String(document.status || '').replaceAll('_', ' ')}</span><b>{money(document.total_amount)}</b></div>)}{!stats.recentDocuments.length && <div className="muted-box">No documents yet.</div>}</div></article><article className="panel-card dashboard-stock-watch"><div className="dashboard-panel-title"><div><span>Inventory watch</span><h3>Low stock</h3></div><button type="button" onClick={() => onNavigate?.('stock')}>Open stock</button></div><div className="dashboard-stock-list">{stats.lowStock.map((product) => <div key={product.product_id}><span><strong>{product.name}</strong><small>{product.item_code}</small></span><b className={numberValue(product.available_qty) <= 0 ? 'empty' : ''}>{numberValue(product.available_qty)} available</b></div>)}{!stats.lowStock.length && <div className="dashboard-all-good"><span>✓</span><strong>Stock levels look healthy</strong><small>No products are at or below their minimum level.</small></div>}</div></article></div>
    <div className="dashboard-mini-stats"><div><span>Products</span><strong>{stats.products}</strong></div><div><span>Customers</span><strong>{stats.customers}</strong></div><div><span>Suppliers</span><strong>{stats.suppliers}</strong></div><div><span>All documents</span><strong>{stats.documents}</strong></div></div>
  </section>;
}

function DocumentsPage({ permissions = {}, isAdmin = false, assistantTarget = null, customerTarget = null, onCustomerTargetHandled, onOpenPOS, onOpenParties, onOpenCashflow, onOpenJobs } = {}) {
  const can = (permission) => isAdmin || permissions?.[permission] === true;
  const canManageDocumentType = (type) => {
    if (type === 'invoice') return can('pos_sales') && can('edit_sales_documents');
    if (['purchase', 'stock_in_transit', 'stock_adjustment', 'stock_condition_transfer', 'consignment_intake', 'consignment_return', 'trade_in'].includes(type)) return can('manage_inventory_documents');
    if (['quotation', 'reservation'].includes(type)) return can('create_quotes');
    if (type === 'unconfirmed_sale') return can('pos_sales');
    if (type === 'job') return can('manage_jobs');
    if (type === 'cod_order') return can('manage_cod_orders');
    if (['customer_payment', 'supplier_payment'].includes(type)) return can('manage_parties');
    if (['expense', 'other_income'].includes(type)) return can('manage_cashflow');
    return false;
  };
  const [documents, setDocuments] = useState([]);
  const [documentsLoading, setDocumentsLoading] = useState(false);
  const [hasMoreDocuments, setHasMoreDocuments] = useState(false);
  const [documentOffset, setDocumentOffset] = useState(0);
  const documentRequestRef = useRef(createLatestRequest());
  const [selected, setSelected] = useState(null);
  const [items, setItems] = useState([]);
  const [companySettings, setCompanySettings] = useState(DEFAULT_COMPANY_SETTINGS);
  const [filters, setFilters] = useState({ product: '', customer: '', number: '', user: '', type: '', paid: '', datePreset: 'all', periodFrom: '', periodTo: '' });
  const [parties, setParties] = useState([]);
  const [productOptions, setProductOptions] = useState([]);
  const [staffOptions, setStaffOptions] = useState([]);
  const [showAddMenu, setShowAddMenu] = useState(false);
  const [openAddGroup, setOpenAddGroup] = useState('');
  const addMenuRef = useRef(null);
  const [documentTabs, setDocumentTabs] = useState(() => {
    const savedTabs = safeReadJson(DOCUMENT_DRAFT_TABS_KEY, []);
    const draftTabs = Array.isArray(savedTabs) ? savedTabs.filter((tab) => tab.id && PERSISTED_DOCUMENT_TAB_KINDS.has(tab.kind) && canManageDocumentType(tab.documentType || tab.document?.document_type)) : [];
    return [{ id: 'view', kind: 'view', label: 'View documents' }, ...draftTabs];
  });
  const [activeDocumentTabId, setActiveDocumentTabId] = useState('view');
  const [busyAction, setBusyAction] = useState(false);
  const [transitArrivalDocument, setTransitArrivalDocument] = useState(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    loadDocumentFilterParties();
    fetchCompanySettings().then(setCompanySettings).catch(() => {});
  }, []);

  useEffect(() => {
    if (!showAddMenu) return undefined;
    function closeOnOutsidePress(event) {
      if (!addMenuRef.current?.contains(event.target)) {
        setShowAddMenu(false);
        setOpenAddGroup('');
      }
    }
    function closeOnEscape(event) {
      if (event.key === 'Escape') {
        setShowAddMenu(false);
        setOpenAddGroup('');
      }
    }
    document.addEventListener('pointerdown', closeOnOutsidePress);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOnOutsidePress);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [showAddMenu]);

  useEffect(() => {
    if (!assistantTarget?.document_no) return;
    setActiveDocumentTabId('view');
    setFilters((current) => ({ ...current, number: assistantTarget.document_no }));
    setMessage(`Showing document ${assistantTarget.document_no} from the assistant.`);
  }, [assistantTarget?.nonce]);

  useEffect(() => {
    if (!customerTarget?.name) return;
    setActiveDocumentTabId('view');
    setFilters({ product: '', customer: customerTarget.name, number: '', user: '', type: '', paid: '', datePreset: 'all', periodFrom: '', periodTo: '' });
    setMessage(`Showing documents for ${customerTarget.name}.`);
    onCustomerTargetHandled?.();
  }, [customerTarget?.nonce]);

  useRealtimeRefresh(['documents', 'document_items', 'payment_methods', 'cashflow_entries'], () => {
    loadDocuments(true);
    if (selected?.id) selectDocument(selected);
  });
  useRealtimeRefresh(['customers', 'suppliers'], () => {
    loadDocumentFilterParties();
    loadDocuments(true);
  });
  useRealtimeRefresh(['products', 'staff'], loadDocumentFilterParties);
  useRealtimeRefresh(['company_settings'], () => fetchCompanySettings().then(setCompanySettings).catch(() => {}));

  useEffect(() => {
    documentRequestRef.current.cancel();
    setDocuments([]);
    setSelected(null);
    setItems([]);
    setDocumentOffset(0);
    setHasMoreDocuments(false);
    setDocumentsLoading(true);
    const timeout = setTimeout(() => loadDocuments(), 300);
    return () => {
      clearTimeout(timeout);
      documentRequestRef.current.cancel();
    };
  }, [filters]);

  useEffect(() => {
    const draftTabs = documentTabs
      .filter((tab) => PERSISTED_DOCUMENT_TAB_KINDS.has(tab.kind))
      .map((tab) => ({
        id: tab.id,
        kind: tab.kind,
        documentType: tab.documentType || tab.document?.document_type,
        label: tab.label,
        document: tab.kind === 'edit_document' ? tab.document : undefined
      }));
    window.localStorage.setItem(DOCUMENT_DRAFT_TABS_KEY, JSON.stringify(draftTabs));
  }, [documentTabs]);

  async function loadDocuments(preserveSelection = false, append = false) {
    const request = documentRequestRef.current.start();
    setDocumentsLoading(true);
    setError('');
    if (!preserveSelection) setMessage('');
    try {
      let matchingDocumentIds = null;
      if (filters.product.trim()) {
        const cleanProduct = filters.product.trim().replace(/,/g, ' ');
        const { data: matchItems, error: matchError } = await supabase
          .from('document_items')
          .select('document_id')
          .or(`item_code.ilike.%${cleanProduct}%,description.ilike.%${cleanProduct}%`)
          .limit(1000).abortSignal(request.signal);

        if (!request.isCurrent()) return;
        if (matchError) throw matchError;

        matchingDocumentIds = [...new Set((matchItems || []).map((row) => row.document_id).filter(Boolean))];
        if (!matchingDocumentIds.length) {
          setDocuments([]);
          setSelected(null);
          setItems([]);
          setDocumentOffset(0);
          setHasMoreDocuments(false);
          return;
        }
      }

      const page = await loadDocumentPage(supabase, {
        filters, matchingDocumentIds, offset: append ? documentOffset : 0,
        periodStart: filters.periodFrom ? businessDayStart(filters.periodFrom).toISOString() : null,
        periodEnd: filters.periodTo ? nextBusinessDayStart(filters.periodTo).toISOString() : null,
        signal: request.signal
      });
      if (!request.isCurrent()) return;
      let filtered = page.rows;

      const customerIds = [...new Set(filtered.map((doc) => doc.customer_id).filter(Boolean))];
      const supplierIds = [...new Set(filtered.map((doc) => doc.supplier_id).filter(Boolean))];
      const paymentIds = [...new Set(filtered.map((doc) => doc.payment_method_id).filter(Boolean))];
      const staffIds = [...new Set(filtered.flatMap((doc) => [doc.created_by_staff_id, doc.updated_by_staff_id]).filter(Boolean))];
      const documentIds = filtered.map((doc) => doc.id);

      const [customerLookupRes, supplierLookupRes, paymentLookupRes, staffLookupRes, flowLookupRes] = await Promise.all([
        customerIds.length ? supabase.from('customers').select('id, name').in('id', customerIds).abortSignal(request.signal) : Promise.resolve({ data: [] }),
        supplierIds.length ? supabase.from('suppliers').select('id, name').in('id', supplierIds).abortSignal(request.signal) : Promise.resolve({ data: [] }),
        paymentIds.length ? supabase.from('payment_methods').select('id, name').in('id', paymentIds).abortSignal(request.signal) : Promise.resolve({ data: [] }),
        staffIds.length ? supabase.from('staff_directory_v38').select('id, full_name').in('id', staffIds).abortSignal(request.signal) : Promise.resolve({ data: [] }),
        documentIds.length ? supabase.from('cashflow_entries').select('document_id, account_name, payment_method_id, payment_methods(name)').in('document_id', documentIds).order('created_at', { ascending: true }).abortSignal(request.signal) : Promise.resolve({ data: [] })
      ]);
      if (!request.isCurrent()) return;
      const lookupError = [customerLookupRes, supplierLookupRes, paymentLookupRes, staffLookupRes, flowLookupRes].find((result) => result.error)?.error;
      if (lookupError) throw lookupError;

      const customerMap = new Map((customerLookupRes.data || []).map((row) => [row.id, row.name]));
      const supplierMap = new Map((supplierLookupRes.data || []).map((row) => [row.id, row.name]));
      const paymentMap = new Map((paymentLookupRes.data || []).map((row) => [row.id, row.name]));
      const staffMap = new Map((staffLookupRes.data || []).map((row) => [row.id, row.full_name]));
      const documentPaymentMap = new Map();
      for (const flow of flowLookupRes.data || []) {
        const label = flow.payment_methods?.name || flow.account_name || '';
        if (!label) continue;
        const names = documentPaymentMap.get(flow.document_id) || [];
        if (!names.includes(label)) names.push(label);
        documentPaymentMap.set(flow.document_id, names);
      }

      filtered = filtered.map((doc) => ({
        ...doc,
        party_name: customerMap.get(doc.customer_id) || supplierMap.get(doc.supplier_id) || doc.recipient_name || '',
        payment_method_name: (documentPaymentMap.get(doc.id) || []).join(', ') || paymentMap.get(doc.payment_method_id) || '',
        user_name: staffMap.get(doc.created_by_staff_id) || '',
        updated_by_name: staffMap.get(doc.updated_by_staff_id) || ''
      }));

      if (filters.customer.trim()) {
        const key = filters.customer.trim().toLowerCase();
        filtered = filtered.filter((doc) => (doc.party_name || '').toLowerCase().includes(key));
      }
      if (filters.paid) {
        filtered = filtered.filter((doc) => {
          const paidStatus = paidStatusLabel(doc).toLowerCase();
          return paidStatus === filters.paid;
        });
      }
      if (filters.user.trim()) {
        const userKey = filters.user.trim().toLowerCase();
        filtered = filtered.filter((doc) => `${doc.user_name || ''} ${doc.updated_by_name || ''}`.toLowerCase().includes(userKey));
      }

      setDocuments((current) => append ? [...new Map([...current, ...filtered].map((row) => [row.id, row])).values()] : filtered);
      setDocumentOffset(page.nextOffset);
      setHasMoreDocuments(page.hasMore);
      if (preserveSelection || append) {
        if (!append) {
          setSelected((current) => current ? filtered.find((row) => row.id === current.id) || null : null);
          setItems((current) => selected?.id && filtered.some((row) => row.id === selected.id) ? current : []);
        }
      } else {
        setSelected(null);
        setItems([]);
      }
    } catch (loadError) {
      if (request.isCurrent()) setError(loadError.message || String(loadError));
    } finally {
      if (request.isCurrent()) setDocumentsLoading(false);
    }
  }

  async function loadDocumentFilterParties() {
    const [customerRes, supplierRes, productRes, staffRes] = await Promise.all([
      supabase.from('customers').select('name, phone').order('name', { ascending: true }).limit(500),
      supabase.from('suppliers').select('name, phone').order('name', { ascending: true }).limit(500),
      supabase.from('product_stock_view').select('product_id, item_code, name').eq('is_active', true).order('item_code', { ascending: true }).limit(1500),
      supabase.from('staff_directory_v38').select('id, full_name').order('full_name', { ascending: true }).limit(250)
    ]);
    const merged = new Map();
    if (!customerRes.error) {
      for (const row of customerRes.data || []) {
        const key = `${(row.name || '').trim().toLowerCase()}|${row.phone || ''}`;
        merged.set(key, { label: row.name, phone: row.phone, type: 'Customer/Supplier profile' });
      }
    }
    if (!supplierRes.error) {
      for (const row of supplierRes.data || []) {
        const key = `${(row.name || '').trim().toLowerCase()}|${row.phone || ''}`;
        const current = merged.get(key);
        merged.set(key, current ? { ...current, type: current.type.includes('Supplier') ? current.type : 'Customer/Supplier profile' } : { label: row.name, phone: row.phone, type: 'Supplier' });
      }
    }
    setParties([...merged.values()].sort((a, b) => a.label.localeCompare(b.label)));
    if (!productRes.error) setProductOptions(productRes.data || []);
    if (!staffRes.error) setStaffOptions(staffRes.data || []);
  }

  function applyDocumentDatePreset(datePreset) {
    if (datePreset === 'custom') {
      setFilters((current) => ({ ...current, datePreset }));
      return;
    }
    const now = businessCalendarDate();
    let periodFrom = '';
    let periodTo = '';
    if (datePreset === 'today') periodFrom = periodTo = localDateInput(now);
    if (datePreset === 'yesterday') {
      const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
      periodFrom = periodTo = localDateInput(yesterday);
    }
    if (datePreset === 'this_month') {
      periodFrom = localDateInput(new Date(now.getFullYear(), now.getMonth(), 1));
      periodTo = localDateInput(new Date(now.getFullYear(), now.getMonth() + 1, 0));
    }
    if (datePreset === 'last_month') {
      periodFrom = localDateInput(new Date(now.getFullYear(), now.getMonth() - 1, 1));
      periodTo = localDateInput(new Date(now.getFullYear(), now.getMonth(), 0));
    }
    setFilters((current) => ({ ...current, datePreset, periodFrom, periodTo }));
  }

  async function selectDocument(document) {
    setSelected(document);
    const { data, error: itemError } = await supabase
      .from('document_items')
      .select('*')
      .eq('document_id', document.id)
      .order('created_at', { ascending: true });

    if (itemError) setError(itemError.message);
    else setItems(data || []);
  }

  async function printSelectedDocument(autoPrint = true) {
    if (!selected) {
      setError('Select a document first.');
      return;
    }
    const popup = window.open('', '_blank', 'width=920,height=980');
    if (!popup) {
      window.alert('Allow pop-ups for this site to print or save documents as PDF.');
      return;
    }
    popup.document.write('<!doctype html><title>Preparing document</title><body style="font-family:Arial;padding:30px">Preparing document preview...</body>');
    setError('');
    try {
      const [itemRes, flowRes, partyRes] = await Promise.all([
        supabase.from('document_items').select('*').eq('document_id', selected.id).order('created_at'),
        supabase.from('cashflow_entries').select('id, entry_type, account_name, amount, description, created_at, payment_method_id, payment_methods(name)').eq('document_id', selected.id).order('created_at'),
        selected.customer_id
          ? supabase.from('customers').select('id, name, phone, address, due_balance, store_credit_balance').eq('id', selected.customer_id).maybeSingle()
          : selected.supplier_id
            ? supabase.from('suppliers').select('id, name, phone, address').eq('id', selected.supplier_id).maybeSingle()
            : Promise.resolve({ data: null, error: null })
      ]);
      if (itemRes.error) throw itemRes.error;
      if (flowRes.error) throw flowRes.error;
      if (partyRes.error) throw partyRes.error;
      popup.document.open();
      await printAccountingDocument({
        ...selected,
        party: partyRes.data || (selected.party_name ? { name: selected.party_name } : null)
      }, itemRes.data || [], flowRes.data || [], companySettings, { popup, autoPrint });
    } catch (printError) {
      popup.close();
      setError(printError.message || String(printError));
    }
  }

  async function saveSelectedDocumentPdf() {
    if (!selected) {
      setError('Select a document first.');
      return;
    }
    setError('');
    try {
      const [itemRes, flowRes, partyRes] = await Promise.all([
        supabase.from('document_items').select('*').eq('document_id', selected.id).order('created_at'),
        supabase.from('cashflow_entries').select('id, entry_type, account_name, amount, description, created_at, payment_method_id, payment_methods(name)').eq('document_id', selected.id).order('created_at'),
        selected.customer_id
          ? supabase.from('customers').select('id, name, phone, address, due_balance, store_credit_balance').eq('id', selected.customer_id).maybeSingle()
          : selected.supplier_id
            ? supabase.from('suppliers').select('id, name, phone, address').eq('id', selected.supplier_id).maybeSingle()
            : Promise.resolve({ data: null, error: null })
      ]);
      if (itemRes.error) throw itemRes.error;
      if (flowRes.error) throw flowRes.error;
      if (partyRes.error) throw partyRes.error;
      await downloadAccountingDocumentPdf({ ...selected, party: partyRes.data || (selected.party_name ? { name: selected.party_name } : null) }, itemRes.data || [], flowRes.data || [], companySettings);
      setMessage(`PDF downloaded: ${selected.document_no}.pdf`);
    } catch (pdfError) {
      setError(pdfError.message || String(pdfError));
    }
  }

  async function shareSelectedDocumentWhatsApp() {
    if (!selected) { setError('Select a document first.'); return; }
    setBusyAction(true);
    setError('');
    try {
      const [itemRes, flowRes, partyRes] = await Promise.all([
        supabase.from('document_items').select('*').eq('document_id', selected.id).order('created_at'),
        supabase.from('cashflow_entries').select('id, entry_type, account_name, amount, description, created_at, payment_method_id, payment_methods(name)').eq('document_id', selected.id).order('created_at'),
        selected.customer_id ? supabase.from('customers').select('id, name, phone, address, due_balance, store_credit_balance').eq('id', selected.customer_id).maybeSingle() : Promise.resolve({ data: null, error: null })
      ]);
      if (itemRes.error) throw itemRes.error;
      if (flowRes.error) throw flowRes.error;
      if (partyRes.error) throw partyRes.error;
      const result = await shareAccountingDocumentOnWhatsApp({ ...selected, party: partyRes.data || null }, itemRes.data || [], flowRes.data || [], companySettings);
      setMessage(result);
    } catch (shareError) {
      setError(shareError.message || String(shareError));
    } finally {
      setBusyAction(false);
    }
  }

  function openAddDocument(type) {
    setShowAddMenu(false);
    setOpenAddGroup('');
    if (!canManageDocumentType(type)) {
      setError('The active user does not have permission to create this document type.');
      return;
    }
    if (type === 'customer_payment' || type === 'supplier_payment') {
      onOpenParties?.();
      return;
    }
    if (type === 'expense' || type === 'other_income') {
      onOpenCashflow?.();
      return;
    }
    if (type === 'purchase' || type === 'stock_in_transit') {
      const tab = {
        id: createClientId(),
        kind: 'new_purchase_like',
        documentType: type,
        label: type === 'stock_in_transit' ? 'New Stock in Transit' : 'New Purchase'
      };
      setDocumentTabs((current) => [...current, tab]);
      setActiveDocumentTabId(tab.id);
      return;
    }
    if (type === 'trade_in') {
      const tab = {
        id: createClientId(),
        kind: 'trade_in_intake',
        documentType: type,
        label: 'New Trade-In'
      };
      setDocumentTabs((current) => [...current, tab]);
      setActiveDocumentTabId(tab.id);
      return;
    }
    if (type === 'stock_adjustment') {
      const tab = {
        id: createClientId(),
        kind: 'stock_adjustment',
        documentType: type,
        label: 'New Stock Adjustment'
      };
      setDocumentTabs((current) => [...current, tab]);
      setActiveDocumentTabId(tab.id);
      return;
    }
    if (type === 'stock_condition_transfer') {
      const tab = { id: createClientId(), kind: 'stock_condition_transfer', documentType: type, label: 'Stock Condition Transfer' };
      setDocumentTabs((current) => [...current, tab]);
      setActiveDocumentTabId(tab.id);
      return;
    }
    if (type === 'consignment_intake' || type === 'consignment_return') {
      const tab = { id: createClientId(), kind: 'consignment_document', documentType: type, label: type === 'consignment_intake' ? 'Consignment Intake' : 'Consignment Return' };
      setDocumentTabs((current) => [...current, tab]);
      setActiveDocumentTabId(tab.id);
      return;
    }
    if (type === 'job') {
      onOpenJobs?.();
      return;
    }
    if (type === 'quotation') {
      const tab = {
        id: createClientId(),
        kind: 'quotation_document',
        documentType: type,
        label: 'New Quotation'
      };
      setDocumentTabs((current) => [...current, tab]);
      setActiveDocumentTabId(tab.id);
      return;
    }
    if (type === 'reservation') {
      const tab = { id: createClientId(), kind: 'reservation_document', documentType: type, label: 'New Reservation' };
      setDocumentTabs((current) => [...current, tab]);
      setActiveDocumentTabId(tab.id);
      return;
    }
    if (type === 'cod_order') {
      const tab = {
        id: createClientId(),
        kind: 'cod_order',
        documentType: type,
        label: 'New Delivery Order'
      };
      setDocumentTabs((current) => [...current, tab]);
      setActiveDocumentTabId(tab.id);
      return;
    }
    setMessage(`${documentTypeLabel(type)} will be added after purchase/transit, job, trade-in intake, and quotation modules are stable.`);
  }

  function openEditDocument() {
    if (!selected) {
      setError('Select a document first.');
      return;
    }
    if (selected.document_type === 'unconfirmed_sale') {
      loadUnconfirmedSaleIntoPOS('unconfirmed_edit');
      return;
    }
    if (selected.document_type === 'invoice') {
      loadFinalizedSaleIntoPOS();
      return;
    }
    if (['customer_payment', 'supplier_payment'].includes(selected.document_type)) {
      if (!canManageDocumentType(selected.document_type)) {
        setError('Customer and supplier payment editing requires the Manage Parties permission.');
        return;
      }
      const existingPaymentTab = documentTabs.find((tab) => tab.kind === 'party_payment_edit' && tab.document?.id === selected.id);
      if (existingPaymentTab) {
        setActiveDocumentTabId(existingPaymentTab.id);
        return;
      }
      const paymentTab = {
        id: createClientId(),
        kind: 'party_payment_edit',
        document: selected,
        label: `Edit ${selected.document_no}`
      };
      setDocumentTabs((current) => [...current, paymentTab]);
      setActiveDocumentTabId(paymentTab.id);
      return;
    }
    if (!['purchase', 'stock_in_transit', 'quotation', 'cod_order'].includes(selected.document_type)) {
      setError('Full tab editing is available for Purchase, Stock in Transit, Quotation, and Delivery Order documents.');
      return;
    }
    if (!canManageDocumentType(selected.document_type)) {
      setError('The active user does not have permission to edit this document.');
      return;
    }
    const existing = documentTabs.find((tab) => tab.kind === 'edit_document' && tab.document?.id === selected.id);
    if (existing) {
      setActiveDocumentTabId(existing.id);
      return;
    }
    const tab = {
      id: createClientId(),
      kind: 'edit_document',
      document: selected,
      label: selected.document_no || 'Edit document'
    };
    setDocumentTabs((current) => [...current, tab]);
    setActiveDocumentTabId(tab.id);
  }

  async function convertTransitToPurchase() {
    if (!can('manage_inventory_documents')) { setError('Inventory-document permission required.'); return; }
    if (!selected || selected.document_type !== 'stock_in_transit') return;
    setError('');
    setMessage('');
    setTransitArrivalDocument(selected);
  }

  async function openQuotationInPos() {
    if (!can('pos_sales')) { setError('POS sales permission required.'); return; }
    if (busyAction || !isReusableQuotation(selected)) return;
    setBusyAction(true);
    setError('');
    setMessage('');
    try {
      const { data: quoteItems, error: itemError } = await supabase
        .from('document_items')
        .select('*')
        .eq('document_id', selected.id)
        .order('created_at', { ascending: true }).order('id', { ascending: true });
      if (itemError) throw itemError;
      if (!quoteItems?.length) { setError('This quotation has no items to load.'); return; }
      window.localStorage.setItem(QUOTE_TO_POS_KEY, JSON.stringify(quotationSaleHandoff(selected, quoteItems)));
      onOpenPOS?.();
    } catch (failure) {
      setError(readableError(failure, 'Could not open this quotation in POS.'));
    } finally {
      setBusyAction(false);
    }
  }

  async function convertReservationToInvoice() {
    if (!can('pos_sales')) { setError('POS sales permission required.'); return; }
    if (!selected || selected.document_type !== 'reservation' || selected.status !== 'reserved') return;
    setBusyAction(true); setError(''); setMessage('');
    const { data: reservationItems, error: itemError } = await supabase.from('document_items').select('*').eq('document_id', selected.id).order('created_at');
    setBusyAction(false);
    if (itemError) { setError(itemError.message); return; }
    if (!reservationItems?.length) { setError('This reservation has no items.'); return; }
    window.localStorage.setItem(QUOTE_TO_POS_KEY, JSON.stringify({
      reservationId: selected.id,
      reservationNo: selected.document_no,
      sourceDocumentType: 'reservation',
      customerId: selected.customer_id || '',
      customerName: selected.party_name || '',
      notes: `${selected.notes || ''}\nConverted from reservation ${selected.document_no}`.trim(),
      useExistingCustomerCredit: true,
      items: reservationItems
    }));
    setMessage(`${selected.document_no} loaded into POS. The recorded advance will be offered as customer credit.`);
    onOpenPOS?.();
  }

  async function cancelReservation() {
    if (!selected || selected.document_type !== 'reservation' || selected.status !== 'reserved') return;
    if (!window.confirm(`Cancel ${selected.document_no} and release its reserved stock? Any advance remains on the customer account so it can be refunded or used later.`)) return;
    setBusyAction(true); setError(''); setMessage('');
    const { data, error: cancelError } = await supabase.rpc('cancel_reservation_v74', { p_document_id: selected.id });
    setBusyAction(false);
    if (cancelError) {
      const migrationMissing = /cancel_reservation_v74|schema cache|could not find the function/i.test(cancelError.message || '');
      setError(`${cancelError.message}${migrationMissing ? '. Run migration 074_inventory_conditions_reservations_consignment_dashboard.sql in Supabase.' : ''}`);
      return;
    }
    setMessage(`${data?.document_no || selected.document_no} cancelled. Stock was released; the advance remains customer credit.`);
    await loadDocuments();
  }

  async function loadUnconfirmedSaleIntoPOS(mode) {
    if (!can('pos_sales')) { setError('POS sales permission required.'); return; }
    if (!selected || selected.document_type !== 'unconfirmed_sale' || selected.status !== 'unconfirmed') return;
    if (mode === 'unconfirmed_convert' && !isAdmin) { setError('Only an administrator can confirm and post this sale.'); return; }
    setBusyAction(true);
    setError('');
    setMessage('');
    const { data: saleItems, error: itemError } = await supabase.from('document_items').select('*').eq('document_id', selected.id).order('created_at');
    setBusyAction(false);
    if (itemError) { setError(itemError.message); return; }
    if (!saleItems?.length) { setError('This draft has no items.'); return; }
    window.localStorage.setItem(QUOTE_TO_POS_KEY, JSON.stringify({
      mode,
      sourceDocumentId: selected.id,
      sourceDocumentNo: selected.document_no,
      sourceDocumentType: 'unconfirmed_sale',
      customerId: selected.customer_id || '',
      customerName: selected.party_name || '',
      notes: selected.notes || '',
      paymentLines: selected.unconfirmed_payments || [],
      cartDiscountType: selected.unconfirmed_header?.cart_discount_type || 'amount',
      cartDiscountValue: Number(selected.unconfirmed_header?.cart_discount_value || 0),
      items: saleItems
    }));
    setMessage(mode === 'unconfirmed_convert' ? `Draft ${selected.document_no} loaded into POS for admin confirmation.` : `Draft ${selected.document_no} loaded into POS for editing.`);
    onOpenPOS?.();
  }

  async function loadFinalizedSaleIntoPOS() {
    if (!selected || selected.document_type !== 'invoice') return;
    if (!can('pos_sales') || !can('edit_sales_documents')) {
      setError('Edit finalized sales documents permission required.');
      return;
    }
    setBusyAction(true);
    setError('');
    setMessage('');
    try {
      const [itemRes, flowRes, chequeRes] = await Promise.all([
        supabase.from('document_items').select('*').eq('document_id', selected.id).order('created_at'),
        supabase.from('cashflow_entries').select('id, entry_type, account_name, amount, payment_method_id, created_at').eq('document_id', selected.id).order('created_at'),
        supabase.from('cheque_payments').select('id, payment_method_id, source_line_id, direction, amount, cheque_number, cheque_date, bank_name').eq('document_id', selected.id).order('created_at')
      ]);
      if (itemRes.error) throw itemRes.error;
      if (flowRes.error) throw flowRes.error;
      if (chequeRes.error) throw chequeRes.error;
      if (!itemRes.data?.length) throw new Error('This invoice has no items to edit.');

      const oldItemIds = itemRes.data.map((item) => item.id).filter(Boolean);
      const [warrantyRes, linkedReturnRes] = await Promise.all([
        supabase.from('warranty_records').select('id').eq('sale_document_id', selected.id).limit(1),
        oldItemIds.length ? supabase.from('document_items').select('id').in('source_document_item_id', oldItemIds).limit(1) : Promise.resolve({ data: [], error: null })
      ]);
      if (warrantyRes.error) throw warrantyRes.error;
      if (linkedReturnRes.error) throw linkedReturnRes.error;
      if (warrantyRes.data?.length) throw new Error('This invoice has registered warranty records. Use the warranty or return workflow instead of editing it.');
      if (linkedReturnRes.data?.length) throw new Error('This invoice already has a linked return. Use a new return or correction document instead of editing it.');

      const productIds = [...new Set(itemRes.data.map((item) => item.product_id).filter(Boolean))];
      const paymentMethodIds = [...new Set((flowRes.data || []).map((flow) => flow.payment_method_id).filter(Boolean))];
      const [stockRes, methodRes] = await Promise.all([
        productIds.length ? supabase.from('product_stock_view').select('product_id, available_qty, track_inventory').in('product_id', productIds) : Promise.resolve({ data: [], error: null }),
        paymentMethodIds.length ? supabase.from('payment_methods').select('id, name, is_paid_method, affects_cashflow, requires_cheque_details').in('id', paymentMethodIds) : Promise.resolve({ data: [], error: null })
      ]);
      if (stockRes.error) throw stockRes.error;
      if (methodRes.error) throw methodRes.error;

      const stockMap = new Map((stockRes.data || []).map((row) => [row.product_id, row]));
      const reversalAvailability = new Map();
      itemRes.data.forEach((item) => {
        const stock = stockMap.get(item.product_id);
        if (stock?.track_inventory === false) return;
        const qty = numberValue(item.qty);
        const availabilityChange = qty > 0 ? qty : item.return_condition === 'warranty_damaged' ? 0 : qty;
        reversalAvailability.set(item.product_id, numberValue(reversalAvailability.get(item.product_id)) + availabilityChange);
      });
      const editableItems = itemRes.data.map((item) => {
        const stock = stockMap.get(item.product_id);
        return {
          ...item,
          available_qty: stock?.track_inventory === false ? null : numberValue(stock?.available_qty) + numberValue(reversalAvailability.get(item.product_id)),
          track_inventory: stock?.track_inventory !== false
        };
      });

      const methodMap = new Map((methodRes.data || []).map((method) => [method.id, method]));
      const availableCheques = [...(chequeRes.data || [])];
      const paymentLinesForEdit = (flowRes.data || [])
        .filter((flow) => ['cash_in', 'cash_out', 'non_cash'].includes(flow.entry_type))
        .map((flow) => {
          const method = methodMap.get(flow.payment_method_id);
          const chequeIndex = availableCheques.findIndex((cheque) => cheque.payment_method_id === flow.payment_method_id && Math.abs(numberValue(cheque.amount) - numberValue(flow.amount)) < 0.01);
          const cheque = chequeIndex >= 0 ? availableCheques.splice(chequeIndex, 1)[0] : null;
          return {
            payment_method_id: flow.payment_method_id,
            payment_method_name: method?.name || flow.account_name || 'Payment',
            is_paid_method: flow.entry_type !== 'non_cash' && method?.is_paid_method !== false,
            affects_cashflow: method?.affects_cashflow !== false,
            amount: numberValue(flow.amount),
            direction: flow.entry_type === 'cash_out' ? 'out' : 'in',
            source_line_id: cheque?.source_line_id || flow.id,
            cheque_number: cheque?.cheque_number || '',
            cheque_date: cheque?.cheque_date || '',
            cheque_bank_name: cheque?.bank_name || ''
          };
        });
      const oldCashIn = (flowRes.data || []).filter((flow) => flow.entry_type === 'cash_in').reduce((sum, flow) => sum + numberValue(flow.amount), 0);
      const oldCashOut = (flowRes.data || []).filter((flow) => flow.entry_type === 'cash_out').reduce((sum, flow) => sum + numberValue(flow.amount), 0);
      const originalOutstandingDelta = roundMoney(numberValue(selected.total_amount) - oldCashIn + oldCashOut);
      const cleanNotes = String(selected.notes || '').split('\n').filter((line) => !/^(Cart discount:|Existing outstanding balance applied to this document:|Extra payment against outstanding balance:)/i.test(line.trim())).join('\n').trim();

      window.localStorage.setItem(QUOTE_TO_POS_KEY, JSON.stringify({
        mode: 'invoice_edit',
        sourceDocumentId: selected.id,
        sourceDocumentNo: selected.document_no,
        sourceDocumentType: 'invoice',
        customerId: selected.customer_id || '',
        customerName: selected.party_name || '',
        documentDate: selected.document_date || selected.created_at || '',
        originalOutstandingDelta,
        notes: cleanNotes,
        paymentLines: paymentLinesForEdit,
        cartDiscountType: 'amount',
        cartDiscountValue: 0,
        items: editableItems
      }));
      setMessage(`${selected.document_no} loaded into POS for correction.`);
      onOpenPOS?.();
    } catch (loadError) {
      setError(loadError.message || String(loadError));
    } finally {
      setBusyAction(false);
    }
  }

  async function applySelectedDocumentStock() {
    if (!can('manage_inventory_documents')) { setError('Inventory-document permission required.'); return; }
    if (!selected || !['purchase', 'stock_in_transit'].includes(selected.document_type)) return;
    const rpcName = selected.document_type === 'purchase' ? 'post_purchase_document' : 'post_stock_in_transit_document';
    if (!window.confirm(`Apply stock updates for ${selected.document_no}?`)) return;
    setBusyAction(true);
    setError('');
    setMessage('');
    const { error: postError } = await supabase.rpc(rpcName, { p_document_id: selected.id });
    if (postError) setError(postError.message);
    else setMessage(`${selected.document_no} stock update applied.`);
    setBusyAction(false);
    await loadDocuments();
  }

  async function deleteSelectedDocument() {
    if (!selected) {
      setError('Select a document first.');
      return;
    }
    if (selected.document_type === 'invoice') {
      if (!can('delete_sales_documents')) { setError('Delete finalized sales documents permission required.'); return; }
      setBusyAction(true);
      setError('');
      setMessage('');
      const { data: wholesaleInfo, error: wholesaleInfoError } = await supabase.rpc('get_retail_wholesale_invoice_v81', { p_document_id: selected.id });
      const wholesaleLookupMissing = wholesaleInfoError && /get_retail_wholesale_invoice_v81|schema cache|could not find the function/i.test(wholesaleInfoError.message || '');
      if (wholesaleInfoError && !wholesaleLookupMissing) {
        setError(wholesaleInfoError.message);
        setBusyAction(false);
        return;
      }
      const isWholesaleInvoice = wholesaleInfo?.is_wholesale === true;
      const warning = isWholesaleInvoice
        ? `Permanently delete Wholesale-linked invoice ${selected.document_no}? This will cancel ${wholesaleInfo.wholesale_document_no || 'the linked Wholesale invoice'} and reverse Wholesale stock/receivable plus the Retail sale, automatic purchase, stock, balances, payments and cashflow.`
        : `Permanently delete sales invoice ${selected.document_no}? Its stock, customer balance, payments, cheques, cashflow and accounting effects will be reversed.`;
      if (!window.confirm(warning)) { setBusyAction(false); return; }
      let data;
      let deleteError;
      if (isWholesaleInvoice) {
        const bridgeResult = await supabase.functions.invoke('retail-wholesale-bridge', {
          body: { action: 'cancel', retail_invoice_document_id: selected.id }
        });
        data = bridgeResult.data;
        deleteError = bridgeResult.error || (!bridgeResult.data?.success ? bridgeResult.data?.error || 'Wholesale cancellation failed.' : null);
      } else {
        ({ data, error: deleteError } = await supabase.rpc('delete_pos_invoice_v68', { p_document_id: selected.id }));
      }
      if (deleteError) {
        const deleteMessage = readableError(deleteError, 'Invoice deletion failed.');
        const migrationMissing = /delete_pos_invoice_v68|finalize_retail_wholesale_cancellation_v81|prepare_retail_wholesale_cancellation_v81|schema cache|could not find the function/i.test(deleteMessage);
        const oldWholesaleGuard = /completed Wholesale transfer|cannot be deleted independently/i.test(deleteMessage);
        setError(`${deleteMessage}${migrationMissing || oldWholesaleGuard || wholesaleLookupMissing ? '. Run migration 081_wholesale_sale_edit_and_cancellation.sql in Retail Supabase and migration 017_retail_bridge_cancellation.sql in Wholesale Supabase, then deploy both bridge functions.' : ''}`);
      } else {
        setMessage(isWholesaleInvoice
          ? `${data?.document_no || selected.document_no} cancelled across Retail and Wholesale; all linked effects were reversed.`
          : `${data?.document_no || selected.document_no} deleted and all posted effects reversed.`);
      }
      setBusyAction(false);
      await loadDocuments();
      return;
    }
    if (isManualCashflowDocument(selected)) {
      if (!can('delete_cashflow_documents') || !can('manage_cashflow')) { setError('Delete manual cashflow documents permission required.'); return; }
      if (!window.confirm(`Delete ${selected.document_no}? ${selected.document_type === 'account_transfer' ? 'Both sides of this transfer' : 'This manual cashflow movement'} and its accounting effects will be removed; account balances and registers will be recalculated.`)) return;
      setBusyAction(true); setError(''); setMessage('');
      try {
        const { error: deleteError } = await supabase.rpc('delete_manual_cashflow_document_v91', { p_document_id: selected.id });
        if (deleteError) throw deleteError;
        setMessage(`${selected.document_no} deleted and its cashflow effects reversed.`);
        await loadDocuments();
      } catch (deleteError) {
        setError(/delete_manual_cashflow_document_v91|schema cache|could not find/i.test(deleteError.message || '') ? 'Run migration 091_cashflow_deletion_and_account_ledger.sql in Supabase, then refresh.' : deleteError.message);
      } finally { setBusyAction(false); }
      return;
    }
    if (!can('delete_documents')) { setError('Document deletion permission required.'); return; }
    if (selected.document_type === 'unconfirmed_sale') {
      if (!window.confirm(`Delete internal sale ${selected.document_no}? Its reserved stock will be released.`)) return;
      setBusyAction(true);
      setError('');
      setMessage('');
      const { error: deleteError } = await supabase.rpc('delete_unconfirmed_sale_v63', { p_document_id: selected.id });
      if (deleteError) {
        const migrationMissing = /delete_unconfirmed_sale_v63|schema cache|could not find the function/i.test(deleteError.message || '');
        setError(`${deleteError.message}${migrationMissing ? '. Run migration 063_party_delete_review_reservations.sql in Supabase.' : ''}`);
      } else setMessage(`${selected.document_no} deleted and its reserved stock released.`);
      setBusyAction(false);
      await loadDocuments();
      return;
    }
    if (selected.document_type === 'stock_adjustment') {
      if (!window.confirm(`Delete stock adjustment ${selected.document_no}? Its quantity changes will be reversed. Product cost, selling price and cashflow will remain unchanged.`)) return;
      setBusyAction(true);
      setError('');
      setMessage('');
      const { data, error: deleteError } = await supabase.rpc('delete_stock_adjustment_v79', { p_document_id: selected.id });
      if (deleteError) {
        const migrationMissing = /delete_stock_adjustment_v79|schema cache|could not find the function/i.test(deleteError.message || '');
        setError(`${deleteError.message}${migrationMissing ? '. Run migration 079_walkin_refunds_stock_adjustment_delete.sql in Supabase, then refresh.' : ''}`);
      } else {
        setMessage(`${data?.document_no || selected.document_no} deleted and its stock quantities reversed.`);
      }
      setBusyAction(false);
      await loadDocuments();
      return;
    }
    if (!['purchase', 'stock_in_transit'].includes(selected.document_type)) {
      setError('Deletion with automatic reversal is not available for this document type.');
      return;
    }
    if (!window.confirm(`Delete ${selected.document_no}? This will reverse its stock/cashflow effect before deleting.`)) return;
    setBusyAction(true);
    setError('');
    setMessage('');
    const { error: deleteError } = await supabase.rpc('delete_purchase_like_document', {
      p_document_id: selected.id
    });
    if (deleteError) setError(deleteError.message);
    else setMessage(`${selected.document_no} deleted and stock/cashflow reversed.`);
    setBusyAction(false);
    await loadDocuments();
  }

  const canConvertTransit = selected?.document_type === 'stock_in_transit' && selected?.status === 'in_transit';
  const canUseQuote = isReusableQuotation(selected);
  const canConvertReservation = selected?.document_type === 'reservation' && selected?.status === 'reserved';
  const canConvertUnconfirmed = isAdmin && selected?.document_type === 'unconfirmed_sale' && selected?.status === 'unconfirmed';
  const canApplyStock = selected && ['purchase', 'stock_in_transit'].includes(selected.document_type) && selected.status === 'draft';
  const canEditSelected = selected && ['invoice', 'unconfirmed_sale', 'purchase', 'stock_in_transit', 'quotation', 'cod_order', 'customer_payment', 'supplier_payment'].includes(selected.document_type) && canManageDocumentType(selected.document_type);
  const canDeleteSelected = selected?.document_type === 'invoice'
    ? can('delete_sales_documents')
    : isManualCashflowDocument(selected)
      ? can('manage_cashflow') && can('delete_cashflow_documents')
      : ['unconfirmed_sale', 'purchase', 'stock_in_transit', 'stock_adjustment'].includes(selected?.document_type) && can('delete_documents');
  const activeDocumentTab = documentTabs.find((tab) => tab.id === activeDocumentTabId) || documentTabs[0];

  function closeDocumentTab(tabId) {
    if (tabId === 'view') return;
    window.localStorage.removeItem(documentDraftKey(tabId));
    setDocumentTabs((current) => current.filter((tab) => tab.id !== tabId));
    setActiveDocumentTabId('view');
  }

  return (
    <section className="documents-screen">
      <div className="documents-toolbar-shell">
        <div className="toolbar-menu-wrap documents-add-menu-wrap" ref={addMenuRef}>
          <button className="toolbar-button bright" disabled={!DOCUMENT_ADD_GROUPS.some((group) => group.types.some((type) => canManageDocumentType(type)))} aria-haspopup="menu" aria-expanded={showAddMenu} onClick={() => { setShowAddMenu((current) => !current); if (showAddMenu) setOpenAddGroup(''); }}><span>＋</span>Add</button>
          {showAddMenu && (
            <div className="add-menu document-add-tree" role="menu">
              {DOCUMENT_ADD_GROUPS.map((group) => {
                const availableTypes = group.types.filter((type) => canManageDocumentType(type));
                if (!availableTypes.length) return null;
                const expanded = openAddGroup === group.key;
                return <div className={`document-add-group ${expanded ? 'expanded' : ''}`} key={group.key}>
                  <button type="button" className="document-add-group-toggle" aria-expanded={expanded} onClick={() => setOpenAddGroup(expanded ? '' : group.key)}>
                    <span className="document-add-triangle">{expanded ? '▾' : '▸'}</span>
                    <strong>{group.label}</strong>
                    <em>{availableTypes.length}</em>
                  </button>
                  {expanded && <div className="document-add-branches">
                    {availableTypes.map((type) => {
                      const definition = DOCUMENT_TYPES.find((item) => item.value === type);
                      return <button type="button" role="menuitem" key={type} onClick={() => openAddDocument(type)}><span>└</span>{definition?.label || documentTypeLabel(type)}</button>;
                    })}
                  </div>}
                </div>;
              })}
            </div>
          )}
        </div>
        <div className="action-toolbar documents-action-toolbar">
          <button className="toolbar-button" disabled={!selected} onClick={() => printSelectedDocument(true)}><span><NavigationIcon name="print" /></span>Print</button>
          <button className="toolbar-button" disabled={!selected} onClick={() => printSelectedDocument(false)}><span><NavigationIcon name="document" /></span>Print preview</button>
          <button className="toolbar-button" disabled={!selected} onClick={saveSelectedDocumentPdf}><span><NavigationIcon name="download" /></span>Save as PDF</button>
          <button className="toolbar-button whatsapp-document-button" disabled={!selected || busyAction} onClick={shareSelectedDocumentWhatsApp}><span><WhatsAppIcon /></span>WhatsApp</button>
          <button className="toolbar-button" disabled={!canEditSelected || busyAction} title={selected?.document_type === 'invoice' && !canManageDocumentType('invoice') ? 'Edit finalized sales documents permission required' : ''} onClick={openEditDocument}><span><NavigationIcon name="edit" /></span>Edit</button>
          <button className="toolbar-button" disabled={!selected || busyAction || !canDeleteSelected} title={selected?.document_type === 'invoice' && !canDeleteSelected ? 'Delete finalized sales documents permission required' : ''} onClick={deleteSelectedDocument}><span><NavigationIcon name="trash" /></span>Delete</button>
          {canApplyStock && <button className="toolbar-button" disabled={busyAction || !can('manage_inventory_documents')} onClick={applySelectedDocumentStock}><span>✓</span>Apply Stock</button>}
          {canConvertTransit && <button className="toolbar-button bright" disabled={busyAction || !can('manage_inventory_documents')} onClick={convertTransitToPurchase}><span>⇢</span>Convert to Purchase</button>}
          {canUseQuote && <button className="toolbar-button bright" disabled={busyAction || !can('pos_sales')} onClick={openQuotationInPos}><span>⇢</span>Use Quote in POS</button>}
          {canConvertReservation && <button className="toolbar-button bright" disabled={busyAction || !can('pos_sales')} onClick={convertReservationToInvoice}><span>⇢</span>Convert Reservation</button>}
          {canConvertReservation && <button className="toolbar-button" disabled={busyAction || !can('create_quotes')} onClick={cancelReservation}><span>×</span>Cancel Reservation</button>}
          {canConvertUnconfirmed && <button className="toolbar-button bright" disabled={busyAction} onClick={() => loadUnconfirmedSaleIntoPOS('unconfirmed_convert')}><span>✓</span>Confirm Sale</button>}
        </div>
      </div>

      <div className="document-tabbar">
        {documentTabs.map((tab) => (
          <button
            key={tab.id}
            className={activeDocumentTabId === tab.id ? 'document-tab active' : 'document-tab'}
            onClick={() => setActiveDocumentTabId(tab.id)}
          >
            <span>{tab.kind === 'view' ? '⌕' : ['edit_document', 'party_payment_edit'].includes(tab.kind) ? '✎' : tab.kind === 'trade_in_intake' ? '↔' : '＋'}</span>
            {tab.label}
            {tab.id !== 'view' && (
              <em onClick={(event) => { event.stopPropagation(); closeDocumentTab(tab.id); }}>×</em>
            )}
          </button>
        ))}
      </div>

      {activeDocumentTab?.kind === 'view' && (
        <>
      <div className="document-quick-filters" aria-label="Frequently used document filters">
        <span>Quick view</span>
        {DOCUMENT_QUICK_FILTERS.map((filter) => (
          <button
            key={filter.value || 'all'}
            type="button"
            className={filters.type === filter.value ? 'active' : ''}
            onClick={() => setFilters((current) => ({ ...current, type: filter.value }))}
          >
            {filter.label}
          </button>
        ))}
      </div>
      <div className="document-filters">
        <label>
          Product / Item code
          <input list="document-product-options" value={filters.product} onChange={(event) => setFilters({ ...filters, product: event.target.value })} placeholder="Type or select a product" />
          <datalist id="document-product-options">
            {productOptions.map((product) => <option key={product.product_id} value={product.item_code}>{product.name}</option>)}
          </datalist>
        </label>
        <label>
          Customer / Supplier
          <input list="document-party-options" value={filters.customer} onChange={(e) => setFilters({ ...filters, customer: e.target.value })} placeholder="Type or select customer/supplier" />
          <datalist id="document-party-options">
            {parties.map((party, index) => (
              <option key={`${party.type}-${party.label}-${index}`} value={party.label}>{party.type}{party.phone ? ` • ${party.phone}` : ''}</option>
            ))}
          </datalist>
        </label>
        <FilterInput label="Document number" value={filters.number} onChange={(value) => setFilters({ ...filters, number: value })} />
        <label>
          User
          <input list="document-user-options" value={filters.user} onChange={(event) => setFilters({ ...filters, user: event.target.value })} placeholder="Type or select a user" />
          <datalist id="document-user-options">
            {staffOptions.map((staff) => <option key={staff.id} value={staff.full_name} />)}
          </datalist>
        </label>
        <label>
          Document type
          <select value={filters.type} onChange={(e) => setFilters({ ...filters, type: e.target.value })}>
            {DOCUMENT_TYPES.filter((type) => type.value !== 'cod_order').map((type) => <option key={type.value} value={type.value}>{type.label}</option>)}
          </select>
        </label>
        <label>
          Paid status
          <select value={filters.paid} onChange={(e) => setFilters({ ...filters, paid: e.target.value })}>
            <option value="">All transactions</option>
            <option value="paid">Paid</option>
            <option value="partial">Partial</option>
            <option value="unpaid">Unpaid</option>
          </select>
        </label>
        <label>
          Date range
          <select value={filters.datePreset} onChange={(event) => applyDocumentDatePreset(event.target.value)}>
            <option value="all">All dates</option>
            <option value="today">Today</option>
            <option value="yesterday">Yesterday</option>
            <option value="this_month">This month</option>
            <option value="last_month">Last month</option>
            <option value="custom">Custom range</option>
          </select>
        </label>
        {filters.datePreset === 'custom' && <label>
          From
          <input type="date" value={filters.periodFrom} onChange={(e) => setFilters({ ...filters, periodFrom: e.target.value })} />
        </label>}
        {filters.datePreset === 'custom' && <label>
          To
          <input type="date" value={filters.periodTo} onChange={(e) => setFilters({ ...filters, periodTo: e.target.value })} />
        </label>}
        <div className="filter-actions">
          <button className="primary-button" disabled={documentsLoading} onClick={() => loadDocuments()}>Refresh</button>
          <button className="secondary-button" onClick={() => setFilters({ product: '', customer: '', number: '', user: '', type: '', paid: '', datePreset: 'all', periodFrom: '', periodTo: '' })}>Clear</button>
        </div>
      </div>

      {message && <div className="notice">{message}</div>}
      {error && <div className="error-box">{error}</div>}
      {documentsLoading && <div className="documents-list-status" role="status">Loading documents…</div>}
      <SplitTables
        titleA={`Documents (${documents.length})`}
        footerA={hasMoreDocuments && <div className="documents-list-pagination"><button className="secondary-button" disabled={documentsLoading} onClick={() => loadDocuments(true, true)}>{documentsLoading ? 'Loading…' : 'Load older documents'}</button></div>}
        tableA={
          <table className="documents-main-table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Number</th>
                <th>Document Type</th>
                <th>Paid</th>
                <th>Customer / Supplier</th>
                <th>Created by</th>
                <th>Payment</th>
                <th>Total</th>
                <th>Status</th>
                <th>ID</th>
              </tr>
            </thead>
            <tbody>
              {documents.map((document) => {
                const name = documentPartyDisplayName(document);
                const convertibleType = ['stock_in_transit', 'reservation', 'unconfirmed_sale'].includes(document.document_type);
                const isConverted = convertibleType && document.status === 'converted';
                const isAwaitingConversion = convertibleType && !['converted', 'cancelled'].includes(document.status);
                const rowClassName = [selected?.id === document.id ? 'selected-row' : '', isConverted ? 'document-row-converted' : '', isAwaitingConversion ? 'document-row-awaiting-conversion' : ''].filter(Boolean).join(' ');
                const paidStatus = paidStatusLabel(document);
                const statusText = document.document_type === 'cod_order' ? codStatusLabel(document.status) : isConverted ? 'Converted ✓' : isReusableQuotation(document) ? '' : document.status;
                const statusClass = String(statusText || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
                return (
                  <tr key={document.id} className={rowClassName} onClick={() => selectDocument(document)}>
                    <td>{fmtDate(document.document_date || document.created_at)}</td>
                    <td className="document-number-cell"><strong>{document.document_type === 'job' && document.job_no ? document.job_no : document.document_no}</strong></td>
                    <td>{document.document_type === 'unconfirmed_sale' ? <span className="internal-document-mark" title="Internal review required">◇ {documentTypeLabel(document.document_type)}</span> : documentTypeLabel(document.document_type)}</td>
                    <td><span className={`document-status-pill payment-${paidStatus.toLowerCase()}`}>{paidStatus}</span></td>
                    <td>{name}</td>
                    <td>{document.user_name || '-'}</td>
                    <td>{document.payment_method_name || '-'}</td>
                    <td>{money(document.total_amount)}</td>
                    <td>{statusText && <span className={`document-status-pill status-${statusClass}`}>{statusText}</span>}</td>
                    <td>{document.id.slice(0, 8)}</td>
                  </tr>
                );
              })}
              {documents.length === 0 && <EmptyRow colSpan={10} text={documentsLoading ? 'Loading documents…' : 'No documents found.'} />}
            </tbody>
          </table>
        }
        titleB={`Document items (${items.length})`}
        tableB={
          <table>
            <thead>
              <tr>
                <th>ID</th>
                <th>Code</th>
                <th>Name</th>
                <th>Quantity</th>
                <th>Cost</th>
                <th>Price</th>
                <th>Total</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.id} className={Number(item.qty) < 0 ? 'return-row' : ''}>
                  <td>{item.id.slice(0, 8)}</td>
                  <td>{item.item_code || '-'}</td>
                  <td>{item.description}{item.stock_from_bucket && item.stock_to_bucket && <small className="table-subtext">{item.stock_from_bucket} → {item.stock_to_bucket}</small>}</td>
                  <td>{Number(item.qty)}</td>
                  <td>{money(item.unit_cost)}</td>
                  <td>{money(item.unit_price)}</td>
                  <td>{money(item.line_total)}</td>
                </tr>
              ))}
              {items.length === 0 && <EmptyRow colSpan={7} text="Select a document to view items." />}
            </tbody>
          </table>
        }
      />

        </>
      )}

      <div className="document-workspace">
        {documentTabs.filter((tab) => tab.kind === 'new_purchase_like' || tab.kind === 'edit_document' || tab.kind === 'party_payment_edit' || tab.kind === 'trade_in_intake' || tab.kind === 'stock_adjustment' || tab.kind === 'stock_condition_transfer' || tab.kind === 'consignment_document' || tab.kind === 'reservation_document' || tab.kind === 'job_intake' || tab.kind === 'quotation_document' || tab.kind === 'cod_order').map((tab) => {
          const isActive = activeDocumentTabId === tab.id;
          return (
            <div key={tab.id} className={isActive ? 'document-tab-panel active' : 'document-tab-panel hidden-document-tab'}>
              {tab.kind === 'new_purchase_like' && (
                <PurchaseDocumentForm
                  documentType={tab.documentType}
                  tabId={tab.id}
                  tabLabel={tab.label}
                  onNumberReady={(number) => {
                    setDocumentTabs((current) => current.map((item) => (item.id === tab.id ? { ...item, label: number || item.label } : item)));
                  }}
                  onClose={() => closeDocumentTab(tab.id)}
                  onSaved={() => { closeDocumentTab(tab.id); loadDocuments(); }}
                />
              )}
              {tab.kind === 'edit_document' && tab.document.document_type === 'quotation' && (
                <QuotationDocumentForm
                  document={tab.document}
                  tabId={tab.id}
                  onNumberReady={(number) => {
                    setDocumentTabs((current) => current.map((item) => (item.id === tab.id ? { ...item, label: number || item.label } : item)));
                  }}
                  onClose={() => closeDocumentTab(tab.id)}
                  onSaved={() => { closeDocumentTab(tab.id); loadDocuments(); }}
                />
              )}
              {tab.kind === 'edit_document' && tab.document.document_type === 'cod_order' && (
                <CodOrderForm
                  document={tab.document}
                  tabId={tab.id}
                  onNumberReady={(number) => setDocumentTabs((current) => current.map((item) => (item.id === tab.id ? { ...item, label: number || item.label } : item)))}
                  onClose={() => closeDocumentTab(tab.id)}
                  onSaved={() => { closeDocumentTab(tab.id); loadDocuments(); }}
                />
              )}
              {tab.kind === 'edit_document' && !['quotation', 'cod_order'].includes(tab.document.document_type) && (
                <PurchaseDocumentForm
                  documentType={tab.document.document_type}
                  document={tab.document}
                  tabId={tab.id}
                  tabLabel={tab.label}
                  onNumberReady={(number) => {
                    setDocumentTabs((current) => current.map((item) => (item.id === tab.id ? { ...item, label: number || item.label } : item)));
                  }}
                  onClose={() => closeDocumentTab(tab.id)}
                  onSaved={() => { closeDocumentTab(tab.id); loadDocuments(); }}
                />
              )}
              {tab.kind === 'trade_in_intake' && (
                <TradeInIntakeForm
                  tabId={tab.id}
                  onNumberReady={(number) => {
                    setDocumentTabs((current) => current.map((item) => (item.id === tab.id ? { ...item, label: number || item.label } : item)));
                  }}
                  onClose={() => closeDocumentTab(tab.id)}
                  onSaved={() => { closeDocumentTab(tab.id); loadDocuments(); }}
                />
              )}
              {tab.kind === 'stock_adjustment' && (
                <StockAdjustmentForm
                  onClose={() => closeDocumentTab(tab.id)}
                  onSaved={() => { closeDocumentTab(tab.id); loadDocuments(); }}
                />
              )}
              {tab.kind === 'party_payment_edit' && (
                <PartyPaymentEditForm
                  document={tab.document}
                  onClose={() => closeDocumentTab(tab.id)}
                  onSaved={() => { closeDocumentTab(tab.id); loadDocuments(); }}
                />
              )}
              {tab.kind === 'stock_condition_transfer' && (
                <StockConditionTransferForm onClose={() => closeDocumentTab(tab.id)} onSaved={() => { closeDocumentTab(tab.id); loadDocuments(); }} />
              )}
              {tab.kind === 'consignment_document' && (
                <ConsignmentDocumentForm documentType={tab.documentType} onClose={() => closeDocumentTab(tab.id)} onSaved={() => { closeDocumentTab(tab.id); loadDocuments(); }} />
              )}
              {tab.kind === 'job_intake' && (
                <JobDocumentForm
                  tabId={tab.id}
                  onNumberReady={(number) => {
                    setDocumentTabs((current) => current.map((item) => (item.id === tab.id ? { ...item, label: number || item.label } : item)));
                  }}
                  onClose={() => closeDocumentTab(tab.id)}
                  onSaved={() => { closeDocumentTab(tab.id); loadDocuments(); }}
                />
              )}
              {tab.kind === 'quotation_document' && (
                <QuotationDocumentForm
                  tabId={tab.id}
                  onNumberReady={(number) => {
                    setDocumentTabs((current) => current.map((item) => (item.id === tab.id ? { ...item, label: number || item.label } : item)));
                  }}
                  onClose={() => closeDocumentTab(tab.id)}
                  onSaved={() => { closeDocumentTab(tab.id); loadDocuments(); }}
                />
              )}
              {tab.kind === 'reservation_document' && (
                <QuotationDocumentForm
                  documentType="reservation"
                  tabId={tab.id}
                  onNumberReady={(number) => setDocumentTabs((current) => current.map((item) => (item.id === tab.id ? { ...item, label: number || item.label } : item)))}
                  onClose={() => closeDocumentTab(tab.id)}
                  onSaved={() => { closeDocumentTab(tab.id); loadDocuments(); }}
                />
              )}
              {tab.kind === 'cod_order' && (
                <CodOrderForm
                  tabId={tab.id}
                  onNumberReady={(number) => setDocumentTabs((current) => current.map((item) => (item.id === tab.id ? { ...item, label: number || item.label } : item)))}
                  onClose={() => closeDocumentTab(tab.id)}
                  onSaved={() => { closeDocumentTab(tab.id); loadDocuments(); }}
                />
              )}
            </div>
          );
        })}
      </div>
      {transitArrivalDocument && <TransitArrivalModal
        document={transitArrivalDocument}
        onClose={() => setTransitArrivalDocument(null)}
        onSaved={async (result) => {
          setTransitArrivalDocument(null);
          setMessage(`${transitArrivalDocument.document_no} arrived. Purchase ${result?.document_no || ''} created; ${money(result?.shipping_cost || 0)} posted as shipping/arrival cost.`);
          await loadDocuments();
        }}
      />}
    </section>
  );
}

function PartyPaymentEditForm({ document, onClose, onSaved }) {
  const [paymentMethods, setPaymentMethods] = useState([]);
  const [form, setForm] = useState({ amount: '', method_id: '', direction: 'in', note: '', cheque_number: '', cheque_date: todayInputDate(), cheque_bank_name: '' });
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const selectedMethod = paymentMethods.find((method) => method.id === form.method_id);
  const isSupplierPayment = document.document_type === 'supplier_payment';

  useEffect(() => {
    let active = true;
    async function loadPayment() {
      setLoading(true);
      setError('');
      const [methodRes, flowRes, chequeRes] = await Promise.all([
        supabase.from('payment_methods').select('*').eq('is_paid_method', true).order('name'),
        supabase.from('cashflow_entries').select('id, entry_type, amount, payment_method_id, account_name').eq('document_id', document.id).in('entry_type', ['cash_in', 'cash_out']).order('created_at', { ascending: true }).limit(2),
        supabase.from('cheque_payments').select('source_line_id, cheque_number, cheque_date, bank_name, status').eq('document_id', document.id).order('created_at', { ascending: true }).limit(1).maybeSingle()
      ]);
      if (!active) return;
      const loadError = methodRes.error || flowRes.error || chequeRes.error;
      if (loadError) {
        setError(loadError.message);
        setLoading(false);
        return;
      }
      const flows = flowRes.data || [];
      if (flows.length !== 1) {
        setError('This payment does not have exactly one linked payment-account movement, so it cannot be edited safely. Run SQL 071 if this is an older payment, then refresh.');
        setPaymentMethods(sortPaymentMethods(methodRes.data || []));
        setLoading(false);
        return;
      }
      const flow = flows[0];
      const cheque = chequeRes.data;
      setPaymentMethods(sortPaymentMethods(methodRes.data || []));
      setForm({
        amount: String(numberValue(flow.amount || document.paid_amount || document.total_amount)),
        method_id: flow.payment_method_id || document.payment_method_id || '',
        direction: flow.entry_type === 'cash_out' ? 'out' : 'in',
        note: document.notes || '',
        cheque_number: cheque?.cheque_number || '',
        cheque_date: cheque?.cheque_date || todayInputDate(),
        cheque_bank_name: cheque?.bank_name || ''
      });
      if (cheque && !['received', 'issued'].includes(cheque.status)) {
        setError(`This cheque is already ${cheque.status}. Reverse that cheque status before editing its payment document.`);
      }
      setLoading(false);
    }
    loadPayment();
    return () => { active = false; };
  }, [document.id]);

  async function saveCorrection(event) {
    event.preventDefault();
    setError('');
    const amount = numberValue(form.amount);
    if (amount <= 0) { setError('Amount must be greater than zero.'); return; }
    if (!form.method_id) { setError('Select the correct payment account.'); return; }
    if (selectedMethod?.requires_cheque_details && (!form.cheque_number.trim() || !form.cheque_date)) {
      setError('Cheque number and cheque date are required.');
      return;
    }
    setBusy(true);
    const { error: saveError } = await supabase.rpc('replace_party_payment_v75', {
      p_document_id: document.id,
      p_payment_method_id: form.method_id,
      p_amount: amount,
      p_direction: form.direction,
      p_note: form.note || null,
      p_cheque_details: {
        source_line_id: createClientId(),
        cheque_number: form.cheque_number || null,
        cheque_date: form.cheque_date || null,
        cheque_bank_name: form.cheque_bank_name || null
      }
    });
    setBusy(false);
    if (saveError) {
      const migrationMissing = /replace_party_payment_v75|schema cache|could not find the function/i.test(saveError.message || '');
      setError(`${saveError.message}${migrationMissing ? '. Run migration 075_edit_party_payments_documents_ui.sql in Supabase, then refresh.' : ''}`);
      return;
    }
    onSaved?.();
  }

  const directionOptions = isSupplierPayment
    ? [{ value: 'out', label: 'Pay supplier' }, { value: 'in', label: 'Receive supplier refund' }]
    : [{ value: 'in', label: 'Receive customer payment' }, { value: 'out', label: 'Refund customer' }];

  return <form className="panel-card form-card party-payment-edit-form" onSubmit={saveCorrection}>
      <SavingOverlay active={busy} />
    <div className="section-title-row">
      <div><span className="eyebrow">Payment correction</span><h3>{document.document_no}</h3><p>{document.party_name || 'Customer / Supplier'} · Changing this updates the party balance, payment account, cashflow classification, cheque record and accounting entry together.</p></div>
      <button type="button" className="secondary-button" onClick={onClose}>Close</button>
    </div>
    {error && <div className="error-box">{error}</div>}
    {loading ? <div className="muted-box">Loading payment details...</div> : <div className="party-payment-edit-grid">
      <label>Payment action<select value={form.direction} onChange={(event) => setForm({ ...form, direction: event.target.value })}>{directionOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
      <label>Payment account<select value={form.method_id} onChange={(event) => setForm({ ...form, method_id: event.target.value })} required>{paymentMethods.filter((method) => method.is_active || method.id === form.method_id).map((method) => <option key={method.id} value={method.id}>{method.name}{method.affects_cashflow === false ? ' · excluded from Cash In/Out' : ''}{method.is_active ? '' : ' · inactive'}</option>)}</select></label>
      <label>Amount<input type="number" min="0.01" step="0.01" value={form.amount} onChange={(event) => setForm({ ...form, amount: event.target.value })} required /></label>
      <label className="wide-field">Note<input value={form.note} onChange={(event) => setForm({ ...form, note: event.target.value })} placeholder="Optional correction note" /></label>
      {selectedMethod?.requires_cheque_details && <>
        <label>Cheque number<input value={form.cheque_number} onChange={(event) => setForm({ ...form, cheque_number: event.target.value })} required /></label>
        <label>Cheque date<input type="date" value={form.cheque_date} onChange={(event) => setForm({ ...form, cheque_date: event.target.value })} required /></label>
        <label>Bank / branch<input value={form.cheque_bank_name} onChange={(event) => setForm({ ...form, cheque_bank_name: event.target.value })} /></label>
      </>}
    </div>}
    <div className="modal-actions"><button type="button" className="secondary-button" onClick={onClose}>Cancel</button><button className="primary-button" disabled={loading || busy || Boolean(error && /cannot be edited safely|already .*reverse/i.test(error))}>{busy ? 'Saving correction...' : 'Save payment correction'}</button></div>
  </form>;
}

function DocumentHeaderEditor({ document, onClose, onSaved, embedded = false }) {
  const [suppliers, setSuppliers] = useState([]);
  const [supplierSearch, setSupplierSearch] = useState('');
  const [supplierMenuOpen, setSupplierMenuOpen] = useState(false);
  const [showQuickSupplier, setShowQuickSupplier] = useState(false);
  const [quickSupplier, setQuickSupplier] = useState({ name: '', phone: '', email: '', address: '' });
  const [paymentMethods, setPaymentMethods] = useState([]);
  const [form, setForm] = useState({
    document_no: document.document_no || '',
    external_document_no: document.external_document_no || '',
    document_date: businessDateInput(document.document_date || document.created_at || '') || todayInputDate(),
    supplier_id: document.supplier_id || '',
    payment_method_id: document.payment_method_id || '',
    shipping_method: document.shipping_method || '',
    expected_arrival_date: document.expected_arrival_date || '',
    notes: document.notes || ''
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    Promise.all([
      supabase.from('suppliers').select('id, name').order('name', { ascending: true }).limit(500),
      supabase.from('payment_methods').select('*').eq('is_active', true).order('name')
    ]).then(([supplierRes, paymentRes]) => {
      if (supplierRes.error) setError(supplierRes.error.message);
      else setSuppliers(supplierRes.data || []);
      if (paymentRes.error) setError(paymentRes.error.message);
      else setPaymentMethods(sortPaymentMethods(paymentRes.data || []));
    });
  }, []);

  async function saveHeader(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    const payload = {
      document_no: form.document_no.trim(),
      external_document_no: form.external_document_no.trim() || null,
      document_date: `${form.document_date || todayInputDate()}T12:00:00`,
      supplier_id: form.supplier_id || null,
      payment_method_id: form.payment_method_id || null,
      shipping_method: form.shipping_method.trim() || null,
      expected_arrival_date: form.expected_arrival_date || null,
      notes: form.notes.trim() || null
    };
    const { error: updateError } = await supabase.from('documents').update(payload).eq('id', document.id);
    setBusy(false);
    if (updateError) setError(updateError.message);
    else onSaved();
  }

  const content = (
    <>
      <SavingOverlay active={busy} />
      <div className="section-title-row">
        <div>
          <h3>Edit document</h3>
          <p>For now, this edits document header/payment details. Item changes after stock posting will be added later with reversal protection.</p>
        </div>
        <button type="button" className="secondary-button" onClick={onClose}>Close</button>
      </div>
      {error && <div className="error-box">{error}</div>}
      <form className="product-form-grid" onSubmit={saveHeader}>
        <label>Document number<input value={form.document_no} onFocus={selectAllText} onChange={(e) => setForm({ ...form, document_no: e.target.value })} required /></label>
        <label>External no<input value={form.external_document_no} onFocus={selectAllText} onChange={(e) => setForm({ ...form, external_document_no: e.target.value })} /></label>
        <label>Date<input type="date" value={form.document_date} onChange={(e) => setForm({ ...form, document_date: e.target.value })} /></label>
        <label>Supplier
          <select value={form.supplier_id} onChange={(e) => setForm({ ...form, supplier_id: e.target.value })}>
            <option value="">No supplier</option>
            {suppliers.map((supplier) => <option key={supplier.id} value={supplier.id}>{supplier.name}</option>)}
          </select>
        </label>
        <label>Payment method
          <select value={form.payment_method_id} onChange={(e) => setForm({ ...form, payment_method_id: e.target.value })}>
            <option value="">No payment method</option>
            {paymentMethods.map((method) => <option key={method.id} value={method.id}>{method.name}</option>)}
          </select>
        </label>
        <label>Shipping method<input value={form.shipping_method} onFocus={selectAllText} onChange={(e) => setForm({ ...form, shipping_method: e.target.value })} /></label>
        <label>Expected arrival<input type="date" value={form.expected_arrival_date || ''} onChange={(e) => setForm({ ...form, expected_arrival_date: e.target.value })} /></label>
        <label className="wide-field">Notes<textarea value={form.notes} onFocus={selectAllText} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></label>
        <button className="primary-button" disabled={busy}>{busy ? 'Saving...' : 'Save document changes'}</button>
      </form>
    </>
  );

  if (embedded) {
    return <div className="document-form-panel">{content}</div>;
  }

  return (
    <div className="modal-backdrop">
      <div className="modal-card wide-modal">{content}</div>
    </div>
  );
}

function paidStatusLabel(document) {
  if (document?.document_type === 'cod_order') {
    if (document.status === 'converted') return 'Paid';
    if (document.status === 'returned' || document.status === 'cancelled') return '-';
    return 'COD pending';
  }
  if (Number(document.balance_amount || 0) <= 0) return 'Paid';
  if (Number(document.paid_amount || 0) > 0) return 'Partial';
  return 'Unpaid';
}

function documentPrefix(type) {
  if (type === 'invoice' || type === 'sale') return '100';
  if (type === 'cod_order') return '120';
  if (type === 'reservation') return '130';
  if (type === 'purchase') return '200';
  if (type === 'stock_in_transit') return '300';
  if (type === 'quotation') return '400';
  if (type === 'refund') return '500';
  if (type === 'stock_adjustment') return '600';
  if (type === 'stock_condition_transfer') return '610';
  if (type === 'consignment_intake') return '620';
  if (type === 'consignment_return') return '630';
  if (type === 'trade_in') return '700';
  if (type === 'job') return '750';
  if (type === 'customer_payment') return '800';
  if (type === 'supplier_payment') return '850';
  if (type === 'expense') return '900';
  if (type === 'other_income') return '950';
  return '999';
}

function selectAllText(event) {
  event.target.select();
}

function addDocumentItemOnEnter(event, addItem) {
  if (event.key !== 'Enter' || event.nativeEvent.isComposing || event.target?.tagName !== 'INPUT') return;
  event.preventDefault();
  event.stopPropagation();
  addItem();
}

function emptyPurchaseLine() {
  return {
    id: createClientId(),
    product_id: '',
    item_code: '',
    description: '',
    qty: 1,
    unit_cost: 0,
    line_total: 0
  };
}

function paidMethodAmount(lines = []) {
  return lines
    .filter((line) => line.isPaidMethod !== false)
    .reduce((sum, line) => sum + numberValue(line.amount), 0);
}

function PurchaseDocumentForm({ documentType: requestedDocumentType, document = null, tabId = '', onClose, onSaved, onNumberReady }) {
  const isEditing = Boolean(document?.id);
  const rawSavedDraft = tabId ? safeReadJson(documentDraftKey(tabId), null) : null;
  const savedDraft = rawSavedDraft && (!isEditing || rawSavedDraft.editDocumentId === document?.id) ? rawSavedDraft : null;
  const isDraftForSameType = savedDraft?.documentType === (document?.document_type || requestedDocumentType);
  const documentType = document?.document_type || savedDraft?.documentType || requestedDocumentType;
  const isTransit = documentType === 'stock_in_transit';

  const [suppliers, setSuppliers] = useState([]);
  const [supplierSearch, setSupplierSearch] = useState('');
  const [supplierMenuOpen, setSupplierMenuOpen] = useState(false);
  const [showQuickSupplier, setShowQuickSupplier] = useState(false);
  const [quickSupplier, setQuickSupplier] = useState({ name: '', phone: '', email: '', address: '' });
  const [supplierId, setSupplierId] = useState((isDraftForSameType ? savedDraft?.supplierId : '') || document?.supplier_id || '');
  const [partyCustomerId, setPartyCustomerId] = useState((isDraftForSameType ? savedDraft?.partyCustomerId : '') || document?.customer_id || '');

  const [paymentMethods, setPaymentMethods] = useState([]);
  const [paymentLines, setPaymentLines] = useState(isDraftForSameType && Array.isArray(savedDraft?.paymentLines) ? savedDraft.paymentLines : []);
  const [showPaymentPanel, setShowPaymentPanel] = useState(false);
  const [paymentAmountInput, setPaymentAmountInput] = useState('');
  const [pendingPurchaseCheque, setPendingPurchaseCheque] = useState(null);
  const [purchaseChequeDraft, setPurchaseChequeDraft] = useState({ cheque_number: '', cheque_date: todayInputDate(), cheque_bank_name: '' });

  const [productSearch, setProductSearch] = useState('');
  const [categories, setCategories] = useState([]);
  const [selectedCategoryId, setSelectedCategoryId] = useState('all');
  const { rows: categoryProducts, loading: searchLoading, error: searchError } = useCatalogSearch({
    query: productSearch, trackInventory: true,
    categoryIds: !productSearch.trim() ? categoryDescendantIds(categories, selectedCategoryId) : null,
    uncategorized: !productSearch.trim() && selectedCategoryId === 'uncategorized', limit: 1000
  });

  const [documentNo, setDocumentNo] = useState((isDraftForSameType ? savedDraft?.documentNo : '') || document?.document_no || '');
  const [externalNo, setExternalNo] = useState((isDraftForSameType ? savedDraft?.externalNo : '') || document?.external_document_no || '');
  const [documentDate, setDocumentDate] = useState((isDraftForSameType ? savedDraft?.documentDate : '') || businessDateInput(document?.document_date || document?.created_at || '') || todayInputDate());
  const [shippingMethod, setShippingMethod] = useState((isDraftForSameType ? savedDraft?.shippingMethod : '') || document?.shipping_method || (isTransit ? 'Air Cargo' : 'Local'));
  const [expectedArrivalDate, setExpectedArrivalDate] = useState((isDraftForSameType ? savedDraft?.expectedArrivalDate : '') || document?.expected_arrival_date || '');
  const [notes, setNotes] = useState((isDraftForSameType ? savedDraft?.notes : '') || document?.notes || '');
  const [transitGoodsTotal, setTransitGoodsTotal] = useState((isDraftForSameType ? savedDraft?.transitGoodsTotal : '') || document?.source_goods_cost_amount || document?.total_amount || '');
  const [lines, setLines] = useState(isDraftForSameType && Array.isArray(savedDraft?.lines) && savedDraft.lines.length ? savedDraft.lines : [emptyPurchaseLine()]);

  const [selectedLineProduct, setSelectedLineProduct] = useState(null);
  const [lineDraft, setLineDraft] = useState({ qty: 1, unit_cost: 0 });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const total = isTransit ? roundMoney(numberValue(transitGoodsTotal)) : roundMoney(lines.reduce((sum, line) => (
    sum + (line.product_id && numberValue(line.qty) > 0 ? roundMoney(numberValue(line.qty) * numberValue(line.unit_cost)) : 0)
  ), 0));
  const paidOut = paidMethodAmount(paymentLines);
  const paymentRoom = Math.max(remainingPurchasePayment(total, paymentLines), 0);
  const balance = total - paidOut;
  const partyDelta = -total + paidOut;
  const selectedParty = suppliers.find((row) => (partyCustomerId && row.customer_id === partyCustomerId) || (supplierId && row.supplier_id === supplierId));
  const previousOutstanding = selectedParty ? numberValue(selectedParty.due_balance) - numberValue(selectedParty.store_credit_balance) : 0;
  const suggestedPaidAmount = Math.min(paymentRoom, Math.max(roundMoney(total - Math.max(previousOutstanding, 0) - paidOut), 0));
  const finalOutstandingAfterSave = previousOutstanding + partyDelta;
  const filteredSupplierChoices = suppliers.filter((party) => {
    const text = `${party.name || ''} ${party.phone || ''} ${party.address || ''}`.toLowerCase();
    const clean = supplierSearch.trim().toLowerCase();
    return !clean || text.includes(clean);
  }).slice(0, 80);

  useEffect(() => {
    loadSuppliersAndPayments();
    loadCategoriesForDocument();
    if (isEditing) {
      onNumberReady?.(document?.document_no || 'Edit document');
      loadExistingDocumentItemsAndPayments();
    } else if (documentNo) {
      onNumberReady?.(documentNo);
    }
  }, []);

  useEffect(() => {
    if (!tabId) return;
    const draft = {
      editDocumentId: isEditing ? document?.id : null,
      documentType,
      supplierId,
      partyCustomerId,
      documentNo,
      externalNo,
      documentDate,
      shippingMethod,
      expectedArrivalDate,
      notes,
      transitGoodsTotal,
      lines,
      paymentLines
    };
    window.localStorage.setItem(documentDraftKey(tabId), JSON.stringify(draft));
  }, [isEditing, tabId, documentType, supplierId, partyCustomerId, documentNo, externalNo, documentDate, shippingMethod, expectedArrivalDate, notes, transitGoodsTotal, lines, paymentLines]);

  async function loadExistingDocumentItemsAndPayments() {
    if (!document?.id) return;
    const [itemRes, cashRes, chequeRes] = await Promise.all([
      supabase.from('document_items').select('*').eq('document_id', document.id).order('created_at', { ascending: true }),
      supabase.from('cashflow_entries').select('id, entry_type, account_name, payment_method_id, amount').eq('document_id', document.id).order('created_at', { ascending: true }),
      supabase.from('cheque_payments').select('*').eq('document_id', document.id).order('created_at', { ascending: true })
    ]);

    if (itemRes.error) setError(itemRes.error.message);
    else {
      const loadedLines = (itemRes.data || []).map((item) => ({
        id: item.id || createClientId(),
        product_id: item.product_id,
        item_code: item.item_code || '',
        description: item.description || '',
        qty: numberValue(item.qty, 1),
        unit_cost: numberValue(item.unit_cost),
        line_total: numberValue(item.line_total, numberValue(item.qty, 1) * numberValue(item.unit_cost))
      }));
      setLines(loadedLines.length ? loadedLines : [emptyPurchaseLine()]);
    }

    if (cashRes.error) setError(cashRes.error.message);
    else {
      const availableCheques = [...(chequeRes.data || [])];
      const existingLines = (cashRes.data || [])
        .filter((row) => Number(row.amount || 0) > 0)
        .map((row) => {
          const chequeIndex = availableCheques.findIndex((cheque) => cheque.payment_method_id === row.payment_method_id && Math.abs(numberValue(cheque.amount) - numberValue(row.amount)) < .005);
          const cheque = chequeIndex >= 0 ? availableCheques.splice(chequeIndex, 1)[0] : null;
          return ({
          id: row.id || createClientId(),
          paymentMethodId: row.payment_method_id,
          paymentMethodName: row.account_name || 'Payment',
          amount: numberValue(row.amount),
          isPaidMethod: row.entry_type !== 'non_cash',
          affectsCashflow: row.entry_type !== 'non_cash',
          chequeNumber: cheque?.cheque_number || '',
          chequeDate: cheque?.cheque_date || '',
          chequeBankName: cheque?.bank_name || ''
        });
        });
      if (existingLines.length) setPaymentLines(existingLines);
      else if (Number(document?.paid_amount || 0) > 0 && document?.payment_method_id) {
        setPaymentLines([{ id: createClientId(), paymentMethodId: document.payment_method_id, paymentMethodName: 'Payment', amount: Number(document.paid_amount || 0), isPaidMethod: true, affectsCashflow: true }]);
      }
    }
  }

  async function loadSuppliersAndPayments() {
    const [supplierRes, customerRes, paymentRes] = await Promise.all([
      supabase.from('suppliers').select('id, name, phone, address, party_profile_id').order('name', { ascending: true }).limit(1000),
      supabase.from('customers').select('id, name, phone, address, is_customer, is_supplier, due_balance, store_credit_balance').order('name', { ascending: true }).limit(1500),
      supabase.from('payment_methods').select('*').eq('is_active', true).order('name')
    ]);

    const customers = customerRes.data || [];
    const supplierRows = supplierRes.data || [];
    const byProfileId = new Map();
    const choices = [];

    for (const customer of customers) {
      const choice = {
        name: customer.name,
        phone: customer.phone,
        address: customer.address,
        source: 'profile',
        customer_id: customer.id,
        supplier_id: '',
        label: customer.name,
        due_balance: customer.due_balance || 0,
        store_credit_balance: customer.store_credit_balance || 0,
        is_supplier: customer.is_supplier,
        is_customer: customer.is_customer
      };
      byProfileId.set(customer.id, choice);
      choices.push(choice);
    }

    for (const supplier of supplierRows) {
      const current = byProfileId.get(supplier.party_profile_id);
      if (current) {
        current.source = 'merged';
        current.supplier_id = supplier.id;
        current.phone = current.phone || supplier.phone;
        current.address = current.address || supplier.address;
      } else {
        choices.push({ ...supplier, source: 'supplier', supplier_id: supplier.id, customer_id: '', label: supplier.name, due_balance: 0, store_credit_balance: 0 });
      }
    }

    const uniqueChoices = choices.sort((a, b) => (a.name || '').localeCompare(b.name || ''));
    if (supplierRes.error) setError(supplierRes.error.message);
    if (customerRes.error) setError(customerRes.error.message);
    setSuppliers(uniqueChoices);

    if (supplierId || partyCustomerId) {
      const selected = uniqueChoices.find((row) => row.supplier_id === supplierId || row.customer_id === partyCustomerId);
      if (selected) setSupplierSearch(selected.name || '');
    }

    if (paymentRes.error) setError(paymentRes.error.message);
    else setPaymentMethods(sortPaymentMethods(paymentRes.data || []));
  }

  async function ensureCustomerProfileFromParty(party) {
    if (party.customer_id) return party.customer_id;
    const { data, error: createError } = await supabase
      .from('customers')
      .insert({ name: party.name, phone: party.phone || null, address: party.address || null, is_customer: false, is_supplier: true })
      .select('id')
      .single();
    if (createError) throw createError;
    return data.id;
  }

  async function selectSupplierChoice(choice) {
    setError('');
    if (!choice) return;
    try {
      let customerId = choice.customer_id || '';
      let supplierRowId = choice.supplier_id || '';

      if (!customerId) {
        customerId = await ensureCustomerProfileFromParty(choice);
      }

      if (!supplierRowId) {
        const { data, error: createError } = await supabase
          .from('suppliers')
          .insert({ name: choice.name, phone: choice.phone || null, address: choice.address || null, party_profile_id: customerId })
          .select('id, name, phone, address')
          .single();
        if (createError) throw createError;
        supplierRowId = data.id;
      } else if (!choice.party_profile_id && !choice.customer_id) {
        const { error: linkError } = await supabase.from('suppliers').update({ party_profile_id: customerId }).eq('id', supplierRowId);
        if (linkError) throw linkError;
      }

      if (choice.customer_id && !choice.is_supplier) {
        const { error: roleError } = await supabase.from('customers').update({ is_supplier: true }).eq('id', customerId);
        if (roleError) throw roleError;
      }

      setSupplierId(supplierRowId);
      setPartyCustomerId(customerId);
      setSupplierSearch(choice.name || '');
      setSupplierMenuOpen(false);
    } catch (err) {
      setError(err.message || String(err));
    }
  }

  async function quickAddSupplier() {
    const cleanName = quickSupplier.name.trim();
    if (!cleanName) return;
    const { data: customer, error: customerError } = await supabase
      .from('customers')
      .insert({ name: cleanName, phone: quickSupplier.phone.trim() || null, email: quickSupplier.email.trim() || null, address: quickSupplier.address.trim() || null, is_customer: false, is_supplier: true })
      .select('id, name, phone, address')
      .single();
    if (customerError) {
      setError(customerError.message);
      return;
    }
    const { data, error: supplierError } = await supabase.from('suppliers').insert({ name: cleanName, phone: quickSupplier.phone.trim() || null, email: quickSupplier.email.trim() || null, address: quickSupplier.address.trim() || null, party_profile_id: customer.id }).select('id, name, phone, address').single();
    if (supplierError) setError(supplierError.message);
    else {
      const choice = { ...data, source: 'supplier', supplier_id: data.id, customer_id: customer.id, label: data.name };
      setSuppliers((current) => [...current, choice].sort((a, b) => (a.name || '').localeCompare(b.name || '')));
      setSupplierId(data.id);
      setPartyCustomerId(customer.id);
      setSupplierSearch(data.name || '');
      setSupplierMenuOpen(false);
      setShowQuickSupplier(false);
      setQuickSupplier({ name: '', phone: '', email: '', address: '' });
    }
  }

  async function loadCategoriesForDocument() {
    const { data, error: categoryError } = await supabase
      .from('categories')
      .select('id, name, parent_id, path')
      .order('path', { ascending: true });
    if (categoryError) setError(categoryError.message);
    else setCategories(data || []);
  }


  function startAddProductToLines(product) {
    setSelectedLineProduct(product);
    setLineDraft({ qty: 1, unit_cost: isTransit ? 0 : numberValue(product.avg_cost) });
  }

  function confirmAddProductToLines() {
    if (!selectedLineProduct) return;
    const qty = numberValue(lineDraft.qty);
    const unitCost = isTransit ? 0 : numberValue(lineDraft.unit_cost);
    const totalCost = qty * unitCost;
    if (qty <= 0) {
      setError('Quantity must be greater than zero.');
      return;
    }
    if (!isTransit && totalCost <= 0) {
      setError('Purchase cost must be greater than zero.');
      return;
    }
    const newLine = {
      id: createClientId(),
      product_id: selectedLineProduct.product_id,
      item_code: selectedLineProduct.item_code,
      description: selectedLineProduct.name,
      qty,
      unit_cost: unitCost,
      line_total: totalCost
    };
    const current = lines.length === 1 && !lines[0].product_id && !lines[0].description ? [] : lines;
    setLines([...current, newLine]);
    setSelectedLineProduct(null);
    setLineDraft({ qty: 1, unit_cost: 0 });
  }

  function updateLine(lineId, patch) {
    setLines((current) => current.map((line) => {
      if (line.id !== lineId) return line;
      const next = { ...line, ...patch };
      if (isTransit) {
        next.unit_cost = 0;
        next.line_total = 0;
      } else {
        next.line_total = numberValue(next.qty) * numberValue(next.unit_cost);
      }
      return next;
    }));
  }

  function removeLine(lineId) {
    const next = lines.filter((line) => line.id !== lineId);
    setLines(next.length ? next : [emptyPurchaseLine()]);
  }

  function addPaymentLine(method) {
    if (!method) return;
    if (method.is_paid_method === false && !supplierId && !partyCustomerId) {
      setError('Select a supplier/customer profile before putting this purchase on Credit.');
      setSupplierMenuOpen(true);
      return;
    }
    if (total <= 0) { setError('Enter the purchase total before adding payment.'); return; }
    if (paymentRoom <= 0) {
      setError('The full purchase amount is already allocated. Remove or reduce a payment or credit line first.');
      return;
    }
    const suggestedAmount = method.is_paid_method === false ? paymentRoom : suggestedPaidAmount;
    const requestedAmount = roundMoney(numberValue(paymentAmountInput || suggestedAmount));
    const amount = Math.min(requestedAmount, paymentRoom);
    if (amount <= 0) { setError('Enter an amount greater than zero for this payment.'); return; }
    setError(requestedAmount > paymentRoom ? 'Payment was limited to the remaining purchase amount.' : '');
    if (method.requires_cheque_details) {
      setPendingPurchaseCheque({ method, amount });
      setPurchaseChequeDraft({ cheque_number: '', cheque_date: todayInputDate(), cheque_bank_name: '' });
      return;
    }
    const line = {
      id: createClientId(),
      paymentMethodId: method.id,
      paymentMethodName: method.name,
      amount,
      isPaidMethod: method.is_paid_method !== false,
      affectsCashflow: method.affects_cashflow !== false
    };
    setPaymentLines((current) => [...current, line]);
    setPaymentAmountInput('');
  }

  function confirmPurchaseCheque(event) {
    event.preventDefault();
    if (!pendingPurchaseCheque || !purchaseChequeDraft.cheque_number.trim() || !purchaseChequeDraft.cheque_date) return;
    const { method, amount } = pendingPurchaseCheque;
    if (amount > paymentRoom) {
      setPendingPurchaseCheque(null);
      setError('The cheque exceeds the remaining purchase amount. Review the payment split.');
      return;
    }
    setPaymentLines((current) => [...current, {
      id: createClientId(), paymentMethodId: method.id, paymentMethodName: method.name, amount,
      isPaidMethod: true, affectsCashflow: true, chequeNumber: purchaseChequeDraft.cheque_number.trim(),
      chequeDate: purchaseChequeDraft.cheque_date, chequeBankName: purchaseChequeDraft.cheque_bank_name.trim()
    }]);
    setPaymentAmountInput('');
    setPendingPurchaseCheque(null);
  }

  function changePurchasePayment(lineId, value) {
    const limit = Math.max(remainingPurchasePayment(total, paymentLines, lineId), 0);
    const amount = Math.max(roundMoney(numberValue(value)), 0);
    setPaymentLines((current) => current.map((line) => line.id === lineId ? { ...line, amount: Math.min(amount, limit) } : line));
    setError(amount > limit ? 'A payment or credit line cannot exceed the remaining purchase amount.' : '');
  }

  async function saveDocument(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setMessage('');

    const validLines = lines.filter((line) => line.product_id && numberValue(line.qty) > 0);
    if (!validLines.length) {
      setError('Add at least one product with quantity greater than zero.');
      setBusy(false);
      return;
    }
    if (isTransit && total <= 0) {
      setError('Enter the total goods amount paid for this shipment. Unit costs will be assigned only when it arrives.');
      setBusy(false);
      return;
    }

    if (!supplierId && !partyCustomerId) {
      setSupplierMenuOpen(true);
      setError('Select a supplier/customer profile before saving any purchase or stock-in-transit document.');
      setBusy(false);
      return;
    }

    if (!paymentLines.length) {
      setShowPaymentPanel(true);
      setError('Select payment details before saving the document. Use Credit if nothing is paid now.');
      setBusy(false);
      return;
    }

    try {
      const validPaymentLines = paymentLines.map((line) => ({
        source_line_id: line.id,
        payment_method_id: line.paymentMethodId,
        payment_method_name: line.paymentMethodName,
        amount: roundMoney(numberValue(line.amount)),
        direction: 'out',
        cheque_number: line.chequeNumber || null,
        cheque_date: line.chequeDate || null,
        cheque_bank_name: line.chequeBankName || null
      })).filter((line) => line.payment_method_id && line.amount > 0);
      if (!validPaymentLines.length) throw new Error('Add at least one valid payment line.');
      if (remainingPurchasePayment(total, validPaymentLines) < 0) {
        setShowPaymentPanel(true);
        throw new Error('Payments and credit exceed the purchase total. Reduce the split before saving. Record payments for older bills from Customers & Suppliers.');
      }

      const header = {
        document_no: documentNo.trim(),
        external_document_no: externalNo.trim(),
        supplier_id: supplierId || '',
        customer_id: partyCustomerId || '',
        payment_method_id: validPaymentLines[0]?.payment_method_id || '',
        document_date: documentDate || todayInputDate(),
        shipping_method: shippingMethod || '',
        expected_arrival_date: expectedArrivalDate || '',
        notes: notes.trim() || '',
        document_type: documentType
      };
      const itemPayload = validLines.map((line) => ({
        product_id: line.product_id,
        item_code: line.item_code,
        description: line.description,
        qty: numberValue(line.qty),
        unit_cost: numberValue(line.unit_cost)
      }));

      if (isEditing) {
        const replaceArgs = {
          p_document_id: document.id,
          p_header: header,
          p_items: itemPayload,
          p_payments: validPaymentLines,
          ...(isTransit ? { p_goods_total: total } : {})
        };
        const { error: replaceError } = await supabase.rpc(isTransit ? 'replace_stock_in_transit_v82' : 'replace_purchase_like_document_v72', replaceArgs);
        if (replaceError) throw replaceError;
        setMessage(`${documentTypeLabel(documentType)} updated as ${documentNo}.`);
        onSaved();
        return;
      }

      const saveArgs = {
        p_header: header,
        p_items: itemPayload,
        p_payments: validPaymentLines,
        ...(isTransit ? { p_goods_total: total } : {})
      };
      const { data, error: saveError } = await supabase.rpc(isTransit ? 'save_stock_in_transit_v82' : 'save_purchase_like_document_v65', saveArgs);
      if (saveError) throw saveError;

      setMessage(`${documentTypeLabel(documentType)} saved as ${data?.document_no || documentNo}.`);
      if (tabId) window.localStorage.removeItem(documentDraftKey(tabId));
      onSaved();
    } catch (err) {
      const errorText = err.message || String(err);
      const migrationMissing = /schema cache|could not find the function/i.test(errorText);
      const migrationHint = isTransit && (/stock_in_transit_v82/i.test(errorText) || migrationMissing)
        ? ' Run migration 082_transit_arrival_and_component_credit.sql in Supabase.'
        : isEditing && (/replace_purchase_like_document_v72/i.test(errorText) || migrationMissing)
          ? ' Run migration 072_purchase_edit_final_stock_validation.sql in Supabase.'
        : /save_purchase_like_document_v65/i.test(errorText) || migrationMissing
          ? ' Run migration 065_purchase_cashflow_payment_rules.sql in Supabase.'
          : '';
      setError(`${errorText}${migrationHint}`);
    } finally {
      setBusy(false);
    }
  }

  const paidMethodChoices = paymentMethods.filter((method) => !method.name.toLowerCase().includes('store credit'));

  return (
    <div className="document-form-panel">
      <SavingOverlay active={busy} />
      <div className="section-title-row">
        <div>
          <h3>{isEditing ? `Edit ${documentNo}` : (isTransit ? 'New Stock in Transit' : 'New Purchase')}</h3>
          <p>{isEditing ? 'Edit items/payment. Saving will reverse the old stock and balance effect, then apply this document again.' : (isTransit ? 'Use this when items are ordered/paid but not arrived yet. Convert to Purchase when they arrive.' : 'Use this when items are received immediately.')}</p>
        </div>
        <button className="secondary-button" onClick={onClose}>Close</button>
      </div>

      {message && <div className="notice">{message}</div>}
      {error && <div className="error-box">{error}</div>}

      <form onSubmit={saveDocument}>
        <div className="purchase-form-grid">
          <label>Document number<input value={documentNo} placeholder="Assigned on save" onFocus={selectAllText} onChange={(e) => setDocumentNo(e.target.value)} /></label>
          <label>Supplier / Profile <span className="required-mark">*</span>
            <div className="supplier-combo-field">
              <div className="inline-field">
                <input value={supplierSearch} onFocus={() => setSupplierMenuOpen(true)} onChange={(e) => { setSupplierSearch(e.target.value); setSupplierId(''); setPartyCustomerId(''); setSupplierMenuOpen(true); }} placeholder="Type supplier/customer name or phone" />
                <button type="button" className="small-button" onClick={() => { setSupplierMenuOpen(false); setShowQuickSupplier(true); }}>New</button>
              </div>
              {supplierMenuOpen && (
                <div className="supplier-suggestion-menu">
                  {filteredSupplierChoices.map((choice) => (
                    <button type="button" key={`${choice.source}-${choice.supplier_id || choice.customer_id}`} onClick={() => selectSupplierChoice(choice)}>
                      <strong>{choice.name}</strong>
                      <span>{choice.phone || '-'}</span>
                      <small>{choice.source === 'merged' ? 'Customer/Supplier profile' : choice.source === 'supplier' ? 'Supplier' : 'Customer/Supplier profile'}</small>
                    </button>
                  ))}
                  {filteredSupplierChoices.length === 0 && <div className="empty-suggestion">No match. Use New to add.</div>}
                </div>
              )}
            </div>
          </label>
          <label>External invoice/order no<input value={externalNo} onFocus={selectAllText} onChange={(e) => setExternalNo(e.target.value)} placeholder="Supplier invoice or order number" /></label>
          <label>Date<input type="date" value={documentDate} onChange={(e) => setDocumentDate(e.target.value)} /></label>
          {isTransit && <label>Shipping method
            <select value={shippingMethod} onChange={(e) => setShippingMethod(e.target.value)}>
              <option>Air Cargo</option>
              <option>Sea Cargo</option>
              <option>Courier</option>
              <option>Hand Carry</option>
              <option>Local Delivery</option>
            </select>
          </label>}
          {isTransit && <label>Expected arrival<input type="date" value={expectedArrivalDate} onChange={(e) => setExpectedArrivalDate(e.target.value)} /></label>}
          {isTransit && <label>Total goods amount paid (LKR) <span className="required-mark">*</span><input type="number" min="0.01" step="0.01" value={transitGoodsTotal} onFocus={selectAllText} onChange={(e) => setTransitGoodsTotal(e.target.value)} placeholder="Complete supplier goods payment" required /></label>}
          <label>Notes<input value={notes} onFocus={selectAllText} onChange={(e) => setNotes(e.target.value)} placeholder="Optional notes" /></label>
        </div>

        <div className="document-edit-layout">
          <div className="document-product-tree-panel">
            <div className="inventory-search-bar compact-search">
              <input value={productSearch} onFocus={selectAllText} onClick={selectAllText} onChange={(e) => setProductSearch(e.target.value)} placeholder="Product code / name / barcode" />
              <button type="button" className="secondary-button" onClick={() => { setProductSearch(''); setSelectedCategoryId('all'); }}>Clear</button>
            </div>
            <DocumentProductTree
              categories={categories}
              products={categoryProducts}
              loading={searchLoading} error={searchError}
              selectedCategoryId={selectedCategoryId}
              setSelectedCategoryId={(id) => { setSelectedCategoryId(id); setProductSearch(''); }}
              onProductClick={startAddProductToLines}
              searchText={productSearch}
            />
          </div>

          <div className="document-lines-panel">
            <div className="document-lines-toolbar">
              <span className="count-label">Items: {lines.filter((line) => line.product_id).length}</span>
            </div>
            <div className="table-wrap purchase-items-wrap">
              <table>
                <thead>
                  {isTransit
                    ? <tr><th>Code</th><th>Name</th><th>Expected qty</th><th>Cost</th><th></th></tr>
                    : <tr><th>Code</th><th>Name</th><th>Qty</th><th>Unit cost</th><th>Total</th><th></th></tr>}
                </thead>
                <tbody>
                  {lines.map((line) => (
                    <tr key={line.id}>
                      <td>{line.item_code || '-'}</td>
                      <td>{line.description || '-'}</td>
                      <td><input className="mini-input" type="number" step="0.001" value={line.qty} onFocus={selectAllText} onChange={(e) => updateLine(line.id, { qty: e.target.value })} /></td>
                      {isTransit
                        ? <td><span className="muted-text">Assigned at arrival</span></td>
                        : <><td><input className="mini-input" type="number" step="0.01" value={line.unit_cost} onFocus={selectAllText} onChange={(e) => updateLine(line.id, { unit_cost: e.target.value })} /></td><td>{money(line.line_total)}</td></>}
                      <td><button type="button" className="small-button danger" onClick={() => removeLine(line.id)}>Remove</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        {selectedLineProduct && (
          <div className="modal-backdrop">
            <div className="modal-card item-entry-modal" onKeyDown={(event) => addDocumentItemOnEnter(event, confirmAddProductToLines)}>
              <div className="item-entry-heading"><div><span>{isTransit ? 'Add transit item' : 'Add purchase item'}</span><h3>{selectedLineProduct.name}</h3><p>{selectedLineProduct.item_code}</p></div><button type="button" className="secondary-button" onClick={() => setSelectedLineProduct(null)}>Close</button></div>
              <div className="item-entry-fields">
                <label>Quantity<input type="number" min="0.001" step="0.001" value={lineDraft.qty} onFocus={selectAllText} onChange={(e) => setLineDraft({ ...lineDraft, qty: e.target.value })} /></label>
                {!isTransit && <label>Purchase price / unit<input type="number" min="0.01" step="0.01" value={lineDraft.unit_cost} onFocus={selectAllText} onChange={(e) => setLineDraft({ ...lineDraft, unit_cost: e.target.value })} autoFocus /></label>}
              </div>
              <div className="item-entry-total"><span>{isTransit ? 'Cost' : 'Line total'}</span><strong>{isTransit ? 'Assigned when shipment arrives' : money(numberValue(lineDraft.qty) * numberValue(lineDraft.unit_cost))}</strong></div>
              <div className="modal-actions">
                <button type="button" className="secondary-button" onClick={() => setSelectedLineProduct(null)}>Cancel</button>
                <button type="button" className="primary-button" onClick={confirmAddProductToLines}>Add item</button>
              </div>
            </div>
          </div>
        )}

        <div className="purchase-summary-row purchase-summary-row-v18">
          <SummaryLine label={isTransit ? 'Goods paid / ordered' : 'Total'} value={money(total)} strong />
          <SummaryLine label="Paid now" value={money(paidOut)} />
          <SummaryLine label="Purchase balance" value={money(balance)} />
          <SummaryLine label="Previous outstanding" value={`${previousOutstanding < 0 ? '-' : ''}${money(Math.abs(previousOutstanding))}`} />
          <SummaryLine label="After save balance" value={`${finalOutstandingAfterSave < 0 ? '-' : ''}${money(Math.abs(finalOutstandingAfterSave))}`} />
          <button type="button" className="secondary-button full-button" onClick={() => setShowPaymentPanel(true)}>Payment / Split</button>
          <button className="primary-button" disabled={busy}>{busy ? 'Saving...' : isEditing ? 'Save Edited Document' : isTransit ? 'Save Stock in Transit' : 'Save Purchase'}</button>
        </div>

        {showPaymentPanel && (
          <div className="payment-screen-backdrop">
            <div className="modal-card wide-modal purchase-payment-screen">
              <div className="section-title-row">
                <div>
                  <h3>{isTransit ? 'Transit goods payment' : 'Purchase payment'}</h3>
                  <p>{isTransit ? 'Record the supplier goods amount paid now. Shipping and other landed costs are recorded separately when the shipment arrives.' : 'Use Cash/Bank/Card for money paid out. Use Credit when nothing is paid now or for the remaining unpaid balance.'}</p>
                </div>
                <button type="button" className="danger-button" onClick={() => setShowPaymentPanel(false)}>Close</button>
              </div>

              {error && <div className="error-box" role="alert">{error}</div>}

              <div className="payment-screen-summary cards-4">
                <StatCard label={isTransit ? 'Goods amount' : 'Purchase total'} value={money(total)} />
                <StatCard label="Paid now" value={money(paidOut)} />
                <StatCard label="Purchase balance" value={money(balance)} />
                <StatCard label="Previous outstanding" value={`${previousOutstanding < 0 ? '-' : ''}${money(Math.abs(previousOutstanding))}`} />
                <StatCard label="After save balance" value={`${finalOutstandingAfterSave < 0 ? '-' : ''}${money(Math.abs(finalOutstandingAfterSave))}`} />
              </div>

              <div className="purchase-payment-entry">
                <label>Amount for next payment
                  <input type="number" step="0.01" value={paymentAmountInput} onFocus={selectAllText} onChange={(e) => setPaymentAmountInput(e.target.value)} placeholder={String(paymentRoom)} autoFocus />
                </label>
                <div><strong>{paymentAmountInput ? money(paymentAmountInput) : `${money(paymentRoom)} left to allocate`}</strong><small>Leave the amount empty to use the suggested amount for that method.</small></div>
              </div>

              <div className="payment-method-large-grid purchase-method-grid">
                {paidMethodChoices.map((method) => (
                  <button type="button" key={method.id} disabled={method.is_paid_method === false && !supplierId && !partyCustomerId} className={method.is_paid_method === false ? 'payment-method-tile credit' : 'payment-method-tile'} onClick={() => addPaymentLine(method)}>
                    {method.name}
                    <small>{method.is_paid_method === false ? 'Keep as unpaid balance' : method.affects_cashflow === false ? 'Paid without cashflow/register' : 'Add this payment amount'}</small>
                  </button>
                ))}
              </div>

              <div className="table-wrap compact-table payment-lines-table">
                <table>
                  <thead><tr><th>Method</th><th>Amount</th><th>Effect</th><th></th></tr></thead>
                  <tbody>
                    {paymentLines.map((line) => (
                      <tr key={line.id}>
                        <td>{line.paymentMethodName}{line.chequeNumber && <small className="payment-line-detail">Cheque {line.chequeNumber} · {line.chequeDate}</small>}</td>
                        <td><input type="number" step="0.01" value={line.amount} onFocus={selectAllText} onChange={(e) => changePurchasePayment(line.id, e.target.value)} /></td>
                        <td>{line.isPaidMethod === false ? 'Outstanding only' : line.affectsCashflow === false ? 'Paid · no cashflow' : 'Cashflow out'}</td>
                        <td><button type="button" className="link-button" onClick={() => { setPaymentLines((rows) => rows.filter((row) => row.id !== line.id)); setError(''); }}>Remove</button></td>
                      </tr>
                    ))}
                    {paymentLines.length === 0 && <tr><td colSpan="4" className="empty-cell">Enter an amount above, then select a payment method.</td></tr>}
                  </tbody>
                </table>
              </div>

              <div className="payment-popup-footer payment-screen-footer">
                <button type="button" className="secondary-button" onClick={() => { setPaymentLines([]); setError(''); }}>Clear payments</button>
                <button type="button" className="primary-button" onClick={() => setShowPaymentPanel(false)}>Done</button>
              </div>
            </div>
          </div>
        )}

        {showQuickSupplier && (
          <div className="modal-backdrop">
            <div className="modal-card compact-modal quick-supplier-modal">
              <div className="section-title-row"><div><h3>New Supplier</h3><p>Add useful contact details now; the same profile can be edited later.</p></div><button type="button" className="secondary-button" onClick={() => setShowQuickSupplier(false)}>Close</button></div>
              <div className="quick-supplier-grid">
                <label>Name<input autoFocus value={quickSupplier.name} onChange={(event) => setQuickSupplier({ ...quickSupplier, name: event.target.value })} required /></label>
                <label>Phone<input inputMode="tel" value={quickSupplier.phone} onChange={(event) => setQuickSupplier({ ...quickSupplier, phone: event.target.value })} /></label>
                <label>Email<input type="email" value={quickSupplier.email} onChange={(event) => setQuickSupplier({ ...quickSupplier, email: event.target.value })} /></label>
                <label className="wide-field">Address<textarea value={quickSupplier.address} onChange={(event) => setQuickSupplier({ ...quickSupplier, address: event.target.value })} /></label>
              </div>
              <div className="modal-actions"><button type="button" className="secondary-button" onClick={() => setShowQuickSupplier(false)}>Cancel</button><button type="button" className="primary-button" disabled={!quickSupplier.name.trim()} onClick={quickAddSupplier}>Add Supplier</button></div>
            </div>
          </div>
        )}
        {pendingPurchaseCheque && <div className="modal-backdrop cheque-payment-backdrop">
          <div className="modal-card compact-modal cheque-payment-modal">
            <div className="section-title-row"><div><h3>Cheque details</h3><p>{money(pendingPurchaseCheque.amount)} will be recorded as a bank payment.</p></div><button type="button" className="secondary-button" onClick={() => setPendingPurchaseCheque(null)}>Close</button></div>
            <label>Cheque number<input value={purchaseChequeDraft.cheque_number} onChange={(event) => setPurchaseChequeDraft({ ...purchaseChequeDraft, cheque_number: event.target.value })} autoFocus required /></label>
            <label>Cheque date<input type="date" value={purchaseChequeDraft.cheque_date} onChange={(event) => setPurchaseChequeDraft({ ...purchaseChequeDraft, cheque_date: event.target.value })} required /></label>
            <label>Bank name (optional)<input value={purchaseChequeDraft.cheque_bank_name} onChange={(event) => setPurchaseChequeDraft({ ...purchaseChequeDraft, cheque_bank_name: event.target.value })} /></label>
            <div className="modal-actions"><button type="button" className="secondary-button" onClick={() => setPendingPurchaseCheque(null)}>Cancel</button><button type="button" className="primary-button" disabled={!purchaseChequeDraft.cheque_number.trim() || !purchaseChequeDraft.cheque_date} onClick={confirmPurchaseCheque}>Add Cheque Payment</button></div>
          </div>
        </div>}
      </form>
    </div>
  );
}


function TransitArrivalModal({ document, onClose, onSaved }) {
  const [lines, setLines] = useState([]);
  const [paymentMethods, setPaymentMethods] = useState([]);
  const [paymentMethodId, setPaymentMethodId] = useState('');
  const [arrivalDate, setArrivalDate] = useState(todayInputDate());
  const [notes, setNotes] = useState('');
  const [cheque, setCheque] = useState({ cheque_number: '', cheque_date: todayInputDate(), cheque_bank_name: '' });
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const goodsCost = numberValue(document?.total_amount);
  const finalLandedTotal = roundMoney(lines.reduce((sum, line) => sum + numberValue(line.qty) * numberValue(line.final_unit_cost), 0));
  const shippingCost = roundMoney(finalLandedTotal - goodsCost);
  const selectedMethod = paymentMethods.find((method) => method.id === paymentMethodId);

  useEffect(() => {
    let active = true;
    async function loadArrival() {
      setLoading(true);
      const [itemRes, paymentRes] = await Promise.all([
        supabase.from('document_items').select('id, product_id, item_code, description, qty, unit_cost, line_total').eq('document_id', document.id).order('created_at'),
        supabase.from('payment_methods').select('*').eq('is_active', true).eq('is_paid_method', true).order('name')
      ]);
      if (!active) return;
      const loadError = itemRes.error || paymentRes.error;
      if (loadError) setError(loadError.message);
      else {
        setLines((itemRes.data || []).map((item) => ({
          source_item_id: item.id,
          product_id: item.product_id,
          item_code: item.item_code || '',
          description: item.description || item.item_code || 'Product',
          qty: numberValue(item.qty),
          original_unit_cost: numberValue(item.unit_cost),
          final_unit_cost: numberValue(item.unit_cost)
        })));
        const methods = sortPaymentMethods(paymentRes.data || []);
        setPaymentMethods(methods);
        setPaymentMethodId(methods.find((method) => method.affects_cashflow !== false)?.id || methods[0]?.id || '');
      }
      setLoading(false);
    }
    loadArrival();
    return () => { active = false; };
  }, [document.id]);

  function updateArrivalLine(sourceItemId, value) {
    setLines((current) => current.map((line) => line.source_item_id === sourceItemId ? { ...line, final_unit_cost: value } : line));
  }

  async function receiveTransit(event) {
    event.preventDefault();
    setError('');
    if (!lines.length || lines.some((line) => numberValue(line.final_unit_cost) <= 0)) {
      setError('Enter the final landed unit cost for every product.');
      return;
    }
    if (shippingCost < -0.005) {
      setError(`The final landed total cannot be below the ${money(goodsCost)} already recorded for the goods.`);
      return;
    }
    if (shippingCost > 0.005 && !selectedMethod) {
      setError('Select the payment account used for the shipping and other arrival charges.');
      return;
    }
    if (shippingCost > 0.005 && selectedMethod?.requires_cheque_details && (!cheque.cheque_number.trim() || !cheque.cheque_date)) {
      setError('Enter the cheque number and date for the arrival-cost payment.');
      return;
    }
    setBusy(true);
    const payment = shippingCost > 0.005 ? {
      source_line_id: createClientId(),
      payment_method_id: selectedMethod.id,
      payment_method_name: selectedMethod.name,
      amount: shippingCost,
      direction: 'out',
      cheque_number: selectedMethod.requires_cheque_details ? cheque.cheque_number.trim() : null,
      cheque_date: selectedMethod.requires_cheque_details ? cheque.cheque_date : null,
      cheque_bank_name: selectedMethod.requires_cheque_details ? cheque.cheque_bank_name.trim() || null : null
    } : {};
    const { data, error: receiveError } = await supabase.rpc('receive_stock_in_transit_v82', {
      p_transit_doc_id: document.id,
      p_arrival_items: lines.map((line) => ({ source_item_id: line.source_item_id, final_unit_cost: numberValue(line.final_unit_cost) })),
      p_payment: payment,
      p_arrival_date: arrivalDate,
      p_notes: notes.trim() || null
    });
    setBusy(false);
    if (receiveError) {
      const migrationMissing = /receive_stock_in_transit_v82|schema cache|could not find the function/i.test(receiveError.message || '');
      setError(`${receiveError.message}${migrationMissing ? '. Run migration 082_transit_arrival_and_component_credit.sql in Supabase, then refresh.' : ''}`);
      return;
    }
    onSaved?.(data);
  }

  return <div className="modal-backdrop transit-arrival-backdrop" onMouseDown={(event) => event.target === event.currentTarget && !busy && onClose?.()}>
      <SavingOverlay active={busy} />
    <form className="modal-card wide-modal transit-arrival-modal" onSubmit={receiveTransit}>
      <div className="section-title-row">
        <div><span className="eyebrow">Stock arrival</span><h3>Receive {document.document_no}</h3><p>Enter the final landed cost per unit after freight and all other charges. Only the increase over the goods cost already recorded will be posted as an arrival/shipping payment.</p></div>
        <button type="button" className="secondary-button" disabled={busy} onClick={onClose}>Close</button>
      </div>
      {error && <div className="error-box">{error}</div>}
      <div className="transit-arrival-summary">
        <div><small>Goods cost already recorded</small><strong>{money(goodsCost)}</strong></div>
        <div className={shippingCost < -0.005 ? 'invalid' : 'shipping'}><small>Shipping / extra cost now</small><strong>{money(Math.max(shippingCost, 0))}</strong></div>
        <div className="final"><small>Final landed total</small><strong>{money(finalLandedTotal)}</strong></div>
      </div>
      {loading ? <div className="muted-box">Loading transit items...</div> : <div className="table-wrap transit-arrival-lines">
        <table><thead><tr><th>Code</th><th>Product</th><th>Qty</th><th>Goods / unit</th><th>Final landed / unit</th><th>Final total</th></tr></thead><tbody>
          {lines.map((line) => <tr key={line.source_item_id}><td><strong>{line.item_code}</strong></td><td>{line.description}</td><td>{line.qty}</td><td>{numberValue(line.original_unit_cost) > 0 ? money(line.original_unit_cost) : <span className="muted-text">Not assigned</span>}</td><td><input className="table-number-input" type="number" min="0.01" step="0.01" value={line.final_unit_cost} onFocus={selectAllText} onChange={(event) => updateArrivalLine(line.source_item_id, event.target.value)} /></td><td>{money(numberValue(line.qty) * numberValue(line.final_unit_cost))}</td></tr>)}
        </tbody></table>
      </div>}
      <div className="transit-arrival-fields">
        <label>Arrival date<input type="date" value={arrivalDate} onChange={(event) => setArrivalDate(event.target.value)} required /></label>
        {shippingCost > 0.005 && <label>Shipping payment account<select value={paymentMethodId} onChange={(event) => setPaymentMethodId(event.target.value)} required>{paymentMethods.map((method) => <option key={method.id} value={method.id}>{method.name}{method.affects_cashflow === false ? ' · excluded from Cash In/Out totals' : ''}</option>)}</select></label>}
        <label className="wide-field">Arrival notes<input value={notes} onChange={(event) => setNotes(event.target.value)} placeholder="Optional shipping, clearing, or receiving note" /></label>
        {shippingCost > 0.005 && selectedMethod?.requires_cheque_details && <>
          <label>Cheque number<input value={cheque.cheque_number} onChange={(event) => setCheque({ ...cheque, cheque_number: event.target.value })} required /></label>
          <label>Cheque date<input type="date" value={cheque.cheque_date} onChange={(event) => setCheque({ ...cheque, cheque_date: event.target.value })} required /></label>
          <label>Bank / branch<input value={cheque.cheque_bank_name} onChange={(event) => setCheque({ ...cheque, cheque_bank_name: event.target.value })} /></label>
        </>}
      </div>
      <div className="modal-actions"><button type="button" className="secondary-button" disabled={busy} onClick={onClose}>Cancel</button><button className="primary-button" disabled={loading || busy || shippingCost < -0.005}>{busy ? 'Receiving stock...' : 'Mark Arrived & Create Purchase'}</button></div>
    </form>
  </div>;
}


function JobDocumentForm({ document = null, tabId = '', onClose, onSaved, onNumberReady }) {
  const isEditing = Boolean(document?.id);
  const savedDraft = tabId && !isEditing ? safeReadJson(documentDraftKey(tabId), null) : null;
  const [customers, setCustomers] = useState([]);
  const [customerId, setCustomerId] = useState(savedDraft?.customerId || document?.customer_id || '');
  const [customerSearch, setCustomerSearch] = useState(savedDraft?.customerSearch || document?.customers?.name || document?.party_name || '');
  const [customerMenuOpen, setCustomerMenuOpen] = useState(false);
  const [showQuickCustomer, setShowQuickCustomer] = useState(false);
  const [jobNo, setJobNo] = useState(savedDraft?.jobNo || document?.job_no || '');
  const [documentDate, setDocumentDate] = useState(savedDraft?.documentDate || businessDateInput(document?.document_date || '') || todayInputDate());
  const [deviceType, setDeviceType] = useState(savedDraft?.deviceType || document?.device_type || 'Laptop');
  const [deviceSpecs, setDeviceSpecs] = useState(savedDraft?.deviceSpecs || document?.device_specs || '');
  const [problem, setProblem] = useState(savedDraft?.problem || document?.job_problem || '');
  const [accessories, setAccessories] = useState(savedDraft?.accessories || document?.job_accessories || '');
  const [estimatedDays, setEstimatedDays] = useState(savedDraft?.estimatedDays ?? document?.estimated_days ?? 3);
  const [jobStatus, setJobStatus] = useState(savedDraft?.jobStatus || document?.job_status || document?.status || 'received');
  const [notes, setNotes] = useState(savedDraft?.notes || document?.notes || '');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    loadCustomersForJob();
    if (jobNo) onNumberReady?.(jobNo);
  }, []);

  useEffect(() => {
    if (!tabId) return;
    window.localStorage.setItem(documentDraftKey(tabId), JSON.stringify({
      documentType: 'job', jobNo, documentDate, customerId, customerSearch, deviceType,
      deviceSpecs, problem, accessories, estimatedDays, jobStatus, notes
    }));
  }, [tabId, jobNo, documentDate, customerId, customerSearch, deviceType, deviceSpecs, problem, accessories, estimatedDays, jobStatus, notes]);

  async function loadCustomersForJob() {
    const { data, error: customerError } = await supabase
      .from('customers')
      .select('id, name, phone, address, due_balance, store_credit_balance')
      .order('name', { ascending: true })
      .limit(1000);
    if (customerError) setError(customerError.message);
    else setCustomers(data || []);
  }

  const filteredCustomers = customers.filter((customer) => {
    const clean = customerSearch.trim().toLowerCase();
    const text = `${customer.name || ''} ${customer.phone || ''} ${customer.address || ''}`.toLowerCase();
    return !clean || text.includes(clean);
  }).slice(0, 50);

  function selectCustomer(customer) {
    setCustomerId(customer.id);
    setCustomerSearch(customer.name || '');
    setCustomerMenuOpen(false);
  }

  function quickAddCustomer() { setShowQuickCustomer(true); }

  async function saveJob(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setMessage('');
    if (!customerId) {
      setError('Select a customer before saving the job.');
      setBusy(false);
      return;
    }
    try {
      let data;
      let saveError;
      if (isEditing) {
        const now = businessNow().toISOString();
        const result = await supabase.from('documents').update({
          customer_id: customerId,
          document_date: documentDate,
          device_type: deviceType.trim() || null,
          device_specs: deviceSpecs.trim() || null,
          job_problem: problem.trim() || null,
          job_accessories: accessories.trim() || null,
          estimated_days: Number(estimatedDays || 0),
          job_status: jobStatus,
          status: jobStatus,
          job_ready_at: ['ready', 'completed'].includes(jobStatus) ? document.job_ready_at || now : document.job_ready_at,
          job_completed_at: jobStatus === 'completed' ? document.job_completed_at || now : null,
          notes: notes.trim() || null,
          updated_at: now
        }).eq('id', document.id).select('id, document_no, job_no').single();
        data = result.data;
        saveError = result.error;
      } else {
        const result = await supabase.rpc('save_job_document_v73', {
          p_customer_id: customerId,
          p_document_date: documentDate,
          p_device_type: deviceType,
          p_device_specs: deviceSpecs,
          p_problem: problem,
          p_accessories: accessories,
          p_estimated_days: Number(estimatedDays || 0),
          p_job_status: jobStatus,
          p_notes: notes
        });
        data = result.data;
        saveError = result.error;
      }
      if (saveError) throw saveError;
      setMessage(`Job ${isEditing ? 'updated' : 'saved'}: ${data?.job_no || jobNo}`);
      if (tabId) window.localStorage.removeItem(documentDraftKey(tabId));
      onSaved();
    } catch (err) {
      const errorText = err.message || String(err);
      const migrationMissing = /save_job_document_v73|schema cache|could not find the function/i.test(errorText);
      setError(`${errorText}${migrationMissing ? '. Run migration 073_random_five_character_job_codes.sql in Supabase.' : ''}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="document-form-panel job-form-panel">
      <SavingOverlay active={busy} />
      <div className="section-title-row">
        <div>
          <h3>{isEditing ? `Edit Job ${jobNo}` : 'New Job Intake'}</h3>
          <p>{isEditing ? 'Update the device, customer, problem, accessories, or expected completion details.' : 'Use this when you take a customer device for repair/checking and need a job number for pickup/follow-up.'}</p>
        </div>
        <button className="secondary-button" onClick={onClose}>Close</button>
      </div>
      {message && <div className="notice">{message}</div>}
      {error && <div className="error-box">{error}</div>}
      <form onSubmit={saveJob} className="trade-in-form-grid job-form-grid">
        <label>Job code<input value={jobNo} placeholder="5-character code assigned on save" readOnly /></label>
        <label>Date<input type="date" value={documentDate} onChange={(e) => setDocumentDate(e.target.value)} /></label>
        <label>Customer
          <div className="supplier-combo-field" tabIndex={-1} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setCustomerMenuOpen(false); }} onKeyDown={(e) => { if (e.key === 'Escape') setCustomerMenuOpen(false); }}>
            <div className="inline-field">
              <input value={customerSearch} onFocus={() => setCustomerMenuOpen(true)} onChange={(e) => { setCustomerSearch(e.target.value); setCustomerId(''); setCustomerMenuOpen(true); }} placeholder="Type customer name or phone" />
              <button type="button" className="small-button" onClick={quickAddCustomer}>New</button>
            </div>
            {customerMenuOpen && (
              <div className="supplier-suggestion-menu">
                {filteredCustomers.map((customer) => (
                  <button type="button" key={customer.id} onClick={() => selectCustomer(customer)}>
                    <strong>{customer.name}</strong>
                    <span>{customer.phone || '-'}</span>
                    <small>{customer.address || ''}</small>
                  </button>
                ))}
                {filteredCustomers.length === 0 && <div className="empty-suggestion">No match. Use New to add.</div>}
              </div>
            )}
          </div>
        </label>
        <label>Device type<input value={deviceType} onFocus={selectAllText} onChange={(e) => setDeviceType(e.target.value)} placeholder="Laptop, PC, printer..." /></label>
        <label className="wide-field">Specs / identification<textarea value={deviceSpecs} onFocus={selectAllText} onChange={(e) => setDeviceSpecs(e.target.value)} placeholder="Example: Dell 5480, i5 7th gen, 8GB, 256GB SSD, serial/service tag" required /></label>
        <label className="wide-field">Problem / requested work<textarea value={problem} onFocus={selectAllText} onChange={(e) => setProblem(e.target.value)} placeholder="Example: no display, keyboard issue, Windows install" required /></label>
        <label className="wide-field">Accessories received<textarea value={accessories} onFocus={selectAllText} onChange={(e) => setAccessories(e.target.value)} placeholder="Charger, bag, RAM cover, battery, none..." /></label>
        <label>Estimated days<input type="number" value={estimatedDays} onFocus={selectAllText} onChange={(e) => setEstimatedDays(e.target.value)} /></label>
        <label>Status
          <select value={jobStatus} onChange={(e) => setJobStatus(e.target.value)}>
            <option value="received">Received</option>
            <option value="checking">Checking</option>
            <option value="waiting_parts">Waiting parts</option>
            <option value="ready">Ready</option>
            <option value="completed">Completed</option>
            <option value="cancelled">Cancelled</option>
          </select>
        </label>
        <label className="wide-field">Notes<textarea value={notes} onFocus={selectAllText} onChange={(e) => setNotes(e.target.value)} placeholder="Customer instructions, password note, agreed estimate, etc." /></label>
        <button className="primary-button" disabled={busy}>{busy ? 'Saving...' : isEditing ? 'Save Job Changes' : 'Save Job'}</button>
      </form>
      {showQuickCustomer && <QuickCustomerModal initialName={customerSearch} onClose={() => setShowQuickCustomer(false)} onCreated={(customer) => { setCustomers((current) => [...current, customer].sort((a, b) => a.name.localeCompare(b.name))); selectCustomer(customer); setShowQuickCustomer(false); }} />}
    </div>
  );
}

const JOB_STATUS_OPTIONS = [
  { value: 'received', label: 'Received' },
  { value: 'checking', label: 'Checking' },
  { value: 'waiting_parts', label: 'Waiting for parts' },
  { value: 'ready', label: 'Ready for collection' },
  { value: 'completed', label: 'Completed / handed over' },
  { value: 'cancelled', label: 'Cancelled' }
];

function jobStatusLabel(status) {
  return JOB_STATUS_OPTIONS.find((item) => item.value === status)?.label || status || 'Received';
}

function nextJobAction(job) {
  const status = job?.job_status || job?.status || 'received';
  if (status === 'received') return { status: 'checking', label: 'Start Checking' };
  if (status === 'checking' || status === 'waiting_parts') return { status: 'ready', label: 'Mark Ready' };
  if (status === 'ready') return { status: 'completed', label: 'Complete & Hand Over' };
  return null;
}

function JobsPage() {
  const [jobs, setJobs] = useState([]);
  const [selectedId, setSelectedId] = useState('');
  const [filter, setFilter] = useState('active');
  const [search, setSearch] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [editingJob, setEditingJob] = useState(null);
  const [showThermalLabel, setShowThermalLabel] = useState(false);
  const [statementBusy, setStatementBusy] = useState(false);
  const [companySettings, setCompanySettings] = useState(DEFAULT_COMPANY_SETTINGS);
  const [statusDraft, setStatusDraft] = useState('received');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  useEffect(() => { loadJobs(); fetchCompanySettings().then(setCompanySettings).catch(() => {}); }, []);
  useRealtimeRefresh(['documents', 'customers'], () => loadJobs(selectedId));

  async function loadJobs(preferredId = '') {
    setLoading(true);
    setError('');
    const { data, error: loadError } = await supabase
      .from('documents')
      .select('id, document_no, job_no, document_type, status, job_status, customer_id, document_date, device_type, device_specs, job_problem, job_accessories, estimated_days, notes, created_at, updated_at, job_ready_at, job_completed_at, customers:customers!documents_customer_id_fkey(id, name, phone, address)')
      .eq('document_type', 'job')
      .order('document_date', { ascending: false })
      .limit(1500);
    if (loadError) {
      const needsWorkflowMigration = /job_ready_at|job_completed_at|job_status/i.test(loadError.message || '');
      setError(`${loadError.message}${needsWorkflowMigration ? '. Run migration 032_jobs_workflow.sql if it has not been applied.' : ''}`);
      setLoading(false);
      return;
    }
    const rows = data || [];
    setJobs(rows);
    const wanted = preferredId || selectedId;
    const nextId = rows.some((row) => row.id === wanted) ? wanted : rows[0]?.id || '';
    setSelectedId(nextId);
    const nextSelected = rows.find((row) => row.id === nextId);
    if (nextSelected) setStatusDraft(nextSelected.job_status || nextSelected.status || 'received');
    setLoading(false);
  }

  const filteredJobs = jobs.filter((job) => {
    const status = job.job_status || job.status || 'received';
    if (filter === 'active' && ['completed', 'cancelled'].includes(status)) return false;
    if (filter !== 'all' && filter !== 'active' && status !== filter) return false;
    const clean = search.trim().toLowerCase();
    if (!clean) return true;
    return `${job.job_no || ''} ${job.document_no || ''} ${job.customers?.name || ''} ${job.customers?.phone || ''} ${job.device_type || ''} ${job.device_specs || ''} ${job.job_problem || ''}`.toLowerCase().includes(clean);
  });
  const selected = jobs.find((job) => job.id === selectedId) || null;
  const nextAction = nextJobAction(selected);
  const activeCount = jobs.filter((job) => !['completed', 'cancelled'].includes(job.job_status || job.status)).length;
  const readyCount = jobs.filter((job) => (job.job_status || job.status) === 'ready').length;
  const waitingCount = jobs.filter((job) => (job.job_status || job.status) === 'waiting_parts').length;

  function selectJob(job) {
    setSelectedId(job.id);
    setStatusDraft(job.job_status || job.status || 'received');
    setMessage('');
    setError('');
  }

  async function updateJobStatus(status) {
    if (!selected || !status) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const { error: updateError } = await supabase.rpc('update_job_status_v32', {
        p_document_id: selected.id,
        p_job_status: status
      });
      if (updateError) throw updateError;
      setMessage(`${selected.job_no} marked as ${jobStatusLabel(status)}.`);
      setStatusDraft(status);
      await loadJobs(selected.id);
    } catch (updateError) {
      setError(`${updateError.message || String(updateError)}. Run migration 032_jobs_workflow.sql if it has not been applied.`);
    } finally {
      setBusy(false);
    }
  }

  function closeJobForm() {
    setShowForm(false);
    setEditingJob(null);
  }

  async function printJobDocument(autoPrint = true) {
    if (!selected) return;
    const popup = window.open('', '_blank', 'width=1100,height=760');
    if (!popup) { setError('Allow pop-ups for this site to print the job document.'); return; }
    try {
      await printAccountingDocument({ ...selected, party: selected.customers || null }, [], [], companySettings, { popup, autoPrint });
    } catch (printError) {
      popup.close();
      setError(printError.message || String(printError));
    }
  }

  async function saveJobDocumentPdf() {
    if (!selected) return;
    try {
      await downloadAccountingDocumentPdf({ ...selected, party: selected.customers || null }, [], [], companySettings);
      setMessage(`Job document downloaded: ${selected.job_no || selected.document_no}.pdf`);
    } catch (pdfError) { setError(pdfError.message || String(pdfError)); }
  }

  return (
    <section className="page-section jobs-page">
      <div className="page-actions jobs-page-heading">
        <div><h3>Jobs &amp; Repairs</h3><p>Receive devices, follow repair progress, and see what is waiting or ready for collection.</p></div>
        <button className="primary-button" onClick={() => { setEditingJob(null); setShowForm(true); }}>+ New Job</button>
      </div>
      {message && <div className="notice success">{message}</div>}
      {error && <div className="error-box">{error}</div>}

      <div className="jobs-summary-grid">
        <StatCard label="Active jobs" value={activeCount} />
        <StatCard label="Waiting for parts" value={waitingCount} />
        <StatCard label="Ready for collection" value={readyCount} />
        <StatCard label="Completed" value={jobs.filter((job) => (job.job_status || job.status) === 'completed').length} />
      </div>

      <div className="jobs-toolbar">
        <div className="jobs-filter-tabs">
          {[['active', 'Active'], ['received', 'Received'], ['checking', 'Checking'], ['waiting_parts', 'Waiting Parts'], ['ready', 'Ready'], ['completed', 'Completed'], ['all', 'All']].map(([value, label]) => <button key={value} className={filter === value ? 'active' : ''} onClick={() => setFilter(value)}>{label}</button>)}
        </div>
        <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search job no, customer, phone, device, problem…" />
      </div>

      <div className="jobs-workspace">
        <div className="panel-card jobs-list-card">
          <div className="jobs-list-heading"><strong>{filteredJobs.length} jobs</strong><button className="secondary-button" disabled={loading} onClick={() => loadJobs()}>{loading ? 'Loading…' : 'Refresh'}</button></div>
          <div className="table-wrap jobs-table-wrap">
            <table>
              <thead><tr><th>Job</th><th>Customer</th><th>Device</th><th>Received</th><th>Status</th></tr></thead>
              <tbody>
                {filteredJobs.map((job) => <tr key={job.id} className={selected?.id === job.id ? 'selected-row' : ''} onClick={() => selectJob(job)}>
                  <td><strong>{job.job_no || job.document_no}</strong><small>{job.document_no}</small></td>
                  <td><strong>{job.customers?.name || 'No customer'}</strong><small>{job.customers?.phone || ''}</small></td>
                  <td><strong>{job.device_type || 'Device'}</strong><small>{job.device_specs || '-'}</small></td>
                  <td>{fmtDate(job.document_date)}</td>
                  <td><span className={`job-status-badge ${job.job_status || job.status}`}>{jobStatusLabel(job.job_status || job.status)}</span></td>
                </tr>)}
                {!loading && filteredJobs.length === 0 && <EmptyRow colSpan={5} text="No jobs match this view." />}
              </tbody>
            </table>
          </div>
        </div>

        <div className="panel-card job-detail-card">
          {selected ? <>
            <div className="job-detail-heading"><div><span>Job number</span><h2>{selected.job_no || selected.document_no}</h2><p>{selected.customers?.name || 'No customer'} · {selected.customers?.phone || 'No phone'}</p></div><span className={`job-status-badge large ${selected.job_status || selected.status}`}>{jobStatusLabel(selected.job_status || selected.status)}</span></div>
            <div className="job-detail-grid">
              <div><span>Device</span><strong>{selected.device_type || '-'}</strong><p>{selected.device_specs || 'No identification recorded.'}</p></div>
              <div><span>Problem / requested work</span><p>{selected.job_problem || 'No problem description.'}</p></div>
              <div><span>Accessories received</span><p>{selected.job_accessories || 'None recorded.'}</p></div>
              <div><span>Timing</span><p>Received {fmtDate(selected.document_date)} · Estimate {numberValue(selected.estimated_days)} days{selected.job_completed_at ? ` · Completed ${fmtDate(selected.job_completed_at)}` : ''}</p></div>
              {selected.notes && <div><span>Notes</span><p>{selected.notes}</p></div>}
            </div>
            {nextAction && <button className="primary-button job-next-button" disabled={busy} onClick={() => updateJobStatus(nextAction.status)}>{busy ? 'Updating…' : nextAction.label}</button>}
            <div className="job-status-control"><label>Change status<select value={statusDraft} onChange={(e) => setStatusDraft(e.target.value)}>{JOB_STATUS_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label><button className="secondary-button" disabled={busy || statusDraft === (selected.job_status || selected.status)} onClick={() => updateJobStatus(statusDraft)}>Update Status</button></div>
            <div className="job-detail-actions"><button className="primary-button" onClick={() => printJobDocument(true)}>Print Job Receipt</button><button className="secondary-button" onClick={saveJobDocumentPdf}>Save PDF</button><button className="secondary-button" onClick={() => setShowThermalLabel(true)}>Print Device Tag</button><button className="secondary-button" onClick={() => { setEditingJob(selected); setShowForm(true); }}>Edit Job Details</button>{!['completed', 'cancelled'].includes(selected.job_status || selected.status) && <button className="danger-button" disabled={busy} onClick={() => updateJobStatus('cancelled')}>Cancel Job</button>}</div>
          </> : <div className="muted-box">Select a job to view its details.</div>}
        </div>
      </div>

      {showForm && <div className="modal-backdrop jobs-form-backdrop"><div className="modal-card jobs-form-modal"><JobDocumentForm document={editingJob} onClose={closeJobForm} onSaved={async () => { const id = editingJob?.id || ''; closeJobForm(); await loadJobs(id); setMessage(editingJob ? 'Job details updated.' : 'New job saved.'); }} /></div></div>}
      {showThermalLabel && selected && <ThermalLabelModal code={selected.job_no || selected.document_no} kindLabel="Job / device tag" onClose={() => setShowThermalLabel(false)} />}
    </section>
  );
}


function quotationLineTotal(line) {
  const gross = numberValue(line.qty) * numberValue(line.unit_price);
  const discount = line.discount_type === 'percent' ? gross * numberValue(line.discount_value) / 100 : numberValue(line.discount_value);
  return Math.max(gross - discount, 0);
}

function emptyQuotationLine() {
  return {
    id: createClientId(),
    product_id: '',
    item_code: '',
    description: '',
    qty: 1,
    unit_price: 0,
    unit_cost: 0,
    discount_type: 'amount',
    discount_value: 0,
    line_total: 0
  };
}

function QuotationDocumentForm({ document = null, documentType = 'quotation', tabId = '', onClose, onSaved, onNumberReady }) {
  const isReservation = documentType === 'reservation';
  const isEditing = Boolean(document?.id);
  const rawSavedDraft = tabId ? safeReadJson(documentDraftKey(tabId), null) : null;
  const savedDraft = rawSavedDraft?.documentType === documentType && (!isEditing || rawSavedDraft.editDocumentId === document.id) ? rawSavedDraft : null;
  const [itemsReady, setItemsReady] = useState(!isEditing || Array.isArray(savedDraft?.lines));

  const [documentNo, setDocumentNo] = useState(savedDraft?.documentNo ?? document?.document_no ?? '');
  const [externalNo, setExternalNo] = useState(savedDraft?.externalNo ?? document?.external_document_no ?? '');
  const [documentDate, setDocumentDate] = useState(savedDraft?.documentDate ?? (businessDateInput(document?.document_date || document?.created_at || '') || todayInputDate()));
  const [customerId, setCustomerId] = useState(savedDraft?.customerId ?? document?.customer_id ?? '');
  const [customerSearch, setCustomerSearch] = useState(savedDraft?.customerSearch ?? document?.party_name ?? '');
  const [customerMenuOpen, setCustomerMenuOpen] = useState(false);
  const [showQuickCustomer, setShowQuickCustomer] = useState(false);
  const [customers, setCustomers] = useState([]);
  const [notes, setNotes] = useState(savedDraft?.notes ?? document?.notes ?? '');
  const [paymentMethods, setPaymentMethods] = useState([]);
  const [advanceAmount, setAdvanceAmount] = useState(savedDraft?.advanceAmount ?? '');
  const [advancePaymentMethodId, setAdvancePaymentMethodId] = useState(savedDraft?.advancePaymentMethodId ?? '');
  const [advanceCheque, setAdvanceCheque] = useState(savedDraft?.advanceCheque ?? { cheque_number: '', cheque_date: todayInputDate(), cheque_bank_name: '' });

  const [productSearch, setProductSearch] = useState('');
  const [categories, setCategories] = useState([]);
  const [selectedCategoryId, setSelectedCategoryId] = useState('all');
  const { rows: categoryProducts, loading: searchLoading, error: searchError } = useCatalogSearch({
    query: productSearch,
    categoryIds: !productSearch.trim() ? categoryDescendantIds(categories, selectedCategoryId) : null,
    uncategorized: !productSearch.trim() && selectedCategoryId === 'uncategorized', limit: 1000
  });
  const [selectedLineProduct, setSelectedLineProduct] = useState(null);
  const [lineDraft, setLineDraft] = useState({ qty: 1, unit_price: 0, unit_cost: 0, discount_type: 'amount', discount_value: 0 });
  const [lines, setLines] = useState(Array.isArray(savedDraft?.lines) ? savedDraft.lines : [emptyQuotationLine()]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  useEffect(() => {
    loadCustomersForQuotation();
    loadCategoriesForQuotation();
    if (isReservation) loadReservationPaymentMethods();
    if (!itemsReady) loadExistingQuotationItems();
    if (documentNo) onNumberReady?.(documentNo);
  }, []);

  useEffect(() => {
    if (!tabId || !itemsReady) return;
    window.localStorage.setItem(documentDraftKey(tabId), JSON.stringify({
      documentType,
      editDocumentId: document?.id || '',
      documentNo,
      externalNo,
      documentDate,
      customerId,
      customerSearch,
      notes,
      lines,
      advanceAmount,
      advancePaymentMethodId,
      advanceCheque
    }));
  }, [tabId, itemsReady, document?.id, documentType, documentNo, externalNo, documentDate, customerId, customerSearch, notes, lines, advanceAmount, advancePaymentMethodId, advanceCheque]);

  const total = lines.reduce((sum, line) => sum + quotationLineTotal(line), 0);

  async function loadCustomersForQuotation() {
    const { data, error: customerError } = await supabase.from('customers').select('id, name, phone, address').order('name').limit(1500);
    if (customerError) setError(customerError.message);
    else setCustomers(data || []);
  }

  async function loadReservationPaymentMethods() {
    const { data, error: methodError } = await supabase
      .from('payment_methods')
      .select('*')
      .eq('is_active', true)
      .eq('is_paid_method', true)
      .order('name');
    if (methodError) {
      setError(methodError.message);
      return;
    }
    const ordered = sortPaymentMethods(data || []);
    setPaymentMethods(ordered);
    setAdvancePaymentMethodId((current) => current || ordered?.[0]?.id || '');
  }

  async function loadCategoriesForQuotation() {
    const { data, error: categoryError } = await supabase
      .from('categories')
      .select('id, name, parent_id, path')
      .order('path', { ascending: true });
    if (categoryError) setError(categoryError.message);
    else setCategories(data || []);
  }


  async function loadExistingQuotationItems() {
    const { data, error: itemError } = await supabase
      .from('document_items')
      .select('*')
      .eq('document_id', document.id)
      .order('created_at', { ascending: true });
    if (itemError) {
      setError(itemError.message);
      return;
    }
    const mapped = (data || []).map((item) => ({
      id: item.id || createClientId(),
      product_id: item.product_id || '',
      item_code: item.item_code || '',
      description: item.description || '',
      qty: numberValue(item.qty, 1),
      unit_price: numberValue(item.unit_price),
      unit_cost: numberValue(item.unit_cost),
      discount_type: lineDiscountMode(item.discount_type),
      discount_value: numberValue(item.discount_value),
      line_total: numberValue(item.line_total)
    }));
    setLines(mapped.length ? mapped : [emptyQuotationLine()]);
    setItemsReady(true);
  }

  const filteredCustomers = customers.filter((customer) => {
    const clean = customerSearch.trim().toLowerCase();
    const text = `${customer.name || ''} ${customer.phone || ''} ${customer.address || ''}`.toLowerCase();
    return !clean || text.includes(clean);
  }).slice(0, 80);

  function selectCustomer(customer) {
    setCustomerId(customer.id);
    setCustomerSearch(customer.name || '');
    setCustomerMenuOpen(false);
  }

  function quickAddCustomer() { setShowQuickCustomer(true); }

  function startAddProductToQuote(product) {
    setSelectedLineProduct(product);
    setLineDraft({
      qty: 1,
      unit_price: numberValue(product.selling_price),
      unit_cost: numberValue(product.avg_cost),
      discount_type: 'amount',
      discount_value: 0
    });
  }

  function confirmAddProductToQuote() {
    if (!selectedLineProduct) return;
    const qty = numberValue(lineDraft.qty);
    const unitPrice = numberValue(lineDraft.unit_price);
    if (qty <= 0) {
      setError('Quantity must be greater than zero.');
      return;
    }
    if (isReservation && selectedLineProduct.track_inventory !== false && qty > numberValue(selectedLineProduct.available_qty)) {
      setError(`Only ${numberValue(selectedLineProduct.available_qty)} units are currently available to reserve.`);
      return;
    }
    const newLine = {
      id: createClientId(),
      product_id: selectedLineProduct.product_id,
      item_code: selectedLineProduct.item_code,
      description: selectedLineProduct.name,
      qty,
      unit_price: unitPrice,
      unit_cost: numberValue(lineDraft.unit_cost),
      discount_type: lineDraft.discount_type || 'amount',
      discount_value: numberValue(lineDraft.discount_value),
      line_total: quotationLineTotal({ ...lineDraft, qty, unit_price: unitPrice })
    };
    const current = lines.length === 1 && !lines[0].product_id && !lines[0].description ? [] : lines;
    setLines([...current, newLine]);
    setSelectedLineProduct(null);
    setLineDraft({ qty: 1, unit_price: 0, unit_cost: 0, discount_type: 'amount', discount_value: 0 });
  }

  function updateLine(lineId, patch) {
    setLines((current) => current.map((line) => {
      if (line.id !== lineId) return line;
      const next = { ...line, ...patch };
      next.line_total = quotationLineTotal(next);
      return next;
    }));
  }

  function removeLine(lineId) {
    const next = lines.filter((line) => line.id !== lineId);
    setLines(next.length ? next : [emptyQuotationLine()]);
  }

  async function saveQuotation(event) {
    event.preventDefault();
    if (!itemsReady) return;
    setBusy(true);
    setError('');
    setMessage('');
    const validLines = lines.filter((line) => line.product_id && numberValue(line.qty) > 0);
    if (!validLines.length) {
      setError(`Add at least one product to the ${isReservation ? 'reservation' : 'quotation'}.`);
      setBusy(false);
      return;
    }
    if (isReservation && !customerId) {
      setError('Select a named customer for the reservation.');
      setBusy(false);
      return;
    }
    if (isReservation && numberValue(advanceAmount) > total + 0.005) {
      setError('The advance cannot exceed the reservation total.');
      setBusy(false);
      return;
    }
    if (isReservation && numberValue(advanceAmount) > 0 && !advancePaymentMethodId) {
      setError('Select the advance payment method.');
      setBusy(false);
      return;
    }
    try {
      const header = {
        document_no: documentNo.trim(),
        external_document_no: externalNo.trim() || null,
        document_type: documentType,
        status: isReservation ? 'reserved' : document?.status === 'converted' ? 'converted' : 'draft',
        customer_id: customerId || null,
        supplier_id: null,
        payment_method_id: null,
        total_amount: total,
        paid_amount: isReservation ? numberValue(advanceAmount) : 0,
        balance_amount: total - (isReservation ? numberValue(advanceAmount) : 0),
        currency: 'LKR',
        document_date: documentDate || todayInputDate(),
        notes: notes.trim() || ''
      };
      const itemPayload = validLines.map((line) => ({
        product_id: line.product_id,
        item_code: line.item_code,
        description: line.description,
        qty: numberValue(line.qty),
        unit_price: numberValue(line.unit_price),
        unit_cost: numberValue(line.unit_cost),
        ...saleLineDiscountPayload(line.discount_type, numberValue(line.discount_value)),
        line_total: quotationLineTotal(line)
      }));

      let docId = document?.id || '';
      if (isEditing) {
        const { error: updateError } = await supabase.from('documents').update(header).eq('id', document.id);
        if (updateError) throw updateError;
        const { error: deleteItemError } = await supabase.from('document_items').delete().eq('document_id', document.id);
        if (deleteItemError) throw deleteItemError;
        docId = document.id;
        const { error: itemError } = await supabase.from('document_items').insert(itemPayload.map((item) => ({ ...item, document_id: docId })));
        if (itemError) throw itemError;
      } else {
        const selectedAdvanceMethod = paymentMethods.find((method) => method.id === advancePaymentMethodId);
        const reservationPayments = isReservation && numberValue(advanceAmount) > 0 ? [{
          source_line_id: createClientId(),
          payment_method_id: advancePaymentMethodId,
          payment_method_name: selectedAdvanceMethod?.name || 'Advance',
          amount: numberValue(advanceAmount),
          direction: 'in',
          cheque_number: selectedAdvanceMethod?.requires_cheque_details ? advanceCheque.cheque_number : null,
          cheque_date: selectedAdvanceMethod?.requires_cheque_details ? advanceCheque.cheque_date : null,
          cheque_bank_name: selectedAdvanceMethod?.requires_cheque_details ? advanceCheque.cheque_bank_name : null
        }] : [];
        const { data: docData, error: insertError } = await supabase.rpc(isReservation ? 'save_reservation_v74' : 'save_quotation_v24', isReservation ? {
          p_header: header,
          p_items: itemPayload,
          p_payments: reservationPayments
        } : {
          p_header: header,
          p_items: itemPayload
        });
        if (insertError) throw insertError;
        docId = docData?.id || '';
        setDocumentNo(docData?.document_no || '');
      }

      setMessage(`${isReservation ? 'Reservation' : 'Quotation'} saved: ${isEditing ? documentNo : 'new number assigned'}.`);
      if (tabId) window.localStorage.removeItem(documentDraftKey(tabId));
      onSaved();
    } catch (err) {
      setError(err.message || String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="document-form-panel quotation-form-panel">
      <SavingOverlay active={busy} />
      <div className="section-title-row">
        <div>
          <h3>{isEditing ? `Edit ${documentNo}` : isReservation ? 'New Reservation Order' : 'New Quotation'}</h3>
          <p>{isReservation ? 'Reserves sellable stock for a named customer. An optional advance is recorded now and becomes customer credit for the final sale.' : 'Saved quotations can be opened in POS for each sale. Select Use Quote in POS from Documents.'}</p>
        </div>
        <button className="secondary-button" onClick={onClose}>Close</button>
      </div>
      {message && <div className="notice">{message}</div>}
      {error && <div className="error-box">{error}</div>}
      <form onSubmit={saveQuotation}>
        <div className="purchase-form-grid">
          <label>{isReservation ? 'Reservation' : 'Quotation'} number<input value={documentNo} placeholder="Assigned on save" onFocus={selectAllText} onChange={(e) => setDocumentNo(e.target.value)} /></label>
          <label>Customer / profile
            <div className="supplier-combo-field" tabIndex={-1} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setCustomerMenuOpen(false); }} onKeyDown={(e) => { if (e.key === 'Escape') setCustomerMenuOpen(false); }}>
              <div className="inline-field">
                <input value={customerSearch} onFocus={() => setCustomerMenuOpen(true)} onChange={(e) => { setCustomerSearch(e.target.value); setCustomerId(''); setCustomerMenuOpen(true); }} placeholder="Walk-in or type customer name" />
                <button type="button" className="small-button" onClick={quickAddCustomer}>New</button>
              </div>
              {customerMenuOpen && (
                <div className="supplier-suggestion-menu">
                  {!isReservation && <button type="button" onClick={() => { setCustomerId(''); setCustomerSearch(''); setCustomerMenuOpen(false); }}>
                    <strong>Walk-in customer</strong><span>-</span><small>No saved balance</small>
                  </button>}
                  {filteredCustomers.map((customer) => (
                    <button type="button" key={customer.id} onClick={() => selectCustomer(customer)}>
                      <strong>{customer.name}</strong>
                      <span>{customer.phone || '-'}</span>
                      <small>{customer.address || 'Customer profile'}</small>
                    </button>
                  ))}
                  {filteredCustomers.length === 0 && <div className="empty-suggestion">No match. Use New to add.</div>}
                </div>
              )}
            </div>
          </label>
          <label>Reference no<input value={externalNo} onFocus={selectAllText} onChange={(e) => setExternalNo(e.target.value)} placeholder="Optional" /></label>
          <label>Date<input type="date" value={documentDate} onChange={(e) => setDocumentDate(e.target.value)} /></label>
          <label className="wide-field">Notes<input value={notes} onFocus={selectAllText} onChange={(e) => setNotes(e.target.value)} placeholder={isReservation ? 'Collection date, promised terms, or internal note' : 'Quotation notes or validity'} /></label>
        </div>

        <div className="document-edit-layout">
          <div className="document-product-tree-panel">
            <div className="inventory-search-bar compact-search">
              <input value={productSearch} onFocus={selectAllText} onClick={selectAllText} onChange={(e) => setProductSearch(e.target.value)} placeholder="Product code / name / barcode" />
              <button type="button" className="secondary-button" onClick={() => { setProductSearch(''); setSelectedCategoryId('all'); }}>Clear</button>
            </div>
            <DocumentProductTree
              categories={categories}
              products={categoryProducts}
              loading={searchLoading} error={searchError}
              selectedCategoryId={selectedCategoryId}
              setSelectedCategoryId={(id) => { setSelectedCategoryId(id); setProductSearch(''); }}
              onProductClick={startAddProductToQuote}
              searchText={productSearch}
            />
          </div>

          <div className="document-lines-panel">
            <div className="document-lines-toolbar">
              <span className="count-label">{isReservation ? 'Reserved' : 'Quotation'} items: {lines.filter((line) => line.product_id).length}</span>
              <strong>Total: {money(total)}</strong>
            </div>
            <div className="table-wrap purchase-items-wrap">
              <table>
                <thead>
                  <tr><th>Code</th><th>Name</th><th>Qty</th><th>Price</th><th>Disc.</th><th>Type</th><th>Total</th><th></th></tr>
                </thead>
                <tbody>
                  {lines.map((line) => (
                    <tr key={line.id}>
                      <td>{line.item_code || '-'}</td>
                      <td>{line.description || '-'}</td>
                      <td><input className="mini-input" type="number" step="0.001" value={line.qty} onFocus={selectAllText} onChange={(e) => updateLine(line.id, { qty: e.target.value })} /></td>
                      <td><input className="mini-input" type="number" step="0.01" value={line.unit_price} onFocus={selectAllText} onChange={(e) => updateLine(line.id, { unit_price: e.target.value })} /></td>
                      <td><input className="mini-input" type="number" step="0.01" value={line.discount_value} onFocus={selectAllText} onChange={(e) => updateLine(line.id, { discount_value: e.target.value })} /></td>
                      <td><select value={lineDiscountMode(line.discount_type)} onChange={(e) => updateLine(line.id, { discount_type: e.target.value })}><option value="amount">Amount</option><option value="percent">%</option></select></td>
                      <td>{money(quotationLineTotal(line))}</td>
                      <td><button type="button" className="small-button danger" onClick={() => removeLine(line.id)}>Remove</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        {selectedLineProduct && (
          <div className="modal-backdrop">
            <div className="modal-card item-entry-modal" onKeyDown={(event) => addDocumentItemOnEnter(event, confirmAddProductToQuote)}>
              <div className="item-entry-heading"><div><span>Add {isReservation ? 'reservation' : 'quotation'} item</span><h3>{selectedLineProduct.name}</h3><p>{selectedLineProduct.item_code}{isReservation ? ` · Available ${numberValue(selectedLineProduct.available_qty)}` : ''}</p></div><button type="button" className="secondary-button" onClick={() => setSelectedLineProduct(null)}>Close</button></div>
              <div className="item-entry-fields">
                <label>Selling price<input type="number" min="0" step="0.01" value={lineDraft.unit_price} onFocus={selectAllText} onChange={(e) => setLineDraft({ ...lineDraft, unit_price: e.target.value })} autoFocus /></label>
                <label>Quantity<input type="number" min="0.001" step="0.001" value={lineDraft.qty} onFocus={selectAllText} onChange={(e) => setLineDraft({ ...lineDraft, qty: e.target.value })} /></label>
              </div>
              <div className="item-entry-total"><span>Line total</span><strong>{money(numberValue(lineDraft.qty) * numberValue(lineDraft.unit_price))}</strong></div>
              <div className="modal-actions">
                <button type="button" className="secondary-button" onClick={() => setSelectedLineProduct(null)}>Cancel</button>
                <button type="button" className="primary-button" onClick={confirmAddProductToQuote}>Add item</button>
              </div>
            </div>
          </div>
        )}

        {isReservation && <div className="panel-card reservation-advance-panel">
          <div><strong>Advance payment</strong><small>Optional. The money is recorded now and held as customer credit until the reservation becomes a sale or is refunded.</small></div>
          <label>Amount<input type="number" min="0" max={total} step="0.01" value={advanceAmount} onFocus={selectAllText} onChange={(event) => setAdvanceAmount(event.target.value)} /></label>
          <label>Payment method<select value={advancePaymentMethodId} disabled={numberValue(advanceAmount) <= 0} onChange={(event) => setAdvancePaymentMethodId(event.target.value)}><option value="">Select method</option>{paymentMethods.map((method) => <option key={method.id} value={method.id}>{method.name}{method.affects_cashflow === false ? ' · excluded from cashflow' : ''}</option>)}</select></label>
          {paymentMethods.find((method) => method.id === advancePaymentMethodId)?.requires_cheque_details && numberValue(advanceAmount) > 0 && <div className="reservation-cheque-fields"><label>Cheque number<input value={advanceCheque.cheque_number} onChange={(event) => setAdvanceCheque({ ...advanceCheque, cheque_number: event.target.value })} required /></label><label>Cheque date<input type="date" value={advanceCheque.cheque_date} onChange={(event) => setAdvanceCheque({ ...advanceCheque, cheque_date: event.target.value })} required /></label><label>Bank<input value={advanceCheque.cheque_bank_name} onChange={(event) => setAdvanceCheque({ ...advanceCheque, cheque_bank_name: event.target.value })} /></label></div>}
        </div>}
        <div className="document-total-row">
          <span>{isReservation ? 'Reservation total' : 'Quotation total'}</span>
          <strong>{money(total)}</strong>
        </div>
        <div className="form-footer-actions">
          <button type="button" className="secondary-button" onClick={onClose}>Close</button>
          <button className="primary-button" disabled={busy || !itemsReady}>{busy ? 'Saving...' : isEditing ? `Save ${isReservation ? 'Reservation' : 'Quotation'} Changes` : `Save ${isReservation ? 'Reservation' : 'Quotation'}`}</button>
        </div>
      </form>
      {showQuickCustomer && <QuickCustomerModal initialName={customerSearch} onClose={() => setShowQuickCustomer(false)} onCreated={(customer) => { setCustomers((current) => [...current, customer].sort((a, b) => a.name.localeCompare(b.name))); selectCustomer(customer); setShowQuickCustomer(false); }} />}
    </div>
  );
}

function TradeInIntakeForm({ tabId = '', onClose, onSaved, onNumberReady }) {
  const savedDraft = tabId ? safeReadJson(documentDraftKey(tabId), null) : null;
  const [documentNo, setDocumentNo] = useState(savedDraft?.documentNo || '');
  const [documentDate, setDocumentDate] = useState(savedDraft?.documentDate || todayInputDate());
  const [customerId, setCustomerId] = useState(savedDraft?.customerId || '');
  const [customerSearch, setCustomerSearch] = useState(savedDraft?.customerSearch || '');
  const [customerMenuOpen, setCustomerMenuOpen] = useState(false);
  const [showQuickCustomer, setShowQuickCustomer] = useState(false);
  const [customers, setCustomers] = useState([]);
  const [description, setDescription] = useState(savedDraft?.description || '');
  const [estimatedValue, setEstimatedValue] = useState(savedDraft?.estimatedValue || 0);
  const [externalNo, setExternalNo] = useState(savedDraft?.externalNo || '');
  const [notes, setNotes] = useState(savedDraft?.notes || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  useEffect(() => {
    loadCustomersForTradeIn();
    if (documentNo) onNumberReady?.(documentNo);
  }, []);

  useEffect(() => {
    if (!tabId) return;
    window.localStorage.setItem(documentDraftKey(tabId), JSON.stringify({ documentType: 'trade_in', documentNo, documentDate, customerId, customerSearch, description, estimatedValue, externalNo, notes }));
  }, [tabId, documentNo, documentDate, customerId, customerSearch, description, estimatedValue, externalNo, notes]);

  async function loadCustomersForTradeIn() {
    const { data, error: customerError } = await supabase.from('customers').select('id, name, phone, address, due_balance, store_credit_balance').order('name').limit(1500);
    if (customerError) setError(customerError.message);
    else setCustomers(data || []);
  }

  const filteredCustomers = customers.filter((customer) => {
    const clean = customerSearch.trim().toLowerCase();
    const text = `${customer.name || ''} ${customer.phone || ''} ${customer.address || ''}`.toLowerCase();
    return !clean || text.includes(clean);
  }).slice(0, 80);

  function selectCustomer(customer) {
    setCustomerId(customer.id);
    setCustomerSearch(customer.name || '');
    setCustomerMenuOpen(false);
  }

  function quickAddCustomer() { setShowQuickCustomer(true); }

  async function saveTradeIn(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setMessage('');
    if (!customerId) {
      setError('Select customer/profile first. The estimated value has to be stored under his outstanding balance.');
      setBusy(false);
      return;
    }
    if (numberValue(estimatedValue) <= 0) {
      setError('Estimated value must be greater than zero.');
      setBusy(false);
      return;
    }
    try {
      const { data, error: saveError } = await supabase.rpc('save_trade_in_intake_v18', {
        p_customer_id: customerId,
        p_document_no: documentNo,
        p_external_no: externalNo,
        p_document_date: documentDate,
        p_description: description || 'Trade-In intake',
        p_estimated_value: numberValue(estimatedValue),
        p_notes: notes
      });
      if (saveError) throw saveError;
      setMessage(`Trade-In saved: ${data?.document_no || documentNo}`);
      if (tabId) window.localStorage.removeItem(documentDraftKey(tabId));
      onSaved();
    } catch (err) {
      setError(err.message || String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="document-form-panel trade-in-form-panel">
      <SavingOverlay active={busy} />
      <div className="section-title-row">
        <div>
          <h3>New Trade-In</h3>
          <p>Use this when the customer gives an item now, you give a rough value, but you will split/record actual parts later. No stock is added now.</p>
        </div>
        <button className="secondary-button" onClick={onClose}>Close</button>
      </div>
      {message && <div className="notice">{message}</div>}
      {error && <div className="error-box">{error}</div>}
      <form onSubmit={saveTradeIn} className="trade-in-form-grid">
        <label>Document number<input value={documentNo} placeholder="Assigned on save" onFocus={selectAllText} onChange={(e) => setDocumentNo(e.target.value)} /></label>
        <label>Date<input type="date" value={documentDate} onChange={(e) => setDocumentDate(e.target.value)} /></label>
        <label>Customer / profile
          <div className="supplier-combo-field" tabIndex={-1} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setCustomerMenuOpen(false); }} onKeyDown={(e) => { if (e.key === 'Escape') setCustomerMenuOpen(false); }}>
            <div className="inline-field">
              <input value={customerSearch} onFocus={() => setCustomerMenuOpen(true)} onChange={(e) => { setCustomerSearch(e.target.value); setCustomerId(''); setCustomerMenuOpen(true); }} placeholder="Type customer name or phone" />
              <button type="button" className="small-button" onClick={quickAddCustomer}>New</button>
            </div>
            {customerMenuOpen && (
              <div className="supplier-suggestion-menu">
                {filteredCustomers.map((customer) => (
                  <button type="button" key={customer.id} onClick={() => selectCustomer(customer)}>
                    <strong>{customer.name}</strong>
                    <span>{customer.phone || '-'}</span>
                    <small>Outstanding: {money(numberValue(customer.due_balance) - numberValue(customer.store_credit_balance))}</small>
                  </button>
                ))}
                {filteredCustomers.length === 0 && <div className="empty-suggestion">No match. Use New to add.</div>}
              </div>
            )}
          </div>
        </label>
        <label>External/reference no<input value={externalNo} onFocus={selectAllText} onChange={(e) => setExternalNo(e.target.value)} placeholder="Optional" /></label>
        <label className="wide-field">Item description<textarea value={description} onFocus={selectAllText} onChange={(e) => setDescription(e.target.value)} placeholder="Example: Used desktop PC, i5 6th gen, no VGA, rough value only" required /></label>
        <label>Estimated value<input type="number" step="0.01" value={estimatedValue} onFocus={selectAllText} onChange={(e) => setEstimatedValue(e.target.value)} required /></label>
        <label className="wide-field">Notes<textarea value={notes} onFocus={selectAllText} onChange={(e) => setNotes(e.target.value)} placeholder="Later you can create product/purchase lines from this PC when parts are decided." /></label>
        <div className="trade-in-explain-box wide-field">
          <strong>Effect when saved:</strong>
          <span>No stock is added. No cashflow happens. The customer outstanding balance becomes more negative by {money(estimatedValue)}, meaning the shop owes this value to the customer.</span>
        </div>
        <button className="primary-button" disabled={busy}>{busy ? 'Saving...' : 'Save Trade-In'}</button>
      </form>
      {showQuickCustomer && <QuickCustomerModal initialName={customerSearch} alsoSupplier onClose={() => setShowQuickCustomer(false)} onCreated={(customer) => { setCustomers((current) => [...current, customer].sort((a, b) => a.name.localeCompare(b.name))); selectCustomer(customer); setShowQuickCustomer(false); }} />}
    </div>
  );
}

function codStatusLabel(status) {
  return ({
    awaiting_packing: 'Awaiting packing',
    packed: 'Packed',
    dispatched: 'Dispatched',
    delivered: 'Delivered',
    awaiting_settlement: 'Delivered / Awaiting payment',
    converted: 'Paid / Converted to sale',
    returned: 'Returned',
    cancelled: 'Cancelled'
  })[status] || status || '-';
}

function emptyCodLine() {
  return {
    id: createClientId(),
    product_id: '',
    item_code: '',
    description: '',
    qty: 1,
    unit_price: 0,
    unit_cost: 0,
    discount_type: 'none',
    discount_value: 0,
    line_total: 0
  };
}

function codLineTotal(line) {
  const gross = numberValue(line.qty) * numberValue(line.unit_price);
  const discount = line.discount_type === 'percent'
    ? gross * (numberValue(line.discount_value) / 100)
    : line.discount_type === 'amount' ? numberValue(line.discount_value) : 0;
  return Math.max(gross - discount, 0);
}

function escapePrintHtml(value) {
  const map = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' };
  return String(value ?? '').replace(/[&<>"']/g, (character) => map[character]);
}

async function imageUrlToDataUrl(url) {
  if (!url) return '';
  const response = await fetch(url);
  if (!response.ok) throw new Error('Could not load the company logo for PDF.');
  const blob = await response.blob();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Could not read the company logo for PDF.'));
    reader.readAsDataURL(blob);
  });
}

function safePdfFilename(value) {
  return String(value || 'document').replace(/[^a-z0-9_.-]+/gi, '-').replace(/^-+|-+$/g, '') || 'document';
}

function cashflowReportRangeLabel(filters = {}) {
  const range = cashflowDateRange(filters.datePreset, filters.dateFrom, filters.dateTo);
  const inclusiveEnd = range.end ? new Date(range.end.getTime() - 1) : null;
  if (range.start && inclusiveEnd) return `${fmtDate(range.start)} - ${fmtDate(inclusiveEnd)}`;
  if (range.start) return `From ${fmtDate(range.start)}`;
  if (inclusiveEnd) return `Up to ${fmtDate(inclusiveEnd)}`;
  return 'All time';
}

function cashflowReportFilename(filters = {}) {
  const range = cashflowDateRange(filters.datePreset, filters.dateFrom, filters.dateTo);
  const datePart = (value) => value ? businessDateInput(value) : '';
  const inclusiveEnd = range.end ? new Date(range.end.getTime() - 1) : null;
  if (range.start || inclusiveEnd) return safePdfFilename(`Cashflow_${datePart(range.start) || 'Start'}_${datePart(inclusiveEnd) || 'Today'}`);
  return 'Cashflow_All_Time';
}

async function createCashflowReportPdf(entries = [], filters = {}, companySettings = DEFAULT_COMPANY_SETTINGS, options = {}) {
  const [{ jsPDF }, { autoTable }] = await Promise.all([import('jspdf'), import('jspdf-autotable')]);
  const settings = { ...DEFAULT_COMPANY_SETTINGS, ...(companySettings || {}) };
  const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a5' });
  const pageWidth = pdf.internal.pageSize.getWidth();
  const pageHeight = pdf.internal.pageSize.getHeight();
  const margin = 7;
  const rows = [...entries].reverse();
  const { cashIn, cashOut, netCash, creditActivity } = summarizeCashflow(rows);
  const rangeLabel = cashflowReportRangeLabel(filters);
  const typeLabel = filters.type === 'cash_in' ? 'Cash in' : filters.type === 'cash_out' ? 'Cash out' : filters.type === 'non_cash' ? 'Credit / account activity' : 'All movement types';
  const documentLabel = filters.documentType === 'all' ? 'All documents' : documentTypeLabel(filters.documentType);
  const paymentLabel = filters.paymentMethodId === 'all' ? 'All payment types' : rows.find((row) => row.payment_method_id === filters.paymentMethodId)?.payment_methods?.name || 'Selected payment type';
  const filterDetails = [typeLabel, documentLabel, paymentLabel, filters.search?.trim() ? `Search: ${filters.search.trim()}` : ''].filter(Boolean).join(' | ');

  let logoData = '';
  const logoUrl = companyLogoUrl(settings);
  if (logoUrl) {
    try { logoData = await imageUrlToDataUrl(logoUrl); } catch { logoData = ''; }
  }
  let companyX = margin;
  if (logoData) {
    const logoFormat = logoData.startsWith('data:image/png') ? 'PNG' : logoData.startsWith('data:image/webp') ? 'WEBP' : 'JPEG';
    pdf.addImage(logoData, logoFormat, margin, margin, 14, 14, undefined, 'FAST');
    companyX += 18;
  }
  pdf.setTextColor(23, 32, 42);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(12);
  pdf.text(String(settings.shop_name || 'Computer Shop'), companyX, margin + 4);
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(5.8);
  const companyLines = [settings.header_subtitle, settings.address, [settings.phone, settings.email].filter(Boolean).join(' | ')].filter(Boolean);
  if (companyLines.length) pdf.text(pdf.splitTextToSize(companyLines.join('\n'), 65), companyX, margin + 7.5);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(10.5);
  pdf.text('CASHFLOW STATEMENT', pageWidth - margin, margin + 4, { align: 'right' });
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(6.5);
  pdf.text(rangeLabel, pageWidth - margin, margin + 8, { align: 'right' });
  pdf.setDrawColor(22, 136, 189);
  pdf.setLineWidth(.65);
  pdf.line(margin, margin + 17, pageWidth - margin, margin + 17);
  pdf.setTextColor(78, 91, 100);
  pdf.setFontSize(5.2);
  pdf.text(pdf.splitTextToSize(filterDetails, pageWidth - margin * 2), margin, margin + 21);

  const summaryY = margin + 25;
  const summaryGap = 2;
  const summaryWidth = (pageWidth - margin * 2 - summaryGap * 3) / 4;
  [
    ['Cash In', money(cashIn)],
    ['Cash Out', money(cashOut)],
    ['Net Cashflow', signedMoney(netCash)],
    ['Credit Activity', money(creditActivity)]
  ].forEach(([label, value], index) => {
    const x = margin + index * (summaryWidth + summaryGap);
    pdf.setFillColor(index === 2 ? 232 : 245, index === 2 ? 246 : 247, index === 2 ? 251 : 248);
    pdf.setDrawColor(index === 2 ? 22 : 215, index === 2 ? 136 : 221, index === 2 ? 189 : 226);
    pdf.rect(x, summaryY, summaryWidth, 12, 'FD');
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(5.2);
    pdf.setTextColor(82, 96, 105);
    pdf.text(label, x + 2, summaryY + 3.3);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(6.5);
    pdf.setTextColor(23, 32, 42);
    pdf.text(pdf.splitTextToSize(value, summaryWidth - 4), x + 2, summaryY + 8);
  });

  const tableRows = rows.map((entry) => {
    const type = cashflowDirectionLabel(entry);
    const account = entry.payment_methods?.name || entry.account_name || '-';
    const amountPrefix = entry.entry_type === 'cash_out' ? '-' : entry.entry_type === 'cash_in' ? '+' : '';
    return [
      cashflowDateLabel(entry),
      type,
      account,
      entry.documents?.document_no || '-',
      entry.description || '-',
      `${amountPrefix}${money(entry.amount)}`
    ];
  });
  autoTable(pdf, {
    startY: summaryY + 15,
    head: [['Date', 'Type', 'Account', 'Document', 'Description', 'Amount']],
    body: tableRows.length ? tableRows : [['-', '-', '-', '-', 'No cashflow entries match these filters.', '-']],
    margin: { left: margin, right: margin, bottom: 12 },
    showHead: 'everyPage',
    rowPageBreak: 'avoid',
    theme: 'grid',
    styles: { font: 'helvetica', fontSize: 5.8, cellPadding: 1.35, overflow: 'linebreak', textColor: [23, 32, 42], lineColor: [214, 221, 226], lineWidth: .12, valign: 'middle' },
    headStyles: { fillColor: [30, 43, 52], textColor: [255, 255, 255], fontStyle: 'bold', fontSize: 5.7 },
    alternateRowStyles: { fillColor: [248, 250, 251] },
    columnStyles: {
      0: { cellWidth: 21 },
      1: { cellWidth: 13 },
      2: { cellWidth: 19 },
      3: { cellWidth: 19 },
      4: { cellWidth: 'auto' },
      5: { cellWidth: 25, halign: 'right', fontStyle: 'bold' }
    }
  });

  const pageCount = pdf.getNumberOfPages();
  for (let page = 1; page <= pageCount; page += 1) {
    pdf.setPage(page);
    pdf.setDrawColor(214, 221, 226);
    pdf.setLineWidth(.15);
    pdf.line(margin, pageHeight - 8, pageWidth - margin, pageHeight - 8);
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(5.5);
    pdf.setTextColor(100, 112, 120);
    pdf.text(`Generated ${businessNow().toLocaleString('en-LK', { timeZone: BUSINESS_TIME_ZONE })}`, margin, pageHeight - 4.5);
    pdf.text(`Page ${page} of ${pageCount}`, pageWidth - margin, pageHeight - 4.5, { align: 'right' });
  }
  if (options.output === 'blob') return pdf.output('blob');
  pdf.save(`${cashflowReportFilename(filters)}.pdf`);
  return null;
}

const DEFAULT_INVOICE_POLICY = `Warranty: Duration is shown beside each item. Warranty is void if the sticker is broken, removed or tampered with, or for physical damage and chip burns.
Returns: Valid returns within 7 days are eligible for exchange or refund when the item is in its original, unaltered condition.
After 7 days: Faulty items within warranty may be replaced or exchanged for items of equal value. No cash refunds.`;

function invoicePolicyText(settings) {
  return String(settings?.invoice_footer || '').trim() || DEFAULT_INVOICE_POLICY;
}

function documentPaymentSummary(document, flows = []) {
  const grouped = new Map();
  (flows || []).forEach((flow) => {
    const label = flow.payment_methods?.name || flow.account_name || (flow.entry_type === 'non_cash' ? 'Credit' : 'Payment');
    grouped.set(label, roundMoney(numberValue(grouped.get(label)) + Math.abs(numberValue(flow.amount))));
  });
  if (!grouped.size && document?.document_type === 'unconfirmed_sale') {
    (document.unconfirmed_payments || []).forEach((payment) => {
      if (payment.is_paid_method === false) return;
      const label = payment.payment_method_name || 'Payment';
      grouped.set(label, roundMoney(numberValue(grouped.get(label)) + Math.abs(numberValue(payment.amount))));
    });
  }

  if (!grouped.size && document?.payment_method_name && numberValue(document?.paid_amount) > 0) grouped.set(document.payment_method_name, Math.abs(numberValue(document.paid_amount)));
  const noteCreditMatch = String(document?.notes || '').match(/Existing outstanding balance applied to this document:\s*([\d,.]+)/i);
  const customerCreditApplied = Math.abs(numberValue(document?.customer_credit_applied, noteCreditMatch?.[1] || 0));
  if (customerCreditApplied > 0.005) {
    grouped.set('Customer Credit', roundMoney(numberValue(grouped.get('Customer Credit')) + customerCreditApplied));
  }
  return [...grouped.entries()].map(([label, amount]) => ({ label, amount }));
}

async function createJobDocumentPdf(document, companySettings = DEFAULT_COMPANY_SETTINGS, options = {}) {
  const { jsPDF } = await import('jspdf');
  const settings = { ...DEFAULT_COMPANY_SETTINGS, ...(companySettings || {}) };
  const format = settings.paper_size === 'A4' ? 'a4' : 'a5';
  const pdf = new jsPDF({ orientation: 'landscape', unit: 'mm', format });
  const width = pdf.internal.pageSize.getWidth();
  const height = pdf.internal.pageSize.getHeight();
  const margin = Math.min(Math.max(numberValue(settings.page_margin_mm, 8), 5), 15);
  const logoUrl = companyLogoUrl(settings);
  let logoData = '';
  if (logoUrl) { try { logoData = await imageUrlToDataUrl(logoUrl); } catch { logoData = ''; } }
  const compact = format === 'a5';
  const bodySize = compact ? 7.4 : 9;
  const sectionTitleSize = compact ? 7 : 8.4;
  const lineHeight = compact ? 3.4 : 4.1;
  const fitLines = (value, maxWidth, maxLines = 4) => {
    const lines = pdf.splitTextToSize(String(value || '-'), maxWidth);
    if (lines.length <= maxLines) return lines;
    const kept = lines.slice(0, maxLines);
    kept[maxLines - 1] = `${String(kept[maxLines - 1]).replace(/\s+$/, '')}…`;
    return kept;
  };
  const drawBox = (x, y, boxWidth, boxHeight, label, value, maxLines = 4) => {
    pdf.setFillColor(248, 250, 251);
    pdf.setDrawColor(205, 214, 220);
    pdf.rect(x, y, boxWidth, boxHeight, 'FD');
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(sectionTitleSize);
    pdf.setTextColor(22, 136, 189);
    pdf.text(String(label).toUpperCase(), x + 3, y + 4.5);
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(bodySize);
    pdf.setTextColor(23, 32, 42);
    pdf.text(fitLines(value, boxWidth - 6, maxLines), x + 3, y + 9, { lineHeightFactor: 1.15 });
  };

  let companyX = margin;
  if (logoData) {
    const logoFormat = logoData.startsWith('data:image/png') ? 'PNG' : logoData.startsWith('data:image/webp') ? 'WEBP' : 'JPEG';
    pdf.addImage(logoData, logoFormat, margin, margin, 16, 16, undefined, 'FAST');
    companyX += 20;
  }
  pdf.setTextColor(23, 32, 42);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(compact ? 15 : 18);
  pdf.text(String(settings.shop_name || 'Computer Shop'), companyX, margin + 5);
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(compact ? 7.2 : 8.5);
  const contact = [settings.header_subtitle, settings.address, [settings.phone, settings.email].filter(Boolean).join(' | ')].filter(Boolean).join('\n');
  pdf.text(pdf.splitTextToSize(contact, width * .48), companyX, margin + 9);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(compact ? 13 : 16);
  pdf.text('REPAIR JOB RECEIPT', width - margin, margin + 5, { align: 'right' });
  pdf.setFontSize(compact ? 10 : 12);
  pdf.text(String(document.job_no || document.document_no || ''), width - margin, margin + 11, { align: 'right' });
  pdf.setDrawColor(22, 136, 189);
  pdf.setLineWidth(.7);
  const headerBottom = margin + 20;
  pdf.line(margin, headerBottom, width - margin, headerBottom);

  const receivedDate = new Date(document.document_date || document.created_at || businessNow());
  const estimate = new Date(receivedDate);
  estimate.setDate(estimate.getDate() + Math.max(numberValue(document.estimated_days), 0));
  const metaY = headerBottom + 4;
  const gap = 4;
  const half = (width - margin * 2 - gap) / 2;
  drawBox(margin, metaY, half, compact ? 20 : 24, 'Customer', [document.party?.name || document.customers?.name || '-', document.party?.phone || document.customers?.phone || '', document.party?.address || document.customers?.address || ''].filter(Boolean).join('\n'), 3);
  drawBox(margin + half + gap, metaY, half, compact ? 20 : 24, 'Job details', `Received: ${fmtDate(receivedDate)}\nExpected: ${fmtDate(estimate)} (${numberValue(document.estimated_days)} days)\nStatus: ${jobStatusLabel(document.job_status || document.status)}`, 3);

  let y = metaY + (compact ? 24 : 28);
  const rowHeight = compact ? 25 : 32;
  drawBox(margin, y, half, rowHeight, 'Device / identification', `${document.device_type || 'Device'}\n${document.device_specs || '-'}`, compact ? 5 : 6);
  drawBox(margin + half + gap, y, half, rowHeight, 'Problem / requested work', document.job_problem || '-', compact ? 5 : 6);
  y += rowHeight + gap;
  const secondHeight = compact ? 21 : 27;
  drawBox(margin, y, half, secondHeight, 'Accessories received', document.job_accessories || 'None recorded', compact ? 4 : 5);
  drawBox(margin + half + gap, y, half, secondHeight, 'Notes / customer instructions', document.notes || '-', compact ? 4 : 5);

  const terms = 'Please present this receipt when collecting the device. Repair estimates may change after inspection; customer approval will be requested before additional work. Customers should keep their own data backups. The shop is not responsible for pre-existing faults, undisclosed damage, or data loss unrelated to the agreed repair.';
  const signatureY = height - margin - (compact ? 14 : 18);
  const termsY = y + secondHeight + 4;
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(compact ? 5.8 : 7);
  pdf.setTextColor(70, 80, 87);
  pdf.text(pdf.splitTextToSize(terms, width - margin * 2), margin, termsY);
  const signatureWidth = (width - margin * 2 - 30) / 2;
  pdf.setDrawColor(75, 84, 90);
  pdf.line(margin + 5, signatureY, margin + 5 + signatureWidth, signatureY);
  pdf.line(width - margin - 5 - signatureWidth, signatureY, width - margin - 5, signatureY);
  pdf.setFontSize(compact ? 6.5 : 8);
  pdf.text('Received by', margin + 5 + signatureWidth / 2, signatureY + 4, { align: 'center' });
  pdf.text('Customer signature', width - margin - 5 - signatureWidth / 2, signatureY + 4, { align: 'center' });
  pdf.setFontSize(compact ? 5.8 : 7);
  pdf.setTextColor(100, 112, 120);
  pdf.text(`${settings.shop_name || 'Computer Shop'} · ${document.job_no || document.document_no || ''}`, width / 2, height - 3.5, { align: 'center' });

  if (options.output === 'blob') return pdf.output('blob');
  pdf.save(`${safePdfFilename(document.job_no || document.document_no || 'job-receipt')}.pdf`);
  return null;
}

async function downloadAccountingDocumentPdf(document, items = [], flows = [], companySettings = DEFAULT_COMPANY_SETTINGS, options = {}) {
  if (!document) return;
  if (document.document_type === 'job') return createJobDocumentPdf(document, companySettings, options);
  const [{ jsPDF }, { autoTable }] = await Promise.all([import('jspdf'), import('jspdf-autotable')]);
  const settings = { ...DEFAULT_COMPANY_SETTINGS, ...(companySettings || {}) };
  const outstandingBalance = documentOutstandingBalance(document);
  const paperFormat = settings.paper_size === 'A4' ? 'a4' : 'a5';
  const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: paperFormat });
  const pageWidth = pdf.internal.pageSize.getWidth();
  const pageHeight = pdf.internal.pageSize.getHeight();
  const margin = Math.min(Math.max(numberValue(settings.page_margin_mm, 8), 4), 20);
  const logoUrl = document.pending_offline_sync ? '' : companyLogoUrl(settings);
  let logoData = '';
  if (logoUrl) {
    try { logoData = await imageUrlToDataUrl(logoUrl); } catch { logoData = ''; }
  }

  let companyX = margin;
  if (logoData) {
    const logoFormat = logoData.startsWith('data:image/png') ? 'PNG' : logoData.startsWith('data:image/webp') ? 'WEBP' : 'JPEG';
    pdf.addImage(logoData, logoFormat, margin, margin, 17, 17, undefined, 'FAST');
    companyX += 21;
  }
  pdf.setTextColor(23, 32, 42);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(14);
  pdf.text(String(settings.shop_name || 'Computer Shop'), companyX, margin + 5);
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(8.5);
  const companyLines = [settings.header_subtitle, settings.address, [settings.phone, settings.email].filter(Boolean).join(' | '), settings.registration_no ? `Reg: ${settings.registration_no}` : ''].filter(Boolean);
  const companyText = pdf.splitTextToSize(companyLines.join('\n'), Math.max(pageWidth * .53 - companyX + margin, 45));
  pdf.text(companyText, companyX, margin + 9);

  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(12);
  pdf.text(document.pending_offline_sync ? 'CASH RECEIPT' : customerDocumentTypeLabel(document.document_type).toUpperCase(), pageWidth - margin, margin + 5, { align: 'right' });
  pdf.setFontSize(document.pending_offline_sync ? 7 : 10);
  pdf.text(String(document.document_no || ''), pageWidth - margin, margin + 10, { align: 'right' });
  pdf.setDrawColor(22, 136, 189);
  pdf.setLineWidth(.7);
  pdf.line(margin, margin + 21, pageWidth - margin, margin + 21);

  const partyName = documentPartyDisplayName(document);
  const supplierDocumentTypes = ['purchase', 'stock_in_transit', 'stock_receiving', 'supplier_payment', 'consignment_intake', 'consignment_return'];
  const customerDocumentTypes = ['invoice', 'unconfirmed_sale', 'refund', 'quotation', 'reservation', 'customer_payment', 'trade_in', 'job', 'cod_order', 'online_order'];
  const partyLabel = supplierDocumentTypes.includes(document.document_type)
    ? 'Supplier'
    : customerDocumentTypes.includes(document.document_type)
      ? 'Customer'
      : 'Party';
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(9);
  const metaY = margin + 27;
  pdf.text(`Date: ${fmtDate(document.document_date || document.created_at)}`, margin, metaY);
  if (!isReusableQuotation(document)) {
    pdf.text(`Status: ${document.document_type === 'unconfirmed_sale' ? paidStatusLabel(document) : document.status || '-'}`, pageWidth / 2, metaY);
  }
  pdf.text(`${partyLabel}: ${partyName}`, margin, metaY + 5);
  let cursorY = metaY + 10;
  const notes = printableDocumentNotes(document);
  if (notes) {
    const noteLines = pdf.splitTextToSize(`Notes: ${notes}`, pageWidth - margin * 2);
    pdf.setFillColor(244, 248, 250);
    pdf.rect(margin, cursorY, pageWidth - margin * 2, noteLines.length * 3.4 + 4, 'F');
    pdf.text(noteLines, margin + 2, cursorY + 4);
    cursorY += noteLines.length * 3.4 + 7;
  }

  if (items.length) {
    const headers = [];
    if (settings.show_item_code) headers.push('Code');
    headers.push('Description', 'Qty', 'Unit price', 'Discount', 'Total');
    const rows = items.map((item) => {
      const descriptionDetails = [customerFacingItemDescription(item.description) || '-', settings.show_serial_number && item.serial_number ? `Serial: ${item.serial_number}` : '', settings.show_warranty && item.warranty ? `Warranty: ${item.warranty}` : ''].filter(Boolean).join('\n');
      const row = [];
      if (settings.show_item_code) row.push(item.item_code || '-');
      row.push(descriptionDetails, String(numberValue(item.qty)), money(item.unit_price || item.unit_cost), numberValue(item.discount_value) ? item.discount_type === 'percent' ? `${numberValue(item.discount_value)}%` : money(item.discount_value) : '-', money(item.line_total));
      return row;
    });
    autoTable(pdf, {
      startY: cursorY,
      head: [headers],
      body: rows,
      margin: { left: margin, right: margin },
      showHead: 'firstPage',
      rowPageBreak: 'avoid',
      theme: 'grid',
      styles: { font: 'helvetica', fontSize: paperFormat === 'a5' ? 7.6 : 8.4, cellPadding: 2, textColor: [23, 32, 42], lineColor: [214, 221, 226], lineWidth: .15 },
      headStyles: { fillColor: [237, 243, 246], textColor: [23, 32, 42], fontStyle: 'bold' },
      columnStyles: settings.show_item_code
        ? { 0: { cellWidth: 17 }, 1: { cellWidth: 'auto' }, 2: { halign: 'right', cellWidth: 10 }, 3: { halign: 'right', cellWidth: 24 }, 4: { halign: 'right', cellWidth: 18 }, 5: { halign: 'right', cellWidth: 25 } }
        : { 0: { cellWidth: 'auto' }, 1: { halign: 'right', cellWidth: 10 }, 2: { halign: 'right', cellWidth: 24 }, 3: { halign: 'right', cellWidth: 18 }, 4: { halign: 'right', cellWidth: 25 } }
    });
    cursorY = (pdf.lastAutoTable?.finalY || cursorY) + 2;
  }

  const totalValue = numberValue(document.total_amount ?? document.paid_amount);
  const isRefund = totalValue < 0;
  const isExchange = Math.abs(totalValue) < .005 && items.some((item) => numberValue(item.qty) < 0) && items.some((item) => numberValue(item.qty) > 0);
  const paymentRows = documentPaymentSummary(document, flows);
  pdf.setFontSize(5.1);
  const policyLines = pdf.splitTextToSize(invoicePolicyText(settings), pageWidth - margin * 2 - 4);
  const paymentHeight = 19 + Math.max(paymentRows.length, 1) * 3.2 + (outstandingBalance === null ? 0 : 4);
  const policyHeight = Math.max(policyLines.length * 1.9 + 5.5, 11);
  const footerHeight = 4.5 + policyHeight;
  const footerTop = pageHeight - margin - footerHeight;
  if (cursorY + paymentHeight + 4 > footerTop) {
    pdf.addPage();
    cursorY = margin;
  }
  const totalsX = pageWidth - margin - 66;
  let summaryY = cursorY;
  pdf.setTextColor(23, 32, 42);
  pdf.setFontSize(8.4);
  pdf.setFont('helvetica', 'bold');
  pdf.text(isExchange ? 'Exchange total' : isRefund ? 'Return total' : 'Total', totalsX, summaryY + 3);
  pdf.text(money(totalValue), pageWidth - margin, summaryY + 3, { align: 'right' });
  summaryY += 5;
  pdf.setDrawColor(150, 158, 164);
  pdf.setLineWidth(.2);
  pdf.line(totalsX, summaryY, pageWidth - margin, summaryY);
  pdf.setFontSize(8.4);
  pdf.text('Payment method', totalsX, summaryY + 3);
  summaryY += 6.5;
  pdf.setFont('helvetica', 'normal');
  if (paymentRows.length) {
    paymentRows.forEach((row) => {
      pdf.text(String(row.label), totalsX + 2, summaryY);
      pdf.text(money(row.amount), pageWidth - margin, summaryY, { align: 'right' });
      summaryY += 3.2;
    });
  } else {
    pdf.text(isExchange ? 'No payment - even exchange' : 'Credit / unpaid', totalsX + 2, summaryY);
    summaryY += 3.2;
  }
  pdf.setFont('helvetica', 'bold');
  pdf.text(isRefund ? 'Refunded amount' : 'Paid amount', totalsX, summaryY + .8);
  pdf.text(money(Math.abs(numberValue(document.paid_amount))), pageWidth - margin, summaryY + .8, { align: 'right' });
  summaryY += 4;
  pdf.text(isRefund ? 'Refund due' : 'Amount due', totalsX, summaryY + .8);
  pdf.text(money(Math.abs(numberValue(document.balance_amount))), pageWidth - margin, summaryY + .8, { align: 'right' });
  summaryY += 4;
  if (outstandingBalance !== null) {
    pdf.setDrawColor(110, 120, 126);
    pdf.line(totalsX, summaryY, pageWidth - margin, summaryY);
    pdf.text('Outstanding balance', totalsX, summaryY + 3);
    pdf.text(signedMoney(outstandingBalance), pageWidth - margin, summaryY + 3, { align: 'right' });
    summaryY += 4;
  }

  const signatureY = footerTop;
  const signatureWidth = (pageWidth - margin * 2 - 18) / 2;
  pdf.setDrawColor(85, 92, 98);
  pdf.setLineWidth(.25);
  pdf.line(margin + 3, signatureY, margin + 3 + signatureWidth, signatureY);
  pdf.line(pageWidth - margin - 3 - signatureWidth, signatureY, pageWidth - margin - 3, signatureY);
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(5.5);
  pdf.text('Authorized By', margin + 3 + signatureWidth / 2, signatureY + 3, { align: 'center' });
  pdf.text('Customer Signature', pageWidth - margin - 3 - signatureWidth / 2, signatureY + 3, { align: 'center' });

  const policyY = footerTop + 4.5;
  pdf.setFillColor(247, 248, 249);
  pdf.setDrawColor(215, 220, 224);
  pdf.rect(margin, policyY, pageWidth - margin * 2, policyHeight, 'FD');
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(5.5);
  pdf.setTextColor(68, 76, 82);
  pdf.text('STORE POLICIES', margin + 2, policyY + 2.5);
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(5.1);
  pdf.text(policyLines, margin + 2, policyY + 4.8);

  const pageCount = pdf.getNumberOfPages();
  for (let page = 1; page <= pageCount; page += 1) {
    pdf.setPage(page);
    pdf.setDrawColor(214, 221, 226);
    pdf.line(margin, pageHeight - margin + 1, pageWidth - margin, pageHeight - margin + 1);
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(6.5);
    pdf.setTextColor(100, 112, 120);
    pdf.text(`${settings.shop_name || 'Computer Shop'} - Page ${page} of ${pageCount}`, pageWidth / 2, pageHeight - margin + 4, { align: 'center' });
  }
  if (options.output === 'blob') return pdf.output('blob');
  pdf.save(`${safePdfFilename(document.document_no)}.pdf`);
  return null;
}

async function shareAccountingDocumentOnWhatsApp(document, items = [], flows = [], companySettings = DEFAULT_COMPANY_SETTINGS) {
  const filename = `${safePdfFilename(document?.document_no || 'invoice')}.pdf`;
  const sharePdfOnly = document?.document_type === 'invoice';
  const text = `${companySettings?.shop_name || 'Computer Shop'} ${customerDocumentTypeLabel(document?.document_type).toLowerCase()} ${document?.document_no || ''} · ${money(document?.total_amount)}`;
  const shareProbe = new File([''], filename, { type: 'application/pdf' });
  const canNativeShareFile = !!(navigator.share && navigator.canShare?.({ files: [shareProbe] }));
  const whatsappWindow = canNativeShareFile ? null : window.open('', '_blank');
  if (whatsappWindow) {
    whatsappWindow.document.write('<!doctype html><title>Preparing WhatsApp invoice</title><body style="margin:0;background:#20252a;color:#fff;font-family:Arial;display:grid;place-items:center;height:100vh">Preparing invoice PDF...</body>');
    whatsappWindow.document.close();
  }
  const blob = await downloadAccountingDocumentPdf(document, items, flows, companySettings, { output: 'blob' });
  const file = new File([blob], filename, { type: 'application/pdf' });

  if (canNativeShareFile) {
    await navigator.share(sharePdfOnly ? { files: [file] } : { title: document?.document_no || 'Document', text, files: [file] });
    return 'Invoice shared. Choose WhatsApp and then search for the recipient.';
  }

  const url = URL.createObjectURL(blob);
  const link = globalThis.document.createElement('a');
  link.href = url;
  link.download = filename;
  globalThis.document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 30000);
  const whatsappUrl = sharePdfOnly
    ? 'https://wa.me/'
    : `https://wa.me/?text=${encodeURIComponent(`${text}\nThe PDF has been downloaded—attach it to this WhatsApp chat.`)}`;
  if (whatsappWindow) whatsappWindow.location.replace(whatsappUrl);
  else window.open(whatsappUrl, '_blank', 'noopener,noreferrer');
  return sharePdfOnly
    ? 'WhatsApp opened and the invoice PDF was downloaded without a message. Choose a chat, then attach the PDF.'
    : 'WhatsApp opened and the document PDF was downloaded. Choose a chat, then attach the downloaded PDF.';
}

function whatsappDateTime(value) {
  const parsed = value ? new Date(value) : businessNow();
  if (Number.isNaN(parsed.getTime())) return fmtDate(value);
  return parsed.toLocaleString('en-LK', {
    year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: BUSINESS_TIME_ZONE
  });
}

function openWhatsAppTextMessage(text) {
  const clean = String(text || '').trim();
  if (!clean) throw new Error('There is no WhatsApp message to send.');
  window.open(`https://wa.me/?text=${encodeURIComponent(clean)}`, '_blank', 'noopener,noreferrer');
}

function partyPaymentWhatsAppMessage(receipt, companySettings = DEFAULT_COMPANY_SETTINGS) {
  const shopName = companySettings?.shop_name || 'Computer Shop';
  const isSupplier = receipt?.documentType === 'supplier_payment';
  const isMoneyOut = receipt?.direction === 'out';
  const action = isSupplier
    ? isMoneyOut ? 'a payment made to you' : 'receipt of your payment/refund'
    : isMoneyOut ? 'a refund/payment made to you' : 'receipt of your payment';
  const balance = numberValue(receipt?.newOutstanding);
  const balanceLine = Math.abs(balance) <= 0.005
    ? 'Your account balance is now fully settled.'
    : balance > 0
      ? `Remaining amount due to ${shopName}: ${money(balance)}.`
      : `Remaining amount in your favour: ${money(Math.abs(balance))}.`;
  const method = receipt?.paymentMethodName ? ` via ${receipt.paymentMethodName}` : '';
  return [
    `Hello ${receipt?.partyName || 'Customer'},`,
    `${shopName} confirms ${action} of ${money(receipt?.amount)} on ${whatsappDateTime(receipt?.savedAt)}${method}.`,
    receipt?.documentNo ? `Reference: ${receipt.documentNo}.` : '',
    balanceLine,
    'Thank you.'
  ].filter(Boolean).join('\n');
}

function codDispatchWhatsAppMessage(order, items = [], companySettings = DEFAULT_COMPANY_SETTINGS) {
  const shopName = companySettings?.shop_name || 'Computer Shop';
  const itemLines = (items || []).map((item) => {
    const qty = numberValue(item.qty);
    return `- ${qty} x ${item.description || item.item_code || 'Item'}`;
  });
  return [
    `Hello ${order?.recipient_name || 'Customer'},`,
    `Your order ${order?.document_no || ''} from ${shopName} has been dispatched on ${whatsappDateTime(order?.dispatched_at)}.`,
    itemLines.length ? 'Items:' : '',
    ...itemLines,
    order?.delivery_payment_mode === 'prepaid'
      ? 'Payment status: Paid in full.'
      : `Amount to pay on delivery: ${money(order?.cod_collect_amount || order?.total_amount)}.`,
    order?.delivery_service ? `Courier: ${order.delivery_service}.` : '',
    order?.tracking_number ? `Tracking number: ${order.tracking_number}.` : '',
    'Thank you.'
  ].filter(Boolean).join('\n');
}

function writePrintWindow(popup, title, body, companySettings = DEFAULT_COMPANY_SETTINGS, autoPrint = true) {
  const settings = { ...DEFAULT_COMPANY_SETTINGS, ...(companySettings || {}) };
  const paperSize = settings.paper_size === 'A4' ? 'A4' : 'A5';
  const paperWidth = paperSize === 'A4' ? '210mm' : '148mm';
  const paperMinHeight = paperSize === 'A4' ? '297mm' : '210mm';
  const pageMargin = Math.min(Math.max(numberValue(settings.page_margin_mm, 8), 4), 20);
  popup.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${escapePrintHtml(title)}</title><style>
    @page{size:${paperSize} portrait;margin:${pageMargin}mm}
    *{box-sizing:border-box}html,body{margin:0;padding:0}body{font-family:Arial,Helvetica,sans-serif;color:#17202a;background:#d8dde1;font-size:10.5px;line-height:1.35}.print-toolbar{position:sticky;top:0;z-index:5;display:flex;justify-content:center;gap:8px;padding:10px;background:#20252a}.print-toolbar button{border:0;border-radius:4px;background:#1688bd;color:#fff;padding:9px 14px;font-weight:700;cursor:pointer}.print-toolbar button.secondary{background:#4a535a}.sheet{width:${paperWidth};min-height:${paperMinHeight};margin:14px auto;padding:${pageMargin}mm;background:#fff;box-shadow:0 8px 28px rgba(0,0,0,.22)}.brand-row{display:flex;justify-content:space-between;align-items:flex-start;gap:14px;padding-bottom:10px;border-bottom:2px solid #1688bd}.brand-block-print{display:flex;align-items:center;gap:10px;min-width:0}.brand-logo-print{width:50px;height:50px;object-fit:contain;flex:0 0 auto}.brand-copy h1{margin:0;font-size:20px;line-height:1.08}.brand-copy p{margin:3px 0 0;color:#53636d;white-space:pre-line}.doc-heading{text-align:right;flex:0 0 auto}.doc-heading h2{margin:0;font-size:16px;text-transform:uppercase}.doc-heading strong{display:block;margin-top:4px;font-size:13px}.document-meta{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px;margin:10px 0}.document-meta>div{min-height:42px;padding:6px 8px;border:1px solid #d6dde2}.document-meta span{display:block;margin-bottom:2px;color:#6b7880;font-size:8px;font-weight:700;text-transform:uppercase;letter-spacing:.04em}.document-meta strong,.document-meta small{display:block;overflow-wrap:anywhere}.document-meta small{margin-top:2px;color:#58666f}.notes-print{margin:8px 0;padding:7px 9px;border-left:3px solid #1688bd;background:#f4f8fa;white-space:pre-wrap}.print-section-title{margin:10px 0 5px;font-size:11px;text-transform:uppercase}table{width:100%;border-collapse:collapse;table-layout:auto}thead{display:table-row-group}tr{break-inside:avoid}th,td{padding:5px 4px;border:1px solid #d6dde2;vertical-align:top}th{background:#edf3f6;font-size:8px;text-transform:uppercase;letter-spacing:.03em}.description-cell{white-space:normal;overflow-wrap:anywhere}.item-detail{display:block;margin-top:2px;color:#65747d;font-size:8px}.num{text-align:right;white-space:nowrap}.invoice-summary-block{break-inside:avoid;page-break-inside:avoid;margin-top:10px}.invoice-footer-block{break-inside:avoid;page-break-inside:avoid;margin-top:22px}.totals-print{width:min(250px,72%);margin:0 0 0 auto}.totals-print>div{display:flex;justify-content:space-between;gap:14px;padding:3px 0}.totals-print .grand{font-size:13px;font-weight:800;border-bottom:1px solid #8e989e}.totals-print .payment-heading{padding:7px 0 5px!important;font-weight:800}.totals-print .outstanding{margin-top:3px;padding-top:6px;border-top:1px solid #59646b;font-weight:800}.signature-row{display:grid;grid-template-columns:1fr 1fr;gap:28px;margin:22px 8px 8px}.signature-row div{padding-top:5px;border-top:1px dotted #343a3e;text-align:center}.terms-print.compact-policy{margin-top:7px;padding:5px 6px;border:1px solid #d6dde2;background:#f7f8f9;white-space:pre-line;color:#4f5f68;font-size:6.2px;line-height:1.22}.terms-print.compact-policy strong{display:block;margin-bottom:2px;font-size:6.5px}.print-footer{margin-top:6px;padding-top:4px;border-top:1px solid #d6dde2;text-align:center;color:#6a7780;font-size:7px}.label-recipient{padding:12px;border:2px solid #17202a}.label-recipient h1{margin:0 0 7px;font-size:23px}.label-phone{font-size:20px;font-weight:800;margin:7px 0}.label-address{min-height:72px;font-size:16px;line-height:1.45}.label-info{display:flex;justify-content:space-between;gap:14px;padding:8px 0;border-top:1px solid #59646b;font-size:14px}.label-tracking{margin-top:9px;padding:10px;border:2px dashed #17202a;text-align:center;font-size:16px;font-weight:800;overflow-wrap:anywhere}
    @media(max-width:700px){body{background:#fff}.sheet{width:100%;min-height:0;margin:0;box-shadow:none}.print-toolbar{position:static}}
    @media print{body{background:#fff}.print-toolbar{display:none!important}.sheet{width:auto;min-height:0;margin:0;padding:0;box-shadow:none}}
  </style></head><body><div class="print-toolbar"><button onclick="window.print()">Print</button><button class="secondary" onclick="window.close()">Close Preview</button></div><main class="sheet">${body}</main>${autoPrint ? '<script>window.onload=()=>window.print();</script>' : ''}</body></html>`);
  popup.document.close();
}

function printableCompanyHeader(settings, documentTitle, documentNo) {
  const company = { ...DEFAULT_COMPANY_SETTINGS, ...(settings || {}) };
  const logoUrl = companyLogoUrl(company);
  const contactLines = [company.header_subtitle, company.address, [company.phone, company.email].filter(Boolean).join(' · '), company.registration_no ? `Reg: ${company.registration_no}` : ''].filter(Boolean);
  return `<div class="brand-row"><div class="brand-block-print">${logoUrl ? `<img class="brand-logo-print" src="${escapePrintHtml(logoUrl)}" alt="Logo">` : ''}<div class="brand-copy"><h1>${escapePrintHtml(company.shop_name || 'Computer Shop')}</h1><p>${escapePrintHtml(contactLines.join('\n'))}</p></div></div><div class="doc-heading"><h2>${escapePrintHtml(documentTitle)}</h2><strong>${escapePrintHtml(documentNo || '')}</strong></div></div>`;
}

function isMobilePdfPreview() {
  const mobileUserAgent = /Android|iPhone|iPad|iPod|Mobile/i.test(window.navigator?.userAgent || '');
  const compactTouchScreen = window.matchMedia?.('(max-width: 760px) and (pointer: coarse)')?.matches;
  return mobileUserAgent || Boolean(compactTouchScreen);
}

function showPdfBlobPreview(popup, blob, title, autoPrint = false) {
  const filename = `${safePdfFilename(title || 'document')}.pdf`;
  const pdfFile = typeof File === 'function'
    ? new File([blob], filename, { type: 'application/pdf' })
    : blob;
  const pdfUrl = URL.createObjectURL(pdfFile);
  if (isMobilePdfPreview()) {
    popup.document.open();
    popup.document.write(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapePrintHtml(title)}</title><style>*{box-sizing:border-box}html,body{margin:0;min-height:100%;font-family:Arial,Helvetica,sans-serif;background:#171a1d;color:#f4f7f8}body{display:grid;place-items:center;padding:20px}.mobile-pdf-card{width:min(100%,460px);padding:24px;border:1px solid #465159;background:#252a2e;box-shadow:0 14px 38px rgba(0,0,0,.34)}.mobile-pdf-card h1{margin:0 0 8px;font-size:21px;line-height:1.25;overflow-wrap:anywhere}.mobile-pdf-card p{margin:0 0 20px;color:#bac4ca;font-size:14px;line-height:1.5}.mobile-pdf-actions{display:grid;gap:10px}.mobile-pdf-actions a,.mobile-pdf-actions button{display:flex;min-height:52px;align-items:center;justify-content:center;border:1px solid #1688bd;border-radius:4px;background:#1688bd;color:#fff;text-decoration:none;font:700 16px Arial;cursor:pointer}.mobile-pdf-actions a.secondary,.mobile-pdf-actions button.secondary{border-color:#59656d;background:#343b40}.mobile-pdf-help{margin-top:16px!important;margin-bottom:0!important;font-size:12px!important;color:#94a2aa!important}</style></head><body><main class="mobile-pdf-card"><h1>${escapePrintHtml(title)}</h1><p>Your PDF is ready. Mobile browsers cannot reliably show temporary PDFs inside the desktop preview frame.</p><div class="mobile-pdf-actions"><a id="downloadPdf" href="${escapePrintHtml(pdfUrl)}" download="${escapePrintHtml(filename)}">Download PDF</a><button id="openPdf" type="button" class="secondary">Open PDF</button><button type="button" class="secondary" onclick="window.close()">Close</button></div><p class="mobile-pdf-help">If Open PDF is not supported by this browser, use Download PDF and open the named file from Downloads.</p></main><script>document.getElementById('openPdf').onclick=()=>window.location.assign(${JSON.stringify(pdfUrl)});</script></body></html>`);
    popup.document.close();
    window.setTimeout(() => URL.revokeObjectURL(pdfUrl), 1800000);
    return;
  }
  popup.document.open();
  popup.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${escapePrintHtml(title)}</title><style>*{box-sizing:border-box}html,body{margin:0;height:100%;overflow:hidden;font-family:Arial;background:#222}.pdf-preview-toolbar{height:58px;display:flex;align-items:center;justify-content:center;gap:10px;background:#20252a;border-bottom:1px solid #42484d}.pdf-preview-toolbar button{min-width:110px;padding:10px 16px;border:0;border-radius:4px;background:#1688bd;color:#fff;font-weight:800;cursor:pointer}.pdf-preview-toolbar button.secondary{background:#4a535a}.pdf-frame{display:block;width:100%;height:calc(100% - 58px);border:0;background:#d8dde1}</style></head><body><div class="pdf-preview-toolbar"><button id="printPdf">Print</button><button class="secondary" onclick="window.close()">Close Preview</button></div><iframe id="pdfFrame" class="pdf-frame" src="${escapePrintHtml(pdfUrl)}" title="${escapePrintHtml(title)}"></iframe><script>const frame=document.getElementById('pdfFrame');const printPdf=()=>{try{frame.contentWindow.focus();frame.contentWindow.print();}catch(error){window.print();}};document.getElementById('printPdf').onclick=printPdf;${autoPrint ? "frame.onload=()=>setTimeout(printPdf,350);" : ''}</script></body></html>`);
  popup.document.close();
  window.setTimeout(() => URL.revokeObjectURL(pdfUrl), 300000);
}

async function printAccountingDocument(document, items = [], flows = [], companySettings = DEFAULT_COMPANY_SETTINGS, options = {}) {
  if (!document) return;
  const popup = options.popup || window.open('', '_blank', 'width=920,height=980');
  if (!popup) {
    window.alert('Allow pop-ups for this site to print or save documents as PDF.');
    return;
  }
  try {
    popup.document.open();
    popup.document.write('<!doctype html><title>Preparing PDF</title><body style="margin:0;background:#20252a;color:#fff;font-family:Arial;display:grid;place-items:center;height:100vh">Preparing the exact PDF preview...</body>');
    popup.document.close();
    const blob = await downloadAccountingDocumentPdf(document, items, flows, companySettings, { output: 'blob' });
    const title = `${document.document_no} - ${document.pending_offline_sync ? 'Cash Receipt' : customerDocumentTypeLabel(document.document_type)}`;
    const shouldAutoPrint = options.autoPrint !== false;
    showPdfBlobPreview(popup, blob, title, shouldAutoPrint);
  } catch (printError) {
    popup.document.open();
    popup.document.write(`<!doctype html><title>Print failed</title><body style="font-family:Arial;padding:30px"><h2>Could not prepare PDF preview</h2><p>${escapePrintHtml(printError.message || String(printError))}</p></body>`);
    popup.document.close();
    return;
  }
}

async function createCodLabelsPdf(orders = [], companySettings = DEFAULT_COMPANY_SETTINGS, options = {}) {
  const { jsPDF } = await import('jspdf');
  const settings = { ...DEFAULT_COMPANY_SETTINGS, ...(companySettings || {}) };
  const printableOrders = (orders || []).filter(Boolean);
  const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a5' });
  const pageWidth = pdf.internal.pageSize.getWidth();
  const pageHeight = pdf.internal.pageSize.getHeight();
  const pagePadding = 7;
  const slotHeight = (pageHeight - pagePadding * 2) / 3;
  const contentWidth = pageWidth - pagePadding * 2;

  printableOrders.forEach((order, index) => {
    if (index > 0 && index % 3 === 0) pdf.addPage('a5', 'portrait');
    const slot = index % 3;
    const y = pagePadding + slot * slotHeight;
    const boxY = y + 2;
    const boxHeight = slotHeight - 4;
    const middleX = pagePadding + contentWidth / 2;
    const fromName = settings.shop_name || 'Computer Shop';
    const fromAddress = settings.address || '-';
    const fromPhone = settings.phone || '-';
    const toName = order.recipient_name || 'Customer';
    const toAddress = order.delivery_address || '-';
    const toPhone = order.delivery_phone || '-';

    pdf.setDrawColor(45, 52, 57);
    pdf.setLineWidth(.35);
    pdf.rect(pagePadding, boxY, contentWidth, boxHeight);
    pdf.line(middleX, boxY, middleX, boxY + boxHeight);

    const addressTop = boxY + 6;
    const columnWidth = contentWidth / 2 - 6;
    const drawAddress = (label, name, address, phone, x) => {
      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(6.2);
      pdf.setTextColor(88, 100, 108);
      pdf.text(label, x, addressTop);
      pdf.setTextColor(23, 32, 42);
      pdf.setFontSize(9);
      pdf.text(pdf.splitTextToSize(String(name), columnWidth).slice(0, 2), x, addressTop + 5);
      const nameLines = pdf.splitTextToSize(String(name), columnWidth).slice(0, 2).length;
      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(7.8);
      const addressLines = pdf.splitTextToSize(String(address), columnWidth).slice(0, 6);
      const addressY = addressTop + 5 + nameLines * 3.8;
      pdf.text(addressLines, x, addressY);
      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(8);
      pdf.text(String(phone), x, Math.min(addressY + addressLines.length * 3.5 + 3, boxY + boxHeight - 4));
    };
    drawAddress('FROM', fromName, fromAddress, fromPhone, pagePadding + 3);
    drawAddress('TO', toName, toAddress, toPhone, middleX + 3);

    if (slot < 2) {
      pdf.setDrawColor(140, 148, 154);
      pdf.setLineDashPattern([1.2, 1.2], 0);
      pdf.line(pagePadding, y + slotHeight, pageWidth - pagePadding, y + slotHeight);
      pdf.setLineDashPattern([], 0);
    }
  });

  if (!printableOrders.length) {
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(12);
    pdf.text('No delivery orders selected', pageWidth / 2, 20, { align: 'center' });
  }
  if (options.output === 'blob') return pdf.output('blob');
  pdf.save(`Delivery_Labels_${todayInputDate()}.pdf`);
  return null;
}

async function createCodBillPdf(order, items = [], companySettings = DEFAULT_COMPANY_SETTINGS, options = {}) {
  const [{ jsPDF }, { autoTable }] = await Promise.all([import('jspdf'), import('jspdf-autotable')]);
  const settings = { ...DEFAULT_COMPANY_SETTINGS, ...(companySettings || {}) };
  const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a5' });
  const pageWidth = pdf.internal.pageSize.getWidth();
  const pageHeight = pdf.internal.pageSize.getHeight();
  const margin = 8;
  let logoData = '';
  const logoUrl = companyLogoUrl(settings);
  if (logoUrl) {
    try { logoData = await imageUrlToDataUrl(logoUrl); } catch { logoData = ''; }
  }
  let companyX = margin;
  if (logoData) {
    const logoFormat = logoData.startsWith('data:image/png') ? 'PNG' : logoData.startsWith('data:image/webp') ? 'WEBP' : 'JPEG';
    pdf.addImage(logoData, logoFormat, margin, margin, 16, 16, undefined, 'FAST');
    companyX += 20;
  }
  pdf.setTextColor(23, 32, 42);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(13);
  pdf.text(String(settings.shop_name || 'Computer Shop'), companyX, margin + 4.5);
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(6.3);
  const companyLines = [settings.header_subtitle, settings.address, [settings.phone, settings.email].filter(Boolean).join(' | ')].filter(Boolean);
  if (companyLines.length) pdf.text(pdf.splitTextToSize(companyLines.join('\n'), 64), companyX, margin + 8);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(10.5);
  pdf.text('COD ORDER BILL', pageWidth - margin, margin + 4.5, { align: 'right' });
  pdf.setFontSize(8.5);
  pdf.text(String(order.document_no || ''), pageWidth - margin, margin + 9, { align: 'right' });
  pdf.setDrawColor(22, 136, 189);
  pdf.setLineWidth(.65);
  pdf.line(margin, margin + 20, pageWidth - margin, margin + 20);

  let cursorY = margin + 26;
  const metaRows = [
    ['Date', fmtDate(order.document_date || order.created_at), 'Status', codStatusLabel(order.status)],
    ['Recipient', order.recipient_name || '-', 'Phone', order.delivery_phone || '-'],
    ['Courier', order.delivery_service || 'Not selected', 'Tracking', order.tracking_number || 'Not assigned']
  ];
  metaRows.forEach(([leftLabel, leftValue, rightLabel, rightValue]) => {
    pdf.setFont('helvetica', 'bold'); pdf.setFontSize(5.4); pdf.setTextColor(92, 103, 111);
    pdf.text(leftLabel.toUpperCase(), margin, cursorY);
    pdf.text(rightLabel.toUpperCase(), pageWidth / 2 + 2, cursorY);
    pdf.setFont('helvetica', 'normal'); pdf.setFontSize(7); pdf.setTextColor(23, 32, 42);
    pdf.text(pdf.splitTextToSize(String(leftValue), pageWidth / 2 - margin - 5), margin, cursorY + 3.6);
    pdf.text(pdf.splitTextToSize(String(rightValue), pageWidth / 2 - margin - 5), pageWidth / 2 + 2, cursorY + 3.6);
    cursorY += 8;
  });
  pdf.setFont('helvetica', 'bold'); pdf.setFontSize(5.4); pdf.setTextColor(92, 103, 111);
  pdf.text('DELIVERY ADDRESS', margin, cursorY);
  pdf.setFont('helvetica', 'normal'); pdf.setFontSize(7); pdf.setTextColor(23, 32, 42);
  const addressLines = pdf.splitTextToSize(String(order.delivery_address || '-'), pageWidth - margin * 2);
  pdf.text(addressLines, margin, cursorY + 3.7);
  cursorY += addressLines.length * 3.2 + 6;
  if (order.notes) {
    const noteLines = pdf.splitTextToSize(`Notes: ${order.notes}`, pageWidth - margin * 2 - 4);
    pdf.setFillColor(244, 248, 250);
    pdf.rect(margin, cursorY, pageWidth - margin * 2, noteLines.length * 3 + 4, 'F');
    pdf.text(noteLines, margin + 2, cursorY + 3.8);
    cursorY += noteLines.length * 3 + 7;
  }

  const headers = [];
  if (settings.show_item_code) headers.push('Code');
  headers.push('Description', 'Qty', 'Unit price', 'Total');
  const rows = (items || []).map((item) => {
    const row = [];
    if (settings.show_item_code) row.push(item.item_code || '-');
    row.push(item.description || '-', String(numberValue(item.qty)), money(item.unit_price), money(item.line_total ?? numberValue(item.qty) * numberValue(item.unit_price)));
    return row;
  });
  autoTable(pdf, {
    startY: cursorY,
    head: [headers],
    body: rows.length ? rows : [[...(settings.show_item_code ? ['-'] : []), 'No items', '-', '-', '-']],
    margin: { left: margin, right: margin, bottom: 13 },
    showHead: 'everyPage',
    rowPageBreak: 'avoid',
    theme: 'grid',
    styles: { font: 'helvetica', fontSize: 6.6, cellPadding: 1.6, textColor: [23, 32, 42], lineColor: [214, 221, 226], lineWidth: .14 },
    headStyles: { fillColor: [237, 243, 246], textColor: [23, 32, 42], fontStyle: 'bold' },
    columnStyles: settings.show_item_code
      ? { 0: { cellWidth: 17 }, 1: { cellWidth: 'auto' }, 2: { cellWidth: 10, halign: 'right' }, 3: { cellWidth: 25, halign: 'right' }, 4: { cellWidth: 26, halign: 'right' } }
      : { 0: { cellWidth: 'auto' }, 1: { cellWidth: 10, halign: 'right' }, 2: { cellWidth: 25, halign: 'right' }, 3: { cellWidth: 26, halign: 'right' } }
  });
  cursorY = (pdf.lastAutoTable?.finalY || cursorY) + 5;
  const orderTotal = numberValue(order.total_amount);
  const collectTotal = numberValue(order.cod_collect_amount || order.total_amount);
  const collectDifference = roundMoney(collectTotal - orderTotal);
  const summaryHeight = collectDifference ? 16 : 12;
  const policyLines = pdf.splitTextToSize(invoicePolicyText(settings), pageWidth - margin * 2 - 4);
  const policyHeight = Math.max(policyLines.length * 1.55 + 4.5, 9);
  const requiredHeight = summaryHeight + 18 + policyHeight;
  if (cursorY + requiredHeight > pageHeight - margin - 7) { pdf.addPage('a5', 'portrait'); cursorY = margin; }
  const totalsX = pageWidth - margin - 68;
  pdf.setDrawColor(110, 120, 126); pdf.setLineWidth(.2); pdf.line(totalsX, cursorY, pageWidth - margin, cursorY);
  pdf.setFont('helvetica', 'normal'); pdf.setFontSize(6.4); pdf.setTextColor(23, 32, 42);
  pdf.text('Order total', totalsX, cursorY + 4); pdf.text(money(orderTotal), pageWidth - margin, cursorY + 4, { align: 'right' });
  let summaryY = cursorY + 4;
  if (collectDifference) {
    summaryY += 4;
    pdf.text('Delivery charge in COD', totalsX, summaryY); pdf.text(money(collectDifference), pageWidth - margin, summaryY, { align: 'right' });
  }
  summaryY += 4.5;
  pdf.setFont('helvetica', 'bold'); pdf.setFontSize(7.6);
  pdf.text('COD TO COLLECT', totalsX, summaryY); pdf.text(money(collectTotal), pageWidth - margin, summaryY, { align: 'right' });
  pdf.setFont('helvetica', 'normal'); pdf.setFontSize(5.6); pdf.setTextColor(82, 96, 105);
  pdf.text('Payment will be collected by the courier on delivery.', totalsX, summaryY + 4);

  const signatureY = summaryY + 12;
  const signatureWidth = (pageWidth - margin * 2 - 20) / 2;
  pdf.setDrawColor(85, 92, 98);
  pdf.line(margin + 3, signatureY, margin + 3 + signatureWidth, signatureY);
  pdf.line(pageWidth - margin - 3 - signatureWidth, signatureY, pageWidth - margin - 3, signatureY);
  pdf.setTextColor(23, 32, 42); pdf.setFontSize(5.4);
  pdf.text('Authorized By', margin + 3 + signatureWidth / 2, signatureY + 3, { align: 'center' });
  pdf.text('Customer Signature', pageWidth - margin - 3 - signatureWidth / 2, signatureY + 3, { align: 'center' });
  const policyY = signatureY + 6;
  pdf.setFillColor(247, 248, 249); pdf.setDrawColor(215, 220, 224);
  pdf.rect(margin, policyY, pageWidth - margin * 2, policyHeight, 'FD');
  pdf.setFont('helvetica', 'bold'); pdf.setFontSize(4.3); pdf.setTextColor(68, 76, 82);
  pdf.text('STORE POLICIES', margin + 2, policyY + 2.5);
  pdf.setFont('helvetica', 'normal'); pdf.setFontSize(4);
  pdf.text(policyLines, margin + 2, policyY + 4.2);

  const pageCount = pdf.getNumberOfPages();
  for (let page = 1; page <= pageCount; page += 1) {
    pdf.setPage(page);
    pdf.setDrawColor(214, 221, 226); pdf.line(margin, pageHeight - margin + 1, pageWidth - margin, pageHeight - margin + 1);
    pdf.setFont('helvetica', 'normal'); pdf.setFontSize(5.8); pdf.setTextColor(100, 112, 120);
    pdf.text(`${settings.shop_name || 'Computer Shop'} - Page ${page} of ${pageCount}`, pageWidth / 2, pageHeight - margin + 4, { align: 'center' });
  }
  if (options.output === 'blob') return pdf.output('blob');
  pdf.save(`${safePdfFilename(order.document_no)}-COD-Bill.pdf`);
  return null;
}

async function printCodLabels(orders, companySettings = DEFAULT_COMPANY_SETTINGS, options = {}) {
  const popup = options.popup || window.open('', '_blank', 'width=920,height=980');
  if (!popup) { window.alert('Allow pop-ups for this site to print delivery labels.'); return; }
  try {
    popup.document.open();
    popup.document.write('<!doctype html><title>Preparing delivery labels</title><body style="margin:0;background:#20252a;color:#fff;font-family:Arial;display:grid;place-items:center;height:100vh">Preparing three address labels per A5 sheet...</body>');
    popup.document.close();
    const blob = await createCodLabelsPdf(orders, companySettings, { output: 'blob' });
    showPdfBlobPreview(popup, blob, `COD Labels - ${orders.length} order${orders.length === 1 ? '' : 's'}`, options.autoPrint !== false);
  } catch (printError) {
    popup.document.open();
    popup.document.write(`<!doctype html><title>Print failed</title><body style="font-family:Arial;padding:30px"><h2>Could not prepare delivery labels</h2><p>${escapePrintHtml(printError.message || String(printError))}</p></body>`);
    popup.document.close();
  }
}

async function printCodDocument(order, items, mode = 'label', companySettings = DEFAULT_COMPANY_SETTINGS, options = {}) {
  if (!order) return;
  if (mode === 'label') { await printCodLabels([order], companySettings, options); return; }
  const popup = options.popup || window.open('', '_blank', 'width=920,height=980');
  if (!popup) { window.alert('Allow pop-ups for this site to print COD bills.'); return; }
  try {
    popup.document.open();
    popup.document.write('<!doctype html><title>Preparing COD bill</title><body style="margin:0;background:#20252a;color:#fff;font-family:Arial;display:grid;place-items:center;height:100vh">Preparing A5 COD bill...</body>');
    popup.document.close();
    const blob = await createCodBillPdf(order, items, companySettings, { output: 'blob' });
    showPdfBlobPreview(popup, blob, `${order.document_no} - COD Order Bill`, options.autoPrint !== false);
  } catch (printError) {
    popup.document.open();
    popup.document.write(`<!doctype html><title>Print failed</title><body style="font-family:Arial;padding:30px"><h2>Could not prepare COD bill</h2><p>${escapePrintHtml(printError.message || String(printError))}</p></body>`);
    popup.document.close();
  }
}

function openCourierTracking(service) {
  const url = service === 'SLPOST'
    ? 'https://bepost.lk/p/Search/'
    : service === 'Pronto' ? 'https://prontolanka.lk/' : '';
  if (!url) {
    window.alert('Select SLPOST or Pronto first.');
    return;
  }
  window.open(url, '_blank', 'noopener,noreferrer');
}

function CodOrderForm({ document = null, tabId = '', onClose, onSaved, onNumberReady }) {
  const isEditing = Boolean(document?.id);
  const savedDraft = tabId ? safeReadJson(documentDraftKey(tabId), null) : null;
  const useDraft = savedDraft?.documentType === 'cod_order' && (!isEditing || savedDraft.editDocumentId === document?.id);
  const initial = useDraft ? savedDraft : {};
  const [documentNo, setDocumentNo] = useState(initial.documentNo || document?.document_no || '');
  const [documentDate, setDocumentDate] = useState(initial.documentDate || businessDateInput(document?.document_date || document?.created_at || '') || todayInputDate());
  const [orderSource, setOrderSource] = useState(initial.orderSource || document?.order_source || 'WhatsApp');
  const [paymentMode, setPaymentMode] = useState(initial.paymentMode || document?.delivery_payment_mode || 'cod');
  const [paymentMethods, setPaymentMethods] = useState([]);
  const [prepaidPaymentMethodId, setPrepaidPaymentMethodId] = useState(initial.prepaidPaymentMethodId || document?.payment_method_id || '');
  const [prepaidCheque, setPrepaidCheque] = useState(initial.prepaidCheque || { cheque_number: '', cheque_date: todayInputDate(), cheque_bank_name: '' });
  const [recipientName, setRecipientName] = useState(initial.recipientName || document?.recipient_name || '');
  const [deliveryPhone, setDeliveryPhone] = useState(initial.deliveryPhone || document?.delivery_phone || '');
  const [deliveryAddress, setDeliveryAddress] = useState(initial.deliveryAddress || document?.delivery_address || '');
  const [deliveryService, setDeliveryService] = useState(initial.deliveryService || document?.delivery_service || '');
  const [trackingNumber, setTrackingNumber] = useState(initial.trackingNumber || document?.tracking_number || '');
  const [deliveryCharge, setDeliveryCharge] = useState(initial.deliveryCharge ?? document?.delivery_charge ?? 0);
  const [deliveryFeeMode, setDeliveryFeeMode] = useState(initial.deliveryFeeMode || document?.delivery_fee_mode || 'deduct_on_settlement');
  const [codCollectAmount, setCodCollectAmount] = useState(initial.codCollectAmount ?? document?.cod_collect_amount ?? '');
  const [notes, setNotes] = useState(initial.notes || document?.notes || '');
  const [lines, setLines] = useState(useDraft && Array.isArray(initial.lines) && initial.lines.length ? initial.lines : []);
  const [productSearch, setProductSearch] = useState('');
  const { rows: products, loading: searchLoading, error: searchError } = useCatalogSearch({ query: productSearch });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [stockMessage, setStockMessage] = useState('');

  const total = lines.reduce((sum, line) => sum + codLineTotal(line), 0);
  const prepaidMethod = paymentMethods.find((method) => method.id === prepaidPaymentMethodId);
  const prepaidItemsLocked = isEditing && paymentMode === 'prepaid';

  useEffect(() => {
    if (isEditing && !lines.length) loadCodItems();
    loadPrepaidPaymentMethods();
    if (documentNo) onNumberReady?.(documentNo);
  }, []);

  useEffect(() => {
    if (!tabId) return;
    window.localStorage.setItem(documentDraftKey(tabId), JSON.stringify({
      documentType: 'cod_order', editDocumentId: document?.id || '', documentNo, documentDate,
      orderSource, paymentMode, prepaidPaymentMethodId, prepaidCheque, recipientName, deliveryPhone, deliveryAddress, deliveryService,
      trackingNumber, deliveryCharge, deliveryFeeMode, codCollectAmount, notes, lines
    }));
  }, [tabId, document?.id, documentNo, documentDate, orderSource, paymentMode, prepaidPaymentMethodId, prepaidCheque, recipientName, deliveryPhone, deliveryAddress, deliveryService, trackingNumber, deliveryCharge, deliveryFeeMode, codCollectAmount, notes, lines]);

  useEffect(() => {
    const nextCollectAmount = paymentMode === 'prepaid' ? 0 : deliveryFeeMode === 'paid_on_handover' ? total + numberValue(deliveryCharge) : total;
    setCodCollectAmount(nextCollectAmount);
  }, [total, deliveryCharge, deliveryFeeMode, paymentMode]);

  async function loadPrepaidPaymentMethods() {
    const { data, error: methodError } = await supabase.from('payment_methods')
      .select('*')
      .eq('is_active', true).eq('is_paid_method', true).eq('affects_cashflow', true).order('name');
    if (methodError) { setError(methodError.message); return; }
    const ordered = sortPaymentMethods(data || []);
    setPaymentMethods(ordered);
    if (ordered.length) setPrepaidPaymentMethodId((current) => current || ordered[0].id);
  }

  async function loadCodItems() {
    const { data, error: itemError } = await supabase.from('document_items').select('*').eq('document_id', document.id).order('created_at');
    if (itemError) setError(itemError.message);
    else {
      const loaded = data || [];
      const productIds = [...new Set(loaded.map((item) => item.product_id).filter(Boolean))];
      const stockRes = productIds.length
        ? await supabase.from('product_stock_view').select('product_id, available_qty, track_inventory').in('product_id', productIds)
        : { data: [], error: null };
      if (stockRes.error) {
        setError(stockRes.error.message);
        return;
      }
      const stockMap = new Map((stockRes.data || []).map((row) => [row.product_id, row]));
      setLines(loaded.map((item) => {
        const stock = stockMap.get(item.product_id);
        const trackInventory = stock?.track_inventory !== false;
        return {
          ...item,
          id: item.id || createClientId(),
          track_inventory: trackInventory,
          max_available_qty: trackInventory ? numberValue(stock?.available_qty) + (document?.cod_stock_reserved ? numberValue(item.qty) : 0) : null
        };
      }));
    }
  }

  function addCodProduct(product) {
    if (prepaidItemsLocked) return;
    const trackInventory = product.track_inventory !== false;
    const availableQty = Math.max(numberValue(product.available_qty), 0);
    if (trackInventory && availableQty <= 0) {
      setStockMessage(`${product.item_code || product.name} has no available stock.`);
      return;
    }
    setLines((current) => {
      const existing = current.find((line) => line.product_id === product.product_id);
      if (existing) {
        if (existing.track_inventory === false) {
          return current.map((line) => line.id === existing.id ? { ...line, qty: numberValue(line.qty) + 1 } : line);
        }
        const maxQty = numberValue(existing.max_available_qty, availableQty);
        const nextQty = Math.min(numberValue(existing.qty) + 1, maxQty);
        if (nextQty === numberValue(existing.qty)) setStockMessage(`${product.item_code || product.name}: maximum available quantity is ${maxQty}.`);
        return current.map((line) => line.id === existing.id ? { ...line, qty: nextQty } : line);
      }
      return [...current, {
        ...emptyCodLine(),
        product_id: product.product_id,
        item_code: product.item_code || '',
        description: product.name || '',
        unit_price: numberValue(product.selling_price),
        unit_cost: numberValue(product.avg_cost),
        track_inventory: trackInventory,
        max_available_qty: trackInventory ? availableQty : null,
        line_total: numberValue(product.selling_price)
      }];
    });
  }

  function updateCodLine(lineId, patch) {
    setLines((current) => current.map((line) => {
      if (line.id !== lineId) return line;
      if (line.track_inventory !== false && Object.prototype.hasOwnProperty.call(patch, 'qty')) {
        const maxQty = numberValue(line.max_available_qty, numberValue(line.qty));
        if (numberValue(patch.qty) > maxQty) {
          setStockMessage(`${line.item_code || line.description}: quantity limited to available stock (${maxQty}).`);
          return { ...line, ...patch, qty: maxQty };
        }
      }
      return { ...line, ...patch };
    }));
  }

  async function saveCodOrder(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    const validLines = lines.filter((line) => line.product_id && numberValue(line.qty) > 0);
    if (!validLines.length) {
      setError('Add at least one product to the delivery order.');
      setBusy(false);
      return;
    }
    if (!isEditing && paymentMode === 'prepaid' && !prepaidMethod) {
      setError('Select the payment method used for this prepaid delivery.');
      setBusy(false);
      return;
    }
    if (!isEditing && paymentMode === 'prepaid' && prepaidMethod?.requires_cheque_details && (!prepaidCheque.cheque_number.trim() || !prepaidCheque.cheque_date)) {
      setError('Enter the cheque number and cheque date.');
      setBusy(false);
      return;
    }
    const header = {
      document_no: documentNo.trim(), document_date: documentDate, order_source: orderSource,
      delivery_payment_mode: paymentMode,
      recipient_name: recipientName, delivery_phone: deliveryPhone,
      delivery_address: deliveryAddress, delivery_service: deliveryService, tracking_number: trackingNumber,
      delivery_charge: numberValue(deliveryCharge), delivery_fee_mode: paymentMode === 'prepaid' ? 'paid_on_handover' : deliveryFeeMode,
      cod_collect_amount: codCollectAmount === '' ? total : numberValue(codCollectAmount), notes
    };
    const itemPayload = validLines.map((line) => ({
      product_id: line.product_id, item_code: line.item_code, description: line.description,
      qty: numberValue(line.qty), unit_price: numberValue(line.unit_price), unit_cost: numberValue(line.unit_cost),
      discount_type: numberValue(line.discount_value) ? line.discount_type : 'none',
      discount_value: numberValue(line.discount_value), line_total: codLineTotal(line)
    }));
    const paymentPayload = paymentMode === 'prepaid' && !isEditing ? [{
      source_line_id: createClientId(), payment_method_id: prepaidMethod.id, payment_method_name: prepaidMethod.name,
      amount: total, direction: 'in', cheque_number: prepaidCheque.cheque_number || null,
      cheque_date: prepaidCheque.cheque_date || null, cheque_bank_name: prepaidCheque.cheque_bank_name || null
    }] : [];
    const rpcName = isEditing ? 'replace_delivery_order_v66' : 'save_delivery_order_v66';
    const args = isEditing
      ? { p_document_id: document.id, p_header: header, p_items: itemPayload }
      : { p_header: header, p_items: itemPayload, p_payments: paymentPayload };
    const { data, error: saveError } = await supabase.rpc(rpcName, args);
    setBusy(false);
    if (saveError) {
      const migrationMissing = /save_delivery_order_v66|replace_delivery_order_v66|schema cache|could not find the function/i.test(saveError.message || '');
      setError(`${saveError.message}${migrationMissing ? '. Run migration 066_delivery_orders_prepaid.sql in Supabase.' : ''}`);
      return;
    }
    if (tabId) window.localStorage.removeItem(documentDraftKey(tabId));
    onNumberReady?.(data?.document_no || documentNo);
    onSaved?.(data);
  }

  return (
    <div className="document-form-panel cod-order-form">
      <SavingOverlay active={busy} />
      <div className="section-title-row cod-form-title-row">
        <div>
          <h3>{isEditing ? `Edit Delivery Order ${documentNo}` : 'New Delivery Order'}</h3>
          <p>{paymentMode === 'prepaid' ? 'Payment and the linked sales invoice are created immediately; delivery completion will not charge the customer again.' : 'COD reserves stock now and creates the sales invoice only when courier payment is received.'}</p>
        </div>
        <button type="button" className="secondary-button" onClick={onClose}>Close</button>
      </div>
      {error && <div className="error-box">{error}</div>}
      {stockMessage && <div className="notice stock-limit-notice">{stockMessage}</div>}
      <form onSubmit={saveCodOrder}>
        <div className="purchase-form-grid cod-header-grid">
          <label>Order number<input value={documentNo} placeholder="Assigned on save" onChange={(e) => setDocumentNo(e.target.value)} /></label>
          <label>Order date<input type="date" value={documentDate} onChange={(e) => setDocumentDate(e.target.value)} /></label>
          <label>Order source<select value={orderSource} onChange={(e) => setOrderSource(e.target.value)}><option>WhatsApp</option><option>Phone call</option><option>Facebook</option><option>Website</option><option>Other</option></select></label>
          <div className="cod-auto-staff-note"><span>Order placed by</span><strong>Active POS staff · recorded automatically</strong></div>
          <label>Payment mode<select value={paymentMode} disabled={isEditing} onChange={(e) => setPaymentMode(e.target.value)}><option value="cod">COD · collect on delivery</option><option value="prepaid">Prepaid · already received</option></select></label>
          {paymentMode === 'prepaid' && !isEditing && <label>Payment method<select value={prepaidPaymentMethodId} onChange={(e) => setPrepaidPaymentMethodId(e.target.value)} required><option value="">Select payment method</option>{paymentMethods.map((method) => <option key={method.id} value={method.id}>{method.name}</option>)}</select><small>The full order total is recorded on the sales invoice.</small></label>}
          {paymentMode === 'prepaid' && isEditing && <div className="cod-auto-staff-note prepaid"><span>Sales invoice</span><strong>Already created · product and payment lines are locked</strong></div>}
          {paymentMode === 'prepaid' && !isEditing && prepaidMethod?.requires_cheque_details && <><label>Cheque number<input value={prepaidCheque.cheque_number} onChange={(e) => setPrepaidCheque({ ...prepaidCheque, cheque_number: e.target.value })} required /></label><label>Cheque date<input type="date" value={prepaidCheque.cheque_date} onChange={(e) => setPrepaidCheque({ ...prepaidCheque, cheque_date: e.target.value })} required /></label><label>Cheque bank<input value={prepaidCheque.cheque_bank_name} onChange={(e) => setPrepaidCheque({ ...prepaidCheque, cheque_bank_name: e.target.value })} /></label></>}
          <label>Customer / recipient<input value={recipientName} onChange={(e) => setRecipientName(e.target.value)} required /></label>
          <label>Contact number<input value={deliveryPhone} onChange={(e) => setDeliveryPhone(e.target.value)} required /></label>
          <label className="wide-field">Delivery address<textarea value={deliveryAddress} onChange={(e) => setDeliveryAddress(e.target.value)} required /></label>
          <label>Delivery service<select value={deliveryService} onChange={(e) => setDeliveryService(e.target.value)}><option value="">Select later</option><option value="SLPOST">SLPOST</option><option value="Pronto">Pronto</option></select></label>
          <label>Tracking number<input value={trackingNumber} placeholder="Add after dispatch" onChange={(e) => setTrackingNumber(e.target.value)} /></label>
          <label>Courier delivery charge<input type="number" step="0.01" value={deliveryCharge} onChange={(e) => setDeliveryCharge(e.target.value)} /></label>
          {paymentMode === 'cod' && <label>Delivery fee handling<select value={deliveryFeeMode} onChange={(e) => setDeliveryFeeMode(e.target.value)}><option value="deduct_on_settlement">Deduct when COD settles</option><option value="paid_on_handover">Pay when handed to courier</option></select></label>}
          {paymentMode === 'cod' && <label>COD amount to collect<input type="number" step="0.01" value={codCollectAmount} readOnly /><small>{deliveryFeeMode === 'paid_on_handover' ? 'Order total + courier charge' : 'Order total; courier charge is deducted at settlement'}</small></label>}
          <label className="wide-field">Notes<textarea value={notes} onChange={(e) => setNotes(e.target.value)} /></label>
        </div>

        {!prepaidItemsLocked && <div className="cod-product-picker panel-card">
          <input value={productSearch} onChange={(e) => setProductSearch(e.target.value)} placeholder="Search product code, name, or barcode" />
          <SearchStatus loading={searchLoading} error={searchError} rows={products} />
          <div className="cod-product-results">
            {products.map((product) => { const trackInventory = product.track_inventory !== false; return <button type="button" key={product.product_id} className={`${!trackInventory ? 'non-stock-result' : ''} ${productOriginClass(product)}`} disabled={trackInventory && numberValue(product.available_qty) <= 0} onClick={() => addCodProduct(product)}><strong>{product.item_code}</strong><span>{product.name}</span><ProductOriginBadges product={product} compact /><small>{money(product.selling_price)} | {trackInventory ? `Available: ${numberValue(product.available_qty)}` : 'Non-stock · Always available'}</small></button>; })}
          </div>
        </div>}
        {prepaidItemsLocked && <div className="notice">This prepaid delivery already has a linked sales invoice. You can correct its address and courier details here; use the invoice/return workflow for product or payment corrections.</div>}

        <div className="table-wrap cod-lines-table">
          <table>
            <thead><tr><th>Code</th><th>Product</th><th>Qty</th><th>Price</th><th>Discount</th><th>Type</th><th>Total</th><th></th></tr></thead>
            <tbody>
              {lines.map((line) => <tr key={line.id}>
                <td>{line.item_code}</td><td>{line.description}</td>
                <td><input type="number" disabled={prepaidItemsLocked} min="0.001" max={line.track_inventory === false ? undefined : line.max_available_qty || undefined} step="0.001" value={line.qty} onChange={(e) => updateCodLine(line.id, { qty: e.target.value })} /><small>{line.track_inventory === false ? 'No stock limit' : `Max ${numberValue(line.max_available_qty, line.qty)}`}</small></td>
                <td><input type="number" disabled={prepaidItemsLocked} step="0.01" value={line.unit_price} onChange={(e) => updateCodLine(line.id, { unit_price: e.target.value })} /></td>
                <td><input type="number" disabled={prepaidItemsLocked} step="0.01" value={line.discount_value || 0} onChange={(e) => updateCodLine(line.id, { discount_value: e.target.value })} /></td>
                <td><select disabled={prepaidItemsLocked} value={line.discount_type || 'none'} onChange={(e) => updateCodLine(line.id, { discount_type: e.target.value })}><option value="none">None</option><option value="amount">Amount</option><option value="percent">Percent</option></select></td>
                <td>{money(codLineTotal(line))}</td>
                <td><button type="button" className="link-button" disabled={prepaidItemsLocked} onClick={() => setLines((current) => current.filter((item) => item.id !== line.id))}>Remove</button></td>
              </tr>)}
              {!lines.length && <EmptyRow colSpan={8} text="Add products to this delivery order." />}
            </tbody>
          </table>
        </div>
        <div className="cod-form-footer"><strong>Order total: {money(total)}</strong><strong>{paymentMode === 'prepaid' ? `Paid now: ${money(total)}` : `COD to collect: ${money(codCollectAmount === '' ? total : codCollectAmount)}`}</strong><button className="primary-button" disabled={busy}>{busy ? 'Saving...' : isEditing ? 'Save Delivery Changes' : paymentMode === 'prepaid' ? 'Save Prepaid Delivery & Invoice' : 'Save COD Delivery'}</button></div>
      </form>
    </div>
  );
}

function CodOrdersPage() {
  const [orders, setOrders] = useState([]);
  const [selected, setSelected] = useState(null);
  const [items, setItems] = useState([]);
  const [companySettings, setCompanySettings] = useState(DEFAULT_COMPANY_SETTINGS);
  const [staff, setStaff] = useState([]);
  const [paymentMethods, setPaymentMethods] = useState([]);
  const [filters, setFilters] = useState({ search: '', status: 'active' });
  const [labelSelection, setLabelSelection] = useState([]);
  const [formMode, setFormMode] = useState('');
  const [showWorkflow, setShowWorkflow] = useState(false);
  const [action, setAction] = useState({ tracking: '', service: '', paymentMethodId: '', feePaidNow: 0, receivedAmount: 0, returnReason: '', returnFee: 0 });
  const [busy, setBusy] = useState(false);
  const [checkingTracking, setCheckingTracking] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    loadCodOrders();
    loadCodLookups();
    fetchCompanySettings().then(setCompanySettings).catch(() => {});
  }, []);

  useRealtimeRefresh(['documents', 'document_items', 'stock_balances'], () => {
    loadCodOrders();
    if (selected?.id) loadSelectedCodItems(selected.id);
  });
  useRealtimeRefresh(['payment_methods'], loadCodLookups);
  useRealtimeRefresh(['company_settings'], () => fetchCompanySettings().then(setCompanySettings).catch(() => {}));

  async function loadCodLookups() {
    const [staffRes, paymentRes] = await Promise.all([
      supabase.from('staff_directory_v38').select('id, full_name, is_active').order('full_name'),
      supabase.from('payment_methods').select('*').eq('is_active', true).eq('is_paid_method', true).eq('affects_cashflow', true).order('name')
    ]);
    if (!staffRes.error) setStaff(staffRes.data || []);
    if (!paymentRes.error) {
      const ordered = sortPaymentMethods(paymentRes.data || []);
      setPaymentMethods(ordered);
      if (ordered[0]) setAction((current) => ({ ...current, paymentMethodId: current.paymentMethodId || ordered[0].id }));
    }
  }

  async function loadCodOrders() {
    setError('');
    const { data, error: loadError } = await supabase.from('documents')
      .select('id, document_no, document_type, status, total_amount, paid_amount, balance_amount, document_date, created_at, linked_document_id, payment_method_id, notes, order_source, order_taken_by, created_by_staff_id, updated_by_staff_id, recipient_name, delivery_phone, delivery_address, delivery_service, tracking_number, delivery_charge, delivery_charge_paid, delivery_fee_mode, delivery_payment_mode, cod_collect_amount, cod_received_amount, cod_stock_reserved, dispatched_at, delivered_at, settled_at, returned_at, return_reason, courier_status, courier_status_checked_at, courier_tracking_data')
      .eq('document_type', 'cod_order').order('created_at', { ascending: false }).limit(500);
    if (loadError) {
      const migrationMissing = /delivery_payment_mode|schema cache|column/i.test(loadError.message || '');
      setError(`${loadError.message}${migrationMissing ? '. Run migration 066_delivery_orders_prepaid.sql in Supabase.' : ''}`);
    }
    else {
      setOrders(data || []);
      setSelected((current) => current ? (data || []).find((row) => row.id === current.id) || null : null);
      setLabelSelection((current) => current.filter((id) => (data || []).some((row) => row.id === id)));
    }
  }

  async function selectCodOrder(order) {
    setSelected(order);
    setItems([]);
    setShowWorkflow(false);
    setMessage('');
    setError('');
    const remainingFee = Math.max(numberValue(order.delivery_charge) - numberValue(order.delivery_charge_paid), 0);
    setAction((current) => ({
      ...current,
      tracking: order.tracking_number || '',
      service: order.delivery_service || '',
      feePaidNow: order.delivery_fee_mode === 'paid_on_handover' ? remainingFee : 0,
      receivedAmount: Math.max(numberValue(order.cod_collect_amount || order.total_amount) - remainingFee, 0),
      returnReason: '',
      returnFee: numberValue(order.delivery_charge)
    }));
    await loadSelectedCodItems(order.id);
  }

  async function loadSelectedCodItems(documentId) {
    const { data, error: itemError } = await supabase.from('document_items').select('*').eq('document_id', documentId).order('created_at');
    if (itemError) setError(itemError.message); else setItems(data || []);
  }

  async function runStatus(status) {
    if (!selected) return;
    if (status === 'cancelled' && !window.confirm(`Cancel delivery ${selected.document_no}?${selected.delivery_payment_mode === 'prepaid' ? ' Its linked paid sales invoice will remain unchanged.' : ' Its reserved stock will be released.'}`)) return;
    setBusy(true); setError(''); setMessage('');
    const feeNow = status === 'dispatched' ? numberValue(action.feePaidNow) : 0;
    const { error: statusError } = await supabase.rpc('update_delivery_order_status_v66', {
      p_document_id: selected.id, p_status: status, p_tracking_number: action.tracking || null,
      p_delivery_service: action.service || null, p_payment_method_id: feeNow > 0 ? action.paymentMethodId : null,
      p_delivery_fee_paid_now: feeNow
    });
    setBusy(false);
    if (statusError) {
      const migrationMissing = /update_delivery_order_status_v66|schema cache|could not find the function/i.test(statusError.message || '');
      setError(`${statusError.message}${migrationMissing ? '. Run migration 066_delivery_orders_prepaid.sql in Supabase.' : ''}`);
    }
    else {
      if (feeNow > 0) setAction((current) => ({ ...current, feePaidNow: 0, receivedAmount: numberValue(current.receivedAmount) + feeNow }));
      setMessage(status === 'dispatched'
        ? `${selected.document_no}: ${codStatusLabel(status)}. The WhatsApp dispatch notice is ready.`
        : `${selected.document_no}: ${codStatusLabel(status)}.`);
      await loadCodOrders();
    }
  }

  function shareCodDispatchNotice() {
    if (!selected) return;
    setError('');
    try {
      openWhatsAppTextMessage(codDispatchWhatsAppMessage(selected, items, companySettings));
      setMessage('WhatsApp opened with the dispatch message. Choose the customer and send it.');
    } catch (shareError) {
      setError(shareError.message || String(shareError));
    }
  }

  async function settleOrder() {
    if (!selected || !window.confirm(`Mark payment received and convert ${selected.document_no} to a sales invoice?`)) return;
    setBusy(true); setError(''); setMessage('');
    const { data, error: settleError } = await supabase.rpc('settle_cod_order_v24', {
      p_document_id: selected.id, p_payment_method_id: action.paymentMethodId,
      p_amount_received: numberValue(action.receivedAmount), p_notes: null
    });
    setBusy(false);
    if (settleError) setError(settleError.message);
    else { setMessage(`Payment received. Sales invoice ${data?.invoice_no || ''} created.`); await loadCodOrders(); }
  }

  async function returnOrder() {
    if (!selected || !window.confirm(`Mark ${selected.document_no} returned?${selected.delivery_payment_mode === 'prepaid' ? ' Process any product return or refund separately from its linked sales invoice.' : ' Reserved stock will be released.'}`)) return;
    setBusy(true); setError(''); setMessage('');
    const remainingFee = Math.max(numberValue(action.returnFee) - numberValue(selected.delivery_charge_paid), 0);
    const { error: returnError } = await supabase.rpc('return_delivery_order_v66', {
      p_document_id: selected.id, p_return_reason: action.returnReason || null,
      p_payment_method_id: remainingFee > 0 ? action.paymentMethodId : null,
      p_delivery_fee_charge: numberValue(action.returnFee)
    });
    setBusy(false);
    if (returnError) {
      const migrationMissing = /return_delivery_order_v66|schema cache|could not find the function/i.test(returnError.message || '');
      setError(`${returnError.message}${migrationMissing ? '. Run migration 066_delivery_orders_prepaid.sql in Supabase, then refresh.' : ''}`);
    }
    else { setMessage(`${selected.document_no} marked returned.${selected.delivery_payment_mode === 'prepaid' ? ' Its paid sales invoice was not changed.' : ' Stock reservation released.'}`); await loadCodOrders(); }
  }

  async function deleteCodOrder() {
    if (!selected) return;
    if (!window.confirm(`Permanently delete ${selected.document_no}? Reserved stock will be released. This cannot be undone.`)) return;
    setBusy(true); setError(''); setMessage('');
    const deletedNo = selected.document_no;
    const { error: deleteError } = await supabase.rpc('delete_cod_order_v33', { p_document_id: selected.id });
    setBusy(false);
    if (deleteError) {
      setError(`${deleteError.message}. If the function is missing, run 033_inventory_documents_cod_delete.sql in Supabase.`);
      return;
    }
    setSelected(null);
    setItems([]);
    setMessage(`${deletedNo} deleted and its reserved stock released.`);
    await loadCodOrders();
  }

  async function checkCourierStatus() {
    if (!selected) return;
    const service = String(action.service || selected.delivery_service || '').trim().toUpperCase();
    const trackingNumber = String(action.tracking || selected.tracking_number || '').trim().toUpperCase();
    if (service !== 'SLPOST') { setError('Automatic tracking is currently available only for SLPOST.'); return; }
    if (!trackingNumber) { setError('Add the SLPOST tracking number first.'); return; }

    setCheckingTracking(true); setError(''); setMessage('');
    try {
      const { data, error: trackingError } = await supabase.functions.invoke('track-slpost', {
        body: { trackingNumber }
      });
      if (trackingError) {
        let functionMessage = '';
        try {
          const details = await trackingError.context?.json();
          functionMessage = details?.error || '';
        } catch {
          functionMessage = '';
        }
        throw new Error(functionMessage || trackingError.message);
      }
      if (!data?.status) throw new Error(data?.error || 'SLPOST did not return a tracking status.');

      const { data: recorded, error: recordError } = await supabase.rpc('record_cod_tracking_v25', {
        p_document_id: selected.id,
        p_tracking_number: trackingNumber,
        p_courier_status: data.status,
        p_tracking_payload: data
      });
      if (recordError) throw recordError;

      setAction((current) => ({ ...current, tracking: trackingNumber, service: 'SLPOST' }));
      setMessage(`SLPOST status: ${data.status}.${recorded?.workflow_status === 'awaiting_settlement' ? ' COD order moved to Awaiting Payment.' : recorded?.workflow_status === 'delivered' ? ' Prepaid delivery marked Delivered.' : ''}`);
      await loadCodOrders();
    } catch (err) {
      setError(err.message || String(err));
    } finally {
      setCheckingTracking(false);
    }
  }

  const activeStatuses = ['awaiting_packing', 'packed', 'dispatched', 'awaiting_settlement'];
  const filtered = orders.filter((order) => {
    if (filters.status === 'active' && !activeStatuses.includes(order.status)) return false;
    if (filters.status !== 'all' && filters.status !== 'active' && order.status !== filters.status) return false;
    const clean = filters.search.trim().toLowerCase();
    if (clean && !`${order.document_no} ${order.recipient_name} ${order.delivery_phone} ${order.delivery_address} ${order.delivery_service} ${order.tracking_number}`.toLowerCase().includes(clean)) return false;
    return true;
  });
  const pendingLabelOrders = filtered.filter((order) => ['awaiting_packing', 'packed'].includes(order.status));
  const selectedLabelOrders = orders.filter((order) => labelSelection.includes(order.id));
  function toggleLabelOrder(orderId) {
    setLabelSelection((current) => current.includes(orderId) ? current.filter((id) => id !== orderId) : [...current, orderId]);
  }
  function selectPendingLabels() {
    const ids = pendingLabelOrders.map((order) => order.id);
    setLabelSelection(ids);
    if (!ids.length) setMessage('No awaiting-packing or packed orders match the current filters.');
  }
  function printSelectedLabels() {
    if (!selectedLabelOrders.length) { setError('Select at least one delivery order to print labels.'); return; }
    setError('');
    printCodLabels(selectedLabelOrders, companySettings);
  }
  async function printSelectedDeliveryBill() {
    if (!selected) return;
    if (selected.delivery_payment_mode !== 'prepaid' || !selected.linked_document_id) {
      printCodDocument(selected, items, 'bill', companySettings);
      return;
    }
    const popup = window.open('', '_blank', 'width=920,height=980');
    if (!popup) { setError('Allow pop-ups for this site to print the linked sales invoice.'); return; }
    popup.document.write('<!doctype html><title>Preparing invoice</title><body style="font-family:Arial;padding:30px">Preparing sales invoice…</body>');
    const [documentRes, itemRes, flowRes] = await Promise.all([
      supabase.from('documents').select('*').eq('id', selected.linked_document_id).single(),
      supabase.from('document_items').select('*').eq('document_id', selected.linked_document_id).order('created_at'),
      supabase.from('cashflow_entries').select('*, payment_methods(name)').eq('document_id', selected.linked_document_id).order('created_at')
    ]);
    const printError = documentRes.error || itemRes.error || flowRes.error;
    if (printError) { popup.close(); setError(printError.message); return; }
    await printAccountingDocument(documentRes.data, itemRes.data || [], flowRes.data || [], companySettings, { popup });
  }
  const staffMap = new Map(staff.map((row) => [row.id, row.full_name]));
  const canAct = selected && !['converted', 'delivered', 'returned', 'cancelled'].includes(selected.status);
  const nextStatusAction = selected ? {
    awaiting_packing: { status: 'packed', label: 'Mark Packed' },
    packed: { status: 'dispatched', label: 'Mark Dispatched' },
    dispatched: selected.delivery_payment_mode === 'prepaid'
      ? { status: 'delivered', label: 'Mark Delivered' }
      : { status: 'awaiting_settlement', label: 'Mark Delivered / Awaiting Payment' }
  }[selected.status] : null;
  const canSettle = selected?.delivery_payment_mode !== 'prepaid' && selected?.status === 'awaiting_settlement';
  const canReturn = ['dispatched', 'awaiting_settlement'].includes(selected?.status);
  const canCancel = ['awaiting_packing', 'packed'].includes(selected?.status);
  const canDelete = selected && ['awaiting_packing', 'packed', 'cancelled'].includes(selected.status) && !selected.linked_document_id && numberValue(selected.delivery_charge_paid) === 0;
  const canShareDispatch = selected && !['returned', 'cancelled'].includes(selected.status)
    && (Boolean(selected.dispatched_at) || ['dispatched', 'delivered', 'awaiting_settlement', 'converted'].includes(selected.status));

  if (formMode) return <section className="page-section"><CodOrderForm document={formMode === 'edit' ? selected : null} onClose={() => setFormMode('')} onSaved={async (saved) => { setFormMode(''); await loadCodOrders(); setMessage(saved?.delivery_payment_mode === 'prepaid' ? `Prepaid delivery saved. Sales invoice ${saved?.invoice_no || ''} created.` : 'COD delivery saved and stock reserved.'); }} /></section>;

  return (
    <section className="page-section cod-orders-page">
      <div className="section-title-row"><div><h3>Delivery Order Queue</h3><p>Manage COD and prepaid courier orders together, including packing, dispatch, tracking, labels, and sales invoices.</p></div></div>
      {message && <div className="notice">{message}</div>}{error && <div className="error-box">{error}</div>}
      <div className="action-toolbar cod-order-toolbar">
        <button className="toolbar-button bright" onClick={() => setFormMode('new')}><span>＋</span>New Order</button>
        <button className="toolbar-button" disabled={!selected || !canAct} onClick={() => setFormMode('edit')}><span>✎</span>Edit</button>
        <button className="toolbar-button" disabled={!selected} onClick={() => printCodDocument(selected, items, 'label', companySettings)}><span>▣</span>Print Label</button>
        <button className="toolbar-button" disabled={!selected} onClick={printSelectedDeliveryBill}><span>▤</span>{selected?.delivery_payment_mode === 'prepaid' ? 'Print Invoice' : 'Print Bill'}</button>
        <button className="toolbar-button whatsapp-document-button" disabled={!canShareDispatch} title={canShareDispatch ? 'Send a dispatch notice through WhatsApp' : 'Available after the order is marked dispatched'} onClick={shareCodDispatchNotice}><span><WhatsAppIcon /></span>WhatsApp Dispatch</button>
        <button className="toolbar-button" disabled={!selected} onClick={() => openCourierTracking(action.service || selected?.delivery_service)}><span>⌕</span>Open Tracking</button>
        <button className={`toolbar-button ${showWorkflow ? 'bright' : ''}`} disabled={!canAct} onClick={() => setShowWorkflow((current) => !current)}><span>⚙</span>{showWorkflow ? 'Hide Workflow' : 'Update / Workflow'}</button>
        {canCancel && <button className="toolbar-button" disabled={busy} onClick={() => runStatus('cancelled')}><span>×</span>Cancel</button>}
        {canDelete && <button className="toolbar-button danger-toolbar-button" disabled={busy} onClick={deleteCodOrder}><span>▥</span>Delete</button>}
      </div>
      <div className="cod-queue-stats"><StatCard label="Awaiting packing" value={orders.filter((row) => row.status === 'awaiting_packing').length} /><StatCard label="Packed" value={orders.filter((row) => row.status === 'packed').length} /><StatCard label="Dispatched" value={orders.filter((row) => row.status === 'dispatched').length} /><StatCard label="Awaiting COD payment" value={orders.filter((row) => row.status === 'awaiting_settlement').length} /></div>
      <div className="panel-card cod-filter-row"><input value={filters.search} onChange={(e) => setFilters({ ...filters, search: e.target.value })} placeholder="Search order, customer, phone, address, courier, tracking" /><select value={filters.status} onChange={(e) => setFilters({ ...filters, status: e.target.value })}><option value="active">All active orders</option><option value="all">All orders</option><option value="awaiting_packing">Awaiting packing</option><option value="packed">Packed</option><option value="dispatched">Dispatched</option><option value="delivered">Delivered prepaid</option><option value="awaiting_settlement">Awaiting COD payment</option><option value="converted">COD paid / Converted</option><option value="returned">Returned</option><option value="cancelled">Cancelled</option></select><button className="secondary-button" onClick={loadCodOrders}>Refresh</button></div>
      <div className="panel-card cod-label-batch-bar"><div><strong>Batch address labels</strong><span>Three clean FROM/TO address labels are arranged on each A5 sheet.</span></div><div><button className="secondary-button" onClick={selectPendingLabels}>Select Pending</button><button className="secondary-button" disabled={!labelSelection.length} onClick={() => setLabelSelection([])}>Clear</button><button className="primary-button" disabled={!labelSelection.length} onClick={printSelectedLabels}>Print Selected ({labelSelection.length})</button></div></div>
      <div className="cod-queue-layout">
        <div className="panel-card table-wrap"><table><thead><tr><th className="cod-label-select-column">Label</th><th>Order</th><th>Payment</th><th>Status</th><th>Customer</th><th>Phone</th><th>Source</th><th>Placed by</th><th>Courier</th><th>Tracking</th><th>Value</th></tr></thead><tbody>{filtered.map((order) => <tr key={order.id} className={selected?.id === order.id ? 'selected-row' : ''} onClick={() => selectCodOrder(order)}><td className="cod-label-select-column"><input type="checkbox" aria-label={`Select label ${order.document_no}`} checked={labelSelection.includes(order.id)} onClick={(event) => event.stopPropagation()} onChange={() => toggleLabelOrder(order.id)} /></td><td>{order.document_no}</td><td><span className={`status-pill ${order.delivery_payment_mode === 'prepaid' ? 'active' : ''}`}>{order.delivery_payment_mode === 'prepaid' ? 'Prepaid' : 'COD'}</span></td><td>{codStatusLabel(order.status)}</td><td>{order.recipient_name}</td><td>{order.delivery_phone}</td><td>{order.order_source || '-'}</td><td>{staffMap.get(order.order_taken_by || order.created_by_staff_id) || '-'}</td><td>{order.delivery_service || '-'}</td><td>{order.tracking_number || '-'}</td><td>{money(order.total_amount)}</td></tr>)}{!filtered.length && <EmptyRow colSpan={11} text="No delivery orders match this filter." />}</tbody></table></div>
        <section className="panel-card cod-action-panel">
          {!selected && <div className="muted-box">Select an order to view items and actions.</div>}
          {selected && <>
            <div className="cod-selected-header"><div><h3>{selected.document_no}</h3><strong>{selected.recipient_name}</strong><span>{selected.delivery_phone}</span><p>{selected.delivery_address}</p></div><div className="cod-selected-summary"><span>Order status</span><strong>{codStatusLabel(selected.status)}</strong><span>Payment</span><strong>{selected.delivery_payment_mode === 'prepaid' ? `Prepaid · ${money(selected.total_amount)}` : `COD · ${money(selected.cod_collect_amount || selected.total_amount)}`}</strong></div></div>
            <div className="cod-order-detail-grid"><div><span>Placed by</span><strong>{staffMap.get(selected.order_taken_by || selected.created_by_staff_id) || 'Not recorded'}</strong></div><div><span>Order source</span><strong>{selected.order_source || '-'}</strong></div><div><span>Order date</span><strong>{fmtDate(selected.document_date || selected.created_at)}</strong></div><div><span>Courier</span><strong>{selected.delivery_service || 'Not selected'}</strong></div><div><span>Tracking</span><strong>{selected.tracking_number || 'Not assigned'}</strong></div><div><span>Delivery charge</span><strong>{money(selected.delivery_charge)}</strong></div>{selected.notes && <div className="wide"><span>Notes</span><strong>{selected.notes}</strong></div>}</div>
            <div className="cod-selected-items"><h4>Items in this order</h4><div className="table-wrap"><table><thead><tr><th>Code</th><th>Item</th><th>Qty</th><th>Unit price</th><th>Total</th></tr></thead><tbody>{items.map((item) => <tr key={item.id}><td>{item.item_code}</td><td>{item.description}</td><td>{Number(item.qty)}</td><td>{money(item.unit_price)}</td><td>{money(numberValue(item.qty) * numberValue(item.unit_price))}</td></tr>)}{!items.length && <EmptyRow colSpan={5} text="No items found for this order." />}</tbody></table></div></div>
            {showWorkflow && canAct && <div className="cod-action-fields cod-workflow-panel">
              <div className="cod-operational-grid"><label>Delivery service<select value={action.service} onChange={(e) => setAction({ ...action, service: e.target.value })}><option value="">Select later</option><option value="SLPOST">SLPOST</option><option value="Pronto">Pronto</option></select></label><label>Tracking number <InfoTip text="Add this after dispatch when the courier assigns the tracking number." /><input value={action.tracking} onChange={(e) => setAction({ ...action, tracking: e.target.value })} /></label><label>Payment method<select value={action.paymentMethodId} onChange={(e) => setAction({ ...action, paymentMethodId: e.target.value })}>{paymentMethods.map((method) => <option key={method.id} value={method.id}>{method.name}</option>)}</select></label><label>Delivery fee paid at handover <InfoTip text="Enter only the delivery fee paid when the parcel is handed to the courier. Fees deducted later are handled during settlement or return." /><input type="number" step="0.01" disabled={selected.status !== 'packed'} value={action.feePaidNow} onChange={(e) => setAction({ ...action, feePaidNow: e.target.value })} /></label></div>
              <div className="cod-tracking-result"><div><span>Latest courier status <InfoTip text="SLPOST can be checked manually here. Scheduled checks update dispatched orders automatically after the tracking number is saved." /></span><strong>{selected.courier_status || 'Not checked'}</strong>{selected.courier_status_checked_at && <small>Checked {new Date(selected.courier_status_checked_at).toLocaleString()}</small>}</div><button className="secondary-button" disabled={checkingTracking || String(action.service || '').toUpperCase() !== 'SLPOST' || !String(action.tracking || '').trim()} onClick={checkCourierStatus}>{checkingTracking ? 'Checking...' : 'Check SLPOST Status'}</button></div>
              {selected.courier_tracking_data && <div className="cod-tracking-details"><div><span>Accepting office</span><strong>{selected.courier_tracking_data.acceptingPostOffice || '-'}</strong></div><div><span>Accepted</span><strong>{selected.courier_tracking_data.acceptedAt || '-'}</strong></div><div><span>Delivery office</span><strong>{selected.courier_tracking_data.deliveryPostOffice || '-'}</strong></div><div><span>Received</span><strong>{selected.courier_tracking_data.receivedAt || '-'}</strong></div>{(selected.courier_tracking_data.settledPostOffice || selected.courier_tracking_data.settledAt) && <><div><span>Settled office</span><strong>{selected.courier_tracking_data.settledPostOffice || '-'}</strong></div><div><span>Settled</span><strong>{selected.courier_tracking_data.settledAt || '-'}</strong></div></>}</div>}
              {nextStatusAction && <div className="cod-status-buttons"><button disabled={busy} onClick={() => runStatus(nextStatusAction.status)}>{nextStatusAction.label}</button></div>}
              {canSettle && <div className="cod-settle-box"><strong>Courier settlement</strong><label>Net amount received<input type="number" step="0.01" value={action.receivedAmount} onChange={(e) => setAction({ ...action, receivedAmount: e.target.value })} /></label><small>Expected net: COD amount minus any unpaid delivery charge.</small><button className="primary-button" disabled={busy} onClick={settleOrder}>Payment Received - Create Sale</button></div>}
              {canReturn && <div className="cod-return-box"><strong>Returned order</strong><label>Return delivery charge <InfoTip text="This courier charge is recorded as cash out when the returned parcel is marked." /><input type="number" step="0.01" value={action.returnFee} onChange={(e) => setAction({ ...action, returnFee: e.target.value })} /></label><label>Return reason<textarea value={action.returnReason} onChange={(e) => setAction({ ...action, returnReason: e.target.value })} /></label><button className="danger-button" disabled={busy} onClick={returnOrder}>Mark Returned</button></div>}
            </div>}
            {!canAct && <div className="notice">{codStatusLabel(selected.status)}{selected.linked_document_id ? ' - linked sales invoice created.' : ''}</div>}
          </>}
        </section>
      </div>
    </section>
  );
}

const PRODUCT_SEARCH_FIELDS = [
  { value: 'any', label: 'Any' },
  { value: 'code', label: 'SKU / Code' },
  { value: 'name', label: 'Name' },
  { value: 'barcode', label: 'Barcode' }
];

const PRODUCT_STATUS_OPTIONS = [
  { value: 'active', label: 'Active' },
  { value: 'inactive', label: 'Inactive' }
];

function emptyProductForm(categoryId = '') {
  return {
    id: null,
    name: '',
    is_wholesale_linked: false,
    wholesale_name: '',
    retail_display_name: '',
    category_id: categoryId === 'all' || categoryId === 'uncategorized' ? '' : categoryId,
    item_code: '',
    barcode: '',
    avg_cost: 0,
    markup: 0,
    selling_price: 0,
    min_stock_level: 1,
    warranty_months: 0,
    serial_required: false,
    track_inventory: true,
    inventory_ownership: 'owned',
    consignment_owner_id: '',
    consignment_unit_payout: 0,
    status: 'active'
  };
}

function numberValue(value, fallback = 0) {
  if (value === null || value === undefined || value === '') return fallback;
  const cleaned = String(value).replace(/,/g, '').replace(/LKR/gi, '').trim();
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function markupPercent(cost, price) {
  const c = numberValue(cost);
  const p = numberValue(price);
  if (c <= 0) return 0;
  return ((p - c) / c) * 100;
}

function priceFromMarkup(cost, markup) {
  const c = numberValue(cost);
  const m = numberValue(markup);
  const calculated = c + (c * m / 100);
  return calculated > 0 ? Math.ceil((calculated - 0.0000001) / 50) * 50 : 0;
}

function customerFacingItemDescription(description) {
  return String(description || '').replace(/^\[ASM-\d+\s+[^\]]+\]\s+/i, '');
}

function formatPercent(value) {
  return `${Number(value || 0).toLocaleString('en-LK', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`;
}

function normalizeHeader(value) {
  return String(value || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function firstCell(row, aliases) {
  const normalized = new Map(Object.keys(row).map((key) => [normalizeHeader(key), row[key]]));
  for (const alias of aliases) {
    const key = normalizeHeader(alias);
    if (normalized.has(key)) return normalized.get(key);
  }
  return '';
}

function importBoolean(value, fallback = false) {
  if (value === null || value === undefined || String(value).trim() === '') return fallback;
  return ['1', 'true', 'yes', 'y', 'on', 'enabled'].includes(String(value).trim().toLowerCase());
}

function aroniumCategoryPath(value) {
  const parts = String(value || '').split('/').map((part) => part.trim()).filter(Boolean);
  if (parts.length > 1 && /^items?\s*list\s*\d*$/i.test(parts[0])) parts.shift();
  return parts.join('/');
}

function chunkRows(rows, size = 150) {
  const chunks = [];
  for (let index = 0; index < rows.length; index += size) chunks.push(rows.slice(index, index + size));
  return chunks;
}

function csvEscape(value) {
  const text = value === null || value === undefined ? '' : String(value);
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function downloadTextFile(filename, content, mime = 'text/csv;charset=utf-8') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

function applySearchToProductQuery(query, searchBy, keyword) {
  const clean = keyword.trim();
  if (!clean) return query;
  const value = productSearchSeed(clean);
  if (searchBy === 'name') return query.ilike('name', `%${value}%`);
  if (searchBy === 'code') return query.ilike('item_code', `%${value}%`);
  if (searchBy === 'barcode') return query.ilike('barcode', `%${value}%`);
  return query.or(`item_code.ilike.%${value}%,name.ilike.%${value}%,barcode.ilike.%${value}%,brand_name.ilike.%${value}%,category_name.ilike.%${value}%`);
}

const PRODUCT_SEARCH_STOP_WORDS = new Set(['a', 'an', 'and', 'for', 'of', 'the', 'to', 'with']);

function normalizeProductSearch(value) {
  return String(value || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function productSearchTokens(value) {
  const words = normalizeProductSearch(value).split(/\s+/).filter(Boolean);
  const meaningful = words.filter((word) => !PRODUCT_SEARCH_STOP_WORDS.has(word));
  return [...new Set(meaningful.length ? meaningful : words)];
}

function productSearchSeed(value) {
  return productSearchTokens(value).sort((left, right) => right.length - left.length)[0] || normalizeProductSearch(value);
}

function tokenMatchesSearchText(text, token) {
  if (text.includes(token)) return true;
  return token.length > 4 && token.endsWith('s') && text.includes(token.slice(0, -1));
}

function productSearchScore(product, query, searchBy = 'any') {
  const phrase = normalizeProductSearch(query);
  if (!phrase) return 0;
  const tokens = productSearchTokens(query);
  const code = normalizeProductSearch(product.item_code || product.assembly_code);
  const barcode = normalizeProductSearch(product.barcode);
  const name = normalizeProductSearch(product.name || product.pos_name || product.custom_name);
  const brand = normalizeProductSearch(product.brand_name);
  const category = normalizeProductSearch(product.category_path || product.category_name);
  const compactQuery = phrase.replace(/\s/g, '');
  const compactCode = code.replace(/\s/g, '');
  const compactBarcode = barcode.replace(/\s/g, '');
  const fields = searchBy === 'code' ? [code] : searchBy === 'barcode' ? [barcode] : searchBy === 'name' ? [name] : [code, barcode, name, brand, category];
  const combined = fields.filter(Boolean).join(' ');

  if (!tokens.every((token) => tokenMatchesSearchText(combined, token))) return -1;
  if (compactBarcode && compactBarcode === compactQuery) return 120000;
  if (compactCode && compactCode === compactQuery) return 115000;

  let score = 30000;
  if (compactCode && compactCode.startsWith(compactQuery)) score += 50000;
  if (compactBarcode && compactBarcode.startsWith(compactQuery)) score += 48000;
  if (name === phrase) score += 45000;
  else if (name.startsWith(phrase)) score += 36000;
  else if (name.includes(phrase)) score += 28000;
  else if (combined.includes(phrase)) score += 18000;

  const nameWords = new Set(name.split(' ').filter(Boolean));
  const brandWords = new Set(brand.split(' ').filter(Boolean));
  const categoryWords = new Set(category.split(' ').filter(Boolean));
  tokens.forEach((token) => {
    if (code === token || barcode === token) score += 9000;
    else if (code.startsWith(token) || barcode.startsWith(token)) score += 6500;
    else if (code.includes(token) || barcode.includes(token)) score += 4500;
    if (nameWords.has(token)) score += 4200;
    else if (name.split(' ').some((word) => word.startsWith(token))) score += 2600;
    else if (name.includes(token)) score += 1400;
    if (brandWords.has(token)) score += 1800;
    if (categoryWords.has(token)) score += 1100;
  });

  return score - Math.min(name.length, 200);
}

function rankProductSearchResults(rows, query, searchBy = 'any') {
  if (!query.trim()) return rows;
  return rows
    .map((row) => ({ row, score: productSearchScore(row, query, searchBy) }))
    .filter((candidate) => candidate.score >= 0)
    .sort((left, right) => right.score - left.score || String(left.row.item_code || left.row.assembly_code || '').localeCompare(String(right.row.item_code || right.row.assembly_code || '')))
    .map((candidate) => candidate.row);
}

function categoryDisplayName(category) {
  return category?.path || category?.name || 'Uncategorized';
}

function categoryDepth(category) {
  return category?.path ? Math.max(category.path.split('/').length - 1, 0) : 0;
}

function categoryDescendantIds(categories, selectedCategoryId) {
  if (!selectedCategoryId || selectedCategoryId === 'all' || selectedCategoryId === 'uncategorized') return [];
  const selected = categories.find((cat) => cat.id === selectedCategoryId);
  if (!selected) return [selectedCategoryId];
  const basePath = selected.path || selected.name;
  return categories
    .filter((cat) => cat.id === selectedCategoryId || (basePath && (cat.path || cat.name || '').startsWith(`${basePath}/`)))
    .map((cat) => cat.id);
}

function categoryCountsWithParents(categories, rows) {
  const counts = {};
  const lookup = new Map(categories.map((cat) => [cat.id, cat]));
  rows.forEach((row) => {
    const categoryId = row.category_id;
    if (!categoryId) {
      counts.uncategorized = (counts.uncategorized || 0) + 1;
      return;
    }

    counts[categoryId] = (counts[categoryId] || 0) + 1;
    let current = lookup.get(categoryId);
    const visited = new Set([categoryId]);
    while (current?.parent_id && !visited.has(current.parent_id)) {
      counts[current.parent_id] = (counts[current.parent_id] || 0) + 1;
      visited.add(current.parent_id);
      current = lookup.get(current.parent_id);
    }
  });
  return counts;
}

async function getOrCreateCategoryPath(path) {
  const cleanPath = String(path || '').split('/').map((part) => part.trim()).filter(Boolean).join('/');
  if (!cleanPath) return null;
  const { data, error } = await supabase.rpc('get_or_create_category_path', { p_path: cleanPath });
  if (error) throw error;
  return data;
}

function emptyAssemblyForm() {
  return { assembly_code: '', name: '', barcode: '', discount_type: 'percent', discount_value: 0, is_active: true, items: [] };
}

function AssembliesManager() {
  const [assemblies, setAssemblies] = useState([]);
  const [products, setProducts] = useState([]);
  const [search, setSearch] = useState('');
  const [componentSearch, setComponentSearch] = useState('');
  const [editingAssembly, setEditingAssembly] = useState(null);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState(emptyAssemblyForm());
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  useEffect(() => { loadAssemblies(); loadAssemblyProducts(); }, []);
  useRealtimeRefresh(['product_assemblies', 'product_assembly_items'], loadAssemblies);
  useRealtimeRefresh(['products', 'stock_balances'], loadAssemblyProducts);

  async function loadAssemblies() {
    setError('');
    const { data, error: loadError } = await supabase.from('product_assembly_pos_view').select('*').order('assembly_code');
    if (loadError) setError(loadError.message); else setAssemblies(data || []);
  }

  async function loadAssemblyProducts() {
    const { data, error: loadError } = await supabase.from('product_stock_view').select('*').eq('is_active', true).eq('track_inventory', true).order('item_code').limit(2000);
    if (loadError) setError(loadError.message); else setProducts(data || []);
  }

  async function openNewAssembly() {
    setEditingAssembly(null); setForm(emptyAssemblyForm()); setComponentSearch(''); setMessage(''); setError('');
    setShowForm(true);
  }

  function openEditAssembly(assembly) {
    setEditingAssembly(assembly);
    setForm({
      assembly_code: assembly.assembly_code || '', name: assembly.name || '', barcode: assembly.barcode || '',
      discount_type: assembly.discount_type || 'percent', discount_value: numberValue(assembly.discount_value), is_active: assembly.is_active !== false,
      items: (assembly.components || []).map((item, index) => ({ ...item, qty: numberValue(item.qty, 1), sort_order: index }))
    });
    setComponentSearch(''); setMessage(''); setError(''); setShowForm(true);
  }

  function addAssemblyComponent(product) {
    if (form.items.some((item) => item.product_id === product.product_id)) { setMessage(`${product.item_code} is already in this assembly.`); return; }
    setForm((current) => ({ ...current, items: [...current.items, {
      product_id: product.product_id, item_code: product.item_code, name: product.name, qty: 1,
      selling_price: numberValue(product.selling_price), avg_cost: numberValue(product.avg_cost),
      available_qty: numberValue(product.available_qty), sort_order: current.items.length
    }] }));
  }

  function updateAssemblyComponent(productId, patch) {
    setForm((current) => ({ ...current, items: current.items.map((item) => item.product_id === productId ? { ...item, ...patch } : item) }));
  }

  function removeAssemblyComponent(productId) {
    setForm((current) => ({ ...current, items: current.items.filter((item) => item.product_id !== productId) }));
  }

  async function saveAssembly(event) {
    event.preventDefault();
    if (!form.items.length) { setError('Add at least one component.'); return; }
    if (form.items.some((item) => numberValue(item.qty) <= 0)) { setError('Every component quantity must be greater than zero.'); return; }
    setBusy(true); setError(''); setMessage('');
    const { data: saved, error: saveError } = await supabase.rpc('save_product_assembly_v28', {
      p_assembly_id: editingAssembly?.id || null,
      p_header: { assembly_code: form.assembly_code.trim(), name: form.name.trim(), barcode: form.barcode.trim(), discount_type: form.discount_type, discount_value: numberValue(form.discount_value), is_active: form.is_active },
      p_items: form.items.map((item, index) => ({ product_id: item.product_id, qty: numberValue(item.qty), sort_order: index }))
    });
    setBusy(false);
    if (saveError) { setError(saveError.message); return; }
    setMessage(editingAssembly ? 'Assembly updated.' : `Assembly created: ${saved?.assembly_code || ''}.`);
    setShowForm(false); setEditingAssembly(null); setForm(emptyAssemblyForm()); await loadAssemblies();
  }

  async function toggleAssembly(assembly) {
    const nextActive = !assembly.is_active;
    const { error: updateError } = await supabase.from('product_assemblies').update({ is_active: nextActive, updated_at: businessNow().toISOString() }).eq('id', assembly.id);
    if (updateError) setError(updateError.message); else { setMessage(`${assembly.name} is now ${nextActive ? 'active' : 'inactive'}.`); await loadAssemblies(); }
  }

  const cleanSearch = search.trim().toLowerCase();
  const visibleAssemblies = assemblies.filter((assembly) => !cleanSearch || `${assembly.assembly_code} ${assembly.name} ${assembly.barcode || ''}`.toLowerCase().includes(cleanSearch));
  const cleanComponentSearch = componentSearch.trim().toLowerCase();
  const componentMatches = cleanComponentSearch ? products.filter((product) => `${product.item_code} ${product.name} ${product.barcode || ''}`.toLowerCase().includes(cleanComponentSearch)).slice(0, 30) : [];
  const componentPrice = form.items.reduce((sum, item) => sum + numberValue(item.qty) * numberValue(item.selling_price), 0);
  const componentCost = form.items.reduce((sum, item) => sum + numberValue(item.qty) * numberValue(item.avg_cost), 0);
  const assemblyDiscount = form.discount_type === 'percent'
    ? componentPrice * Math.min(numberValue(form.discount_value), 100) / 100
    : Math.min(numberValue(form.discount_value), componentPrice);
  const finalPrice = Math.max(componentPrice - assemblyDiscount, 0);

  return <div className="assemblies-manager">
    <div className="action-toolbar compact-toolbar"><button className="toolbar-button" onClick={() => { loadAssemblies(); loadAssemblyProducts(); }}><span>{'\u21BB'}</span>Refresh</button><button className="toolbar-button bright" onClick={openNewAssembly}><span>+</span>New assembly</button></div>
    <div className="panel-card assembly-search-row"><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search assembly code, name or barcode" /><span>{visibleAssemblies.length} assemblies</span></div>
    {message && <div className="notice">{message}</div>}{error && <div className="error-box">{error}</div>}
    {showForm && <form className="panel-card assembly-form" onSubmit={saveAssembly}>
      <div className="section-title-row assembly-form-title"><div><h3>{editingAssembly ? `Edit ${editingAssembly.name}` : 'New PC Assembly'}</h3><p>Choose component products. The assembly itself does not carry stock.</p></div><button type="button" className="secondary-button" onClick={() => setShowForm(false)}>Close</button></div>
      <div className="purchase-form-grid assembly-header-grid"><label>Assembly code<input value={form.assembly_code} placeholder="Assigned on save" readOnly /></label><label>Name<input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Gaming PC Ryzen 5" required /></label><label>Barcode optional<input value={form.barcode} onChange={(e) => setForm({ ...form, barcode: e.target.value })} /></label><label>Discount type<select value={form.discount_type} onChange={(e) => setForm({ ...form, discount_type: e.target.value })}><option value="percent">Percentage</option><option value="amount">Amount</option></select></label><label>Discount {form.discount_type === 'percent' ? '%' : 'amount'}<input type="number" min="0" max={form.discount_type === 'percent' ? 100 : undefined} step="0.01" value={form.discount_value} onChange={(e) => setForm({ ...form, discount_value: e.target.value })} /></label><label>Status<select value={form.is_active ? 'active' : 'inactive'} onChange={(e) => setForm({ ...form, is_active: e.target.value === 'active' })}><option value="active">Active</option><option value="inactive">Inactive</option></select></label></div>
      <div className="assembly-component-picker"><h4>Add components</h4><input value={componentSearch} onChange={(e) => setComponentSearch(e.target.value)} placeholder="Search product code, name or barcode" /><div className="assembly-component-results">{componentMatches.map((product) => <button type="button" key={product.product_id} className={productOriginClass(product)} disabled={form.items.some((item) => item.product_id === product.product_id)} onClick={() => addAssemblyComponent(product)}><strong>{product.item_code}</strong><span>{product.name}</span><ProductOriginBadges product={product} compact /><small>{money(product.selling_price)} · Available {numberValue(product.available_qty)}</small></button>)}{cleanComponentSearch && !componentMatches.length && <div className="muted-box">No matching products.</div>}</div></div>
      <div className="table-wrap assembly-lines"><table><thead><tr><th>Code</th><th>Component</th><th>Required qty</th><th>Available</th><th>Unit price</th><th>Cost</th><th></th></tr></thead><tbody>{form.items.map((item) => <tr key={item.product_id}><td>{item.item_code}</td><td>{item.name}</td><td><input type="number" min="0.001" step="0.001" value={item.qty} onChange={(e) => updateAssemblyComponent(item.product_id, { qty: e.target.value })} /></td><td>{numberValue(item.available_qty)}</td><td>{money(item.selling_price)}</td><td>{money(item.avg_cost)}</td><td><button type="button" className="small-button danger" onClick={() => removeAssemblyComponent(item.product_id)}>Remove</button></td></tr>)}{!form.items.length && <EmptyRow colSpan={7} text="Search above and add the PC components." />}</tbody></table></div>
      <div className="assembly-price-summary"><SummaryLine label="Component selling total" value={money(componentPrice)} /><SummaryLine label="Assembly discount" value={money(assemblyDiscount)} /><SummaryLine label="Component cost" value={money(componentCost)} /><SummaryLine label="Final assembly price" value={money(finalPrice)} strong /><button className="primary-button" disabled={busy}>{busy ? 'Saving...' : 'Save Assembly'}</button></div>
    </form>}
    <div className="panel-card table-wrap assembly-list-table"><table><thead><tr><th>Code</th><th>Assembly</th><th>Components</th><th>Listed total</th><th>Discount</th><th>Final price</th><th>Cost</th><th>Buildable</th><th>Status</th><th>Actions</th></tr></thead><tbody>{visibleAssemblies.map((assembly) => <tr key={assembly.id}><td><strong>{assembly.assembly_code}</strong></td><td>{assembly.name}</td><td>{(assembly.components || []).length}</td><td>{money(assembly.component_price)}</td><td>{assembly.discount_type === 'percent' ? `${numberValue(assembly.discount_value)}%` : money(assembly.discount_amount)}</td><td><strong>{money(assembly.selling_price)}</strong></td><td>{money(assembly.component_cost)}</td><td><strong>{numberValue(assembly.buildable_qty)}</strong></td><td><span className={assembly.is_active ? 'status-pill active' : 'status-pill inactive'}>{assembly.is_active ? 'active' : 'inactive'}</span></td><td><button className="small-button" onClick={() => openEditAssembly(assembly)}>Edit</button><button className="small-button danger" onClick={() => toggleAssembly(assembly)}>{assembly.is_active ? 'Inactive' : 'Activate'}</button></td></tr>)}{!visibleAssemblies.length && <EmptyRow colSpan={10} text="No assemblies found. Create your first PC build template." />}</tbody></table></div>
  </div>;
}

function ProductsPage({ assistantTarget = null } = {}) {
  const [savedProductDraft] = useState(() => {
    const draft = safeReadJson(PRODUCT_FORM_DRAFT_KEY, null);
    return draft?.form && typeof draft.form === 'object' ? draft : null;
  });
  const [productSection, setProductSection] = useState('products');
  const [categories, setCategories] = useState([]);
  const [consignmentOwners, setConsignmentOwners] = useState([]);
  const [selectedCategoryId, setSelectedCategoryId] = useState('all');
  const [searchBy, setSearchBy] = useState('any');
  const [search, setSearch] = useState('');
  const [filterMode, setFilterMode] = useState('category');
  const usingLiveSearch = filterMode === 'search' && Boolean(search.trim());
  const { rows: products, loading: productsLoading, error: searchError, reload: loadProducts } = useCatalogSearch({
    query: usingLiveSearch ? search : '', searchBy, activeOnly: false,
    categoryIds: !usingLiveSearch ? categoryDescendantIds(categories, selectedCategoryId) : null,
    uncategorized: !usingLiveSearch && selectedCategoryId === 'uncategorized', limit: 1000
  });
  const [showForm, setShowForm] = useState(Boolean(savedProductDraft));
  const [editingProduct, setEditingProduct] = useState(savedProductDraft?.editingProductId ? { product_id: savedProductDraft.editingProductId } : null);
  const [selectedProduct, setSelectedProduct] = useState(null);
  const [form, setForm] = useState(() => savedProductDraft ? { ...emptyProductForm(), ...savedProductDraft.form } : emptyProductForm());
  const [updateImportStock, setUpdateImportStock] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (showForm) {
      window.localStorage.setItem(PRODUCT_FORM_DRAFT_KEY, JSON.stringify({
        form,
        editingProductId: editingProduct?.product_id || null
      }));
    } else {
      window.localStorage.removeItem(PRODUCT_FORM_DRAFT_KEY);
    }
  }, [showForm, form, editingProduct?.product_id]);

  useEffect(() => { loadCategories(); loadConsignmentOwners(); }, []);
  useRealtimeRefresh(['products', 'stock_balances', 'stock_movements'], loadProducts);
  useRealtimeRefresh(['categories'], () => { loadCategories(); loadProducts(); });

  useEffect(() => {
    if (!assistantTarget?.product_id) return;
    setProductSection('products');
    setSelectedCategoryId('all');
    setSearchBy('code');
    setSearch(assistantTarget.item_code || assistantTarget.name || '');
    setFilterMode('search');
  }, [assistantTarget?.nonce]);

  useEffect(() => {
    if (!assistantTarget?.product_id) return;
    const match = products.find((product) => product.product_id === assistantTarget.product_id);
    if (!match) return;
    setSelectedProduct(match);
    window.setTimeout(() => document.querySelector(`[data-product-id="${assistantTarget.product_id}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 60);
  }, [assistantTarget?.nonce, products]);

  async function loadCategories() {
    const { data, error: categoryError } = await supabase.from('categories').select('id, name, parent_id, path').order('path', { ascending: true });
    if (categoryError) setError(categoryError.message);
    else setCategories(data || []);
  }

  async function loadConsignmentOwners() {
    const { data } = await supabase.from('customers').select('id, name, phone').eq('is_supplier', true).order('name').limit(1500);
    setConsignmentOwners(data || []);
  }

  useEffect(() => {
    if (!productsLoading) setSelectedProduct((current) => current && products.some((row) => row.product_id === current.product_id) ? current : null);
  }, [products, productsLoading]);

  async function openNewProduct() {
    if (showForm && !window.confirm('Discard the unfinished product form and start a new product?')) return;
    setEditingProduct(null);
    setMessage('');
    setError('');
    const nextForm = emptyProductForm(selectedCategoryId);
    const { data, error: codeError } = await supabase.rpc('next_product_code');
    if (!codeError && data) {
      nextForm.item_code = String(data);
    } else {
      const { data: codeRows, error: fallbackError } = await supabase
        .from('products')
        .select('item_code')
        .limit(10000);
      if (fallbackError) {
        setError(`Could not assign the next item code: ${fallbackError.message}`);
      } else {
        const highestCode = (codeRows || []).reduce((highest, row) => {
          const numericCode = String(row.item_code || '').replace(/\D/g, '');
          if (!numericCode) return highest;
          const parsedCode = Number(numericCode);
          return Number.isSafeInteger(parsedCode) ? Math.max(highest, parsedCode) : highest;
        }, 0);
        nextForm.item_code = String(highestCode + 1);
      }
    }
    setForm(nextForm);
    setShowForm(true);
  }

  function openEditProduct(product) {
    if (showForm && !window.confirm('Discard the unfinished product form and edit this product?')) return;
    setEditingProduct(product);
    setForm({
      id: product.product_id,
      name: product.name || '',
      is_wholesale_linked: product.is_wholesale_linked === true,
      wholesale_name: product.wholesale_name || product.name || '',
      retail_display_name: product.retail_display_name || '',
      category_id: product.category_id || '',
      item_code: product.item_code || '',
      barcode: product.barcode || '',
      avg_cost: numberValue(product.avg_cost),
      markup: markupPercent(product.avg_cost, product.selling_price),
      selling_price: numberValue(product.selling_price),
      min_stock_level: numberValue(product.min_stock_level, 1),
      warranty_months: numberValue(product.warranty_months),
      serial_required: !!product.serial_required,
      track_inventory: product.track_inventory !== false,
      inventory_ownership: product.inventory_ownership || 'owned',
      consignment_owner_id: product.consignment_owner_id || '',
      consignment_unit_payout: numberValue(product.consignment_unit_payout ?? product.avg_cost),
      status: product.status || (product.is_active ? 'active' : 'inactive')
    });
    setShowForm(true);
    setMessage('');
    setError('');
  }

  async function createCategory() {
    const path = window.prompt('New category/group path. Use / for nested groups. Example: Accessories/Cables');
    if (!path?.trim()) return;
    try {
      await getOrCreateCategoryPath(path);
      setMessage('Category added.');
      await loadCategories();
    } catch (err) {
      setError(err.message || String(err));
    }
  }

  async function saveProduct(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setMessage('');
    if (form.inventory_ownership === 'consignment' && !form.consignment_owner_id) {
      setError('Select the owner/supplier for this consignment product.');
      setBusy(false);
      return;
    }

    const payload = {
      item_code: form.item_code.trim(),
      name: form.name.trim(),
      category_id: form.category_id || null,
      barcode: form.barcode.trim() || null,
      avg_cost: numberValue(form.avg_cost),
      selling_price: numberValue(form.selling_price),
      min_stock_level: numberValue(form.min_stock_level, 1),
      warranty_months: Math.max(Math.round(numberValue(form.warranty_months)), 0),
      serial_required: !!form.serial_required,
      track_inventory: form.track_inventory !== false,
      inventory_ownership: form.inventory_ownership || 'owned',
      consignment_owner_id: form.inventory_ownership === 'consignment' ? form.consignment_owner_id || null : null,
      consignment_unit_payout: form.inventory_ownership === 'consignment' ? numberValue(form.consignment_unit_payout) : null,
      status: form.status,
      is_active: form.status === 'active',
      online_visible: false
    };
    if (form.is_wholesale_linked) {
      payload.retail_display_name = form.retail_display_name.trim() || null;
      payload.name = payload.retail_display_name || form.wholesale_name || payload.name;
    }

    let result;
    if (editingProduct) {
      result = await supabase.from('products').update(payload).eq('id', editingProduct.product_id).select('id').single();
    } else {
      result = await supabase.from('products').insert(payload).select('id').single();
    }

    if (result.error) {
      setError(form.is_wholesale_linked && /retail_display_name.*(?:schema cache|does not exist)|(?:could not find|column).*retail_display_name/i.test(result.error.message)
        ? 'Run migration 096_wholesale_retail_display_names.sql in Retail Supabase, then save again.'
        : result.error.message);
      setBusy(false);
      return;
    }

    if (!editingProduct) {
      await supabase.from('stock_balances').upsert({ product_id: result.data.id, sellable_qty: 0 }, { onConflict: 'product_id' });
    }

    setBusy(false);
    setShowForm(false);
    setEditingProduct(null);
    setForm(emptyProductForm(selectedCategoryId));
    setMessage(editingProduct
      ? 'Product updated.'
      : form.track_inventory === false
        ? 'Non-stock product added. It can be sold without inventory quantity.'
        : 'Product added with zero stock. Stock will increase from purchase documents later.');
    loadProducts();
  }

  async function deactivateProduct(product) {
    if (!window.confirm(`Set ${product.name} as inactive?`)) return;
    const { error: updateError } = await supabase
      .from('products')
      .update({ status: 'inactive', is_active: false })
      .eq('id', product.product_id);
    if (updateError) setError(updateError.message);
    else {
      setMessage('Product set as inactive.');
      loadProducts();
    }
  }

  async function handleImportFile(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    setBusy(true);
    setError('');
    setMessage('Reading file...');

    try {
      const buffer = await file.arrayBuffer();
      const workbook = XLSX.read(buffer, { type: 'array' });
      const sheet = workbook.Sheets[workbook.SheetNames[0]];
      const rows = XLSX.utils.sheet_to_json(sheet, { defval: '' });

      if (!rows.length) throw new Error('The selected file has no rows.');

      const looksLikeStockOnlyReport = rows.some((row) => firstCell(row, ['qty.']) !== '')
        && !rows.some((row) => firstCell(row, ['price', 'sale price', 'selling price', 'selling_price']) !== '');
      if (looksLikeStockOnlyReport) {
        throw new Error('This is a stock-only report. Import products.csv here first, then use Import Stock on the Stock page.');
      }

      const categoryPaths = [...new Set(rows
        .map((row) => aroniumCategoryPath(firstCell(row, ['category', 'productgroup', 'group', 'product group', 'group name'])))
        .filter(Boolean))];

      const categoryMap = new Map();
      for (const categoryPath of categoryPaths) {
        const categoryId = await getOrCreateCategoryPath(categoryPath);
        categoryMap.set(categoryPath.toLowerCase(), categoryId);
      }

      const productPayloads = [];
      const stockByCode = new Map();
      let skipped = 0;
      let negativesReset = 0;
      for (const row of rows) {
        const itemCode = String(firstCell(row, ['sku', 'code', 'item code', 'product code', 'product_code'])).trim();
        const name = String(firstCell(row, ['name', 'product', 'product name', 'description', 'item name'])).trim();
        if (!itemCode || !name) {
          skipped += 1;
          continue;
        }

        const categoryName = aroniumCategoryPath(firstCell(row, ['category', 'productgroup', 'group', 'product group', 'group name']));
        const categoryId = categoryName ? categoryMap.get(categoryName.toLowerCase()) || null : null;
        const cost = numberValue(firstCell(row, ['cost', 'cost price', 'average cost', 'avg cost']), 0);
        const qtyRaw = firstCell(row, ['quantity', 'qty', 'qty.', 'stock', 'stock quantity', 'sellable stock']);
        const importedQty = numberValue(qtyRaw, 0);
        const qty = Math.max(importedQty, 0);
        if (qtyRaw !== '' && importedQty < 0) negativesReset += 1;
        const totalValue = numberValue(firstCell(row, ['total', 'stock value', 'total cost']), 0);
        const importedMarkup = numberValue(firstCell(row, ['markup', 'mark up', 'markup percent', 'markup %']), 0);
        let price = numberValue(firstCell(row, ['price', 'sale price', 'selling price', 'selling_price']), 0);
        if (price <= 0 && importedMarkup > 0 && cost > 0) price = priceFromMarkup(cost, importedMarkup);
        if (price <= 0 && totalValue > 0 && qty > 0) price = totalValue / qty;

        const statusRaw = String(firstCell(row, ['status', 'active', 'is enabled', 'isenabled'])).trim().toLowerCase();
        const status = ['inactive', 'disabled', 'false', '0', 'no', 'off'].includes(statusRaw) ? 'inactive' : 'active';
        const barcode = String(firstCell(row, ['barcode', 'bar code'])).trim();
        const lowStock = Math.max(numberValue(firstCell(row, ['low stock', 'low stock level', 'min stock', 'minimum stock', 'warning quantity', 'reorder point']), 1), 0);
        const warrantyMonths = Math.max(Math.round(numberValue(firstCell(row, ['warranty months', 'warranty', 'warranty period']), 0)), 0);
        const serialRaw = String(firstCell(row, ['serial required', 'requires serial', 'serial number required'])).trim().toLowerCase();
        const serialRequired = ['yes', 'true', '1', 'required'].includes(serialRaw);
        const trackRaw = String(firstCell(row, ['track inventory', 'inventory tracked', 'tracked stock'])).trim().toLowerCase();
        const stocklessRaw = firstCell(row, ['stockless', 'non stock', 'non-stock', 'service item', 'is service', 'isservice']);
        const trackInventory = trackRaw
          ? !['no', 'false', '0', 'off', 'stockless', 'service'].includes(trackRaw)
          : !importBoolean(stocklessRaw, false);

        productPayloads.push({
          item_code: itemCode,
          name,
          category_id: categoryId,
          barcode: barcode || null,
          avg_cost: cost,
          selling_price: price,
          min_stock_level: lowStock,
          warranty_months: warrantyMonths,
          serial_required: serialRequired,
          track_inventory: trackInventory,
          status,
          is_active: status === 'active',
          online_visible: false
        });
        stockByCode.set(itemCode, { qty, supplied: qtyRaw !== '', trackInventory });
      }

      const productIds = new Map();
      for (const batch of chunkRows(productPayloads)) {
        const { data: productData, error: productError } = await supabase
          .from('products')
          .upsert(batch, { onConflict: 'item_code' })
          .select('id, item_code');
        if (productError) throw productError;
        (productData || []).forEach((product) => productIds.set(product.item_code, product.id));
      }

      const stockPayloads = productPayloads.map((product) => {
        const stock = stockByCode.get(product.item_code);
        if (updateImportStock && stock?.trackInventory && stock.supplied) {
          return { product_id: productIds.get(product.item_code), sellable_qty: stock.qty };
        }
        return { product_id: productIds.get(product.item_code) };
      }).filter((stock) => stock.product_id);

      for (const batch of chunkRows(stockPayloads)) {
        const { error: stockError } = await supabase
          .from('stock_balances')
          .upsert(batch, { onConflict: 'product_id' });
        if (stockError) throw stockError;
      }

      setMessage(`Import complete. Imported/updated ${productPayloads.length} products. ${negativesReset} negative stock ${negativesReset === 1 ? 'quantity was' : 'quantities were'} changed to zero. Skipped ${skipped} incomplete rows.`);
      await loadCategories();
      await loadProducts();
    } catch (err) {
      setError(err.message || String(err));
    } finally {
      setBusy(false);
    }
  }

  function exportProducts() {
    const headers = ['SKU/Code', 'Name', 'Category', 'Barcode', 'Cost', 'Markup %', 'Price', 'Track Inventory', 'Low Stock Level', 'Warranty Months', 'Serial Required', 'Status'];
    const lines = [headers.map(csvEscape).join(',')];
    products.forEach((product) => {
      const row = [
        product.item_code,
        product.name,
        product.category_path || product.category_name || '',
        product.barcode || '',
        numberValue(product.avg_cost),
        markupPercent(product.avg_cost, product.selling_price).toFixed(2),
        numberValue(product.selling_price),
        product.track_inventory === false ? 'No' : 'Yes',
        numberValue(product.min_stock_level, 1),
        numberValue(product.warranty_months),
        product.serial_required ? 'Yes' : 'No',
        product.status || (product.is_active ? 'active' : 'inactive')
      ];
      lines.push(row.map(csvEscape).join(','));
    });
    downloadTextFile('products-export.csv', lines.join('\n'));
  }

  const categoryCounts = categoryCountsWithParents(categories, products);

  return (
    <section className="products-screen">
      <div className="product-section-tabs">
        <button className={productSection === 'products' ? 'active' : ''} onClick={() => setProductSection('products')}>Products</button>
        <button className={productSection === 'assemblies' ? 'active' : ''} onClick={() => setProductSection('assemblies')}>PC Assemblies</button>
      </div>
      {productSection === 'assemblies' ? <AssembliesManager /> : <>
      <div className="action-toolbar compact-toolbar">
        <button className="toolbar-button" onClick={() => { loadCategories(); loadProducts(); }}><span>↻</span>Refresh</button>
        <button className="toolbar-button" onClick={createCategory}><span>□＋</span>New group</button>
        <button className="toolbar-button bright" onClick={openNewProduct}><span>＋</span>New product</button>
        <button className="toolbar-button" disabled={!selectedProduct} onClick={() => selectedProduct && openEditProduct(selectedProduct)}><span>✎</span>Edit selected</button>
        <button className="toolbar-button" disabled={!selectedProduct} onClick={() => selectedProduct && deactivateProduct(selectedProduct)}><span>▥</span>Set inactive</button>
        <label className="toolbar-button file-toolbar-button">
          <span>↓</span>Import
          <input type="file" accept=".csv,.xlsx,.xls" onChange={handleImportFile} />
        </label>
        <button className="toolbar-button" onClick={exportProducts}><span>↑</span>Export</button>
      </div>

      <div className="inventory-layout">
        <CategoryTree
          categories={categories}
          selectedCategoryId={selectedCategoryId}
          setSelectedCategoryId={(id) => { setSelectedCategoryId(id); setFilterMode('category'); }}
          counts={categoryCounts}
          totalCount={products.length}
        />

        <div className="inventory-main">
          <SearchStatus loading={productsLoading} error={searchError} rows={products} />
          <div className="inventory-search-bar">
            <select value={searchBy} onChange={(e) => { setSearchBy(e.target.value); if (search.trim()) setFilterMode('search'); }}>
              {PRODUCT_SEARCH_FIELDS.map((field) => <option key={field.value} value={field.value}>{field.label}</option>)}
            </select>
            <input value={search} onFocus={selectAllText} onChange={(e) => { setSearch(e.target.value); setFilterMode(e.target.value.trim() ? 'search' : 'category'); }} placeholder="Live search by selected field" />
            <button className="secondary-button" onClick={() => { setSearch(''); setSearchBy('any'); setFilterMode('category'); setSelectedCategoryId('all'); }}>Clear</button>
            <span className="count-label">{filterMode === 'search' && search.trim() ? 'Live search across all products' : 'Category filter'} · Products count: {products.length}</span>
          </div>

          <label className="checkbox-line">
            <input type="checkbox" checked={updateImportStock} onChange={(e) => setUpdateImportStock(e.target.checked)} />
            Import stock quantity <InfoTip text="Enable only when the imported file contains opening quantities. Normal stock changes should use stock-related entries from Documents." />
          </label>

          {message && <div className="notice">{message}</div>}
          {error && <div className="error-box">{error}</div>}

          {showForm && (
            <div className="panel-card product-form-panel">
              <div className="section-title-row">
                <h3>{editingProduct ? 'Edit product' : 'New product'}</h3>
                <button className="secondary-button" onClick={() => setShowForm(false)}>Close</button>
              </div>
              <form className="product-form-grid" onSubmit={saveProduct}>
                {form.is_wholesale_linked ? <>
                  <label className="product-name-field">Wholesale name<input value={form.wholesale_name} readOnly /></label>
                  <label className="product-name-field">Retail display name<input value={form.retail_display_name} onFocus={selectAllText} onChange={(e) => setForm({ ...form, retail_display_name: e.target.value })} placeholder="Leave blank to use the wholesale name" /><small className="product-display-name-help">Shown in Retail POS and on new customer documents. Catalog refresh keeps this name. Clear it to use the wholesale name.</small></label>
                </> : <label className="product-name-field">Name<input value={form.name} onFocus={selectAllText} onChange={(e) => setForm({ ...form, name: e.target.value })} required /></label>}
                <label>Category
                  <select value={form.category_id} onChange={(e) => setForm({ ...form, category_id: e.target.value })}>
                    <option value="">No category</option>
                    {categories.map((cat) => <option key={cat.id} value={cat.id}>{categoryDisplayName(cat)}</option>)}
                  </select>
                </label>
                <label>Item code · automatic<input value={form.item_code} readOnly={!editingProduct} title={!editingProduct ? 'Automatically assigned from the highest existing item code' : 'Existing item code'} onFocus={selectAllText} onChange={(e) => setForm({ ...form, item_code: e.target.value })} required /></label>
                <label>Barcode optional<input value={form.barcode} onFocus={selectAllText} onChange={(e) => setForm({ ...form, barcode: e.target.value })} /></label>
                <label>Cost
                  <input type="number" step="0.01" value={form.avg_cost} onFocus={selectAllText} onChange={(e) => {
                    const avg_cost = Number(e.target.value);
                    setForm({ ...form, avg_cost, selling_price: priceFromMarkup(avg_cost, form.markup) });
                  }} />
                </label>
                <label>Markup %
                  <input type="number" step="0.01" value={form.markup} onFocus={selectAllText} onChange={(e) => {
                    const markup = Number(e.target.value);
                    setForm({ ...form, markup, selling_price: priceFromMarkup(form.avg_cost, markup) });
                  }} />
                </label>
                <label>Selling price
                  <input type="number" step="0.01" value={form.selling_price} onFocus={selectAllText} onChange={(e) => {
                    const selling_price = Number(e.target.value);
                    setForm({ ...form, selling_price, markup: markupPercent(form.avg_cost, selling_price) });
                  }} />
                </label>
                <label className={`checkbox-label product-inventory-toggle ${form.track_inventory === false ? 'stockless' : ''}`}><input type="checkbox" checked={form.track_inventory !== false} onChange={(e) => setForm({ ...form, track_inventory: e.target.checked })} /> <span><strong>Track inventory</strong><small>{form.track_inventory === false ? 'Non-stock item: always available in POS and no stock movements.' : 'Stock item: sales are limited to available quantity.'}</small></span><InfoTip text="Turn this off for services, installation work, and unlimited digital items. Keep it on for limited licence keys or any physical product." /></label>
                <label>Ownership<select value={form.inventory_ownership || 'owned'} onChange={(e) => setForm({ ...form, inventory_ownership: e.target.value, track_inventory: e.target.value === 'consignment' ? true : form.track_inventory })}><option value="owned">Shop owned</option><option value="consignment">Consignment · owned by another person</option></select></label>
                {form.inventory_ownership === 'consignment' && <>
                  <label>Consignment owner<select value={form.consignment_owner_id} onChange={(e) => setForm({ ...form, consignment_owner_id: e.target.value })} required><option value="">Select owner / supplier</option>{consignmentOwners.map((owner) => <option key={owner.id} value={owner.id}>{owner.name}{owner.phone ? ` · ${owner.phone}` : ''}</option>)}</select></label>
                  <label>Owner payout per unit <InfoTip text="The amount owed to the owner only after one unit sells. It is also the cost used for gross-profit calculation." /><input type="number" min="0" step="0.01" value={form.consignment_unit_payout} onFocus={selectAllText} onChange={(e) => { const payout = Number(e.target.value); setForm({ ...form, consignment_unit_payout: payout, avg_cost: payout, markup: markupPercent(payout, form.selling_price) }); }} /></label>
                </>}
                <label>Low stock level <InfoTip text="This is only the warning threshold. Current quantities are managed and viewed on the Stock page." /><input type="number" step="1" disabled={form.track_inventory === false} value={form.min_stock_level} onFocus={selectAllText} onChange={(e) => setForm({ ...form, min_stock_level: Number(e.target.value) })} /></label>
                <label>{form.is_wholesale_linked ? 'Retail warranty months' : 'Warranty months'} <InfoTip text="Default warranty period used when registering a sold unit. Use 0 for products without warranty. Changing the display name does not change this period." /><input type="number" min="0" step="1" value={form.warranty_months} onFocus={selectAllText} onChange={(e) => setForm({ ...form, warranty_months: Number(e.target.value) })} /></label>
                <label className="checkbox-label product-warranty-toggle"><input type="checkbox" checked={!!form.serial_required} onChange={(e) => setForm({ ...form, serial_required: e.target.checked })} /> Serial number required for warranty</label>
                <label>Status
                  <select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>
                    {PRODUCT_STATUS_OPTIONS.map((status) => <option key={status.value} value={status.value}>{status.label}</option>)}
                  </select>
                </label>
                <div className="form-note compact-form-note">{form.track_inventory === false ? 'This item will not appear in Stock or low-stock warnings.' : 'Stock quantity starts at zero'} <InfoTip text={form.track_inventory === false ? 'Sales and returns change accounting values only; they do not change stock.' : 'Create a Purchase, Stock in Transit, Trade-In, or Stock Adjustment from Documents to change quantity.'} /></div>
                <button className="primary-button" disabled={busy}>{busy ? 'Saving...' : 'Save product'}</button>
              </form>
            </div>
          )}

          <div className="panel-card table-wrap inventory-table-wrap">
            <table>
              <thead>
                <tr>
                  <th>SKU / Code</th>
                  <th>Name</th>
                  <th>Category</th>
                  <th>Barcode</th>
                  <th>Cost</th>
                  <th>Markup</th>
                  <th>Price</th>
                  <th>Type</th>
                  <th>Low</th>
                  <th>Warranty</th>
                  <th>Serial</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {products.map((product) => (
                  <tr key={product.product_id} data-product-id={product.product_id} onClick={() => setSelectedProduct(product)} className={`${selectedProduct?.product_id === product.product_id ? 'selected-row' : ''} ${productOriginClass(product)}`}>
                    <td><strong>{product.item_code}</strong></td>
                    <td>{product.name}<ProductOriginBadges product={product} compact /></td>
                    <td>{product.category_path || product.category_name || '-'}</td>
                    <td>{product.barcode || '-'}</td>
                    <td>{money(product.avg_cost)}</td>
                    <td>{formatPercent(markupPercent(product.avg_cost, product.selling_price))}</td>
                    <td>{money(product.selling_price)}</td>
                    <td><span className={product.inventory_ownership === 'consignment' ? 'status-pill consignment-stock' : product.track_inventory === false ? 'status-pill non-stock' : 'status-pill tracked-stock'}>{product.inventory_ownership === 'consignment' ? `Consignment · ${product.consignment_owner_name || 'owner'}` : product.track_inventory === false ? 'Non-stock' : 'Shop stock'}</span></td>
                    <td>{product.track_inventory === false ? '-' : numberValue(product.min_stock_level, 1)}</td>
                    <td>{numberValue(product.warranty_months) > 0 ? `${numberValue(product.warranty_months)} months` : '-'}</td>
                    <td>{product.serial_required ? 'Required' : 'Optional'}</td>
                    <td><span className={product.status === 'inactive' || !product.is_active ? 'status-pill inactive' : 'status-pill active'}>{product.status || (product.is_active ? 'active' : 'inactive')}</span></td>
                    <td>
                      <button className="small-button" onClick={(e) => { e.stopPropagation(); setSelectedProduct(product); openEditProduct(product); }}>Edit</button>
                      <button className="small-button danger" onClick={(e) => { e.stopPropagation(); setSelectedProduct(product); deactivateProduct(product); }}>Inactive</button>
                    </td>
                  </tr>
                ))}
                {!productsLoading && !searchError && products.length === 0 && <EmptyRow colSpan={13} text="No products found." />}
              </tbody>
            </table>
          </div>
        </div>
      </div>
      </>}
    </section>
  );
}


function DocumentProductTree({ categories, products, selectedCategoryId, setSelectedCategoryId, onProductClick, searchText = '', loading = false, error = '' }) {
  const [expanded, setExpanded] = useState(() => new Set(['root']));
  const hasSearch = searchText.trim().length > 0;

  const children = useMemo(() => {
    const map = new Map();
    categories.forEach((cat) => {
      const parent = cat.parent_id || 'root';
      if (!map.has(parent)) map.set(parent, []);
      map.get(parent).push(cat);
    });
    for (const list of map.values()) list.sort((a, b) => (a.path || a.name).localeCompare(b.path || b.name));
    return map;
  }, [categories]);

  const productsByCategory = useMemo(() => {
    const map = new Map();
    products.forEach((product) => {
      const key = product.category_id || 'uncategorized';
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(product);
    });
    for (const list of map.values()) list.sort((a, b) => String(a.item_code || '').localeCompare(String(b.item_code || '')));
    return map;
  }, [products]);

  useEffect(() => {
    if (!hasSearch) return;
    const next = new Set(['root']);
    products.forEach((product) => {
      const category = categories.find((cat) => cat.id === product.category_id);
      if (!category?.path) return;
      const parts = category.path.split('/').filter(Boolean);
      let current = '';
      parts.forEach((part) => {
        current = current ? `${current}/${part}` : part;
        const matched = categories.find((cat) => cat.path === current);
        if (matched?.id) next.add(matched.id);
      });
    });
    if ((productsByCategory.get('uncategorized') || []).length) next.add('uncategorized');
    setExpanded(next);
  }, [hasSearch, products, categories, productsByCategory]);

  const toggleExpanded = (id) => {
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const hasProductsInBranch = (category) => {
    if ((productsByCategory.get(category.id) || []).length) return true;
    const childCats = children.get(category.id) || [];
    return childCats.some((child) => hasProductsInBranch(child));
  };

  function renderProduct(product) {
    return (
      <button type="button" key={product.product_id} className={`tree-product-item ${productOriginClass(product)}`} onClick={() => onProductClick(product)}>
        <span>◆</span>
        <strong>{product.item_code}</strong>
        <em>{product.name}</em>
        <ProductOriginBadges product={product} compact />
      </button>
    );
  }

  function renderCategory(category, depth = 0) {
    const directProducts = productsByCategory.get(category.id) || [];
    const childCats = children.get(category.id) || [];
    if (!directProducts.length && !childCats.some((child) => hasProductsInBranch(child))) return null;
    const active = selectedCategoryId === category.id;
    const isExpanded = expanded.has(category.id);
    const hasChildren = childCats.length > 0 || directProducts.length > 0;
    return (
      <div key={category.id} className="tree-folder-block" style={{ marginLeft: `${depth * 14}px` }}>
        <div className={active ? 'tree-folder-row active' : 'tree-folder-row'}>
          <button type="button" className="tree-expand-button" onClick={() => hasChildren && toggleExpanded(category.id)}>{hasChildren ? (isExpanded ? '−' : '+') : ''}</button>
          <button type="button" className="tree-folder" onClick={() => setSelectedCategoryId(category.id)}>
            <strong>▰</strong>
            {category.name}
          </button>
        </div>
        {isExpanded && (
          <div className="tree-folder-children">
            {childCats.map((child) => renderCategory(child, depth + 1))}
            {directProducts.map(renderProduct)}
          </div>
        )}
      </div>
    );
  }

  const uncategorizedProducts = productsByCategory.get('uncategorized') || [];
  const rootCategories = children.get('root') || [];
  const rootExpanded = expanded.has('root');

  return (
    <div className="document-product-tree">
      <SearchStatus loading={loading} error={error} rows={products} />
      <div className={selectedCategoryId === 'all' ? 'tree-root-row active' : 'tree-root-row'}>
        <button type="button" className="tree-expand-button" onClick={() => toggleExpanded('root')}>{rootExpanded ? '−' : '+'}</button>
        <button type="button" className="tree-root" onClick={() => setSelectedCategoryId('all')}>
          ▰ Products <small>{products.length}</small>
        </button>
      </div>
      {rootExpanded && (
        <div className="tree-folder-children">
          {hasSearch ? products.map(renderProduct) : rootCategories.map((cat) => renderCategory(cat, 0))}
          {!hasSearch && uncategorizedProducts.length > 0 && (
            <div className="tree-folder-block">
              <div className={selectedCategoryId === 'uncategorized' ? 'tree-folder-row active' : 'tree-folder-row'}>
                <button type="button" className="tree-expand-button" onClick={() => toggleExpanded('uncategorized')}>{expanded.has('uncategorized') ? '−' : '+'}</button>
                <button type="button" className="tree-folder" onClick={() => setSelectedCategoryId('uncategorized')}><strong>▰</strong> Uncategorized</button>
              </div>
              {expanded.has('uncategorized') && uncategorizedProducts.map(renderProduct)}
            </div>
          )}
          {!loading && !error && products.length === 0 && <div className="muted-box">No products match this category/search.</div>}
        </div>
      )}
    </div>
  );
}

function CategoryTree({ categories, selectedCategoryId, setSelectedCategoryId, counts, totalCount }) {
  const [expanded, setExpanded] = useState(() => new Set(['root']));

  const childrenByParent = categories.reduce((map, category) => {
    const key = category.parent_id || 'root';
    if (!map[key]) map[key] = [];
    map[key].push(category);
    return map;
  }, {});

  Object.values(childrenByParent).forEach((list) => {
    list.sort((a, b) => categoryDisplayName(a).localeCompare(categoryDisplayName(b)));
  });

  const toggleExpanded = (id) => {
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  function selectCategory(id) {
    setSelectedCategoryId(id);
    if (id && id !== 'all') {
      setExpanded((current) => {
        const next = new Set(current);
        next.add('root');
        const category = categories.find((cat) => cat.id === id);
        if (category?.path) {
          const parts = category.path.split('/').filter(Boolean);
          let currentPath = '';
          parts.forEach((part) => {
            currentPath = currentPath ? `${currentPath}/${part}` : part;
            const match = categories.find((cat) => cat.path === currentPath);
            if (match?.id) next.add(match.id);
          });
        }
        return next;
      });
    }
  }

  function renderCategory(category) {
    const children = childrenByParent[category.id] || [];
    const depth = categoryDepth(category);
    const isExpanded = expanded.has(category.id);
    const hasChildren = children.length > 0;
    return (
      <div key={category.id}>
        <div className={selectedCategoryId === category.id ? 'category-node-row active' : 'category-node-row'}>
          <button type="button" className="category-expand-button" style={{ marginLeft: `${depth * 18}px` }} onClick={() => hasChildren && toggleExpanded(category.id)}>{hasChildren ? (isExpanded ? '−' : '+') : ''}</button>
          <button
            className={selectedCategoryId === category.id ? 'category-node child active' : 'category-node child'}
            title={categoryDisplayName(category)}
            onClick={() => selectCategory(category.id)}
          >
            <span>📁</span><strong>{category.name}</strong><em>{counts[category.id] || 0}</em>
          </button>
        </div>
        {isExpanded && children.map(renderCategory)}
      </div>
    );
  }

  const roots = childrenByParent.root || [];
  const rootExpanded = expanded.has('root');

  return (
    <aside className="category-tree">
      <div className={selectedCategoryId === 'all' ? 'category-node-row active' : 'category-node-row'}>
        <button type="button" className="category-expand-button" onClick={() => toggleExpanded('root')}>{rootExpanded ? '−' : '+'}</button>
        <button className={selectedCategoryId === 'all' ? 'category-node active' : 'category-node'} onClick={() => selectCategory('all')}>
          <span>📁</span><strong>Products</strong><em>{totalCount}</em>
        </button>
      </div>
      {rootExpanded && roots.map(renderCategory)}
      {rootExpanded && (
        <div className={selectedCategoryId === 'uncategorized' ? 'category-node-row active' : 'category-node-row'}>
          <button type="button" className="category-expand-button"></button>
          <button className={selectedCategoryId === 'uncategorized' ? 'category-node child active' : 'category-node child'} onClick={() => selectCategory('uncategorized')}>
            <span>📁</span><strong>Uncategorized</strong><em>{counts.uncategorized || 0}</em>
          </button>
        </div>
      )}
    </aside>
  );
}

const INVENTORY_DOCUMENT_TYPES = ['purchase', 'stock_in_transit', 'trade_in', 'stock_adjustment', 'stock_condition_transfer', 'consignment_intake', 'consignment_return'];

function InventoryDocumentsPage() {
  const [documents, setDocuments] = useState([]);
  const [selected, setSelected] = useState(null);
  const [items, setItems] = useState([]);
  const [filter, setFilter] = useState({ type: '', search: '' });
  const [formMode, setFormMode] = useState(null);
  const [previewId, setPreviewId] = useState('');
  const [busy, setBusy] = useState(false);
  const [transitArrivalDocument, setTransitArrivalDocument] = useState(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  useEffect(() => { loadInventoryDocuments(); }, []);

  async function loadInventoryDocuments(preferredId = '') {
    setError('');
    const { data, error: loadError } = await supabase
      .from('documents')
      .select('id, document_no, external_document_no, document_type, status, total_amount, paid_amount, balance_amount, document_date, created_at, supplier_id, customer_id, linked_document_id, notes')
      .in('document_type', INVENTORY_DOCUMENT_TYPES)
      .order('document_date', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(500);
    if (loadError) { setError(loadError.message); return; }
    const rows = data || [];
    setDocuments(rows);
    const keepId = preferredId || selected?.id || '';
    const next = rows.find((row) => row.id === keepId) || null;
    setSelected(next);
    if (next) await loadInventoryItems(next);
    else setItems([]);
  }

  async function loadInventoryItems(document) {
    setSelected(document);
    const { data, error: itemError } = await supabase.from('document_items').select('*').eq('document_id', document.id).order('created_at');
    if (itemError) setError(itemError.message); else setItems(data || []);
  }

  function convertTransit() {
    if (!selected || selected.document_type !== 'stock_in_transit') return;
    setError(''); setMessage('');
    setTransitArrivalDocument(selected);
  }

  async function deletePurchaseLike() {
    if (!selected || !['purchase', 'stock_in_transit'].includes(selected.document_type)) return;
    if (!window.confirm(`Delete ${selected.document_no} and reverse its stock and payment effects?`)) return;
    setBusy(true); setError(''); setMessage('');
    const deletedNo = selected.document_no;
    const { error: deleteError } = await supabase.rpc('delete_purchase_like_document', { p_document_id: selected.id });
    setBusy(false);
    if (deleteError) setError(deleteError.message);
    else { setSelected(null); setItems([]); setMessage(`${deletedNo} deleted and its inventory effects reversed.`); await loadInventoryDocuments(); }
  }

  function closeForm(saved = false) {
    setFormMode(null);
    if (saved) { setMessage('Inventory document saved.'); loadInventoryDocuments(); }
  }

  if (formMode?.type === 'purchase' || formMode?.type === 'stock_in_transit') {
    return <section className="page-section"><PurchaseDocumentForm documentType={formMode.type} document={formMode.document || null} tabId={formMode.tabId} onClose={() => closeForm(false)} onSaved={() => closeForm(true)} /></section>;
  }
  if (formMode?.type === 'trade_in') {
    return <section className="page-section"><TradeInIntakeForm tabId={formMode.tabId} onClose={() => closeForm(false)} onSaved={() => closeForm(true)} /></section>;
  }
  if (formMode?.type === 'stock_adjustment') {
    return <section className="page-section"><StockAdjustmentForm onClose={() => closeForm(false)} onSaved={() => closeForm(true)} /></section>;
  }
  if (formMode?.type === 'stock_condition_transfer') {
    return <section className="page-section"><StockConditionTransferForm onClose={() => closeForm(false)} onSaved={() => closeForm(true)} /></section>;
  }
  if (formMode?.type === 'consignment_intake' || formMode?.type === 'consignment_return') {
    return <section className="page-section"><ConsignmentDocumentForm documentType={formMode.type} onClose={() => closeForm(false)} onSaved={() => closeForm(true)} /></section>;
  }

  const visibleDocuments = documents.filter((document) => {
    if (filter.type && document.document_type !== filter.type) return false;
    const clean = filter.search.trim().toLowerCase();
    return !clean || `${document.document_no} ${document.external_document_no || ''} ${document.notes || ''}`.toLowerCase().includes(clean);
  });

  return (
    <section className="page-section inventory-documents-page">
      <div className="section-title-row inventory-documents-heading">
        <div><h3>Inventory Documents</h3><p>Create and manage every document that changes incoming or on-hand stock.</p></div>
        <div className="inventory-create-actions">
          <button className="primary-button" onClick={() => setFormMode({ type: 'purchase', tabId: createClientId() })}>New Purchase</button>
          <button className="secondary-button" onClick={() => setFormMode({ type: 'stock_in_transit', tabId: createClientId() })}>New Stock in Transit</button>
          <button className="secondary-button" onClick={() => setFormMode({ type: 'trade_in', tabId: createClientId() })}>New Trade-In</button>
          <button className="secondary-button" onClick={() => setFormMode({ type: 'stock_adjustment' })}>New Stock Adjustment</button>
          <button className="secondary-button" onClick={() => setFormMode({ type: 'stock_condition_transfer' })}>Condition Transfer</button>
          <button className="secondary-button" onClick={() => setFormMode({ type: 'consignment_intake' })}>Consignment Intake</button>
        </div>
      </div>
      {message && <div className="notice success">{message}</div>}
      {error && <div className="error-box">{error}</div>}
      <div className="inventory-document-stats">
        <StatCard label="Purchases" value={documents.filter((row) => row.document_type === 'purchase').length} />
        <StatCard label="In Transit" value={documents.filter((row) => row.document_type === 'stock_in_transit' && row.status !== 'converted').length} />
        <StatCard label="Trade-Ins" value={documents.filter((row) => row.document_type === 'trade_in').length} />
        <StatCard label="Adjustments" value={documents.filter((row) => row.document_type === 'stock_adjustment').length} />
      </div>
      <div className="panel-card inventory-document-filters">
        <input value={filter.search} onChange={(e) => setFilter({ ...filter, search: e.target.value })} placeholder="Search document number, reference, or notes" />
        <select value={filter.type} onChange={(e) => setFilter({ ...filter, type: e.target.value })}>
          <option value="">All inventory documents</option>
          <option value="purchase">Purchases</option><option value="stock_in_transit">Stock in Transit</option><option value="trade_in">Trade-Ins</option><option value="stock_adjustment">Stock Adjustments</option><option value="stock_condition_transfer">Condition Transfers</option><option value="consignment_intake">Consignment Intake</option><option value="consignment_return">Consignment Returns</option>
        </select>
        <button className="secondary-button" onClick={() => loadInventoryDocuments()}>Refresh</button>
      </div>
      <div className="inventory-document-layout">
        <div className="panel-card table-wrap inventory-document-list"><table><thead><tr><th>Number</th><th>Date</th><th>Type</th><th>Reference</th><th>Status</th><th>Total</th></tr></thead><tbody>
          {visibleDocuments.map((document) => <tr key={document.id} className={selected?.id === document.id ? 'selected-row' : ''} onClick={() => loadInventoryItems(document)}><td><strong>{document.document_no}</strong></td><td>{fmtDate(document.document_date || document.created_at)}</td><td>{documentTypeLabel(document.document_type)}</td><td>{document.external_document_no || '-'}</td><td>{document.status}</td><td>{money(document.total_amount)}</td></tr>)}
          {!visibleDocuments.length && <EmptyRow colSpan={6} text="No inventory documents match this filter." />}
        </tbody></table></div>
        <div className="panel-card inventory-document-detail">
          {!selected ? <div className="muted-box">Select an inventory document to view its items and actions.</div> : <>
            <div className="inventory-document-detail-head"><div><span>{documentTypeLabel(selected.document_type)}</span><h3>{selected.document_no}</h3><small>{fmtDate(selected.document_date || selected.created_at)} · {selected.status}</small></div><div className="inventory-document-actions">
              <button className="secondary-button" onClick={() => setPreviewId(selected.id)}>Print or Save PDF</button>
              {['purchase', 'stock_in_transit'].includes(selected.document_type) && <button className="secondary-button" disabled={busy} onClick={() => setFormMode({ type: selected.document_type, document: selected, tabId: createClientId() })}>Edit</button>}
              {selected.document_type === 'stock_in_transit' && selected.status !== 'converted' && <button className="primary-button" disabled={busy} onClick={convertTransit}>Receive Stock</button>}
              {['purchase', 'stock_in_transit'].includes(selected.document_type) && <button className="danger-button" disabled={busy} onClick={deletePurchaseLike}>Delete</button>}
            </div></div>
            {selected.notes && <p className="inventory-document-notes">{selected.notes}</p>}
            <div className="table-wrap"><table><thead><tr><th>Code</th><th>Item</th><th>Qty</th><th>Cost</th><th>Total</th></tr></thead><tbody>
              {items.map((item) => <tr key={item.id}><td>{item.item_code || '-'}</td><td>{item.description}</td><td>{numberValue(item.qty)}</td><td>{money(item.unit_cost || item.unit_price)}</td><td>{money(item.line_total)}</td></tr>)}
              {!items.length && <EmptyRow colSpan={5} text="No items found." />}
            </tbody></table></div>
          </>}
        </div>
      </div>
      {previewId && <DocumentPreviewModal documentId={previewId} onClose={() => setPreviewId('')} />}
      {transitArrivalDocument && <TransitArrivalModal
        document={transitArrivalDocument}
        onClose={() => setTransitArrivalDocument(null)}
        onSaved={async (result) => {
          const transitNo = transitArrivalDocument.document_no;
          setTransitArrivalDocument(null);
          setMessage(`${transitNo} arrived. Purchase ${result?.document_no || ''} created; ${money(result?.shipping_cost || 0)} posted as shipping/arrival cost.`);
          await loadInventoryDocuments();
        }}
      />}
    </section>
  );
}

function StockConditionTransferForm({ onClose, onSaved }) {
  const [documentDate, setDocumentDate] = useState(todayInputDate());
  const [search, setSearch] = useState('');
  const [products, setProducts] = useState([]);
  const [selected, setSelected] = useState(null);
  const [fromBucket, setFromBucket] = useState('sellable');
  const [toBucket, setToBucket] = useState('damaged');
  const [qty, setQty] = useState(1);
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const timeout = setTimeout(async () => {
      const clean = search.trim().replace(/,/g, ' ');
      let query = supabase.from('product_stock_view').select('product_id,item_code,name,barcode,brand_name,category_name,avg_cost,sellable_qty,reserved_qty,damaged_qty,checking_qty,available_qty,track_inventory,inventory_ownership,is_wholesale_linked').eq('is_active', true).eq('track_inventory', true).order('item_code').limit(clean ? 500 : 80);
      if (clean) { const seed = productSearchSeed(clean); query = query.or(`item_code.ilike.%${seed}%,name.ilike.%${seed}%,barcode.ilike.%${seed}%,brand_name.ilike.%${seed}%,category_name.ilike.%${seed}%`); }
      const { data, error: productError } = await query;
      if (productError) setError(productError.message); else setProducts(rankProductSearchResults(data || [], clean));
    }, 160);
    return () => clearTimeout(timeout);
  }, [search]);

  const bucketQty = (product, bucket) => bucket === 'sellable' ? numberValue(product?.sellable_qty) : bucket === 'damaged' ? numberValue(product?.damaged_qty) : numberValue(product?.checking_qty);
  const movableQty = selected && fromBucket === 'sellable' ? Math.max(bucketQty(selected, fromBucket) - numberValue(selected.reserved_qty), 0) : bucketQty(selected, fromBucket);

  async function saveTransfer(event) {
    event.preventDefault(); setError('');
    if (!selected) { setError('Select a product.'); return; }
    if (fromBucket === toBucket) { setError('Choose a different destination condition.'); return; }
    if (numberValue(qty) <= 0 || numberValue(qty) > movableQty) { setError(`Enter a quantity from 0.001 to ${movableQty}.`); return; }
    setBusy(true);
    const { data, error: saveError } = await supabase.rpc('save_stock_condition_transfer_v74', {
      p_product_id: selected.product_id, p_qty: numberValue(qty), p_from_bucket: fromBucket,
      p_to_bucket: toBucket, p_notes: notes.trim(), p_document_date: documentDate
    });
    setBusy(false);
    if (saveError) {
      const migrationMissing = /save_stock_condition_transfer_v74|schema cache|could not find the function/i.test(saveError.message || '');
      setError(`${saveError.message}${migrationMissing ? '. Run migration 074_inventory_conditions_reservations_consignment_dashboard.sql in Supabase.' : ''}`);
      return;
    }
    window.alert(`${data?.document_no || 'Condition transfer'} saved. No cashflow or cost was changed.`);
    onSaved?.();
  }

  return <div className="document-form-panel stock-condition-form">
      <SavingOverlay active={busy} />
    <div className="section-title-row"><div><h3>Stock Condition Transfer</h3><p>Move the same physical units between Sellable, Damaged, and Checking. This creates an audit document but no cashflow and no cost change.</p></div><button type="button" className="secondary-button" onClick={onClose}>Close</button></div>
    {error && <div className="error-box">{error}</div>}
    <form onSubmit={saveTransfer}>
      <div className="condition-transfer-layout">
        <div className="panel-card condition-product-picker"><label>Find product<input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Code, name, or barcode" /></label><div>{products.map((product) => <button type="button" key={product.product_id} className={`${selected?.product_id === product.product_id ? 'selected' : ''} ${productOriginClass(product)}`} onClick={() => setSelected(product)}><strong>{product.item_code}</strong><span>{product.name}</span><ProductOriginBadges product={product} compact /><small>Sellable {numberValue(product.sellable_qty)} · Damaged {numberValue(product.damaged_qty)} · Checking {numberValue(product.checking_qty)}</small></button>)}</div></div>
        <div className="panel-card condition-transfer-fields">
          <div className="condition-selected-product">{selected ? <><span>{selected.item_code}</span><strong>{selected.name}</strong><small>{numberValue(selected.reserved_qty)} reserved · {movableQty} movable from {fromBucket}</small></> : <span>Select a product from the list</span>}</div>
          <div className="condition-arrow-grid"><label>From<select value={fromBucket} onChange={(event) => { const value = event.target.value; setFromBucket(value); if (value === toBucket) setToBucket(value === 'sellable' ? 'damaged' : 'sellable'); }}><option value="sellable">Sellable</option><option value="damaged">Damaged</option><option value="checking">Checking</option></select></label><span>→</span><label>To<select value={toBucket} onChange={(event) => setToBucket(event.target.value)}><option value="sellable">Sellable</option><option value="damaged">Damaged</option><option value="checking">Checking</option></select></label></div>
          <label>Quantity<input type="number" min="0.001" max={movableQty || undefined} step="0.001" value={qty} onFocus={selectAllText} onChange={(event) => setQty(event.target.value)} /></label>
          <label>Date<input type="date" value={documentDate} onChange={(event) => setDocumentDate(event.target.value)} /></label>
          <label>Reason / reference<textarea value={notes} onChange={(event) => setNotes(event.target.value)} placeholder="Damaged on arrival, supplier replacement received, inspection completed..." required /></label>
          <button className="primary-button" disabled={busy || !selected}>{busy ? 'Saving...' : 'Save Condition Transfer'}</button>
        </div>
      </div>
    </form>
  </div>;
}

function ConsignmentDocumentForm({ documentType = 'consignment_intake', onClose, onSaved }) {
  const isReturn = documentType === 'consignment_return';
  const [owners, setOwners] = useState([]);
  const [ownerId, setOwnerId] = useState('');
  const [products, setProducts] = useState([]);
  const [search, setSearch] = useState('');
  const [lines, setLines] = useState([]);
  const [documentDate, setDocumentDate] = useState(todayInputDate());
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => { (async () => { const { data, error: ownerError } = await supabase.from('customers').select('id,name,phone').eq('is_supplier', true).order('name').limit(1500); if (ownerError) setError(ownerError.message); else setOwners(data || []); })(); }, []);
  useEffect(() => {
    if (!ownerId) { setProducts([]); return undefined; }
    const timeout = setTimeout(async () => {
      const clean = search.trim().replace(/,/g, ' ');
      let query = supabase.from('product_stock_view').select('product_id,item_code,name,avg_cost,consignment_unit_payout,inventory_ownership,consignment_owner_id,sellable_qty,reserved_qty,damaged_qty,checking_qty,available_qty').eq('is_active', true).eq('inventory_ownership', 'consignment').eq('consignment_owner_id', ownerId).order('item_code').limit(300);
      if (clean) { const seed = productSearchSeed(clean); query = query.or(`item_code.ilike.%${seed}%,name.ilike.%${seed}%`); }
      const { data, error: productError } = await query;
      if (productError) {
        const migrationMissing = /inventory_ownership|schema cache/i.test(productError.message || '');
        setError(`${productError.message}${migrationMissing ? '. Run migration 074_inventory_conditions_reservations_consignment_dashboard.sql in Supabase.' : ''}`);
      } else setProducts(rankProductSearchResults(data || [], clean));
    }, 160);
    return () => clearTimeout(timeout);
  }, [ownerId, search]);

  function addProduct(product) {
    if (lines.some((line) => line.product_id === product.product_id)) return;
    setLines((current) => [...current, { ...product, id: createClientId(), qty: 1, unit_cost: numberValue(product.consignment_unit_payout ?? product.avg_cost), source_bucket: 'sellable' }]);
  }
  function updateLine(id, patch) { setLines((current) => current.map((line) => line.id === id ? { ...line, ...patch } : line)); }
  function removeLine(id) { setLines((current) => current.filter((line) => line.id !== id)); }
  function bucketAvailable(line) { return line.source_bucket === 'damaged' ? numberValue(line.damaged_qty) : line.source_bucket === 'checking' ? numberValue(line.checking_qty) : numberValue(line.available_qty); }

  async function saveConsignment(event) {
    event.preventDefault(); setError('');
    if (!ownerId) { setError('Select the consignment owner.'); return; }
    if (!lines.length) { setError('Add at least one consignment product.'); return; }
    const invalid = lines.find((line) => numberValue(line.qty) <= 0 || (isReturn && numberValue(line.qty) > bucketAvailable(line)));
    if (invalid) { setError(isReturn ? `${invalid.item_code}: only ${bucketAvailable(invalid)} units can be returned from ${invalid.source_bucket}.` : 'Every quantity must be greater than zero.'); return; }
    setBusy(true);
    const { data, error: saveError } = await supabase.rpc('save_consignment_document_v74', {
      p_document_type: documentType, p_owner_id: ownerId, p_items: lines.map((line) => ({ product_id: line.product_id, item_code: line.item_code, qty: numberValue(line.qty), unit_cost: numberValue(line.unit_cost), source_bucket: line.source_bucket })), p_notes: notes.trim(), p_document_date: documentDate
    });
    setBusy(false);
    if (saveError) {
      const migrationMissing = /save_consignment_document_v74|schema cache|could not find the function/i.test(saveError.message || '');
      setError(`${saveError.message}${migrationMissing ? '. Run migration 074_inventory_conditions_reservations_consignment_dashboard.sql in Supabase.' : ''}`);
      return;
    }
    window.alert(`${data?.document_no || 'Consignment document'} saved. ${isReturn ? 'The units were removed without cashflow.' : 'No owner payable was created yet; it is created when each unit sells.'}`);
    onSaved?.();
  }

  return <div className="document-form-panel consignment-form">
      <SavingOverlay active={busy} />
    <div className="section-title-row"><div><h3>{isReturn ? 'Consignment Return to Owner' : 'Consignment Intake'}</h3><p>{isReturn ? 'Return unsold or damaged consignment stock to its owner without creating cash movement.' : 'Receive stock owned by another person. Their agreed payout becomes product cost; the payable is created only when the item sells.'}</p></div><button type="button" className="secondary-button" onClick={onClose}>Close</button></div>
    {error && <div className="error-box">{error}</div>}
    <form onSubmit={saveConsignment}>
      <div className="purchase-form-grid"><label>Owner / supplier<select value={ownerId} onChange={(event) => { setOwnerId(event.target.value); setLines([]); }} required><option value="">Select owner</option>{owners.map((owner) => <option key={owner.id} value={owner.id}>{owner.name}{owner.phone ? ` · ${owner.phone}` : ''}</option>)}</select></label><label>Date<input type="date" value={documentDate} onChange={(event) => setDocumentDate(event.target.value)} /></label><label className="wide-field">Notes<input value={notes} onChange={(event) => setNotes(event.target.value)} placeholder="Agreement, reference, or reason" /></label></div>
      {!ownerId ? <div className="muted-box">Select an owner. Consignment products assigned to that profile will appear here.</div> : <div className="consignment-layout">
        <div className="panel-card condition-product-picker"><label>Find consignment product<input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Code or name" /></label><div>{products.map((product) => <button type="button" key={product.product_id} disabled={lines.some((line) => line.product_id === product.product_id)} onClick={() => addProduct(product)}><strong>{product.item_code}</strong><span>{product.name}</span><small>Sellable {numberValue(product.available_qty)} · Damaged {numberValue(product.damaged_qty)} · Payout {money(product.consignment_unit_payout ?? product.avg_cost)}</small></button>)}{!products.length && <div className="muted-box">No products assigned to this owner. Create or edit a Product and set Ownership to Consignment first.</div>}</div></div>
        <div className="panel-card table-wrap"><table><thead><tr><th>Product</th>{isReturn && <th>From</th>}<th>Qty</th><th>Owner payout</th><th>Value</th><th></th></tr></thead><tbody>{lines.map((line) => <tr key={line.id}><td><strong>{line.item_code}</strong><small className="table-subtext">{line.name}</small></td>{isReturn && <td><select value={line.source_bucket} onChange={(event) => updateLine(line.id, { source_bucket: event.target.value })}><option value="sellable">Sellable ({numberValue(line.available_qty)})</option><option value="damaged">Damaged ({numberValue(line.damaged_qty)})</option><option value="checking">Checking ({numberValue(line.checking_qty)})</option></select></td>}<td><input type="number" min="0.001" max={isReturn ? bucketAvailable(line) : undefined} step="0.001" value={line.qty} onChange={(event) => updateLine(line.id, { qty: event.target.value })} /></td><td><input type="number" min="0" step="0.01" readOnly={isReturn} value={line.unit_cost} onChange={(event) => updateLine(line.id, { unit_cost: event.target.value })} /></td><td>{money(numberValue(line.qty) * numberValue(line.unit_cost))}</td><td><button type="button" className="small-button danger" onClick={() => removeLine(line.id)}>Remove</button></td></tr>)}{!lines.length && <EmptyRow colSpan={isReturn ? 6 : 5} text="Add consignment products from the list." />}</tbody></table></div>
      </div>}
      <div className="form-footer-actions"><button type="button" className="secondary-button" onClick={onClose}>Close</button><button className="primary-button" disabled={busy || !ownerId || !lines.length}>{busy ? 'Saving...' : isReturn ? 'Save Consignment Return' : 'Save Consignment Intake'}</button></div>
    </form>
  </div>;
}

function StockAdjustmentForm({ onClose, onSaved }) {
  const [documentDate, setDocumentDate] = useState(todayInputDate());
  const [notes, setNotes] = useState('');
  const [search, setSearch] = useState('');
  const [products, setProducts] = useState([]);
  const [lines, setLines] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const timeout = setTimeout(async () => {
      let query = supabase.from('product_stock_view').select('product_id, item_code, name, barcode, brand_name, category_name, avg_cost, sellable_qty, reserved_qty, damaged_qty, checking_qty, available_qty, track_inventory, inventory_ownership, is_wholesale_linked').eq('is_active', true).eq('track_inventory', true).order('item_code').limit(search.trim() ? 500 : 80);
      const clean = search.trim().replace(/,/g, ' ');
      if (clean) {
        const seed = productSearchSeed(clean);
        query = query.or(`item_code.ilike.%${seed}%,name.ilike.%${seed}%,barcode.ilike.%${seed}%,brand_name.ilike.%${seed}%,category_name.ilike.%${seed}%`);
      }
      const { data, error: productError } = await query;
      if (productError) setError(productError.message); else setProducts(rankProductSearchResults(data || [], clean));
    }, 180);
    return () => clearTimeout(timeout);
  }, [search]);

  function addLine(product) {
    const usedBuckets = new Set(lines.filter((line) => line.product_id === product.product_id).map((line) => line.bucket));
    const nextBucket = ['sellable', 'damaged', 'checking'].find((bucket) => !usedBuckets.has(bucket));
    if (!nextBucket) { setError(`${product.item_code} already has a line for every stock bucket.`); return; }
    setError('');
    setLines((current) => [...current, {
      id: createClientId(), product_id: product.product_id, item_code: product.item_code, description: product.name,
      avg_cost: numberValue(product.avg_cost), sellable_qty: numberValue(product.sellable_qty), reserved_qty: numberValue(product.reserved_qty),
      damaged_qty: numberValue(product.damaged_qty), checking_qty: numberValue(product.checking_qty), available_qty: numberValue(product.available_qty),
      qty: 1, bucket: nextBucket
    }]);
  }

  function updateLine(id, changes) {
    const source = lines.find((line) => line.id === id);
    if (source && changes.bucket && lines.some((line) => line.id !== id && line.product_id === source.product_id && line.bucket === changes.bucket)) {
      setError(`${source.item_code} already has a ${changes.bucket} adjustment line.`);
      return;
    }
    setError('');
    setLines((current) => current.map((line) => line.id === id ? { ...line, ...changes } : line));
  }

  function adjustmentBucketQuantity(line) {
    if (line.bucket === 'damaged') return numberValue(line.damaged_qty);
    if (line.bucket === 'checking') return numberValue(line.checking_qty);
    return numberValue(line.sellable_qty);
  }

  function adjustmentMaximumReduction(line) {
    if (line.bucket === 'sellable') return numberValue(line.available_qty);
    return adjustmentBucketQuantity(line);
  }

  async function saveAdjustment(event) {
    event.preventDefault();
    setError('');
    const valid = lines.filter((line) => numberValue(line.qty) !== 0);
    if (!valid.length) { setError('Add at least one item with a non-zero quantity change.'); return; }
    setBusy(true);
    const { data, error: saveError } = await supabase.rpc('save_stock_adjustment_v64', {
      p_header: { document_date: documentDate, notes: notes.trim() || null },
      p_items: valid.map((line) => ({ product_id: line.product_id, item_code: line.item_code, description: line.description, qty: numberValue(line.qty), bucket: line.bucket }))
    });
    setBusy(false);
    if (saveError) {
      const migrationMissing = /save_stock_adjustment_v64|schema cache|could not find the function/i.test(saveError.message || '');
      setError(`${saveError.message}${migrationMissing ? '. Run migration 064_quantity_only_stock_adjustments.sql in Supabase.' : ''}`);
    }
    else { onSaved?.(data); }
  }

  return (
    <form className="inventory-adjustment-form" onSubmit={saveAdjustment}>
      <SavingOverlay active={busy} />
      <div className="section-title-row"><div><h3>New Stock Adjustment</h3><p>Correct counted quantities without changing product cost, selling price, cash, or bank balances.</p></div><button type="button" className="secondary-button" onClick={onClose}>Close</button></div>
      {error && <div className="error-box">{error}</div>}
      <div className="panel-card inventory-adjustment-header"><label>Document number<input value="Assigned on save" readOnly /></label><label>Date<input type="date" value={documentDate} onChange={(e) => setDocumentDate(e.target.value)} /></label><label className="wide-field">Reason <InfoTip text="Explain why the physical count is being corrected. This note stays with the audit document." /><input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Example: physical stock count correction" required /></label></div>
      <div className="inventory-adjustment-layout">
        <div className="panel-card adjustment-product-picker"><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search products by code, name, or barcode" /><div className="adjustment-product-list">{products.map((product) => <button type="button" key={product.product_id} className={productOriginClass(product)} onClick={() => addLine(product)}><strong>{product.item_code}</strong><span>{product.name}</span><ProductOriginBadges product={product} compact /><small>Available {numberValue(product.available_qty)}{numberValue(product.reserved_qty) > 0 ? ` · Reserved ${numberValue(product.reserved_qty)}` : ''}</small></button>)}</div></div>
        <div className="panel-card table-wrap"><table><thead><tr><th>Code</th><th>Item</th><th>Stock bucket <InfoTip text="Sellable changes normal shop stock. Damaged and Checking change their separate non-sellable quantities. Reserved units cannot be removed here." /></th><th>Current</th><th>Quantity change <InfoTip text="Use a positive number to add stock or a negative number to remove stock. Existing average cost is used internally and is never changed." /></th><th></th></tr></thead><tbody>
          {lines.map((line) => <tr key={line.id}><td><strong>{line.item_code}</strong></td><td>{line.description}<small className="adjustment-cost-note">Valued at existing average cost {money(line.avg_cost)}</small></td><td><select value={line.bucket} onChange={(e) => updateLine(line.id, { bucket: e.target.value })}><option value="sellable">Sellable</option><option value="damaged">Damaged</option><option value="checking">Checking</option></select></td><td><strong>{adjustmentBucketQuantity(line)}</strong>{line.bucket === 'sellable' && numberValue(line.reserved_qty) > 0 && <small className="adjustment-reserved-note">{numberValue(line.reserved_qty)} reserved</small>}</td><td><input className="table-number-input" type="number" step="1" min={-adjustmentMaximumReduction(line)} value={line.qty} onChange={(e) => updateLine(line.id, { qty: e.target.value })} /></td><td><button type="button" className="small-button danger" onClick={() => setLines((current) => current.filter((item) => item.id !== line.id))}>Remove</button></td></tr>)}
          {!lines.length && <EmptyRow colSpan={6} text="Select products from the list to build the adjustment." />}
        </tbody></table></div>
      </div>
      <div className="inventory-adjustment-save"><button className="primary-button" disabled={busy}>{busy ? 'Saving...' : 'Save Stock Adjustment'}</button></div>
    </form>
  );
}

function StockPage({ onOpenDocuments }) {
  const [rows, setRows] = useState([]);
  const [categories, setCategories] = useState([]);
  const [selectedCategoryId, setSelectedCategoryId] = useState('all');
  const [searchBy, setSearchBy] = useState('any');
  const [search, setSearch] = useState('');
  const [filterMode, setFilterMode] = useState('category');
  const [stockView, setStockView] = useState('all');
  const [importingStock, setImportingStock] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [selectedStockProduct, setSelectedStockProduct] = useState(null);
  const [movementProduct, setMovementProduct] = useState(null);
  const [stockMovements, setStockMovements] = useState([]);
  const [movementBusy, setMovementBusy] = useState(false);
  const [movementError, setMovementError] = useState('');
  const [movementPreset, setMovementPreset] = useState('month');
  const [movementFrom, setMovementFrom] = useState(() => { const now = businessCalendarDate(); return localDateInput(new Date(now.getFullYear(), now.getMonth(), 1)); });
  const [movementTo, setMovementTo] = useState(todayInputDate());

  useEffect(() => { loadCategories(); }, []);
  useEffect(() => {
    const timeout = setTimeout(() => loadStock(), 180);
    return () => clearTimeout(timeout);
  }, [selectedCategoryId, stockView, searchBy, search, filterMode, categories.length]);
  useRealtimeRefresh(['products', 'stock_balances', 'stock_movements', 'documents', 'document_items'], loadStock);
  useRealtimeRefresh(['categories'], () => { loadCategories(); loadStock(); });

  useEffect(() => {
    if (movementProduct) loadStockMovements(movementProduct);
  }, [movementProduct?.product_id, movementPreset, movementFrom, movementTo]);

  async function loadCategories() {
    const { data, error: categoryError } = await supabase.from('categories').select('id, name, parent_id, path').order('path', { ascending: true });
    if (categoryError) setError(categoryError.message);
    else setCategories(data || []);
  }

  async function loadStock() {
    setError('');
    let query = supabase
      .from('product_stock_view')
      .select('*')
      .eq('track_inventory', true)
      .order('category_path', { ascending: true })
      .order('item_code', { ascending: true })
      .limit(1000);

    const cleanSearch = search.trim();
    const usingLiveSearch = filterMode === 'search' && cleanSearch.length > 0;

    if (!usingLiveSearch) {
      if (selectedCategoryId === 'uncategorized') query = query.is('category_id', null);
      else if (selectedCategoryId !== 'all') {
        const ids = categoryDescendantIds(categories, selectedCategoryId);
        query = query.in('category_id', ids.length ? ids : [selectedCategoryId]);
      }
    }

    if (usingLiveSearch) query = applySearchToProductQuery(query, searchBy, cleanSearch);

    const { data, error: stockError } = await query;
    if (stockError) {
      setError(stockError.message);
      return;
    }

    let filtered = data || [];
    if (stockView === 'in_stock') filtered = filtered.filter((row) => numberValue(row.sellable_qty) > 0);
    if (stockView === 'zero') filtered = filtered.filter((row) => numberValue(row.sellable_qty) === 0);
    if (stockView === 'negative') filtered = filtered.filter((row) => numberValue(row.sellable_qty) < 0);
    if (stockView === 'low') filtered = filtered.filter((row) => numberValue(row.sellable_qty) > 0 && numberValue(row.sellable_qty) <= numberValue(row.min_stock_level, 1));
    if (stockView === 'in_transit') filtered = filtered.filter((row) => numberValue(row.in_transit_qty) > 0);
    if (stockView === 'reserved') filtered = filtered.filter((row) => numberValue(row.reserved_qty) > 0);
    if (stockView === 'consignment') filtered = filtered.filter((row) => row.inventory_ownership === 'consignment');
    if (stockView === 'damaged') filtered = filtered.filter((row) => numberValue(row.damaged_qty) > 0);
    if (stockView === 'unavailable') filtered = filtered.filter((row) => numberValue(row.available_qty) <= 0);
    if (stockView === 'inactive') filtered = filtered.filter((row) => row.status === 'inactive' || !row.is_active);
    setRows(filtered);
  }

  async function loadStockMovements(product = movementProduct) {
    if (!product?.product_id) return;
    setMovementBusy(true);
    setMovementError('');
    const { data, error: movementLoadError } = await supabase
      .from('stock_movements')
      .select('id, product_id, document_id, movement_type, qty, unit_cost, notes, created_at')
      .eq('product_id', product.product_id)
      .order('created_at', { ascending: false })
      .limit(2000);
    if (movementLoadError) {
      setStockMovements([]);
      setMovementError(movementLoadError.message);
      setMovementBusy(false);
      return;
    }

    const documentIds = [...new Set((data || []).map((movement) => movement.document_id).filter(Boolean))];
    const documentRes = documentIds.length
      ? await supabase.from('documents').select('id, document_no, document_type, document_date, status').in('id', documentIds)
      : { data: [], error: null };
    if (documentRes.error) {
      setStockMovements([]);
      setMovementError(documentRes.error.message);
      setMovementBusy(false);
      return;
    }
    const documentMap = new Map((documentRes.data || []).map((document) => [document.id, document]));
    const customFirst = movementFrom && movementTo && movementFrom > movementTo ? movementTo : movementFrom;
    const customLast = movementFrom && movementTo && movementFrom > movementTo ? movementFrom : movementTo;
    const range = movementPreset === 'all'
      ? { start: null, end: null }
      : cashflowDateRange(movementPreset, customFirst, customLast);
    const filteredMovements = (data || []).map((movement) => ({
      ...movement,
      document: documentMap.get(movement.document_id) || null
    })).filter((movement) => {
      const effectiveDate = new Date(movement.document?.document_date || movement.created_at);
      if (range.start && effectiveDate < range.start) return false;
      if (range.end && effectiveDate >= range.end) return false;
      return true;
    });
    setStockMovements(filteredMovements);
    setMovementBusy(false);
  }

  function openStockMovementHistory(product) {
    if (!product) return;
    setMovementError('');
    setStockMovements([]);
    setMovementProduct(product);
  }

  function stockMovementLabel(type) {
    return ({
      opening: 'Opening stock',
      purchase_receive: 'Purchase received',
      sale: 'Sale',
      return_sellable: 'Return / Swap in',
      return_damaged: 'Damaged return',
      stock_adjustment: 'Stock adjustment',
      reserve: 'Reserved',
      release_reserve: 'Reservation released',
      stock_in_transit: 'Added to transit',
      receive_from_transit: 'Received from transit',
      damage: 'Moved to damaged',
      checking: 'Moved to checking'
    })[type] || String(type || 'Movement').replaceAll('_', ' ');
  }

  async function handleStockImport(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    setImportingStock(true);
    setError('');
    setMessage('Reading stock file...');
    try {
      const workbook = XLSX.read(await file.arrayBuffer(), { type: 'array' });
      const sheet = workbook.Sheets[workbook.SheetNames[0]];
      const sourceRows = XLSX.utils.sheet_to_json(sheet, { defval: '' });
      if (!sourceRows.length) throw new Error('The selected file has no stock rows.');

      const requested = new Map();
      let incomplete = 0;
      let negativesReset = 0;
      sourceRows.forEach((row) => {
        const itemCode = String(firstCell(row, ['sku', 'code', 'item code', 'product code', 'product_code'])).trim();
        const qtyRaw = firstCell(row, ['quantity', 'qty', 'qty.', 'stock', 'stock quantity', 'sellable stock']);
        if (!itemCode || qtyRaw === '') {
          incomplete += 1;
          return;
        }
        const importedQty = numberValue(qtyRaw, 0);
        if (importedQty < 0) negativesReset += 1;
        requested.set(itemCode, Math.max(importedQty, 0));
      });

      const { data: productRows, error: productError } = await supabase
        .from('products')
        .select('id, item_code, track_inventory')
        .limit(3000);
      if (productError) throw productError;
      const productsByCode = new Map((productRows || []).map((product) => [String(product.item_code), product]));

      const stockPayloads = [];
      let missingProducts = 0;
      let nonStockSkipped = 0;
      requested.forEach((qty, itemCode) => {
        const product = productsByCode.get(itemCode);
        if (!product) {
          missingProducts += 1;
          return;
        }
        if (product.track_inventory === false) {
          nonStockSkipped += 1;
          return;
        }
        stockPayloads.push({ product_id: product.id, sellable_qty: qty });
      });

      for (const batch of chunkRows(stockPayloads)) {
        const { error: stockError } = await supabase.from('stock_balances').upsert(batch, { onConflict: 'product_id' });
        if (stockError) throw stockError;
      }

      setMessage(`Stock import complete. Updated ${stockPayloads.length} products. ${negativesReset} negative ${negativesReset === 1 ? 'quantity was' : 'quantities were'} changed to zero. Skipped ${missingProducts} unknown product codes, ${nonStockSkipped} non-stock items, and ${incomplete} incomplete rows.`);
      await loadStock();
    } catch (importError) {
      setError(importError.message || String(importError));
      setMessage('');
    } finally {
      setImportingStock(false);
    }
  }

  const totalCostValue = rows.filter((row) => row.inventory_ownership !== 'consignment').reduce((sum, row) => sum + numberValue(row.sellable_qty) * numberValue(row.avg_cost), 0);
  const totalConsignmentValue = rows.filter((row) => row.inventory_ownership === 'consignment').reduce((sum, row) => sum + numberValue(row.sellable_qty) * numberValue(row.consignment_unit_payout ?? row.avg_cost), 0);
  const totalSaleValue = rows.reduce((sum, row) => sum + numberValue(row.sellable_qty) * numberValue(row.selling_price), 0);
  const totalAvailableSaleValue = rows.reduce((sum, row) => sum + numberValue(row.available_qty) * numberValue(row.selling_price), 0);
  const totalInTransitValue = rows.reduce((sum, row) => sum + numberValue(row.in_transit_qty) * numberValue(row.avg_cost), 0);
  const totalReserved = rows.reduce((sum, row) => sum + numberValue(row.reserved_qty), 0);
  const categoryCounts = categoryCountsWithParents(categories, rows);

  return (
    <section className="products-screen">
      <div className="action-toolbar compact-toolbar">
        <button className="toolbar-button" onClick={() => { loadCategories(); loadStock(); }}><span>↻</span>Refresh</button>
        <button className="toolbar-button" disabled={!selectedStockProduct} title={selectedStockProduct ? `View stock movements for ${selectedStockProduct.name}` : 'Select a stock item first'} onClick={() => openStockMovementHistory(selectedStockProduct)}><span>↕</span>Movements</button>
        <button className="toolbar-button" onClick={onOpenDocuments}><span>▣</span>Stock adjustment</button>
        <button className="toolbar-button" onClick={onOpenDocuments}><span>⇣</span>Receive purchase</button>
        <button className="toolbar-button" onClick={onOpenDocuments}><span>⏳</span>Transit docs</button>
        <button className="toolbar-button" onClick={onOpenDocuments}><span>▤</span>Reservation docs</button>
        <label className={`toolbar-button file-toolbar-button ${importingStock ? 'disabled' : ''}`}>
          <span>↓</span>{importingStock ? 'Importing...' : 'Import Stock'}
          <input type="file" accept=".csv,.xlsx,.xls" disabled={importingStock} onChange={handleStockImport} />
        </label>
      </div>

      <div className="inventory-layout">
        <CategoryTree
          categories={categories}
          selectedCategoryId={selectedCategoryId}
          setSelectedCategoryId={(id) => { setSelectedCategoryId(id); setFilterMode('category'); }}
          counts={categoryCounts}
          totalCount={rows.length}
        />

        <div className="inventory-main">
          <div className="inventory-search-bar stock-search-bar">
            <select value={searchBy} onChange={(e) => { setSearchBy(e.target.value); if (search.trim()) setFilterMode('search'); }}>
              {PRODUCT_SEARCH_FIELDS.map((field) => <option key={field.value} value={field.value}>{field.label}</option>)}
            </select>
            <input value={search} onFocus={selectAllText} onChange={(e) => { setSearch(e.target.value); setFilterMode(e.target.value.trim() ? 'search' : 'category'); }} placeholder="Live search by selected field" />
            <button className="secondary-button" onClick={() => { setSearch(''); setSearchBy('any'); setFilterMode('category'); setSelectedCategoryId('all'); }}>Clear</button>
            <span className="count-label">{filterMode === 'search' && search.trim() ? 'Live search across all stock' : 'Category filter'} · Rows: {rows.length}</span>
          </div>

          <div className="stock-filter-row">
            {STOCK_FILTERS.map((filter) => (
              <button
                key={filter.value}
                className={stockView === filter.value ? 'stock-filter active' : 'stock-filter'}
                title={filter.description}
                onClick={() => setStockView(filter.value)}
              >
                {filter.label}
              </button>
            ))}
          </div>

          <div className="mini-stats-row stock-stats-grid">
            <StatCard label="Shop-owned stock cost" value={money(totalCostValue)} />
            <StatCard label="Consignment payout value" value={money(totalConsignmentValue)} />
            <StatCard label="Sellable stock sale value" value={money(totalSaleValue)} />
            <StatCard label="Available sale value" value={money(totalAvailableSaleValue)} />
            <StatCard label="In-transit value" value={money(totalInTransitValue)} />
            <StatCard label="Reserved quantity" value={totalReserved} />
          </div>

          <div className="notice slim-notice stock-guide-note"><strong>Stock quantity guide</strong><InfoTip text="Qty is sellable physical stock. Available is Qty minus Reserved. Delivery orders, review sales, and reservation orders reserve automatically. In Transit is incoming shop stock not yet received. Warranty and Damaged are non-sellable quantities. Consignment is physically here but remains owned by its supplier until sold." /></div>

          {message && <div className="notice success">{message}</div>}
          {error && <div className="error-box">{error}</div>}

          <div className="panel-card table-wrap inventory-table-wrap">
            <table>
              <thead>
                <tr>
                  <th>SKU / Code</th>
                  <th>Name</th>
                  <th>Ownership</th>
                  <th>Qty</th>
                  <th>Reserved</th>
                  <th>Available</th>
                  <th>In Transit</th>
                  <th>Warranty / Damaged</th>
                  <th>Cost</th>
                  <th>Price</th>
                  <th>Total Cost</th>
                  <th>Total Sale</th>
                  <th>Low Level</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const isOut = numberValue(row.sellable_qty) <= 0;
                  const isLow = !isOut && numberValue(row.sellable_qty) <= numberValue(row.min_stock_level, 1);
                  return (
                    <tr key={row.product_id} className={`${isOut ? 'out-of-stock-row' : isLow ? 'low-stock-row' : ''} ${selectedStockProduct?.product_id === row.product_id ? 'selected-row' : ''}`.trim()} onClick={() => setSelectedStockProduct(row)} onDoubleClick={() => openStockMovementHistory(row)}>
                      <td><strong>{row.item_code}</strong></td>
                      <td>{row.name}<ProductOriginBadges product={row} compact /></td>
                      <td><span className={row.inventory_ownership === 'consignment' ? 'status-pill consignment-stock' : 'status-pill tracked-stock'}>{row.inventory_ownership === 'consignment' ? `Consignment · ${row.consignment_owner_name || 'owner'}` : 'Shop owned'}</span></td>
                      <td>{numberValue(row.sellable_qty)}</td>
                      <td>{numberValue(row.reserved_qty)}</td>
                      <td>{numberValue(row.available_qty)}</td>
                      <td>{numberValue(row.in_transit_qty)}</td>
                      <td>{numberValue(row.damaged_qty)}</td>
                      <td>{money(row.avg_cost)}</td>
                      <td>{money(row.selling_price)}</td>
                      <td>{money(numberValue(row.sellable_qty) * numberValue(row.avg_cost))}</td>
                      <td>{money(numberValue(row.sellable_qty) * numberValue(row.selling_price))}</td>
                      <td>{numberValue(row.min_stock_level, 1)}</td>
                      <td><span className={row.status === 'inactive' || !row.is_active ? 'status-pill inactive' : 'status-pill active'}>{row.status || (row.is_active ? 'active' : 'inactive')}</span></td>
                    </tr>
                  );
                })}
                {rows.length === 0 && <EmptyRow colSpan={14} text="No stock rows found." />}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {movementProduct && <div className="modal-backdrop stock-movement-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setMovementProduct(null); }}>
        <div className="modal-card stock-movement-modal">
          <div className="section-title-row">
            <div><span className="eyebrow">Stock movement history</span><h3>{movementProduct.item_code} · {movementProduct.name}</h3><p>Current sellable {numberValue(movementProduct.sellable_qty)} · Reserved {numberValue(movementProduct.reserved_qty)} · Available {numberValue(movementProduct.available_qty)}</p></div>
            <button type="button" className="secondary-button" onClick={() => setMovementProduct(null)}>Close</button>
          </div>
          <div className="stock-movement-range">
            <label>Date range<select value={movementPreset} onChange={(event) => setMovementPreset(event.target.value)}><option value="today">Today</option><option value="yesterday">Yesterday</option><option value="week">This week</option><option value="month">This month</option><option value="all">All time</option><option value="custom">Custom</option></select></label>
            {movementPreset === 'custom' && <><label>From<input type="date" value={movementFrom} onChange={(event) => setMovementFrom(event.target.value)} /></label><label>To<input type="date" value={movementTo} onChange={(event) => setMovementTo(event.target.value)} /></label></>}
            <div className="stock-movement-count"><span>Movements</span><strong>{stockMovements.length}</strong></div>
          </div>
          {movementError && <div className="error-box">{movementError}</div>}
          <div className="table-wrap stock-movement-table-wrap">
            <table><thead><tr><th>Date</th><th>Movement</th><th>Quantity</th><th>Unit cost</th><th>Document</th><th>Notes</th></tr></thead><tbody>
              {stockMovements.map((movement) => {
                const quantity = numberValue(movement.qty);
                return <tr key={movement.id}><td>{fmtDate(movement.document?.document_date || movement.created_at)}</td><td><span className={`stock-movement-type ${movement.movement_type}`}>{stockMovementLabel(movement.movement_type)}</span></td><td className={quantity > 0 ? 'positive-balance' : quantity < 0 ? 'negative-balance' : ''}><strong>{quantity > 0 ? '+' : ''}{quantity}</strong></td><td>{money(movement.unit_cost)}</td><td>{movement.document ? <><strong>{movement.document.document_no}</strong><small>{documentTypeLabel(movement.document.document_type)} · {movement.document.status}</small></> : '-'}</td><td>{movement.notes || '-'}</td></tr>;
              })}
              {!movementBusy && !stockMovements.length && <EmptyRow colSpan={6} text="No stock movements in this date range." />}
              {movementBusy && <EmptyRow colSpan={6} text="Loading stock movements..." />}
            </tbody></table>
          </div>
        </div>
      </div>}
    </section>
  );
}


function DocumentPreviewModal({ documentId, onClose }) {
  const [document, setDocument] = useState(null);
  const [items, setItems] = useState([]);
  const [flows, setFlows] = useState([]);
  const [companySettings, setCompanySettings] = useState(DEFAULT_COMPANY_SETTINGS);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    async function loadPreview() {
      setLoading(true);
      setError('');
      const { data: doc, error: docError } = await supabase.from('documents').select('*').eq('id', documentId).single();
      if (!active) return;
      if (docError) {
        setError(docError.message);
        setLoading(false);
        return;
      }
      const [itemRes, flowRes, customerRes, supplierRes, paymentRes] = await Promise.all([
        supabase.from('document_items').select('*').eq('document_id', documentId).order('created_at'),
        supabase.from('cashflow_entries').select('id, entry_type, account_name, amount, description, created_at, payment_method_id, payment_methods(name)').eq('document_id', documentId).order('created_at'),
        doc.customer_id ? supabase.from('customers').select('id, name, phone, address, due_balance, store_credit_balance').eq('id', doc.customer_id).single() : Promise.resolve({ data: null }),
        doc.supplier_id ? supabase.from('suppliers').select('id, name, phone, address').eq('id', doc.supplier_id).single() : Promise.resolve({ data: null }),
        doc.payment_method_id ? supabase.from('payment_methods').select('id, name').eq('id', doc.payment_method_id).single() : Promise.resolve({ data: null })
      ]);
      if (!active) return;
      const childError = itemRes.error || flowRes.error;
      if (childError) setError(childError.message);
      setDocument({
        ...doc,
        party: customerRes.data || supplierRes.data || null,
        payment_method_name: paymentRes.data?.name || flowRes.data?.[0]?.payment_methods?.name || ''
      });
      setItems(itemRes.data || []);
      setFlows(flowRes.data || []);
      setLoading(false);
    }
    loadPreview();
    return () => { active = false; };
  }, [documentId]);

  useEffect(() => {
    fetchCompanySettings().then(setCompanySettings).catch(() => {});
  }, []);

  const displayAmount = Math.abs(numberValue(document?.total_amount) || numberValue(document?.paid_amount));

  return (
    <div className="modal-backdrop accounting-document-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="accounting-document-modal">
        <div className="accounting-document-header">
          <div>
            <span>{document ? documentTypeLabel(document.document_type) : 'Document'}</span>
            <h2>{document?.document_no || (loading ? 'Loading document...' : 'Document')}</h2>
          </div>
          <div className="accounting-document-actions">
            <button className="secondary-button" disabled={!document} onClick={() => printAccountingDocument(document, items, flows, companySettings)}>Print</button>
            <button className="secondary-button" disabled={!document} onClick={() => downloadAccountingDocumentPdf(document, items, flows, companySettings).catch((pdfError) => setError(pdfError.message || String(pdfError)))}>Save PDF</button>
            <button className="danger-button" onClick={onClose}>Close</button>
          </div>
        </div>

        {error && <div className="error-box">{error}</div>}
        {loading && <div className="document-preview-loading">Loading document details...</div>}
        {!loading && document && <>
          <div className="accounting-document-summary">
            <div><span>Date</span><strong>{fmtDate(document.document_date || document.created_at)}</strong></div>
            <div><span>Customer / Supplier</span><strong>{documentPartyDisplayName(document)}</strong><small>{document.party?.phone || ''}</small></div>
            <div><span>Payment</span><strong>{document.payment_method_name || '-'}</strong></div>
            <div><span>Status</span><strong>{document.status || '-'}</strong></div>
            <div className="amount-card"><span>Document amount</span><strong>{money(displayAmount)}</strong></div>
          </div>

          {document.notes && <div className="accounting-document-notes"><span>Description / Notes</span><p>{document.notes}</p></div>}

          {!!items.length && <div className="accounting-document-section">
            <h3>Items</h3>
            <div className="table-wrap"><table><thead><tr><th>Code</th><th>Description</th><th>Qty</th><th>Unit price</th><th>Discount</th><th>Total</th></tr></thead><tbody>
              {items.map((item) => <tr key={item.id}><td>{item.item_code || '-'}</td><td>{item.description}</td><td>{numberValue(item.qty)}</td><td>{money(item.unit_price || item.unit_cost)}</td><td>{numberValue(item.discount_value) ? item.discount_type === 'percent' ? `${numberValue(item.discount_value)}%` : money(item.discount_value) : '-'}</td><td>{money(item.line_total)}</td></tr>)}
            </tbody></table></div>
          </div>}

          <div className="accounting-document-section">
            <h3>Payment movements</h3>
            <div className="table-wrap"><table><thead><tr><th>Date</th><th>Direction</th><th>Account</th><th>Description</th><th>Amount</th></tr></thead><tbody>
              {flows.map((flow) => <tr key={flow.id}><td>{fmtDate(flow.created_at)}</td><td><span className={`cash-direction-pill ${flow.entry_type}`}>{flow.entry_type.replace('_', ' ')}</span></td><td>{flow.payment_methods?.name || flow.account_name || '-'}</td><td>{flow.description || '-'}</td><td className={flow.entry_type === 'cash_out' ? 'negative-balance' : flow.entry_type === 'cash_in' ? 'positive-balance' : ''}>{money(flow.amount)}</td></tr>)}
              {!flows.length && <EmptyRow colSpan={5} text="No cash movement for this document." />}
            </tbody></table></div>
          </div>
        </>}
      </div>
    </div>
  );
}

function cashflowDateRange(preset, customFrom = '', customTo = '') {
  const now = businessCalendarDate();
  let start = null;
  let end = null;
  if (preset === 'today') {
    start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    end = new Date(start); end.setDate(end.getDate() + 1);
  } else if (preset === 'yesterday') {
    end = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    start = new Date(end); start.setDate(start.getDate() - 1);
  } else if (preset === 'week') {
    const mondayOffset = (now.getDay() + 6) % 7;
    start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - mondayOffset);
    end = new Date(start); end.setDate(end.getDate() + 7);
  } else if (preset === 'month') {
    start = new Date(now.getFullYear(), now.getMonth(), 1);
    end = new Date(now.getFullYear(), now.getMonth() + 1, 1);
  } else if (preset === 'custom') {
    if (customFrom) start = new Date(`${customFrom}T00:00:00`);
    if (customTo) { end = new Date(`${customTo}T00:00:00`); end.setDate(end.getDate() + 1); }
  }
  return {
    start: start ? businessDayStart(localDateInput(start)) : null,
    end: end ? businessDayStart(localDateInput(end)) : null
  };
}

function CustomersSuppliersPage({ isAdmin = false, customerTarget = null, onCustomerTargetHandled } = {}) {
  const [rows, setRows] = useState([]);
  const [selectedId, setSelectedId] = useState('');
  const [partyHistory, setPartyHistory] = useState(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState('');
  const historyRequests = useRef(createLatestRequest());
  const historyProfileId = useRef(selectedId);
  historyProfileId.current = selectedId;
  const currentHistory = partyHistory?.profile_id === selectedId ? partyHistory : null;
  const [paymentMethods, setPaymentMethods] = useState([]);
  const [companySettings, setCompanySettings] = useState(DEFAULT_COMPANY_SETTINGS);
  const [filter, setFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [showAddForm, setShowAddForm] = useState(false);
  const [form, setForm] = useState({ name: '', phone: '', address: '', is_customer: true, is_supplier: false });
  const [showEditForm, setShowEditForm] = useState(false);
  const [showPaymentForm, setShowPaymentForm] = useState(false);
  const [editForm, setEditForm] = useState({ name: '', phone: '', address: '', is_customer: true, is_supplier: false });
  const [savingProfile, setSavingProfile] = useState(false);
  const [savingDocument, setSavingDocument] = useState(false);
  const [deletingProfile, setDeletingProfile] = useState(false);
  const [paymentForm, setPaymentForm] = useState({ amount: '', method_id: '', document_type: 'customer_payment', note: '', cheque_number: '', cheque_date: todayInputDate(), cheque_bank_name: '' });
  const [previewDocumentId, setPreviewDocumentId] = useState('');
  const [showThermalLabel, setShowThermalLabel] = useState(false);
  const [statementBusy, setStatementBusy] = useState(false);
  const [lastPaymentShare, setLastPaymentShare] = useState(null);
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  useEffect(() => {
    loadRows();
    loadPaymentMethods();
    fetchCompanySettings().then(setCompanySettings).catch(() => {});
  }, []);
  useEffect(() => {
    if (!customerTarget?.id || !rows.some((row) => row.id === customerTarget.id)) return;
    setFilter('customers');
    setSearch('');
    setSelectedId(customerTarget.id);
    onCustomerTargetHandled?.();
  }, [customerTarget?.nonce, rows]);
  useEffect(() => {
    setLastPaymentShare(null);
    setShowPaymentForm(false);
    if (selectedId) loadTransactions(selectedId);
    else setPartyHistory(null);
    return () => historyRequests.current.cancel();
  }, [selectedId]);
  useRealtimeRefresh(['customers', 'suppliers', 'documents', 'document_items', 'cashflow_entries', 'party_opening_balances'], () => {
    loadRows();
    if (selectedId) loadTransactions(selectedId);
  });
  useRealtimeRefresh(['payment_methods'], loadPaymentMethods);
  useRealtimeRefresh(['company_settings'], () => fetchCompanySettings().then(setCompanySettings).catch(() => {}));

  const selected = rows.find((row) => row.id === selectedId);
  const selectedOutstanding = currentHistory ? Number(currentHistory.recorded_balance)
    : selected ? Number(selected.due_balance || 0) - Number(selected.store_credit_balance || 0) : 0;
  const hasOutstandingBalance = Math.abs(selectedOutstanding) > 0.005;
  const automaticPaymentDirection = selectedOutstanding < -0.005 ? 'out' : 'in';
  const balanceState = selectedOutstanding > 0.005 ? 'receivable' : selectedOutstanding < -0.005 ? 'payable' : 'settled';
  const selectedPartyPaymentMethod = paymentMethods.find((method) => method.id === paymentForm.method_id);

  useEffect(() => {
    if (!selected) return;
    const documentType = selected.is_supplier && selected.is_customer === false ? 'supplier_payment' : 'customer_payment';
    setPaymentForm((current) => ({
      ...current,
      document_type: documentType,
      amount: hasOutstandingBalance ? String(Math.abs(selectedOutstanding)) : '',
      note: automaticPaymentDirection === 'out' ? 'Balance refund / payment' : 'Balance payment received'
    }));
  }, [selectedId, selectedOutstanding]);

  async function loadRows() {
    setError('');
    const { data, error: rowError } = await supabase
      .from('customers')
      .select('id, name, phone, address, due_balance, store_credit_balance, is_customer, is_supplier, party_code')
      .order('name', { ascending: true })
      .limit(1500);
    if (rowError) setError(`${rowError.message}${/party_code/i.test(rowError.message || '') ? '. Run migration 052_party_codes_thermal_labels.sql.' : ''}`);
    else setRows(data || []);
  }

  async function handlePartyImport(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    setImporting(true);
    setError('');
    setMessage('Reading customer file...');
    try {
      const workbook = XLSX.read(await file.arrayBuffer(), { type: 'array' });
      const sheet = workbook.Sheets[workbook.SheetNames[0]];
      const sourceRows = XLSX.utils.sheet_to_json(sheet, { defval: '' });
      if (!sourceRows.length) throw new Error('The selected file has no customer rows.');

      const payloads = [];
      let walkInSkipped = 0;
      let disabledSkipped = 0;
      let incompleteSkipped = 0;
      let customerProfiles = 0;
      let supplierProfiles = 0;

      sourceRows.forEach((row) => {
        const name = String(firstCell(row, ['name', 'customer name', 'customer'])).trim();
        const simpleName = name.toLowerCase().replace(/[^a-z0-9]/g, '');
        if (!name) {
          incompleteSkipped += 1;
          return;
        }
        if (['walkincustomer', 'walkin'].includes(simpleName)) {
          walkInSkipped += 1;
          return;
        }

        const enabledRaw = firstCell(row, ['is enabled', 'isenabled', 'enabled', 'active']);
        if (enabledRaw !== '' && !importBoolean(enabledRaw, true)) {
          disabledSkipped += 1;
          return;
        }
        const customerRaw = firstCell(row, ['is customer', 'iscustomer']);
        const isCustomer = customerRaw === '' ? true : importBoolean(customerRaw, true);
        const isSupplier = customerRaw !== '' && !isCustomer;

        const phone = String(firstCell(row, ['phone', 'phone number', 'mobile', 'telephone'])).trim();
        const addressParts = [
          firstCell(row, ['street name', 'streetname']),
          firstCell(row, ['building number', 'buildingnumber']),
          firstCell(row, ['additional street name', 'additionalstreetname']),
          firstCell(row, ['plot identification', 'plotidentification']),
          firstCell(row, ['city subdivision name', 'citysubdivisionname']),
          firstCell(row, ['city']),
          firstCell(row, ['country subentity', 'countrysubentity']),
          firstCell(row, ['postal code', 'postalcode'])
        ].map((value) => String(value || '').trim()).filter(Boolean);

        payloads.push({
          name,
          phone: phone || null,
          address: [...new Set(addressParts)].join(', ') || null,
          is_customer: isCustomer,
          is_supplier: isSupplier
        });
        if (isSupplier) supplierProfiles += 1;
        else customerProfiles += 1;
      });

      const { data: existingRows, error: existingError } = await supabase
        .from('customers')
        .select('id, name, phone')
        .order('created_at', { ascending: true })
        .limit(3000);
      if (existingError) throw existingError;

      const importKey = (row) => `${String(row.name || '').trim().toLowerCase()}|${String(row.phone || '').trim().toLowerCase()}`;
      const existingByKey = new Map();
      (existingRows || []).forEach((row) => {
        const key = importKey(row);
        if (!existingByKey.has(key)) existingByKey.set(key, []);
        existingByKey.get(key).push(row.id);
      });

      const updates = [];
      const inserts = [];
      payloads.forEach((payload) => {
        const matches = existingByKey.get(importKey(payload));
        const existingId = matches?.shift();
        if (existingId) updates.push({ id: existingId, ...payload });
        else inserts.push(payload);
      });

      for (const batch of chunkRows(updates)) {
        const { error: updateError } = await supabase.from('customers').upsert(batch, { onConflict: 'id' });
        if (updateError) throw updateError;
      }
      for (const batch of chunkRows(inserts)) {
        const { error: insertError } = await supabase.from('customers').insert(batch);
        if (insertError) throw insertError;
      }

      const { data: savedProfiles, error: profileReloadError } = await supabase
        .from('customers')
        .select('id, name, phone')
        .limit(3000);
      if (profileReloadError) throw profileReloadError;
      const profilesByKey = new Map();
      (savedProfiles || []).forEach((profile) => {
        const key = importKey(profile);
        if (!profilesByKey.has(key)) profilesByKey.set(key, []);
        profilesByKey.get(key).push(profile.id);
      });
      const supplierImportCounts = new Map();
      payloads.filter((payload) => payload.is_supplier).forEach((payload) => {
        const key = importKey(payload);
        supplierImportCounts.set(key, (supplierImportCounts.get(key) || 0) + 1);
      });
      const supplierPayloads = payloads
        .filter((payload) => payload.is_supplier)
        .map(({ name, phone, address }) => {
          const key = importKey({ name, phone });
          const matchingProfiles = profilesByKey.get(key) || [];
          return { name, phone, address, ...(matchingProfiles.length === 1 && supplierImportCounts.get(key) === 1 ? { party_profile_id: matchingProfiles[0] } : {}) };
        });
      if (supplierPayloads.length) {
        const { data: existingSuppliers, error: supplierLoadError } = await supabase
          .from('suppliers')
          .select('id, name, phone, party_profile_id')
          .order('created_at', { ascending: true })
          .limit(3000);
        if (supplierLoadError) throw supplierLoadError;
        const existingSuppliersByKey = new Map();
        (existingSuppliers || []).forEach((supplier) => {
          const key = importKey(supplier);
          if (!existingSuppliersByKey.has(key)) existingSuppliersByKey.set(key, []);
          existingSuppliersByKey.get(key).push(supplier);
        });
        const supplierUpdates = [];
        const supplierInserts = [];
        supplierPayloads.forEach((payload) => {
          const existingSupplier = existingSuppliersByKey.get(importKey(payload))?.shift();
          if (existingSupplier?.party_profile_id && payload.party_profile_id && existingSupplier.party_profile_id !== payload.party_profile_id) {
            throw new Error(`Supplier ${payload.name} is already linked to a different profile. Review it before importing.`);
          }
          if (existingSupplier) supplierUpdates.push({ id: existingSupplier.id, ...payload, ...(existingSupplier.party_profile_id ? { party_profile_id: existingSupplier.party_profile_id } : {}) });
          else supplierInserts.push(payload);
        });
        for (const batch of chunkRows(supplierUpdates)) {
          const { error: supplierUpdateError } = await supabase.from('suppliers').upsert(batch, { onConflict: 'id' });
          if (supplierUpdateError) throw supplierUpdateError;
        }
        for (const batch of chunkRows(supplierInserts)) {
          const { error: supplierInsertError } = await supabase.from('suppliers').insert(batch);
          if (supplierInsertError) throw supplierInsertError;
        }
      }

      const totalSkipped = walkInSkipped + disabledSkipped + incompleteSkipped;
      setMessage(`Profile import complete. Imported/updated ${customerProfiles} customers and ${supplierProfiles} suppliers. Skipped ${totalSkipped}: ${walkInSkipped} walk-in, ${disabledSkipped} disabled, and ${incompleteSkipped} without a name.`);
      await loadRows();
    } catch (importError) {
      setError(importError.message || String(importError));
      setMessage('');
    } finally {
      setImporting(false);
    }
  }

  async function loadPaymentMethods() {
    const { data, error: methodError } = await supabase
      .from('payment_methods')
      .select('*')
      .eq('is_active', true)
      .eq('is_paid_method', true)
      .order('name');
    if (methodError) setError(methodError.message);
    else {
      const ordered = sortPaymentMethods(data || []);
      setPaymentMethods(ordered);
      if (ordered.length && !paymentForm.method_id) setPaymentForm((f) => ({ ...f, method_id: ordered[0].id }));
    }
  }

  async function loadTransactions(partyId, append = false) {
    const request = historyRequests.current.start();
    setHistoryLoading(true);
    setHistoryError('');
    try {
      const previous = append && currentHistory?.profile_id === partyId ? currentHistory : null;
      const data = await fetchPartyHistory(supabase, partyId, { offset: previous?.rows.length || 0, signal: request.signal });
      if (!request.isCurrent() || historyProfileId.current !== partyId) return;
      if (previous && previous.snapshot_key !== data.snapshot_key) {
        await loadTransactions(partyId);
        return;
      }
      setPartyHistory({ ...data, rows: previous ? [...previous.rows, ...data.rows] : data.rows });
    } catch (failure) {
      if (request.isCurrent() && historyProfileId.current === partyId) {
        setPartyHistory(null);
        setHistoryError(failure.message || 'Could not load this profile’s history.');
      }
    } finally { if (request.isCurrent()) setHistoryLoading(false); }
  }

  async function saveTransactionHistoryPdf() {
    if (!selected || statementBusy) return;
    setStatementBusy(true);
    setError('');
    setMessage('');
    try {
      const history = await fetchCompletePartyHistory(supabase, selected.id);
      await createPartyTransactionHistoryPdf(history.profile, history.rows, companySettings, { history, logoUrl: companyLogoUrl(companySettings) });
      setMessage(`Transaction history PDF downloaded for ${selected.name}.`);
    } catch (pdfError) {
      setError(pdfError.message || String(pdfError));
    } finally {
      setStatementBusy(false);
    }
  }

  async function addRow(event) {
    event.preventDefault();
    setError('');
    setMessage('');
    const payload = {
      name: form.name.trim(),
      phone: form.phone.trim() || null,
      address: form.address.trim() || null,
      is_customer: !!form.is_customer,
      is_supplier: !!form.is_supplier
    };
    const { data, error: insertError } = await supabase
      .from('customers')
      .insert(payload)
      .select('id, name, phone, address, due_balance, store_credit_balance, is_customer, is_supplier, party_code')
      .single();
    if (insertError) setError(insertError.message);
    else {
      if (payload.is_supplier) {
        const { error: supplierError } = await supabase.from('suppliers').insert({ name: payload.name, phone: payload.phone, address: payload.address, party_profile_id: data.id });
        if (supplierError) {
          setError(`Profile saved, but the supplier record could not be linked: ${supplierError.message}`);
          await loadRows();
          return;
        }
      }
      setForm({ name: '', phone: '', address: '', is_customer: true, is_supplier: false });
      setRows((current) => [...current, data].sort((a, b) => a.name.localeCompare(b.name)));
      setSelectedId(data.id);
      setShowAddForm(false);
      setMessage('Profile saved.');
    }
  }

  function openEditProfile() {
    if (!selected) return;
    setEditForm({
      name: selected.name || '',
      phone: selected.phone || '',
      address: selected.address || '',
      is_customer: selected.is_customer !== false,
      is_supplier: selected.is_supplier === true
    });
    setError('');
    setMessage('');
    setShowEditForm(true);
  }

  async function saveProfileChanges(event) {
    event.preventDefault();
    if (!selected) return;
    const nextCustomerRole = selected.is_customer !== false || !!editForm.is_customer;
    const nextSupplierRole = selected.is_supplier === true || !!editForm.is_supplier;
    if (!nextCustomerRole && !nextSupplierRole) {
      setError('A profile must remain a customer, supplier, or both.');
      return;
    }
    setSavingProfile(true);
    setError('');
    setMessage('');
    const { data, error: saveError } = await supabase.rpc('save_party_profile_v61', {
      p_profile_id: selected.id,
      p_profile: {
        name: editForm.name.trim(),
        phone: editForm.phone.trim() || null,
        address: editForm.address.trim() || null,
        is_customer: nextCustomerRole,
        is_supplier: nextSupplierRole
      }
    });
    setSavingProfile(false);
    if (saveError) {
      const migrationMissing = /save_party_profile_v61|schema cache|could not find the function/i.test(saveError.message || '');
      setError(`${saveError.message}${migrationMissing ? '. Run migration 061_party_profile_editing.sql in Supabase.' : ''}`);
      return;
    }
    const updated = data || {};
    setRows((current) => current.map((row) => row.id === selected.id ? { ...row, ...updated } : row).sort((a, b) => a.name.localeCompare(b.name)));
    setShowEditForm(false);
    setMessage(`${updated.name || editForm.name.trim()} saved as ${nextCustomerRole && nextSupplierRole ? 'Customer / Supplier' : nextSupplierRole ? 'Supplier' : 'Customer'}.`);
  }

  async function deletePartyProfile() {
    if (!selected || !isAdmin || deletingProfile) return;
    if (!window.confirm(`Delete ${selected.name}? Only unused profiles with a settled balance can be deleted. This cannot be undone.`)) return;
    setDeletingProfile(true);
    setError('');
    setMessage('');
    const { data, error: deleteError } = await supabase.rpc('delete_party_profile_v63', { p_profile_id: selected.id });
    setDeletingProfile(false);
    if (deleteError) {
      const migrationMissing = /delete_party_profile_v63|schema cache|could not find the function/i.test(deleteError.message || '');
      setError(`${deleteError.message}${migrationMissing ? '. Run migration 063_party_delete_review_reservations.sql in Supabase.' : ''}`);
      return;
    }
    const deletedName = data?.name || selected.name;
    setRows((current) => current.filter((row) => row.id !== selected.id));
    setSelectedId('');
    setPartyHistory(null);
    setMessage(`${deletedName} deleted.`);
  }

  async function saveBalancePayment(event) {
    event.preventDefault();
    if (savingDocument) return;
    setSavingDocument(true);
    try {
    setError('');
    setMessage('');
    if (!selectedId) {
      setError('Select a customer/supplier first.');
      return;
    }
    if (Number(paymentForm.amount || 0) <= 0) {
      setError('Enter payment amount.');
      return;
    }
    if (selectedPartyPaymentMethod?.requires_cheque_details && (!paymentForm.cheque_number.trim() || !paymentForm.cheque_date)) {
      setError('Enter the cheque number and cheque date.');
      return;
    }
    const paymentAmount = Number(paymentForm.amount || 0);
    const paymentSnapshot = {
      partyName: selected?.name || 'Customer',
      documentType: paymentForm.document_type,
      amount: paymentAmount,
      direction: automaticPaymentDirection,
      paymentMethodName: selectedPartyPaymentMethod?.name || '',
      savedAt: businessNow().toISOString()
    };
    const { data, error: payError } = await supabase.rpc('save_party_payment_v56', {
      p_profile_id: selectedId,
      p_document_type: paymentForm.document_type,
      p_payment_method_id: paymentForm.method_id || null,
      p_amount: paymentAmount,
      p_direction: automaticPaymentDirection,
      p_note: paymentForm.note || null,
      p_cheque_details: {
        source_line_id: createClientId(),
        cheque_number: paymentForm.cheque_number || null,
        cheque_date: paymentForm.cheque_date || null,
        cheque_bank_name: paymentForm.cheque_bank_name || null
      }
    });
    if (payError) {
      setError(payError.message);
      return;
    }
    setLastPaymentShare({
      ...paymentSnapshot,
      documentNo: data?.document_no || '',
      documentType: data?.document_type || paymentSnapshot.documentType,
      newOutstanding: numberValue(data?.new_outstanding)
    });
    setPaymentForm((current) => ({ ...current, amount: '', note: '', cheque_number: '', cheque_date: todayInputDate(), cheque_bank_name: '' }));
    setShowPaymentForm(false);
    setMessage(`${documentTypeLabel(data?.document_type)} ${data?.document_no} saved. New outstanding: ${data?.new_outstanding < 0 ? '-' : ''}${money(Math.abs(Number(data?.new_outstanding || 0)))}`);
    await loadRows();
    await loadTransactions(selectedId);
    } catch (saveError) {
      setError(saveError.message || 'The payment document could not be saved.');
    } finally {
      setSavingDocument(false);
    }
  }

  const filteredRows = rows.filter((row) => {
    const outstanding = Number(row.due_balance || 0) - Number(row.store_credit_balance || 0);
    const text = `${row.name || ''} ${row.phone || ''} ${row.address || ''}`.toLowerCase();
    if (search.trim() && !text.includes(search.trim().toLowerCase())) return false;
    if (filter === 'positive' && outstanding <= 0) return false;
    if (filter === 'negative' && outstanding >= 0) return false;
    if (filter === 'zero' && Math.abs(outstanding) > 0.005) return false;
    if (filter === 'customers' && row.is_customer === false) return false;
    if (filter === 'suppliers' && row.is_supplier !== true) return false;
    if (filter === 'both' && !(row.is_supplier === true && row.is_customer !== false)) return false;
    return true;
  });

  const totalPositive = rows.reduce((sum, row) => {
    const value = Number(row.due_balance || 0) - Number(row.store_credit_balance || 0);
    return value > 0 ? sum + value : sum;
  }, 0);
  const totalNegative = rows.reduce((sum, row) => {
    const value = Number(row.due_balance || 0) - Number(row.store_credit_balance || 0);
    return value < 0 ? sum + Math.abs(value) : sum;
  }, 0);

  if (selected) {
    const isSupplierPayment = paymentForm.document_type === 'supplier_payment';
    const actionLabel = !hasOutstandingBalance
      ? 'Balance settled'
      : isSupplierPayment
        ? automaticPaymentDirection === 'out' ? 'Pay supplier' : 'Receive supplier refund'
        : automaticPaymentDirection === 'out' ? 'Refund customer' : 'Receive customer payment';
    const profileType = `${selected.is_customer !== false ? 'Customer' : ''}${selected.is_supplier ? `${selected.is_customer !== false ? ' / ' : ''}Supplier` : ''}`;
    const paymentShareMessage = lastPaymentShare ? partyPaymentWhatsAppMessage(lastPaymentShare, companySettings) : '';
    return (
      <section className="page-section party-detail-page">
        <SavingOverlay active={savingDocument} label="Saving payment…" />
        <div className="party-detail-hero panel-card">
          <div className="party-hero-identity">
            <button className="secondary-button party-back-button" onClick={() => setSelectedId('')}>← Back</button>
            <div>
              <span className="party-type-label">{profileType}</span>
              <h2>{selected.name}</h2>
              <p>{selected.phone || 'No phone'} {selected.address ? `• ${selected.address}` : ''}</p>
            </div>
          </div>
          <div className="party-hero-actions">
            <button className="primary-button green-button party-open-payment" disabled={!hasOutstandingBalance} title={hasOutstandingBalance ? actionLabel : 'This balance is already settled'} onClick={() => setShowPaymentForm(true)}>{actionLabel}</button>
            <button className="secondary-button party-icon-button" aria-label="Edit profile" title="Edit profile" onClick={openEditProfile}><NavigationIcon name="edit" /></button>
            <button className="secondary-button party-icon-button" aria-label="Download transaction history PDF" disabled={statementBusy} title={statementBusy ? 'Preparing transaction history PDF' : 'Download transaction history PDF'} onClick={saveTransactionHistoryPdf}><NavigationIcon name="statement" /></button>
            <button className="primary-button party-icon-button" aria-label="Print profile tag" disabled={!selected.party_code} title={!selected.party_code ? 'Run migration 052 first' : 'Design and print a thermal profile label'} onClick={() => setShowThermalLabel(true)}><NavigationIcon name="print" /></button>
            <button className="secondary-button party-icon-button" aria-label="Refresh profile" title="Refresh profile" onClick={() => loadTransactions(selected.id)}><NavigationIcon name="refresh" /></button>
            {isAdmin && <button className="danger-button party-delete-button party-icon-button" aria-label="Delete profile" disabled={deletingProfile} title={deletingProfile ? 'Deleting profile…' : 'Delete only an unused profile with no balance or history'} onClick={deletePartyProfile}><NavigationIcon name="trash" /></button>}
          </div>
        </div>
        {error && <div className="error-box">{error}</div>}
        {message && <div className="notice success">{message}</div>}
        {lastPaymentShare && <div className="panel-card party-payment-share-card">
          <div><span>Payment confirmation ready</span><strong>{lastPaymentShare.documentNo}</strong><p>{paymentShareMessage}</p></div>
          <button type="button" className="secondary-button whatsapp-share-button" onClick={() => {
            try {
              openWhatsAppTextMessage(paymentShareMessage);
              setMessage('WhatsApp opened with the payment confirmation. Choose the customer or supplier and send it.');
            } catch (shareError) {
              setError(shareError.message || String(shareError));
            }
          }}><WhatsAppIcon />Send via WhatsApp</button>
        </div>}

        <div className="party-summary-grid">
          <StatCard label="Profile Code" value={selected.party_code || 'Run migration 052'} />
          <StatCard className={`party-balance-stat ${balanceState}`} label={balanceState === 'receivable' ? 'Outstanding receivable' : balanceState === 'payable' ? 'Outstanding payable' : 'Outstanding balance'} value={money(Math.abs(selectedOutstanding))} />
          <StatCard className={`party-balance-status ${balanceState}`} label="Balance status" value={balanceState === 'receivable' ? 'They owe the shop' : balanceState === 'payable' ? 'Shop owes them' : 'Settled'} />
          <StatCard label="Documents" value={currentHistory?.document_count ?? currentHistory?.total_count ?? (historyLoading ? 'Loading…' : '—')} />
        </div>

        <div className="party-detail-grid-v17 party-history-only">
          <PartyHistoryTable history={currentHistory} loading={historyLoading} error={historyError} onOpenDocument={setPreviewDocumentId} onLoadMore={() => loadTransactions(selectedId, true)} documentTypeLabel={documentTypeLabel} />
        </div>
        {previewDocumentId && <DocumentPreviewModal documentId={previewDocumentId} onClose={() => setPreviewDocumentId('')} />}
        {showThermalLabel && selected.party_code && <ThermalLabelModal code={selected.party_code} kindLabel={`${profileType} profile tag`} onClose={() => setShowThermalLabel(false)} />}
        {showPaymentForm && hasOutstandingBalance && <div className="modal-backdrop party-payment-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setShowPaymentForm(false); }}>
          <form className="modal-card balance-payment-form party-payment-card party-payment-modal" onSubmit={saveBalancePayment}>
            <div className="section-title-row party-payment-heading"><div><span>New payment document</span><h3>{actionLabel}</h3></div><button type="button" className="secondary-button" onClick={() => setShowPaymentForm(false)}>Close</button></div>
            <p className="muted-text">Saving creates a numbered document and its linked cashflow transaction together.</p>
            <div className="party-payment-fields">
              <label>Document type
                <select value={paymentForm.document_type} onChange={(e) => setPaymentForm({ ...paymentForm, document_type: e.target.value })}>
                  {selected.is_customer !== false && <option value="customer_payment">Customer Payment</option>}
                  {selected.is_supplier && <option value="supplier_payment">Supplier Payment</option>}
                </select>
              </label>
              <label>Payment method
                <select value={paymentForm.method_id} onChange={(e) => setPaymentForm({ ...paymentForm, method_id: e.target.value })}>
                  {paymentMethods.map((method) => <option key={method.id} value={method.id}>{method.name}</option>)}
                </select>
              </label>
              <label>Amount<input type="number" min="0.01" step="0.01" value={paymentForm.amount} onFocus={selectAllText} onChange={(e) => setPaymentForm({ ...paymentForm, amount: e.target.value })} autoFocus /></label>
              {selectedPartyPaymentMethod?.requires_cheque_details && <>
                <label>Cheque number<input value={paymentForm.cheque_number} onChange={(e) => setPaymentForm({ ...paymentForm, cheque_number: e.target.value })} required /></label>
                <label>Cheque date<input type="date" value={paymentForm.cheque_date} onChange={(e) => setPaymentForm({ ...paymentForm, cheque_date: e.target.value })} required /></label>
                <label>Cheque bank<input value={paymentForm.cheque_bank_name} onChange={(e) => setPaymentForm({ ...paymentForm, cheque_bank_name: e.target.value })} placeholder="Optional" /></label>
              </>}
              <label>Note<input value={paymentForm.note} onFocus={selectAllText} onChange={(e) => setPaymentForm({ ...paymentForm, note: e.target.value })} /></label>
            </div>
            <div className="button-row">
              <button type="button" className="secondary-button" onClick={() => setPaymentForm((current) => ({ ...current, amount: String(Math.abs(selectedOutstanding)) }))}>Use full balance</button>
              <button className={`primary-button party-balance-action ${automaticPaymentDirection === 'out' ? 'payable' : 'receivable'}`}>{actionLabel}</button>
            </div>
          </form>
        </div>}
        {showEditForm && <div className="modal-backdrop party-profile-edit-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !savingProfile) setShowEditForm(false); }}><div className="modal-card party-profile-edit-modal">
          <div className="section-title-row"><div><h3>Edit Customer / Supplier</h3><p>Update this one profile instead of creating a duplicate.</p></div><button type="button" className="secondary-button" disabled={savingProfile} onClick={() => setShowEditForm(false)}>Close</button></div>
          <form onSubmit={saveProfileChanges}>
            <label>Name<input value={editForm.name} onChange={(event) => setEditForm({ ...editForm, name: event.target.value })} required autoFocus /></label>
            <label>Phone<input value={editForm.phone} onChange={(event) => setEditForm({ ...editForm, phone: event.target.value })} /></label>
            <label>Address<textarea value={editForm.address} onChange={(event) => setEditForm({ ...editForm, address: event.target.value })} /></label>
            <div className="party-profile-role-editor">
              <strong>Profile roles</strong>
              <label className="checkbox-label"><input type="checkbox" checked={editForm.is_customer} disabled={selected.is_customer !== false} onChange={(event) => setEditForm({ ...editForm, is_customer: event.target.checked })} /> Customer</label>
              <label className="checkbox-label"><input type="checkbox" checked={editForm.is_supplier} disabled={selected.is_supplier === true} onChange={(event) => setEditForm({ ...editForm, is_supplier: event.target.checked })} /> Supplier</label>
              <small>Existing roles stay enabled to preserve document history. Tick the other role when a supplier also becomes a customer, or a customer also becomes a supplier.</small>
            </div>
            <div className="modal-actions"><button type="button" className="secondary-button" disabled={savingProfile} onClick={() => setShowEditForm(false)}>Cancel</button><button className="primary-button" disabled={savingProfile}>{savingProfile ? 'Saving...' : 'Save Profile'}</button></div>
          </form>
        </div></div>}
      </section>
    );
  }

  return (
    <section className="page-section customers-list-page">
      <div className="page-actions">
        <div>
          <h3>Customers & Suppliers</h3>
          <p>One profile can be a customer, supplier, or both. Click a row to open its transactions and balance payment page.</p>
        </div>
        <div className="button-row">
          <label className={`secondary-button file-toolbar-button ${importing ? 'disabled' : ''}`}>
            {importing ? 'Importing...' : 'Import Profiles'}
            <input type="file" accept=".csv,.xlsx,.xls" disabled={importing} onChange={handlePartyImport} />
          </label>
          <button className="primary-button" onClick={() => setShowAddForm(true)}>+ Add profile</button>
        </div>
      </div>
      {error && <div className="error-box">{error}</div>}
      {message && <div className="notice success">{message}</div>}
      <div className="stats-grid compact">
        <StatCard label="Profiles" value={rows.length} />
        <StatCard label="Positive Outstanding" value={money(totalPositive)} />
        <StatCard label="Negative Outstanding" value={`-${money(totalNegative)}`} />
      </div>

      <div className="panel-card list-filter-bar">
        <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name, phone, or address" />
        <select value={filter} onChange={(e) => setFilter(e.target.value)}>
          <option value="all">All profiles</option>
          <option value="customers">Customers</option>
          <option value="suppliers">Suppliers</option>
          <option value="both">Customer + Supplier</option>
          <option value="positive">Positive balance</option>
          <option value="negative">Negative balance</option>
          <option value="zero">Zero balance</option>
        </select>
      </div>

      <div className="panel-card table-wrap party-list-table">
        <table>
          <thead><tr><th>Name</th><th>Phone</th><th>Address</th><th>Type</th><th>Outstanding Balance</th></tr></thead>
          <tbody>
            {filteredRows.map((row) => {
              const outstanding = Number(row.due_balance || 0) - Number(row.store_credit_balance || 0);
              return (
                <tr key={row.id} onClick={() => setSelectedId(row.id)} className="clickable-row">
                  <td><strong>{row.name}</strong></td>
                  <td>{row.phone || '-'}</td>
                  <td>{row.address || '-'}</td>
                  <td>{row.is_supplier ? 'Supplier' : ''}{row.is_supplier && row.is_customer !== false ? ' / ' : ''}{row.is_customer !== false ? 'Customer' : ''}</td>
                  <td className={outstanding < 0 ? 'negative-balance' : outstanding > 0 ? 'positive-balance' : ''}>{outstanding < 0 ? '-' : ''}{money(Math.abs(outstanding))}</td>
                </tr>
              );
            })}
            {filteredRows.length === 0 && <EmptyRow colSpan={5} text="No profiles found." />}
          </tbody>
        </table>
      </div>

      {showAddForm && (
        <div className="modal-backdrop">
          <div className="modal-card">
            <h3>Add Customer / Supplier</h3>
            <form onSubmit={addRow}>
              <label>Name</label>
              <input value={form.name} onFocus={selectAllText} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
              <label>Phone</label>
              <input value={form.phone} onFocus={selectAllText} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
              <label>Address</label>
              <textarea value={form.address} onFocus={selectAllText} onChange={(e) => setForm({ ...form, address: e.target.value })} />
              <label className="checkbox-label"><input type="checkbox" checked={form.is_customer} onChange={(e) => setForm({ ...form, is_customer: e.target.checked })} /> Customer</label>
              <label className="checkbox-label"><input type="checkbox" checked={form.is_supplier} onChange={(e) => setForm({ ...form, is_supplier: e.target.checked })} /> Supplier</label>
              <div className="modal-actions">
                <button type="button" className="secondary-button" onClick={() => setShowAddForm(false)}>Cancel</button>
                <button className="primary-button">Save profile</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </section>
  );
}


function CashflowPage({ permissions = {}, isAdmin = false }) {
  const canDeleteCashflow = isAdmin || permissions.delete_cashflow_documents === true;
  const [entries, setEntries] = useState([]);
  const [paymentMethods, setPaymentMethods] = useState([]);
  const [transferPaymentMethods, setTransferPaymentMethods] = useState([]);
  const [cashAccounts, setCashAccounts] = useState([]);
  const [companySettings, setCompanySettings] = useState(DEFAULT_COMPANY_SETTINGS);
  const [filters, setFilters] = useState({ search: '', type: 'all', documentType: 'all', paymentMethodId: 'all', datePreset: 'today', dateFrom: '', dateTo: '' });
  const [showAdd, setShowAdd] = useState(false);
  const [showTransfer, setShowTransfer] = useState(false);
  const [transferDateEdit, setTransferDateEdit] = useState(null);
  const [selectedPaymentAccount, setSelectedPaymentAccount] = useState(null);
  const [paymentAccountHistory, setPaymentAccountHistory] = useState([]);
  const [paymentAccountHistoryLoading, setPaymentAccountHistoryLoading] = useState(false);
  const [paymentAccountHistoryError, setPaymentAccountHistoryError] = useState('');
  const [paymentAccountHasMore, setPaymentAccountHasMore] = useState(false);
  const [paymentAccountLoadingMore, setPaymentAccountLoadingMore] = useState(false);
  const [deletingCashflowDocument, setDeletingCashflowDocument] = useState('');
  const accountHistoryRequests = useRef(null);
  if (!accountHistoryRequests.current) accountHistoryRequests.current = createLatestRequest();
  const periodRequests = useRef(null);
  if (!periodRequests.current) periodRequests.current = createLatestRequest();
  const selectedAccountId = selectedPaymentAccount?.payment_method_id || '';
  const selectedAccountIdRef = useRef(selectedAccountId);
  selectedAccountIdRef.current = selectedAccountId;
  const [manualForm, setManualForm] = useState({ entry_type: 'cash_out', payment_method_id: '', amount: '', description: '' });
  const [transferForm, setTransferForm] = useState({ from_payment_method_id: '', to_payment_method_id: '', amount: '', transfer_date: todayInputDate(), description: '' });
  const [previewDocumentId, setPreviewDocumentId] = useState('');
  const [pdfBusy, setPdfBusy] = useState('');
  const [registerState, setRegisterState] = useState({ current: null, history: [] });
  const [chequePayments, setChequePayments] = useState([]);
  const [showOpenRegister, setShowOpenRegister] = useState(false);
  const [showCloseRegister, setShowCloseRegister] = useState(false);
  const [registerForm, setRegisterForm] = useState({ opening_cash: '', counted_cash: '', note: '' });
  const [registerBusy, setRegisterBusy] = useState(false);
  const [savingDocument, setSavingDocument] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  useEffect(() => {
    loadPaymentMethods();
    loadCashAccounts();
    loadRegisterState();
    loadChequePayments();
    fetchCompanySettings().then(setCompanySettings).catch((settingsError) => setError(settingsError.message));
  }, []);
  useEffect(() => {
    loadEntries();
    return () => periodRequests.current.cancel();
  }, [filters.datePreset, filters.dateFrom, filters.dateTo]);
  useRealtimeRefresh(['cashflow_entries', 'documents'], () => { loadEntries(); loadCashAccounts(); });
  useRealtimeRefresh(['payment_methods'], () => { loadPaymentMethods(); loadCashAccounts(); loadEntries(); });
  useRealtimeRefresh(['company_settings'], () => fetchCompanySettings().then(setCompanySettings).catch(() => {}));
  useRealtimeRefresh(['register_shifts', 'cashflow_entries'], loadRegisterState);
  useRealtimeRefresh(['cheque_payments'], loadChequePayments);

  useEffect(() => {
    if (selectedAccountId) loadPaymentAccountHistory(selectedAccountId);
    return () => accountHistoryRequests.current.cancel();
  }, [selectedAccountId]);
  useRealtimeRefresh(['cashflow_entries', 'documents', 'payment_methods'], () => {
    if (selectedAccountId) loadPaymentAccountHistory(selectedAccountId);
  });

  async function loadChequePayments() {
    const { data, error: chequeError } = await supabase.from('cheque_payments').select('id, document_id, direction, amount, cheque_number, cheque_date, bank_name, status, created_at, payment_methods(name), documents(document_no, document_type)').order('cheque_date', { ascending: false }).limit(200);
    if (chequeError) {
      if (!/cheque_payments|schema cache|does not exist/i.test(chequeError.message || '')) setError(chequeError.message);
      return;
    }
    setChequePayments(data || []);
  }

  async function loadRegisterState() {
    const { data, error: registerError } = await supabase.rpc('get_register_state_v56');
    if (registerError) {
      if (!/get_register_state_v56|schema cache|could not find the function/i.test(registerError.message || '')) setError(registerError.message);
      return;
    }
    setRegisterState({ current: data?.current || null, history: data?.history || [] });
  }

  async function openDailyRegister(event) {
    event.preventDefault();
    setRegisterBusy(true); setError(''); setMessage('');
    const { data, error: registerError } = await supabase.rpc('open_register_v56', {
      p_opening_cash: numberValue(registerForm.opening_cash),
      p_note: registerForm.note || null
    });
    setRegisterBusy(false);
    if (registerError) { setError(registerError.message); return; }
    setShowOpenRegister(false);
    setRegisterForm({ opening_cash: '', counted_cash: '', note: '' });
    setMessage(`Register opened with ${money(data?.opening_cash)}.`);
    loadRegisterState();
  }

  async function closeDailyRegister(event) {
    event.preventDefault();
    setRegisterBusy(true); setError(''); setMessage('');
    const { data, error: registerError } = await supabase.rpc('close_register_v56', {
      p_counted_cash: numberValue(registerForm.counted_cash),
      p_note: registerForm.note || null
    });
    setRegisterBusy(false);
    if (registerError) { setError(registerError.message); return; }
    setShowCloseRegister(false);
    setRegisterForm({ opening_cash: '', counted_cash: '', note: '' });
    setMessage(`Register closed. ${Math.abs(numberValue(data?.variance)) < .005 ? 'Cash matched exactly.' : `Variance: ${signedMoney(data?.variance)}.`}`);
    loadRegisterState();
  }

  async function loadEntries() {
    const request = periodRequests.current.start();
    const range = cashflowDateRange(filters.datePreset, filters.dateFrom, filters.dateTo);
    const { data, error: cashError } = await loadCashflowPeriod(supabase, range.start?.toISOString(), range.end?.toISOString(), request.signal);
    if (!request.isCurrent()) return;
    if (cashError) {
      setError(cashError.message);
      setEntries([]);
      return;
    }
    setEntries(data);
  }

  async function loadPaymentMethods() {
    const { data, error: methodError } = await supabase
      .from('payment_methods')
      .select('*')
      .eq('is_active', true)
      .order('name');
    if (methodError) setError(methodError.message);
    else {
      const ordered = sortPaymentMethods(data || []);
      const cashflowMethods = ordered.filter((method) => method.affects_cashflow !== false);
      const transferable = ordered.filter((method) => method.is_paid_method !== false);
      setPaymentMethods(cashflowMethods);
      setTransferPaymentMethods(transferable);
      setManualForm((form) => ({
        ...form,
        payment_method_id: cashflowMethods.some((method) => method.id === form.payment_method_id)
          ? form.payment_method_id : cashflowMethods[0]?.id || ''
      }));
      setTransferForm((form) => ({
        ...form,
        from_payment_method_id: transferable.some((method) => method.id === form.from_payment_method_id) ? form.from_payment_method_id : transferable[0]?.id || '',
        to_payment_method_id: transferable.some((method) => method.id === form.to_payment_method_id && method.id !== (form.from_payment_method_id || transferable[0]?.id))
          ? form.to_payment_method_id
          : transferable.find((method) => method.id !== (form.from_payment_method_id || transferable[0]?.id))?.id || ''
      }));
    }
  }

  async function loadCashAccounts() {
    const { data, error: balanceError } = await supabase.rpc('get_payment_account_balances_v70');
    if (balanceError) {
      setError(`${balanceError.message}. Run migration 070_all_payment_account_balances.sql in Supabase.`);
      return;
    }
    setCashAccounts(data || []);
  }

  function openPaymentAccount(account) {
    setSelectedPaymentAccount(account);
    setPaymentAccountHistory([]);
    setPaymentAccountHasMore(false);
    setPaymentAccountHistoryError('');
    setPaymentAccountHistoryLoading(true);
  }

  async function loadPaymentAccountHistory(accountId, append = false) {
    const request = accountHistoryRequests.current.start();
    const isCurrent = () => request.isCurrent() && selectedAccountIdRef.current === accountId;
    setPaymentAccountHistoryError('');
    setPaymentAccountHistoryLoading(!append);
    setPaymentAccountLoadingMore(append);
    try {
      const { data, error: historyError } = await supabase.rpc('get_payment_account_history_v91', {
        p_payment_method_id: accountId, p_limit: 250, p_offset: append ? paymentAccountHistory.length : 0
      }).abortSignal(request.signal);
      if (!isCurrent()) return;
      if (historyError) throw historyError;
      setPaymentAccountHistory((current) => append ? [...new Map([...current, ...(data?.entries || [])].map((row) => [row.id, row])).values()] : data?.entries || []);
      setPaymentAccountHasMore(data?.has_more === true);
      if (data?.account) setSelectedPaymentAccount((current) => current?.payment_method_id === accountId ? data.account : current);
    } catch (historyError) {
      if (!isCurrent()) return;
      setPaymentAccountHistoryError(/get_payment_account_history_v91|schema cache|could not find/i.test(historyError.message || '')
        ? 'Run migration 091_cashflow_deletion_and_account_ledger.sql in Supabase, then refresh.' : historyError.message);
    } finally {
      if (isCurrent()) { setPaymentAccountHistoryLoading(false); setPaymentAccountLoadingMore(false); }
    }
  }

  async function deleteCashflowMovement(entry) {
    if (!canDeleteCashflow || deletingCashflowDocument || !entry.document_id || !isManualCashflowDocument(entry.documents)) return;
    const reference = entry.documents.document_no || 'this manual movement';
    if (!window.confirm(`Delete ${reference}? ${entry.documents.document_type === 'account_transfer' ? 'Both sides of this transfer' : 'This manual cashflow movement'} and its accounting effects will be removed; account balances and registers will be recalculated.`)) return;
    setDeletingCashflowDocument(entry.document_id); setError(''); setMessage(''); setPaymentAccountHistoryError('');
    try {
      const { error: deleteError } = await supabase.rpc('delete_manual_cashflow_document_v91', { p_document_id: entry.document_id });
      if (deleteError) throw deleteError;
      setMessage(`${reference} deleted and its cashflow effects reversed.`);
      await Promise.all([loadEntries(), loadCashAccounts(), loadRegisterState(), loadChequePayments(),
        selectedAccountIdRef.current ? loadPaymentAccountHistory(selectedAccountIdRef.current) : Promise.resolve()]);
    } catch (deleteError) {
      const detail = /delete_manual_cashflow_document_v91|schema cache|could not find/i.test(deleteError.message || '')
        ? 'Run migration 091_cashflow_deletion_and_account_ledger.sql in Supabase, then refresh.' : deleteError.message;
      setError(detail);
      if (selectedAccountIdRef.current) setPaymentAccountHistoryError(detail);
    } finally { setDeletingCashflowDocument(''); }
  }

  async function saveManualMovement(event) {
    event.preventDefault();
    if (savingDocument) return;
    setSavingDocument(true);
    try {
    setError('');
    setMessage('');
    const amount = Number(manualForm.amount || 0);
    if (!manualForm.payment_method_id) {
      setError('Select a payment method.');
      return;
    }
    if (amount <= 0) {
      setError('Enter amount greater than zero.');
      return;
    }
    if (!manualForm.description.trim()) {
      setError('Enter a description for this cashflow movement.');
      return;
    }
    const { data, error: insertError } = await supabase.rpc('save_manual_cashflow_document_v29', {
      p_entry_type: manualForm.entry_type,
      p_payment_method_id: manualForm.payment_method_id,
      p_amount: amount,
      p_description: manualForm.description.trim()
    });
    if (insertError) {
      setError(insertError.message);
      return;
    }
    setManualForm((form) => ({ ...form, amount: '', description: '' }));
    setShowAdd(false);
    setMessage(`${documentTypeLabel(data?.document_type)} ${data?.document_no} saved with its cashflow transaction.`);
    await Promise.all([loadEntries(), loadCashAccounts(), loadRegisterState()]);
    } catch (saveError) {
      setError(saveError.message || 'The cashflow document could not be saved.');
    } finally { setSavingDocument(false); }
  }

  function openManualMovement(entryType) {
    setError('');
    setMessage('');
    setManualForm((current) => ({ ...current, entry_type: entryType, amount: '', description: '' }));
    setShowAdd(true);
  }

  async function saveAccountTransfer(event) {
    event.preventDefault();
    if (savingDocument) return;
    setSavingDocument(true);
    try {
    setError(''); setMessage('');
    const amount = numberValue(transferForm.amount);
    if (!transferForm.from_payment_method_id || !transferForm.to_payment_method_id) { setError('Select both transfer accounts.'); return; }
    if (transferForm.from_payment_method_id === transferForm.to_payment_method_id) { setError('Source and destination accounts must be different.'); return; }
    if (amount <= 0) { setError('Enter a transfer amount greater than zero.'); return; }
    const { data, error: transferError } = await supabase.rpc('save_cash_account_transfer_v43', {
      p_from_payment_method_id: transferForm.from_payment_method_id,
      p_to_payment_method_id: transferForm.to_payment_method_id,
      p_amount: amount,
      p_description: transferForm.description || null,
      p_transfer_date: transferForm.transfer_date || todayInputDate()
    });
    if (transferError) { setError(transferError.message); return; }
    setShowTransfer(false);
    setTransferForm((form) => ({ ...form, amount: '', description: '', transfer_date: todayInputDate() }));
    setMessage(`${data?.document_no}: ${money(data?.amount)} transferred from ${data?.from_account} to ${data?.to_account}.`);
    await Promise.all([loadEntries(), loadCashAccounts(), loadRegisterState()]);
    } catch (saveError) {
      setError(saveError.message || 'The transfer document could not be saved.');
    } finally { setSavingDocument(false); }
  }

  function editTransferDate(entry) {
    setTransferDateEdit({ id: entry.document_id, number: entry.documents.document_no,
      date: businessDateInput(entry.documents.document_date), error: '' });
  }

  async function saveTransferDate(event) {
    event.preventDefault();
    if (savingDocument || !transferDateEdit?.date) return;
    setSavingDocument(true);
    setError('');
    setMessage('');
    try {
      const { data, error: dateError } = await supabase.rpc('update_cash_transfer_date_v99', {
        p_document_id: transferDateEdit.id, p_transfer_date: transferDateEdit.date
      });
      if (dateError) throw dateError;
      setTransferDateEdit(null);
      setMessage(`${data.document_no} moved to ${fmtDate(data.document_date)}.`);
      await Promise.all([loadEntries(), selectedAccountIdRef.current ? loadPaymentAccountHistory(selectedAccountIdRef.current) : Promise.resolve()]);
    } catch (failure) {
      setTransferDateEdit((edit) => edit && { ...edit, error: failure.message || 'Could not save the transfer date.' });
    } finally { setSavingDocument(false); }
  }

  async function exportCashflow(mode) {
    setError('');
    setMessage('');
    if (filters.datePreset === 'custom' && filters.dateFrom && filters.dateTo && filters.dateFrom > filters.dateTo) {
      setError('Custom date From cannot be after To.');
      return;
    }
    const popup = mode === 'print' ? window.open('', '_blank', 'width=920,height=980') : null;
    if (mode === 'print' && !popup) {
      setError('Allow pop-ups for this site to preview and print the cashflow PDF.');
      return;
    }
    setPdfBusy(mode);
    try {
      if (popup) {
        popup.document.open();
        popup.document.write('<!doctype html><title>Preparing cashflow PDF</title><body style="margin:0;background:#20252a;color:#fff;font-family:Arial;display:grid;place-items:center;height:100vh">Preparing A5 cashflow report...</body>');
        popup.document.close();
        const blob = await createCashflowReportPdf(filteredEntries, filters, companySettings, { output: 'blob' });
        showPdfBlobPreview(popup, blob, `Cashflow - ${cashflowReportRangeLabel(filters)}`, true);
      } else {
        await createCashflowReportPdf(filteredEntries, filters, companySettings);
        setMessage(`A5 cashflow PDF downloaded for ${cashflowReportRangeLabel(filters)}.`);
      }
    } catch (pdfError) {
      setError(pdfError.message || String(pdfError));
      if (popup && !popup.closed) {
        popup.document.open();
        popup.document.write(`<!doctype html><title>PDF failed</title><body style="font-family:Arial;padding:30px"><h2>Could not prepare cashflow PDF</h2><p>${escapePrintHtml(pdfError.message || String(pdfError))}</p></body>`);
        popup.document.close();
      }
    } finally {
      setPdfBusy('');
    }
  }

  const periodLedger = useMemo(() => buildPeriodCashflowLedger(entries, filters.paymentMethodId), [entries, filters.paymentMethodId]);
  const filteredEntries = periodLedger.filter((entry) => {
    const docType = entry.documents?.document_type || '';
    const text = `${entry.description || ''} ${entry.account_name || ''} ${entry.payment_methods?.name || ''} ${entry.documents?.document_no || ''} ${docType}`.toLowerCase();
    if (filters.search.trim() && !text.includes(filters.search.trim().toLowerCase())) return false;
    if (filters.type !== 'all' && entry.entry_type !== filters.type) return false;
    if (filters.documentType !== 'all' && docType !== filters.documentType) return false;
    return true;
  });

  const { cashIn, cashOut, netCash, creditActivity } = summarizeCashflow(entries);
  const cashflowContributions = entries.reduce((totals, row) => {
    if (!row.counts_in_cashflow) return totals;
    const accountKind = row.payment_methods?.account_kind === 'cash'
      ? 'cash'
      : row.payment_methods?.account_kind === 'bank'
        ? 'bank'
        : 'other';
    totals[row.entry_type][accountKind] += numberValue(row.amount);
    return totals;
  }, {
    cash_in: { cash: 0, bank: 0, other: 0 },
    cash_out: { cash: 0, bank: 0, other: 0 }
  });
  const contributionText = (values, signed = false) => {
    const parts = [['Cash', values.cash], ['Bank', values.bank]];
    if (Math.abs(numberValue(values.other)) > 0.004) parts.push(['Other', values.other]);
    return parts.map(([label, amount]) => `${label} ${signed ? signedMoney(amount) : money(amount)}`).join(' · ');
  };
  const netContributions = {
    cash: cashflowContributions.cash_in.cash - cashflowContributions.cash_out.cash,
    bank: cashflowContributions.cash_in.bank - cashflowContributions.cash_out.bank,
    other: cashflowContributions.cash_in.other - cashflowContributions.cash_out.other
  };
  const rangeLabel = filters.datePreset === 'today' ? 'Today' : filters.datePreset === 'yesterday' ? 'Yesterday' : filters.datePreset === 'week' ? 'This week' : filters.datePreset === 'month' ? 'This month' : filters.datePreset === 'custom' ? 'Custom range' : 'All time';
  const transferableMethods = transferPaymentMethods;
  const paymentAccountCategory = (account) => account.is_paid_method === false ? 'credit' : ['cash', 'bank'].includes(account.account_kind) ? account.account_kind : 'other';
  const paymentAccountCategoryOrder = { cash: 1, bank: 2, credit: 3, other: 4 };
  const orderedCashAccounts = [...cashAccounts].sort((left, right) => {
    const categoryDifference = paymentAccountCategoryOrder[paymentAccountCategory(left)] - paymentAccountCategoryOrder[paymentAccountCategory(right)];
    if (categoryDifference) return categoryDifference;
    const activeDifference = Number(right.is_active) - Number(left.is_active);
    if (activeDifference) return activeDifference;
    const usageDifference = numberValue(right.usage_count) - numberValue(left.usage_count);
    return usageDifference || String(left.payment_method_name || '').localeCompare(String(right.payment_method_name || ''));
  });
  const sourceAccount = cashAccounts.find((account) => account.payment_method_id === transferForm.from_payment_method_id);
  const destinationAccount = cashAccounts.find((account) => account.payment_method_id === transferForm.to_payment_method_id);
  const transferCashflowEffect = sourceAccount?.affects_cashflow === true && destinationAccount?.affects_cashflow === false
    ? `Cash Out ${money(transferForm.amount)}`
    : sourceAccount?.affects_cashflow === false && destinationAccount?.affects_cashflow === true
      ? `Cash In ${money(transferForm.amount)}` : money(0);
  const currentRegister = registerState.current;
  const closingVariance = numberValue(registerForm.counted_cash) - numberValue(currentRegister?.live_expected_cash);

  return (
    <section className="page-section cashflow-v17">
      <SavingOverlay active={savingDocument} />
      <div className="page-actions">
        <div>
          <h3>Cashflow</h3>
          <p>Check the selected day’s cash in and out, inspect its source documents, then count and close the daily register.</p>
        </div>
        <div className="cashflow-heading-actions">
          <span>{rangeLabel}</span>
          <button className="secondary-button" disabled={!!pdfBusy} onClick={() => exportCashflow('print')}>{pdfBusy === 'print' ? 'Preparing...' : 'Print A5'}</button>
          <button className="secondary-button" disabled={!!pdfBusy} onClick={() => exportCashflow('download')}>{pdfBusy === 'download' ? 'Preparing...' : 'Download A5 PDF'}</button>
          <div className="cashflow-manual-actions">
            <button className="primary-button cashflow-entry-button inflow" onClick={() => openManualMovement('cash_in')}>+ Inflow</button>
            <button className="primary-button cashflow-entry-button outflow" onClick={() => openManualMovement('cash_out')}>− Outflow</button>
          </div>
        </div>
      </div>
      {error && <div className="error-box">{error}</div>}
      {message && <div className="notice success">{message}</div>}
      <div className={`panel-card daily-register-card ${currentRegister ? 'open' : 'closed'}`}>
        <div className="daily-register-heading"><div><span>Daily register</span><h3>{currentRegister ? 'Register is open' : 'Register is closed'}</h3><p>{currentRegister ? `Opened by ${currentRegister.opened_by_name} · ${new Date(currentRegister.opened_at).toLocaleString('en-LK')}` : 'Open the drawer at the start of the day to reconcile physical cash at closing.'}</p></div>{currentRegister ? <button className="primary-button" onClick={() => { setRegisterForm({ opening_cash: '', counted_cash: String(numberValue(currentRegister.live_expected_cash)), note: '' }); setShowCloseRegister(true); }}>Close & Count</button> : <button className="primary-button" onClick={() => setShowOpenRegister(true)}>Open Register</button>}</div>
        {currentRegister && <div className="daily-register-totals"><div><span>Opening cash</span><strong>{money(currentRegister.opening_cash)}</strong></div><div><span>Cash movement</span><strong>{signedMoney(currentRegister.cash_movement)}</strong></div><div><span>Expected in drawer</span><strong>{money(currentRegister.live_expected_cash)}</strong></div></div>}
        {!currentRegister && registerState.history?.[0] && <div className="last-register-summary"><span>Last closed {new Date(registerState.history[0].closed_at).toLocaleString('en-LK')}</span><strong>Counted {money(registerState.history[0].counted_cash)}</strong><em className={Math.abs(numberValue(registerState.history[0].variance)) < .005 ? '' : 'negative-balance'}>Variance {signedMoney(registerState.history[0].variance)}</em></div>}
        {!!registerState.history?.length && <details className="register-history"><summary>Recent register history</summary><div className="table-wrap compact-table"><table><thead><tr><th>Opened</th><th>Closed</th><th>Opening</th><th>Expected</th><th>Counted</th><th>Variance</th><th>Staff</th></tr></thead><tbody>{registerState.history.map((shift) => <tr key={shift.id}><td>{new Date(shift.opened_at).toLocaleString('en-LK')}</td><td>{shift.closed_at ? new Date(shift.closed_at).toLocaleString('en-LK') : 'Open'}</td><td>{money(shift.opening_cash)}</td><td>{shift.status === 'open' ? money(shift.live_expected_cash) : money(shift.expected_cash)}</td><td>{shift.counted_cash == null ? '-' : money(shift.counted_cash)}</td><td>{shift.variance == null ? '-' : signedMoney(shift.variance)}</td><td>{shift.closed_by_name || shift.opened_by_name}</td></tr>)}</tbody></table></div></details>}
      </div>
      <div className="panel-card cashflow-date-filter">
        <div className="date-preset-buttons">
          {[['today', 'Today'], ['yesterday', 'Yesterday'], ['week', 'This week'], ['month', 'This month'], ['custom', 'Custom'], ['all', 'All time']].map(([value, label]) => <button key={value} className={filters.datePreset === value ? 'pill-button active' : 'pill-button'} onClick={() => setFilters({ ...filters, datePreset: value })}>{label}</button>)}
        </div>
        {filters.datePreset === 'custom' && <div className="custom-date-range"><label>From<input type="date" value={filters.dateFrom} onChange={(e) => setFilters({ ...filters, dateFrom: e.target.value })} /></label><span>to</span><label>To<input type="date" value={filters.dateTo} onChange={(e) => setFilters({ ...filters, dateTo: e.target.value })} /></label></div>}
      </div>

      <div className="cashflow-summary-grid">
        <StatCard className="cashflow-total-card cash-in" label="Cash In" value={money(cashIn)} detail={contributionText(cashflowContributions.cash_in)} />
        <StatCard className="cashflow-total-card cash-out" label="Cash Out" value={money(cashOut)} detail={contributionText(cashflowContributions.cash_out)} />
        <StatCard className={`cashflow-total-card net ${netCash < 0 ? 'negative' : 'positive'}`} label="Net Cash" value={signedMoney(netCash)} detail={contributionText(netContributions, true)} />
        <StatCard className="cashflow-total-card credit" label="Credit Activity" value={money(creditActivity)} detail="Account activity · excluded from cash and bank totals" />
      </div>

      <div className="cashflow-transactions-heading">
        <div><span>Selected period</span><h3>{rangeLabel} documents and movements</h3><p>Totals above cover the full date range. Period balance starts at {money(0)} for the range and selected payment/account. Search and type filters only hide rows. Latest entries appear first.</p></div>
        <strong>{filteredEntries.length} {filteredEntries.length === 1 ? 'entry' : 'entries'}</strong>
      </div>

      <div className="panel-card list-filter-bar cashflow-filter-bar">
        <input value={filters.search} onChange={(e) => setFilters({ ...filters, search: e.target.value })} placeholder="Search document, account, description" />
        <select value={filters.type} onChange={(e) => setFilters({ ...filters, type: e.target.value })}>
          <option value="all">All movement types</option>
          <option value="cash_in">Cash in</option>
          <option value="cash_out">Cash out</option>
          <option value="non_cash">Credit / account activity</option>
        </select>
        <select value={filters.documentType} onChange={(e) => setFilters({ ...filters, documentType: e.target.value })}>
          <option value="all">All documents</option>
          <option value="invoice">Sales</option>
          <option value="purchase">Purchases</option>
          <option value="stock_in_transit">Stock in Transit</option>
          <option value="cod_order">Delivery Orders</option>
          <option value="customer_payment">Customer payments</option>
          <option value="supplier_payment">Supplier payments</option>
          <option value="expense">Expenses</option>
          <option value="other_income">Other income</option>
          <option value="account_transfer">Account transfers</option>
        </select>
        <select value={filters.paymentMethodId} onChange={(e) => setFilters({ ...filters, paymentMethodId: e.target.value })}>
          <option value="all">All payments</option>
          {paymentMethods.map((method) => <option key={method.id} value={method.id}>{method.name}</option>)}
        </select>
      </div>

      <div className="panel-card table-wrap cashflow-table-card">
        <table>
          <thead>
            <tr><th>Date</th><th>Direction</th><th>Payment / account</th><th>Document</th><th>Document type</th><th>Description</th><th>Amount</th><th title="Cash in minus cash out from zero for this date range and selected payment/account, including transfers. Credit entries do not change this balance.">Period balance</th><th></th></tr>
          </thead>
          <tbody>
            {filteredEntries.map((entry) => (
              <tr key={entry.id} className={entry.document_id ? 'clickable-row' : ''} onClick={() => entry.document_id && setPreviewDocumentId(entry.document_id)}>
                <td>{fmtDate(entry.transaction_at)}</td>
                <td><span className={`cash-direction-pill ${entry.entry_type}`}>{cashflowDirectionLabel(entry)}</span></td>
                <td>{entry.payment_methods?.name || entry.account_name || '-'}</td>
                <td>{entry.document_id ? <button className="document-link-button" onClick={(event) => { event.stopPropagation(); setPreviewDocumentId(entry.document_id); }}>{entry.documents?.document_no || 'View document'}</button> : '-'}</td>
                <td>{documentTypeLabel(entry.documents?.document_type)}</td>
                <td className="description-cell">{entry.description || '-'}</td>
                <td className={entry.entry_type === 'cash_out' ? 'negative-balance' : entry.entry_type === 'cash_in' ? 'positive-balance' : ''}><strong>{entry.entry_type === 'cash_out' ? '-' : entry.entry_type === 'cash_in' ? '+' : ''}{money(entry.amount)}</strong></td>
                <td className={`cashflow-ledger-balance ${entry.period_balance_after < 0 ? 'negative-balance' : ''}`}><strong>{signedMoney(entry.period_balance_after)}</strong></td>
                <td><div className="cashflow-row-actions" onClick={(event) => event.stopPropagation()}><button className="small-button" disabled={!entry.document_id || Boolean(deletingCashflowDocument)} onClick={() => { if (entry.document_id) setPreviewDocumentId(entry.document_id); }}>View</button>{entry.documents?.document_type === 'account_transfer' && <button type="button" className="small-button" onClick={() => editTransferDate(entry)}>Edit date</button>}{canDeleteCashflow && entry.document_id && isManualCashflowDocument(entry.documents) && <button type="button" className="small-button danger" disabled={Boolean(deletingCashflowDocument)} onClick={() => deleteCashflowMovement(entry)}>{deletingCashflowDocument === entry.document_id ? 'Deleting…' : 'Delete'}</button>}</div></td>
              </tr>
            ))}
            {filteredEntries.length === 0 && <EmptyRow colSpan={9} text="No cashflow entries found for this date range." />}
          </tbody>
        </table>
      </div>

      <div className="panel-card cash-account-section">
        <div className="cash-account-heading"><div><h3>Payment Account Balances</h3><p>All payment types, grouped as cash, bank, credit and other. These are separate from the selected-period totals above.</p></div><button className="primary-button" disabled={transferableMethods.length < 2} onClick={() => setShowTransfer(true)}>Transfer Money</button></div>
        <div className="cash-account-grid">
          {orderedCashAccounts.map((account) => {
            const category = paymentAccountCategory(account);
            const displayedAmount = category === 'credit' ? account.non_cash_activity : account.balance;
            const categoryLabel = category === 'cash' ? 'Cash drawer' : category === 'bank' ? 'Bank account' : category === 'credit' ? 'Credit / unpaid' : 'Other payment';
            const detail = category === 'credit'
              ? 'Recorded credit activity · all time'
              : account.affects_cashflow === false
                ? 'Excluded from cashflow'
                : 'Current balance · all time';
            return <button type="button" className={`cash-account-card ${category} ${account.affects_cashflow === false ? 'excluded' : ''} ${account.is_active ? '' : 'inactive'}`} key={account.payment_method_id} onClick={() => openPaymentAccount(account)} title={`View ${account.payment_method_name} transactions`}><span>{categoryLabel}</span><strong>{account.payment_method_name}</strong><em className={numberValue(displayedAmount) < 0 ? 'negative-balance' : ''}>{signedMoney(displayedAmount)}</em><small>{detail}{account.is_active ? '' : ' · Inactive'} · View transactions</small></button>;
          })}
          {!orderedCashAccounts.length && <div className="muted-box">No payment types are configured.</div>}
        </div>
      </div>

      {!!chequePayments.length && <div className="panel-card cheque-register-card">
        <div className="cash-account-heading"><div><h3>Cheque Register</h3><p>Cheque dates and references retained from POS, purchases and balance payments. These payments enter their bank account immediately.</p></div><span>{chequePayments.length} recent</span></div>
        <div className="table-wrap compact-table"><table><thead><tr><th>Cheque date</th><th>Number</th><th>Bank</th><th>Direction</th><th>Amount</th><th>Document</th><th>Status</th></tr></thead><tbody>{chequePayments.map((cheque) => <tr key={cheque.id} className="clickable-row" onClick={() => cheque.document_id && setPreviewDocumentId(cheque.document_id)}><td>{fmtDate(cheque.cheque_date)}</td><td><strong>{cheque.cheque_number}</strong></td><td>{cheque.bank_name || '-'}</td><td>{cheque.direction === 'out' ? 'Issued / out' : 'Received / in'}</td><td>{money(cheque.amount)}</td><td>{cheque.documents?.document_no || '-'}</td><td><span className="status-pill active">{cheque.status}</span></td></tr>)}</tbody></table></div>
      </div>}

      {selectedPaymentAccount && (() => {
        const category = paymentAccountCategory(selectedPaymentAccount);
        const displayedAmount = category === 'credit' ? selectedPaymentAccount.non_cash_activity : selectedPaymentAccount.balance;
        const categoryLabel = category === 'cash' ? 'Cash drawer' : category === 'bank' ? 'Bank account' : category === 'credit' ? 'Credit / unpaid' : 'Other payment';
        return <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setSelectedPaymentAccount(null); }}>
          <div className="modal-card payment-account-history-modal">
            <div className="section-title-row"><div><span className={`payment-account-category ${category}`}>{categoryLabel}</span><h3>{selectedPaymentAccount.payment_method_name}</h3><p>{selectedPaymentAccount.affects_cashflow === false ? 'These movements update this account balance but are excluded from Cash In, Cash Out, Net and the daily register.' : 'All-time payment-account movements. The newest transactions are shown first.'}</p></div><button type="button" className="secondary-button" onClick={() => setSelectedPaymentAccount(null)}>Close</button></div>
            <div className={`payment-account-history-summary ${category}`}><span>{category === 'credit' ? 'Recorded credit activity' : 'Current balance'}</span><strong className={numberValue(displayedAmount) < 0 ? 'negative-balance' : ''}>{signedMoney(displayedAmount)}</strong><small>{numberValue(selectedPaymentAccount.usage_count)} recorded use{numberValue(selectedPaymentAccount.usage_count) === 1 ? '' : 's'}{selectedPaymentAccount.is_active ? '' : ' · Inactive payment type'}</small></div>
            {paymentAccountHistoryError && <div className="error-box">{paymentAccountHistoryError}</div>}
            {paymentAccountHistoryLoading ? <div className="muted-box">Loading transactions...</div> : <PaymentAccountLedger entries={paymentAccountHistory} account={selectedPaymentAccount} money={signedMoney} documentTypeLabel={documentTypeLabel} canDelete={canDeleteCashflow} deleting={deletingCashflowDocument} onDelete={deleteCashflowMovement} onView={setPreviewDocumentId} onEditTransferDate={editTransferDate} />}
            <div className="payment-account-history-footer"><small className="muted-text">{paymentAccountHistory.length} transactions shown. {category === 'credit' ? 'Credit activity' : 'Balances'} include all earlier transactions.</small>{paymentAccountHasMore && <button type="button" className="secondary-button" disabled={paymentAccountHistoryLoading || paymentAccountLoadingMore || Boolean(deletingCashflowDocument)} onClick={() => loadPaymentAccountHistory(selectedAccountId, true)}>{paymentAccountLoadingMore ? 'Loading…' : 'Load older transactions'}</button>}</div>
          </div>
        </div>;
      })()}

      {showAdd && (
        <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setShowAdd(false); }}>
          <div className="modal-card compact-modal">
            <h3>Add {manualForm.entry_type === 'cash_in' ? 'Inflow' : 'Outflow'}</h3>
            <p className="muted-text">This creates {manualForm.entry_type === 'cash_in' ? 'an Other Income' : 'an Expense'} document and records it in cashflow.</p>
            <form onSubmit={saveManualMovement}>
              <label>Payment method
                <select value={manualForm.payment_method_id} onChange={(e) => setManualForm({ ...manualForm, payment_method_id: e.target.value })} required>
                  {!paymentMethods.length && <option value="">No cashflow payment methods available</option>}
                  {paymentMethods.map((method) => <option key={method.id} value={method.id}>{method.name}</option>)}
                </select>
              </label>
              <label>Amount
                <input type="number" min="0.01" step="0.01" value={manualForm.amount} onFocus={selectAllText} onChange={(e) => setManualForm({ ...manualForm, amount: e.target.value })} autoFocus required />
              </label>
              <label>Description
                <input value={manualForm.description} onFocus={selectAllText} onChange={(e) => setManualForm({ ...manualForm, description: e.target.value })} placeholder={manualForm.entry_type === 'cash_in' ? 'Owner deposit, correction, other income, etc.' : 'Rent, tea, transport, bank charge, etc.'} required />
              </label>
              <div className="modal-actions">
                <button type="button" className="secondary-button" onClick={() => setShowAdd(false)}>Cancel</button>
                <button className={`primary-button cashflow-entry-button ${manualForm.entry_type === 'cash_in' ? 'inflow' : 'outflow'}`} disabled={!paymentMethods.length}>Save {manualForm.entry_type === 'cash_in' ? 'Inflow' : 'Outflow'}</button>
              </div>
            </form>
          </div>
        </div>
      )}
      {showOpenRegister && <div className="modal-backdrop"><form className="modal-card compact-modal register-modal" onSubmit={openDailyRegister}><div className="section-title-row"><div><h3>Open Daily Register</h3><p>Count the cash physically in the drawer before today’s transactions.</p></div><button type="button" className="secondary-button" onClick={() => setShowOpenRegister(false)}>Close</button></div><label>Opening cash<input type="number" min="0" step="0.01" value={registerForm.opening_cash} onChange={(event) => setRegisterForm({ ...registerForm, opening_cash: event.target.value })} autoFocus required /></label><label>Opening note (optional)<input value={registerForm.note} onChange={(event) => setRegisterForm({ ...registerForm, note: event.target.value })} /></label><div className="modal-actions"><button type="button" className="secondary-button" onClick={() => setShowOpenRegister(false)}>Cancel</button><button className="primary-button" disabled={registerBusy}>{registerBusy ? 'Opening...' : 'Open Register'}</button></div></form></div>}
      {showCloseRegister && currentRegister && <div className="modal-backdrop"><form className="modal-card compact-modal register-modal" onSubmit={closeDailyRegister}><div className="section-title-row"><div><h3>Close & Reconcile</h3><p>Count physical drawer cash. Bank, card and cheque payments are excluded.</p></div><button type="button" className="secondary-button" onClick={() => setShowCloseRegister(false)}>Close</button></div><div className="register-close-summary"><span>Expected cash</span><strong>{money(currentRegister.live_expected_cash)}</strong></div><label>Counted cash<input type="number" min="0" step="0.01" value={registerForm.counted_cash} onChange={(event) => setRegisterForm({ ...registerForm, counted_cash: event.target.value })} autoFocus required /></label><div className={`register-variance-preview ${Math.abs(closingVariance) < .005 ? 'matched' : 'different'}`}><span>Variance</span><strong>{signedMoney(closingVariance)}</strong></div><label>Closing note (optional)<input value={registerForm.note} onChange={(event) => setRegisterForm({ ...registerForm, note: event.target.value })} placeholder="Reason for shortage/overage" /></label><div className="modal-actions"><button type="button" className="secondary-button" onClick={() => setShowCloseRegister(false)}>Cancel</button><button className="primary-button" disabled={registerBusy}>{registerBusy ? 'Closing...' : 'Close Register'}</button></div></form></div>}
      {showTransfer && (
        <div className="modal-backdrop">
          <div className="modal-card cash-transfer-modal">
            <div className="section-title-row"><div><h3>Transfer Money</h3><p>Transfers between a cashflow-enabled account and an excluded account count on the enabled side.</p></div><button type="button" className="secondary-button" onClick={() => setShowTransfer(false)}>Close</button></div>
            <form onSubmit={saveAccountTransfer}>
              <div className="cash-transfer-grid">
                <label>From account<select value={transferForm.from_payment_method_id} onChange={(e) => { const fromId = e.target.value; const toId = transferForm.to_payment_method_id === fromId ? transferableMethods.find((method) => method.id !== fromId)?.id || '' : transferForm.to_payment_method_id; setTransferForm({ ...transferForm, from_payment_method_id: fromId, to_payment_method_id: toId }); }}>{transferableMethods.map((method) => <option key={method.id} value={method.id}>{method.name}</option>)}</select><small>Available: {sourceAccount ? signedMoney(sourceAccount.balance) : '-'}</small></label>
                <label>To account<select value={transferForm.to_payment_method_id} onChange={(e) => setTransferForm({ ...transferForm, to_payment_method_id: e.target.value })}>{transferableMethods.filter((method) => method.id !== transferForm.from_payment_method_id).map((method) => <option key={method.id} value={method.id}>{method.name}</option>)}</select></label>
                <label>Transfer date<input type="date" value={transferForm.transfer_date} onChange={(e) => setTransferForm({ ...transferForm, transfer_date: e.target.value })} /></label>
                <label>Amount<input type="number" min="0.01" step="0.01" value={transferForm.amount} onFocus={selectAllText} onChange={(e) => setTransferForm({ ...transferForm, amount: e.target.value })} required /></label>
                <label className="wide-field">Description<input value={transferForm.description} onChange={(e) => setTransferForm({ ...transferForm, description: e.target.value })} placeholder="Example: Daily cash deposit" /></label>
              </div>
              <div className="cash-transfer-effect"><div><span>Source account</span><strong>-{money(transferForm.amount)}</strong></div><div><span>Destination account</span><strong>+{money(transferForm.amount)}</strong></div><div><span>Cashflow effect</span><strong>{transferCashflowEffect}</strong></div></div>
              <div className="modal-actions"><button type="button" className="secondary-button" onClick={() => setShowTransfer(false)}>Cancel</button><button className="primary-button">Save Transfer</button></div>
            </form>
          </div>
        </div>
      )}
      {transferDateEdit && <div className="modal-backdrop"><form className="modal-card compact-modal" onSubmit={saveTransferDate}>
        <h3>Edit transfer date</h3><p>{transferDateEdit.number}</p>
        {transferDateEdit.error && <div className="error-box" role="alert">{transferDateEdit.error}</div>}
        <label>Transfer date<input type="date" value={transferDateEdit.date} onChange={(event) => setTransferDateEdit({ ...transferDateEdit, date: event.target.value })} autoFocus required /></label>
        <div className="modal-actions"><button type="button" className="secondary-button" onClick={() => setTransferDateEdit(null)} disabled={savingDocument}>Cancel</button><button className="primary-button" disabled={savingDocument}>Save date</button></div>
      </form></div>}
      {previewDocumentId && <DocumentPreviewModal documentId={previewDocumentId} onClose={() => setPreviewDocumentId('')} />}
    </section>
  );
}


function localDateInput(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function WarrantyPage() {
  const [section, setSection] = useState('claims');
  const [records, setRecords] = useState([]);
  const [claims, setClaims] = useState([]);
  const [products, setProducts] = useState([]);
  const [events, setEvents] = useState([]);
  const [selectedClaimId, setSelectedClaimId] = useState('');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [showRegister, setShowRegister] = useState(false);
  const [invoiceSearch, setInvoiceSearch] = useState('');
  const [invoiceMatches, setInvoiceMatches] = useState([]);
  const [registerInvoice, setRegisterInvoice] = useState(null);
  const [registerItems, setRegisterItems] = useState([]);
  const [registerForm, setRegisterForm] = useState({ itemId: '', serialNumber: '', warrantyMonths: 0, warrantyStart: todayInputDate(), notes: '' });
  const [claimRecord, setClaimRecord] = useState(null);
  const [claimForm, setClaimForm] = useState({ issue: '', receivedCondition: '', notes: '' });
  const [claimUpdate, setClaimUpdate] = useState({ status: 'received', resolution: '', notes: '', replacementProductId: '', replacementSerialNumber: '' });

  useEffect(() => { loadWarrantyData(); }, []);
  useEffect(() => {
    if (!selectedClaimId) { setEvents([]); return; }
    supabase.from('warranty_claim_events').select('*').eq('claim_id', selectedClaimId).order('created_at').then(({ data }) => setEvents(data || []));
  }, [selectedClaimId]);
  useEffect(() => {
    const claim = claims.find((row) => row.id === selectedClaimId);
    if (!claim) return;
    setClaimUpdate({ status: claim.status, resolution: claim.resolution || '', notes: claim.internal_notes || '', replacementProductId: claim.replacement_product_id || claim.product_id || '', replacementSerialNumber: claim.replacement_serial_number || '' });
  }, [selectedClaimId, claims]);
  useRealtimeRefresh(['warranty_records', 'warranty_claims', 'warranty_claim_events', 'documents', 'document_items', 'products'], () => {
    loadWarrantyData();
    if (selectedClaimId) {
      supabase.from('warranty_claim_events').select('*').eq('claim_id', selectedClaimId).order('created_at').then(({ data }) => setEvents(data || []));
    }
  });

  async function loadWarrantyData() {
    setLoading(true); setError('');
    const [recordRes, claimRes, productRes] = await Promise.all([
      supabase.from('warranty_register_view').select('*').order('created_at', { ascending: false }).limit(2000),
      supabase.from('warranty_claims_view').select('*').order('created_at', { ascending: false }).limit(2000),
      supabase.from('product_stock_view').select('product_id, item_code, name, warranty_months, serial_required, is_active, inventory_ownership, is_wholesale_linked').eq('is_active', true).order('item_code').limit(2500)
    ]);
    const loadError = recordRes.error || claimRes.error || productRes.error;
    if (loadError) setError(`${loadError.message}. Run migration 034_warranty_register_and_claims.sql if it has not been applied.`);
    else {
      setRecords(recordRes.data || []);
      setClaims(claimRes.data || []);
      setProducts((productRes.data || []).map((row) => ({ ...row, id: row.product_id })));
      setSelectedClaimId((current) => current && (claimRes.data || []).some((row) => row.id === current) ? current : (claimRes.data || [])[0]?.id || '');
    }
    setLoading(false);
  }

  const selectedClaim = claims.find((row) => row.id === selectedClaimId) || null;
  const cleanSearch = search.trim().toLowerCase();
  const visibleRecords = records.filter((row) => !cleanSearch || `${row.warranty_no} ${row.serial_number || ''} ${row.document_no} ${row.product_code} ${row.product_name} ${row.customer_name || ''} ${row.customer_phone || ''}`.toLowerCase().includes(cleanSearch));
  const visibleClaims = claims.filter((row) => !cleanSearch || `${row.claim_no} ${row.warranty_no} ${row.serial_number || ''} ${row.document_no} ${row.product_code} ${row.product_name} ${row.customer_name || ''} ${row.customer_phone || ''} ${row.status}`.toLowerCase().includes(cleanSearch));
  const openStatuses = new Set(['received', 'checking', 'sent_supplier', 'ready']);
  const activeWarranties = records.filter((row) => row.display_status === 'active').length;
  const openClaims = claims.filter((row) => openStatuses.has(row.status)).length;
  const expiringSoon = records.filter((row) => {
    if (row.display_status !== 'active') return false;
    const days = (businessDayStart(row.warranty_end) - businessNow()) / 86400000;
    return days >= 0 && days <= 30;
  }).length;

  function resetRegister() {
    setInvoiceSearch(''); setInvoiceMatches([]); setRegisterInvoice(null); setRegisterItems([]);
    setRegisterForm({ itemId: '', serialNumber: '', warrantyMonths: 0, warrantyStart: todayInputDate(), notes: '' });
  }

  async function findInvoices(event) {
    event.preventDefault();
    const term = invoiceSearch.trim();
    if (!term) return;
    setBusy(true); setError('');
    const { data, error: searchError } = await supabase.from('documents')
      .select('id, document_no, document_date, customer_id, customers:customers!documents_customer_id_fkey(id, name, phone)')
      .eq('document_type', 'invoice').ilike('document_no', `%${term}%`).order('document_date', { ascending: false }).limit(15);
    setBusy(false);
    if (searchError) setError(searchError.message); else setInvoiceMatches(data || []);
  }

  async function chooseInvoice(invoice) {
    setBusy(true); setError(''); setRegisterInvoice(invoice);
    const { data, error: itemError } = await supabase.from('document_items').select('id, document_id, product_id, item_code, description, qty').eq('document_id', invoice.id).gt('qty', 0).order('created_at');
    setBusy(false);
    if (itemError) { setError(itemError.message); return; }
    const rows = data || [];
    setRegisterItems(rows);
    const firstAvailable = rows.find((item) => records.filter((row) => row.sale_document_item_id === item.id && row.status !== 'void').length < Math.floor(numberValue(item.qty)));
    if (firstAvailable) selectRegisterItem(firstAvailable, invoice);
  }

  function selectRegisterItem(item, invoice = registerInvoice) {
    const product = products.find((row) => row.id === item.product_id);
    setRegisterForm({ itemId: item.id, serialNumber: '', warrantyMonths: numberValue(product?.warranty_months), warrantyStart: businessDateInput(invoice?.document_date || '') || todayInputDate(), notes: '' });
  }

  async function registerWarranty(event) {
    event.preventDefault();
    setBusy(true); setError(''); setMessage('');
    const { data, error: registerError } = await supabase.rpc('register_product_warranty_v34', {
      p_sale_document_item_id: registerForm.itemId,
      p_serial_number: registerForm.serialNumber.trim() || null,
      p_warranty_months: Math.round(numberValue(registerForm.warrantyMonths)),
      p_warranty_start: registerForm.warrantyStart,
      p_notes: registerForm.notes.trim() || null
    });
    setBusy(false);
    if (registerError) { setError(registerError.message); return; }
    setMessage(`Warranty registered: ${data?.warranty_no || ''}. Expiry ${fmtDate(data?.warranty_end)}.`);
    setShowRegister(false); resetRegister(); await loadWarrantyData();
  }

  function openNewClaim(record) {
    setClaimRecord(record);
    setClaimForm({ issue: '', receivedCondition: '', notes: '' });
    setError('');
  }

  async function createClaim(event) {
    event.preventDefault();
    setBusy(true); setError(''); setMessage('');
    const { data, error: claimError } = await supabase.rpc('create_warranty_claim_v34', {
      p_warranty_record_id: claimRecord.id,
      p_issue: claimForm.issue.trim(),
      p_received_condition: claimForm.receivedCondition.trim() || null,
      p_notes: claimForm.notes.trim() || null
    });
    setBusy(false);
    if (claimError) { setError(claimError.message); return; }
    setMessage(`Warranty claim created: ${data?.claim_no || ''}.`);
    setClaimRecord(null); await loadWarrantyData(); setSection('claims'); setSelectedClaimId(data?.id || '');
  }

  function selectClaim(claim) {
    setSelectedClaimId(claim.id);
    setClaimUpdate({ status: claim.status, resolution: claim.resolution || '', notes: claim.internal_notes || '', replacementProductId: claim.replacement_product_id || claim.product_id || '', replacementSerialNumber: claim.replacement_serial_number || '' });
  }

  async function updateClaim(event) {
    event.preventDefault();
    if (!selectedClaim) return;
    setBusy(true); setError(''); setMessage('');
    const { data, error: updateError } = await supabase.rpc('update_warranty_claim_v34', {
      p_claim_id: selectedClaim.id,
      p_status: claimUpdate.status,
      p_resolution: claimUpdate.resolution.trim() || null,
      p_notes: claimUpdate.notes.trim() || null,
      p_replacement_product_id: claimUpdate.status === 'replaced' ? claimUpdate.replacementProductId || null : null,
      p_replacement_serial_number: claimUpdate.status === 'replaced' ? claimUpdate.replacementSerialNumber.trim() || null : null
    });
    setBusy(false);
    if (updateError) { setError(updateError.message); return; }
    setMessage(`${data?.claim_no || selectedClaim.claim_no} updated to ${String(data?.status || claimUpdate.status).replaceAll('_', ' ')}.`);
    await loadWarrantyData();
  }

  return (
    <section className="page-section warranty-page">
      <div className="warranty-page-heading">
        <div><span>After-sales service</span><h2>Warranty</h2><p>Register sold units, find warranties by serial or invoice, and preserve expiry when an item is replaced.</p></div>
        <button className="primary-button" onClick={() => { resetRegister(); setShowRegister(true); }}>Register Warranty</button>
      </div>
      <div className="warranty-summary-grid">
        <StatCard label="Registered Warranties" value={records.length} />
        <StatCard label="Active Warranties" value={activeWarranties} />
        <StatCard label="Open Claims" value={openClaims} />
        <StatCard label="Expiring in 30 Days" value={expiringSoon} />
      </div>
      <div className="panel-card warranty-toolbar">
        <div className="product-section-tabs"><button className={section === 'claims' ? 'active' : ''} onClick={() => setSection('claims')}>Claims</button><button className={section === 'register' ? 'active' : ''} onClick={() => setSection('register')}>Warranty Register</button></div>
        <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search claim, warranty, serial, invoice, customer or product" />
        <button className="secondary-button" onClick={loadWarrantyData}>Refresh</button>
      </div>
      {message && <div className="notice">{message}</div>}
      {error && <div className="error-box">{error}</div>}
      {loading && <div className="notice">Loading warranties...</div>}

      {section === 'claims' ? <div className="warranty-workspace">
        <div className="panel-card table-wrap warranty-list-table"><table><thead><tr><th>Claim</th><th>Received</th><th>Customer</th><th>Product</th><th>Serial</th><th>Status</th></tr></thead><tbody>{visibleClaims.map((claim) => <tr key={claim.id} className={selectedClaimId === claim.id ? 'selected-row' : ''} onClick={() => selectClaim(claim)}><td><strong>{claim.claim_no}</strong><small>{claim.warranty_no}</small></td><td>{fmtDate(claim.created_at)}</td><td>{claim.customer_name || 'Walk-in'}<small>{claim.customer_phone || ''}</small></td><td>{claim.product_code}<small>{claim.product_name}</small></td><td>{claim.serial_number || '-'}</td><td><span className={`warranty-status ${claim.status}`}>{claim.status.replaceAll('_', ' ')}</span></td></tr>)}{!visibleClaims.length && <EmptyRow colSpan={6} text="No warranty claims found." />}</tbody></table></div>
        <div className="panel-card warranty-claim-detail">{selectedClaim ? <>
          <div className="warranty-detail-heading"><div><span>Claim</span><h3>{selectedClaim.claim_no}</h3><p>{selectedClaim.product_code} · {selectedClaim.product_name}</p></div><span className={`warranty-status large ${selectedClaim.status}`}>{selectedClaim.status.replaceAll('_', ' ')}</span></div>
          <div className="warranty-detail-grid"><div><span>Customer</span><strong>{selectedClaim.customer_name || 'Walk-in'}</strong><small>{selectedClaim.customer_phone || '-'}</small></div><div><span>Original invoice</span><strong>{selectedClaim.document_no}</strong><small>{fmtDate(selectedClaim.document_date)}</small></div><div><span>Serial number</span><strong>{selectedClaim.serial_number || 'Not recorded'}</strong></div><div><span>Warranty expires</span><strong>{fmtDate(selectedClaim.original_warranty_end)}</strong></div></div>
          <div className="warranty-issue"><span>Reported issue</span><p>{selectedClaim.issue}</p>{selectedClaim.received_condition && <small>Received condition: {selectedClaim.received_condition}</small>}</div>
          <form className="warranty-update-form" onSubmit={updateClaim}>
            <label>Status<select value={claimUpdate.status} onChange={(event) => setClaimUpdate({ ...claimUpdate, status: event.target.value })}>{WARRANTY_CLAIM_STATUSES.map((status) => <option key={status.value} value={status.value}>{status.label}</option>)}</select></label>
            <label>Resolution / customer-facing note<textarea value={claimUpdate.resolution} onChange={(event) => setClaimUpdate({ ...claimUpdate, resolution: event.target.value })} /></label>
            <label>Internal notes<textarea value={claimUpdate.notes} onChange={(event) => setClaimUpdate({ ...claimUpdate, notes: event.target.value })} /></label>
            {claimUpdate.status === 'replaced' && <div className="warranty-replacement-box"><strong>Replacement item</strong><p>The new unit keeps the original expiry date: {fmtDate(selectedClaim.original_warranty_end)}.</p><label>Replacement product<select value={claimUpdate.replacementProductId} onChange={(event) => setClaimUpdate({ ...claimUpdate, replacementProductId: event.target.value })}><option value="">Select product</option>{products.map((product) => <option key={product.id} value={product.id}>{product.item_code} · {product.name}{product.is_wholesale_linked ? ' · Wholesale' : product.inventory_ownership === 'consignment' ? ' · Consignment' : ''}</option>)}</select></label><label>Replacement serial number<input value={claimUpdate.replacementSerialNumber} onChange={(event) => setClaimUpdate({ ...claimUpdate, replacementSerialNumber: event.target.value })} placeholder="Scan or type new serial" /></label></div>}
            <button className="primary-button" disabled={busy}>{busy ? 'Saving...' : 'Update Claim'}</button>
          </form>
          <div className="warranty-timeline"><h4>Claim history</h4>{events.map((event) => <div key={event.id}><span /><p><strong>{String(event.status).replaceAll('_', ' ')}</strong><small>{new Date(event.created_at).toLocaleString('en-LK')}</small>{event.note && <em>{event.note}</em>}</p></div>)}{!events.length && <small>No history entries.</small>}</div>
        </> : <div className="muted-box">Select a warranty claim.</div>}</div>
      </div> : <div className="panel-card table-wrap warranty-register-table"><table><thead><tr><th>Warranty</th><th>Product</th><th>Customer</th><th>Invoice</th><th>Serial</th><th>Start</th><th>Expiry</th><th>Status</th><th></th></tr></thead><tbody>{visibleRecords.map((record) => <tr key={record.id}><td><strong>{record.warranty_no}</strong>{record.replaces_warranty_no && <small>Replaces {record.replaces_warranty_no}</small>}</td><td>{record.product_code}<small>{record.product_name}</small></td><td>{record.customer_name || 'Walk-in'}<small>{record.customer_phone || ''}</small></td><td>{record.document_no}</td><td>{record.serial_number || '-'}</td><td>{fmtDate(record.warranty_start)}</td><td>{fmtDate(record.warranty_end)}</td><td><span className={`warranty-status ${record.display_status}`}>{record.display_status}</span></td><td><button className="small-button" disabled={record.display_status !== 'active'} onClick={() => openNewClaim(record)}>New Claim</button></td></tr>)}{!visibleRecords.length && <EmptyRow colSpan={9} text="No registered warranties found." />}</tbody></table></div>}

      {showRegister && <div className="modal-backdrop warranty-modal-backdrop"><div className="modal-card warranty-register-modal"><div className="section-title-row"><div><h3>Register Sold Item Warranty</h3><p>Find the original invoice, then register one sold unit and its serial number.</p></div><button className="secondary-button" onClick={() => setShowRegister(false)}>Close</button></div><form className="warranty-invoice-search" onSubmit={findInvoices}><input value={invoiceSearch} onChange={(event) => setInvoiceSearch(event.target.value)} placeholder="Invoice number" autoFocus /><button className="secondary-button" disabled={busy}>Find Invoice</button></form>{invoiceMatches.length > 0 && <div className="warranty-invoice-results">{invoiceMatches.map((invoice) => <button type="button" key={invoice.id} className={registerInvoice?.id === invoice.id ? 'selected' : ''} onClick={() => chooseInvoice(invoice)}><strong>{invoice.document_no}</strong><span>{fmtDate(invoice.document_date)}</span><small>{invoice.customers?.name || 'Walk-in'} {invoice.customers?.phone || ''}</small></button>)}</div>}{registerInvoice && <form className="warranty-register-form" onSubmit={registerWarranty}><div className="warranty-register-invoice"><span>Selected invoice</span><strong>{registerInvoice.document_no}</strong><small>{registerInvoice.customers?.name || 'Walk-in'} · {fmtDate(registerInvoice.document_date)}</small></div><div className="warranty-sale-items">{registerItems.map((item) => { const product = products.find((row) => row.id === item.product_id); const registered = records.filter((row) => row.sale_document_item_id === item.id && !row.replaces_warranty_record_id && row.status !== 'void').length; const full = registered >= Math.floor(numberValue(item.qty)); return <button type="button" key={item.id} disabled={full} className={registerForm.itemId === item.id ? 'selected' : ''} onClick={() => selectRegisterItem(item)}><strong>{item.item_code}</strong><span>{item.description}</span><small>Sold {numberValue(item.qty)} · Registered {registered}{product?.serial_required ? ' · Serial required' : ''}</small></button>; })}</div>{registerForm.itemId && <div className="warranty-register-fields"><label>Serial number<input value={registerForm.serialNumber} onChange={(event) => setRegisterForm({ ...registerForm, serialNumber: event.target.value })} placeholder="Scan or type serial" /></label><label>Warranty months<input type="number" min="1" step="1" value={registerForm.warrantyMonths} onChange={(event) => setRegisterForm({ ...registerForm, warrantyMonths: event.target.value })} required /></label><label>Warranty starts<input type="date" value={registerForm.warrantyStart} onChange={(event) => setRegisterForm({ ...registerForm, warrantyStart: event.target.value })} required /></label><label className="wide-field">Notes<textarea value={registerForm.notes} onChange={(event) => setRegisterForm({ ...registerForm, notes: event.target.value })} /></label><button className="primary-button" disabled={busy}>{busy ? 'Registering...' : 'Register Warranty'}</button></div>}</form>}</div></div>}

      {claimRecord && <div className="modal-backdrop warranty-modal-backdrop"><form className="modal-card warranty-claim-modal" onSubmit={createClaim}><div className="section-title-row"><div><h3>New Warranty Claim</h3><p>{claimRecord.warranty_no} · {claimRecord.product_code} · {claimRecord.serial_number || 'No serial'}</p></div><button type="button" className="secondary-button" onClick={() => setClaimRecord(null)}>Close</button></div><div className="warranty-validity"><span>Original invoice {claimRecord.document_no}</span><strong>Warranty valid until {fmtDate(claimRecord.warranty_end)}</strong></div><label>Reported issue<textarea value={claimForm.issue} onChange={(event) => setClaimForm({ ...claimForm, issue: event.target.value })} required autoFocus /></label><label>Condition received<input value={claimForm.receivedCondition} onChange={(event) => setClaimForm({ ...claimForm, receivedCondition: event.target.value })} placeholder="Example: no power, scratches on case" /></label><label>Internal notes<textarea value={claimForm.notes} onChange={(event) => setClaimForm({ ...claimForm, notes: event.target.value })} /></label><div className="modal-actions"><button type="button" className="secondary-button" onClick={() => setClaimRecord(null)}>Cancel</button><button className="primary-button" disabled={busy}>{busy ? 'Saving...' : 'Create Claim'}</button></div></form></div>}
    </section>
  );
}

function reportPeriodRange(preset, customFrom, customTo) {
  const now = businessCalendarDate();
  if (preset === 'last_month') {
    return {
      from: localDateInput(new Date(now.getFullYear(), now.getMonth() - 1, 1)),
      to: localDateInput(new Date(now.getFullYear(), now.getMonth(), 0))
    };
  }
  if (preset === 'custom') {
    const first = customFrom || todayInputDate();
    const second = customTo || first;
    return first <= second ? { from: first, to: second } : { from: second, to: first };
  }
  return {
    from: localDateInput(new Date(now.getFullYear(), now.getMonth(), 1)),
    to: localDateInput(new Date(now.getFullYear(), now.getMonth() + 1, 0))
  };
}

function reportQueryBounds(period) {
  const start = businessDayStart(period.from);
  const endExclusive = nextBusinessDayStart(period.to);
  return { start: start.toISOString(), endExclusive: endExclusive.toISOString() };
}

const REPORT_LIBRARY = [
  { title: 'Sales', reports: [
    { id: 'profit_margin', label: 'Profit & Margin' },
    { id: 'payment_types', label: 'Payment Types' },
    { id: 'payment_types_customers', label: 'Payment Types by Customers' },
    { id: 'customer_balance_payments', label: 'Customer Balance Payments' },
    { id: 'sales_customers', label: 'Sales by Customers' },
    { id: 'invoice_list', label: 'Invoice List' },
    { id: 'unpaid_sales', label: 'Unpaid Sales' }
  ] },
  { title: 'Purchase', reports: [
    { id: 'purchase_payment_types', label: 'Purchase Payment Types' },
    { id: 'purchase_payment_types_suppliers', label: 'Purchase Payment Types by Suppliers' },
    { id: 'purchase_balance_payments', label: 'Purchase Balance Payments' },
    { id: 'supplier_cash_payments', label: 'Supplier Money Paid by Type' },
    { id: 'purchased_products', label: 'Purchased Products' },
    { id: 'purchase_invoices', label: 'Purchase Invoice List' },
    { id: 'unpaid_purchases', label: 'Unpaid Purchases' }
  ] },
  { title: 'Operations', reports: [
    { id: 'cod_orders', label: 'Delivery Orders' },
    { id: 'jobs_repairs', label: 'Jobs & Repairs' },
    { id: 'inventory_documents', label: 'Inventory Documents' }
  ] },
  { title: 'Inventory', reports: [
    { id: 'stock_movement', label: 'Stock Movement' }
  ] },
  { title: 'Finance', reports: [
    { id: 'transaction_history', label: 'Transaction History' }
  ] }
];

const CUSTOMER_REPORT_FILTERS = new Set(['profit_margin', 'payment_types_customers', 'sales_customers', 'invoice_list', 'unpaid_sales', 'transaction_history']);
const SUPPLIER_REPORT_FILTERS = new Set(['purchase_payment_types', 'purchase_payment_types_suppliers', 'supplier_cash_payments', 'purchased_products', 'purchase_invoices', 'unpaid_purchases']);
const BALANCE_REPORT_FILTERS = new Set(['customer_balance_payments', 'purchase_balance_payments']);
const PAYMENT_REPORT_FILTERS = new Set(['payment_types', 'payment_types_customers', 'customer_balance_payments', 'purchase_payment_types', 'purchase_payment_types_suppliers', 'purchase_balance_payments', 'supplier_cash_payments', 'transaction_history']);

function reportGroup(rows, keyForRow, seedForRow, addRow) {
  return Array.from(rows.reduce((map, row) => {
    const key = keyForRow(row);
    const current = map.get(key) || seedForRow(row, key);
    addRow(current, row);
    map.set(key, current);
    return map;
  }, new Map()).values());
}

function reportAmount(value) {
  return Number(value || 0).toLocaleString('en-LK', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function ReportResultTable({ columns, rows, footer = null, emptyText = 'No records found for this report.' }) {
  return (
    <div className="table-wrap report-result-table">
      <table>
        <thead><tr>{columns.map((column) => <th key={column.key}>{column.label}</th>)}</tr></thead>
        <tbody>
          {rows.map((row, index) => <tr key={row.id || row.key || index}>{columns.map((column) => <td key={column.key} className={typeof column.className === 'function' ? column.className(row) : column.className || ''}>{column.render ? column.render(row) : row[column.key]}</td>)}</tr>)}
          {!rows.length && <EmptyRow colSpan={columns.length} text={emptyText} />}
        </tbody>
        {footer && rows.length > 0 && <tfoot><tr>{columns.map((column) => <td key={column.key}>{footer[column.key] ?? ''}</td>)}</tr></tfoot>}
      </table>
    </div>
  );
}

function ReportsPage() {
  const [activeReport, setActiveReport] = useState('');
  const [reportVisible, setReportVisible] = useState(false);
  const [reportSearch, setReportSearch] = useState('');
  const [periodPreset, setPeriodPreset] = useState('this_month');
  const [customFrom, setCustomFrom] = useState(todayInputDate());
  const [customTo, setCustomTo] = useState(todayInputDate());
  const [customerId, setCustomerId] = useState('');
  const [supplierId, setSupplierId] = useState('');
  const [paymentMethodId, setPaymentMethodId] = useState('');
  const [documents, setDocuments] = useState([]);
  const [items, setItems] = useState([]);
  const [cashflows, setCashflows] = useState([]);
  const [documentFlows, setDocumentFlows] = useState([]);
  const [stockMovements, setStockMovements] = useState([]);
  const [customers, setCustomers] = useState([]);
  const [suppliers, setSuppliers] = useState([]);
  const [paymentMethods, setPaymentMethods] = useState([]);
  const [companySettings, setCompanySettings] = useState(DEFAULT_COMPANY_SETTINGS);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const period = useMemo(() => reportPeriodRange(periodPreset, customFrom, customTo), [periodPreset, customFrom, customTo]);
  const periodBounds = useMemo(() => reportQueryBounds(period), [period.from, period.to]);

  useEffect(() => { loadReportLookups(); }, []);
  useEffect(() => {
    const timeout = setTimeout(() => loadPeriodReports(), 160);
    return () => clearTimeout(timeout);
  }, [period.from, period.to]);
  useRealtimeRefresh(['documents', 'document_items', 'cashflow_entries', 'payment_methods', 'stock_movements'], loadPeriodReports, 420);
  useRealtimeRefresh(['customers', 'suppliers', 'payment_methods', 'company_settings'], loadReportLookups, 420);

  async function loadReportLookups() {
    const [customerRes, supplierRes, paymentRes, companyRes] = await Promise.all([
      supabase.from('customers').select('id, name, phone, address, due_balance, store_credit_balance').order('name').limit(2000),
      supabase.from('suppliers').select('id, name, phone, address, payable_balance').order('name').limit(2000),
      supabase.from('payment_methods').select('*').order('name'),
      fetchCompanySettings().then((data) => ({ data, error: null })).catch((companyError) => ({ data: null, error: companyError }))
    ]);
    const lookupError = customerRes.error || supplierRes.error || paymentRes.error || companyRes.error;
    if (lookupError) setError(lookupError.message);
    if (!customerRes.error) setCustomers(customerRes.data || []);
    if (!supplierRes.error) setSuppliers(supplierRes.data || []);
    if (!paymentRes.error) setPaymentMethods(sortPaymentMethods(paymentRes.data || []));
    if (!companyRes.error && companyRes.data) setCompanySettings(companyRes.data);
  }

  async function loadPeriodReports() {
    setLoading(true);
    setError('');
    const [documentRes, cashflowRes, movementRes] = await Promise.all([
      supabase.from('documents')
        .select('id, document_no, document_type, status, customer_id, supplier_id, total_amount, paid_amount, balance_amount, document_date, created_at, notes, external_document_no, linked_document_id, job_no, job_status, recipient_name, delivery_phone, delivery_service, tracking_number, delivery_payment_mode, cod_collect_amount')
        .gte('document_date', periodBounds.start)
        .lt('document_date', periodBounds.endExclusive)
        .order('document_date', { ascending: false })
        .limit(2000),
      loadCashflowPeriod(supabase, periodBounds.start, periodBounds.endExclusive),
      supabase.from('stock_movements')
        .select('id, product_id, document_id, movement_type, qty, unit_cost, notes, created_at, products(item_code, name), documents(document_no, document_type)')
        .gte('created_at', periodBounds.start)
        .lt('created_at', periodBounds.endExclusive)
        .order('created_at', { ascending: false })
        .limit(4000)
    ]);
    const loadError = documentRes.error || cashflowRes.error || movementRes.error;
    if (loadError) { setError(loadError.message); setLoading(false); return; }
    const rows = documentRes.data || [];
    let itemRows = [];
    let linkedFlows = [];
    if (rows.length) {
      const documentIds = rows.map((row) => row.id);
      const batches = [];
      for (let index = 0; index < documentIds.length; index += 200) batches.push(documentIds.slice(index, index + 200));
      const financialIds = rows.filter((row) => ['invoice', 'refund', 'purchase', 'purchase_return', 'customer_payment', 'supplier_payment'].includes(row.document_type)).map((row) => row.id);
      const flowBatches = [];
      for (let index = 0; index < financialIds.length; index += 200) flowBatches.push(financialIds.slice(index, index + 200));
      const [itemResults, flowResults] = await Promise.all([
        Promise.all(batches.map((batch) => supabase.from('document_items').select('id, document_id, product_id, item_code, description, qty, unit_price, unit_cost, discount_type, discount_value, line_total').in('document_id', batch).limit(8000))),
        Promise.all(flowBatches.map((batch) => supabase.from('cashflow_entries').select('id, document_id, entry_type, account_name, payment_method_id, amount, payment_methods(name)').in('document_id', batch).limit(8000)))
      ]);
      const itemError = itemResults.find((result) => result.error)?.error;
      const flowError = flowResults.find((result) => result.error)?.error;
      if (itemError || flowError) setError((itemError || flowError).message);
      if (!itemError) itemRows = itemResults.flatMap((result) => result.data || []);
      if (!flowError) linkedFlows = flowResults.flatMap((result) => result.data || []);
    }
    setDocuments(rows);
    setItems(itemRows);
    setCashflows(cashflowRes.data || []);
    setDocumentFlows(linkedFlows);
    setStockMovements(movementRes.data || []);
    setLoading(false);
  }

  const customerMap = useMemo(() => new Map(customers.map((row) => [row.id, row])), [customers]);
  const supplierMap = useMemo(() => new Map(suppliers.map((row) => [row.id, row])), [suppliers]);
  const documentMap = useMemo(() => new Map(documents.map((row) => [row.id, row])), [documents]);
  const salesPaymentReport = activeReport === 'payment_types' || activeReport === 'payment_types_customers';
  const isStoreCreditMethod = (method) => method?.name?.trim().toLowerCase() === 'store credit';
  const reportPaymentMethods = salesPaymentReport && !paymentMethods.some(isStoreCreditMethod)
    ? [...paymentMethods, { id: BALANCE_APPLIED_KEY, name: 'Store Credit' }]
    : paymentMethods;
  const selectedReportPaymentMethod = reportPaymentMethods.find((method) => method.id === paymentMethodId);
  const showCustomerCreditUsed = !paymentMethodId || (salesPaymentReport && isStoreCreditMethod(selectedReportPaymentMethod));
  const salesDocuments = documents.filter((row) => ['invoice', 'refund'].includes(row.document_type)
    && !['cancelled', 'void', 'voided'].includes(String(row.status || '').toLowerCase())
    && (!customerId || row.customer_id === customerId));
  const salesDocumentIds = new Set(salesDocuments.map((row) => row.id));
  const salesItems = items.filter((row) => salesDocumentIds.has(row.document_id));
  const purchaseDocuments = documents.filter((row) => ['purchase', 'purchase_return'].includes(row.document_type)
    && !['cancelled', 'void', 'voided'].includes(String(row.status || '').toLowerCase())
    && (!supplierId || row.supplier_id === supplierId));
  const purchaseDocumentIds = new Set(purchaseDocuments.map((row) => row.id));
  const purchaseItems = items.filter((row) => purchaseDocumentIds.has(row.document_id));
  const { salesRevenue, salesCost, salesProfit, returnedSales, returnedProfitImpact, productPerformance } = buildProfitMarginSummary(salesItems);
  const purchasedProducts = reportGroup(purchaseItems, (row) => row.product_id || `${row.item_code}|${row.description}`, (row, key) => ({ id: key, item_code: row.item_code || '-', description: row.description || '-', qty: 0, value: 0 }), (current, row) => { current.qty += numberValue(row.qty); current.value += numberValue(row.line_total) || numberValue(row.qty) * numberValue(row.unit_cost); }).sort((a, b) => b.value - a.value);
  const salesPaymentFlows = documentFlows.filter((flow) => salesDocumentIds.has(flow.document_id));
  const invoicePaymentFlows = paymentMethodId ? salesPaymentFlows.filter((flow) => flow.payment_method_id === paymentMethodId) : salesPaymentFlows;
  const paymentTypeRows = reportGroup(invoicePaymentFlows, (row) => row.payment_method_id || row.account_name || 'unknown', (row, key) => ({ id: key, method: row.payment_methods?.name || row.account_name || 'Unknown', transactions: 0, collected: 0, refunded: 0, credit: 0 }), (current, row) => { current.transactions += 1; if (row.entry_type === 'cash_in') current.collected += numberValue(row.amount); else if (row.entry_type === 'cash_out') current.refunded += numberValue(row.amount); else current.credit += signedPaymentAmount(row, 'sales', documentMap.get(row.document_id)?.total_amount); }).sort((a, b) => b.collected - a.collected);
  const purchasePaymentFlows = documentFlows.filter((flow) => {
    const doc = documentMap.get(flow.document_id);
    if (!purchaseDocumentIds.has(flow.document_id)) return false;
    if (supplierId && doc.supplier_id !== supplierId) return false;
    if (paymentMethodId && flow.payment_method_id !== paymentMethodId) return false;
    return true;
  });
  const purchasePaymentTypeRows = reportGroup(purchasePaymentFlows, (row) => row.payment_method_id || row.account_name || 'unknown', (row, key) => ({ id: key, method: row.payment_methods?.name || row.account_name || 'Unknown', transactions: 0, paid: 0, refunded: 0, credit: 0 }), (current, row) => { current.transactions += 1; if (row.entry_type === 'cash_out') current.paid += numberValue(row.amount); else if (row.entry_type === 'cash_in') current.refunded += numberValue(row.amount); else current.credit += signedPaymentAmount(row, 'purchase', documentMap.get(row.document_id)?.total_amount); }).sort((a, b) => b.paid - a.paid);
  const supplierMoneyFlows = cashflows.filter((flow) => {
    const doc = flow.documents || documentMap.get(flow.document_id);
    if (!['purchase', 'purchase_return', 'stock_in_transit', 'supplier_payment'].includes(doc?.document_type)) return false;
    if (!['cash_in', 'cash_out'].includes(flow.entry_type)) return false;
    if (supplierId && doc.supplier_id !== supplierId) return false;
    if (paymentMethodId && flow.payment_method_id !== paymentMethodId) return false;
    return true;
  });
  const supplierMoneyRows = reportGroup(supplierMoneyFlows, (row) => row.payment_method_id || row.account_name || 'unknown', (row, key) => ({ id: key, method: row.payment_methods?.name || row.account_name || 'Unknown', entries: 0, paid: 0, refunded: 0 }), (current, row) => { current.entries += 1; if (row.entry_type === 'cash_out') current.paid += numberValue(row.amount); else current.refunded += numberValue(row.amount); }).sort((a, b) => b.paid - a.paid);
  const paymentNamesByDocument = documentFlows.reduce((map, row) => {
    const name = row.payment_methods?.name || row.account_name || 'Unknown';
    const names = map.get(row.document_id) || new Set();
    names.add(name);
    map.set(row.document_id, names);
    return map;
  }, new Map());
  const { methods: paymentPivotMethods, rows: paymentCustomerRows, balanceAppliedTotals: customerCreditUsed } = buildPaymentAllocationRows({
    documents: salesDocuments, flows: salesPaymentFlows, partyKey: (doc) => doc.customer_id || 'walk-in',
    partyName: (doc) => customerMap.get(doc.customer_id)?.name || 'Walk-in customer',
    paymentMethodId, includeBalanceApplied: showCustomerCreditUsed
  });
  const { methods: purchasePivotMethods, rows: purchaseSupplierRows } = buildPaymentAllocationRows({
    documents: purchaseDocuments, flows: purchasePaymentFlows, documentType: 'purchase',
    partyKey: (doc) => doc.supplier_id || doc.customer_id || 'unknown-supplier',
    partyName: (doc) => supplierMap.get(doc.supplier_id)?.name || customerMap.get(doc.customer_id)?.name || 'Unknown supplier',
    paymentMethodId
  });
  const salesCustomerRows = reportGroup(salesDocuments, (row) => row.customer_id || 'walk-in', (row, key) => ({ id: key, customer: customerMap.get(row.customer_id)?.name || 'Walk-in', invoices: 0, total: 0, paid: 0, balance: 0 }), (current, row) => { current.invoices += 1; current.total += numberValue(row.total_amount); current.paid += numberValue(row.paid_amount); current.balance += numberValue(row.balance_amount); }).sort((a, b) => b.total - a.total);
  const settlementPartyName = (document) => customerMap.get(document.customer_id)?.name || supplierMap.get(document.supplier_id)?.name || 'Unknown profile';
  const customerBalancePaymentRows = buildBalancePaymentRows({ documents, flows: documentFlows, side: 'sales', partyName: settlementPartyName, partyId: customerId, paymentMethodId });
  const purchaseBalancePaymentRows = buildBalancePaymentRows({ documents, flows: documentFlows, side: 'purchase', partyName: settlementPartyName, partyId: customerId, paymentMethodId });
  const filteredCashflows = cashflows.filter((flow) => (flow.entry_type === 'non_cash' || flow.payment_methods?.affects_cashflow !== false)
    && (!customerId || flow.documents?.customer_id === customerId) && (!paymentMethodId || flow.payment_method_id === paymentMethodId));

  function supplierName(row) { return supplierMap.get(row.supplier_id)?.name || customerMap.get(row.customer_id)?.name || '-'; }

  function buildReport() {
    const commonInvoiceColumns = [
      { key: 'report_index', label: '#' },
      { key: 'date', label: 'Date', render: (row) => fmtDate(row.document_date) },
      { key: 'document_no', label: 'Document number' },
      { key: 'customer', label: 'Customer', render: (row) => customerMap.get(row.customer_id)?.name || 'Walk-in' },
      { key: 'payment_method', label: 'Payment method', render: (row) => Array.from(paymentNamesByDocument.get(row.id) || []).join(', ') || '-' },
      { key: 'total', label: 'Total', render: (row) => reportAmount(row.total_amount), className: 'report-number' }
    ];
    if (activeReport === 'profit_margin') return {
      title: 'Profit & Margin', printTitle: 'PROFIT', description: 'Net sales and saved sale-line costs for the selected dates. Later product cost changes do not recalculate older sales. Returns affect the period in which they are recorded.', totals: [['Net Sales', money(salesRevenue)], ['Returned Sales', money(returnedSales)], ['Return Profit Impact', signedMoney(-returnedProfitImpact)], ['Gross Profit', money(salesProfit)]],
      columns: [
        { key: 'item_code', label: 'Code' },
        { key: 'description', label: 'Product' },
        { key: 'qty', label: 'Quantity', render: (row) => reportAmount(row.qty), className: 'report-number' },
        { key: 'cost', label: 'Cost at sale', render: (row) => reportAmount(row.cost), className: 'report-number' },
        { key: 'sales', label: 'Total', render: (row) => reportAmount(row.sales), className: 'report-number' },
        { key: 'profit', label: 'Profit', render: (row) => reportAmount(row.sales - row.cost), className: 'report-number' },
        { key: 'margin', label: 'Margin', render: (row) => row.sales ? formatPercent(((row.sales - row.cost) / row.sales) * 100) : '0.00%', className: 'report-number' }
      ],
      footer: { description: 'Total', cost: reportAmount(salesCost), sales: reportAmount(salesRevenue), profit: reportAmount(salesProfit), margin: salesRevenue ? formatPercent((salesProfit / salesRevenue) * 100) : '0.00%' },
      rows: productPerformance
    };
    if (activeReport === 'payment_types') {
      const rows = [...paymentTypeRows];
      if (customerCreditUsed.entries) {
        rows.push({
          id: BALANCE_APPLIED_KEY, method: 'Customer credit used', transactions: customerCreditUsed.entries,
          collected: 0, refunded: 0, credit: 0, creditUsed: customerCreditUsed.amount
        });
      }
      return {
        title: 'Payment Types',
        description: 'Payments attached to sales dated in the period. Customer credit used settles a sale using an existing balance and is shown separately from collections.',
        totals: [
          ['Collected', money(paymentTypeRows.reduce((sum, row) => sum + row.collected, 0))],
          ['Refunded', money(paymentTypeRows.reduce((sum, row) => sum + row.refunded, 0))],
          ['Recorded Credit', money(paymentTypeRows.reduce((sum, row) => sum + row.credit, 0))],
          ...(showCustomerCreditUsed ? [['Customer credit used', money(customerCreditUsed.amount)]] : [])
        ],
        columns: [
          { key: 'method', label: 'Payment Type' },
          { key: 'transactions', label: 'Entries' },
          { key: 'collected', label: 'Collected', render: (row) => money(row.collected), className: 'report-number' },
          { key: 'refunded', label: 'Refunded', render: (row) => money(row.refunded), className: 'report-number' },
          { key: 'credit', label: 'Recorded Credit', render: (row) => money(row.credit), className: 'report-number' },
          ...(showCustomerCreditUsed ? [{
            key: 'creditUsed', label: 'Credit Used', render: (row) => row.id === BALANCE_APPLIED_KEY ? money(row.creditUsed) : '', className: 'report-number'
          }] : []),
          { key: 'net', label: 'Net Collected', render: (row) => money(row.collected - row.refunded), className: 'report-number' }
        ],
        rows
      };
    }
    if (activeReport === 'customer_balance_payments') return {
      title: 'Customer Balance Payments',
      description: 'Payments received against customer balances during the selected period. Uses the payment-document date; original invoice payments and refunds are excluded.',
      totals: [['Payments', customerBalancePaymentRows.length], ['Received', money(customerBalancePaymentRows.reduce((sum, row) => sum + row.amount, 0))]],
      columns: [{ key: 'date', label: 'Date', render: (row) => fmtDate(row.document_date) }, { key: 'document_no', label: 'Payment Document' }, { key: 'party', label: 'Customer' }, { key: 'method', label: 'Payment Type' }, { key: 'amount', label: 'Received', render: (row) => money(row.amount), className: 'report-number' }],
      footer: { method: 'Total Received', amount: money(customerBalancePaymentRows.reduce((sum, row) => sum + row.amount, 0)) },
      rows: customerBalancePaymentRows
    };
    if (activeReport === 'payment_types_customers') {
      const columns = [
        { key: 'party', label: 'Customer' },
        ...paymentPivotMethods.map((method) => ({
          key: `method_${method.key}`,
          label: method.name,
          render: (row) => numberValue(row.amounts[method.key]) ? reportAmount(row.amounts[method.key]) : '',
          className: 'report-number'
        })),
        ...(showCustomerCreditUsed ? [
          { key: BALANCE_APPLIED_KEY, label: 'Customer credit used', render: (row) => numberValue(row.amounts[BALANCE_APPLIED_KEY]) ? reportAmount(row.amounts[BALANCE_APPLIED_KEY]) : '', className: 'report-number' }
        ] : []),
        ...(!paymentMethodId ? [
          { key: UNPAID_BALANCE_KEY, label: 'Unpaid / balance', render: (row) => numberValue(row.amounts[UNPAID_BALANCE_KEY]) ? reportAmount(row.amounts[UNPAID_BALANCE_KEY]) : '', className: 'report-number' }
        ] : []),
        { key: 'total', label: 'Total', render: (row) => reportAmount(row.total), className: 'report-number' }
      ];
      const footer = { party: 'Total', total: reportAmount(paymentCustomerRows.reduce((sum, row) => sum + row.total, 0)) };
      paymentPivotMethods.forEach((method) => { footer[`method_${method.key}`] = reportAmount(paymentCustomerRows.reduce((sum, row) => sum + numberValue(row.amounts[method.key]), 0)); });
      if (showCustomerCreditUsed) footer[BALANCE_APPLIED_KEY] = reportAmount(customerCreditUsed.amount);
      if (!paymentMethodId) {
        footer[UNPAID_BALANCE_KEY] = reportAmount(paymentCustomerRows.reduce((sum, row) => sum + numberValue(row.amounts[UNPAID_BALANCE_KEY]), 0));
      }
      const allocatedTotal = paymentCustomerRows.reduce((sum, row) => sum + row.total, 0);
      return { title: 'Payment Types by Customers', printTitle: 'PAYMENT TYPES BY CUSTOMERS', description: 'Sale-date allocation. Customer credit used settles an earlier balance without new cash; unpaid/balance is not cash. Later customer payments are separate transactions.', totals: paymentMethodId ? [] : [['Net Sales', money(salesRevenue)], ['Allocated', money(allocatedTotal)], ['Difference', signedMoney(roundMoney(salesRevenue - allocatedTotal))]], columns, footer, rows: paymentCustomerRows };
    }
    if (activeReport === 'purchase_payment_types') return { title: 'Purchase Payment Types', description: 'Payment entries attached to purchase documents dated in this period. Later supplier payments are separate transactions.', totals: [['Paid', money(purchasePaymentTypeRows.reduce((sum, row) => sum + row.paid, 0))], ['Refunded', money(purchasePaymentTypeRows.reduce((sum, row) => sum + row.refunded, 0))], ['Credit', money(purchasePaymentTypeRows.reduce((sum, row) => sum + row.credit, 0))]], columns: [{ key: 'method', label: 'Payment Type' }, { key: 'transactions', label: 'Entries' }, { key: 'paid', label: 'Paid', render: (row) => money(row.paid), className: 'report-number' }, { key: 'refunded', label: 'Refunded', render: (row) => money(row.refunded), className: 'report-number' }, { key: 'credit', label: 'Credit / unpaid', render: (row) => money(row.credit), className: 'report-number' }, { key: 'net', label: 'Net Paid', render: (row) => money(row.paid - row.refunded), className: 'report-number' }], rows: purchasePaymentTypeRows };
    if (activeReport === 'purchase_balance_payments') {
      const supplierPaid = purchaseBalancePaymentRows.filter((row) => row.kind === 'Supplier balance paid').reduce((sum, row) => sum + row.amount, 0);
      const customerCreditPaid = purchaseBalancePaymentRows.filter((row) => row.kind === 'Customer credit paid').reduce((sum, row) => sum + row.amount, 0);
      return {
        title: 'Purchase Balance Payments',
        description: 'Later payouts against supplier balances, plus customer-credit payouts (including shared customer/supplier profiles). Customer-credit payouts may be refunds rather than purchase settlements, so they are shown separately. Direct purchase payments are excluded.',
        totals: [['Supplier Balances Paid', money(supplierPaid)], ['Customer Credit Paid', money(customerCreditPaid)], ['Total Paid', money(supplierPaid + customerCreditPaid)]],
        columns: [{ key: 'date', label: 'Date', render: (row) => fmtDate(row.document_date) }, { key: 'document_no', label: 'Payment Document' }, { key: 'party', label: 'Customer / Supplier' }, { key: 'kind', label: 'Payment For' }, { key: 'method', label: 'Payment Type' }, { key: 'amount', label: 'Paid', render: (row) => money(row.amount), className: 'report-number' }],
        footer: { method: 'Total Paid', amount: money(supplierPaid + customerCreditPaid) },
        rows: purchaseBalancePaymentRows
      };
    }
    if (activeReport === 'supplier_cash_payments') return { title: 'Supplier Money Paid by Type', description: 'Actual payment-account money moved during this period for purchases, stock in transit, and later supplier settlements. Credit entries are excluded.', totals: [['Money Paid', money(supplierMoneyRows.reduce((sum, row) => sum + row.paid, 0))], ['Refunds Received', money(supplierMoneyRows.reduce((sum, row) => sum + row.refunded, 0))], ['Net Paid', money(supplierMoneyRows.reduce((sum, row) => sum + row.paid - row.refunded, 0))]], columns: [{ key: 'method', label: 'Payment Type' }, { key: 'entries', label: 'Entries' }, { key: 'paid', label: 'Paid', render: (row) => money(row.paid), className: 'report-number' }, { key: 'refunded', label: 'Refunds', render: (row) => money(row.refunded), className: 'report-number' }, { key: 'net', label: 'Net Paid', render: (row) => money(row.paid - row.refunded), className: 'report-number' }], rows: supplierMoneyRows };
    if (activeReport === 'purchase_payment_types_suppliers') {
      const columns = [
        { key: 'party', label: 'Supplier' },
        ...purchasePivotMethods.map((method) => ({ key: `method_${method.key}`, label: method.name, render: (row) => numberValue(row.amounts[method.key]) ? reportAmount(row.amounts[method.key]) : '', className: 'report-number' })),
        ...(!paymentMethodId ? [
          { key: BALANCE_APPLIED_KEY, label: 'Prior balance used', render: (row) => numberValue(row.amounts[BALANCE_APPLIED_KEY]) ? reportAmount(row.amounts[BALANCE_APPLIED_KEY]) : '', className: 'report-number' },
          { key: UNPAID_BALANCE_KEY, label: 'Unpaid / balance', render: (row) => numberValue(row.amounts[UNPAID_BALANCE_KEY]) ? reportAmount(row.amounts[UNPAID_BALANCE_KEY]) : '', className: 'report-number' }
        ] : []),
        { key: 'total', label: 'Total', render: (row) => reportAmount(row.total), className: 'report-number' }
      ];
      const footer = { party: 'Total', total: reportAmount(purchaseSupplierRows.reduce((sum, row) => sum + row.total, 0)) };
      purchasePivotMethods.forEach((method) => { footer[`method_${method.key}`] = reportAmount(purchaseSupplierRows.reduce((sum, row) => sum + numberValue(row.amounts[method.key]), 0)); });
      if (!paymentMethodId) {
        footer[BALANCE_APPLIED_KEY] = reportAmount(purchaseSupplierRows.reduce((sum, row) => sum + numberValue(row.amounts[BALANCE_APPLIED_KEY]), 0));
        footer[UNPAID_BALANCE_KEY] = reportAmount(purchaseSupplierRows.reduce((sum, row) => sum + numberValue(row.amounts[UNPAID_BALANCE_KEY]), 0));
      }
      const purchaseTotal = purchaseDocuments.reduce((sum, doc) => sum + numberValue(doc.total_amount), 0);
      const allocatedTotal = purchaseSupplierRows.reduce((sum, row) => sum + row.total, 0);
      return { title: 'Purchase Payment Types by Suppliers', printTitle: 'PURCHASE PAYMENTS BY SUPPLIERS', description: 'Purchase-date payment allocation by supplier. Credit/unpaid is a payable, not cash or additional inventory.', totals: paymentMethodId ? [] : [['Net Purchases', money(purchaseTotal)], ['Allocated', money(allocatedTotal)], ['Difference', signedMoney(roundMoney(purchaseTotal - allocatedTotal))]], columns, footer, rows: purchaseSupplierRows };
    }
    if (activeReport === 'sales_customers') return { title: 'Sales by Customers', description: 'Invoice totals and balances grouped by customer.', totals: [['Sales', money(salesCustomerRows.reduce((sum, row) => sum + row.total, 0))], ['Outstanding', money(salesCustomerRows.reduce((sum, row) => sum + row.balance, 0))]], columns: [{ key: 'customer', label: 'Customer' }, { key: 'invoices', label: 'Invoices' }, { key: 'total', label: 'Sales', render: (row) => money(row.total) }, { key: 'paid', label: 'Paid', render: (row) => money(row.paid) }, { key: 'balance', label: 'Outstanding', render: (row) => money(row.balance) }], rows: salesCustomerRows };
    if (activeReport === 'invoice_list') {
      const rows = salesDocuments.map((row, index) => ({ ...row, report_index: index + 1 }));
      return { title: 'Invoice List', printTitle: 'INVOICE LIST', description: 'All sales and return documents recorded in the selected period.', totals: [], columns: commonInvoiceColumns, footer: { payment_method: 'Net Total', total: reportAmount(rows.reduce((sum, row) => sum + numberValue(row.total_amount), 0)) }, rows };
    }
    if (activeReport === 'unpaid_sales') { const rows = salesDocuments.filter((row) => numberValue(row.balance_amount) > 0).map((row, index) => ({ ...row, report_index: index + 1 })); return { title: 'Unpaid Sales', description: 'Sales invoices with an amount still due.', totals: [['Invoices', rows.length], ['Outstanding', money(rows.reduce((sum, row) => sum + numberValue(row.balance_amount), 0))]], columns: commonInvoiceColumns, rows }; }
    if (activeReport === 'purchased_products') {
      const totalValue = purchasedProducts.reduce((sum, row) => sum + row.value, 0);
      return {
        title: 'Purchased Products', printTitle: 'PURCHASE BY PRODUCT', description: 'Products received through purchase documents.', totals: [],
        columns: [
          { key: 'item_code', label: 'Code' },
          { key: 'description', label: 'Product' },
          { key: 'qty', label: 'Quantity', render: (row) => reportAmount(row.qty), className: 'report-number' },
          { key: 'uom', label: 'UOM', render: () => '' },
          { key: 'before_tax', label: 'Total before tax', render: (row) => reportAmount(row.value), className: 'report-number' },
          { key: 'value', label: 'Total', render: (row) => reportAmount(row.value), className: 'report-number' }
        ],
        footer: { uom: 'Total', before_tax: reportAmount(totalValue), value: reportAmount(totalValue) },
        rows: purchasedProducts
      };
    }
    if (activeReport === 'purchase_invoices' || activeReport === 'unpaid_purchases') { const rows = activeReport === 'unpaid_purchases' ? purchaseDocuments.filter((row) => numberValue(row.balance_amount) > 0) : purchaseDocuments; return { title: activeReport === 'unpaid_purchases' ? 'Unpaid Purchases' : 'Purchase Invoice List', description: activeReport === 'unpaid_purchases' ? 'Purchase documents that still have a supplier balance.' : 'All purchase documents in the selected period.', totals: [['Documents', rows.length], ['Total', money(rows.reduce((sum, row) => sum + numberValue(row.total_amount), 0))], ['Outstanding', money(rows.reduce((sum, row) => sum + numberValue(row.balance_amount), 0))]], columns: [{ key: 'date', label: 'Date', render: (row) => fmtDate(row.document_date) }, { key: 'document_no', label: 'Document' }, { key: 'external_document_no', label: 'Supplier Invoice' }, { key: 'supplier', label: 'Supplier', render: supplierName }, { key: 'total', label: 'Total', render: (row) => money(row.total_amount) }, { key: 'paid', label: 'Paid', render: (row) => money(row.paid_amount) }, { key: 'balance', label: 'Balance', render: (row) => money(row.balance_amount) }, { key: 'status', label: 'Status' }], rows }; }
    if (activeReport === 'cod_orders') { const rows = documents.filter((row) => row.document_type === 'cod_order'); return { title: 'Delivery Orders', description: 'COD and prepaid deliveries created, dispatched, returned, delivered, or settled in the period.', totals: [['Orders', rows.length], ['Order Value', money(rows.reduce((sum, row) => sum + numberValue(row.total_amount), 0))], ['COD to Collect', money(rows.filter((row) => row.delivery_payment_mode !== 'prepaid' && !['converted', 'returned', 'cancelled'].includes(row.status)).reduce((sum, row) => sum + numberValue(row.cod_collect_amount || row.total_amount), 0))]], columns: [{ key: 'date', label: 'Date', render: (row) => fmtDate(row.document_date) }, { key: 'document_no', label: 'Delivery Order' }, { key: 'recipient_name', label: 'Customer' }, { key: 'delivery_phone', label: 'Phone' }, { key: 'delivery_service', label: 'Courier' }, { key: 'tracking_number', label: 'Tracking' }, { key: 'status', label: 'Status' }, { key: 'amount', label: 'Order Value', render: (row) => money(row.total_amount) }], rows }; }
    if (activeReport === 'jobs_repairs') { const rows = documents.filter((row) => row.document_type === 'job'); return { title: 'Jobs & Repairs', description: 'Repair jobs received and their current status.', totals: [['Jobs', rows.length], ['Open', rows.filter((row) => !['completed', 'cancelled'].includes(row.job_status || row.status)).length], ['Completed', rows.filter((row) => (row.job_status || row.status) === 'completed').length]], columns: [{ key: 'date', label: 'Received', render: (row) => fmtDate(row.document_date) }, { key: 'job_no', label: 'Job Number', render: (row) => row.job_no || row.document_no }, { key: 'customer', label: 'Customer', render: (row) => customerMap.get(row.customer_id)?.name || '-' }, { key: 'status', label: 'Job Status', render: (row) => (row.job_status || row.status || '').replace('_', ' ') }, { key: 'notes', label: 'Notes' }], rows }; }
    if (activeReport === 'inventory_documents') { const rows = documents.filter((row) => ['stock_in_transit', 'stock_adjustment', 'stock_condition_transfer', 'consignment_intake', 'consignment_return', 'trade_in'].includes(row.document_type)); return { title: 'Inventory Documents', description: 'Transit, adjustment, stock-condition, consignment, and trade-in documents.', totals: [['Documents', rows.length], ['Value', money(rows.reduce((sum, row) => sum + numberValue(row.total_amount), 0))]], columns: [{ key: 'date', label: 'Date', render: (row) => fmtDate(row.document_date) }, { key: 'document_no', label: 'Document' }, { key: 'type', label: 'Type', render: (row) => documentTypeLabel(row.document_type) }, { key: 'party', label: 'Customer / Supplier', render: (row) => customerMap.get(row.customer_id)?.name || supplierMap.get(row.supplier_id)?.name || '-' }, { key: 'status', label: 'Status' }, { key: 'total', label: 'Value', render: (row) => money(row.total_amount) }], rows }; }
    if (activeReport === 'stock_movement') return { title: 'Stock Movement', description: 'Every stock quantity change recorded during the period.', totals: [['Movements', stockMovements.length], ['Quantity Movement', stockMovements.reduce((sum, row) => sum + numberValue(row.qty), 0)]], columns: [{ key: 'date', label: 'Date', render: (row) => new Date(row.created_at).toLocaleString('en-LK') }, { key: 'document', label: 'Document', render: (row) => row.documents?.document_no || '-' }, { key: 'type', label: 'Movement', render: (row) => String(row.movement_type || '').replaceAll('_', ' ') }, { key: 'code', label: 'Code', render: (row) => row.products?.item_code || '-' }, { key: 'product', label: 'Product', render: (row) => row.products?.name || '-' }, { key: 'qty', label: 'Qty' }, { key: 'unit_cost', label: 'Unit Cost', render: (row) => money(row.unit_cost) }, { key: 'value', label: 'Value', render: (row) => money(numberValue(row.qty) * numberValue(row.unit_cost)) }], rows: stockMovements };
    const { cashIn, cashOut, netCash } = summarizeCashflow(filteredCashflows);
    return { title: 'Transaction History', description: 'Cash, bank, card, credit and other payment movements. Transfers between enabled and excluded accounts count on the enabled side.', totals: [['Cash In', money(cashIn)], ['Cash Out', money(cashOut)], ['Net', signedMoney(netCash)], ['Entries', filteredCashflows.length]], columns: [{ key: 'date', label: 'Date', render: cashflowDateLabel }, { key: 'direction', label: 'Type', render: cashflowDirectionLabel }, { key: 'method', label: 'Payment Type', render: (row) => row.payment_methods?.name || row.account_name || '-' }, { key: 'document', label: 'Document', render: (row) => row.documents?.document_no || '-' }, { key: 'document_type', label: 'Document Type', render: (row) => documentTypeLabel(row.documents?.document_type) }, { key: 'description', label: 'Description' }, { key: 'amount', label: 'Amount', render: (row) => `${row.entry_type === 'cash_out' ? '-' : row.entry_type === 'cash_in' ? '+' : ''}${money(row.amount)}`, className: (row) => row.entry_type === 'cash_out' ? 'negative-balance' : row.entry_type === 'cash_in' ? 'positive-balance' : '' }], rows: filteredCashflows };
  }

  const selectedReport = activeReport ? buildReport() : null;
  const reportPartyLabel = SUPPLIER_REPORT_FILTERS.has(activeReport)
    ? (supplierId ? supplierMap.get(supplierId)?.name || 'Selected supplier' : 'All')
    : (customerId ? customerMap.get(customerId)?.name || 'Selected customer' : 'All');
  const reportPartyTitle = SUPPLIER_REPORT_FILTERS.has(activeReport) ? 'Supplier' : BALANCE_REPORT_FILTERS.has(activeReport) ? 'Customer / Supplier' : 'Customer';
  const cleanSearch = reportSearch.trim().toLowerCase();
  const visibleGroups = REPORT_LIBRARY.map((group) => ({ ...group, reports: group.reports.filter((report) => `${group.title} ${report.label}`.toLowerCase().includes(cleanSearch)) })).filter((group) => group.reports.length);

  function printSelectedReport() {
    if (!activeReport) return;
    if (!reportVisible) {
      setReportVisible(true);
      window.setTimeout(() => window.print(), 180);
      return;
    }
    window.print();
  }

  async function saveSelectedReportPdf() {
    if (!selectedReport || loading) return;
    try {
      setError('');
      const { createReportPdf } = await import('./lib/reportPdf');
      const valueForPdf = (column, row) => {
        const value = column.render ? column.render(row) : row[column.key];
        if (value === null || value === undefined) return '';
        if (typeof value === 'string' || typeof value === 'number') return String(value);
        return String(value?.props?.children ?? '');
      };
      const pdf = createReportPdf({
        title: selectedReport.printTitle || selectedReport.title,
        company: companySettings.shop_name || 'Computer Shop',
        period: `${fmtDate(period.from)} - ${fmtDate(period.to)}`,
        filters: [[reportPartyTitle, reportPartyLabel], ['Payment type', selectedReportPaymentMethod?.name || 'All']],
        totals: selectedReport.totals || [],
        columns: selectedReport.columns.map((column) => ({ label: column.label, numeric: column.className === 'report-number' })),
        rows: selectedReport.rows.map((row) => selectedReport.columns.map((column) => valueForPdf(column, row))),
        footer: selectedReport.footer ? selectedReport.columns.map((column) => selectedReport.footer[column.key] ?? '') : []
      });
      pdf.save(`${activeReport}-${period.from}-to-${period.to}.pdf`);
    } catch (pdfError) {
      setError(`Could not create report PDF: ${pdfError.message || String(pdfError)}`);
    }
  }

  return (
    <section className={`page-section reports-page ${reportVisible ? 'report-view-page' : 'report-library-page'}`}>
      <div className="report-page-layout">
        <div className="report-page-main">
          {!reportVisible ? <>
            <div className="report-library-heading"><h2>Select report to view or print</h2><label><span aria-hidden="true">⌕</span><input value={reportSearch} onChange={(event) => setReportSearch(event.target.value)} placeholder="Search reports" autoFocus /></label></div>
            <div className="report-library-list">
              {visibleGroups.map((group) => <div className="report-library-group" key={group.title}><div className="report-library-group-title"><h3>{group.title}</h3><span /></div>{group.reports.map((report) => <button type="button" className={`report-library-item ${activeReport === report.id ? 'selected' : ''}`} key={report.id} onClick={() => { if (activeReport !== report.id) { setCustomerId(''); setSupplierId(''); setPaymentMethodId(''); } setActiveReport(report.id); }}><span className="report-list-icon" aria-hidden="true" /><span>{report.label}</span></button>)}</div>)}
              {!visibleGroups.length && <div className="muted-box">No reports match “{reportSearch}”.</div>}
            </div>
          </> : <>
            <div className="report-view-toolbar">
              <button type="button" className="secondary-button" onClick={() => setReportVisible(false)}>← All Reports</button>
              <div><h2>{selectedReport.title}</h2><p>{selectedReport.description}</p></div>
              <button type="button" className="secondary-button" disabled={loading} onClick={() => { loadReportLookups(); loadPeriodReports(); }}>Refresh</button>
            </div>
            {error && <div className="error-box">{error}</div>}
            {loading && <div className="notice">Loading report...</div>}
            <article className="report-output">
              <div className="aronium-report-sheet">
                <header className="aronium-report-header">
                  <h1>{selectedReport.printTitle || selectedReport.title.toUpperCase()}</h1>
                  <div className="aronium-report-meta">
                    <dl>
                      <dt>Period</dt><dd>{fmtDate(period.from)} - {fmtDate(period.to)}</dd>
                      <dt>{reportPartyTitle}</dt><dd>{reportPartyLabel}</dd>
                      <dt>User</dt><dd>All</dd>
                      <dt>Product</dt><dd>All</dd>
                    </dl>
                    <dl>
                      <dt>Company</dt><dd>{companySettings.shop_name || 'Computer Shop'}</dd>
                      <dt>Address</dt><dd>{companySettings.address || '-'}</dd>
                    </dl>
                  </div>
                </header>
                {selectedReport.totals?.length > 0 && <div className="report-totals-row">{selectedReport.totals.map(([label, value]) => <div key={label}><span>{label}</span><strong>{value}</strong></div>)}</div>}
                <ReportResultTable columns={selectedReport.columns} rows={selectedReport.rows} footer={selectedReport.footer} />
                <footer className="aronium-report-footer"><span>{businessNow().toLocaleString('en-LK', { timeZone: BUSINESS_TIME_ZONE })}</span><span>Generated by Shop POS</span></footer>
              </div>
            </article>
          </>}
        </div>

        <aside className="panel-card report-filter-sidebar">
          <h2>Filter</h2>
          <div className="report-filter-selected"><span>Selected report</span><strong>{selectedReport?.title || 'Choose a report from the list'}</strong></div>
          <div className="report-filter-fields">
            <label>Period<select value={periodPreset} onChange={(event) => setPeriodPreset(event.target.value)}><option value="this_month">This Month</option><option value="last_month">Last Month</option><option value="custom">Custom Range</option></select></label>
            {periodPreset === 'custom' && <><label>From<input type="date" value={customFrom} onChange={(event) => setCustomFrom(event.target.value)} /></label><label>To<input type="date" value={customTo} onChange={(event) => setCustomTo(event.target.value)} /></label></>}
            {CUSTOMER_REPORT_FILTERS.has(activeReport) && <label>Customer<select value={customerId} onChange={(event) => setCustomerId(event.target.value)}><option value="">All customers</option>{customers.map((customer) => <option key={customer.id} value={customer.id}>{customer.name}{customer.phone ? ` · ${customer.phone}` : ''}</option>)}</select></label>}
            {BALANCE_REPORT_FILTERS.has(activeReport) && <label>Customer / Supplier<select value={customerId} onChange={(event) => setCustomerId(event.target.value)}><option value="">All profiles</option>{customers.map((customer) => <option key={customer.id} value={customer.id}>{customer.name}{customer.phone ? ` · ${customer.phone}` : ''}</option>)}</select></label>}
            {SUPPLIER_REPORT_FILTERS.has(activeReport) && <label>Supplier<select value={supplierId} onChange={(event) => setSupplierId(event.target.value)}><option value="">All suppliers</option>{suppliers.map((supplier) => <option key={supplier.id} value={supplier.id}>{supplier.name}</option>)}</select></label>}
            {PAYMENT_REPORT_FILTERS.has(activeReport) && <label>Payment Type<select value={paymentMethodId} onChange={(event) => setPaymentMethodId(event.target.value)}><option value="">All payment types</option>{reportPaymentMethods.map((method) => <option key={method.id} value={method.id}>{method.name}</option>)}</select></label>}
          </div>
          <div className="report-date-card"><span className="report-calendar-icon" aria-hidden="true" /><div><span>Date range</span><strong>{fmtDate(period.from)} – {fmtDate(period.to)}</strong></div></div>
          <div className="report-filter-actions"><button type="button" className="primary-button" disabled={!activeReport} onClick={() => setReportVisible(true)}>Show Report</button><button type="button" className="secondary-button" disabled={!activeReport || loading} onClick={saveSelectedReportPdf}>Save PDF</button><button type="button" className="secondary-button" disabled={!activeReport} onClick={printSelectedReport}>Print</button></div>
        </aside>
      </div>
    </section>
  );
}

function OnlineOrdersPage() {
  const [orders, setOrders] = useState([]);
  const [selectedId, setSelectedId] = useState('');
  const [statusFilter, setStatusFilter] = useState('active');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  useEffect(() => { loadOrders(); }, []);
  useRealtimeRefresh(['online_store_orders', 'online_store_order_items'], () => loadOrders(true));

  async function loadOrders(preserveSelection = false) {
    setError('');
    const { data, error: loadError } = await supabase.rpc('list_online_store_orders_v47', { p_status: null });
    setLoading(false);
    if (loadError) {
      setError(`${loadError.message}. Run migration 047_online_store_orders.sql in Supabase.`);
      return;
    }
    const rows = Array.isArray(data) ? data : [];
    setOrders(rows);
    setSelectedId((current) => preserveSelection && rows.some((row) => row.id === current) ? current : (current && rows.some((row) => row.id === current) ? current : rows[0]?.id || ''));
  }

  async function updateStatus(order, status) {
    if (!order || busy) return;
    setBusy(true);
    setError('');
    setMessage('');
    const { error: updateError } = await supabase.rpc('update_online_store_order_status_v47', { p_order_id: order.id, p_status: status });
    setBusy(false);
    if (updateError) { setError(updateError.message); return; }
    setMessage(`${order.order_no} marked ${status.replaceAll('_', ' ')}.`);
    await loadOrders(true);
  }

  const activeStatuses = ['new', 'contacted', 'confirmed', 'preparing', 'ready'];
  const nextStatus = { new: 'contacted', contacted: 'confirmed', confirmed: 'preparing', preparing: 'ready', ready: 'completed' };
  const statusLabel = (status) => ({ new: 'New', contacted: 'Customer contacted', confirmed: 'Confirmed', preparing: 'Preparing', ready: 'Ready', completed: 'Completed', cancelled: 'Cancelled' }[status] || status);
  const visibleOrders = orders.filter((order) => statusFilter === 'all' || (statusFilter === 'active' ? activeStatuses.includes(order.status) : order.status === statusFilter));
  const selected = orders.find((order) => order.id === selectedId) || null;
  const counts = orders.reduce((result, order) => ({ ...result, [order.status]: (result[order.status] || 0) + 1 }), {});

  useEffect(() => {
    if (!visibleOrders.some((order) => order.id === selectedId)) setSelectedId(visibleOrders[0]?.id || '');
  }, [statusFilter, orders.map((order) => `${order.id}:${order.status}`).join('|')]);

  return (
    <section className="page-section online-orders-page">
      <div className="online-orders-heading">
        <div><span>Website connection</span><h3>Online Orders</h3><p>Customer requests from the public store. Confirm the order before treating stock as reserved or recording a sale.</p></div>
        <a className="primary-button online-orders-store-link" href="/store" target="_blank" rel="noreferrer">Open Online Store</a>
      </div>
      {error && <div className="error-box">{error}</div>}
      {message && <div className="success-box">{message}</div>}

      <div className="online-order-stats">
        <button type="button" className={statusFilter === 'new' ? 'active' : ''} onClick={() => setStatusFilter('new')}><span>New requests</span><strong>{counts.new || 0}</strong><small>Need attention</small></button>
        <button type="button" className={statusFilter === 'confirmed' ? 'active' : ''} onClick={() => setStatusFilter('confirmed')}><span>Confirmed</span><strong>{counts.confirmed || 0}</strong><small>Approved by shop</small></button>
        <button type="button" className={statusFilter === 'preparing' ? 'active' : ''} onClick={() => setStatusFilter('preparing')}><span>Preparing</span><strong>{counts.preparing || 0}</strong><small>Being arranged</small></button>
        <button type="button" className={statusFilter === 'ready' ? 'active' : ''} onClick={() => setStatusFilter('ready')}><span>Ready</span><strong>{counts.ready || 0}</strong><small>Pickup or dispatch</small></button>
      </div>

      <div className="online-order-filter-row">
        {['active', 'all', 'completed', 'cancelled'].map((filter) => <button type="button" key={filter} className={statusFilter === filter ? 'active' : ''} onClick={() => setStatusFilter(filter)}>{filter === 'active' ? 'Active orders' : statusLabel(filter)}</button>)}
        <button type="button" onClick={() => loadOrders(true)}>Refresh</button>
      </div>

      <div className="online-orders-workspace">
        <div className="online-order-list panel-card">
          {loading && <div className="muted-box">Loading website orders...</div>}
          {!loading && visibleOrders.map((order) => <button type="button" key={order.id} className={selectedId === order.id ? 'online-order-card selected' : 'online-order-card'} onClick={() => setSelectedId(order.id)}>
            <div><strong>{order.order_no}</strong><span className={`online-order-status ${order.status}`}>{statusLabel(order.status)}</span></div>
            <h4>{order.customer_name}</h4>
            <p>{order.phone} · {order.city || (order.fulfillment_method === 'pickup' ? 'Store pickup' : 'Delivery')}</p>
            <div><small>{new Date(order.created_at).toLocaleString('en-LK')}</small><b>{money(order.total_amount)}</b></div>
          </button>)}
          {!loading && !visibleOrders.length && <div className="muted-box">No orders in this view.</div>}
        </div>

        <div className="online-order-detail panel-card">
          {!selected && <div className="muted-box">Select an online order to view it.</div>}
          {selected && <>
            <header><div><span>{selected.order_no}</span><h3>{selected.customer_name}</h3><p>{new Date(selected.created_at).toLocaleString('en-LK')}</p></div><span className={`online-order-status ${selected.status}`}>{statusLabel(selected.status)}</span></header>
            <div className="online-order-contact-grid">
              <div><span>Phone</span><strong>{selected.phone}</strong></div>
              <div><span>Fulfilment</span><strong>{selected.fulfillment_method === 'pickup' ? 'Store pickup' : 'Delivery'}</strong></div>
              <div><span>Payment preference</span><strong>{selected.payment_preference === 'cod' ? 'Cash on delivery' : selected.payment_preference === 'bank' ? 'Bank transfer' : selected.payment_preference === 'pickup' ? 'Pay at store' : 'Card request'}</strong></div>
              <div><span>Email</span><strong>{selected.email || '-'}</strong></div>
            </div>
            {selected.fulfillment_method === 'delivery' && <div className="online-order-address"><span>Delivery address</span><p>{selected.delivery_address || '-'}{selected.city ? `, ${selected.city}` : ''}</p></div>}
            {selected.customer_notes && <div className="online-order-address"><span>Customer note</span><p>{selected.customer_notes}</p></div>}
            <div className="online-order-items"><h4>Requested items</h4>{(selected.items || []).map((item) => <div key={item.id}><span><b>{item.quantity} ×</b> {item.product_name}<small>{item.item_code || ''}</small></span><strong>{money(item.line_total)}</strong></div>)}</div>
            <div className="online-order-total"><span>Order value</span><strong>{money(selected.total_amount)}</strong></div>
            <div className="online-order-actions">
              {nextStatus[selected.status] && <button type="button" className="primary-button" disabled={busy} onClick={() => updateStatus(selected, nextStatus[selected.status])}>Mark {statusLabel(nextStatus[selected.status])}</button>}
              {!['completed', 'cancelled'].includes(selected.status) && <button type="button" className="danger-button" disabled={busy} onClick={() => window.confirm(`Cancel ${selected.order_no}?`) && updateStatus(selected, 'cancelled')}>Cancel Order</button>}
            </div>
            <small className="online-order-safety">This is an order request only. It has not created a sales invoice, cashflow entry, COD order, or stock reservation.</small>
          </>}
        </div>
      </div>
    </section>
  );
}

function accountingDisplayAmount(value) {
  const amount = numberValue(value);
  const formatted = Math.abs(amount).toLocaleString('en-LK', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return amount < -0.004 ? `(${formatted})` : formatted;
}

function accountingPeriodLabel(from, to) {
  const format = (value) => new Date(`${value}T00:00:00`).toLocaleDateString('en-LK', { day: 'numeric', month: 'long', year: 'numeric' });
  return from === to ? format(from) : `${format(from)} to ${format(to)}`;
}

function AccountingStatementRow({ label, value, total = false, major = false, indent = false }) {
  return <div className={`accounting-statement-row${total ? ' total' : ''}${major ? ' major' : ''}${indent ? ' indent' : ''}`}><span>{label}</span><strong>{accountingDisplayAmount(value)}</strong></div>;
}

function AccountingPage({ activeStaff } = {}) {
  const [section, setSection] = useState('income');
  const [periodPreset, setPeriodPreset] = useState('this_month');
  const [customFrom, setCustomFrom] = useState(todayInputDate());
  const [customTo, setCustomTo] = useState(todayInputDate());
  const [asOfDate, setAsOfDate] = useState(todayInputDate());
  const [reportData, setReportData] = useState({ accounts: [], income: [], balance: [], ledger: [], settings: {} });
  const [paymentMethods, setPaymentMethods] = useState([]);
  const [companySettings, setCompanySettings] = useState(DEFAULT_COMPANY_SETTINGS);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [ledgerSearch, setLedgerSearch] = useState('');
  const [showCashEntry, setShowCashEntry] = useState(false);
  const [cashEntry, setCashEntry] = useState({ entry_type: 'cash_out', payment_method_id: '', account_id: '', amount: '', description: '', document_date: todayInputDate() });
  const [showAccountEditor, setShowAccountEditor] = useState(false);
  const [accountForm, setAccountForm] = useState({ id: '', code: '', name: '', classification: 'expense', profit_group: '' });
  const [openingAccount, setOpeningAccount] = useState(null);
  const [openingForm, setOpeningForm] = useState({ balance: '', opening_date: todayInputDate(), notes: '' });
  const [allocationForm, setAllocationForm] = useState({ operator_percent: 20, reserve_percent: 5, partner_pool_percent: 60 });
  const period = useMemo(() => reportPeriodRange(periodPreset, customFrom, customTo), [periodPreset, customFrom, customTo]);

  useEffect(() => { loadAccounting(); loadAccountingLookups(); }, []);
  useEffect(() => {
    const timeout = setTimeout(loadAccounting, 160);
    return () => clearTimeout(timeout);
  }, [period.from, period.to, asOfDate]);
  useRealtimeRefresh(['accounting_accounts', 'accounting_journal_entries', 'accounting_journal_lines', 'accounting_opening_balances', 'accounting_settings'], loadAccounting, 420);

  async function loadAccountingLookups() {
    const [paymentRes, companyRes] = await Promise.all([
      supabase.from('payment_methods').select('*').eq('is_active', true).eq('is_paid_method', true).eq('affects_cashflow', true).order('name'),
      fetchCompanySettings().then((data) => ({ data, error: null })).catch((lookupError) => ({ data: null, error: lookupError }))
    ]);
    if (paymentRes.error || companyRes.error) setError((paymentRes.error || companyRes.error).message);
    if (!paymentRes.error) {
      const ordered = sortPaymentMethods(paymentRes.data || []);
      setPaymentMethods(ordered);
      setCashEntry((current) => ({ ...current, payment_method_id: current.payment_method_id || ordered?.[0]?.id || '' }));
    }
    if (!companyRes.error && companyRes.data) setCompanySettings(companyRes.data);
  }

  async function loadAccounting() {
    setLoading(true); setError('');
    const { data, error: reportError } = await supabase.rpc('get_accounting_report_v42', {
      p_from: period.from,
      p_to: period.to,
      p_as_of: asOfDate
    });
    setLoading(false);
    if (reportError) {
      setError(`${reportError.message}. Run migration 042_double_entry_accounting_statements.sql in Supabase.`);
      return;
    }
    const next = { accounts: [], income: [], balance: [], ledger: [], settings: {}, ...(data || {}) };
    setReportData(next);
    setAllocationForm({
      operator_percent: numberValue(next.settings?.operator_percent, 20),
      reserve_percent: numberValue(next.settings?.reserve_percent, 5),
      partner_pool_percent: numberValue(next.settings?.partner_pool_percent, 60)
    });
    const defaultExpense = next.accounts.find((row) => row.system_key === 'expense_miscellaneous') || next.accounts.find((row) => row.account_type === 'expense');
    setCashEntry((current) => ({ ...current, account_id: current.account_id || defaultExpense?.id || '' }));
  }

  const incomeRows = reportData.income || [];
  const salesRows = incomeRows.filter((row) => row.statement_section === 'sales' && Math.abs(numberValue(row.balance)) > 0.004);
  const otherIncomeRows = incomeRows.filter((row) => row.statement_section === 'other_income' && Math.abs(numberValue(row.balance)) > 0.004);
  const cogsRows = incomeRows.filter((row) => row.statement_section === 'cogs' && Math.abs(numberValue(row.balance)) > 0.004);
  const expenseRows = incomeRows.filter((row) => row.statement_section === 'expense' && Math.abs(numberValue(row.balance)) > 0.004);
  const salesTotal = salesRows.reduce((sum, row) => sum + numberValue(row.balance), 0);
  const otherIncomeTotal = otherIncomeRows.reduce((sum, row) => sum + numberValue(row.balance), 0);
  const cogsTotal = cogsRows.reduce((sum, row) => sum + numberValue(row.balance), 0);
  const expenseTotal = expenseRows.reduce((sum, row) => sum + numberValue(row.balance), 0);
  const grossProfit = salesTotal - cogsTotal;
  const netProfit = grossProfit + otherIncomeTotal - expenseTotal;
  const operatorAllocation = netProfit * numberValue(reportData.settings?.operator_percent, 20) / 100;
  const reserveAllocation = netProfit * numberValue(reportData.settings?.reserve_percent, 5) / 100;
  const distributableProfit = netProfit - operatorAllocation - reserveAllocation;
  const partnerPool = distributableProfit * numberValue(reportData.settings?.partner_pool_percent, 60) / 100;
  const investorPool = distributableProfit - partnerPool;

  const balanceRows = reportData.balance || [];
  const fixedAssets = balanceRows.filter((row) => row.statement_section === 'fixed_asset' && Math.abs(numberValue(row.balance)) > 0.004);
  const currentAssets = balanceRows.filter((row) => row.statement_section === 'current_asset' && Math.abs(numberValue(row.balance)) > 0.004);
  const nonCurrentAssets = balanceRows.filter((row) => row.statement_section === 'non_current_asset' && Math.abs(numberValue(row.balance)) > 0.004);
  const currentLiabilities = balanceRows.filter((row) => row.statement_section === 'current_liability' && Math.abs(numberValue(row.balance)) > 0.004);
  const longLiabilities = balanceRows.filter((row) => row.statement_section === 'long_term_liability' && Math.abs(numberValue(row.balance)) > 0.004);
  const equityRows = balanceRows.filter((row) => row.statement_section === 'equity' && Math.abs(numberValue(row.balance)) > 0.004);
  const totalAssets = [...fixedAssets, ...currentAssets, ...nonCurrentAssets].reduce((sum, row) => sum + numberValue(row.balance), 0);
  const totalLiabilities = [...currentLiabilities, ...longLiabilities].reduce((sum, row) => sum + numberValue(row.balance), 0);
  const equityBeforeEarnings = equityRows.reduce((sum, row) => sum + numberValue(row.balance), 0);
  const currentEarnings = numberValue(reportData.current_earnings);
  const totalEquity = equityBeforeEarnings + currentEarnings;
  const balanceDifference = totalAssets - totalLiabilities - totalEquity;

  const equityMembers = balanceRows.filter((row) => row.account_type === 'equity' && row.profit_group && numberValue(row.balance) > 0);
  function allocatedMembers(group, pool) {
    const members = equityMembers.filter((row) => row.profit_group === group);
    const investment = members.reduce((sum, row) => sum + numberValue(row.balance), 0);
    return members.map((row) => ({ ...row, percentage: investment ? numberValue(row.balance) / investment * 100 : 0, allocation: investment ? pool * numberValue(row.balance) / investment : 0 }));
  }
  const partnerMembers = allocatedMembers('partner', partnerPool);
  const investorMembers = allocatedMembers('investor', investorPool);
  const ledgerRows = (reportData.ledger || []).filter((row) => !ledgerSearch.trim() || `${row.entry_date} ${row.reference_no || ''} ${row.description || ''} ${row.code || ''} ${row.account_name || ''} ${row.memo || ''}`.toLowerCase().includes(ledgerSearch.trim().toLowerCase()));
  const expenseAccounts = (reportData.accounts || []).filter((row) => row.account_type === 'expense' && row.is_active);
  const otherIncomeAccounts = (reportData.accounts || []).filter((row) => row.account_type === 'income' && row.statement_section === 'other_income' && row.is_active);

  async function saveCashEntry(event) {
    event.preventDefault(); setBusy(true); setError(''); setMessage('');
    const { data, error: saveError } = await supabase.rpc('save_accounting_cash_document_v42', {
      p_entry_type: cashEntry.entry_type,
      p_payment_method_id: cashEntry.payment_method_id || null,
      p_account_id: cashEntry.account_id || null,
      p_amount: numberValue(cashEntry.amount),
      p_description: cashEntry.description.trim() || null,
      p_document_date: cashEntry.document_date
    });
    setBusy(false);
    if (saveError) { setError(saveError.message); return; }
    setShowCashEntry(false);
    setCashEntry((current) => ({ ...current, amount: '', description: '', document_date: todayInputDate() }));
    setMessage(`${data?.document_type === 'expense' ? 'Expense' : 'Other income'} ${data?.document_no} saved to cashflow and the ledger.`);
    await loadAccounting();
  }

  const ACCOUNT_CLASSIFICATIONS = {
    fixed_asset: ['asset', 'fixed_asset', 'debit'], current_asset: ['asset', 'current_asset', 'debit'],
    non_current_asset: ['asset', 'non_current_asset', 'debit'], current_liability: ['liability', 'current_liability', 'credit'],
    long_term_liability: ['liability', 'long_term_liability', 'credit'], equity: ['equity', 'equity', 'credit'],
    other_income: ['income', 'other_income', 'credit'], expense: ['expense', 'expense', 'debit']
  };

  async function saveAccount(event) {
    event.preventDefault(); setBusy(true); setError(''); setMessage('');
    const classification = ACCOUNT_CLASSIFICATIONS[accountForm.classification];
    const { data, error: saveError } = await supabase.rpc('admin_save_account_v42', {
      p_account_id: accountForm.id || null, p_code: accountForm.code || null, p_name: accountForm.name.trim(),
      p_account_type: classification[0], p_statement_section: classification[1], p_normal_side: classification[2],
      p_profit_group: classification[0] === 'equity' ? accountForm.profit_group || null : null
    });
    setBusy(false);
    if (saveError) { setError(saveError.message); return; }
    setShowAccountEditor(false); setAccountForm({ id: '', code: '', name: '', classification: 'expense', profit_group: '' });
    setMessage(`Account saved${data ? ` (${String(data).slice(0, 8)})` : ''}.`); await loadAccounting();
  }

  async function saveOpeningBalance(event) {
    event.preventDefault(); setBusy(true); setError(''); setMessage('');
    const { error: saveError } = await supabase.rpc('admin_save_opening_balance_v42', {
      p_account_id: openingAccount.id, p_balance: numberValue(openingForm.balance),
      p_opening_date: openingForm.opening_date, p_notes: openingForm.notes.trim() || null
    });
    setBusy(false);
    if (saveError) { setError(saveError.message); return; }
    setOpeningAccount(null); setMessage('Opening balance saved and the balancing equity entry was created automatically.'); await loadAccounting();
  }

  async function saveAllocationSettings(event) {
    event.preventDefault(); setBusy(true); setError(''); setMessage('');
    const { error: saveError } = await supabase.rpc('admin_save_accounting_settings_v42', {
      p_operator_percent: numberValue(allocationForm.operator_percent), p_reserve_percent: numberValue(allocationForm.reserve_percent),
      p_partner_pool_percent: numberValue(allocationForm.partner_pool_percent)
    });
    setBusy(false);
    if (saveError) { setError(saveError.message); return; }
    setMessage('Profit allocation settings saved.'); await loadAccounting();
  }

  function openOpening(row) {
    setOpeningAccount(row);
    setOpeningForm({ balance: String(numberValue(row.opening_balance)), opening_date: row.opening_date || todayInputDate(), notes: '' });
  }

  function exportAccountingExcel() {
    const workbook = XLSX.utils.book_new();
    let rows = [];
    let sheetName = 'Accounting';
    if (section === 'income') {
      sheetName = 'Income Statement';
      rows = [[companySettings.shop_name || 'Computer Shop'], ['INCOME STATEMENT'], [`For ${accountingPeriodLabel(period.from, period.to)}`], [], ['Income', 'Amount']];
      salesRows.forEach((row) => rows.push([row.name, numberValue(row.balance)]));
      rows.push(['Net Sales', salesTotal], ['Cost of Goods Sold', -cogsTotal], ['Gross Profit', grossProfit]);
      otherIncomeRows.forEach((row) => rows.push([row.name, numberValue(row.balance)]));
      rows.push([], ['Expenses', 'Amount']); expenseRows.forEach((row) => rows.push([row.name, -numberValue(row.balance)]));
      rows.push(['Total Expenses', -expenseTotal], ['Net Profit', netProfit], [], ['Operator allocation', operatorAllocation], ['Reserve', reserveAllocation], ['Distributable profit', distributableProfit]);
      [...partnerMembers, ...investorMembers].forEach((row) => rows.push([`${row.profit_group === 'partner' ? 'Partner' : 'Investor'} - ${row.name}`, row.allocation]));
    } else if (section === 'balance') {
      sheetName = 'Balance Sheet';
      const left = [['Assets', null], ...fixedAssets.map((row) => [row.name, numberValue(row.balance)]), ['Total Fixed Assets', fixedAssets.reduce((sum, row) => sum + numberValue(row.balance), 0)], [], ...currentAssets.map((row) => [row.name, numberValue(row.balance)]), ['Total Current Assets', currentAssets.reduce((sum, row) => sum + numberValue(row.balance), 0)], [], ...nonCurrentAssets.map((row) => [row.name, numberValue(row.balance)]), ['Total Non-Current Assets', nonCurrentAssets.reduce((sum, row) => sum + numberValue(row.balance), 0)], [], ['Total Assets', totalAssets]];
      const right = [['Liabilities & Equity', null], ...currentLiabilities.map((row) => [row.name, numberValue(row.balance)]), ...longLiabilities.map((row) => [row.name, numberValue(row.balance)]), ['Total Liabilities', totalLiabilities], [], ...equityRows.map((row) => [row.name, numberValue(row.balance)]), ['Current Earnings', currentEarnings], ['Total Equity', totalEquity], [], ['Total Equity & Liabilities', totalLiabilities + totalEquity]];
      rows = [[companySettings.shop_name || 'Computer Shop'], ['BALANCE SHEET'], [`As at ${accountingPeriodLabel(asOfDate, asOfDate)}`], [], ['Assets', 'Amount', '', 'Liabilities & Equity', 'Amount']];
      const count = Math.max(left.length, right.length); for (let index = 1; index < count; index += 1) rows.push([left[index]?.[0] || '', left[index]?.[1] ?? '', '', right[index]?.[0] || '', right[index]?.[1] ?? '']);
    } else {
      sheetName = 'General Ledger'; rows = [['Date', 'Reference', 'Description', 'Code', 'Account', 'Debit', 'Credit', 'Memo'], ...ledgerRows.map((row) => [row.entry_date, row.reference_no || '', row.description, row.code, row.account_name, numberValue(row.debit), numberValue(row.credit), row.memo || ''])];
    }
    const worksheet = XLSX.utils.aoa_to_sheet(rows);
    worksheet['!cols'] = section === 'balance' ? [{ wch: 30 }, { wch: 16 }, { wch: 3 }, { wch: 32 }, { wch: 16 }] : [{ wch: 30 }, { wch: 18 }, { wch: 24 }, { wch: 12 }, { wch: 26 }, { wch: 16 }, { wch: 16 }, { wch: 30 }];
    XLSX.utils.book_append_sheet(workbook, worksheet, sheetName.slice(0, 31));
    XLSX.writeFile(workbook, `${sheetName.replace(/\s+/g, '_')}_${section === 'balance' ? asOfDate : period.to}.xlsx`);
  }

  function printAccounting() {
    document.body.classList.add('accounting-print-mode');
    const cleanup = () => document.body.classList.remove('accounting-print-mode');
    window.addEventListener('afterprint', cleanup, { once: true });
    window.setTimeout(() => { window.print(); window.setTimeout(cleanup, 1000); }, 50);
  }

  if (activeStaff?.role !== 'admin') return <FullScreenMessage title="Admin only" message="An administrator PIN is required to view financial statements and the ledger." />;

  return (
    <section className="page-section accounting-page">
      <div className="accounting-page-header">
        <div><h3>Accounting</h3><p>Automatic double-entry statements generated from POS documents, stock and payments.</p></div>
        <div className="button-row"><button className="primary-button" onClick={() => setShowCashEntry(true)}>+ Expense or Income</button>{section !== 'setup' && <><button className="secondary-button" onClick={printAccounting}>Print / Save PDF</button><button className="secondary-button" onClick={exportAccountingExcel}>Excel</button></>}</div>
      </div>
      <div className="accounting-tabs">
        {[['income', 'Income Statement'], ['balance', 'Balance Sheet'], ['ledger', 'General Ledger'], ['setup', 'Accounts & Opening Balances']].map(([key, label]) => <button key={key} className={section === key ? 'active' : ''} onClick={() => setSection(key)}>{label}</button>)}
      </div>
      {error && <div className="error-box">{error}</div>}{message && <div className="notice success">{message}</div>}

      {section !== 'setup' && <div className="panel-card accounting-filter-bar">
        {section !== 'balance' && <><div className="date-preset-buttons">{[['this_month', 'This month'], ['last_month', 'Last month'], ['custom', 'Custom']].map(([value, label]) => <button key={value} className={periodPreset === value ? 'pill-button active' : 'pill-button'} onClick={() => setPeriodPreset(value)}>{label}</button>)}</div>{periodPreset === 'custom' && <div className="custom-date-range"><label>From<input type="date" value={customFrom} onChange={(event) => setCustomFrom(event.target.value)} /></label><span>to</span><label>To<input type="date" value={customTo} onChange={(event) => setCustomTo(event.target.value)} /></label></div>}</>}
        {section === 'balance' && <label className="accounting-asof-filter">Balance sheet as at<input type="date" value={asOfDate} onChange={(event) => setAsOfDate(event.target.value)} /></label>}
        <button className="secondary-button" onClick={loadAccounting}>Refresh</button>
      </div>}

      {loading ? <div className="panel-card">Preparing accounting statements...</div> : <>
        {section === 'income' && <div className="accounting-statement accounting-income-statement">
          <div className="accounting-statement-heading"><img src={companyLogoUrl(companySettings)} alt="" /><h1>{companySettings.shop_name || 'Computer Shop'}</h1><h2>INCOME STATEMENT</h2><p>For {accountingPeriodLabel(period.from, period.to)}</p></div>
          <div className="accounting-statement-body">
            <h3>Revenue</h3>{salesRows.map((row) => <AccountingStatementRow key={row.id} label={row.name} value={row.balance} />)}
            <AccountingStatementRow label="Net Sales" value={salesTotal} total />
            {cogsRows.length ? cogsRows.map((row) => <AccountingStatementRow key={row.id} label={row.name} value={-numberValue(row.balance)} />) : <AccountingStatementRow label="Cost of Goods Sold" value={0} />}
            <AccountingStatementRow label="Gross Profit" value={grossProfit} total major />
            {otherIncomeRows.length > 0 && <><h3>Other Income</h3>{otherIncomeRows.map((row) => <AccountingStatementRow key={row.id} label={row.name} value={row.balance} />)}<AccountingStatementRow label="Total Other Income" value={otherIncomeTotal} total /></>}
            <h3>Expenses</h3>{expenseRows.map((row) => <AccountingStatementRow key={row.id} label={row.name} value={-numberValue(row.balance)} />)}{!expenseRows.length && <AccountingStatementRow label="No expenses recorded" value={0} />}
            <AccountingStatementRow label="Total Expenses" value={-expenseTotal} total />
            <AccountingStatementRow label="Net Profit" value={netProfit} total major />
          </div>
          <div className="accounting-profit-allocation">
            <div className="accounting-allocation-summary"><AccountingStatementRow label={`Operator (${numberValue(reportData.settings?.operator_percent, 20)}%)`} value={operatorAllocation} /><AccountingStatementRow label={`Reserve (${numberValue(reportData.settings?.reserve_percent, 5)}%)`} value={reserveAllocation} /><AccountingStatementRow label="Distributable Profit" value={distributableProfit} total /></div>
            {(partnerMembers.length > 0 || investorMembers.length > 0) && <div className="accounting-member-groups">{[['Partners', partnerMembers, partnerPool], ['Investors', investorMembers, investorPool]].map(([label, members, pool]) => members.length > 0 && <div key={label}><h4>{label} <span>{accountingDisplayAmount(pool)}</span></h4><table><thead><tr><th>Name</th><th>Investment</th><th>Share</th><th>Profit</th></tr></thead><tbody>{members.map((row) => <tr key={row.id}><td>{row.name}</td><td>{accountingDisplayAmount(row.balance)}</td><td>{row.percentage.toFixed(2)}%</td><td>{accountingDisplayAmount(row.allocation)}</td></tr>)}</tbody></table></div>)}</div>}
          </div>
        </div>}

        {section === 'balance' && <div className="accounting-statement accounting-balance-sheet">
          <div className="accounting-statement-heading"><img src={companyLogoUrl(companySettings)} alt="" /><h1>{companySettings.shop_name || 'Computer Shop'}</h1><h2>BALANCE SHEET</h2><p>As at {accountingPeriodLabel(asOfDate, asOfDate)}</p></div>
          <div className="accounting-balance-columns">
            <div><h3>Assets</h3><h4>Fixed Assets</h4>{fixedAssets.map((row) => <AccountingStatementRow key={row.id} label={row.name} value={row.balance} />)}<AccountingStatementRow label="Total Fixed Assets" value={fixedAssets.reduce((sum, row) => sum + numberValue(row.balance), 0)} total /><h4>Current Assets</h4>{currentAssets.map((row) => <AccountingStatementRow key={row.id} label={row.name} value={row.balance} />)}<AccountingStatementRow label="Total Current Assets" value={currentAssets.reduce((sum, row) => sum + numberValue(row.balance), 0)} total /><h4>Non-Current Assets</h4>{nonCurrentAssets.map((row) => <AccountingStatementRow key={row.id} label={row.name} value={row.balance} />)}<AccountingStatementRow label="Total Non-Current Assets" value={nonCurrentAssets.reduce((sum, row) => sum + numberValue(row.balance), 0)} total /><AccountingStatementRow label="Total Assets" value={totalAssets} total major /></div>
            <div><h3>Liabilities &amp; Equity</h3><h4>Liabilities</h4>{[...currentLiabilities, ...longLiabilities].map((row) => <AccountingStatementRow key={row.id} label={row.name} value={row.balance} />)}{!currentLiabilities.length && !longLiabilities.length && <AccountingStatementRow label="No liabilities" value={0} />}<AccountingStatementRow label="Total Liabilities" value={totalLiabilities} total /><h4>Equity</h4>{equityRows.map((row) => <AccountingStatementRow key={row.id} label={row.name} value={row.balance} />)}<AccountingStatementRow label="Current Earnings" value={currentEarnings} /><AccountingStatementRow label="Total Equity" value={totalEquity} total /><AccountingStatementRow label="Total Equity & Liabilities" value={totalLiabilities + totalEquity} total major /></div>
          </div>
          <div className={`accounting-balance-check ${Math.abs(balanceDifference) < 0.01 ? 'balanced' : 'warning'}`}>{Math.abs(balanceDifference) < 0.01 ? 'Balance sheet is balanced' : `Difference: ${accountingDisplayAmount(balanceDifference)}`}</div>
        </div>}

        {section === 'ledger' && <div className="panel-card accounting-ledger accounting-print-area"><div className="accounting-ledger-heading"><div><h3>General Ledger</h3><p>{accountingPeriodLabel(period.from, period.to)} · {ledgerRows.length} lines</p></div><input value={ledgerSearch} onChange={(event) => setLedgerSearch(event.target.value)} placeholder="Search account, reference or description" /></div><div className="table-wrap"><table><thead><tr><th>Date</th><th>Reference</th><th>Description</th><th>Code</th><th>Account</th><th>Debit</th><th>Credit</th></tr></thead><tbody>{ledgerRows.map((row) => <tr key={row.line_id}><td>{fmtDate(row.entry_date)}</td><td>{row.reference_no || '-'}</td><td>{row.description}{row.memo ? <small className="ledger-memo">{row.memo}</small> : null}</td><td>{row.code}</td><td>{row.account_name}</td><td className="report-number">{numberValue(row.debit) ? accountingDisplayAmount(row.debit) : '-'}</td><td className="report-number">{numberValue(row.credit) ? accountingDisplayAmount(row.credit) : '-'}</td></tr>)}{!ledgerRows.length && <EmptyRow colSpan={7} text="No ledger entries for this period." />}</tbody></table></div></div>}

        {section === 'setup' && <div className="accounting-setup-grid">
          <div className="panel-card accounting-setup-card"><div className="section-title-row"><div><h3>Chart of Accounts</h3><p>Add capital owners, fixed assets, deposits or extra expense categories.</p></div><button className="primary-button" onClick={() => setShowAccountEditor(true)}>+ Add Account</button></div><div className="table-wrap"><table><thead><tr><th>Code</th><th>Account</th><th>Class</th><th>Profit group</th><th>Opening balance</th><th></th></tr></thead><tbody>{(reportData.accounts || []).filter((row) => row.is_active).map((row) => <tr key={row.id}><td>{row.code}</td><td><strong>{row.name}</strong>{row.is_system && <small className="ledger-memo">Automatic account</small>}</td><td>{row.statement_section.replaceAll('_', ' ')}</td><td>{row.profit_group ? row.profit_group[0].toUpperCase() + row.profit_group.slice(1) : '-'}</td><td>{accountingDisplayAmount(row.opening_balance)}</td><td>{!['opening_balance_equity', 'inventory_revaluation_equity', 'party_opening_equity', 'accounting_difference'].includes(row.system_key) && <button className="small-button" onClick={() => openOpening(row)}>Opening Balance</button>}</td></tr>)}</tbody></table></div></div>
          <form className="panel-card accounting-allocation-settings" onSubmit={saveAllocationSettings}><h3>Profit Allocation</h3><p>Matches the allocation section below your Income Statement.</p><label>Operator percentage<input type="number" min="0" max="100" step="0.01" value={allocationForm.operator_percent} onChange={(event) => setAllocationForm({ ...allocationForm, operator_percent: event.target.value })} /></label><label>Reserve percentage<input type="number" min="0" max="100" step="0.01" value={allocationForm.reserve_percent} onChange={(event) => setAllocationForm({ ...allocationForm, reserve_percent: event.target.value })} /></label><label>Partner share of distributable profit<input type="number" min="0" max="100" step="0.01" value={allocationForm.partner_pool_percent} onChange={(event) => setAllocationForm({ ...allocationForm, partner_pool_percent: event.target.value })} /></label><small>The remaining distributable profit is assigned to the Investor group.</small><button className="primary-button" disabled={busy}>Save Allocation</button></form>
        </div>}
      </>}

      {showCashEntry && <div className="modal-backdrop"><form className="modal-card accounting-cash-modal" onSubmit={saveCashEntry}><div className="section-title-row"><div><h3>Record Expense or Other Income</h3><p>This creates the cashflow document and balanced ledger entry together.</p></div><button type="button" className="secondary-button" onClick={() => setShowCashEntry(false)}>Close</button></div><div className="accounting-modal-grid"><label>Type<select value={cashEntry.entry_type} onChange={(event) => { const type = event.target.value; const accounts = type === 'cash_out' ? expenseAccounts : otherIncomeAccounts; setCashEntry({ ...cashEntry, entry_type: type, account_id: accounts[0]?.id || '' }); }}><option value="cash_out">Expense / Cash out</option><option value="cash_in">Other income / Cash in</option></select></label><label>Date<input type="date" value={cashEntry.document_date} onChange={(event) => setCashEntry({ ...cashEntry, document_date: event.target.value })} /></label><label>Category<select value={cashEntry.account_id} onChange={(event) => setCashEntry({ ...cashEntry, account_id: event.target.value })}>{(cashEntry.entry_type === 'cash_out' ? expenseAccounts : otherIncomeAccounts).map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}</select></label><label>Paid through<select value={cashEntry.payment_method_id} onChange={(event) => setCashEntry({ ...cashEntry, payment_method_id: event.target.value })}>{paymentMethods.map((method) => <option key={method.id} value={method.id}>{method.name}</option>)}</select></label><label>Amount<input type="number" min="0.01" step="0.01" value={cashEntry.amount} onChange={(event) => setCashEntry({ ...cashEntry, amount: event.target.value })} required /></label><label className="wide-field">Description<input value={cashEntry.description} onChange={(event) => setCashEntry({ ...cashEntry, description: event.target.value })} placeholder="Example: Shop rent for April" /></label></div><div className="modal-actions"><button type="button" className="secondary-button" onClick={() => setShowCashEntry(false)}>Cancel</button><button className="primary-button" disabled={busy}>{busy ? 'Saving...' : 'Save to Cashflow & Ledger'}</button></div></form></div>}

      {showAccountEditor && <div className="modal-backdrop"><form className="modal-card accounting-account-modal" onSubmit={saveAccount}><div className="section-title-row"><div><h3>Add Account</h3><p>Create accounts such as Equity - Hakam, Security Deposit or a new expense category.</p></div><button type="button" className="secondary-button" onClick={() => setShowAccountEditor(false)}>Close</button></div><label>Account name<input value={accountForm.name} onChange={(event) => setAccountForm({ ...accountForm, name: event.target.value })} required autoFocus /></label><label>Code optional<input value={accountForm.code} onChange={(event) => setAccountForm({ ...accountForm, code: event.target.value })} placeholder="Generated automatically when empty" /></label><label>Classification<select value={accountForm.classification} onChange={(event) => setAccountForm({ ...accountForm, classification: event.target.value, profit_group: event.target.value === 'equity' ? accountForm.profit_group : '' })}><option value="expense">Expense</option><option value="current_asset">Current asset</option><option value="fixed_asset">Fixed asset</option><option value="non_current_asset">Non-current asset</option><option value="current_liability">Current liability</option><option value="long_term_liability">Long-term liability</option><option value="equity">Equity / Capital</option><option value="other_income">Other income</option></select></label>{accountForm.classification === 'equity' && <label>Profit allocation group<select value={accountForm.profit_group} onChange={(event) => setAccountForm({ ...accountForm, profit_group: event.target.value })}><option value="">Not included</option><option value="partner">Partner</option><option value="investor">Investor</option></select></label>}<div className="modal-actions"><button type="button" className="secondary-button" onClick={() => setShowAccountEditor(false)}>Cancel</button><button className="primary-button" disabled={busy}>Save Account</button></div></form></div>}

      {openingAccount && <div className="modal-backdrop"><form className="modal-card accounting-opening-modal" onSubmit={saveOpeningBalance}><div className="section-title-row"><div><h3>Opening Balance</h3><p>{openingAccount.code} · {openingAccount.name}</p></div><button type="button" className="secondary-button" onClick={() => setOpeningAccount(null)}>Close</button></div><div className="notice slim-notice">Enter the balance on the date you begin using this accounting system. A balancing Opening Balance Equity line is created automatically.</div><label>Opening date<input type="date" value={openingForm.opening_date} onChange={(event) => setOpeningForm({ ...openingForm, opening_date: event.target.value })} /></label><label>Balance<input type="number" step="0.01" value={openingForm.balance} onChange={(event) => setOpeningForm({ ...openingForm, balance: event.target.value })} /></label><label>Note<input value={openingForm.notes} onChange={(event) => setOpeningForm({ ...openingForm, notes: event.target.value })} /></label><div className="modal-actions"><button type="button" className="secondary-button" onClick={() => setOpeningAccount(null)}>Cancel</button><button className="primary-button" disabled={busy}>Save Opening Balance</button></div></form></div>}
    </section>
  );
}

function SettingsPage({ activeStaff, appSettings = DEFAULT_APP_SETTINGS, autoLockMinutes = 5, onSettingsSaved, onAutoLockChanged } = {}) {
  const [settingsSection, setSettingsSection] = useState('application');
  const [form, setForm] = useState({ ...DEFAULT_APP_SETTINGS, ...appSettings, auto_lock_minutes: autoLockMinutes });
  const [paymentMethods, setPaymentMethods] = useState([]);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    setForm({ ...DEFAULT_APP_SETTINGS, ...appSettings, auto_lock_minutes: autoLockMinutes });
  }, [appSettings.updated_at, autoLockMinutes]);
  useEffect(() => { loadSettingsPaymentMethods(); }, []);
  useRealtimeRefresh(['payment_methods'], loadSettingsPaymentMethods);

  async function loadSettingsPaymentMethods() {
    const { data, error: loadError } = await supabase.from('payment_methods').select('*').eq('is_active', true).order('name');
    if (loadError) setError(loadError.message); else setPaymentMethods(sortPaymentMethods(data || []));
  }

  async function saveSettings(event) {
    event.preventDefault();
    setSaving(true); setError(''); setMessage('');
    const autoLock = Math.min(Math.max(Math.round(numberValue(form.auto_lock_minutes, 5)), 1), 240);
    const { data, error: saveError } = await supabase.rpc('admin_save_app_settings_v41', {
      p_settings: {
        allow_negative_pos_stock: !!form.allow_negative_pos_stock,
        show_pos_stock_badges: form.show_pos_stock_badges !== false,
        confirm_pos_sale: !!form.confirm_pos_sale,
        minimum_profit_percent: Math.min(Math.max(numberValue(form.minimum_profit_percent, 5), 0), 1000),
        default_payment_method_id: form.default_payment_method_id || null,
        auto_lock_minutes: autoLock
      }
    });
    setSaving(false);
    if (saveError) {
      setError(`${saveError.message}. Run migration 041_admin_app_settings.sql if it has not been applied.`);
      return;
    }
    const saved = { ...DEFAULT_APP_SETTINGS, ...(data || {}), default_payment_method_id: data?.default_payment_method_id || '', pos_quick_payment_method_ids: Array.isArray(data?.pos_quick_payment_method_ids) ? data.pos_quick_payment_method_ids : [] };
    setForm({ ...saved, auto_lock_minutes: autoLock });
    onSettingsSaved?.(saved);
    onAutoLockChanged?.(autoLock);
    setMessage('Settings saved and synchronized to all active devices.');
  }

  return (
    <section className="page-section settings-page">
      <nav className="settings-section-tabs" aria-label="Settings sections">
        {[
          ['application', 'Application', 'POS, stock and security defaults'],
          ['company', 'Company & Printing', 'Shop details, logo and documents'],
          ['payments', 'Payment Types', 'Cash, bank, card and credit methods'],
          ['users', 'Users & Security', 'Staff, PINs and trusted devices'],
          ['assistant', 'AI Assistant', 'Supplier memory, Tamil and retention'],
          ['backups', 'Backups & Restore', 'Daily backups, recovery and clean reset']
        ].map(([key, label, description]) => (
          <button key={key} type="button" className={settingsSection === key ? 'settings-section-tab active' : 'settings-section-tab'} onClick={() => setSettingsSection(key)}>
            <strong>{label}</strong>
            <small>{description}</small>
          </button>
        ))}
      </nav>

      {settingsSection === 'application' && <>
      <div className="page-actions settings-page-heading"><div><h3>Application Settings</h3><p>Admin-only controls shared by every trusted POS device.</p></div><button className="primary-button" form="application-settings-form" disabled={saving}>{saving ? 'Saving...' : 'Save Settings'}</button></div>
      {error && <div className="error-box">{error}</div>}
      {message && <div className="notice success">{message}</div>}
      <form id="application-settings-form" className="settings-category-grid" onSubmit={saveSettings}>
        <div className="panel-card settings-category-card">
          <div className="settings-category-heading"><span>POS</span><div><h3>Checkout behavior</h3><p>Defaults used while creating sales.</p></div></div>
          <label className="settings-toggle-row"><input type="checkbox" checked={!!form.confirm_pos_sale} onChange={(e) => setForm({ ...form, confirm_pos_sale: e.target.checked })} /><span><strong>Confirm before saving a sale</strong><small>Shows a final amount confirmation for F10 and quick payment saves.</small></span></label>
          <label className="settings-toggle-row"><input type="checkbox" checked={form.show_pos_stock_badges !== false} onChange={(e) => setForm({ ...form, show_pos_stock_badges: e.target.checked })} /><span><strong>Show stock badges on POS tiles</strong><small>Displays available, low, zero, or negative stock below each product.</small></span></label>
          <label className="settings-field-row"><span><strong>Preferred payment method</strong><small>Shown first inside the F10 payment workspace.</small></span><select value={form.default_payment_method_id || ''} onChange={(e) => setForm({ ...form, default_payment_method_id: e.target.value })}><option value="">Use alphabetical order</option>{paymentMethods.map((method) => <option key={method.id} value={method.id}>{method.name}{method.is_paid_method === false ? ' (Credit)' : ''}</option>)}</select></label>
        </div>

        <div className="panel-card settings-category-card">
          <div className="settings-category-heading"><span>ST</span><div><h3>Stock control</h3><p>Controls how POS sales behave when physical stock runs out.</p></div></div>
          <label className={`settings-toggle-row warning-setting ${form.allow_negative_pos_stock ? 'enabled' : ''}`}><input type="checkbox" checked={!!form.allow_negative_pos_stock} onChange={(e) => setForm({ ...form, allow_negative_pos_stock: e.target.checked })} /><span><strong>Allow negative stock in POS sales</strong><small>When enabled, admins and permitted staff may sell tracked items beyond available quantity. Delivery orders still require physical stock.</small></span></label>
          <label className="settings-field-row"><span><strong>Minimum profit over cost</strong><small>Every positive POS item must remain at least this percentage above its average cost after item and bill discounts. Use 0 to disable.</small></span><div className="settings-number-field"><input type="number" min="0" max="1000" step="0.1" value={form.minimum_profit_percent} onChange={(e) => setForm({ ...form, minimum_profit_percent: e.target.value })} /><em>%</em></div></label>
          <div className="settings-safety-note"><strong>{form.allow_negative_pos_stock ? 'Negative stock will be allowed' : 'Overselling is blocked'}</strong><span>{form.allow_negative_pos_stock ? 'Use the Stock page to identify and correct negative quantities.' : 'Product selection and database saving both enforce available quantity.'}</span></div>
        </div>

        <div className="panel-card settings-category-card">
          <div className="settings-category-heading"><span>SC</span><div><h3>Security</h3><p>Trusted-device session behavior.</p></div></div>
          <label className="settings-field-row"><span><strong>Automatic lock</strong><small>Locks the current operator after inactivity. Staff unlock again using their PIN.</small></span><div className="settings-number-field"><input type="number" min="1" max="240" step="1" value={form.auto_lock_minutes} onChange={(e) => setForm({ ...form, auto_lock_minutes: e.target.value })} /><em>minutes</em></div></label>
        </div>

        <div className="panel-card settings-category-card">
          <div className="settings-category-heading"><span>✓</span><div><h3>Accounting safeguards</h3><p>These protections remain enforced and cannot be disabled.</p></div></div>
          <div className="settings-protection-list"><div><strong>Named credit customers</strong><small>Walk-in customers cannot carry an outstanding balance.</small></div><div><strong>Supplier required for purchases</strong><small>Every purchase remains attached to a supplier account.</small></div><div><strong>Realtime synchronization</strong><small>Documents, stock, balances, jobs and COD updates refresh across devices.</small></div></div>
        </div>
      </form>
      </>}

      {settingsSection === 'company' && <div className="settings-embedded-page"><MyCompanyPage /></div>}
      {settingsSection === 'payments' && <div className="settings-embedded-page"><PaymentTypesPage /></div>}
      {settingsSection === 'users' && <div className="settings-embedded-page"><UsersSecurityPage activeStaff={activeStaff} autoLockMinutes={autoLockMinutes} onAutoLockChanged={onAutoLockChanged} /></div>}
      {settingsSection === 'assistant' && <div className="settings-embedded-page"><AssistantSettingsPage /></div>}
      {settingsSection === 'backups' && <div className="settings-embedded-page"><BackupsPage /></div>}
    </section>
  );
}


function AssistantSettingsPage() {
  const emptyKnowledge = { id: '', supplier_name: '', title: '', content: '', tags: '', is_active: true };
  const emptyGuide = { id: '', topic: '', area: 'General', keywords: '', content: '', is_active: true };
  const [settings, setSettings] = useState(DEFAULT_ASSISTANT_SETTINGS);
  const [knowledge, setKnowledge] = useState([]);
  const [knowledgeForm, setKnowledgeForm] = useState(emptyKnowledge);
  const [posGuides, setPosGuides] = useState([]);
  const [guideForm, setGuideForm] = useState(emptyGuide);
  const [sourceImage, setSourceImage] = useState(null);
  const [busy, setBusy] = useState(false);
  const [extracting, setExtracting] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const sourceFileRef = useRef(null);

  useEffect(() => { loadAssistantAdmin(); }, []);
  useRealtimeRefresh(['assistant_settings', 'assistant_supplier_knowledge', 'assistant_pos_guides'], loadAssistantAdmin);

  async function loadAssistantAdmin() {
    const [settingsResult, knowledgeResult, guideResult] = await Promise.all([
      supabase.rpc('assistant_get_settings_v45'),
      supabase.rpc('admin_list_assistant_knowledge_v45'),
      supabase.rpc('admin_list_pos_guides_v59')
    ]);
    const loadError = settingsResult.error || knowledgeResult.error || guideResult.error;
    if (loadError) {
      const migration = guideResult.error ? '059_assistant_pos_staff_handbook.sql' : '045_ai_memory_pos_tools_voice.sql';
      setError(`${loadError.message}. Run migration ${migration} in Supabase.`);
      return;
    }
    setSettings({ ...DEFAULT_ASSISTANT_SETTINGS, ...(settingsResult.data || {}) });
    setKnowledge(knowledgeResult.data || []);
    setPosGuides(guideResult.data || []);
  }

  async function saveAssistantSettings(event) {
    event.preventDefault();
    setBusy(true); setError(''); setMessage('');
    const { data, error: saveError } = await supabase.rpc('admin_save_assistant_settings_v45', {
      p_settings: {
        default_language: settings.default_language,
        response_style: settings.response_style,
        save_conversations: !!settings.save_conversations,
        conversation_retention_days: numberValue(settings.conversation_retention_days, 30),
        max_conversations_per_staff: numberValue(settings.max_conversations_per_staff, 10),
        auto_speak_answers: !!settings.auto_speak_answers,
        custom_instructions: settings.custom_instructions || ''
      }
    });
    setBusy(false);
    if (saveError) { setError(saveError.message); return; }
    setSettings({ ...DEFAULT_ASSISTANT_SETTINGS, ...(data || {}) });
    setMessage(settings.save_conversations ? 'Assistant settings saved.' : 'Settings saved and stored conversations were removed.');
  }

  async function selectSupplierImage(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    setError('');
    try { setSourceImage(await prepareAssistantImage(file)); }
    catch (imageError) { setSourceImage(null); setError(imageError.message || String(imageError)); }
  }

  function clearSupplierImage() {
    setSourceImage(null);
    if (sourceFileRef.current) sourceFileRef.current.value = '';
  }

  async function extractSupplierList() {
    if (!sourceImage) { setError('Choose a supplier list image first.'); return; }
    setExtracting(true); setError(''); setMessage('');
    const { data, error: functionError } = await supabase.functions.invoke('tech-assistant', {
      body: {
        action: 'extract_knowledge',
        supplier: knowledgeForm.supplier_name,
        notes: knowledgeForm.title,
        image: { mimeType: sourceImage.mimeType, data: sourceImage.data }
      }
    });
    setExtracting(false);
    if (functionError || !data?.extractedText) {
      let details = '';
      try { details = (await functionError?.context?.json())?.error || ''; } catch { details = ''; }
      setError(details || functionError?.message || data?.error || 'Could not extract the supplier image.');
      return;
    }
    setKnowledgeForm((current) => ({ ...current, content: data.extractedText }));
    clearSupplierImage();
    setMessage('List extracted. Review every model, number, price and availability before saving it to shared memory.');
  }

  async function saveKnowledge(event) {
    event.preventDefault();
    setBusy(true); setError(''); setMessage('');
    const { error: saveError } = await supabase.rpc('admin_save_assistant_knowledge_v45', {
      p_entry: {
        id: knowledgeForm.id || null,
        supplier_name: knowledgeForm.supplier_name.trim(),
        title: knowledgeForm.title.trim(),
        content: knowledgeForm.content.trim(),
        tags: knowledgeForm.tags.split(',').map((tag) => tag.trim()).filter(Boolean),
        is_active: !!knowledgeForm.is_active
      }
    });
    setBusy(false);
    if (saveError) { setError(saveError.message); return; }
    setKnowledgeForm(emptyKnowledge);
    clearSupplierImage();
    setMessage('Supplier knowledge saved and available to permitted staff.');
    loadAssistantAdmin();
  }

  function editKnowledge(entry) {
    setKnowledgeForm({
      id: entry.id,
      supplier_name: entry.supplier_name || '',
      title: entry.title || '',
      content: entry.content || '',
      tags: (entry.tags || []).join(', '),
      is_active: entry.is_active !== false
    });
    setMessage(''); setError(''); clearSupplierImage();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function deleteKnowledge(entry) {
    if (!window.confirm(`Delete “${entry.title}” from assistant memory?`)) return;
    const { error: deleteError } = await supabase.rpc('admin_delete_assistant_knowledge_v45', { p_entry_id: entry.id });
    if (deleteError) { setError(deleteError.message); return; }
    if (knowledgeForm.id === entry.id) setKnowledgeForm(emptyKnowledge);
    setMessage('Supplier knowledge deleted.');
    loadAssistantAdmin();
  }

  async function savePosGuide(event) {
    event.preventDefault();
    setBusy(true); setError(''); setMessage('');
    const { error: saveError } = await supabase.rpc('admin_save_pos_guide_v59', {
      p_entry: {
        id: guideForm.id || null,
        topic: guideForm.topic.trim(),
        area: guideForm.area.trim() || 'General',
        keywords: guideForm.keywords.split(',').map((keyword) => keyword.trim()).filter(Boolean),
        content: guideForm.content.trim(),
        is_active: !!guideForm.is_active
      }
    });
    setBusy(false);
    if (saveError) { setError(saveError.message); return; }
    setGuideForm(emptyGuide);
    setMessage('POS staff guide saved. The assistant can now use it for how-to questions.');
    loadAssistantAdmin();
  }

  function editPosGuide(entry) {
    setGuideForm({
      id: entry.id,
      topic: entry.topic || '',
      area: entry.area || 'General',
      keywords: (entry.keywords || []).join(', '),
      content: entry.content || '',
      is_active: entry.is_active !== false
    });
    setMessage(''); setError('');
    document.querySelector('.assistant-pos-guide-form')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  async function deletePosGuide(entry) {
    if (!window.confirm(`Delete “${entry.topic}” from the POS staff handbook?`)) return;
    const { error: deleteError } = await supabase.rpc('admin_delete_pos_guide_v59', { p_entry_id: entry.id });
    if (deleteError) { setError(deleteError.message); return; }
    if (guideForm.id === entry.id) setGuideForm(emptyGuide);
    setMessage('POS staff guide deleted.');
    loadAssistantAdmin();
  }

  return <section className="page-section assistant-settings-page">
    <div className="page-actions settings-page-heading"><div><h3>AI Assistant Settings</h3><p>Manage the POS staff handbook, shared supplier memory, answer language, voice playback and bounded conversation history.</p></div></div>
    {error && <div className="error-box">{error}</div>}
    {message && <div className="notice success">{message}</div>}

    <form className="panel-card assistant-preferences-form" onSubmit={saveAssistantSettings}>
      <div className="section-title-row"><div><h3>Behavior and storage</h3><p>These defaults apply to every permitted staff member.</p></div><button className="primary-button" disabled={busy}>{busy ? 'Saving...' : 'Save AI Settings'}</button></div>
      <div className="assistant-settings-grid">
        <label>Default answer language<select value={settings.default_language} onChange={(event) => setSettings({ ...settings, default_language: event.target.value })}><option value="en">English</option><option value="ta">Tamil · தமிழ்</option></select></label>
        <label>Answer length<select value={settings.response_style} onChange={(event) => setSettings({ ...settings, response_style: event.target.value })}><option value="brief">Very brief</option><option value="concise">Concise</option><option value="detailed">More detailed</option></select></label>
        <label>Keep conversations for<input type="number" min="1" max="90" step="1" disabled={!settings.save_conversations} value={settings.conversation_retention_days} onChange={(event) => setSettings({ ...settings, conversation_retention_days: event.target.value })} /><small>1–90 days</small></label>
        <label>Maximum per staff<input type="number" min="1" max="20" step="1" disabled={!settings.save_conversations} value={settings.max_conversations_per_staff} onChange={(event) => setSettings({ ...settings, max_conversations_per_staff: event.target.value })} /><small>Each conversation keeps at most 30 text messages.</small></label>
      </div>
      <label className="settings-toggle-row"><input type="checkbox" checked={!!settings.save_conversations} onChange={(event) => setSettings({ ...settings, save_conversations: event.target.checked })} /><span><strong>Save bounded conversation history</strong><small>Only text and matched product references are stored. Turning this off deletes saved conversations.</small></span></label>
      <label className="settings-toggle-row"><input type="checkbox" checked={!!settings.auto_speak_answers} onChange={(event) => setSettings({ ...settings, auto_speak_answers: event.target.checked })} /><span><strong>Read answers aloud automatically</strong><small>Uses the device browser voice. Staff can still tap Read aloud when this is off.</small></span></label>
      <label className="assistant-custom-instructions">Shop answer preferences<textarea maxLength={2000} value={settings.custom_instructions} onChange={(event) => setSettings({ ...settings, custom_instructions: event.target.value })} placeholder="Example: When asked for a battery, return the supplier model first, then only the essential checks." /><small>{settings.custom_instructions.length}/2000 · Safety and database access rules always take priority.</small></label>
    </form>

    <form className="panel-card assistant-knowledge-form assistant-pos-guide-form" onSubmit={savePosGuide}>
      <div className="section-title-row"><div><h3>{guideForm.id ? 'Edit POS staff guide' : 'Add POS staff guide'}</h3><p>Teach the assistant the exact page, button names, steps, and effects for a shop procedure. It uses these guides for staff training without receiving source-code access.</p></div>{guideForm.id && <button type="button" className="secondary-button" onClick={() => setGuideForm(emptyGuide)}>New Guide</button>}</div>
      <div className="assistant-knowledge-header"><label>Question / topic<input value={guideForm.topic} onChange={(event) => setGuideForm({ ...guideForm, topic: event.target.value })} placeholder="Example: Exchange an item from an invoice" required /></label><label>POS area<input value={guideForm.area} onChange={(event) => setGuideForm({ ...guideForm, area: event.target.value })} placeholder="POS, Documents, Delivery Orders…" required /></label><label>Matching words<input value={guideForm.keywords} onChange={(event) => setGuideForm({ ...guideForm, keywords: event.target.value })} placeholder="exchange, return, original invoice" /></label></div>
      <label>Staff instructions<textarea className="assistant-knowledge-content" maxLength={12000} value={guideForm.content} onChange={(event) => setGuideForm({ ...guideForm, content: event.target.value })} placeholder={'Use exact visible names and numbered steps.\n1. Open POS and choose Return.\n2. Search for the original invoice…'} required /><small>{guideForm.content.length}/12000 · Include important effects on stock, payment, balances, or status.</small></label>
      <div className="assistant-knowledge-save"><label className="checkbox-label"><input type="checkbox" checked={guideForm.is_active} onChange={(event) => setGuideForm({ ...guideForm, is_active: event.target.checked })} /> Available for staff how-to answers</label><button className="primary-button" disabled={busy}>{busy ? 'Saving...' : 'Save Staff Guide'}</button></div>
    </form>

    <div className="panel-card assistant-knowledge-list"><div className="section-title-row"><div><h3>POS staff handbook</h3><p>{posGuides.length}/100 guides. Seeded guides can be edited whenever the app workflow changes.</p></div></div><div className="table-wrap"><table><thead><tr><th>Area</th><th>Topic</th><th>Matching words</th><th>Updated</th><th>Status</th><th>Actions</th></tr></thead><tbody>{posGuides.map((entry) => <tr key={entry.id}><td><strong>{entry.area}</strong></td><td>{entry.topic}<small className="assistant-knowledge-preview">{entry.content}</small></td><td>{(entry.keywords || []).join(', ') || '-'}</td><td>{fmtDate(entry.updated_at)}</td><td><span className={entry.is_active ? 'status-pill active' : 'status-pill inactive'}>{entry.is_active ? 'Active' : 'Hidden'}</span></td><td><button type="button" className="small-button" onClick={() => editPosGuide(entry)}>Edit</button><button type="button" className="small-button danger" onClick={() => deletePosGuide(entry)}>Delete</button></td></tr>)}{!posGuides.length && <EmptyRow colSpan={6} text="No POS staff guides saved yet." />}</tbody></table></div></div>

    <form className="panel-card assistant-knowledge-form" onSubmit={saveKnowledge}>
      <div className="section-title-row"><div><h3>{knowledgeForm.id ? 'Edit supplier memory' : 'Add supplier list to memory'}</h3><p>Paste a list or extract it from a WhatsApp/photo screenshot. The app discards the image after extraction; do not submit customer or confidential information to unpaid Gemini.</p></div>{knowledgeForm.id && <button type="button" className="secondary-button" onClick={() => setKnowledgeForm(emptyKnowledge)}>New Entry</button>}</div>
      <div className="assistant-knowledge-header"><label>Supplier name<input value={knowledgeForm.supplier_name} onChange={(event) => setKnowledgeForm({ ...knowledgeForm, supplier_name: event.target.value })} placeholder="Example: ABC Laptop Parts" required /></label><label>List title / date<input value={knowledgeForm.title} onChange={(event) => setKnowledgeForm({ ...knowledgeForm, title: event.target.value })} placeholder="Battery availability · August 2026" required /></label><label>Search tags<input value={knowledgeForm.tags} onChange={(event) => setKnowledgeForm({ ...knowledgeForm, tags: event.target.value })} placeholder="battery, Dell, HP" /></label></div>
      <div className="assistant-knowledge-import"><label className="secondary-button tech-photo-button">Choose List Image<input ref={sourceFileRef} type="file" accept="image/jpeg,image/png,image/webp" onChange={selectSupplierImage} /></label>{sourceImage && <><span>{sourceImage.name}</span><button type="button" className="secondary-button" disabled={extracting} onClick={extractSupplierList}>{extracting ? 'Reading with Gemini...' : 'Extract Text with Gemini'}</button><button type="button" className="small-button" onClick={clearSupplierImage}>Remove</button></>}</div>
      <label>Reviewed supplier information<textarea className="assistant-knowledge-content" maxLength={12000} value={knowledgeForm.content} onChange={(event) => setKnowledgeForm({ ...knowledgeForm, content: event.target.value })} placeholder={'One item per line, for example:\nWDX0R battery · Dell Latitude 5480/5490 · 11.4V · In stock · LKR ...'} required /><small>{knowledgeForm.content.length}/12000 · Check unclear model numbers before saving.</small></label>
      <div className="assistant-knowledge-save"><label className="checkbox-label"><input type="checkbox" checked={knowledgeForm.is_active} onChange={(event) => setKnowledgeForm({ ...knowledgeForm, is_active: event.target.checked })} /> Available to Tech Assistant</label><button className="primary-button" disabled={busy}>{busy ? 'Saving...' : 'Save to Shared Memory'}</button></div>
    </form>

    <div className="panel-card assistant-knowledge-list"><div className="section-title-row"><div><h3>Shared supplier knowledge</h3><p>{knowledge.length}/100 saved lists. These remain until an admin edits or removes them.</p></div></div><div className="table-wrap"><table><thead><tr><th>Supplier</th><th>List</th><th>Tags</th><th>Updated</th><th>Status</th><th>Actions</th></tr></thead><tbody>{knowledge.map((entry) => <tr key={entry.id}><td><strong>{entry.supplier_name}</strong></td><td>{entry.title}<small className="assistant-knowledge-preview">{entry.content}</small></td><td>{(entry.tags || []).join(', ') || '-'}</td><td>{fmtDate(entry.updated_at)}</td><td><span className={entry.is_active ? 'status-pill active' : 'status-pill inactive'}>{entry.is_active ? 'Active' : 'Hidden'}</span></td><td><button className="small-button" onClick={() => editKnowledge(entry)}>Edit</button><button className="small-button danger" onClick={() => deleteKnowledge(entry)}>Delete</button></td></tr>)}{!knowledge.length && <EmptyRow colSpan={6} text="No supplier lists saved yet." />}</tbody></table></div></div>
  </section>;
}


function PaymentTypesPage() {
  const [rows, setRows] = useState([]);
  const [quickIds, setQuickIds] = useState([]);
  const [form, setForm] = useState({ name: '', is_paid_method: true, affects_cashflow: true, account_kind: 'other', requires_cheque_details: false });
  const [editingId, setEditingId] = useState('');
  const [layoutSaving, setLayoutSaving] = useState(false);
  const [layoutDirty, setLayoutDirty] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  useEffect(() => { loadRows(); }, []);
  useRealtimeRefresh(['payment_methods'], loadRows);
  useRealtimeRefresh(['app_settings'], loadRows);

  async function loadRows() {
    setError('');
    const [methodResult, settingsResult] = await Promise.all([
      supabase.from('payment_methods').select('*').order('name'),
      fetchAppSettings().then((data) => ({ data, error: null })).catch((loadError) => ({ data: null, error: loadError }))
    ]);
    if (methodResult.error || settingsResult.error) setError((methodResult.error || settingsResult.error).message);
    else {
      setRows(sortPaymentMethods(methodResult.data || []));
      setQuickIds(Array.isArray(settingsResult.data?.pos_quick_payment_method_ids) ? settingsResult.data.pos_quick_payment_method_ids : []);
      setLayoutDirty(false);
    }
  }

  function movePaymentMethod(index, direction) {
    const nextIndex = index + direction;
    if (nextIndex < 0 || nextIndex >= rows.length) return;
    setRows((current) => {
      const next = [...current];
      [next[index], next[nextIndex]] = [next[nextIndex], next[index]];
      return next;
    });
    setLayoutDirty(true);
  }

  function toggleQuickMethod(row) {
    setError('');
    setQuickIds((current) => {
      if (current.includes(row.id)) {
        setLayoutDirty(true);
        return current.filter((id) => id !== row.id);
      }
      if (current.length >= 4) {
        setError('Choose up to four POS quick-payment buttons. The main Payment button is always shown separately.');
        return current;
      }
      setLayoutDirty(true);
      return [...current, row.id];
    });
  }

  async function savePaymentLayout() {
    setLayoutSaving(true); setError(''); setMessage('');
    const { error: saveError } = await supabase.rpc('admin_save_payment_layout_v78', {
      p_order: rows.map((row, index) => ({ id: row.id, display_order: (index + 1) * 10 })),
      p_quick_ids: rows.filter((row) => quickIds.includes(row.id)).map((row) => row.id)
    });
    setLayoutSaving(false);
    if (saveError) {
      setError(`${saveError.message}. Run migration 078_pos_payment_layout_walkin_refunds.sql in Supabase.`);
      return;
    }
    setMessage('Payment order and POS quick buttons saved for every device.');
    await loadRows();
  }

  function resetPaymentForm() {
    setForm({ name: '', is_paid_method: true, affects_cashflow: true, account_kind: 'other', requires_cheque_details: false });
    setEditingId('');
  }

  function editPayment(row) {
    setError('');
    setMessage('');
    setEditingId(row.id);
    setForm({
      name: row.name || '',
      is_paid_method: row.is_paid_method !== false,
      affects_cashflow: !!row.affects_cashflow,
      account_kind: row.account_kind || 'other',
      requires_cheque_details: !!row.requires_cheque_details
    });
  }

  async function savePayment(event) {
    event.preventDefault();
    setError('');
    setMessage('');
    const payload = {
      name: form.name.trim(),
      is_paid_method: form.is_paid_method,
      affects_cashflow: form.is_paid_method ? form.affects_cashflow : false,
      account_kind: form.requires_cheque_details ? 'bank' : form.is_paid_method ? form.account_kind : 'other',
      requires_cheque_details: !!form.requires_cheque_details
    };
    const query = editingId
      ? supabase.from('payment_methods').update(payload).eq('id', editingId)
      : supabase.from('payment_methods').insert({ ...payload, is_active: true });
    const { error: saveError } = await query;
    if (saveError) setError(saveError.message);
    else {
      setMessage(editingId ? `${payload.name} updated.` : `${payload.name} added.`);
      resetPaymentForm();
      await loadRows();
    }
  }

  async function toggleActive(row) {
    const { error: updateError } = await supabase.from('payment_methods').update({ is_active: !row.is_active }).eq('id', row.id);
    if (updateError) setError(updateError.message);
    else loadRows();
  }

  return (
    <section className="page-section two-column">
      <div className="panel-card form-card">
        <div className="section-title-row">
          <div><h3>{editingId ? 'Edit Payment Type' : 'Add Payment Type'}</h3><p>Paid methods settle the invoice now. Unpaid methods create customer due balance.</p></div>
          {editingId && <button type="button" className="secondary-button" onClick={resetPaymentForm}>Cancel edit</button>}
        </div>
        {error && <div className="error-box">{error}</div>}
        {message && <div className="notice success">{message}</div>}
        <form onSubmit={savePayment}>
          <label>Name</label>
          <input value={form.name} onFocus={selectAllText} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Example: QR Payment" required />

          <label>Payment status behavior</label>
          <select
            value={form.is_paid_method ? 'paid' : 'unpaid'}
            onChange={(e) => setForm({ ...form, is_paid_method: e.target.value === 'paid', affects_cashflow: e.target.value === 'paid' ? form.affects_cashflow : false })}
          >
            <option value="paid">Mark document as paid</option>
            <option value="unpaid">Mark document as unpaid / credit</option>
          </select>

          <label className="checkbox-label">
            <input
              type="checkbox"
              checked={form.affects_cashflow}
              disabled={!form.is_paid_method}
              onChange={(e) => setForm({ ...form, affects_cashflow: e.target.checked })}
            />
            Affects cash/bank cashflow
          </label>
          {form.is_paid_method && <><label>Payment account type</label><select value={form.account_kind} disabled={form.requires_cheque_details} onChange={(e) => setForm({ ...form, account_kind: e.target.value })}><option value="cash">Cash drawer</option><option value="bank">Bank account</option><option value="other">Other payment account</option></select><small className="muted-text">You can change this while editing. Any active paid payment type can be used for transfers; Affects Cashflow does not control transfer eligibility.</small></>}
          <label className="checkbox-label"><input type="checkbox" checked={form.requires_cheque_details} onChange={(e) => setForm({ ...form, requires_cheque_details: e.target.checked, is_paid_method: true, affects_cashflow: true, account_kind: e.target.checked ? 'bank' : form.account_kind })} /> Require cheque number and date</label>
          <button className="primary-button full-width">{editingId ? 'Save Changes' : 'Save'}</button>
        </form>
      </div>
      <div className="panel-card table-wrap">
        <div className="payment-layout-heading"><div><h3>Payment order & POS buttons</h3><p>Move methods into the order used throughout the app. Select up to four methods for the POS header.</p></div><button type="button" className="primary-button" disabled={!layoutDirty || layoutSaving} onClick={savePaymentLayout}>{layoutSaving ? 'Saving...' : 'Save Layout'}</button></div>
        <table>
          <thead><tr><th>Name</th><th>Order</th><th>POS quick</th><th>Paid/Unpaid</th><th>Account Type</th><th>Cheque details</th><th>Affects Cashflow</th><th>Active</th><th>Action</th><th aria-label="Edit"></th></tr></thead>
          <tbody>
            {rows.map((row, index) => (
              <tr key={row.id}>
                <td>{row.name}</td>
                <td><div className="payment-order-buttons"><button type="button" className="small-button" disabled={index === 0} title="Move up" onClick={() => movePaymentMethod(index, -1)}>↑</button><button type="button" className="small-button" disabled={index === rows.length - 1} title="Move down" onClick={() => movePaymentMethod(index, 1)}>↓</button></div></td>
                <td><label className="payment-quick-check"><input type="checkbox" disabled={!row.is_active || row.name.toLowerCase().includes('store credit')} checked={quickIds.includes(row.id)} onChange={() => toggleQuickMethod(row)} /><span>Show</span></label></td>
                <td>{row.is_paid_method === false ? 'Unpaid / Credit' : 'Paid'}</td>
                <td>{row.account_kind === 'cash' ? 'Cash drawer' : row.account_kind === 'bank' ? 'Bank account' : 'Other'}</td>
                <td>{row.requires_cheque_details ? 'Required' : '-'}</td>
                <td>{row.affects_cashflow ? 'Yes' : 'No'}</td>
                <td>{row.is_active ? 'Yes' : 'No'}</td>
                <td><button className="small-button" onClick={() => toggleActive(row)}>{row.is_active ? 'Disable' : 'Enable'}</button></td>
                <td><button type="button" className="small-button payment-edit-icon" aria-label={`Edit ${row.name}`} title={`Edit ${row.name}`} onClick={() => editPayment(row)}><NavigationIcon name="edit" /></button></td>
              </tr>
            ))}
            {rows.length === 0 && <EmptyRow colSpan={10} text="No payment types." />}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function UsersSecurityPage({ activeStaff, autoLockMinutes = 5, onAutoLockChanged } = {}) {
  const [staff, setStaff] = useState([]);
  const [devices, setDevices] = useState([]);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({ id: '', full_name: '', role: 'staff', is_active: true, permissions: { ...DEFAULT_STAFF_PERMISSIONS }, pin: '', confirmPin: '' });
  const [lockMinutes, setLockMinutes] = useState(autoLockMinutes);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  useEffect(() => { loadSecurityAdmin(); }, []);
  useEffect(() => setLockMinutes(autoLockMinutes), [autoLockMinutes]);

  async function loadSecurityAdmin() {
    setError('');
    const [staffRes, devicesRes] = await Promise.all([
      supabase.rpc('admin_list_staff_v38'),
      supabase.rpc('admin_list_trusted_devices_v38')
    ]);
    const loadError = staffRes.error || devicesRes.error;
    if (loadError) setError(`${loadError.message}. Run migrations 038 and 039 if they have not been applied.`);
    else { setStaff(staffRes.data || []); setDevices(devicesRes.data || []); }
  }

  function openNewStaff() {
    setForm({ id: '', full_name: '', role: 'staff', is_active: true, permissions: { ...DEFAULT_STAFF_PERMISSIONS }, pin: '', confirmPin: '' });
    setMessage(''); setError(''); setShowForm(true);
  }

  function openEditStaff(row) {
    setForm({ id: row.id, full_name: row.full_name, role: row.role, is_active: row.is_active, permissions: { ...DEFAULT_STAFF_PERMISSIONS, ...(row.permissions || {}) }, pin: '', confirmPin: '' });
    setMessage(''); setError(''); setShowForm(true);
  }

  async function saveStaff(event) {
    event.preventDefault();
    if (form.pin && form.pin !== form.confirmPin) { setError('PIN confirmation does not match.'); return; }
    if (!form.id && form.pin.length !== 4) { setError('Set a 4-digit PIN for the new user.'); return; }
    setBusy(true); setError(''); setMessage('');
    const { error: saveError } = await supabase.rpc('admin_save_staff_v38', {
      p_staff_id: form.id || null,
      p_full_name: form.full_name.trim(),
      p_role: form.role,
      p_permissions: form.role === 'admin' ? {} : form.permissions,
      p_pin: form.pin || null,
      p_is_active: form.is_active
    });
    setBusy(false);
    if (saveError) { setError(saveError.message); return; }
    setMessage(form.id ? `${form.full_name} updated.` : `${form.full_name} added.`);
    setShowForm(false);
    await loadSecurityAdmin();
  }

  async function setStaffActive(row, isActive) {
    if (!isActive && !window.confirm(`Deactivate ${row.full_name}? They will no longer be able to unlock the POS.`)) return;
    setBusy(true); setError(''); setMessage('');
    const { error: updateError } = await supabase.rpc('admin_save_staff_v38', {
      p_staff_id: row.id,
      p_full_name: row.full_name,
      p_role: row.role,
      p_permissions: row.permissions || {},
      p_pin: null,
      p_is_active: isActive
    });
    setBusy(false);
    if (updateError) setError(updateError.message);
    else { setMessage(`${row.full_name} ${isActive ? 'reactivated' : 'deactivated'}. Historical records are preserved.`); await loadSecurityAdmin(); }
  }

  async function saveAutoLock(event) {
    event.preventDefault();
    setBusy(true); setError(''); setMessage('');
    const { data, error: settingsError } = await supabase.rpc('admin_update_pos_security_v38', { p_auto_lock_minutes: Number(lockMinutes) });
    setBusy(false);
    if (settingsError) setError(settingsError.message);
    else { const minutes = Number(data?.auto_lock_minutes || lockMinutes); onAutoLockChanged?.(minutes); setMessage(`Auto-lock updated to ${minutes} minute${minutes === 1 ? '' : 's'}.`); }
  }

  async function setDeviceActive(device, isActive) {
    if (!isActive && !window.confirm(`Remove trust from ${device.device_name}? Any active PIN session on it will be locked.`)) return;
    setBusy(true); setError(''); setMessage('');
    const { error: deviceError } = await supabase.rpc('admin_set_trusted_device_active_v38', { p_device_id: device.id, p_is_active: isActive });
    setBusy(false);
    if (deviceError) setError(deviceError.message);
    else { setMessage(`${device.device_name} is now ${isActive ? 'trusted' : 'not trusted'}.`); await loadSecurityAdmin(); }
  }

  if (activeStaff?.role !== 'admin') return <FullScreenMessage title="Admin only" message="An admin PIN is required to manage users and security." />;

  return (
    <section className="page-section users-security-page">
      <div className="section-title-row"><div><h3>Users & Security</h3><p>Use one owner email login to trust a browser, then let each person unlock it using their own 4-digit PIN.</p></div><button className="primary-button" onClick={openNewStaff}>Add User</button></div>
      {message && <div className="notice success">{message}</div>}{error && <div className="error-box">{error}</div>}

      {showForm && <form className="panel-card staff-editor" onSubmit={saveStaff}>
        <div className="section-title-row"><div><h3>{form.id ? `Edit ${form.full_name}` : 'New User'}</h3><p>Changing a PIN is optional when editing. PINs must be unique and contain exactly four numbers.</p></div><button type="button" className="secondary-button" onClick={() => setShowForm(false)}>Close</button></div>
        <div className="staff-basic-grid">
          <label>Name<input autoFocus value={form.full_name} onChange={(e) => setForm({ ...form, full_name: e.target.value })} required /></label>
          <label>Access level<select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}><option value="staff">Staff · selected permissions</option><option value="admin">Admin · full access</option></select></label>
          <label>{form.id ? 'New PIN (optional)' : '4-digit PIN'}<input type="password" inputMode="numeric" pattern="[0-9]{4}" maxLength="4" value={form.pin} onChange={(e) => setForm({ ...form, pin: e.target.value.replace(/\D/g, '').slice(0, 4) })} required={!form.id} /></label>
          <label>Confirm PIN<input type="password" inputMode="numeric" pattern="[0-9]{4}" maxLength="4" value={form.confirmPin} onChange={(e) => setForm({ ...form, confirmPin: e.target.value.replace(/\D/g, '').slice(0, 4) })} required={!!form.pin} /></label>
          <label className="staff-active-check"><input type="checkbox" disabled={form.id === activeStaff?.id} checked={form.is_active} onChange={(e) => setForm({ ...form, is_active: e.target.checked })} /> Active user</label>
        </div>
        {form.role === 'admin' ? <div className="admin-access-note"><strong>Administrator</strong><span>Administrators always have every permission, including users, trusted devices, settings and backups.</span></div> : <div className="permission-groups">{STAFF_PERMISSION_GROUPS.map((group) => <fieldset key={group.label}><legend>{group.label}</legend>{group.items.map((permission) => <label key={permission.key} className="permission-option"><input type="checkbox" checked={form.permissions[permission.key] === true} onChange={(e) => setForm({ ...form, permissions: { ...form.permissions, [permission.key]: e.target.checked } })} /><span><strong>{permission.label}</strong><small>{permission.default ? 'Suitable for normal staff' : 'Sensitive access'}</small></span></label>)}</fieldset>)}</div>}
        <div className="modal-actions"><button type="button" className="secondary-button" onClick={() => setShowForm(false)}>Cancel</button><button className="primary-button" disabled={busy}>{busy ? 'Saving...' : 'Save User'}</button></div>
      </form>}

      <div className="panel-card">
        <div className="section-title-row"><div><h3>Users</h3><p>Deactivate former staff instead of deleting them so invoices keep the correct operator name.</p></div></div>
        <div className="table-wrap"><table><thead><tr><th>Name</th><th>Level</th><th>PIN</th><th>Email identity</th><th>Status</th><th>Actions</th></tr></thead><tbody>
          {staff.map((row) => <tr key={row.id}><td><strong>{row.full_name}</strong>{row.id === activeStaff?.id && <small className="current-user-label">Currently active</small>}</td><td>{row.role === 'admin' ? 'Admin' : 'Staff'}</td><td>{row.has_pin ? 'Set' : 'Not set'}</td><td>{row.auth_email || 'PIN only'}</td><td><span className={row.is_active ? 'status-pill active' : 'status-pill inactive'}>{row.is_active ? 'Active' : 'Inactive'}</span></td><td><button className="small-button" onClick={() => openEditStaff(row)}>Edit</button><button className={row.is_active ? 'small-button danger' : 'small-button'} disabled={busy || row.id === activeStaff?.id} title={row.id === activeStaff?.id ? 'Switch to another admin before deactivating this user' : ''} onClick={() => setStaffActive(row, !row.is_active)}>{row.is_active ? 'Deactivate' : 'Reactivate'}</button></td></tr>)}
          {!staff.length && <EmptyRow colSpan={6} text="No users found." />}
        </tbody></table></div>
      </div>

      <div className="security-admin-grid">
        <form className="panel-card auto-lock-card" onSubmit={saveAutoLock}><h3>Automatic lock</h3><p>Lock the staff session after no clicks, typing or touch activity. The email session stays signed in because this is a trusted device.</p><label>Inactive for<input type="number" min="1" max="120" value={lockMinutes} onChange={(e) => setLockMinutes(e.target.value)} /><span>minutes</span></label><button className="primary-button" disabled={busy}>Save Auto-lock</button></form>
        <div className="panel-card trusted-devices-card"><h3>Trusted devices</h3><p>A removed device must be authorized again using the linked owner email and password.</p><div className="trusted-device-list">{devices.map((device) => <div key={device.id} className="trusted-device-row"><div><strong>{device.device_name}</strong><small>Last used {new Date(device.last_seen_at).toLocaleString('en-LK')}</small></div><span className={device.is_active ? 'status-pill active' : 'status-pill inactive'}>{device.is_active ? 'Trusted' : 'Removed'}</span><button className="small-button" disabled={busy} onClick={() => setDeviceActive(device, !device.is_active)}>{device.is_active ? 'Remove trust' : 'Trust again'}</button></div>)}{!devices.length && <div className="muted-box">No trusted devices.</div>}</div></div>
      </div>
    </section>
  );
}

function MyCompanyPage() {
  const [form, setForm] = useState(DEFAULT_COMPANY_SETTINGS);
  const [logoFile, setLogoFile] = useState(null);
  const [logoPreview, setLogoPreview] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    fetchCompanySettings()
      .then((settings) => { if (active) setForm(settings); })
      .catch((loadError) => { if (active) setError(`${loadError.message}. Run migration 030_company_branding_a5_printing.sql if it has not been applied.`); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  useEffect(() => () => {
    if (logoPreview.startsWith('blob:')) URL.revokeObjectURL(logoPreview);
  }, [logoPreview]);

  function chooseLogo(event) {
    const file = event.target.files?.[0] || null;
    setError('');
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setError('Logo must be a PNG, JPG, or WebP image.');
      event.target.value = '';
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setError('Logo must be smaller than 5 MB.');
      event.target.value = '';
      return;
    }
    if (logoPreview.startsWith('blob:')) URL.revokeObjectURL(logoPreview);
    setLogoFile(file);
    setLogoPreview(URL.createObjectURL(file));
  }

  async function saveCompanySettings(event) {
    event.preventDefault();
    setSaving(true);
    setError('');
    setMessage('');
    try {
      let logoPath = form.logo_path || null;
      if (logoFile) {
        logoPath = 'branding/shop-logo';
        const { error: uploadError } = await supabase.storage.from('company-assets').upload(logoPath, logoFile, {
          upsert: true,
          contentType: logoFile.type,
          cacheControl: '3600'
        });
        if (uploadError) throw uploadError;
      }
      const payload = {
        id: true,
        shop_name: String(form.shop_name || '').trim() || 'Computer Shop',
        phone: String(form.phone || '').trim() || null,
        address: String(form.address || '').trim() || null,
        email: String(form.email || '').trim() || null,
        registration_no: String(form.registration_no || '').trim() || null,
        header_subtitle: String(form.header_subtitle || '').trim() || null,
        currency: 'LKR',
        invoice_footer: String(form.invoice_footer || '').trim() || null,
        logo_path: logoPath,
        paper_size: form.paper_size || 'A5',
        page_margin_mm: Math.min(Math.max(numberValue(form.page_margin_mm, 8), 4), 20),
        show_item_code: form.show_item_code !== false,
        show_serial_number: !!form.show_serial_number,
        show_warranty: !!form.show_warranty,
        show_payment_movements: !!form.show_payment_movements,
        updated_at: businessNow().toISOString()
      };
      const { data, error: saveError } = await supabase.from('company_settings').upsert(payload).select('*').single();
      if (saveError) throw saveError;
      setForm({ ...DEFAULT_COMPANY_SETTINGS, ...data });
      setLogoFile(null);
      setLogoPreview('');
      setMessage('Company details and A5 print settings saved.');
    } catch (saveError) {
      setError(saveError.message || String(saveError));
    } finally {
      setSaving(false);
    }
  }

  const visibleLogo = logoPreview || companyLogoUrl(form);

  return (
    <section className="page-section company-settings-page">
      <div className="page-actions"><div><h3>Company &amp; Printing</h3><p>These details appear on invoices, quotations, purchases, and COD package bills.</p></div></div>
      {error && <div className="error-box">{error}</div>}
      {message && <div className="notice success">{message}</div>}
      {loading ? <div className="panel-card">Loading company settings...</div> : <form onSubmit={saveCompanySettings}>
        <div className="company-settings-layout">
          <div className="company-settings-fields">
            <div className="panel-card form-card company-form-card">
              <h3>Company Header</h3>
              <div className="company-logo-editor">
                <div className="company-logo-preview">{visibleLogo ? <img src={visibleLogo} alt="Company logo preview" /> : <span>LOGO</span>}</div>
                <label className="company-logo-upload">Logo image<input type="file" accept="image/png,image/jpeg,image/webp" onChange={chooseLogo} /><small>PNG, JPG, or WebP. Maximum 5 MB.</small></label>
              </div>
              <div className="company-form-grid">
                <label>Shop name<input value={form.shop_name || ''} onChange={(e) => setForm({ ...form, shop_name: e.target.value })} required /></label>
                <label>Header subtitle<input value={form.header_subtitle || ''} onChange={(e) => setForm({ ...form, header_subtitle: e.target.value })} placeholder="Sales · Repairs · Accessories" /></label>
                <label>Phone<input value={form.phone || ''} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></label>
                <label>Email<input type="email" value={form.email || ''} onChange={(e) => setForm({ ...form, email: e.target.value })} /></label>
                <label>Business registration optional<input value={form.registration_no || ''} onChange={(e) => setForm({ ...form, registration_no: e.target.value })} /></label>
                <label>Currency<input value="LKR" readOnly /></label>
                <label className="wide-field">Address<textarea value={form.address || ''} onChange={(e) => setForm({ ...form, address: e.target.value })} /></label>
              </div>
            </div>

            <div className="panel-card form-card company-form-card">
              <h3>Document Options</h3>
              <div className="company-form-grid">
                <label>Paper size<select value={form.paper_size || 'A5'} onChange={(e) => setForm({ ...form, paper_size: e.target.value })}><option value="A5">A5 portrait</option><option value="A4">A4 portrait</option></select></label>
                <label>Page margin (mm)<input type="number" min="4" max="20" step="1" value={form.page_margin_mm ?? 8} onChange={(e) => setForm({ ...form, page_margin_mm: e.target.value })} /></label>
                <label className="wide-field">Invoice footer / warranty terms<textarea value={form.invoice_footer || ''} onChange={(e) => setForm({ ...form, invoice_footer: e.target.value })} placeholder="Thank you, warranty terms, return policy..." /></label>
              </div>
              <div className="company-print-checks">
                <label className="checkbox-label"><input type="checkbox" checked={form.show_item_code !== false} onChange={(e) => setForm({ ...form, show_item_code: e.target.checked })} /> Show item code</label>
                <label className="checkbox-label"><input type="checkbox" checked={!!form.show_serial_number} onChange={(e) => setForm({ ...form, show_serial_number: e.target.checked })} /> Show serial number when available</label>
                <label className="checkbox-label"><input type="checkbox" checked={!!form.show_warranty} onChange={(e) => setForm({ ...form, show_warranty: e.target.checked })} /> Show warranty when available</label>
                <label className="checkbox-label"><input type="checkbox" checked={!!form.show_payment_movements} onChange={(e) => setForm({ ...form, show_payment_movements: e.target.checked })} /> Show payment movements</label>
              </div>
            </div>
          </div>

          <div className="panel-card company-print-preview-card">
            <div className={`company-paper-preview ${form.paper_size === 'A4' ? 'a4' : 'a5'}`}>
              <div className="company-paper-header">{visibleLogo && <img src={visibleLogo} alt="" />}<div><strong>{form.shop_name || 'Computer Shop'}</strong><span>{form.header_subtitle || 'Document header preview'}</span></div></div>
              <div className="company-paper-rule" />
              <div className="company-paper-title"><b>SALES INVOICE</b><span>INV-000001</span></div>
              <div className="company-paper-meta"><i /><i /><i /><i /></div>
              <div className="company-paper-table"><i /><i /><i /><i /><i /></div>
              <div className="company-paper-total" />
              <small>{form.invoice_footer || 'Invoice footer will appear here.'}</small>
            </div>
            <p>A5 portrait preview. The browser print dialog can print to paper or save the same layout as PDF.</p>
          </div>
        </div>
        <div className="company-save-bar"><button className="primary-button" disabled={saving}>{saving ? 'Saving...' : 'Save Company & Print Settings'}</button></div>
      </form>}
    </section>
  );
}

function formatBackupSize(bytes) {
  const value = Number(bytes || 0);
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / (1024 * 1024)).toFixed(1)} MB`;
}

function BackupsPage() {
  const [backups, setBackups] = useState([]);
  const [selectedId, setSelectedId] = useState('');
  const [restoreText, setRestoreText] = useState('');
  const [resetText, setResetText] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [restoreComplete, setRestoreComplete] = useState(null);
  const [resetComplete, setResetComplete] = useState(null);

  const selected = backups.find((backup) => backup.id === selectedId) || backups[0] || null;
  const latestDaily = backups.find((backup) => backup.backup_type === 'daily') || null;

  useEffect(() => { loadBackups(); }, []);

  async function loadBackups() {
    setLoading(true);
    setError('');
    try {
      const { error: ensureError } = await supabase.rpc('ensure_daily_app_backup_v31');
      if (ensureError) throw ensureError;
      const { data, error: listError } = await supabase
        .from('app_backups')
        .select('id, backup_date, backup_type, status, schema_version, row_counts, snapshot_size_bytes, notes, created_at, restored_at')
        .order('created_at', { ascending: false })
        .limit(365);
      if (listError) throw listError;
      setBackups(data || []);
      setSelectedId((current) => (data || []).some((row) => row.id === current) ? current : data?.[0]?.id || '');
    } catch (loadError) {
      setError(`${loadError.message || String(loadError)}. Run migration 031_daily_backups_party_rules.sql in Supabase if it has not been applied.`);
    } finally {
      setLoading(false);
    }
  }

  async function createManualBackup() {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const { error: backupError } = await supabase.rpc('create_app_backup_v31', {
        p_backup_type: 'manual',
        p_notes: 'Manual backup from Backups & Restore'
      });
      if (backupError) throw backupError;
      setMessage('Manual backup created successfully.');
      await loadBackups();
    } catch (backupError) {
      setError(backupError.message || String(backupError));
    } finally {
      setBusy(false);
    }
  }

  async function downloadBackup() {
    if (!selected) return;
    setBusy(true);
    setError('');
    try {
      const { data, error: downloadError } = await supabase
        .from('app_backups')
        .select('id, backup_date, backup_type, schema_version, row_counts, snapshot, created_at')
        .eq('id', selected.id)
        .single();
      if (downloadError) throw downloadError;
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `shop-pos-backup-${data.backup_date}-${data.id.slice(0, 8)}.json`;
      link.click();
      URL.revokeObjectURL(url);
      setMessage(`Backup downloaded: ${link.download}`);
    } catch (downloadError) {
      setError(downloadError.message || String(downloadError));
    } finally {
      setBusy(false);
    }
  }

  async function restoreBackup() {
    if (!selected || restoreText !== 'RESTORE') return;
    if (!window.confirm(`Restore all shop data to the snapshot from ${fmtDate(selected.created_at)}? Current data will first be saved as a safety backup.`)) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const { data, error: restoreError } = await supabase.rpc('restore_app_backup_v31', { p_backup_id: selected.id });
      if (restoreError) throw restoreError;
      setRestoreComplete(data || { restored_backup_id: selected.id });
      setRestoreText('');
      setMessage('Restore completed. Reload the app before continuing work.');
      await loadBackups();
    } catch (restoreError) {
      setError(restoreError.message || String(restoreError));
    } finally {
      setBusy(false);
    }
  }

  async function resetShopData() {
    if (resetText !== 'RESET SHOP DATA') return;
    if (!window.confirm('Start fresh now? Products, stock, customers, suppliers, documents, cashflow, warranties and order history will be cleared. Staff accounts, PINs and settings will stay. A safety backup is created first.')) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const { data, error: resetError } = await supabase.rpc('admin_reset_business_data_v62', {
        p_confirmation: resetText
      });
      if (resetError) throw resetError;
      setResetComplete(data || {});
      setResetText('');
      setMessage('Shop business data was cleared. Administrator accounts and settings were preserved.');
      await loadBackups();
    } catch (resetError) {
      const resetMessage = resetError.message || String(resetError);
      const migrationMissing = /admin_reset_business_data_v62|schema cache|could not find the function/i.test(resetMessage);
      setError(migrationMissing
        ? `${resetMessage}. Run migration 062_start_fresh_and_aronium_imports.sql in Supabase, then reload this page.`
        : resetMessage);
    } finally {
      setBusy(false);
    }
  }

  const counts = selected?.row_counts || {};

  return (
    <section className="page-section backups-page">
      <div className="page-actions backup-page-heading">
        <div><h3>Backups &amp; Restore</h3><p>Daily snapshots preserve products, stock, documents, payments, parties, settings, and PC assemblies.</p></div>
        <button className="primary-button" disabled={busy} onClick={createManualBackup}>{busy ? 'Working...' : 'Create Backup Now'}</button>
      </div>

      {error && <div className="error-box">{error}</div>}
      {message && <div className="notice success">{message}</div>}

      <div className="backup-status-grid">
        <div className="panel-card backup-status-card healthy"><span>Automatic backup</span><strong>{latestDaily ? 'Active' : loading ? 'Checking…' : 'Waiting for first backup'}</strong><small>Scheduled for 12:00 AM Sri Lanka time, with app-open fallback.</small></div>
        <div className="panel-card backup-status-card"><span>Latest daily snapshot</span><strong>{latestDaily ? new Date(latestDaily.created_at).toLocaleString('en-LK') : '—'}</strong><small>{latestDaily ? `${formatBackupSize(latestDaily.snapshot_size_bytes)} · ${latestDaily.row_counts?.documents || 0} documents` : 'No daily snapshot found yet.'}</small></div>
        <div className="panel-card backup-status-card"><span>Stored snapshots</span><strong>{backups.length}</strong><small>Manual and pre-restore safety snapshots are kept separately.</small></div>
      </div>

      <div className="backup-layout">
        <div className="panel-card backup-list-card">
          <div className="section-title-row"><div><h3>Available restore points</h3><p>Select the exact date and time you want to inspect or restore.</p></div><button className="secondary-button" disabled={loading || busy} onClick={loadBackups}>Refresh</button></div>
          <div className="table-wrap backup-table-wrap">
            <table>
              <thead><tr><th>Date &amp; time</th><th>Type</th><th>Documents</th><th>Size</th><th>Status</th></tr></thead>
              <tbody>
                {backups.map((backup) => <tr key={backup.id} className={selected?.id === backup.id ? 'selected-row' : ''} onClick={() => { setSelectedId(backup.id); setRestoreText(''); }}>
                  <td><strong>{new Date(backup.created_at).toLocaleDateString('en-LK')}</strong><small>{new Date(backup.created_at).toLocaleTimeString('en-LK')}</small></td>
                  <td><span className={`backup-type-badge ${backup.backup_type}`}>{backup.backup_type === 'pre_restore' ? 'Safety' : backup.backup_type}</span></td>
                  <td>{backup.row_counts?.documents || 0}</td>
                  <td>{formatBackupSize(backup.snapshot_size_bytes)}</td>
                  <td>{backup.status === 'restored' ? 'Used to restore' : 'Ready'}</td>
                </tr>)}
                {!loading && backups.length === 0 && <EmptyRow colSpan={5} text="No backups yet." />}
              </tbody>
            </table>
          </div>
        </div>

        <div className="panel-card backup-detail-card">
          {selected ? <>
            <div><span className={`backup-type-badge ${selected.backup_type}`}>{selected.backup_type === 'pre_restore' ? 'Safety backup' : `${selected.backup_type} backup`}</span><h3>{new Date(selected.created_at).toLocaleString('en-LK')}</h3><p>{selected.notes || 'Shop data snapshot'}</p></div>
            <div className="backup-count-grid">
              <StatCard label="Products" value={counts.products || 0} />
              <StatCard label="Documents" value={counts.documents || 0} />
              <StatCard label="Document items" value={counts.document_items || 0} />
              <StatCard label="Stock movements" value={counts.stock_movements || 0} />
              <StatCard label="Customers" value={counts.customers || 0} />
              <StatCard label="Suppliers" value={counts.suppliers || 0} />
            </div>
            <button className="secondary-button backup-download-button" disabled={busy} onClick={downloadBackup}>Download JSON Copy</button>
            <div className="backup-restore-zone">
              <strong>Restore this snapshot</strong>
              <p>This replaces the current shop data with the selected point in time. A safety backup of the current data is created automatically first.</p>
              <label>Type RESTORE to enable<input value={restoreText} onChange={(e) => setRestoreText(e.target.value)} placeholder="RESTORE" autoComplete="off" /></label>
              <button className="danger-button" disabled={busy || restoreText !== 'RESTORE'} onClick={restoreBackup}>{busy ? 'Restoring…' : 'Restore Selected Backup'}</button>
            </div>
          </> : <div className="muted-box">Select a backup to view its details.</div>}
        </div>
      </div>

      <div className="panel-card backup-reset-zone">
        <div className="backup-reset-copy">
          <span className="backup-reset-eyebrow">Admin only · irreversible without restoring the backup</span>
          <h3>Start Fresh</h3>
          <p>Use this once when you are ready to remove testing records and begin using the shop with clean business data. The database creates a manual safety backup immediately before clearing anything. Requires migration 062.</p>
          <div className="backup-reset-lists">
            <div><strong>Cleared</strong><span>Products, categories and stock</span><span>Customers and suppliers</span><span>Documents, jobs, COD and cashflow</span><span>Online orders, warranties and accounting activity</span><span>Saved assistant conversations</span></div>
            <div><strong>Preserved</strong><span>All admin and staff accounts</span><span>PINs, trusted devices and permissions</span><span>Company, printing and application settings</span><span>Payment types and bank setup</span><span>Store settings and assistant supplier knowledge</span></div>
          </div>
        </div>
        <div className="backup-reset-confirm">
          <strong>Confirm the clean start</strong>
          <p>Type <b>RESET SHOP DATA</b> exactly. The active user must be an administrator, and the reset will stop if no active admin exists.</p>
          <label>Confirmation phrase<input value={resetText} onChange={(event) => setResetText(event.target.value)} placeholder="RESET SHOP DATA" autoComplete="off" /></label>
          <button className="danger-button" disabled={busy || resetText !== 'RESET SHOP DATA'} onClick={resetShopData}>{busy ? 'Working…' : 'Create Backup & Start Fresh'}</button>
        </div>
      </div>

      <div className="backup-safety-note"><strong>Important:</strong> These are logical backups stored inside the same Supabase project. Download periodic JSON copies and keep Supabase managed backups enabled for protection if the whole project is lost. Start Fresh removes storefront image links but deliberately leaves uploaded image files in Supabase Storage so a safety restore can use them again.</div>

      {restoreComplete && <div className="modal-backdrop"><div className="modal-card restore-complete-modal"><div className="pos-save-success-icon">✓</div><h3>Restore complete</h3><p>The database now matches the selected backup. Reload so every screen reads the restored data.</p><button className="primary-button" onClick={() => window.location.reload()}>Reload App Now</button></div></div>}
      {resetComplete && <div className="modal-backdrop"><div className="modal-card restore-complete-modal"><div className="pos-save-success-icon">✓</div><h3>Shop data cleared</h3><p>The clean database is ready. {resetComplete.active_admins_preserved || 1} active administrator account{Number(resetComplete.active_admins_preserved || 1) === 1 ? '' : 's'} and all settings were preserved. Reload before adding the current product list.</p><button className="primary-button" onClick={() => window.location.reload()}>Reload Clean App</button></div></div>}
    </section>
  );
}

function FilterInput({ label, value, onChange, placeholder = '' }) {
  return (
    <label>
      {label}
      <input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} />
    </label>
  );
}

function SplitTables({ titleA, tableA, footerA = null, titleB, tableB }) {
  return (
    <div className="split-tables">
      <div className="split-panel">
        <h3>{titleA}</h3>
        <div className="table-wrap large-table">{tableA}</div>
        {footerA}
      </div>
      <div className="split-divider">•••</div>
      <div className="split-panel">
        <h3>{titleB}</h3>
        <div className="table-wrap item-table">{tableB}</div>
      </div>
    </div>
  );
}

function StatCard({ label, value, detail = '', className = '' }) {
  return (
    <div className={`stat-card ${className}`.trim()}>
      <p>{label}</p>
      <strong>{value}</strong>
      {detail && <small className="stat-card-detail">{detail}</small>}
    </div>
  );
}

function SummaryLine({ label, value, strong }) {
  return (
    <div className={strong ? 'summary-line strong' : 'summary-line'}>
      <span>{label}</span>
      <span>{value}</span>
    </div>
  );
}

function EmptyRow({ colSpan, text }) {
  return <tr><td colSpan={colSpan} className="empty-cell">{text}</td></tr>;
}

function FullScreenMessage({ title, message }) {
  return (
    <div className="auth-screen">
      <div className="auth-card">
        <h1>{title}</h1>
        <p>{message}</p>
      </div>
    </div>
  );
}

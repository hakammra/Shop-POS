import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { supabase } from '../lib/supabaseClient';
import { createLatestRequest, filterCustomers } from '../lib/catalogSearch';

export default function CustomerPicker({ value, customers, onSelect }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const requests = useRef(null);
  const input = useRef(null);
  const trigger = useRef(null);
  if (!requests.current) requests.current = createLatestRequest();
  const selected = customers.find((row) => row.id === value);

  useEffect(() => {
    if (!open) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = previousOverflow; trigger.current?.focus(); };
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const request = requests.current.start();
    setLoading(true); setError('');
    const timer = window.setTimeout(async () => {
      try {
        const { data, error: searchError } = await supabase.rpc('search_pos_customers_v90', { p_query: query }).abortSignal(request.signal);
        if (!request.isCurrent()) return;
        if (searchError) throw searchError;
        setRows(data || []); setLoading(false);
      } catch (searchError) {
        if (!request.isCurrent()) return;
        setRows(filterCustomers(customers, query)); setLoading(false);
        setError(/search_pos_customers_v90|schema cache/i.test(searchError.message || '')
          ? 'Showing loaded customers. Run migration 090 to search all customers.' : searchError.message);
      }
    }, 160);
    return () => { window.clearTimeout(timer); requests.current.cancel(); };
  }, [open, query, customers]);

  function choose(customer) { onSelect(customer?.id || '', customer); setOpen(false); setQuery(''); }
  return <>
    <button ref={trigger} type="button" className="pos-customer-search-trigger" onClick={() => { setOpen(true); setQuery(''); }}>
      <span>{selected?.name || (value ? 'Selected customer' : 'Walk-in customer')}</span><small>Search customers</small>
    </button>
    {open && createPortal(<div className="customer-search-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setOpen(false); }} onKeyDown={(event) => {
      if (event.key === 'Escape') { event.stopPropagation(); setOpen(false); }
      if (event.key === 'Tab') {
        const focusable = [...event.currentTarget.querySelectorAll('button, input')].filter((element) => !element.disabled);
        if (event.shiftKey && document.activeElement === focusable[0]) { event.preventDefault(); focusable.at(-1)?.focus(); }
        else if (!event.shiftKey && document.activeElement === focusable.at(-1)) { event.preventDefault(); focusable[0]?.focus(); }
      }
    }}>
      <section className="customer-search-dialog" role="dialog" aria-modal="true" aria-labelledby="pos-customer-search-title">
        <div className="section-title-row"><h3 id="pos-customer-search-title">Choose customer</h3><button type="button" className="secondary-button" onClick={() => setOpen(false)}>Close</button></div>
        <label>Search by name, phone or customer code
          <input ref={input} type="search" autoFocus autoComplete="off" value={query} onChange={(event) => { setQuery(event.target.value); setRows([]); setLoading(true); }} placeholder="Start typing a name or phone number" />
        </label>
        <button type="button" className={`customer-search-result walkin ${!value ? 'selected' : ''}`} onClick={() => choose(null)}><strong>Walk-in customer</strong><small>No customer account</small></button>
        <div className="customer-search-results" aria-busy={loading}>
          {loading ? <div className="catalog-search-status" role="status"><span className="app-spinner" />Searching customers…</div> : rows.map((customer) => <button type="button" key={customer.id} className={`customer-search-result ${customer.id === value ? 'selected' : ''}`} onClick={() => choose(customer)}>
            <strong>{customer.name}</strong><span>{customer.phone || 'No phone'}{customer.party_code ? ` · ${customer.party_code}` : ''}</span><small>{customer.address || ''}</small>
          </button>)}
          {!loading && !rows.length && <div className="muted-box">No matching customers.</div>}
        </div>
        {error && <div className="error-box" role="alert">{error}</div>}
      </section>
    </div>, document.body)}
  </>;
}

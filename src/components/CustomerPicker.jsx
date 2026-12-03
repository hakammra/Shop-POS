import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { supabase } from '../lib/supabaseClient';
import { createLatestRequest, filterCustomers } from '../lib/catalogSearch';

export default function CustomerPicker({ value, customers, onSelect, resultsTarget = null }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [activeIndex, setActiveIndex] = useState(-1);
  const requests = useRef(null);
  const input = useRef(null);
  const field = useRef(null);
  const results = useRef(null);
  const latestSearch = useRef(null);
  latestSearch.current = { open, query };
  if (!requests.current) requests.current = createLatestRequest();
  const selected = customers.find((row) => row.id === value);
  const selectedName = selected?.name || (value ? 'Selected customer' : 'Walk-in customer');

  useEffect(() => {
    if (!open) return;
    function closeOutside(event) {
      if (!field.current?.contains(event.target) && !results.current?.contains(event.target)) {
        requests.current.cancel();
        setOpen(false);
      }
    }
    document.addEventListener('pointerdown', closeOutside);
    return () => document.removeEventListener('pointerdown', closeOutside);
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const request = requests.current.start();
    setLoading(true); setError('');
    const isCurrent = () => request.isCurrent() && latestSearch.current.open && latestSearch.current.query === query;
    const timer = window.setTimeout(async () => {
      try {
        const { data, error: searchError } = await supabase.rpc('search_pos_customers_v90', { p_query: query }).abortSignal(request.signal);
        if (!isCurrent()) return;
        if (searchError) throw searchError;
        setRows(data || []); setLoading(false);
      } catch (searchError) {
        if (!isCurrent()) return;
        setRows(filterCustomers(customers, query)); setLoading(false);
        setError(/search_pos_customers_v90|schema cache/i.test(searchError.message || '')
          ? 'Showing loaded customers. Run migration 090 to search all customers.' : searchError.message);
      }
    }, 160);
    return () => { window.clearTimeout(timer); requests.current.cancel(); };
  }, [open, query, customers]);

  useEffect(() => {
    if (open && activeIndex >= 0) results.current?.querySelector(`[data-customer-index="${activeIndex}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [open, activeIndex]);

  function close() {
    requests.current.cancel();
    setOpen(false);
    setActiveIndex(-1);
  }

  function startSearch() {
    requests.current.cancel();
    setQuery(''); setRows([]); setLoading(true); setActiveIndex(-1); setOpen(true);
  }

  function choose(customer) {
    onSelect(customer?.id || '', customer);
    close(); setQuery(''); input.current?.blur();
  }

  function handleKeys(event) {
    if (event.key === 'Escape') {
      event.preventDefault(); event.stopPropagation(); close(); input.current?.select();
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault(); event.stopPropagation();
      if (!open) { startSearch(); return; }
      const count = loading ? 1 : rows.length + 1;
      setActiveIndex((current) => current < 0 ? event.key === 'ArrowDown' ? 0 : count - 1
        : (current + (event.key === 'ArrowDown' ? 1 : -1) + count) % count);
    } else if (event.key === 'Enter') {
      event.preventDefault(); event.stopPropagation();
      if (!open) { startSearch(); return; }
      if (!loading) {
        const index = activeIndex >= 0 ? activeIndex : query.trim() && rows.length ? 1 : -1;
        if (index >= 0) choose(index === 0 ? null : rows[index - 1]);
      }
    }
  }

  function renderCustomer(customer, index) {
    const current = customer ? customer.id === value : !value;
    return <button type="button" role="option" aria-selected={current} tabIndex={-1}
      id={`${id}-option-${index}`} data-customer-index={index} key={customer?.id || 'walk-in'}
      className={`pos-customer-result-tile ${current ? 'is-current' : ''} ${activeIndex === index ? 'is-active' : ''}`}
      onMouseDown={(event) => event.preventDefault()} onClick={() => choose(customer)}>
      <strong>{customer?.name || 'Walk-in customer'}</strong>
      <span>{customer ? customer.phone || 'No phone number' : 'No customer account'}</span>
      <small>{customer ? [customer.party_code, customer.address].filter(Boolean).join(' · ') : 'Use for a walk-in sale'}</small>
      {current && <em>Selected</em>}
    </button>;
  }

  const resultPanel = open && <section ref={results} className="pos-customer-results-panel" aria-labelledby={`${id}-results-title`}>
    <div className="pos-customer-results-heading">
      <div><h3 id={`${id}-results-title`}>Customers</h3><span>Current: {selectedName}</span></div>
      <button type="button" className="secondary-button" onClick={close}>Close search</button>
    </div>
    {loading && <div className="catalog-search-status" role="status"><span className="app-spinner" />Searching customers…</div>}
    {error && <div className="error-box" role="alert">{error}</div>}
    <div id={`${id}-results`} role="listbox" aria-label="Customer search results" aria-busy={loading} className="pos-customer-result-grid">
      {renderCustomer(null, 0)}
      {!loading && rows.map((customer, index) => renderCustomer(customer, index + 1))}
    </div>
    {!loading && !rows.length && <p className="pos-customer-no-matches" role="status">No matching customers. Try another name, phone number or customer code.</p>}
  </section>;

  return <>
    <div ref={field} className="pos-customer-search-field" onBlur={(event) => {
      if (!event.currentTarget.contains(event.relatedTarget) && !results.current?.contains(event.relatedTarget)) close();
    }}>
      <label htmlFor={`${id}-input`}>Customer</label>
      <div className="pos-search-bar pos-customer-search-bar">
        <input ref={input} id={`${id}-input`} type="search" role="combobox" className="pos-customer-input"
          aria-label="Search customers" aria-autocomplete="list" aria-expanded={open} aria-controls={open ? `${id}-results` : undefined}
          aria-activedescendant={open && activeIndex >= 0 ? `${id}-option-${activeIndex}` : undefined}
          autoComplete="off" spellCheck={false} value={open ? query : value ? selectedName : ''}
          onFocus={() => { if (!open) startSearch(); }} onClick={() => { if (!open) startSearch(); }} onKeyDown={handleKeys}
          onChange={(event) => { requests.current.cancel(); setQuery(event.target.value); setOpen(true); setRows([]); setLoading(true); setActiveIndex(-1); }}
          placeholder="Search customers by name, phone or code" />
        <button type="button" className="pos-customer-search-trigger" aria-label="Open customer search" onClick={() => { startSearch(); input.current?.focus(); }}>⌕</button>
      </div>
    </div>
    {resultsTarget ? createPortal(resultPanel, resultsTarget) : resultPanel}
  </>;
}

import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { supabase } from '../lib/supabaseClient';
import { createLatestRequest, filterCustomers } from '../lib/catalogSearch';

export default function CustomerPicker({ value, customers, onSelect }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [directory, setDirectory] = useState(customers);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [activeIndex, setActiveIndex] = useState(-1);
  const [dropdownStyle, setDropdownStyle] = useState(null);
  const requests = useRef(null);
  const input = useRef(null);
  const field = useRef(null);
  const anchor = useRef(null);
  const results = useRef(null);
  if (!requests.current) requests.current = createLatestRequest();
  const selected = customers.find((row) => row.id === value);
  const selectedName = selected?.name || (value ? 'Selected customer' : 'Walk-in customer');
  const sorted = useMemo(() => [...directory].sort((a, b) => (a.name || '').localeCompare(b.name || '', undefined, { sensitivity: 'base' }) || String(a.id).localeCompare(String(b.id))), [directory]);
  const rows = useMemo(() => filterCustomers([{ id: '', name: 'Walk-in customer' }, ...sorted], query), [sorted, query]);

  useLayoutEffect(() => {
    if (!open) return;
    function positionDropdown() {
      const rect = anchor.current.getBoundingClientRect();
      const viewport = window.visualViewport;
      const viewportTop = viewport?.offsetTop || 0;
      const viewportLeft = viewport?.offsetLeft || 0;
      const viewportWidth = viewport?.width || window.innerWidth;
      const below = viewportTop + (viewport?.height || window.innerHeight) - rect.bottom - 8;
      const above = rect.top - viewportTop - 8;
      const showAbove = below < Math.min(180, above);
      const width = Math.min(rect.width, viewportWidth - 16);
      setDropdownStyle({
        left: Math.max(viewportLeft + 8, Math.min(rect.left, viewportLeft + viewportWidth - width - 8)),
        top: showAbove ? rect.top - 4 : rect.bottom + 4,
        width, maxHeight: Math.max(0, Math.min(264, showAbove ? above : below)),
        transform: showAbove ? 'translateY(-100%)' : undefined
      });
    }
    positionDropdown();
    const resizeObserver = new ResizeObserver(positionDropdown);
    resizeObserver.observe(anchor.current);
    window.addEventListener('resize', positionDropdown);
    window.addEventListener('scroll', positionDropdown, true);
    window.visualViewport?.addEventListener('resize', positionDropdown);
    window.visualViewport?.addEventListener('scroll', positionDropdown);
    return () => {
      resizeObserver.disconnect();
      window.removeEventListener('resize', positionDropdown);
      window.removeEventListener('scroll', positionDropdown, true);
      window.visualViewport?.removeEventListener('resize', positionDropdown);
      window.visualViewport?.removeEventListener('scroll', positionDropdown);
    };
  }, [open]);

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
    async function loadDirectory() {
      try {
        // Page through the directory so the dropdown is not limited to the
        // initial POS customer batch or the search RPC's first 80 results.
        const all = [];
        const pageSize = 500;
        for (let offset = 0; ; offset += pageSize) {
          const { data, error: searchError } = await supabase.from('customers')
            .select('id,name,phone,address,party_code,store_credit_balance,due_balance')
            .order('name').order('id').range(offset, offset + pageSize - 1).abortSignal(request.signal);
          if (!request.isCurrent()) return;
          if (searchError) throw searchError;
          all.push(...(data || []));
          if (!data || data.length < pageSize) break;
        }
        setDirectory(all); setActiveIndex(-1); setLoading(false);
      } catch (searchError) {
        if (!request.isCurrent()) return;
        setLoading(false);
        setError('Could not load all customers. Showing loaded names; reopen to retry.');
      }
    }
    loadDirectory();
    return () => requests.current.cancel();
  }, [open, customers]);

  useEffect(() => {
    if (open && activeIndex >= 0) results.current?.querySelector(`[data-customer-index="${activeIndex}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [open, activeIndex]);

  useEffect(() => {
    if (results.current) results.current.scrollTop = 0;
  }, [query]);

  function close() {
    requests.current.cancel();
    setOpen(false);
    setActiveIndex(-1);
  }

  function startSearch() {
    requests.current.cancel();
    setQuery(''); setDirectory(customers); setLoading(true); setError(''); setActiveIndex(-1); setOpen(true);
  }

  function choose(customer) {
    onSelect(customer.id, customer.id ? customer : null);
    close(); setQuery(''); input.current?.blur();
  }

  function handleKeys(event) {
    if (event.key === 'Escape') {
      event.preventDefault(); event.stopPropagation(); close(); input.current?.select();
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault(); event.stopPropagation();
      if (!open) { startSearch(); return; }
      const count = rows.length;
      if (!count) return;
      setActiveIndex((current) => current < 0 ? event.key === 'ArrowDown' ? 0 : count - 1
        : (current + (event.key === 'ArrowDown' ? 1 : -1) + count) % count);
    } else if (event.key === 'Enter') {
      event.preventDefault(); event.stopPropagation();
      if (!open) { startSearch(); return; }
      const customer = rows[activeIndex >= 0 ? activeIndex : query.trim() ? 0 : -1];
      if (customer) choose(customer);
    }
  }

  function renderCustomer(customer, index) {
    const current = customer.id ? customer.id === value : !value;
    return <button type="button" role="option" aria-selected={current} tabIndex={-1}
      id={`${id}-option-${index}`} data-customer-index={index} key={customer.id || 'walk-in'}
      title={[customer.name, customer.phone, customer.party_code].filter(Boolean).join(' · ')}
      className={`pos-customer-result-row ${!customer.id ? 'is-walk-in' : ''} ${current ? 'is-current' : ''} ${activeIndex === index ? 'is-active' : ''}`}
      onMouseDown={(event) => event.preventDefault()} onClick={() => choose(customer)}>
      <span>{customer.name}</span>
      {current && <span className="pos-customer-selected-mark" aria-hidden="true">✓</span>}
    </button>;
  }

  const resultPanel = open && dropdownStyle && <div ref={results} className="pos-customer-dropdown" style={dropdownStyle}>
    <div id={`${id}-results`} role="listbox" aria-label="Customer search results" aria-busy={loading}>
      {rows.map(renderCustomer)}
    </div>
    {loading && <div className="pos-customer-dropdown-status" role="status"><span className="app-spinner" />Loading customers…</div>}
    {error && <div className="pos-customer-dropdown-status" role="alert">{error}</div>}
    {!loading && !rows.length && <div className="pos-customer-dropdown-status" role="status">No matching customers.</div>}
  </div>;

  return <>
    <div ref={field} className="pos-customer-search-field" onBlur={(event) => {
      if (!event.currentTarget.contains(event.relatedTarget) && !results.current?.contains(event.relatedTarget)) close();
    }}>
      <label htmlFor={`${id}-input`}>Customer</label>
      <div ref={anchor} className="pos-search-bar pos-customer-search-bar">
        <input ref={input} id={`${id}-input`} type="search" role="combobox" className="pos-customer-input"
          aria-label="Search customers" aria-autocomplete="list" aria-expanded={open} aria-controls={open ? `${id}-results` : undefined}
          aria-activedescendant={open && activeIndex >= 0 ? `${id}-option-${activeIndex}` : undefined}
          autoComplete="off" spellCheck={false} value={open ? query : value ? selectedName : ''}
          onFocus={() => { if (!open) startSearch(); }} onClick={() => { if (!open) startSearch(); }} onKeyDown={handleKeys}
          onChange={(event) => { setQuery(event.target.value); setOpen(true); setActiveIndex(-1); }}
          placeholder="Search customers by name, phone or code" />
        <button type="button" className="pos-customer-search-trigger" aria-label="Open customer search" onClick={() => { if (!open) startSearch(); input.current?.focus(); }}>⌕</button>
      </div>
    </div>
    {resultPanel && createPortal(resultPanel, document.body)}
  </>;
}

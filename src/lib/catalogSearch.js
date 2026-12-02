// Search requests are identified by the complete query and filter scope.
export function catalogSearchArgs(options = {}) {
  return {
    p_query: String(options.query || '').trim(),
    p_scope: options.scope || 'all',
    p_search_by: options.searchBy || 'any',
    p_category_ids: options.categoryIds?.length ? [...options.categoryIds].sort() : null,
    p_uncategorized: options.uncategorized === true,
    p_active_only: options.activeOnly !== false,
    p_track_inventory: options.trackInventory ?? null,
    p_owner_id: options.ownerId || null,
    p_limit: options.limit || 120
  };
}

export function createLatestRequest() {
  let revision = 0;
  let controller;
  return {
    cancel() { revision++; controller?.abort(); },
    start() {
      controller?.abort();
      controller = new AbortController();
      const signal = controller.signal;
      const currentRevision = ++revision;
      return { signal, isCurrent: () => revision === currentRevision && !signal.aborted };
    }
  };
}

export function filterCustomers(rows, query) {
  const words = String(query || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
  return rows.filter((row) => {
    const text = `${row.name || ''} ${row.phone || ''} ${row.party_code || ''} ${row.address || ''}`.toLowerCase();
    const digits = String(row.phone || '').replace(/\D/g, '');
    return words.every((word) => text.includes(word)
      || (/^[\d+()-]+$/.test(word) && digits.includes(word.replace(/\D/g, ''))));
  });
}

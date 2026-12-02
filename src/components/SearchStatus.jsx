export default function SearchStatus({ loading, error, rows = [] }) {
  if (loading) return <div className="catalog-search-status" role="status"><span className="app-spinner" />Searching products…</div>;
  if (error) return <div className="error-box" role="alert">{error}</div>;
  if (rows.some((row) => row._search_match === 'similar')) {
    return <div className="catalog-search-status">Similar matches are labeled. Check the specifications before selecting.</div>;
  }
  return null;
}

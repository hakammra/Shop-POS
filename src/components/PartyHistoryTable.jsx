import { BUSINESS_TIME_ZONE } from '../lib/businessClock';
import { isOpeningHistoryRow, partyHistoryPaymentLines, partyHistoryType } from '../lib/partyHistory';

const money = (value) => `LKR ${Math.abs(Number(value || 0)).toLocaleString('en-LK', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const signed = (value) => `${Number(value) < 0 ? '-' : ''}${money(value)}`;

export default function PartyHistoryTable({ history, loading, error, onOpenDocument, onLoadMore, documentTypeLabel }) {
  const rows = history?.rows || [];
  return <div className="panel-card transaction-panel-full">
    <div className="transaction-panel-heading"><h3>History</h3><span>{history?.total_count ?? 0} entries</span></div>
    {history && !history.reconciled && <div className="party-history-difference" role="alert">Balance difference: {signed(history.difference)}</div>}
    {error && <div className="error-box" role="alert">{error}</div>}
    <div className="table-wrap compact-table"><table className="party-history-table">
      <thead><tr><th>Date</th><th>Type</th><th>Reference</th><th>Payment / credit</th><th>Amount</th><th>Balance after</th><th>Status</th><th></th></tr></thead>
      <tbody>{rows.map((row) => <tr key={`${row.row_kind || 'document'}:${row.id}`} className={isOpeningHistoryRow(row) ? 'party-history-opening-row' : 'clickable-row'} onClick={isOpeningHistoryRow(row) ? undefined : () => onOpenDocument(row.id)}>
        <td>{row.date ? new Date(row.date).toLocaleDateString('en-LK', { timeZone: BUSINESS_TIME_ZONE }) : isOpeningHistoryRow(row) ? 'Opening' : '-'}</td>
        <td>{partyHistoryType(row) || documentTypeLabel(row.document_type)}</td>
        <td>{isOpeningHistoryRow(row) ? <span>Brought forward</span> : <button className="document-link-button" onClick={(event) => { event.stopPropagation(); onOpenDocument(row.id); }}>{row.document_no || '-'}</button>}</td>
        <td><div className="party-history-payments">{partyHistoryPaymentLines(row).map((line) => <span key={line.id} className={`party-history-${line.tone}`}><span>{line.label}</span><strong>{money(line.amount)}</strong></span>)}{!row.payments?.length && <span className="muted-text">—</span>}</div></td>
        <td><strong>{signed(row.amount)}</strong></td>
        <td className="party-history-balance"><strong>{signed(row.balance_after)}</strong></td>
        <td><span className="status-pill active">{row.status || '-'}</span></td>
        <td>{!isOpeningHistoryRow(row) && <button className="small-button" onClick={(event) => { event.stopPropagation(); onOpenDocument(row.id); }}>View</button>}</td>
      </tr>)}{!rows.length && <tr><td colSpan={8}>{loading ? 'Loading history…' : error ? 'History could not be loaded.' : 'No history for this profile.'}</td></tr>}</tbody>
    </table></div>
    {history && rows.length < history.total_count && <div className="party-history-load-more"><button type="button" className="secondary-button" disabled={loading} onClick={onLoadMore}>{loading ? 'Loading…' : `Load older transactions (${rows.length} of ${history.total_count})`}</button></div>}
  </div>;
}

import { BUSINESS_TIME_ZONE } from '../lib/businessClock';
import { partyHistoryPaymentLines, partyHistoryType } from '../lib/partyHistory';

const money = (value) => `LKR ${Math.abs(Number(value || 0)).toLocaleString('en-LK', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const signed = (value) => `${Number(value) < 0 ? '-' : ''}${money(value)}`;

export default function PartyHistoryTable({ history, loading, error, onOpenDocument, onLoadMore, documentTypeLabel }) {
  const rows = history?.rows || [];
  return <div className="panel-card transaction-panel-full">
    <div className="transaction-panel-heading"><div><h3>Document history</h3><p>Payments are green; credit is red. Positive balance: they owe the shop. Negative balance: the shop owes them.</p></div><span>{history?.total_count ?? 0} documents</span></div>
    {history && !history.reconciled && <div className="party-history-reconciliation" role="alert">
      <strong>Balance needs review</strong>
      <p>Stored balance: {signed(history.recorded_balance)}. Recorded history: {signed(history.history_net)}. Difference: {signed(history.difference)}.</p>
      <p>The balances below follow recorded transactions starting at zero. Check opening balances and missing or changed entries before relying on this statement.</p>
    </div>}
    {error && <div className="error-box" role="alert">{error}</div>}
    <div className="table-wrap compact-table"><table className="party-history-table">
      <thead><tr><th>Date</th><th>Type</th><th>Document</th><th>Payment / credit</th><th>Document amount</th><th>Balance after</th><th>Status</th><th></th></tr></thead>
      <tbody>{rows.map((row) => <tr key={row.id} className="clickable-row" onClick={() => onOpenDocument(row.id)}>
        <td>{row.date ? new Date(row.date).toLocaleDateString('en-LK', { timeZone: BUSINESS_TIME_ZONE }) : '-'}</td>
        <td>{partyHistoryType(row) || documentTypeLabel(row.document_type)}</td>
        <td><button className="document-link-button" onClick={(event) => { event.stopPropagation(); onOpenDocument(row.id); }}>{row.document_no || '-'}</button></td>
        <td><div className="party-history-payments">{partyHistoryPaymentLines(row).map((line) => <span key={line.id} className={`party-history-${line.tone}`}><span>{line.label}</span><strong>{money(line.amount)}</strong></span>)}{!row.payments?.length && <span className="muted-text">—</span>}</div></td>
        <td><strong>{signed(row.amount)}</strong></td>
        <td className="party-history-balance"><strong>{signed(row.balance_after)}</strong>{Math.abs(Number(row.balance_delta)) > .005 && <small className={Number(row.balance_delta) > 0 ? 'party-history-credit' : 'party-history-payment'}>{Number(row.balance_delta) > 0 ? '+' : '-'}{money(row.balance_delta)} change</small>}</td>
        <td><span className="status-pill active">{row.status || '-'}</span></td>
        <td><button className="small-button" onClick={(event) => { event.stopPropagation(); onOpenDocument(row.id); }}>View</button></td>
      </tr>)}{!rows.length && <tr><td colSpan={8}>{loading ? 'Loading transaction history…' : error ? 'History could not be loaded.' : 'No documents for this profile.'}</td></tr>}</tbody>
    </table></div>
    {history && rows.length < history.total_count && <div className="party-history-load-more"><button type="button" className="secondary-button" disabled={loading} onClick={onLoadMore}>{loading ? 'Loading…' : `Load older transactions (${rows.length} of ${history.total_count})`}</button></div>}
  </div>;
}

import { Fragment } from 'react';
import { cashflowMonth, isManualCashflowDocument } from '../lib/cashflowLedger';

export default function PaymentAccountLedger({ entries, account, money, documentTypeLabel, onView, onDelete, onEditTransferDate, canDelete, deleting }) {
  const credit = account.is_paid_method === false;
  return <div className="table-wrap payment-account-history-table"><table>
    <thead><tr><th>Date</th><th>Direction</th><th>Document</th><th>Type</th><th>Description</th><th>Amount</th><th>{credit ? 'Credit activity after' : 'Balance after'}</th><th>Actions</th></tr></thead>
    <tbody>{entries.map((entry, index) => {
      const date = entry.transaction_at || entry.created_at;
      const month = cashflowMonth(date);
      const startMonth = index === 0 || month.key !== cashflowMonth(entries[index - 1].transaction_at || entries[index - 1].created_at).key;
      const transfer = entry.documents?.document_type === 'account_transfer';
      const direction = entry.entry_type === 'non_cash' ? 'Credit / account' : transfer ? `Transfer ${entry.entry_type === 'cash_out' ? 'out' : 'in'}` : `${account.affects_cashflow === false ? 'Account' : 'Cash'} ${entry.entry_type === 'cash_out' ? 'out' : 'in'}`;
      return <Fragment key={entry.id}>
        {startMonth && <tr className="cashflow-month-divider"><th colSpan={8} scope="rowgroup">{month.label}</th></tr>}
        <tr>
          <td><time dateTime={date}>{new Date(date).toLocaleString('en-LK', { timeZone: 'Asia/Colombo', year: 'numeric', month: 'short', day: 'numeric', ...(transfer ? {} : { hour: '2-digit', minute: '2-digit' }) })}</time></td>
          <td><span className={`cash-direction-pill ${entry.entry_type}`}>{direction}</span></td>
          <td>{entry.documents?.document_no || '-'}</td>
          <td>{documentTypeLabel(entry.documents?.document_type)}</td>
          <td className="description-cell">{entry.description || '-'}</td>
          <td className={`cashflow-ledger-amount ${entry.entry_type === 'cash_out' ? 'negative-balance' : entry.entry_type === 'cash_in' ? 'positive-balance' : ''}`}><strong>{entry.entry_type === 'cash_out' ? '-' : entry.entry_type === 'cash_in' ? '+' : ''}{money(entry.amount)}</strong></td>
          <td className={`cashflow-ledger-balance ${Number(entry.balance_after) < 0 ? 'negative-balance' : ''}`}><strong>{money(entry.balance_after)}</strong></td>
          <td><div className="cashflow-row-actions">
            <button type="button" className="small-button" disabled={!entry.document_id || Boolean(deleting)} onClick={() => onView(entry.document_id)}>View</button>
            {transfer && onEditTransferDate && <button type="button" className="small-button" disabled={Boolean(deleting)} onClick={() => onEditTransferDate(entry)}>Edit date</button>}
            {canDelete && entry.document_id && isManualCashflowDocument(entry.documents) && <button type="button" className="small-button danger" disabled={Boolean(deleting)} onClick={() => onDelete(entry)}>{deleting === entry.document_id ? 'Deleting…' : 'Delete'}</button>}
          </div></td>
        </tr>
      </Fragment>;
    })}
    {!entries.length && <tr><td colSpan={8} className="empty-row">No transactions have been recorded for this payment type yet.</td></tr>}
    </tbody>
  </table></div>;
}

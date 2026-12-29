export function isReusableQuotation(document) {
  return document?.document_type === 'quotation'
    && !['cancelled', 'canceled', 'void', 'voided'].includes(document.status);
}

export function quotationSaleHandoff(quotation, items) {
  return {
    quoteId: quotation.id,
    quoteNo: quotation.document_no,
    customerId: '',
    customerName: '',
    notes: `From quotation ${quotation.document_no}`,
    items
  };
}

export function printableDocumentNotes(document) {
  if (document.document_type !== 'quotation' || document.status !== 'converted') return document.notes;
  // Older sales appended a separate invoice reference to the original quote's notes.
  return (document.notes || '').split(/\r?\n/)
    .filter((line) => !/^Converted to invoice \S/.test(line)).join('\n').trim();
}

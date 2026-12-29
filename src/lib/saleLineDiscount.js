export function lineDiscountMode(type) {
  // The quote and POS editors offer two modes. Previously saved 'none' lines
  // use the Amount editor when a discount is entered.
  return type === 'percent' ? 'percent' : 'amount';
}

export function saleLineDiscountPayload(type, value) {
  const discount = Number(value || 0);
  return {
    discount_type: discount ? lineDiscountMode(type) : 'none',
    discount_value: discount
  };
}

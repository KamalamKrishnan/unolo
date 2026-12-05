import { describe, expect, it } from 'vitest';
import { fromMinor, invoiceNumber, orderPlaceSchema, priceLine, priceOrder, productInputSchema, roundDiv, sumMoney, toMinor } from './orders.js';

describe('money', () => {
  it('converts between strings and paise exactly', () => {
    expect(toMinor('0.1') + toMinor('0.2')).toBe(30n); // never 0.30000000000000004
    expect(fromMinor(toMinor('12.5'))).toBe('12.50');
    expect(fromMinor(7n)).toBe('0.07');
    expect(fromMinor(-1050n)).toBe('-10.50');
    expect(sumMoney(['0.10', '0.20', '99999999.70'])).toBe('100000000.00');
  });

  it('rounds half up', () => {
    expect(roundDiv(5n, 10n)).toBe(1n);
    expect(roundDiv(4n, 10n)).toBe(0n);
    expect(roundDiv(15n, 10n)).toBe(2n);
  });
});

describe('pricing', () => {
  it('applies the discount per unit, then tax on top, rounding to the paisa', () => {
    // 99.99 at 7.5% off = 92.49075 → 92.49; × 3 = 277.47; 18% tax = 49.9446 → 49.94
    const l = priceLine({ listPrice: '99.99', quantity: 3, discountPct: '7.50', taxPct: '18.00' });
    expect(l).toEqual({ sellingPrice: '92.49', discount: '22.50', taxable: '277.47', tax: '49.94', amount: '327.41' });
  });

  it('handles no tax and no discount, and large values without overflow', () => {
    expect(priceLine({ listPrice: '10.00', quantity: 1, discountPct: '0.00', taxPct: '0.00' })).toMatchObject({ sellingPrice: '10.00', tax: '0.00', amount: '10.00' });
    const big = priceLine({ listPrice: '10000000.00', quantity: 100000, discountPct: '0.00', taxPct: '28.00' });
    expect(big.taxable).toBe('1000000000000.00');
    expect(big.tax).toBe('280000000000.00');
  });

  it('totals an order from its lines', () => {
    const a = { ...priceLine({ listPrice: '50.00', quantity: 2, discountPct: '10.00', taxPct: '5.00' }), quantity: 2 };
    const b = { ...priceLine({ listPrice: '19.99', quantity: 1, discountPct: '0.00', taxPct: '12.00' }), quantity: 1 };
    expect(priceOrder([a, b])).toEqual({ subtotal: '109.99', discount: '10.00', tax: '6.90', total: '116.89', quantity: 3 });
  });
});

describe('schemas', () => {
  it('normalises product prices and clears unused percentages', () => {
    const p = productInputSchema.parse({ name: 'Tea 250g', code: 'TEA-250', listPrice: 120.5, taxApplicable: false, taxPct: 5, discountApplicable: true, maxDiscountPct: '12.5' });
    expect(p).toMatchObject({ listPrice: '120.50', taxPct: '0.00', maxDiscountPct: '12.50' });
    const bad = productInputSchema.safeParse({ name: 'Tea', code: 'T 1', listPrice: '1.234', taxApplicable: true, discountApplicable: true, maxDiscountPct: 101 });
    expect(bad.success).toBe(false);
    const fields = bad.error!.issues.map((i) => i.path.join('.'));
    expect(fields).toEqual(expect.arrayContaining(['code', 'listPrice', 'maxDiscountPct']));
  });

  it('treats blank percentages as not given', () => {
    expect(productInputSchema.parse({ name: 'Rice', code: 'R-1', listPrice: '10', taxApplicable: false, taxPct: '', discountApplicable: false, maxDiscountPct: '' })).toMatchObject({ taxPct: '0.00', maxDiscountPct: '0.00' });
    const r = productInputSchema.safeParse({ name: 'Rice', code: 'R-1', listPrice: '10', taxApplicable: true, taxPct: '', discountApplicable: false });
    expect(r.error!.issues.map((i) => [i.path.join('.'), i.message])).toEqual([['taxPct', 'Enter a tax % above 0']]);
  });

  it('rejects the same product twice in one order', () => {
    const id = '00000000-0000-4000-8000-000000000001';
    const r = orderPlaceSchema.safeParse({ clientId: id, items: [{ productId: id, quantity: 1 }, { productId: id, quantity: 2 }] });
    expect(r.success).toBe(false);
    expect(r.error!.issues[0]!.path).toEqual(['items', 1, 'productId']);
  });

  it('formats invoice numbers', () => {
    expect(invoiceNumber(123)).toBe('INV-000123');
    expect(invoiceNumber(1234567)).toBe('INV-1234567');
  });
});

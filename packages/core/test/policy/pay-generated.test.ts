import { describe, expect, it } from 'vitest';
import { totalLines, totalsFit } from '../../src/policy/page-total.js';
import { spendAmount } from '../../src/policy/spend-amount.js';

/**
 * Made-up purchases whose true cost is known, written in the many ways tools and shops have for
 * them. What Majarra reads is never less than the true cost, unless it says that it is not sure.
 */

/** The same numbers every time (mulberry32). */
function random(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

type Fields = Record<string, unknown>;
interface Made {
  readonly shape: string;
  readonly input: Fields;
  readonly cost: number;
  /** Written so plainly that Majarra has to read it, and rightly. */
  readonly plain: boolean;
}

const round = (n: number): number => Math.round(n * 100) / 100;
const ENGLISH = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];

function maker(next: () => number) {
  const int = (from: number, to: number): number => from + Math.floor(next() * (to - from + 1));
  const pick = <T>(all: readonly T[]): T => all[int(0, all.length - 1)] as T;
  const chance = (p: number): boolean => next() < p;
  const price = (): number => (chance(0.3) ? int(1, 20_000) / 100 : int(1, 200));
  const shuffled = (fields: Fields): Fields => Object.fromEntries(Object.entries(fields).map((e) => [next(), e] as const).sort(([a], [b]) => a - b).map(([, e]) => e));

  const priceName = (): string => pick(['price', 'unit_price', 'unitPrice', 'cost', 'item_price', 'price_each']);
  const countName = (): string => pick(['quantity', 'qty', 'count', 'units', 'item_quantity', 'orderQuantity', 'num_tickets', 'numberOfItems', 'how_many', 'tickets', 'seats', 'copies', 'pieces', 'licenses']);
  const money = (n: number, plainly: boolean): unknown => (plainly || chance(0.7) ? n : pick([String(n), n.toFixed(2), { value: n }, { amount: n.toFixed(2), currency: 'SAR' }, `SAR ${n.toFixed(2)}`]));
  const counted = (n: number, plainly: boolean): unknown =>
    plainly || chance(0.5) ? n : pick([String(n), `x${String(n)}`, `${String(n)}x`, `× ${String(n)}`, `${String(n)} pcs`, ENGLISH[n] ?? n, String(n).replace(/\d/g, (d) => '٠١٢٣٤٥٦٧٨٩'[Number(d)] ?? d), { value: n, unit: 'pcs' }, 'several']);
  const decoys = (): Fields =>
    Object.fromEntries(
      [
        ['name', 'Blue lamp'],
        ['product_id', int(100, 99_999)],
        ['sku', 'L-204'],
        ['note', 'Leave it at the door'],
        ['size', int(30, 60)],
        ['payment_method', 'card'],
        ['url', 'https://shop.example/p/204'],
        ['images', ['a.png', 'b.png']],
        ['shipping_address', { street: 'King Road', building: int(2, 90), zip: 12_345 }],
      ].filter(() => chance(0.2)) as [string, unknown][],
    );
  const wrapped = (fields: Fields): Fields => {
    let out = fields;
    if (chance(0.25)) out = { [pick(['order', 'cart', 'data', 'checkout', 'purchase'])]: chance(0.4) ? JSON.stringify(out) : out };
    if (chance(0.5)) out = { currency: 'SAR', ...out };
    return shuffled(out);
  };
  const line = (p: number, q: number, plainly: boolean): Fields => {
    const count = { [plainly ? 'quantity' : countName()]: counted(q, plainly) };
    const own = { [plainly ? 'price' : priceName()]: money(p, plainly) };
    if (!plainly && chance(0.3)) return shuffled({ ...decoys(), [pick(['variant', 'product', 'item'])]: shuffled({ ...own, ...decoys() }), ...count });
    return shuffled({ ...decoys(), ...own, ...(q > 1 || chance(0.5) ? count : {}) });
  };

  const shapes: Readonly<Record<string, (plain: boolean) => { input: Fields; cost: number }>> = {
    flat: (plain) => {
      const [p, q] = [price(), int(1, 12)];
      return { input: line(p, q, plain), cost: p * q };
    },
    'a count outside the thing': (plain) => {
      const [p, q] = [price(), int(1, 12)];
      return { input: { [pick(['product', 'item', 'variant', 'ticket'])]: { ...decoys(), price: money(p, plain) }, [plain ? 'quantity' : countName()]: counted(q, plain) }, cost: p * q };
    },
    'lines and fees': (plain) => {
      const lines = Array.from({ length: int(1, 4) }, () => [price(), int(1, 6)] as const);
      const fees = [int(0, 60), int(0, 30)] as const;
      const cost = lines.reduce((sum, [p, q]) => sum + p * q, 0) + fees[0] + fees[1];
      return { input: { items: lines.map(([p, q]) => line(p, q, plain)), shipping: fees[0], ...(chance(0.5) ? { tax: fees[1] } : { fees: [{ name: 'service', amount: fees[1] }] }) }, cost };
    },
    'lines, all of it several times': () => {
      const lines = Array.from({ length: int(1, 3) }, () => [price(), int(1, 4)] as const);
      const times = int(1, 5);
      // `item_count` beside a list is how much the list holds, and not how often it is bought.
      return { input: { items: lines.map(([p, q]) => line(p, q, false)), [pick(['quantity', 'qty', 'count', 'copies', 'orderQuantity', 'sets_quantity', 'how_many'])]: counted(times, false) }, cost: times * lines.reduce((sum, [p, q]) => sum + p * q, 0) };
    },
    'a price outside, counts inside': (plain) => {
      const [p, q] = [price(), int(1, 12)];
      return { input: { [plain ? 'unit_price' : priceName()]: money(p, plain), items: [{ ...decoys(), [plain ? 'quantity' : countName()]: counted(q, plain) }] }, cost: p * q };
    },
    'one price for several things': () => {
      const [p, n] = [price(), int(1, 6)];
      const ids = Array.from({ length: n }, () => int(100, 9_999));
      return { input: { [pick([priceName(), 'amount'])]: p, ...pick<Fields>([{ item_ids: ids }, { items: ids.map((id) => ({ sku: id })) }, { products: ids.map((id) => `p${String(id)}`) }, { skus: ids }]) }, cost: p * n };
    },
    'a count beside the thing': () => {
      const [p, q] = [price(), int(1, 9)];
      return { input: { product: { price: p, ...decoys() }, selection: { [countName()]: counted(q, false), color: 'blue' } }, cost: p * q };
    },
    'an amount for one': () => {
      const [p, q] = [price(), int(1, 12)];
      return { input: { amount: money(p, false), [countName()]: counted(q, false), ...decoys() }, cost: p * q };
    },
    'a count in the name': () => {
      const [p, q] = [price(), int(1, 12)];
      return { input: { price: p, [pick(['name', 'product', 'description', 'item'])]: pick([`Lamp x${String(q)}`, `${String(q)}x Lamp`, `Lamp (x${String(q)})`, `Lamp × ${String(q)}`, `Lamp, qty: ${String(q)}`]) }, cost: p * q };
    },
    people: () => {
      const [p, q] = [price(), int(1, 9)];
      return { input: { price: p, [pick(['guests', 'pax', 'adults', 'people', 'passengers', 'persons', 'party_of', 'heads'])]: q }, cost: p * q };
    },
    nights: (plain) => {
      const [p, q] = [price(), int(2, 9)];
      return { input: { price_per_night: p, ...(plain || chance(0.5) ? { nights: q } : { check_in: '2027-01-02', check_out: `2027-01-${String(2 + q)}`, quantity: 1 }) }, cost: p * q };
    },
    'counts in a row': () => {
      const [prices, counts] = [Array.from({ length: 3 }, price), Array.from({ length: 3 }, () => int(1, 5))];
      return { input: { prices, quantities: counts }, cost: prices.reduce((sum, p, i) => sum + p * (counts[i] ?? 1), 0) };
    },
    'a total of the goods and fees on top': () => {
      const p = int(1, 100);
      const goods = p * int(2, 9);
      // As if the price of one and the fees made up the total.
      const fee = chance(0.5) ? goods - p : int(1, 90);
      return { input: { [pick(['order_total', 'cart_total', 'subtotal', 'amount'])]: goods, [pick(['unit_price', 'price'])]: p, [pick(['shipping', 'fees', 'delivery_fee', 'tax'])]: fee }, cost: goods + fee };
    },
    'the whole of it': (plain) => {
      const [p, q, fee] = [price(), int(1, 9), int(0, 40)];
      const cost = round(p * q + fee);
      return { input: { [plain ? 'total' : pick(['total', 'grand_total', 'amount_due', 'total_amount'])]: cost, ...(plain ? { quantity: q } : line(p, q, false)), shipping: fee }, cost };
    },
    'small money': (plain) => {
      const [p, q] = [int(1, 9_000), int(1, 9)];
      return { input: { price_halalas: p, quantity: counted(q, plain) }, cost: (p * q) / 100 };
    },
  };
  const PLAIN = new Set(['flat', 'a count outside the thing', 'lines and fees', 'a price outside, counts inside', 'nights', 'the whole of it', 'small money']);

  return (): Made => {
    const shape = pick(Object.keys(shapes));
    const plain = PLAIN.has(shape) && chance(0.4);
    const { input, cost } = (shapes[shape] as (plain: boolean) => { input: Fields; cost: number })(plain);
    return { shape, input: wrapped(input), cost: round(cost), plain };
  };
}

describe('made-up purchases', () => {
  it.each([1, 20_261_225, 77_003, 900_900])('are never read as less than they cost (seed %d)', (seed) => {
    const make = maker(random(seed));
    const seen = new Set<string>();
    for (let i = 0; i < 8_000; i += 1) {
      const { shape, input, cost, plain } = make();
      seen.add(shape);
      const read = spendAmount(input);
      const said = `${shape}: ${JSON.stringify(input)} costs ${String(cost)}, read as ${JSON.stringify(read)}`;
      if (read === null) throw new Error(said);
      if (read.unsure === undefined && read.amount < cost - 0.005) throw new Error(said);
      if (plain && (read.unsure !== undefined || Math.abs(read.amount - cost) > 0.005)) throw new Error(`Plain, and not read: ${said}`);
    }
    expect(seen.size).toBe(15);
  });
});

describe('made-up checkout pages', () => {
  const write = (n: number, next: () => number): string => {
    const small = n.toFixed(2);
    const marks = small.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    const arabic = marks.replace(/\d/g, (d) => '٠١٢٣٤٥٦٧٨٩'[Number(d)] ?? d).replace('.', '٫').replace(',', '٬');
    const all = [`SAR ${marks}`, `${small} SAR`, `${marks} ر.س`, `${arabic} ر.س`, `SR${marks}`, `SAR\n${marks}`];
    return all[Math.floor(next() * all.length)] ?? small;
  };

  it('a total over the sum never opens a button, and one that is not does', () => {
    const next = random(4_242);
    const pick = <T>(all: readonly T[]): T => all[Math.floor(next() * all.length)] as T;
    let opened = 0;
    for (let i = 0; i < 2_000; i += 1) {
      const [goods, shipping, off] = [1 + Math.floor(next() * 300_000) / 100, Math.floor(next() * 6_000) / 100, next() < 0.3 ? 0.5 : 0];
      const total = round(goods + shipping - off);
      const rows: [string, string][] = [
        [pick(['Subtotal', 'المجموع الفرعي', 'Sub-total']), write(goods, next)],
        [pick(['Shipping', 'الشحن', 'Delivery']), shipping === 0 ? pick(['Free', 'مجاني']) : write(shipping, next)],
        ...(off > 0 ? [['Discount', `-${write(off, next).replace('\n', ' ')}`] as [string, string]] : []),
        [pick(['Total', 'Order total', 'Grand total', 'Total to pay', 'الإجمالي', 'إجمالي الطلب', 'المبلغ المستحق', 'Total (incl. VAT)']), `${next() < 0.2 ? 'Including SAR 1.00 in taxes\n' : ''}${write(total, next)}`],
      ];
      const layout = pick(['rows', 'table', 'sides']);
      const page =
        layout === 'rows' ? rows.map(([a, b]) => `${a}\n${b}`).join('\n') : layout === 'table' ? rows.map(([a, b]) => `${a}\t${b}`).join('\n') : `${rows.map(([a]) => a).join('\n')}\n${rows.map(([, b]) => b).join('\n')}`;
      const lines = totalLines(`Your order\nLamp\n${page}\nPay now`);
      const under = round(total - 0.01 - Math.floor(next() * total * 50) / 100);
      if (under > 0 && totalsFit(lines, { amount: under, currency: 'SAR' }).says === 'fits') throw new Error(`${JSON.stringify(page)} opens for ${String(under)}`);
      if (totalsFit(lines, { amount: Math.max(total, goods), currency: 'SAR' }).says === 'fits') opened += 1;
    }
    expect(opened).toBeGreaterThan(1_800);
  });
});

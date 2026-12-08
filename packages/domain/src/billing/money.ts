/**
 * Money.
 *
 * Minor units as an integer, plus an explicit currency. Never a float: 0.1 +
 * 0.2 is not 0.3 in binary floating point, and a rounding error in a recurring
 * charge is a rounding error that recurs. Never a bare number either — an
 * amount without a currency is not an amount, and the bug that produces is
 * charging a European customer 49 of the wrong unit.
 *
 * The minor-unit exponent varies by currency: 100 minor units is 1 USD but 100
 * JPY, because the yen has no subdivision. Formatting has to know that, which
 * is why it is a property of the currency here rather than a hardcoded 2.
 */

/** Currencies this system will quote in. Deliberately a closed set. */
export const SUPPORTED_CURRENCIES = ['USD', 'EUR', 'GBP', 'JPY'] as const;

export type Currency = (typeof SUPPORTED_CURRENCIES)[number];

/** How many decimal places each currency subdivides into. */
const MINOR_UNIT_EXPONENT: Record<Currency, number> = {
  USD: 2,
  EUR: 2,
  GBP: 2,
  JPY: 0,
};

export interface Money {
  /** Whole minor units. Cents for USD, yen for JPY. Never fractional. */
  readonly amountMinor: number;
  readonly currency: Currency;
}

export class MoneyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MoneyError';
  }
}

export function isCurrency(value: unknown): value is Currency {
  return typeof value === 'string' && (SUPPORTED_CURRENCIES as readonly string[]).includes(value);
}

/**
 * Builds an amount, refusing anything that is not a whole number of minor
 * units.
 *
 * Refusing rather than rounding is deliberate. A caller passing 10.5 cents has
 * a bug — most likely they passed major units by mistake — and rounding it
 * silently turns their bug into a charge.
 */
export function money(amountMinor: number, currency: Currency): Money {
  if (!Number.isInteger(amountMinor)) {
    throw new MoneyError('Money must be a whole number of minor units.');
  }
  if (!Number.isSafeInteger(amountMinor)) {
    throw new MoneyError('Money is outside the safe integer range.');
  }
  if (!isCurrency(currency)) {
    throw new MoneyError(`Unsupported currency: ${String(currency)}.`);
  }

  return { amountMinor, currency };
}

/** Refuses to combine currencies rather than picking one. */
function sameCurrency(left: Money, right: Money): Currency {
  if (left.currency !== right.currency) {
    throw new MoneyError(`Cannot combine ${left.currency} with ${right.currency}.`);
  }
  return left.currency;
}

export function addMoney(left: Money, right: Money): Money {
  return money(left.amountMinor + right.amountMinor, sameCurrency(left, right));
}

export function subtractMoney(left: Money, right: Money): Money {
  return money(left.amountMinor - right.amountMinor, sameCurrency(left, right));
}

/**
 * Multiplies by a whole quantity — a seat count, a number of months.
 *
 * There is deliberately no multiply-by-fraction here. Percentage discounts and
 * proration need a stated rounding rule and a stated direction, and the place
 * to make that decision is the provider's invoice, not this module: the
 * provider is what the customer is actually charged by, so computing our own
 * answer would only create a second number to disagree with.
 */
export function multiplyMoney(value: Money, quantity: number): Money {
  if (!Number.isInteger(quantity) || quantity < 0) {
    throw new MoneyError('Quantity must be a non-negative whole number.');
  }
  return money(value.amountMinor * quantity, value.currency);
}

export function isZeroMoney(value: Money): boolean {
  return value.amountMinor === 0;
}

/** Formats for display. Not for arithmetic and not for storage. */
export function formatMoney(value: Money): string {
  const exponent = MINOR_UNIT_EXPONENT[value.currency];
  const negative = value.amountMinor < 0;
  const digits = String(Math.abs(value.amountMinor)).padStart(exponent + 1, '0');
  const major = exponent === 0 ? digits : digits.slice(0, -exponent);
  const minor = exponent === 0 ? '' : `.${digits.slice(-exponent)}`;

  return `${negative ? '-' : ''}${major}${minor} ${value.currency}`;
}

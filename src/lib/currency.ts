export const DEFAULT_USD_EXCHANGE_RATE = 129;

export function toUsdAmount(priceUnits: number, exchangeRate = DEFAULT_USD_EXCHANGE_RATE): number {
  if (!priceUnits || priceUnits <= 0) return 0;
  const rate = exchangeRate > 0 ? exchangeRate : DEFAULT_USD_EXCHANGE_RATE;
  return Math.max(0.01, priceUnits / rate);
}

export function formatUsdPrice(
  priceUnits: number,
  exchangeRate = DEFAULT_USD_EXCHANGE_RATE,
  options?: { freeLabel?: string; includeCurrencyCode?: boolean }
): string {
  if (!priceUnits || priceUnits <= 0) {
    return options?.freeLabel ?? 'FREE DEMO';
  }
  const formatted = `$${toUsdAmount(priceUnits, exchangeRate).toFixed(2)}`;
  return options?.includeCurrencyCode ? `${formatted} USD` : formatted;
}

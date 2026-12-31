export interface GumroadSale {
  id: string;
  product_name: string;
  created_at: string;
  currency: string;
  price: number;
  gumroad_fee: number;
  refunded: boolean;
  chargebacked: boolean;
}

export interface GumroadCurrencyTotal {
  currency: string;
  gross: number;
  fees: number;
  net: number;
}

export interface GumroadEarnings {
  configured: boolean;
  sales: GumroadSale[];
  currencyTotals: GumroadCurrencyTotal[];
  monthlySales: { month: string; count: number }[];
  syncedAt: string;
}

export class GumroadApiError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GumroadApiError';
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function parseSale(value: unknown): GumroadSale {
  if (
    !isRecord(value) ||
    typeof value.id !== 'string' ||
    typeof value.product_name !== 'string' ||
    typeof value.created_at !== 'string' ||
    !Number.isFinite(Date.parse(value.created_at)) ||
    typeof value.currency !== 'string' ||
    !/^[a-z]{3}$/i.test(value.currency) ||
    typeof value.price !== 'number' ||
    !Number.isFinite(value.price)
  ) {
    throw new GumroadApiError('Gumroad returned a sale in an unexpected format.');
  }

  const fee =
    typeof value.gumroad_fee === 'number' && Number.isFinite(value.gumroad_fee)
      ? value.gumroad_fee
      : 0;

  return {
    id: value.id,
    product_name: value.product_name,
    created_at: value.created_at,
    currency: value.currency.toUpperCase(),
    price: value.price,
    gumroad_fee: fee,
    refunded: value.refunded === true,
    chargebacked: value.chargebacked === true
  };
}

export async function getGumroadEarnings(): Promise<GumroadEarnings> {
  const accessToken = process.env.GUMROAD_ACCESS_TOKEN;
  const productId = process.env.GUMROAD_PRODUCT_ID;
  const syncedAt = new Date().toISOString();

  if (!accessToken || !productId) {
    return {
      configured: false,
      sales: [],
      currencyTotals: [],
      monthlySales: [],
      syncedAt
    };
  }

  const firstPage = new URL('https://api.gumroad.com/v2/sales');
  firstPage.searchParams.set('access_token', accessToken);
  firstPage.searchParams.set('product_id', productId);

  const sales: GumroadSale[] = [];
  let pageUrl: URL | null = firstPage;
  let pageCount = 0;

  while (pageUrl && pageCount < 50) {
    pageCount += 1;
    const response = await fetch(pageUrl, { cache: 'no-store' });
    if (!response.ok) {
      throw new GumroadApiError(
        `Gumroad sales could not be loaded (HTTP ${response.status}).`
      );
    }

    const result: unknown = await response.json();
    if (!isRecord(result) || result.success !== true || !Array.isArray(result.sales)) {
      throw new GumroadApiError('Gumroad did not return sales data.');
    }

    sales.push(...result.sales.map(parseSale));

    if (typeof result.next_page_url !== 'string' || !result.next_page_url) {
      pageUrl = null;
      continue;
    }

    const nextPage = new URL(result.next_page_url);
    if (nextPage.origin !== 'https://api.gumroad.com') {
      throw new GumroadApiError('Gumroad returned an unexpected pagination URL.');
    }
    const pageKey = nextPage.searchParams.get('page_key');
    pageUrl = null;
    if (pageKey) {
      pageUrl = new URL('https://api.gumroad.com/v2/sales');
      pageUrl.searchParams.set('access_token', accessToken);
      pageUrl.searchParams.set('product_id', productId);
      pageUrl.searchParams.set('page_key', pageKey);
    }
  }

  if (pageUrl) {
    throw new GumroadApiError('Gumroad returned more pages than can be synced at once.');
  }

  const currencyTotals = new Map<string, GumroadCurrencyTotal>();
  const monthlySales = new Map<string, { month: string; count: number }>();
  const now = new Date();

  for (let offset = 11; offset >= 0; offset -= 1) {
    const monthDate = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - offset, 1)
    );
    const monthKey = monthDate.toISOString().slice(0, 7);
    monthlySales.set(monthKey, {
      month: new Intl.DateTimeFormat('en', {
        month: 'short',
        timeZone: 'UTC'
      }).format(monthDate),
      count: 0
    });
  }

  for (const sale of sales) {
    if (sale.refunded || sale.chargebacked) continue;

    const total = currencyTotals.get(sale.currency) ?? {
      currency: sale.currency,
      gross: 0,
      fees: 0,
      net: 0
    };
    total.gross += sale.price;
    total.fees += sale.gumroad_fee;
    total.net += sale.price - sale.gumroad_fee;
    currencyTotals.set(sale.currency, total);

    const monthKey = sale.created_at.slice(0, 7);
    const month = monthlySales.get(monthKey);
    if (month) {
      month.count += 1;
    }
  }

  return {
    configured: true,
    sales: sales.sort(
      (a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)
    ),
    currencyTotals: Array.from(currencyTotals.values()),
    monthlySales: Array.from(monthlySales.values()),
    syncedAt
  };
}

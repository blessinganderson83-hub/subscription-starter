import { createHmac, timingSafeEqual } from 'crypto';

export interface SelarOrderRow {
  order_code: string;
  event_id: string;
  user_id: string;
  store_id: string;
  product_id: string;
  product_code: string;
  product_name: string;
  currency: string;
  gross_amount: number;
  net_amount: number | null;
  paid_at: string;
  updated_at: string;
}

export interface SelarWebhookPayload {
  id: string;
  type: string;
  test: boolean;
  store: {
    id: string | number;
  };
  data: {
    order: {
      code: string;
      is_free: boolean;
      currency: string;
      total_amount: number;
      merchant_earnings: number;
      paid_at: string;
    };
    items: {
      product: {
        id: string | number;
        code: string;
        name: string;
      };
      total_amount: number;
    }[];
  };
}

export function verifySelarSignature(
  headers: Headers,
  rawBody: string,
  signingSecret: string,
  now = Date.now()
) {
  const webhookId = headers.get('webhook-id');
  const timestamp = headers.get('webhook-timestamp');
  const signatureHeader = headers.get('webhook-signature');

  if (!webhookId || !timestamp || !signatureHeader) {
    return false;
  }

  const timestampSeconds = Number(timestamp);
  if (
    !Number.isInteger(timestampSeconds) ||
    Math.abs(Math.floor(now / 1000) - timestampSeconds) > 300
  ) {
    return false;
  }

  const encodedSecret = signingSecret.startsWith('whsec_')
    ? signingSecret.slice('whsec_'.length)
    : '';
  if (!encodedSecret) return false;

  const secret = Buffer.from(encodedSecret, 'base64');
  if (!secret.length) return false;

  const expected = createHmac('sha256', secret)
    .update(`${webhookId}.${timestamp}.${rawBody}`)
    .digest();

  return signatureHeader.split(/\s+/).some((entry) => {
    const [version, signature] = entry.split(',', 2);
    if (version !== 'v1' || !signature) return false;
    const received = Buffer.from(signature, 'base64');
    return (
      received.length === expected.length &&
      timingSafeEqual(received, expected)
    );
  });
}

export function isSelarWebhookPayload(
  value: unknown
): value is SelarWebhookPayload {
  if (!value || typeof value !== 'object') return false;
  const payload = value as Partial<SelarWebhookPayload>;
  const order = payload.data?.order;

  return (
    typeof payload.id === 'string' &&
    typeof payload.type === 'string' &&
    typeof payload.test === 'boolean' &&
    (typeof payload.store?.id === 'string' ||
      typeof payload.store?.id === 'number') &&
    typeof order?.code === 'string' &&
    typeof order.is_free === 'boolean' &&
    typeof order.currency === 'string' &&
    /^[a-z]{3}$/i.test(order.currency) &&
    typeof order.total_amount === 'number' &&
    Number.isFinite(order.total_amount) &&
    typeof order.merchant_earnings === 'number' &&
    Number.isFinite(order.merchant_earnings) &&
    typeof order.paid_at === 'string' &&
    Number.isFinite(Date.parse(order.paid_at)) &&
    Array.isArray(payload.data?.items) &&
    payload.data.items.every(
      (item) =>
        typeof item?.product?.id !== 'undefined' &&
        typeof item.product.code === 'string' &&
        typeof item.product.name === 'string' &&
        typeof item.total_amount === 'number' &&
        Number.isFinite(item.total_amount)
    )
  );
}

export function getSupabaseCredentials() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceRoleKey) {
    throw new Error('Supabase service credentials are not configured.');
  }

  return { url, serviceRoleKey };
}

export async function getSelarOrders(userId: string) {
  const { url, serviceRoleKey } = getSupabaseCredentials();
  const endpoint = new URL('/rest/v1/selar_orders', url);
  endpoint.searchParams.set('select', '*');
  endpoint.searchParams.set('user_id', `eq.${userId}`);
  endpoint.searchParams.set('order', 'paid_at.desc');

  const response = await fetch(endpoint, {
    headers: {
      apikey: serviceRoleKey,
      authorization: `Bearer ${serviceRoleKey}`
    },
    cache: 'no-store'
  });
  if (!response.ok) {
    throw new Error(`Selar sales could not be loaded (HTTP ${response.status}).`);
  }

  const data: unknown = await response.json();
  if (
    !Array.isArray(data) ||
    !data.every(
      (row) =>
        row &&
        typeof row === 'object' &&
        typeof row.order_code === 'string' &&
        typeof row.product_name === 'string' &&
        typeof row.currency === 'string' &&
        typeof row.gross_amount === 'number' &&
        typeof row.paid_at === 'string'
    )
  ) {
    throw new Error('Supabase returned Selar orders in an unexpected format.');
  }

  return data as SelarOrderRow[];
}

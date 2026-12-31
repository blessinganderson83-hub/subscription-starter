import { NextResponse } from 'next/server';
import {
  getSupabaseCredentials,
  isSelarWebhookPayload,
  verifySelarSignature
} from '@/utils/earnings/selar';

export const runtime = 'nodejs';

const MAX_BODY_BYTES = 1_000_000;

async function readRawBody(request: Request) {
  const contentLength = Number(request.headers.get('content-length'));
  if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
    throw new RangeError('Webhook body is too large.');
  }

  const reader = request.body?.getReader();
  if (!reader) return '';

  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY_BYTES) {
      await reader.cancel();
      throw new RangeError('Webhook body is too large.');
    }
    chunks.push(value);
  }

  return Buffer.concat(chunks).toString('utf8');
}

export async function POST(request: Request) {
  const signingSecret = process.env.SELAR_WEBHOOK_SECRET;
  const expectedStoreId = process.env.SELAR_STORE_ID;
  const expectedProductCode = process.env.SELAR_PRODUCT_CODE;
  const expectedProductId = process.env.SELAR_PRODUCT_ID;
  const ownerId = process.env.EARNINGS_OWNER_USER_ID;

  if (
    !signingSecret ||
    !expectedStoreId ||
    (!expectedProductCode && !expectedProductId) ||
    !ownerId
  ) {
    return NextResponse.json(
      { error: 'Selar webhook configuration is incomplete.' },
      { status: 503 }
    );
  }

  let rawBody: string;
  try {
    rawBody = await readRawBody(request);
  } catch (error) {
    if (error instanceof RangeError) {
      return NextResponse.json({ error: error.message }, { status: 413 });
    }
    throw error;
  }

  if (
    !verifySelarSignature(request.headers, rawBody, signingSecret) ||
    request.headers.get('webhook-event') === null
  ) {
    return NextResponse.json({ error: 'Invalid webhook signature.' }, { status: 401 });
  }

  let event: unknown;
  try {
    event = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: 'Invalid JSON payload.' }, { status: 400 });
  }

  if (
    !event ||
    typeof event !== 'object' ||
    !('type' in event) ||
    typeof event.type !== 'string' ||
    event.type !== request.headers.get('webhook-event')
  ) {
    return NextResponse.json({ error: 'Webhook event type mismatch.' }, { status: 400 });
  }

  if (
    !('id' in event) ||
    typeof event.id !== 'string' ||
    event.id !== request.headers.get('webhook-id')
  ) {
    return NextResponse.json({ error: 'Webhook event ID mismatch.' }, { status: 400 });
  }

  if (event.type !== 'order.completed') {
    return NextResponse.json({ received: true, ignored: true });
  }

  if (!isSelarWebhookPayload(event)) {
    return NextResponse.json({ error: 'Unexpected Selar event payload.' }, { status: 400 });
  }

  if (event.test) {
    return NextResponse.json({ received: true, test: true });
  }

  if (String(event.store.id) !== expectedStoreId) {
    return NextResponse.json({ received: true, ignored: true });
  }

  const matchingItems = event.data.items.filter(({ product }) => {
    return (
      (!expectedProductCode || product.code === expectedProductCode) &&
      (!expectedProductId || String(product.id) === expectedProductId)
    );
  });

  if (!matchingItems.length) {
    return NextResponse.json({ received: true, ignored: true });
  }

  const order = event.data.order;
  const grossAmount = matchingItems.reduce(
    (total, item) => total + item.total_amount,
    0
  );
  if (order.is_free || grossAmount <= 0) {
    return NextResponse.json({ received: true, ignored: true });
  }

  const netAmount =
    matchingItems.length === event.data.items.length
      ? order.merchant_earnings
      : null;
  const firstProduct = matchingItems[0].product;
  const { url, serviceRoleKey } = getSupabaseCredentials();
  const endpoint = new URL('/rest/v1/selar_orders', url);
  endpoint.searchParams.set('on_conflict', 'order_code');
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      apikey: serviceRoleKey,
      authorization: `Bearer ${serviceRoleKey}`,
      'content-type': 'application/json',
      prefer: 'resolution=merge-duplicates'
    },
    body: JSON.stringify({
      order_code: order.code,
      event_id: event.id,
      user_id: ownerId,
      store_id: String(event.store.id),
      product_id: String(firstProduct.id),
      product_code: firstProduct.code,
      product_name: firstProduct.name,
      currency: order.currency.toUpperCase(),
      gross_amount: grossAmount,
      net_amount: netAmount,
      paid_at: new Date(order.paid_at).toISOString(),
      updated_at: new Date().toISOString()
    })
  });

  if (!response.ok) {
    console.error(
      'Failed to store Selar order:',
      response.status,
      await response.text()
    );
    return NextResponse.json(
      { error: 'Selar order could not be stored.' },
      { status: 500 }
    );
  }

  return NextResponse.json({ received: true });
}

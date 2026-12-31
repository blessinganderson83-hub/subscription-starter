import {
  ArrowDownLeft,
  ArrowUpRight,
  Clock3,
  Download,
  ExternalLink,
  Store,
  TrendingUp
} from 'lucide-react';
import { notFound, redirect } from 'next/navigation';
import { createClient } from '@/utils/supabase/server';
import { getUser } from '@/utils/supabase/queries';
import {
  getGumroadEarnings,
  GumroadApiError,
  type GumroadSale
} from '@/utils/earnings/gumroad';
import { getSelarOrders, type SelarOrderRow } from '@/utils/earnings/selar';

const channels = [
  {
    name: 'CVPilot Live App',
    detail: 'cvpilot.pages.dev',
    href: 'https://cvpilot.pages.dev'
  },
  {
    name: 'CVPilot on Selar',
    detail: 'Nigerian storefront · ₦35,000',
    href: 'https://selar.com/75t7o6u3u5'
  },
  {
    name: 'CVPilot on Gumroad',
    detail: 'International storefront · $25',
    href: 'https://grokster257.gumroad.com/l/evwicv'
  }
];

function formatAmount(amount: number, currency: string) {
  return new Intl.NumberFormat('en', {
    style: 'currency',
    currency
  }).format(amount / 100);
}

function formatMajorAmount(amount: number, currency: string) {
  return new Intl.NumberFormat('en', {
    style: 'currency',
    currency
  }).format(amount);
}

function saleStatus(sale: GumroadSale) {
  if (sale.refunded) return 'Refunded';
  if (sale.chargebacked) return 'Chargeback';
  return 'Paid';
}

export default async function EarningsPage() {
  const supabase = createClient();
  const user = await getUser(supabase);

  if (!user) {
    return redirect('/signin');
  }
  if (
    !process.env.EARNINGS_OWNER_USER_ID ||
    user.id !== process.env.EARNINGS_OWNER_USER_ID
  ) {
    return notFound();
  }

  let gumroad = null;
  let gumroadError: string | null = null;
  let selarOrders: SelarOrderRow[] = [];
  let selarError: string | null = null;
  try {
    gumroad = await getGumroadEarnings();
  } catch (error) {
    if (!(error instanceof GumroadApiError)) throw error;
    gumroadError = error.message;
  }
  try {
    selarOrders = await getSelarOrders(user.id);
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    selarError = error.message;
  }

  const paidSales =
    gumroad?.sales.filter((sale) => !sale.refunded && !sale.chargebacked) ?? [];
  const selarGrossByCurrency = new Map<string, number>();
  for (const order of selarOrders) {
    selarGrossByCurrency.set(
      order.currency,
      (selarGrossByCurrency.get(order.currency) ?? 0) + order.gross_amount
    );
  }
  const selarGrossAmounts = Array.from(selarGrossByCurrency.entries()).map(
    ([currency, amount]) => ({
      currency,
      amount: formatMajorAmount(amount, currency)
    })
  );
  const peakMonthlySales = Math.max(
    1,
    ...(gumroad?.monthlySales.map(({ count }) => count) ?? [])
  );
  const netAmounts =
    gumroad?.currencyTotals.map(({ currency, net }) => ({
      currency,
      amount: formatAmount(net, currency)
    })) ??
    [];
  const selarWebhookConfigured = Boolean(
    process.env.SELAR_WEBHOOK_SECRET &&
      process.env.SELAR_STORE_ID &&
      (process.env.SELAR_PRODUCT_CODE || process.env.SELAR_PRODUCT_ID)
  );
  const transactions = [
    ...(gumroad?.sales.map((sale) => ({
      id: `gumroad-${sale.id}`,
      name: sale.product_name,
      date: sale.created_at,
      status: saleStatus(sale),
      amount: formatAmount(sale.price, sale.currency)
    })) ?? []),
    ...selarOrders.map((order) => ({
      id: `selar-${order.order_code}`,
      name: order.product_name,
      date: order.paid_at,
      status: 'Paid',
      amount: formatMajorAmount(order.gross_amount, order.currency)
    }))
  ]
    .sort((a, b) => Date.parse(b.date) - Date.parse(a.date))
    .slice(0, 8);

  return (
    <section className="min-h-[calc(100dvh-5rem)] bg-[#09090b] px-4 py-8 sm:px-6 sm:py-12 lg:px-8">
      <div className="mx-auto max-w-6xl">
        <div className="mb-8 flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="mb-2 text-sm font-medium uppercase tracking-[0.18em] text-zinc-500">
              Creator account
            </p>
            <h1 className="text-3xl font-bold text-white sm:text-4xl">
              Earnings
            </h1>
          </div>
          <a
            href="https://dashboard.gumroad.com/sales"
            target="_blank"
            rel="noreferrer"
            className="inline-flex h-11 items-center justify-center gap-2 rounded-lg border border-zinc-700 bg-zinc-900 px-4 text-sm font-semibold text-white transition hover:border-zinc-600 hover:bg-zinc-800"
          >
            <ExternalLink className="h-4 w-4" />
            Open sales dashboard
          </a>
        </div>

        <div className="grid gap-4 md:grid-cols-3">
          <article className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-5">
            <div className="mb-6 flex items-center justify-between">
              <p className="text-sm font-medium text-zinc-400">Gumroad sales</p>
              <Store className="h-5 w-5 text-emerald-400" />
            </div>
            <p className="text-3xl font-bold tracking-tight text-white">
              {gumroad?.configured ? paidSales.length : '--'}
            </p>
            <p className="mt-2 flex items-center gap-1 text-sm text-zinc-500">
              <TrendingUp className="h-4 w-4 text-emerald-400" />
              Completed orders
            </p>
          </article>

          <article className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-5">
            <div className="mb-6 flex items-center justify-between">
              <p className="text-sm font-medium text-zinc-400">Gumroad net earnings</p>
              <ArrowDownLeft className="h-5 w-5 text-violet-400" />
            </div>
            {netAmounts.length ? (
              <div className="space-y-1">
                {netAmounts.map(({ currency, amount }) => (
                  <p key={currency} className="text-2xl font-bold tracking-tight text-white">
                    {amount}
                  </p>
                ))}
              </div>
            ) : (
              <p className="text-3xl font-bold tracking-tight text-white">
                {gumroad?.configured ? '$0.00' : '--'}
              </p>
            )}
            <p className="mt-2 text-sm text-zinc-500">After Gumroad fees, by currency</p>
          </article>

          <article className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-5">
            <div className="mb-6 flex items-center justify-between">
              <p className="text-sm font-medium text-zinc-400">Selar gross sales</p>
              <Clock3 className="h-5 w-5 text-amber-300" />
            </div>
            {selarGrossAmounts.length ? (
              <div className="space-y-1">
                {selarGrossAmounts.map(({ currency, amount }) => (
                  <p key={currency} className="text-2xl font-bold tracking-tight text-white">
                    {amount}
                  </p>
                ))}
              </div>
            ) : (
              <p className="text-2xl font-bold tracking-tight text-white">
                {selarError ? 'Unavailable' : '--'}
              </p>
            )}
            <p className="mt-2 text-sm text-zinc-500">
              {selarOrders.length
                ? `${selarOrders.length} matched order${selarOrders.length === 1 ? '' : 's'}`
                : selarWebhookConfigured
                  ? 'Waiting for first order'
                  : 'Webhook setup required'}
            </p>
          </article>
        </div>

        {gumroadError && (
          <div
            role="alert"
            className="mt-4 rounded-lg border border-red-900/70 bg-red-950/30 px-4 py-3 text-sm text-red-200"
          >
            {gumroadError}
          </div>
        )}
        {gumroad && !gumroad.configured && (
          <div className="mt-4 rounded-lg border border-amber-900/70 bg-amber-950/20 px-4 py-3 text-sm text-amber-100">
            Add <code>GUMROAD_ACCESS_TOKEN</code> and <code>GUMROAD_PRODUCT_ID</code>{' '}
            to the server environment to load live sales.
          </div>
        )}
        {selarError && (
          <div
            role="alert"
            className="mt-4 rounded-lg border border-red-900/70 bg-red-950/30 px-4 py-3 text-sm text-red-200"
          >
            {selarError}
          </div>
        )}

        <div className="mt-4 grid gap-4 lg:grid-cols-[1.55fr_1fr]">
          <article className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-5 sm:p-6">
            <div className="mb-7 flex items-start justify-between">
              <div>
                <p className="font-semibold text-white">Completed Gumroad sales</p>
                <p className="mt-1 text-sm text-zinc-500">Last 12 months</p>
              </div>
              <div className="text-right">
                <p className="text-lg font-bold text-white">{paidSales.length}</p>
                <p className="text-xs text-zinc-500">orders</p>
              </div>
            </div>
            <div className="flex h-52 items-end gap-2 border-b border-zinc-800 pb-px sm:gap-3">
              {(gumroad?.monthlySales ?? []).map(({ month, count }) => (
                <div
                  key={month}
                  className="group relative flex h-full flex-1 items-end"
                  aria-label={`${month}: ${count} completed sales`}
                >
                  <div
                    className="w-full rounded-t-sm bg-gradient-to-t from-violet-700 to-violet-400 transition group-hover:from-violet-600 group-hover:to-violet-300"
                    style={{
                      height: count ? `${Math.max(4, (count / peakMonthlySales) * 100)}%` : '0%'
                    }}
                  />
                </div>
              ))}
            </div>
            <div className="mt-3 flex justify-between text-xs text-zinc-600">
              {(gumroad?.monthlySales ?? []).filter((_, index) => index % 3 === 0).map(
                ({ month }) => <span key={month}>{month}</span>
              )}
            </div>
          </article>

          <article className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-5 sm:p-6">
            <div className="mb-6">
              <p className="font-semibold text-white">Means of earning</p>
              <p className="mt-1 text-sm text-zinc-500">
                CVPilot sales channels
              </p>
            </div>
            <div className="space-y-3">
              {channels.map((channel) => (
                <a
                  key={channel.name}
                  href={channel.href}
                  target="_blank"
                  rel="noreferrer"
                  className="flex items-center justify-between rounded-lg border border-zinc-800 bg-black/30 p-4 transition hover:border-violet-500/50 hover:bg-zinc-900"
                >
                  <div>
                    <p className="text-sm font-semibold text-white">{channel.name}</p>
                    <p className="mt-1 text-xs text-zinc-500">{channel.detail}</p>
                  </div>
                  <ExternalLink className="h-4 w-4 text-zinc-400" />
                </a>
              ))}
            </div>
          </article>
        </div>

        <article className="mt-4 overflow-hidden rounded-xl border border-zinc-800 bg-zinc-900/60">
          <div className="flex items-center justify-between border-b border-zinc-800 px-5 py-5 sm:px-6">
            <div>
              <p className="font-semibold text-white">Recent orders</p>
              <p className="mt-1 text-sm text-zinc-500">
                Gumroad sales and Selar webhook orders
              </p>
            </div>
            <a
              href="https://dashboard.gumroad.com/sales"
              target="_blank"
              rel="noreferrer"
              aria-label="Open Gumroad sales dashboard"
              className="text-zinc-400 transition hover:text-white"
            >
              <Download className="h-4 w-4" />
            </a>
          </div>
          {transactions.length ? (
            <div className="divide-y divide-zinc-800">
              {transactions.map((transaction) => (
                <div
                  key={transaction.id}
                  className="grid grid-cols-[1fr_auto] items-center gap-4 px-5 py-4 sm:grid-cols-[1fr_180px_100px] sm:px-6"
                >
                  <div className="flex items-center gap-3">
                    <div className="flex h-9 w-9 items-center justify-center rounded-full bg-emerald-400/10">
                      <ArrowUpRight className="h-4 w-4 text-emerald-400" />
                    </div>
                    <div>
                      <p className="text-sm font-medium text-white">
                        {transaction.name}
                      </p>
                      <p className="mt-0.5 text-xs text-zinc-500">
                        {new Date(transaction.date).toLocaleDateString('en')}
                      </p>
                    </div>
                  </div>
                  <span
                    className={`hidden w-fit justify-self-end rounded-full px-2.5 py-1 text-xs font-medium sm:inline-flex ${
                      transaction.status === 'Paid'
                        ? 'bg-emerald-400/10 text-emerald-400'
                        : 'bg-amber-400/10 text-amber-300'
                    }`}
                  >
                    {transaction.status}
                  </span>
                  <p className="justify-self-end text-sm font-semibold text-white">
                    {transaction.amount}
                  </p>
                </div>
              ))}
            </div>
          ) : (
            <div className="px-5 py-10 text-center text-sm text-zinc-500">
              No sales have synced yet.
            </div>
          )}
        </article>
      </div>
    </section>
  );
}

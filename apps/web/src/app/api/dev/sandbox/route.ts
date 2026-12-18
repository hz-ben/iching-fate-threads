import { desc, eq } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getDb, getDbDriverMode } from '@/db/client';
import { orders, reportJobs } from '@/db/schema';
import { getAiModelId, getAiProviderMode } from '@/lib/ai-provider';
import {
  clearLocalMailboxEmails,
  deliverClaimedReportEmail,
  getLocalMailboxEmails,
} from '@/lib/email';
import { runReportJobWorker } from '@/lib/paid-report-gen';
import {
  __getCommercialMemorySnapshotForTests,
  applyStripeLifecycleEvent,
  findSweepableJobsAndEmails,
  getOrderById,
} from '@/lib/store-commercial';

export const runtime = 'nodejs';

function isSandboxAllowed(): boolean {
  if (process.env.NODE_ENV === 'production') return false;
  return true;
}

function maskEmail(email: string): string {
  const [local, domain] = email.split('@');
  if (!domain) return '***';
  const head = local.slice(0, 2);
  return `${head}***@${domain}`;
}

export async function GET() {
  if (!isSandboxAllowed()) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }

  const db = getDb();
  const dbMode = getDbDriverMode();
  const aiMode = getAiProviderMode();
  const freeModel = getAiModelId('free');
  const paidModel = getAiModelId('paid');
  const stripeMode = process.env.STRIPE_SECRET_KEY?.trim() ? 'stripe_live_or_test' : 'demo_simulator';
  const emailMode = process.env.RESEND_API_KEY?.trim() ? 'resend' : 'local_mailbox';

  let recentOrders: Array<{
    id: string;
    emailMasked: string;
    paymentStatus: string;
    entitlementStatus: string;
    amountCents: number;
    refundedCents: number;
    jobStatus: string | null;
    completedSections: number;
    deleted: boolean;
    createdAt: string;
  }> = [];

  if (db) {
    const rows = await db
      .select()
      .from(orders)
      .orderBy(desc(orders.createdAt))
      .limit(10);

    for (const o of rows) {
      const jobs = await db.select().from(reportJobs).where(eq(reportJobs.orderId, o.id)).limit(1);
      const job = jobs[0];
      const sections = job ? Object.keys((job.sectionCheckpoints as Record<string, unknown>) ?? {}).length : 0;
      recentOrders.push({
        id: o.id,
        emailMasked: maskEmail(o.email),
        paymentStatus: o.paymentStatus,
        entitlementStatus: o.entitlementStatus,
        amountCents: o.amountCents,
        refundedCents: o.refundedCents,
        jobStatus: job?.status ?? null,
        completedSections: sections,
        deleted: Boolean(o.deletedAt),
        createdAt: o.createdAt.toISOString(),
      });
    }
  } else {
    const snap = __getCommercialMemorySnapshotForTests();
    const sorted = [...snap.orders].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()).slice(0, 10);
    recentOrders = sorted.map((o) => {
      const job = snap.jobs.find((j) => j.orderId === o.id);
      return {
        id: o.id,
        emailMasked: maskEmail(o.email),
        paymentStatus: o.paymentStatus,
        entitlementStatus: o.entitlementStatus,
        amountCents: o.amountCents,
        refundedCents: o.refundedCents,
        jobStatus: job?.status ?? null,
        completedSections: job ? Object.keys(job.sectionCheckpoints).length : 0,
        deleted: Boolean(o.deletedAt),
        createdAt: o.createdAt.toISOString(),
      };
    });
  }

  return NextResponse.json({
    env: {
      dbMode,
      aiMode,
      freeModel,
      paidModel,
      stripeMode,
      emailMode,
    },
    emails: getLocalMailboxEmails(),
    recentOrders,
  });
}

const SandboxActionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('run_sweeper'),
    forceImmediate: z.boolean().optional(),
    background: z.boolean().optional(),
  }),
  z.object({ action: z.literal('clear_mailbox') }),
  z.object({
    action: z.literal('simulate_stripe'),
    orderId: z.string().uuid(),
    eventType: z.enum([
      'checkout.session.completed',
      'charge.refunded',
      'charge.dispute.created',
      'charge.dispute.closed',
    ]),
    amountCents: z.number().int().nonnegative().optional(),
    disputeOutcome: z.enum(['won', 'lost']).optional(),
    background: z.boolean().optional(),
  }),
]);

export async function POST(req: Request) {
  if (!isSandboxAllowed()) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }

  let body: z.infer<typeof SandboxActionSchema>;
  try {
    body = SandboxActionSchema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: 'Invalid sandbox action payload' }, { status: 400 });
  }

  if (body.action === 'clear_mailbox') {
    clearLocalMailboxEmails();
    return NextResponse.json({ ok: true });
  }

  if (body.action === 'run_sweeper') {
    const scanTime = body.forceImmediate ? new Date(Date.now() + 3_600_000) : new Date();
    const initialSweep = await findSweepableJobsAndEmails(scanTime);

    const runSweep = async () => {
      let jobsProcessed = 0;
      for (const jobId of initialSweep.jobIds) {
        const r = await runReportJobWorker(jobId);
        if (r.status !== 'skipped') jobsProcessed++;
      }
      const postSweep = await findSweepableJobsAndEmails(scanTime);
      const allEmailIds = [...new Set([...initialSweep.emailIds, ...postSweep.emailIds])];
      let emailsSent = 0;
      for (const emailId of allEmailIds) {
        const ok = await deliverClaimedReportEmail(emailId);
        if (ok) emailsSent++;
      }
      return { jobsProcessed, emailsSent };
    };

    if (body.background) {
      void runSweep().catch((err) => console.error('[sandbox-sweeper] error:', err));
      return NextResponse.json({
        ok: true,
        dispatchedInBackground: true,
        sweptJobsFound: initialSweep.jobIds.length,
        sweptEmailsFound: initialSweep.emailIds.length,
      });
    }

    const { jobsProcessed, emailsSent } = await runSweep();
    return NextResponse.json({
      ok: true,
      sweptJobsFound: initialSweep.jobIds.length,
      jobsProcessed,
      emailsSent,
    });
  }

  // simulate_stripe
  const order = await getOrderById(body.orderId);
  if (!order) {
    return NextResponse.json({ error: 'Order not found' }, { status: 404 });
  }
  if (order.paymentProvider && order.paymentProvider !== 'stripe' && order.paymentProvider !== 'demo') {
    return NextResponse.json(
      { error: `Cannot simulate Stripe events on ${order.paymentProvider} order.` },
      { status: 400 },
    );
  }

  const eventId = `evt_sandbox_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const res = await applyStripeLifecycleEvent({
    eventId,
    eventType: body.eventType,
    orderIdHint: order.id,
    stripeSessionId: order.stripeSessionId ?? undefined,
    stripePaymentIntentId: order.stripePaymentIntentId ?? `pi_sandbox_${order.id.slice(0, 8)}`,
    paymentStatus: body.eventType === 'checkout.session.completed' ? 'paid' : undefined,
    amountTotalCents: order.amountCents,
    currency: order.currency,
    refundedCentsTotal:
      body.eventType === 'charge.refunded' ? (body.amountCents ?? order.amountCents) : undefined,
    disputeStatus: body.eventType === 'charge.dispute.closed' ? (body.disputeOutcome ?? 'won') : undefined,
  });

  if (res.job && res.order?.entitlementStatus === 'active') {
    if (body.background) {
      void runReportJobWorker(res.job.id).catch((err) =>
        console.error('[sandbox-stripe] worker error:', err),
      );
    } else {
      await runReportJobWorker(res.job.id);
    }
  }

  return NextResponse.json({
    ok: true,
    outcome: res.outcome,
    orderPaymentStatus: res.order?.paymentStatus,
    orderEntitlementStatus: res.order?.entitlementStatus,
  });
}

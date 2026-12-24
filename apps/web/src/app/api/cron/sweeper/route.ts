import { NextResponse } from 'next/server';
import { expireDueBonusLots } from '@/lib/credits/ledger';
import { deliverClaimedReportEmail } from '@/lib/email';
import { runReportJobWorker } from '@/lib/paid-report-gen';
import {
  findSweepableJobsAndEmails,
  replayUnmatchedPaymentEvents,
} from '@/lib/store-commercial';

export const runtime = 'nodejs';

export async function GET(req: Request) {
  const cronSecret = process.env.CRON_SECRET?.trim();
  if (!cronSecret && process.env.NODE_ENV === 'production') {
    return NextResponse.json({ error: 'CRON_SECRET is not configured.' }, { status: 503 });
  }
  if (cronSecret) {
    const auth = req.headers.get('authorization');
    if (auth !== `Bearer ${cronSecret}`) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
  }

  // Sweep report jobs and email deliveries FIRST so unmatched payment events never starve reports (P2-3)
  const initialSweep = await findSweepableJobsAndEmails(new Date());
  let jobsProcessed = 0;
  for (const jobId of initialSweep.jobIds) {
    const r = await runReportJobWorker(jobId);
    if (r.status !== 'skipped') jobsProcessed++;
  }

  const postSweep = await findSweepableJobsAndEmails(new Date());
  const allEmailIds = [...new Set([...initialSweep.emailIds, ...postSweep.emailIds])];
  let emailsSent = 0;
  for (const emailId of allEmailIds) {
    const ok = await deliverClaimedReportEmail(emailId);
    if (ok) emailsSent++;
  }

  const unmatchedReplay = await replayUnmatchedPaymentEvents(50);
  const expirySweep = await expireDueBonusLots(new Date());

  return NextResponse.json({
    ok: true,
    unmatchedScanned: unmatchedReplay.scanned,
    unmatchedReplayed: unmatchedReplay.replayed,
    unmatchedDeadLettered: unmatchedReplay.deadLettered,
    sweptJobsFound: initialSweep.jobIds.length,
    jobsProcessed,
    sweptEmailsFound: allEmailIds.length,
    emailsSent,
    expiredBonusLots: expirySweep.expiredLots,
    expiredBonusCredits: expirySweep.expiredCredits,
  });
}

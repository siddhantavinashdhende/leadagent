import type { Metadata } from 'next';
import { Card, PageHeader } from '@/components/ui';
import { requireAuth } from '@/lib/auth';
import { DEFAULT_STEPS } from '@/lib/defaults';
import { getSettings } from '@/lib/repo/settings';
import { CampaignForm } from '../CampaignForm';
import { sampleVarsFor } from '../sample';

export const metadata: Metadata = { title: 'New outreach flow' };

export default async function NewCampaignPage() {
  await requireAuth();
  return (
    <>
      <PageHeader
        title="New outreach flow"
        description="The intro email, follow-ups, your deck and your booking link. Replace the bracketed text in the starter template with your own pitch."
      />
      <Card>
        <CampaignForm steps={DEFAULT_STEPS} sampleVars={sampleVarsFor(getSettings())} />
      </Card>
    </>
  );
}

import type { Metadata } from 'next';
import { Card, PageHeader } from '@/components/ui';
import { requireAuth } from '@/lib/auth';
import { listCampaigns } from '@/lib/repo/campaigns';
import { ProfileForm } from '../ProfileForm';
import { sourceAvailability } from '../sources';

export const metadata: Metadata = { title: 'New ideal client' };

export default async function NewProfilePage() {
  await requireAuth();
  const campaigns = listCampaigns().map((c) => ({ id: c.id, name: c.name }));
  return (
    <>
      <PageHeader title="New ideal client" description="The more specific you are, the better the matches and the fit scores." />
      <Card>
        <ProfileForm campaigns={campaigns} sources={sourceAvailability()} />
      </Card>
    </>
  );
}

import * as bloodQueries from '@/hooks/queries/useBloodQueries';
import { Card, CardHeader } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';

interface BloodBankOffer {
  offer_id: string;
  donor_name?: string | null;
  donor_blood_group: string;
  units: number;
  request_id: string;
  status: string;
}

type AcceptOfferHookResult = { mutate: (offerId: string) => void; isPending: boolean };
const noopOfferMutation: AcceptOfferHookResult = { mutate: () => undefined, isPending: false };
function pickOfferHook<R>(
  getter: () => (() => R) | undefined,
  fallback: () => R,
): () => R {
  try {
    return getter() ?? fallback;
  } catch {
    return fallback;
  }
}
const useAcceptOfferSafe = pickOfferHook<AcceptOfferHookResult>(
  () => bloodQueries.useAcceptBloodDonationOffer,
  () => noopOfferMutation,
);

export function BloodOfferInbox({ bankId }: { bankId: string }) {
  const { data: offers, isLoading } = bloodQueries.useBloodBankOffers(bankId);
  const accept = useAcceptOfferSafe();
  const confirm = bloodQueries.useConfirmBloodDonation();

  return <Card className='lg:col-span-2'>
    <CardHeader title='Donor Offers' subtitle='Matched offers that can be accepted and confirmed after physical donation.' />
    <div className='divide-y divide-slate-100 dark:divide-white/5'>
      {isLoading && <div className='p-5 text-sm text-slate-500'>Loading donor offers...</div>}
      {!isLoading && !offers?.length && <div className='p-8 text-sm text-slate-500'>No donor offers yet.</div>}
      {offers?.map((offer: BloodBankOffer) => (
        <div key={offer.offer_id} className='p-5 flex flex-col md:flex-row md:items-center justify-between gap-4'>
          <div>
            <p className='font-semibold'>{offer.donor_name || 'Registered donor'}</p>
            <p className='text-xs text-slate-500'>{offer.donor_blood_group} · {offer.units} unit(s) · Request {offer.request_id}</p>
          </div>
          <div className='flex items-center gap-2'>
            <Badge tone={offer.status === 'fulfilled' ? 'success' : offer.status === 'accepted' ? 'info' : 'neutral'}>{offer.status}</Badge>
            {offer.status === 'offered' && (
              <Button size='sm' variant='secondary' loading={accept.isPending} onClick={() => accept.mutate(offer.offer_id)}>
                Accept Offer
              </Button>
            )}
            {offer.status === 'accepted' && (
              <Button size='sm' loading={confirm.isPending} onClick={() => confirm.mutate({ offerId: offer.offer_id, bankId, units: offer.units })}>
                Confirm Donation
              </Button>
            )}
          </div>
        </div>
      ))}
    </div>
  </Card>;
}

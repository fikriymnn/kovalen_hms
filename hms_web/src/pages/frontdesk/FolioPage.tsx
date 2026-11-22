/** Folio tanpa kamar (master folio grup / folio non-tamu): tagihan, pembayaran, void, tutup. */
import { useMutation } from '@tanstack/react-query';
import { Link, useParams } from '@tanstack/react-router';
import { ArrowLeft, CreditCard, Lock, Receipt } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, unwrap } from '../../api/client';
import { can } from '../../auth/AuthProvider';
import { useToast } from '../../components/Toaster';
import { Button, Dialog, Spinner } from '../../components/ui';
import { useFolio, type Folio, type FolioLine } from '../../lib/frontdesk';
import { useGroup } from '../../lib/groups';
import { usePropertyFromRoute } from '../../lib/property';
import { ph } from '../../lib/queries';
import { money } from '../../lib/reservations';
import { ChargeDialog, ErrorBox, errText, FolioTable, PaymentDialog, useRefresh, VoidDialog } from './StayPage';

type DialogKind = 'charge' | 'payment' | 'close' | { void: FolioLine } | null;

export function FolioPage() {
  const { t } = useTranslation();
  const property = usePropertyFromRoute();
  const { folioId } = useParams({ strict: false }) as { folioId: string };
  const folio = useFolio(property.id, folioId);
  const groupId = folio.data?.group?.id ?? '';
  const group = useGroup(property.id, groupId);
  const [dialog, setDialog] = useState<DialogKind>(null);
  const close = () => setDialog(null);
  if (folio.isError) return <p className="p-6 text-muted">{errText(folio.error, t('errors.generic'))}</p>;
  if (!folio.data) return <div className="p-6"><Spinner label={t('common.loading')} /></div>;
  const f = folio.data;
  const open = f.status === 'OPEN';
  const canPost = can(property, 'folio:create') && open;

  return (
    <div className="flex flex-col gap-4 px-6 pt-5 pb-7">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          {!f.group && f.reservationId && (
            <Link to="/h/$code/reservations/$id" params={{ code: property.code, id: f.reservationId }} className="flex items-center gap-1 text-xs text-muted no-underline hover:text-fg">
              <ArrowLeft size={12} /> {t('rsv.title')}
            </Link>
          )}
          {f.group && (
            <Link to="/h/$code/groups/$id" params={{ code: property.code, id: f.group.id }} className="flex items-center gap-1 text-xs text-muted no-underline hover:text-fg">
              <ArrowLeft size={12} /> {t('folio.backGroup', { number: f.group.number })}
            </Link>
          )}
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="m-0 text-xl font-semibold tracking-[-0.01em]">{t('folio.title', { number: f.number })}</h1>
            <span className="rounded-sm border border-line px-2 py-0.5 text-xs text-fg-2">{t(`folio.${f.type}`)}</span>
            <span className="text-fg-2">{f.name}</span>
          </div>
        </div>
        {canPost && (
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => setDialog('charge')}><Receipt size={14} /> {t('stay.charge')}</Button>
            <Button variant="primary" onClick={() => setDialog('payment')}><CreditCard size={14} /> {t('stay.payment')}</Button>
            {can(property, 'folio:update') && f.type !== 'GUEST' && (
              <Button onClick={() => setDialog('close')}><Lock size={14} /> {t('folio.close')}</Button>
            )}
          </div>
        )}
      </div>

      <div className="rounded border border-line bg-surface">
        <FolioTable folio={f} canFix={can(property, 'folio:update') && open} hasOthers={false} onVoid={(l) => setDialog({ void: l })} onTransfer={() => undefined} />
      </div>

      {dialog === 'charge' && <ChargeDialog property={property} folio={f} reservationId={null} onClose={close} />}
      {dialog === 'payment' && <PaymentDialog property={property} folio={f} reservationId={null} defaultArAccountId={group.data?.arAccount?.id ?? null} onClose={close} />}
      {dialog === 'close' && <CloseDialog folio={f} onClose={close} />}
      {dialog && typeof dialog === 'object' && 'void' in dialog && <VoidDialog property={property} reservationId={null} line={dialog.void} onClose={close} />}
    </div>
  );
}

function CloseDialog({ folio, onClose }: { folio: Folio; onClose: () => void }) {
  const { t } = useTranslation();
  const property = usePropertyFromRoute();
  const toast = useToast();
  const refresh = useRefresh(null);
  const [error, setError] = useState<string | null>(null);
  const balance = Number(folio.totals.balance);
  const save = useMutation({
    mutationFn: async () => unwrap(await api.POST('/api/v1/folios/{id}/close', { params: { header: ph(property.id), path: { id: folio.id } }, body: { version: folio.version } })),
    onSuccess: () => {
      toast({ title: t('folio.closeOk'), kind: 'ok' });
      refresh();
      onClose();
    },
    onError: (e) => setError(errText(e, t('errors.generic'))),
  });
  return (
    <Dialog
      title={t('folio.closeTitle', { number: folio.number })}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="primary" disabled={balance !== 0 || save.isPending} onClick={() => save.mutate()}>{t('folio.close')}</Button>
        </>
      }
    >
      <p className="m-0 text-fg-2">{t('folio.closeHint')}</p>
      <p className="num m-0 font-semibold">{t('stay.balance')}: Rp {money(folio.totals.balance)}</p>
      <ErrorBox error={error} />
    </Dialog>
  );
}

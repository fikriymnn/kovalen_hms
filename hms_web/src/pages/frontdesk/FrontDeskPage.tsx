import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { clsx } from 'clsx';
import { LogIn, LogOut, Moon, UserPlus } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, isApiError, unwrap } from '../../api/client';
import { can } from '../../auth/AuthProvider';
import { useToast } from '../../components/Toaster';
import { Button, Dialog, Spinner } from '../../components/ui';
import { useStays, type Stay, type StayView } from '../../lib/frontdesk';
import { usePropertyFromRoute } from '../../lib/property';
import { formatDate, ph, useBusinessDate } from '../../lib/queries';
import { money } from '../../lib/reservations';
import { CheckInDialog } from './CheckInDialog';

const VIEWS: StayView[] = ['arrivals', 'in_house', 'departures'];

export function FrontDeskPage() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language === 'en' ? 'en' : 'id';
  const property = usePropertyFromRoute();
  const navigate = useNavigate();
  const toast = useToast();
  const queryClient = useQueryClient();
  const bd = useBusinessDate(property.id).data?.businessDate ?? '';
  const [view, setView] = useState<StayView>('arrivals');
  const [checkIn, setCheckIn] = useState<string | null>(null);
  const [confirmCharges, setConfirmCharges] = useState(false);
  const counts = { arrivals: useStays(property.id, 'arrivals'), in_house: useStays(property.id, 'in_house'), departures: useStays(property.id, 'departures') };
  const list = counts[view];
  const canCheckIn = can(property, 'stay:create');
  const canPostCharges = can(property, 'business_date:update');

  const post = useMutation({
    mutationFn: async () => unwrap(await api.POST('/api/v1/stays/room-charges', { params: { header: ph(property.id) } })),
    onSuccess: (r) => {
      toast({ title: r.posted ? t('fd.postChargesOk', { posted: r.posted, total: money(r.total) }) : t('fd.postChargesNone'), kind: r.posted ? 'ok' : 'info' });
      void queryClient.invalidateQueries({ queryKey: ['stays'] });
      void queryClient.invalidateQueries({ queryKey: ['folio'] });
      setConfirmCharges(false);
    },
    onError: (e) => toast({ title: isApiError(e) ? e.message : t('errors.generic'), kind: 'error' }),
  });

  const openStay = (s: Stay) => void navigate({ to: '/h/$code/reservations/$id/rooms/$lineId', params: { code: property.code, id: s.reservation.id, lineId: s.id } });

  return (
    <div className="flex flex-col gap-3.5 px-6 pt-5 pb-7">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <div className="text-xs text-muted">{t('fd.breadcrumb')}</div>
          <h1 className="m-0 text-xl font-semibold tracking-[-0.01em]">{t('fd.title')}</h1>
        </div>
        <div className="flex gap-2">
          {canPostCharges && (
            <Button onClick={() => setConfirmCharges(true)}>
              <Moon size={14} /> {t('fd.postCharges')}
            </Button>
          )}
          {canCheckIn && can(property, 'reservation:create') && (
            <Link to="/h/$code/walk-in" params={{ code: property.code }} className="no-underline">
              <Button variant="primary" tabIndex={-1}>
                <UserPlus size={14} /> {t('fd.walkIn')}
              </Button>
            </Link>
          )}
        </div>
      </div>

      <div role="tablist" className="flex gap-1 self-start rounded border border-line bg-surface p-0.5">
        {VIEWS.map((v) => (
          <button
            key={v}
            role="tab"
            type="button"
            aria-selected={view === v}
            onClick={() => setView(v)}
            className={clsx('flex cursor-pointer items-center gap-2 rounded-sm px-3 py-1 transition-colors', view === v ? 'bg-fg text-white' : 'text-fg-2 hover:bg-raised')}
          >
            {t(`fd.tabs.${v}`)}
            <span className={clsx('num rounded-sm px-1.5 text-xs', view === v ? 'bg-white/15' : 'bg-raised text-muted')}>{counts[v].data?.length ?? '·'}</span>
          </button>
        ))}
      </div>

      <div className="overflow-x-auto rounded border border-line bg-surface">
        {list.isPending ? (
          <div className="p-4"><Spinner label={t('common.loading')} /></div>
        ) : !list.data?.length ? (
          <p className="m-0 p-6 text-center text-muted">{t(`fd.empty.${view}`)}</p>
        ) : (
          <table className="w-full min-w-[760px] border-collapse">
            <thead>
              <tr className="bg-raised text-left text-muted">
                <th className="w-[90px] border-b border-line px-3 py-2 font-medium">{t('fd.room')}</th>
                <th className="border-b border-line px-3 py-2 font-medium">{t('fd.guest')}</th>
                <th className="border-b border-line px-3 py-2 font-medium">{t('fd.stay')}</th>
                <th className="border-b border-line px-3 py-2 font-medium">{t('rsv.number')}</th>
                <th className="border-b border-line px-3 py-2 text-right font-medium">{t('fd.balance')}</th>
                <th className="w-[130px] border-b border-line px-3 py-2" />
              </tr>
            </thead>
            <tbody>
              {list.data.map((s, i) => {
                const overdue = view === 'departures' && s.departureDate < bd;
                const bal = Number(s.balance);
                return (
                  <tr
                    key={s.id}
                    className="anim-tile cursor-pointer hover:bg-raised"
                    style={{ animationDelay: `${Math.min(i, 12) * 18}ms` }}
                    onClick={() => (view === 'arrivals' ? void navigate({ to: '/h/$code/reservations/$id', params: { code: property.code, id: s.reservation.id } }) : openStay(s))}
                  >
                    <td className="h-[40px] border-b border-line-soft px-3">
                      {s.room ? <span className="num text-base font-semibold">{s.room.number}</span> : <span className="text-xs text-muted">{t('fd.notAssigned')}</span>}
                      <span className="ml-1.5 text-xs text-muted">{s.roomType.code}</span>
                    </td>
                    <td className="border-b border-line-soft px-3">
                      <span className="font-medium">{s.guestName ?? s.guest.fullName}</span>
                      {s.guest.isVip && <span className="ml-1.5 rounded-sm bg-accent px-1 text-[10px] font-semibold text-white">VIP</span>}
                    </td>
                    <td className="num border-b border-line-soft px-3 whitespace-nowrap">
                      {formatDate(s.arrivalDate, lang, false)} – {formatDate(s.departureDate, lang, false)}
                      {overdue && <span className="ml-1.5 rounded-sm bg-danger-bg px-1 text-[11px] text-danger">{t('fd.overdue')}</span>}
                    </td>
                    <td className="border-b border-line-soft px-3 font-mono text-xs">{s.reservation.number}</td>
                    <td className={clsx('num border-b border-line-soft px-3 text-right', bal > 0 ? 'font-medium text-fg' : bal < 0 ? 'text-ok' : 'text-muted')}>
                      {view === 'arrivals' ? '' : money(s.balance)}
                    </td>
                    <td className="border-b border-line-soft px-3 text-right" onClick={(e) => e.stopPropagation()}>
                      {view === 'arrivals' && canCheckIn && (
                        <Button variant="primary" onClick={() => setCheckIn(s.reservation.id)}>
                          <LogIn size={14} /> {t('fd.checkIn')}
                        </Button>
                      )}
                      {view === 'in_house' && <Button onClick={() => openStay(s)}>{t('fd.openFolio')}</Button>}
                      {view === 'departures' && (
                        <Button variant={bal === 0 ? 'primary' : 'secondary'} onClick={() => openStay(s)}>
                          <LogOut size={14} /> {t('fd.checkOut')}
                        </Button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {checkIn && <CheckInDialog property={property} reservationId={checkIn} onClose={() => setCheckIn(null)} />}
      {confirmCharges && (
        <Dialog
          title={t('fd.postCharges')}
          onClose={() => setConfirmCharges(false)}
          footer={
            <>
              <Button onClick={() => setConfirmCharges(false)}>{t('common.cancel')}</Button>
              <Button variant="primary" data-autofocus disabled={post.isPending} onClick={() => post.mutate()}>
                {t('fd.postCharges')}
              </Button>
            </>
          }
        >
          <p className="m-0">{t('fd.postChargesConfirm', { date: formatDate(bd, lang) })}</p>
        </Dialog>
      )}
    </div>
  );
}

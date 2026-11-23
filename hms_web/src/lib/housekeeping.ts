/** Query housekeeping: papan kamar, penugasan, blok OOO/OOS, discrepancy, checklist. */
import { useQuery } from '@tanstack/react-query';
import { api, unwrap, type Schemas } from '../api/client';
import { ph } from './queries';

export type Board = Schemas['HousekeepingBoard'];
export type BoardRoom = Board['rooms'][number];
export type RoomBlock = Schemas['RoomBlock'];
export type Assignment = Schemas['HkAssignment'];
export type AssignmentList = Schemas['HkAssignmentList'];
export type Discrepancy = Schemas['HkDiscrepancy'];
export type Checklists = Schemas['HkChecklists'];
export type ManualStatus = Schemas['RoomStatusChangeRequest']['status'];

export const VACANT_STATUSES: ManualStatus[] = ['VACANT_DIRTY', 'VACANT_CLEAN', 'INSPECTED'];
export const OCCUPIED_STATUSES: ManualStatus[] = ['OCCUPIED_DIRTY', 'OCCUPIED_CLEAN'];

/** Warna status tugas (tetap, tidak ikut tema). */
export const TASK_CHIP: Record<Assignment['status'], string> = {
  PENDING: 'border border-line bg-surface text-fg-2',
  IN_PROGRESS: 'border border-warn-line bg-warn-bg text-warn-fg',
  DONE: 'border border-hk-vc-line bg-hk-vc text-hk-vc-fg',
  INSPECTED: 'border border-hk-vc-line bg-hk-vc text-hk-vc-fg font-medium',
  REJECTED: 'border border-danger-line bg-danger-bg text-danger',
};

export const useBoard = (propertyId: string) =>
  useQuery({
    queryKey: ['housekeeping', propertyId, 'board'],
    queryFn: async () => unwrap(await api.GET('/api/v1/housekeeping/board', { params: { header: ph(propertyId) } })),
  });

export const useRoomHistory = (propertyId: string, roomId: string | null) =>
  useQuery({
    queryKey: ['housekeeping', propertyId, 'history', roomId],
    enabled: Boolean(roomId),
    queryFn: async () => unwrap(await api.GET('/api/v1/housekeeping/rooms/{id}/history', { params: { header: ph(propertyId), path: { id: roomId! }, query: { limit: 20 } } })),
  });

export const useAttendants = (propertyId: string) =>
  useQuery({
    queryKey: ['housekeeping', propertyId, 'attendants'],
    queryFn: async () => unwrap(await api.GET('/api/v1/housekeeping/attendants', { params: { header: ph(propertyId) } })),
  });

export const useAssignments = (propertyId: string, attendantId?: string) =>
  useQuery({
    queryKey: ['housekeeping', propertyId, 'assignments', attendantId ?? 'all'],
    queryFn: async () => unwrap(await api.GET('/api/v1/housekeeping/assignments', { params: { header: ph(propertyId), query: attendantId ? { attendantId } : {} } })),
  });

export const useRoomBlocks = (propertyId: string, status?: RoomBlock['status']) =>
  useQuery({
    queryKey: ['housekeeping', propertyId, 'blocks', status ?? 'all'],
    queryFn: async () => unwrap(await api.GET('/api/v1/room-blocks', { params: { header: ph(propertyId), query: { limit: 200, ...(status ? { status } : {}) } } })),
  });

export const useDiscrepancies = (propertyId: string, status?: Discrepancy['status']) =>
  useQuery({
    queryKey: ['housekeeping', propertyId, 'discrepancies', status ?? 'all'],
    queryFn: async () => unwrap(await api.GET('/api/v1/housekeeping/discrepancies', { params: { header: ph(propertyId), query: { limit: 200, ...(status ? { status } : {}) } } })),
  });

export const useChecklists = (propertyId: string) =>
  useQuery({
    queryKey: ['housekeeping', propertyId, 'checklists'],
    queryFn: async () => unwrap(await api.GET('/api/v1/housekeeping/checklists', { params: { header: ph(propertyId) } })),
  });

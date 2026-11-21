import type { Router } from 'express';
import type { AccessService } from '../../core/auth/access.js';
import type { TokenService } from '../../core/auth/tokens.js';
import { CrudService, crudRoutes } from '../../core/crud/crud.js';
import type { Db } from '../../core/db/prisma.js';
import { accountResource } from './accounts.resource.js';
import { fiscalPeriodRoutes } from './fiscal-periods.routes.js';
import { journalRoutes } from './journals.routes.js';
import { reportRoutes } from './trial-balance.js';

export function mountAccounting(router: Router, db: Db, tokens: TokenService, access: AccessService): void {
  router.use('/accounts', crudRoutes(accountResource, new CrudService(db, accountResource), { tokens, access }));
  router.use('/fiscal-periods', fiscalPeriodRoutes(db, tokens, access));
  router.use('/journals', journalRoutes(db, tokens, access));
  router.use('/reports', reportRoutes(db, tokens, access));
}

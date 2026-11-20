import type { Request, RequestHandler } from 'express';
import { authOf, propertyOf } from '../../core/auth/middleware.js';
import { createRoleBodySchema, roleIdParamSchema, updateRoleBodySchema } from './roles.schema.js';
import type { Actor, RolesService } from './roles.service.js';

const actorOf = (req: Request): Actor => {
  const auth = authOf(req);
  return { userId: auth.userId, deviceId: auth.deviceId, context: propertyOf(req) };
};

export class RolesController {
  constructor(private readonly service: RolesService) {}

  catalog: RequestHandler = (_req, res) => {
    res.json(this.service.catalog());
  };

  list: RequestHandler = async (req, res) => {
    res.json(await this.service.list(actorOf(req)));
  };

  get: RequestHandler = async (req, res) => {
    const { id } = roleIdParamSchema.parse(req.params);
    res.json(await this.service.get(actorOf(req), id));
  };

  create: RequestHandler = async (req, res) => {
    const body = createRoleBodySchema.parse(req.body);
    res.status(201).json(await this.service.create(actorOf(req), body, req.ip));
  };

  update: RequestHandler = async (req, res) => {
    const { id } = roleIdParamSchema.parse(req.params);
    const body = updateRoleBodySchema.parse(req.body);
    res.json(await this.service.update(actorOf(req), id, body, req.ip));
  };

  remove: RequestHandler = async (req, res) => {
    const { id } = roleIdParamSchema.parse(req.params);
    await this.service.remove(actorOf(req), id, req.ip);
    res.status(204).end();
  };
}

import type { Request, RequestHandler } from 'express';
import { authOf, propertyOf } from '../../core/auth/middleware.js';
import { createUserBodySchema, setRoleBodySchema, updateUserBodySchema, userIdParamSchema } from './users.schema.js';
import type { Actor, UsersService } from './users.service.js';

const actorOf = (req: Request): Actor => {
  const auth = authOf(req);
  return { userId: auth.userId, deviceId: auth.deviceId, context: propertyOf(req), ip: req.ip };
};

export class UsersController {
  constructor(private readonly service: UsersService) {}

  list: RequestHandler = async (req, res) => {
    res.json(await this.service.list(actorOf(req)));
  };

  get: RequestHandler = async (req, res) => {
    const { id } = userIdParamSchema.parse(req.params);
    res.json(await this.service.get(actorOf(req), id));
  };

  create: RequestHandler = async (req, res) => {
    const body = createUserBodySchema.parse(req.body);
    res.status(201).json(await this.service.create(actorOf(req), body));
  };

  update: RequestHandler = async (req, res) => {
    const { id } = userIdParamSchema.parse(req.params);
    res.json(await this.service.update(actorOf(req), id, updateUserBodySchema.parse(req.body)));
  };

  setPropertyRole: RequestHandler = async (req, res) => {
    const { id } = userIdParamSchema.parse(req.params);
    const { roleId } = setRoleBodySchema.parse(req.body);
    res.json(await this.service.setPropertyRole(actorOf(req), id, roleId));
  };

  setOrgRole: RequestHandler = async (req, res) => {
    const { id } = userIdParamSchema.parse(req.params);
    const { roleId } = setRoleBodySchema.parse(req.body);
    res.json(await this.service.setOrgRole(actorOf(req), id, roleId));
  };

  resetPassword: RequestHandler = async (req, res) => {
    const { id } = userIdParamSchema.parse(req.params);
    res.json(await this.service.resetPassword(actorOf(req), id));
  };
}

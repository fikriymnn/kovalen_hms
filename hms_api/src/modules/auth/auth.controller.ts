import type { Request, RequestHandler } from 'express';
import { authOf } from '../../core/auth/middleware.js';
import { changePasswordBodySchema, loginBodySchema, refreshBodySchema } from './auth.schema.js';
import type { AuthService } from './auth.service.js';

const meta = (req: Request) => ({ ip: req.ip });

export class AuthController {
  constructor(private readonly service: AuthService) {}

  login: RequestHandler = async (req, res) => {
    const body = loginBodySchema.parse(req.body);
    res.json(await this.service.login(body, meta(req)));
  };

  refresh: RequestHandler = async (req, res) => {
    const { refreshToken } = refreshBodySchema.parse(req.body);
    res.json(await this.service.refresh(refreshToken, meta(req)));
  };

  logout: RequestHandler = async (req, res) => {
    const { refreshToken } = refreshBodySchema.parse(req.body);
    await this.service.logout(refreshToken, authOf(req), meta(req));
    res.status(204).end();
  };

  changePassword: RequestHandler = async (req, res) => {
    const body = changePasswordBodySchema.parse(req.body);
    res.json(await this.service.changePassword(authOf(req), body, meta(req)));
  };

  me: RequestHandler = async (req, res) => {
    res.json(await this.service.profile(authOf(req).userId));
  };
}

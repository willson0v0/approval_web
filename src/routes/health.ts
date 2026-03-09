import { Router, Request, Response } from 'express';

export const healthRouter = Router();

healthRouter.get('/health', (_req: Request, res: Response) => {
  res.json({ status: 'ok' });
});

/**
 * /auth-check — used by nginx auth_request for openclaw.willson0v0.com
 * Returns 200 if session is authenticated, 401 otherwise.
 * nginx will redirect 401 to approval login page.
 */
healthRouter.get('/auth-check', (req: Request, res: Response) => {
  if (req.session.authenticated) {
    res.status(200).end();
  } else {
    res.status(401).end();
  }
});

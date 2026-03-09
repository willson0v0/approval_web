import { Request, Response, NextFunction } from 'express';

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  if (req.session.authenticated) {
    next();
  } else {
    res.redirect(302, '/login');
  }
}

/**
 * Require admin role (for approve/reject actions).
 * Viewer accounts get 403.
 */
export function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  if (!req.session.authenticated) {
    res.redirect(302, '/login');
    return;
  }
  if (req.session.role !== 'admin') {
    res.status(403).send('<h2>权限不足：此操作仅限管理员账户</h2>');
    return;
  }
  next();
}

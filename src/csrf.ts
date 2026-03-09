import csurf from 'csurf';

export const csrfMiddleware = csurf({
  cookie: false, // use session-based CSRF
});

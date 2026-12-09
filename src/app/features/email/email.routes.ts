import { Routes } from '@angular/router';

/**
 * Email builder + newsletters. Wire into app.routes.ts with the admin guard:
 *
 *   ...EMAIL_ROUTES.map((r) => ({ ...r, ...admin })),
 *
 * Order matters: 'emails/newsletters' must come before 'emails/:key'.
 */
export const EMAIL_ROUTES: Routes = [
  { path: 'emails', loadComponent: () => import('./emails.page').then((m) => m.EmailsPage) },
  { path: 'emails/newsletters', loadComponent: () => import('./newsletters.page').then((m) => m.NewslettersPage) },
  { path: 'emails/newsletters/:id', loadComponent: () => import('./newsletter-edit.page').then((m) => m.NewsletterEditPage) },
  { path: 'emails/:key', loadComponent: () => import('./email-edit.page').then((m) => m.EmailEditPage) },
];

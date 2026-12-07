'use strict';

/**
 * API route table. Everything is mounted under /api.
 *
 * Access levels:
 *   public      — no session required
 *   auth        — valid session required
 *   verified    — session + verified university email
 *   admin       — administrator role
 */
const { Router } = require('../lib/router');
const { requireAuth, requireVerified, requireAdmin } = require('../middleware/auth');
const { authRateLimit } = require('../middleware/rate-limit');

const auth = require('../controllers/auth.controller');
const users = require('../controllers/users.controller');
const rides = require('../controllers/rides.controller');
const bookings = require('../controllers/bookings.controller');
const notifications = require('../controllers/notifications.controller');
const reports = require('../controllers/reports.controller');
const ratings = require('../controllers/ratings.controller');
const admin = require('../controllers/admin.controller');

const router = new Router();

/* --------------------------------- auth -------------------------------- */
router.post('/api/auth/register', authRateLimit, auth.register);
router.post('/api/auth/resend-verification', authRateLimit, auth.resend);
router.post('/api/auth/verify-email', authRateLimit, auth.verify);
router.post('/api/auth/login', authRateLimit, auth.login);
router.post('/api/auth/logout', auth.logout);
router.get('/api/auth/me', auth.me);
router.post('/api/auth/forgot-password', authRateLimit, auth.forgotPassword);
router.post('/api/auth/reset-password', authRateLimit, auth.resetPassword);

/* -------------------------------- profile ------------------------------- */
router.get('/api/users/me', requireAuth, users.me);
router.patch('/api/users/me', requireAuth, users.updateMe);
router.put('/api/users/me', requireAuth, users.updateMe);
router.post('/api/users/me/password', requireAuth, users.changePassword);
router.delete('/api/users/me', requireAuth, users.deleteMe);
router.get('/api/users/me/stats', requireAuth, users.stats);

router.get('/api/users/me/saved-routes', requireAuth, users.listSavedRoutes);
router.post('/api/users/me/saved-routes', requireAuth, users.addSavedRoute);
router.delete('/api/users/me/saved-routes/:id', requireAuth, users.deleteSavedRoute);

router.get('/api/users/me/contacts', requireAuth, users.listContacts);
router.post('/api/users/me/contacts', requireAuth, users.addContact);
router.delete('/api/users/me/contacts/:id', requireAuth, users.deleteContact);

/* --------------------------------- rides -------------------------------- */
router.get('/api/rides', rides.search);
router.get('/api/rides/mine', requireAuth, rides.listMine);
router.get('/api/rides/:id', rides.getOne);
router.post('/api/rides', requireVerified, rides.create);
router.patch('/api/rides/:id', requireAuth, rides.update);
router.put('/api/rides/:id', requireAuth, rides.update);
router.post('/api/rides/:id/cancel', requireAuth, rides.cancel);
router.post('/api/rides/:id/complete', requireAuth, rides.complete);
router.delete('/api/rides/:id', requireAuth, rides.remove);

/* ------------------------------- bookings ------------------------------- */
router.post('/api/rides/:rideId/bookings', requireVerified, bookings.create);
router.get('/api/bookings', requireAuth, bookings.listMine);
router.get('/api/bookings/incoming', requireAuth, bookings.listIncoming);
router.get('/api/bookings/pending-count', requireAuth, bookings.pendingCount);
router.get('/api/bookings/:id', requireAuth, bookings.getOne);
router.post('/api/bookings/:id/respond', requireAuth, bookings.respond);
router.post('/api/bookings/:id/cancel', requireAuth, bookings.cancel);

/* ----------------------------- notifications ---------------------------- */
router.get('/api/notifications', requireAuth, notifications.list);
router.get('/api/notifications/unread-count', requireAuth, notifications.unreadCount);
router.post('/api/notifications/read-all', requireAuth, notifications.markRead);
router.post('/api/notifications/:id/read', requireAuth, notifications.markRead);

/* -------------------------------- reports ------------------------------- */
router.post('/api/reports', requireVerified, reports.create);
router.get('/api/reports', requireAuth, reports.listMine);

/* -------------------------------- ratings ------------------------------- */
router.post('/api/bookings/:id/rating', requireAuth, ratings.create);
router.get('/api/ratings', requireAuth, ratings.listMine);

/* --------------------------------- admin -------------------------------- */
router.get('/api/admin/stats', requireAdmin, admin.stats);
router.get('/api/admin/users', requireAdmin, admin.listUsers);
router.get('/api/admin/users/:id', requireAdmin, admin.getUser);
router.post('/api/admin/users/:id/status', requireAdmin, admin.setUserStatus);
router.post('/api/admin/users/:id/role', requireAdmin, admin.setUserRole);
router.get('/api/admin/reports', requireAdmin, reports.listAll);
router.post('/api/admin/reports/:id/resolve', requireAdmin, reports.resolve);
router.get('/api/admin/audit-logs', requireAdmin, admin.auditLogs);

/* -------------------------------- health -------------------------------- */
router.get('/api/health', (req, res) => {
  res.json(200, {
    status: 'ok',
    service: 'UniDrive API',
    version: require('../../package.json').version,
    time: new Date().toISOString(),
  });
});

module.exports = router;

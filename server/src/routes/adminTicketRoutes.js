const express = require('express');
const router = express.Router();
const ticketController = require('../controllers/ticketController');
const { requireAuth, requireAdmin } = require('../middleware/authMiddleware');

const staff = [requireAuth, requireAdmin];

// Static routes MUST be declared before dynamic parameter routes
router.get('/stats', ...staff, ticketController.getAdminTicketStats);
router.get('/assignees', ...staff, ticketController.listTicketAssignees);
router.post('/bulk-delete', ...staff, ticketController.bulkDeleteTickets);
router.delete('/bulk-delete', ...staff, ticketController.bulkDeleteTickets);
router.get('/', ...staff, ticketController.listAdminTickets);

// Dynamic routes: supports both /:ticketId and /:id
router.get('/:ticketId', ...staff, ticketController.getTicketById);
router.put('/:ticketId', ...staff, ticketController.updateTicket);
router.patch('/:ticketId', ...staff, ticketController.updateTicket);
router.delete('/:ticketId', ...staff, ticketController.deleteTicket);
router.patch('/:ticketId/status', ...staff, ticketController.updateTicketStatus);
router.post('/:ticketId/reply', ...staff, ticketController.adminReply);
router.post('/:ticketId/retry-emails', ...staff, ticketController.retryTicketEmails);

module.exports = router;


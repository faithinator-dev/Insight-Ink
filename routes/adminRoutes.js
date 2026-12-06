const express = require('express');
const router = express.Router();

const { protect, authorize } = require('../middleware/auth');
const admin = require('../controllers/adminController');

router.use('/super-admin', protect, authorize('admin', 'superadmin'));

router.get('/super-admin', admin.renderSuperAdminPortal);
router.get('/super-admin/api/users', admin.listUsers);
router.get('/super-admin/api/posts', admin.listPosts);
router.get('/super-admin/api/activity', admin.listActivity);
router.get('/super-admin/api/posts/:id/comments', admin.getPostComments);
router.get('/super-admin/export/users.csv', admin.exportUsersCsv);

router.post('/super-admin/users/:id/status', admin.updateUserStatus);
router.post('/super-admin/posts/:id/moderate', admin.moderatePost);
router.delete('/super-admin/posts/:id/comments/:commentId', admin.deletePostComment);

router.post('/super-admin/users/:id/role', authorize('superadmin'), admin.updateUserRole);
router.post('/super-admin/users/:id/notice', authorize('superadmin'), admin.sendNoticeToUser);
router.post('/super-admin/group-notice', authorize('superadmin'), admin.sendGroupNotice);

module.exports = router;

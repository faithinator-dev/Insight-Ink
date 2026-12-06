const express = require('express');
const router = express.Router();
const {
    register,
    login,
    logout,
    renderLogin,
    renderRegister,
    renderForgotPassword,
    renderResetPassword,
    requestPasswordReset,
    resetPassword,
    renderProfile,
    renderInbox,
    updateProfile
} = require('../controllers/authController');
const { protect } = require('../middleware/auth');
const upload = require('../middleware/upload');

// View routes
router.get('/login', renderLogin);
router.get('/register', renderRegister);
router.get('/forgot-password', renderForgotPassword);
router.get('/reset-password/:token', renderResetPassword);
router.get('/logout', logout);
router.get('/profile', protect, renderProfile);
router.get('/inbox', protect, renderInbox);

// API routes
router.post('/api/register', register);
router.post('/api/login', login);
router.post('/api/forgot-password', requestPasswordReset);
router.post('/api/reset-password', resetPassword);
router.put('/api/profile', protect, upload.single('file'), updateProfile);

module.exports = router;

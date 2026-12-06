const User = require('../models/User');
const crypto = require('crypto');
const mailer = require('../config/mailer');
const Notification = require('../models/Notification');
const jwt = require('jsonwebtoken');
const { recordActivity } = require('../utils/activityLogger');
const { fileToBase64 } = require('../utils/fileToBase64');

// @desc    Register user
// @route   POST /api/register
exports.register = async (req, res) => {
    try {
        const { name, email, password } = req.body;

        const user = await User.create({
            name,
            email,
            password,
            role: 'user'
        });

        await recordActivity({
            type: 'auth',
            action: 'user_registered',
            userId: user._id,
            userName: user.name,
            role: user.role,
            entityType: 'user',
            entityId: String(user._id),
            entityName: user.email,
        });

        sendTokenResponse(user, 201, res);
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: error.message });
    }
};

// @desc    Login user
// @route   POST /api/login
exports.login = async (req, res) => {
    try {
        const { email, password } = req.body;

        // Validate email & password
        if (!email || !password) {
            return res.status(400).json({ message: 'Please provide an email and password' });
        }

        // Check for user
        const user = await User.findOne({ email }).select('+password');

        if (!user) {
            return res.status(401).json({ message: 'Invalid credentials' });
        }

        // Check if password matches
        const isMatch = await user.matchPassword(password);

        if (!isMatch) {
            return res.status(401).json({ message: 'Invalid credentials' });
        }

        if (user.accountStatus === 'suspended') {
            return res.status(403).json({ message: 'This account is currently suspended. Contact the Insight-Ink team for assistance.' });
        }

        await recordActivity({
            type: 'auth',
            action: 'user_logged_in',
            userId: user._id,
            userName: user.name,
            role: user.role,
            entityType: 'user',
            entityId: String(user._id),
            entityName: user.email,
        });

        sendTokenResponse(user, 200, res);
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: error.message });
    }
};

// @desc    Log user out / clear cookie
// @route   GET /logout
exports.logout = (req, res) => {
    const currentUser = res.locals.user;

    if (currentUser) {
        recordActivity({
            type: 'auth',
            action: 'user_logged_out',
            userId: currentUser._id,
            userName: currentUser.name,
            role: currentUser.role,
            entityType: 'user',
            entityId: String(currentUser._id),
            entityName: currentUser.email,
        });
    }

    res.clearCookie('token');

    if (req.accepts('html')) {
        return res.redirect('/login');
    }

    res.status(200).json({ success: true, data: {} });
};

// Get token from model, create cookie and send response
const sendTokenResponse = (user, statusCode, res) => {
    // Create token
    const token = jwt.sign({ id: user._id, tokenVersion: user.tokenVersion || 0 }, process.env.JWT_SECRET, {
        expiresIn: process.env.JWT_EXPIRE || '30d'
    });

    const options = {
        expires: new Date(
            Date.now() + (process.env.JWT_COOKIE_EXPIRE || 30) * 24 * 60 * 60 * 1000
        ),
        httpOnly: true
    };

    if (process.env.NODE_ENV === 'production') {
        options.secure = true;
    }

    res
        .status(statusCode)
        .cookie('token', token, options)
        .json({
            success: true,
            token,
            user: {
                id: user._id,
                username: user.username,
                name: user.name,
                email: user.email,
                role: user.role
            }
        });
};

// Render Login Page
exports.renderLogin = (req, res) => {
    res.render('login');
};

// Render Register Page
exports.renderRegister = (req, res) => {
    res.render('register');
};

// Render Profile Page
exports.renderProfile = async (req, res) => {
    try {
        const notifications = await Notification.find({ userId: req.user._id })
            .sort({ createdAt: -1 })
            .limit(10)
            .lean();

        res.render('profile', { profileUser: req.user, notifications });
    } catch (error) {
        res.status(500).send('Server Error');
    }
};

exports.renderInbox = async (req, res) => {
    try {
        const notifications = await Notification.find({ userId: req.user._id })
            .sort({ createdAt: -1 })
            .limit(25)
            .lean();

        const unreadCount = notifications.filter((notification) => !notification.read).length;

        res.render('inbox', {
            profileUser: req.user,
            notifications,
            unreadCount,
        });
    } catch (error) {
        res.status(500).send('Server Error');
    }
};

// Update Profile
exports.updateProfile = async (req, res) => {
    try {
        const user = await User.findById(req.user._id).select('+password');

        if (!user) {
            return res.status(404).json({ message: 'User not found' });
        }

        const { name, email, currentPassword, newPassword, confirmPassword } = req.body;

        if (name) {
            user.name = name;
        }

        if (email) {
            user.email = email;
        }

        // Handle profile picture if provided
        if (req.file) {
            const result = fileToBase64(req.file, 'profilePicture');
            if (result.success) {
                user.profilePicture = result.data;
            }
        }

        if (newPassword || confirmPassword || currentPassword) {
            if (!currentPassword || !newPassword || !confirmPassword) {
                return res.status(400).json({ message: 'Current password, new password, and confirmation are required.' });
            }

            if (newPassword !== confirmPassword) {
                return res.status(400).json({ message: 'New password and confirmation do not match.' });
            }

            const isMatch = await user.matchPassword(currentPassword);
            if (!isMatch) {
                return res.status(401).json({ message: 'Current password is incorrect.' });
            }

            user.password = newPassword;
        }

        await user.save();

        res.status(200).json({
            success: true,
            user: {
                id: user._id,
                username: user.username,
                name: user.name,
                email: user.email,
                role: user.role
            }
        });
    } catch (error) {
        if (error.code === 11000) {
            return res.status(400).json({ message: 'Email already exists.' });
        }

        res.status(500).json({ message: error.message });
    }
};


exports.renderForgotPassword = (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.render('forgot-password');
};

exports.renderResetPassword = async (req, res) => {
    const token = String(req.params.token || '');
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    try {
        const user = await User.findOne({
            resetPasswordToken: tokenHash,
            resetPasswordExpires: { $gt: new Date() }
        }).select('+resetPasswordToken +resetPasswordExpires');
        res.set('Cache-Control', 'no-store');
        res.set('Referrer-Policy', 'no-referrer');
        return res.render('reset-password', { token: user ? token : '', tokenValid: Boolean(user) });
    } catch (error) {
        console.error('Unable to validate password reset link:', error);
        res.set('Cache-Control', 'no-store');
        return res.render('reset-password', { token: '', tokenValid: false });
    }
};

const escapeHtml = (value = '') => String(value).replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[character]));

const passwordResetMessage = 'If an account exists for that email address, a password reset link has been sent. The link expires in 15 minutes.';

exports.requestPasswordReset = async (req, res) => {
    const email = String(req.body.email || '').trim().toLowerCase();
    if (!email) {
        return res.status(400).json({ success: false, message: 'Please enter your email address.' });
    }
    if (!process.env.SMTP_HOST || !process.env.SMTP_USER || !process.env.SMTP_PASS) {
        return res.status(503).json({
            success: false,
            message: 'Password recovery email is temporarily unavailable. Please try again later.'
        });
    }

    try {
        const user = await User.findOne({ email });
        if (!user) {
            return res.status(200).json({ success: true, message: passwordResetMessage });
        }

        const resetToken = crypto.randomBytes(32).toString('hex');
        user.resetPasswordToken = crypto.createHash('sha256').update(resetToken).digest('hex');
        user.resetPasswordExpires = new Date(Date.now() + 15 * 60 * 1000);
        await user.save();

        let baseUrl = process.env.APP_URL;
        if (baseUrl) {
            baseUrl = baseUrl.replace(/\/+$/, '');
        } else if (process.env.VERCEL_URL) {
            baseUrl = process.env.VERCEL_URL.startsWith('http')
                ? process.env.VERCEL_URL.replace(/\/+$/, '')
                : 'https://' + process.env.VERCEL_URL.replace(/\/+$/, '');
        } else {
            baseUrl = req.protocol + '://' + req.get('host');
        }

        const resetUrl = baseUrl + '/reset-password/' + resetToken;
        try {
            await mailer.sendMail({
                from: process.env.SMTP_FROM || process.env.SMTP_USER,
                to: user.email,
                subject: 'Reset your Insight-Ink password',
                text: [
                    'Hello ' + (user.name || 'there') + ',',
                    '',
                    'We received a request to reset your Insight-Ink password.',
                    'Use this link within 15 minutes:',
                    resetUrl,
                    '',
                    'If you did not request this, you can safely ignore this email.'
                ].join('\n'),
                html: `
                  <div style="margin:0;padding:36px 16px;background:#f4f1eb;font-family:Arial,sans-serif;color:#202936">
                    <div style="max-width:540px;margin:0 auto;padding:36px;background:#fff;border:1px solid #e8e1d6;border-radius:16px">
                      <p style="margin:0 0 22px;color:#9a7537;font-size:12px;font-weight:700;letter-spacing:2px">INSIGHT-INK</p>
                      <h1 style="margin:0 0 14px;font-size:26px">Reset your password</h1>
                      <p style="color:#626b77;line-height:1.7">Hello ${escapeHtml(user.name || 'there')}, we received a request to reset the password for your Insight-Ink account.</p>
                      <p style="margin:28px 0"><a href="${resetUrl}" style="display:inline-block;padding:13px 20px;background:#b28b4f;color:#171b22;text-decoration:none;border-radius:8px;font-weight:700">Choose a new password</a></p>
                      <p style="color:#626b77;line-height:1.7">This secure link expires in <strong>15 minutes</strong> and can only be used once.</p>
                      <p style="color:#89919a;font-size:13px;line-height:1.6">If you did not request a password reset, you can safely ignore this message. Your password will not change.</p>
                    </div>
                  </div>`
            });
        } catch (mailError) {
            user.resetPasswordToken = undefined;
            user.resetPasswordExpires = undefined;
            await user.save();
            console.error('Password reset email delivery failed:', mailError.message);
            return res.status(503).json({
                success: false,
                message: 'Password recovery email could not be sent right now. Please try again later.'
            });
        }

        return res.status(200).json({ success: true, message: passwordResetMessage });
    } catch (error) {
        console.error('Password reset request failed:', error);
        return res.status(500).json({ success: false, message: 'We could not process your request right now. Please try again.' });
    }
};

exports.resetPassword = async (req, res) => {
    const token = String(req.body.token || '');
    const password = String(req.body.password || '');
    const confirmPassword = String(req.body.confirmPassword || '');

    if (!/^[a-f0-9]{64}$/i.test(token)) {
        return res.status(400).json({ success: false, message: 'This reset link is invalid or has expired.' });
    }
    if (password.length < 8) {
        return res.status(400).json({ success: false, message: 'Your new password must be at least 8 characters.' });
    }
    if (password !== confirmPassword) {
        return res.status(400).json({ success: false, message: 'The passwords do not match.' });
    }

    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    try {
        const user = await User.findOne({
            resetPasswordToken: tokenHash,
            resetPasswordExpires: { $gt: new Date() }
        }).select('+resetPasswordToken +resetPasswordExpires');

        if (!user) {
            return res.status(400).json({
                success: false,
                message: 'This reset link is invalid or has expired. Request a new one.'
            });
        }

        user.password = password;
        user.resetPasswordToken = undefined;
        user.resetPasswordExpires = undefined;
        user.tokenVersion = (user.tokenVersion || 0) + 1;
        await user.save();
        res.clearCookie('token');
        return res.status(200).json({
            success: true,
            message: 'Your password has been updated. Sign in with your new password.'
        });
    } catch (error) {
        console.error('Password reset failed:', error);
        return res.status(500).json({ success: false, message: 'We could not update your password right now. Please try again.' });
    }
};

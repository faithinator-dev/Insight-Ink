const jwt = require('jsonwebtoken');
const User = require('../models/User');

// Protect routes
exports.protect = async (req, res, next) => {
    let token;

    if (req.headers.authorization && req.headers.authorization.startsWith('Bearer')) {
        token = req.headers.authorization.split(' ')[1];
    } else if (req.cookies && req.cookies.token) {
        token = req.cookies.token;
    }

    if (!token || token === 'none') {
        if (req.accepts('html')) {
            return res.redirect('/login');
        }
        return res.status(401).json({ message: 'Not authorized' });
    }

    try {
        const decoded = jwt.verify(token, process.env.JWT_SECRET);
        req.user = await User.findById(decoded.id);
        if (!req.user) {
            return res.status(401).json({ message: 'User not found' });
        }
        if ((decoded.tokenVersion || 0) !== (req.user.tokenVersion || 0)) {
            res.clearCookie('token');
            if (req.accepts('html')) return res.redirect('/login');
            return res.status(401).json({ message: 'Your session has expired. Please sign in again.' });
        }
        next();
    } catch (err) {
        if (req.accepts('html')) {
            return res.redirect('/login');
        }
        return res.status(401).json({ message: 'Not authorized' });
    }
};

// Grant access to specific roles
exports.authorize = (...roles) => {
    return (req, res, next) => {
        if (!req.user) {
            return res.status(401).json({ message: 'Not authorized' });
        }
        if (req.user.role === 'superadmin') {
            return next();
        }
        if (!roles.includes(req.user.role)) {
            return res.status(403).json({
                message: `User role ${req.user.role} is not authorized`
            });
        }
        next();
    };
};

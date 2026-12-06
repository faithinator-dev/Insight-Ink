const jwt = require('jsonwebtoken');
const User = require('../models/User');

exports.protect = async (req, res, next) => {
    let token;

    if (req.headers.authorization && req.headers.authorization.startsWith('Bearer')) {
        token = req.headers.authorization.split(' ')[1];
    } else if (req.cookies && req.cookies.token) {
        token = req.cookies.token;
    }

    if (!token || token === 'none') {
        if (req.accepts('html')) return res.redirect('/login');
        return res.status(401).json({ message: 'Not authorized' });
    }

    try {
        const decoded = jwt.verify(token, process.env.JWT_SECRET);
        req.user = await User.findById(decoded.id);
        if (!req.user) return res.status(401).json({ message: 'User not found' });

        if ((decoded.tokenVersion || 0) !== (req.user.tokenVersion || 0)) {
            res.clearCookie('token');
            if (req.accepts('html')) return res.redirect('/login');
            return res.status(401).json({ message: 'Your session has expired. Please sign in again.' });
        }

        if (req.user.accountStatus === 'suspended') {
            res.clearCookie('token');
            if (req.accepts('html')) return res.status(403).send('This account is suspended. Contact the Insight-Ink team for assistance.');
            return res.status(403).json({ message: 'This account is suspended. Contact the Insight-Ink team for assistance.' });
        }
        next();
    } catch (err) {
        if (req.accepts('html')) return res.redirect('/login');
        return res.status(401).json({ message: 'Not authorized' });
    }
};

exports.authorize = (...roles) => (req, res, next) => {
    if (!req.user) return res.status(401).json({ message: 'Not authorized' });
    if (req.user.role === 'superadmin') return next();
    if (!roles.includes(req.user.role)) {
        return res.status(403).json({ message: 'Your account does not have permission to perform this action.' });
    }
    next();
};

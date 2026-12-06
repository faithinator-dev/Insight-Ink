require('dotenv').config();
const express = require('express');
const path = require('path');
const cookieParser = require('cookie-parser');
const connectDB = require('./config/db');
const cors = require('cors');
const jwt = require('jsonwebtoken');
const User = require('./models/User');

const postRoutes = require('./routes/postRoutes');
const mailRoutes = require('./routes/mailRoutes');
const adminRoutes = require('./routes/adminRoutes');
const notificationRoutes = require('./routes/notificationRoutes');
const authRoutes = require('./routes/authRoutes');
const { trackPageActivity } = require('./middleware/activity');

const app = express();

// Connect to MongoDB
connectDB();

// Trust the hosting proxy so reset links use the public HTTPS origin.
app.set('trust proxy', 1);

// View engine setup
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

// Middleware
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());
app.use(cors());
app.use(express.static(path.join(__dirname, 'public')));

// Global User Middleware for EJS
app.use(async (req, res, next) => {
    res.locals.user = null;
    res.locals.unreadNotifications = 0;
    const token = req.cookies.token;
    
    if (token && token !== 'none') {
        try {
            const decoded = jwt.verify(token, process.env.JWT_SECRET);
            const foundUser = await User.findById(decoded.id);
            if (foundUser && foundUser.accountStatus !== 'suspended' && (decoded.tokenVersion || 0) === (foundUser.tokenVersion || 0)) {
                res.locals.user = foundUser;
                
                // Load unread notification count
                try {
                    const Notification = require('./models/Notification');
                    const unreadCount = await Notification.countDocuments({ 
                        userId: foundUser._id, 
                        read: false 
                    });
                    res.locals.unreadNotifications = unreadCount;
                } catch (notifErr) {
                    console.error('Error loading notification count:', notifErr);
                }
            }
        } catch (err) {
            // Token invalid or expired
            res.clearCookie('token');
        }
        if (!res.locals.user) res.clearCookie('token');
    }
    next();
});

app.use(trackPageActivity);

// Routes
app.use('/', authRoutes);
app.use('/', postRoutes);
app.use('/api/mail', mailRoutes);
app.use('/', adminRoutes);
app.use('/api/notifications', notificationRoutes);

// 404 handler
app.use((req, res) => {
    res.status(404).render('post', { post: { title: '404', content: 'Page not found', createdAt: new Date() } });
});

// Listening to the server
const PORT = process.env.PORT || 5000;

app.listen(PORT, () => console.log(`Server running on port ${PORT}`));

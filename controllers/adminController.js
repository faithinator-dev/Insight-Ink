const mongoose = require('mongoose');
const User = require('../models/User');
const Post = require('../models/Post');
const Notification = require('../models/Notification');
const ActivityLog = require('../models/ActivityLog');
const { recordActivity } = require('../utils/activityLogger');
const { createNotification } = require('../utils/notificationService');
const transporter = require('../config/mailer');
const { buildAdminNoticeEmail } = require('../utils/emailTemplates');

const PAGE_SIZE = 20;
const isValidId = (value) => mongoose.Types.ObjectId.isValid(String(value || ''));
const cleanText = (value, max = 500) => String(value || '').trim().slice(0, max);
const escapeRegex = (value) => Array.from(value).map((char) => '.^$*+?()[]{}|\\'.includes(char) ? '\\' + char : char).join('');
const activeAccountQuery = { $or: [{ accountStatus: 'active' }, { accountStatus: { $exists: false } }] };

const audit = async (req, action, entityType, entityId, entityName, message) => {
    await recordActivity({
        type: 'system',
        action,
        userId: req.user._id,
        userName: req.user.name,
        role: req.user.role,
        entityType,
        entityId: String(entityId || ''),
        entityName: cleanText(entityName, 180),
        message: cleanText(message, 500),
    });
};

const userSummary = (user) => ({
    id: String(user._id),
    name: user.name || user.username || 'Unnamed user',
    username: user.username || '',
    email: user.email || '',
    role: user.role || 'user',
    accountStatus: user.accountStatus || 'active',
    joinedAt: user.createdAt,
    suspendedAt: user.suspendedAt || null,
    suspensionReason: user.suspensionReason || '',
});

exports.renderSuperAdminPortal = async (req, res) => {
    try {
        const sevenDaysAgo = new Date(Date.now() - 6 * 24 * 60 * 60 * 1000);
        const [
            userCount, adminCount, superAdminCount, suspendedUserCount,
            postCount, publishedPostCount, draftPostCount, commentStats,
            visitorStats, recentUsers, recentPosts, recentActivities,
            recentNotices, signupsByDay, postsByDay,
        ] = await Promise.all([
            User.countDocuments(),
            User.countDocuments({ role: 'admin' }),
            User.countDocuments({ role: 'superadmin' }),
            User.countDocuments({ accountStatus: 'suspended' }),
            Post.countDocuments(),
            Post.countDocuments({ status: 'published' }),
            Post.countDocuments({ status: 'draft' }),
            Post.aggregate([
                { $project: {
                    commentCount: { $size: { $ifNull: ['$comments', []] } },
                    likeCount: { $size: { $ifNull: ['$likes', []] } },
                } },
                { $group: {
                    _id: null,
                    totalComments: { $sum: '$commentCount' },
                    totalLikes: { $sum: '$likeCount' },
                } },
            ]),
            ActivityLog.aggregate([
                { $match: { type: 'page_view', createdAt: { $gte: sevenDaysAgo } } },
                { $group: { _id: { $ifNull: ['$visitorId', '$ipAddress'] } } },
                { $count: 'uniqueVisitors' },
            ]),
            User.find().sort({ createdAt: -1 }).limit(8)
                .select('name username email role accountStatus createdAt').lean(),
            Post.find().sort({ updatedAt: -1 }).limit(8)
                .select('title author authorId status category createdAt updatedAt comments likes').lean(),
            ActivityLog.find().sort({ createdAt: -1 }).limit(8)
                .populate('userId', 'name username email role').lean(),
            Notification.find({ type: 'admin_notice' }).sort({ createdAt: -1 }).limit(6)
                .populate('userId', 'name username email').lean(),
            User.aggregate([
                { $match: { createdAt: { $gte: sevenDaysAgo } } },
                { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } }, count: { $sum: 1 } } },
                { $sort: { _id: 1 } },
            ]),
            Post.aggregate([
                { $match: { createdAt: { $gte: sevenDaysAgo } } },
                { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } }, count: { $sum: 1 } } },
                { $sort: { _id: 1 } },
            ]),
        ]);

        const totals = commentStats[0] || { totalComments: 0, totalLikes: 0 };
        const signupMap = new Map(signupsByDay.map((entry) => [entry._id, entry.count]));
        const postMap = new Map(postsByDay.map((entry) => [entry._id, entry.count]));
        const weeklySignups = [];
        const weeklyPosts = [];
        for (let offset = 6; offset >= 0; offset -= 1) {
            const date = new Date();
            date.setUTCHours(0, 0, 0, 0);
            date.setUTCDate(date.getUTCDate() - offset);
            const key = date.toISOString().slice(0, 10);
            const label = date.toLocaleDateString('en', { weekday: 'short', timeZone: 'UTC' });
            weeklySignups.push({ label, count: signupMap.get(key) || 0 });
            weeklyPosts.push({ label, count: postMap.get(key) || 0 });
        }

        res.set('Cache-Control', 'no-store');
        res.render('super-admin', {
            metrics: {
                userCount,
                activeUserCount: Math.max(0, userCount - suspendedUserCount),
                adminCount,
                superAdminCount,
                suspendedUserCount,
                postCount,
                publishedPostCount,
                draftPostCount,
                totalComments: totals.totalComments || 0,
                totalLikes: totals.totalLikes || 0,
                visitorCount: visitorStats[0]?.uniqueVisitors || 0,
            },
            recentUsers,
            recentPosts,
            recentActivities,
            recentNotices,
            weeklySignups,
            weeklyPosts,
            isSuperAdmin: req.user.role === 'superadmin',
        });
    } catch (error) {
        console.error('renderSuperAdminPortal error:', error);
        res.status(500).send('Unable to load the administration workspace.');
    }
};

exports.listUsers = async (req, res) => {
    try {
        const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
        const search = cleanText(req.query.q, 100);
        const role = cleanText(req.query.role, 20);
        const status = cleanText(req.query.status, 20);
        const filters = [];

        if (search) {
            const regex = new RegExp(escapeRegex(search), 'i');
            filters.push({ $or: [{ name: regex }, { username: regex }, { email: regex }] });
        }
        if (['user', 'admin', 'superadmin'].includes(role)) filters.push({ role });
        if (status === 'active') filters.push(activeAccountQuery);
        if (status === 'suspended') filters.push({ accountStatus: 'suspended' });

        const query = filters.length ? { $and: filters } : {};
        const [total, users] = await Promise.all([
            User.countDocuments(query),
            User.find(query).sort({ createdAt: -1 }).skip((page - 1) * PAGE_SIZE).limit(PAGE_SIZE)
                .select('name username email role accountStatus suspensionReason suspendedAt createdAt').lean(),
        ]);

        res.json({
            success: true,
            users: users.map(userSummary),
            pagination: { page, limit: PAGE_SIZE, total, pages: Math.max(1, Math.ceil(total / PAGE_SIZE)) },
        });
    } catch (error) {
        console.error('listUsers error:', error);
        res.status(500).json({ message: 'Unable to load users.' });
    }
};

exports.updateUserStatus = async (req, res) => {
    try {
        if (!isValidId(req.params.id)) return res.status(400).json({ message: 'Invalid user ID.' });
        const user = await User.findById(req.params.id);
        if (!user) return res.status(404).json({ message: 'User not found.' });
        if (String(user._id) === String(req.user._id)) {
            return res.status(400).json({ message: 'You cannot change your own account status.' });
        }
        if (user.role === 'superadmin') {
            return res.status(403).json({ message: 'Super administrator accounts cannot be suspended here.' });
        }
        if (user.role === 'admin' && req.user.role !== 'superadmin') {
            return res.status(403).json({ message: 'Only a super administrator can manage another admin account.' });
        }

        const action = cleanText(req.body.action, 20);
        if (!['suspend', 'activate'].includes(action)) {
            return res.status(400).json({ message: 'Choose suspend or activate.' });
        }
        const reason = cleanText(req.body.reason, 500);
        if (action === 'suspend' && reason.length < 5) {
            return res.status(400).json({ message: 'Add a brief reason (at least 5 characters).' });
        }

        user.accountStatus = action === 'suspend' ? 'suspended' : 'active';
        user.suspensionReason = action === 'suspend' ? reason : '';
        user.suspendedAt = action === 'suspend' ? new Date() : null;
        user.suspendedBy = action === 'suspend' ? req.user._id : null;
        await user.save();

        await audit(
            req,
            action === 'suspend' ? 'user_account_suspended' : 'user_account_reactivated',
            'user',
            user._id,
            user.name || user.email,
            action === 'suspend' ? reason : 'Account access restored'
        );

        if (action === 'suspend') {
            try {
                await createNotification({
                    userId: user._id,
                    type: 'admin_notice',
                    title: 'Account access temporarily disabled',
                    message: 'Your account has been temporarily suspended. Contact the Insight-Ink team for assistance.',
                    relatedEntityId: String(user._id),
                    relatedEntityType: 'user',
                    createdBy: req.user._id,
                });
            } catch (notificationError) {
                console.error('Suspension notification error:', notificationError);
            }
        }

        res.json({
            success: true,
            user: userSummary(user),
            message: action === 'suspend' ? 'Account suspended.' : 'Account reactivated.',
        });
    } catch (error) {
        console.error('updateUserStatus error:', error);
        res.status(500).json({ message: 'Unable to update account status.' });
    }
};

exports.updateUserRole = async (req, res) => {
    try {
        if (!isValidId(req.params.id)) return res.status(400).json({ message: 'Invalid user ID.' });
        const user = await User.findById(req.params.id);
        if (!user) return res.status(404).json({ message: 'User not found.' });
        if (String(user._id) === String(req.user._id)) {
            return res.status(400).json({ message: 'You cannot change your own role.' });
        }
        if (user.role === 'superadmin') {
            return res.status(403).json({ message: 'Super administrator roles cannot be changed here.' });
        }

        const action = cleanText(req.body.action, 20);
        if (!['promote', 'demote'].includes(action)) {
            return res.status(400).json({ message: 'Choose promote or demote.' });
        }
        if (action === 'promote' && user.role !== 'user') {
            return res.status(400).json({ message: 'Only standard users can be promoted.' });
        }
        if (action === 'demote' && user.role !== 'admin') {
            return res.status(400).json({ message: 'Only admins can be demoted.' });
        }

        const previousRole = user.role;
        user.role = action === 'promote' ? 'admin' : 'user';
        await user.save();
        await audit(
            req,
            action === 'promote' ? 'user_promoted_to_admin' : 'admin_role_removed',
            'user',
            user._id,
            user.name || user.email,
            previousRole + ' -> ' + user.role
        );

        try {
            await createNotification({
                userId: user._id,
                type: 'admin_promotion',
                title: action === 'promote' ? 'You have been promoted to admin' : 'Your admin access has been removed',
                message: action === 'promote'
                    ? 'You now have access to the Insight-Ink administration workspace.'
                    : 'Your account is now a standard reader account.',
                relatedEntityId: String(user._id),
                relatedEntityType: 'user',
                createdBy: req.user._id,
            });
        } catch (notificationError) {
            console.error('Role notification error:', notificationError);
        }

        res.json({
            success: true,
            user: userSummary(user),
            message: action === 'promote' ? 'User promoted to admin.' : 'Admin role removed.',
        });
    } catch (error) {
        console.error('updateUserRole error:', error);
        res.status(500).json({ message: 'Unable to update user role.' });
    }
};

exports.listPosts = async (req, res) => {
    try {
        const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
        const search = cleanText(req.query.q, 100);
        const status = cleanText(req.query.status, 20);
        const filters = [];
        if (search) {
            const regex = new RegExp(escapeRegex(search), 'i');
            filters.push({ $or: [{ title: regex }, { author: regex }, { category: regex }, { excerpt: regex }] });
        }
        if (['draft', 'published'].includes(status)) filters.push({ status });
        const query = filters.length ? { $and: filters } : {};
        const [total, posts] = await Promise.all([
            Post.countDocuments(query),
            Post.find(query).sort({ updatedAt: -1 }).skip((page - 1) * PAGE_SIZE).limit(PAGE_SIZE)
                .select('title author authorId category status visibility createdAt updatedAt comments likes').lean(),
        ]);

        res.json({
            success: true,
            posts: posts.map((post) => ({
                id: String(post._id),
                title: post.title,
                author: post.author,
                authorId: post.authorId ? String(post.authorId) : '',
                category: post.category || 'Stories',
                status: post.status || 'published',
                visibility: post.visibility || 'public',
                commentCount: Array.isArray(post.comments) ? post.comments.length : 0,
                likeCount: Array.isArray(post.likes) ? post.likes.length : 0,
                updatedAt: post.updatedAt || post.createdAt,
            })),
            pagination: { page, limit: PAGE_SIZE, total, pages: Math.max(1, Math.ceil(total / PAGE_SIZE)) },
        });
    } catch (error) {
        console.error('listPosts error:', error);
        res.status(500).json({ message: 'Unable to load stories.' });
    }
};

exports.moderatePost = async (req, res) => {
    try {
        if (!isValidId(req.params.id)) return res.status(400).json({ message: 'Invalid post ID.' });
        const action = cleanText(req.body.action, 20);
        if (!['publish', 'unpublish', 'delete'].includes(action)) {
            return res.status(400).json({ message: 'Choose publish, unpublish or delete.' });
        }
        if (action === 'delete' && req.user.role !== 'superadmin') {
            return res.status(403).json({ message: 'Only a super administrator can permanently delete a story.' });
        }

        const post = await Post.findById(req.params.id);
        if (!post) return res.status(404).json({ message: 'Story not found.' });
        const title = post.title;

        if (action === 'delete') {
            await Post.deleteOne({ _id: post._id });
            await audit(req, 'post_deleted_by_admin', 'post', post._id, title, 'Story permanently deleted by moderation');
        } else {
            post.status = action === 'publish' ? 'published' : 'draft';
            await post.save();
            await audit(req, action === 'publish' ? 'post_published_by_admin' : 'post_unpublished_by_admin', 'post', post._id, title);
        }

        res.json({
            success: true,
            message: action === 'delete' ? 'Story permanently deleted.' : action === 'publish' ? 'Story published.' : 'Story moved to drafts.',
        });
    } catch (error) {
        console.error('moderatePost error:', error);
        res.status(500).json({ message: 'Unable to moderate story.' });
    }
};

exports.getPostComments = async (req, res) => {
    try {
        if (!isValidId(req.params.id)) return res.status(400).json({ message: 'Invalid story ID.' });
        const post = await Post.findById(req.params.id).select('title comments').lean();
        if (!post) return res.status(404).json({ message: 'Story not found.' });
        const comments = (post.comments || [])
            .slice()
            .sort((a, b) => new Date(b.date) - new Date(a.date))
            .map((comment) => ({
                id: String(comment._id),
                text: comment.text || '',
                author: comment.author || 'Reader',
                date: comment.date,
                replies: Array.isArray(comment.replies) ? comment.replies.length : 0,
            }));
        res.json({ success: true, title: post.title, comments });
    } catch (error) {
        console.error('getPostComments error:', error);
        res.status(500).json({ message: 'Unable to load comments.' });
    }
};

exports.deletePostComment = async (req, res) => {
    try {
        if (!isValidId(req.params.id) || !isValidId(req.params.commentId)) {
            return res.status(400).json({ message: 'Invalid comment reference.' });
        }
        const post = await Post.findById(req.params.id);
        if (!post) return res.status(404).json({ message: 'Story not found.' });
        const comment = post.comments.id(req.params.commentId);
        if (!comment) return res.status(404).json({ message: 'Comment not found.' });
        const commentLabel = cleanText(comment.text, 100);
        comment.deleteOne();
        await post.save();
        await audit(req, 'comment_removed_by_admin', 'post', post._id, post.title, commentLabel);
        res.json({ success: true, message: 'Comment removed.' });
    } catch (error) {
        console.error('deletePostComment error:', error);
        res.status(500).json({ message: 'Unable to remove comment.' });
    }
};

exports.listActivity = async (req, res) => {
    try {
        const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
        const search = cleanText(req.query.q, 100);
        const type = cleanText(req.query.type, 30);
        const filters = [];
        if (['page_view', 'auth', 'post', 'comment', 'system', 'visitor'].includes(type)) filters.push({ type });
        if (search) {
            const regex = new RegExp(escapeRegex(search), 'i');
            filters.push({ $or: [{ action: regex }, { userName: regex }, { entityName: regex }, { path: regex }, { message: regex }] });
        }
        const query = filters.length ? { $and: filters } : {};
        const [total, logs] = await Promise.all([
            ActivityLog.countDocuments(query),
            ActivityLog.find(query).sort({ createdAt: -1 }).skip((page - 1) * PAGE_SIZE).limit(PAGE_SIZE)
                .select('type action userName role entityType entityName path message createdAt').lean(),
        ]);
        res.json({
            success: true,
            activities: logs.map((log) => ({
                type: log.type,
                action: log.action,
                userName: log.userName || 'System',
                role: log.role || '',
                entityType: log.entityType || '',
                entityName: log.entityName || '',
                path: log.path || '',
                message: log.message || '',
                createdAt: log.createdAt,
            })),
            pagination: { page, limit: PAGE_SIZE, total, pages: Math.max(1, Math.ceil(total / PAGE_SIZE)) },
        });
    } catch (error) {
        console.error('listActivity error:', error);
        res.status(500).json({ message: 'Unable to load activity.' });
    }
};

exports.exportUsersCsv = async (req, res) => {
    try {
        const users = await User.find().sort({ createdAt: -1 })
            .select('name username email role accountStatus createdAt').lean();
        const quote = (value) => {
            let cell = String(value == null ? '' : value);
            if (/^[=+\-@\t\r]/.test(cell)) cell = "'" + cell;
            return '"' + cell.replace(/"/g, '""') + '"';
        };
        const rows = [
            ['Name', 'Username', 'Email', 'Role', 'Account status', 'Joined'],
            ...users.map((user) => [
                user.name || '',
                user.username || '',
                user.email || '',
                user.role || 'user',
                user.accountStatus || 'active',
                user.createdAt ? new Date(user.createdAt).toISOString() : '',
            ]),
        ];
        const csv = rows.map((row) => row.map(quote).join(',')).join('\r\n');
        res.set({
            'Content-Type': 'text/csv; charset=utf-8',
            'Content-Disposition': 'attachment; filename="insight-ink-users.csv"',
            'Cache-Control': 'no-store',
        });
        await audit(req, 'user_directory_exported', 'user_directory', 'all', 'User directory', users.length + ' records exported');
        res.send('\uFEFF' + csv);
    } catch (error) {
        console.error('exportUsersCsv error:', error);
        res.status(500).send('Unable to export users.');
    }
};

exports.sendNoticeToUser = async (req, res) => {
    try {
        if (!isValidId(req.params.id)) return res.status(400).json({ message: 'Invalid user ID.' });
        const subject = cleanText(req.body.subject, 120);
        const message = cleanText(req.body.message, 3000);
        if (!subject || !message) return res.status(400).json({ message: 'Subject and message are required.' });
        const user = await User.findById(req.params.id);
        if (!user) return res.status(404).json({ message: 'User not found.' });
        if (!user.email) return res.status(400).json({ message: 'This user does not have an email address on file.' });

        await createNotification({
            userId: user._id,
            type: 'admin_notice',
            title: subject,
            message,
            relatedEntityId: String(user._id),
            relatedEntityType: 'user',
            createdBy: req.user._id,
        });

        let emailSent = false;
        const fromAddress = process.env.SMTP_FROM || process.env.SMTP_USER;
        if (fromAddress) {
            try {
                const emailContent = buildAdminNoticeEmail({
                    recipientName: user.name || user.username || 'there',
                    senderName: req.user.name || 'An administrator',
                    subject,
                    message,
                    portalUrl: (process.env.APP_URL || (req.protocol + '://' + req.get('host'))) + '/profile',
                });
                await transporter.sendMail({
                    from: 'Insight Ink <' + fromAddress + '>',
                    to: user.email,
                    subject: emailContent.subject,
                    text: emailContent.text,
                    html: emailContent.html,
                });
                emailSent = true;
            } catch (emailError) {
                console.error('sendNoticeToUser email error:', emailError);
            }
        }
        await audit(req, 'admin_notice_sent', 'user', user._id, user.email, subject);
        res.json({
            success: true,
            emailSent,
            message: emailSent ? 'In-app notice and email sent.' : 'In-app notice sent. Email delivery is not configured or failed.',
        });
    } catch (error) {
        console.error('sendNoticeToUser error:', error);
        res.status(500).json({ message: 'Unable to send notice.' });
    }
};

exports.sendGroupNotice = async (req, res) => {
    try {
        const target = cleanText(req.body.target, 20);
        const subject = cleanText(req.body.subject, 120);
        const message = cleanText(req.body.message, 3000);
        if (!['admins', 'users', 'all'].includes(target) || !subject || !message) {
            return res.status(400).json({ message: 'Choose a recipient group and provide a subject and message.' });
        }

        const roleQuery = target === 'admins' ? { role: { $in: ['admin', 'superadmin'] } }
            : target === 'users' ? { role: 'user' } : {};
        const users = await User.find({ $and: [roleQuery, activeAccountQuery] }).select('name username email role');
        if (!users.length) return res.status(404).json({ message: 'No active users found in this group.' });

        const fromAddress = process.env.SMTP_FROM || process.env.SMTP_USER;
        const results = { total: users.length, notificationsCreated: 0, emailsSent: 0 };
        for (const user of users) {
            try {
                await createNotification({
                    userId: user._id,
                    type: 'admin_notice',
                    title: subject,
                    message,
                    relatedEntityId: String(user._id),
                    relatedEntityType: 'user',
                    createdBy: req.user._id,
                });
                results.notificationsCreated += 1;
            } catch (notificationError) {
                console.error('Group notice notification error:', notificationError);
            }
            if (user.email && fromAddress) {
                try {
                    const emailContent = buildAdminNoticeEmail({
                        recipientName: user.name || user.username || 'there',
                        senderName: req.user.name || 'Insight-Ink',
                        subject,
                        message,
                        portalUrl: (process.env.APP_URL || (req.protocol + '://' + req.get('host'))) + '/profile',
                    });
                    await transporter.sendMail({
                        from: 'Insight Ink <' + fromAddress + '>',
                        to: user.email,
                        subject: emailContent.subject,
                        text: emailContent.text,
                        html: emailContent.html,
                    });
                    results.emailsSent += 1;
                } catch (emailError) {
                    console.error('Group notice email error:', emailError);
                }
            }
        }

        await audit(req, 'group_notice_sent', 'group', target, target, subject + ' · ' + results.notificationsCreated + ' recipients');
        res.json({
            success: true,
            ...results,
            message: 'Notice delivered to ' + results.notificationsCreated + ' in-app inboxes; ' + results.emailsSent + ' emails sent.',
        });
    } catch (error) {
        console.error('sendGroupNotice error:', error);
        res.status(500).json({ message: 'Unable to send group notice.' });
    }
};

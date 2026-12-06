const Post = require('../models/Post');
const { recordActivity } = require('../utils/activityLogger');
const { createNotification } = require('../utils/notificationService');
const { fileToBase64 } = require('../utils/fileToBase64');

const ensurePostArrays = (post) => {
    if (!Array.isArray(post.likes)) {
        post.likes = [];
    }

    if (!Array.isArray(post.comments)) {
        post.comments = [];
    }
};

const slugify = (value) => String(value || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 90);

const plainText = (value) => String(value || '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const parseTags = (value) => {
    let items = value;
    if (typeof value === 'string') {
        try {
            const parsed = JSON.parse(value);
            if (Array.isArray(parsed)) items = parsed;
            else items = value.split(',');
        } catch {
            items = value.split(',');
        }
    }
    if (!Array.isArray(items)) return [];
    return [...new Set(items.map(tag => String(tag).trim().replace(/^#/, '').slice(0, 30)).filter(Boolean))].slice(0, 8);
};

const readMinutes = (content, supplied) => {
    const words = plainText(content).split(/\s+/).filter(Boolean).length;
    const calculated = Math.max(1, Math.ceil(words / 200));
    const requested = Number(supplied);
    return Number.isFinite(requested) && requested > 0 ? Math.min(120, requested) : calculated;
};

const applyEditorialFields = (target, body) => {
    if (Object.prototype.hasOwnProperty.call(body, 'category')) target.category = String(body.category || 'Stories').trim().slice(0, 60);
    if (Object.prototype.hasOwnProperty.call(body, 'tags')) target.tags = parseTags(body.tags);
    if (Object.prototype.hasOwnProperty.call(body, 'metaTitle')) target.metaTitle = String(body.metaTitle || '').trim().slice(0, 70);
    if (Object.prototype.hasOwnProperty.call(body, 'metaDescription')) target.metaDescription = String(body.metaDescription || '').trim().slice(0, 160);
    if (Object.prototype.hasOwnProperty.call(body, 'coverImageAlt')) target.coverImageAlt = String(body.coverImageAlt || '').trim().slice(0, 180);
    if (Object.prototype.hasOwnProperty.call(body, 'coverImageCaption')) target.coverImageCaption = String(body.coverImageCaption || '').trim().slice(0, 240);
    if (Object.prototype.hasOwnProperty.call(body, 'visibility')) target.visibility = body.visibility === 'unlisted' ? 'unlisted' : 'public';
    if (Object.prototype.hasOwnProperty.call(body, 'status')) target.status = body.status === 'draft' ? 'draft' : 'published';
    if (Object.prototype.hasOwnProperty.call(body, 'allowComments')) target.allowComments = body.allowComments === true || body.allowComments === 'true' || body.allowComments === 'on';
    if (Object.prototype.hasOwnProperty.call(body, 'slug')) {
        target.slug = slugify(body.slug || body.title || target.title);
    }
};

const findPostBySlugOrId = async (identifier) => {
    const value = String(identifier || '');
    const bySlug = await Post.findOne({ slug: value });
    if (bySlug) return bySlug;
    if (/^[a-f0-9]{24}$/i.test(value)) return Post.findById(value);
    return null;
};

// Create a new post
exports.createPost = async (req, res) => {
    try {
        const title = String(req.body.title || '').trim();
        const content = String(req.body.content || '');
        if (!title) return res.status(400).json({ message: 'Give your story a title before saving.' });
        if (!plainText(content)) return res.status(400).json({ message: 'Add some writing to your story before saving.' });

        const postData = {
            title,
            excerpt: String(req.body.excerpt || '').trim().slice(0, 160),
            content,
            readTime: readMinutes(content, req.body.readTime),
            author: req.user.name,
            authorId: req.user._id
        };
        applyEditorialFields(postData, req.body);

        if (req.file) {
            const result = fileToBase64(req.file, 'postImage');
            if (!result.success) return res.status(400).json({ message: result.error });
            postData.imageData = result.data;
        }

        const post = await Post.create(postData);
        await recordActivity({
            type: 'post',
            action: post.status === 'draft' ? 'post_draft_saved' : 'post_created',
            userId: req.user._id,
            userName: req.user.name,
            role: req.user.role,
            entityType: 'post',
            entityId: String(post._id),
            entityName: post.title,
            metadata: { readTime: post.readTime, status: post.status, category: post.category },
        });
        res.status(201).json(post);
    } catch (error) {
        if (error.code === 11000) {
            return res.status(400).json({ message: 'That story URL is already in use. Choose a different URL slug.' });
        }
        res.status(500).json({ message: 'Server Error: ' + error.message });
    }
};

// Get the signed-in author's drafts
exports.getMyDrafts = async (req, res) => {
    try {
        const drafts = await Post.find({ authorId: req.user._id, status: 'draft' })
            .select('title excerpt category updatedAt slug')
            .sort({ updatedAt: -1 })
            .limit(20)
            .lean();
        res.json(drafts);
    } catch (error) {
        res.status(500).json({ message: 'Could not load your drafts.' });
    }
};

// Get all posts
exports.getPosts = async (req, res) => {
    try {
        const posts = await Post.find({ status: { $ne: 'draft' }, visibility: { $ne: 'unlisted' } }).sort({ createdAt: -1 });
        res.json(posts);
    } catch (error) {
        console.error('getPosts error:', error);
        res.status(500).json({ message: 'Server Error' });
    }
};

// Get a single post
exports.getPost = async (req, res) => {
    try {
        const post = await findPostBySlugOrId(req.params.id);
        if (!post || (post.status === 'draft' && (!res.locals.user || (post.authorId.toString() !== res.locals.user._id.toString() && !['admin', 'superadmin'].includes(res.locals.user.role))))) {
            return res.status(404).json({ message: 'Post not found' });
        }
        res.json(post);
    } catch (error) {
        console.error('getPost error:', error);
        res.status(500).json({ message: 'Server Error' });
    }
};

// Render posts list
exports.renderPosts = async (req, res) => {
    try {
        const posts = await Post.find({ status: { $ne: 'draft' }, visibility: { $ne: 'unlisted' } }).sort({ createdAt: -1 });
        res.render('posts', { posts });
    } catch (error) {
        res.status(500).send('Server Error');
    }
};

// Render single post
exports.renderPost = async (req, res) => {
    try {
        const post = await findPostBySlugOrId(req.params.id);
        if (!post) {
            return res.status(404).render('post', { post: { title: '404', content: 'Page not found', createdAt: new Date(), authorId: '' } });
        }
        const viewer = res.locals.user;
        const isOwner = viewer && post.authorId && post.authorId.toString() === viewer._id.toString();
        const isAdmin = viewer && (viewer.role === 'admin' || viewer.role === 'superadmin');
        if (post.status === 'draft' && !isOwner && !isAdmin) {
            return res.status(404).render('post', { post: { title: '404', content: 'Page not found', createdAt: new Date(), authorId: '' } });
        }
        res.render('post', { post });
    } catch (error) {
        res.status(500).send('Server Error');
    }
};

// Toggle Like
exports.toggleLike = async (req, res) => {
    try {
        const post = await Post.findById(req.params.id);
        if (!post) return res.status(404).json({ message: 'Post not found' });

        ensurePostArrays(post);

        const isLiked = post.likes.some((likeId) => likeId.toString() === req.user._id.toString());
        const action = isLiked ? 'post_unliked' : 'post_liked';

        if (isLiked) {
            await Post.updateOne({ _id: post._id }, { $pull: { likes: req.user._id } });
        } else {
            await Post.updateOne({ _id: post._id }, { $addToSet: { likes: req.user._id } });
            
            // Create notification for post author when liked (only if post author is different from liker)
            if (post.authorId && post.authorId.toString() !== req.user._id.toString()) {
                try {
                    await createNotification({
                        userId: post.authorId,
                        type: 'system',
                        title: `${req.user.name} liked your post`,
                        message: `"${post.title}" just received a like`,
                        relatedEntityId: String(post._id),
                        relatedEntityType: 'post',
                        createdBy: req.user._id,
                    });
                } catch (notifErr) {
                    console.error('Notification error on like:', notifErr);
                }
            }
        }

        const updatedPost = await Post.findById(post._id).select('likes').lean();
        const likes = Array.isArray(updatedPost?.likes) ? updatedPost.likes : [];
        await recordActivity({
            type: 'post',
            action,
            userId: req.user._id,
            userName: req.user.name,
            role: req.user.role,
            entityType: 'post',
            entityId: String(post._id),
            entityName: post.title,
        });
        res.json({ success: true, likes: likes.length, isLiked: !isLiked });
    } catch (error) {
        res.status(500).json({ message: 'Server Error' });
    }
};

// Add Comment
exports.addComment = async (req, res) => {
    try {
        const { text } = req.body;
        const post = await Post.findById(req.params.id);
        if (!post) return res.status(404).json({ message: 'Post not found' });
        if (post.allowComments === false) return res.status(403).json({ message: 'Comments are turned off for this story.' });

        ensurePostArrays(post);

        const newComment = {
            text,
            author: req.user.name,
            authorId: req.user._id,
            date: new Date(),
            replies: []
        };

        await Post.updateOne({ _id: post._id }, { $push: { comments: newComment } });

        const updatedPost = await Post.findById(post._id).select('comments').lean();
        const comment = updatedPost?.comments?.[updatedPost.comments.length - 1] || newComment;

        // Create notification for post author when commented
        if (post.authorId && post.authorId.toString() !== req.user._id.toString()) {
            try {
                await createNotification({
                    userId: post.authorId,
                    type: 'system',
                    title: `${req.user.name} commented on your post`,
                    message: `"${text.substring(0, 60)}${text.length > 60 ? '...' : ''}"`,
                    relatedEntityId: String(post._id),
                    relatedEntityType: 'post',
                    createdBy: req.user._id,
                });
            } catch (notifErr) {
                console.error('Notification error on comment:', notifErr);
            }
        }

        await recordActivity({
            type: 'comment',
            action: 'comment_created',
            userId: req.user._id,
            userName: req.user.name,
            role: req.user.role,
            entityType: 'comment',
            entityId: String(comment._id),
            entityName: post.title,
        });

        res.json({ success: true, comment });
    } catch (error) {
        res.status(500).json({ message: 'Server Error' });
    }
};

// Render edit post form
exports.renderEditPost = async (req, res) => {
    try {
        const post = await Post.findById(req.params.id);
        if (!post) return res.status(404).render('post', { post: { title: '404', content: 'Page not found' } });
        ensurePostArrays(post);
        
        // Check if user is author or admin
        if (post.authorId.toString() !== req.user._id.toString() && req.user.role !== 'admin' && req.user.role !== 'superadmin') {
            return res.status(401).redirect('/post/' + post._id);
        }
        
        res.render('edit', { post });
    } catch (error) {
        res.status(500).send('Server Error');
    }
};

// Update post
exports.updatePost = async (req, res) => {
    try {
        const post = await Post.findById(req.params.id);
        if (!post) return res.status(404).json({ message: 'Post not found' });
        ensurePostArrays(post);

        if (post.authorId.toString() !== req.user._id.toString() && req.user.role !== 'admin' && req.user.role !== 'superadmin') {
            return res.status(401).json({ message: 'Not authorized to update this post' });
        }

        const body = req.body || {};
        if (Object.prototype.hasOwnProperty.call(body, 'title')) {
            const title = String(body.title || '').trim();
            if (!title) return res.status(400).json({ message: 'A story title is required.' });
            post.title = title;
        }
        if (Object.prototype.hasOwnProperty.call(body, 'excerpt')) post.excerpt = String(body.excerpt || '').trim().slice(0, 160);
        if (Object.prototype.hasOwnProperty.call(body, 'content')) {
            if (!plainText(body.content)) return res.status(400).json({ message: 'Your story cannot be empty.' });
            post.content = String(body.content);
        }
        if (Object.prototype.hasOwnProperty.call(body, 'readTime')) post.readTime = readMinutes(post.content, body.readTime);
        applyEditorialFields(post, body);

        if (body.removeCover === 'true' || body.removeCover === true) {
            post.imageData = null;
            post.coverImageAlt = '';
            post.coverImageCaption = '';
        }

        if (req.file) {
            const result = fileToBase64(req.file, 'postImage');
            if (!result.success) return res.status(400).json({ message: result.error });
            post.imageData = result.data;
        }

        await post.save();
        await recordActivity({
            type: 'post',
            action: post.status === 'published' ? 'post_published_or_updated' : 'post_draft_saved',
            userId: req.user._id,
            userName: req.user.name,
            role: req.user.role,
            entityType: 'post',
            entityId: String(post._id),
            entityName: post.title,
            metadata: { readTime: post.readTime, status: post.status, category: post.category },
        });
        res.json(post);
    } catch (error) {
        if (error.code === 11000) {
            return res.status(400).json({ message: 'That story URL is already in use. Choose a different URL slug.' });
        }
        res.status(500).json({ message: 'Server Error: ' + error.message });
    }
};

// Delete post
exports.deletePost = async (req, res) => {
    try {
        const post = await Post.findById(req.params.id);
        if (!post) return res.status(404).json({ message: 'Post not found' });
        ensurePostArrays(post);

        // Check ownership
        if (post.authorId.toString() !== req.user._id.toString() && req.user.role !== 'admin' && req.user.role !== 'superadmin') {
            return res.status(401).json({ message: 'Not authorized to delete this post' });
        }

        const deleteReason = (req.body && req.body.deleteReason ? String(req.body.deleteReason) : '').trim();

        if ((req.user.role === 'admin' || req.user.role === 'superadmin') && !deleteReason) {
            return res.status(400).json({ message: 'Please provide a delete reason for this notice.' });
        }

        await post.deleteOne();
        await recordActivity({
            type: 'post',
            action: 'post_deleted',
            userId: req.user._id,
            userName: req.user.name,
            role: req.user.role,
            entityType: 'post',
            entityId: String(post._id),
            entityName: post.title,
            message: deleteReason,
        });

        if (req.user.role === 'admin' || req.user.role === 'superadmin') {
            await createNotification({
                userId: post.authorId,
                type: 'post_deleted',
                title: 'Your post was removed',
                message: deleteReason,
                relatedEntityId: String(post._id),
                relatedEntityType: 'post',
                createdBy: req.user._id,
            });
        }
        res.json({ success: true, message: 'Post removed' });
    } catch (error) {
        res.status(500).json({ message: 'Server Error' });
    }
};

// Update Comment
exports.updateComment = async (req, res) => {
    try {
        const { text } = req.body;
        const post = await Post.findById(req.params.id);
        if (!post) return res.status(404).json({ message: 'Post not found' });
        ensurePostArrays(post);

        const comment = post.comments.id(req.params.commentId);
        if (!comment) return res.status(404).json({ message: 'Comment not found' });

        // Check authorization: only comment author or admin can EDIT
        if (comment.authorId.toString() !== req.user._id.toString() && 
            req.user.role !== 'admin' && req.user.role !== 'superadmin') {
            return res.status(401).json({ message: 'Not authorized to edit this comment' });
        }

        await Post.updateOne(
            { _id: post._id, 'comments._id': req.params.commentId },
            { $set: { 'comments.$.text': text } }
        );
        await recordActivity({
            type: 'comment',
            action: 'comment_updated',
            userId: req.user._id,
            userName: req.user.name,
            role: req.user.role,
            entityType: 'comment',
            entityId: String(comment._id),
            entityName: post.title,
        });

        comment.text = text;
        res.json({ success: true, comment });
    } catch (error) {
        res.status(500).json({ message: 'Server Error' });
    }
};

// Delete Comment
exports.deleteComment = async (req, res) => {
    try {
        const post = await Post.findById(req.params.id);
        if (!post) return res.status(404).json({ message: 'Post not found' });
        ensurePostArrays(post);

        const comment = post.comments.id(req.params.commentId);
        if (!comment) return res.status(404).json({ message: 'Comment not found' });

        // Check authorization: comment author, post author, or admin
        if (comment.authorId.toString() !== req.user._id.toString() && 
            post.authorId.toString() !== req.user._id.toString() && 
            req.user.role !== 'admin' && req.user.role !== 'superadmin') {
            return res.status(401).json({ message: 'Not authorized' });
        }

        const deleteReason = (req.body && req.body.deleteReason ? String(req.body.deleteReason) : '').trim();

        if ((req.user.role === 'admin' || req.user.role === 'superadmin') && !deleteReason) {
            return res.status(400).json({ message: 'Please provide a delete reason for this notice.' });
        }

        await Post.updateOne(
            { _id: post._id },
            { $pull: { comments: { _id: comment._id } } }
        );

        await recordActivity({
            type: 'comment',
            action: 'comment_deleted',
            userId: req.user._id,
            userName: req.user.name,
            role: req.user.role,
            entityType: 'comment',
            entityId: String(comment._id),
            entityName: post.title,
            message: deleteReason,
        });

        if (req.user.role === 'admin' || req.user.role === 'superadmin') {
            await createNotification({
                userId: comment.authorId,
                type: 'comment_deleted',
                title: 'Your comment was removed',
                message: deleteReason,
                relatedEntityId: String(comment._id),
                relatedEntityType: 'comment',
                createdBy: req.user._id,
            });
        }

        res.json({ success: true, message: 'Comment deleted' });
    } catch (error) {
        res.status(500).json({ message: 'Server Error: ' + error.message });
    }
};

// Add Reply
exports.addReply = async (req, res) => {
    try {
        const { text, commentId } = req.body;
        const post = await Post.findById(req.params.id);
        if (!post) return res.status(404).json({ message: 'Post not found' });
        if (post.allowComments === false) return res.status(403).json({ message: 'Comments are turned off for this story.' });
        ensurePostArrays(post);

        const comment = post.comments.id(commentId);
        if (!comment) return res.status(404).json({ message: 'Comment not found' });

        const newReply = {
            text,
            author: req.user.name,
            authorId: req.user._id,
            date: new Date()
        };

        await Post.updateOne(
            { _id: post._id, 'comments._id': comment._id },
            { $push: { 'comments.$.replies': newReply } }
        );

        await recordActivity({
            type: 'comment',
            action: 'reply_created',
            userId: req.user._id,
            userName: req.user.name,
            role: req.user.role,
            entityType: 'reply',
            entityId: String(comment._id),
            entityName: post.title,
        });

        res.json({ success: true, reply: newReply });
    } catch (error) {
        res.status(500).json({ message: 'Server Error' });
    }
};

// Delete Reply
exports.deleteReply = async (req, res) => {
    try {
        const { replyId } = req.params;
        const post = await Post.findById(req.params.id);
        if (!post) return res.status(404).json({ message: 'Post not found' });
        ensurePostArrays(post);

        // Find the comment and reply
        let comment = null;
        let reply = null;

        for (let c of post.comments) {
            const r = c.replies.id(replyId);
            if (r) {
                comment = c;
                reply = r;
                break;
            }
        }

        if (!reply) return res.status(404).json({ message: 'Reply not found' });

        // Check authorization: only reply author or admin can delete
        if (reply.authorId.toString() !== req.user._id.toString() && 
            req.user.role !== 'admin' && req.user.role !== 'superadmin') {
            return res.status(401).json({ message: 'Not authorized to delete this reply' });
        }

        await Post.updateOne(
            { _id: post._id, 'comments._id': comment._id },
            { $pull: { 'comments.$.replies': { _id: replyId } } }
        );

        await recordActivity({
            type: 'comment',
            action: 'reply_deleted',
            userId: req.user._id,
            userName: req.user.name,
            role: req.user.role,
            entityType: 'reply',
            entityId: String(replyId),
            entityName: post.title,
        });

        res.json({ success: true, message: 'Reply deleted' });
    } catch (error) {
        res.status(500).json({ message: 'Server Error: ' + error.message });
    }
};

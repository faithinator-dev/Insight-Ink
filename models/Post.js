const mongoose = require('mongoose');

const CommentSchema = new mongoose.Schema({
  text: { type: String, required: true },
  author: { type: String, required: true },
  authorId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  date: { type: Date, default: Date.now },
  replies: [{
    text: String,
    author: String,
    authorId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    date: { type: Date, default: Date.now }
  }]
});

const PostSchema = new mongoose.Schema({
  title: { type: String, required: true, trim: true, maxlength: 120 },
  author: { type: String, required: true },
  authorId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  slug: { type: String, unique: true, trim: true, lowercase: true },
  excerpt: { type: String, maxlength: 160, default: '' },
  content: { type: String, required: true },
  imageData: { type: String, default: null },
  coverImageAlt: { type: String, maxlength: 180, default: '' },
  coverImageCaption: { type: String, maxlength: 240, default: '' },
  readTime: { type: Number, default: 5, min: 1 },
  category: { type: String, trim: true, default: 'Stories', maxlength: 60 },
  tags: { type: [String], default: [] },
  metaTitle: { type: String, trim: true, maxlength: 70, default: '' },
  metaDescription: { type: String, trim: true, maxlength: 160, default: '' },
  visibility: { type: String, enum: ['public', 'unlisted'], default: 'public' },
  status: { type: String, enum: ['draft', 'published'], default: 'published', index: true },
  allowComments: { type: Boolean, default: true },
  likes: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
  comments: [CommentSchema]
}, { timestamps: true });

// Keep generated slugs editable: only derive one when the editor did not supply it.
PostSchema.pre('save', function() {
  if (this.isModified('title') && !this.isModified('slug')) {
    this.slug = this.title
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');
  }
});

module.exports = mongoose.model('Post', PostSchema);
